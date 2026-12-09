'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {node, group, harness} = require('./export-options.cjs');
const {png} = require('./direct-aep.cjs');
const {exportAep} = require('../scripts/export-aep.cjs');
const {buildPsdBuffer} = require('../scripts/psd/writer.cjs');
const {readPsd} = require('../scripts/psd/ag-psd.cjs');
const {exportWeb} = require('../scripts/export-web.cjs');
const run = promisify(execFile);

function applyMat(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function boxFromTransform(m, w, h) {
  const pts = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => [
    m[0][0] * x + m[0][1] * y + m[0][2],
    m[1][0] * x + m[1][1] * y + m[1][2],
  ]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  return {x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY};
}

function skewedNode(type, name, m, w, h, extra = {}) {
  const box = boxFromTransform(m, w, h);
  return node(type, name, {
    width: w, height: h,
    absoluteTransform: m,
    absoluteBoundingBox: box,
    absoluteRenderBounds: box,
    fillGeometry: [{data: `M0 0H${w}V${h}H0Z`, windingRule: 'NONZERO'}],
    ...extra,
  });
}

function expectedPixelMatrix(im, nw, nh) {
  if (im.imageMatrix) {
    const m = im.imageMatrix;
    return [m[0] / nw, m[1] / nw, m[2] / nh, m[3] / nh, m[4], m[5]];
  }
  const w = im.cw ?? im.w, h = im.ch ?? im.h;
  const sc = im.scaleMode === 'FIT' ? Math.min(w / nw, h / nh) : Math.max(w / nw, h / nh);
  const ox = (w - nw * sc) / 2, oy = (h - nh * sc) / 2;
  const [na, nb, nc, nd, ntx, nty] = im.nodeMatrix;
  return [na * sc, nb * sc, nc * sc, nd * sc, ntx + na * ox + nc * oy, nty + nb * ox + nd * oy];
}

function composeAeRig(rotOuterDeg, sxPct, syPct, rotInnerDeg) {
  const bo = rotOuterDeg * Math.PI / 180, bi = rotInnerDeg * Math.PI / 180;
  const co = Math.cos(bo), so = Math.sin(bo), ci = Math.cos(bi), si = Math.sin(bi);
  const sx = sxPct / 100, sy = syPct / 100;
  // R(bo) * diag(sx, sy) * R(bi)
  const a = co * sx * ci - so * sy * si;
  const b = so * sx * ci + co * sy * si;
  const c = -co * sx * si - so * sy * ci;
  const d = -so * sx * si + co * sy * ci;
  return [a, b, c, d];
}

function assertClose(actual, expected, eps, label) {
  assert.ok(Math.abs(actual - expected) <= eps, `${label}: expected ${expected}, got ${actual}`);
}

function assemblePacket(h, ship) {
  const images = h.messages.filter(m => m.type === 'image-chunk' && m.seq === 0).map(m => ({
    ...m.meta,
    data: h.messages.filter(c => c.type === 'image-chunk' && c.index === m.index).map(c => c.dataPart).join(''),
  }));
  return {...ship, images};
}

function buildSkewScene() {
  const skewA = [[1, 0.35, 30], [0.1, 1, 20]];
  const skewFlipped = [[0.9, -0.4, 220], [0.25, -0.85, 110]];
  const straight = [[1, 0, 40], [0, 1, 150]];
  const maskedPos = [[1, 0, 200], [0, 1, 150]];

  const roundedFill = skewedNode('RECTANGLE', 'Skew rounded fill', skewA, 100, 60, {
    cornerRadius: 12,
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  const ellipseFit = skewedNode('ELLIPSE', 'Skew flipped ellipse', skewFlipped, 90, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FIT'}],
  });
  const skewedCrop = skewedNode('RECTANGLE', 'Skewed crop', straight, 100, 60, {
    cornerRadius: 6,
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'CROP', imageTransform: [[0.5, 0.22, 0.1], [-0.08, 0.6, 0.12]]}],
  });
  const maskShape = skewedNode('RECTANGLE', 'Alpha mask', maskedPos, 100, 60, {
    isMask: true, maskType: 'ALPHA',
    fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}],
  });
  const maskedSkew = skewedNode('RECTANGLE', 'Masked skewed crop', maskedPos, 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'CROP', imageTransform: [[0.45, 0.25, 0.15], [0, 0.5, 0.1]]}],
  });
  const frameBg = skewedNode('FRAME', 'Skewed frame', [[1, 0.2, 40], [0, 1, 240]], 120, 50, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
    strokes: [{type: 'SOLID', color: {r: 1, g: 0.2, b: 0.2}}], strokeWeight: 2,
    children: [node('TEXT', 'Editable label', {characters: 'Hello', fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}]})],
  });
  const root = skewedNode('FRAME', 'Skewed images root', [[1, 0, 10], [0, 1, 10]], 380, 320, {
    children: [roundedFill, ellipseFit, skewedCrop, group('Masked scope', [maskShape, maskedSkew]), frameBg],
  });
  return {root, roundedFill, ellipseFit, skewedCrop, maskShape, maskedSkew, frameBg};
}

async function verifyAep(packet, rawBytes, tempDir, aeVersion) {
  const outDir = path.join(tempDir, 'aep-' + aeVersion);
  const result = await exportAep({...packet, aeVersion}, outDir);
  assert.equal(result.warnings.length, 0, JSON.stringify(result.warnings));
  const python = process.env.F2A_PYTHON || path.resolve(__dirname, '../.venv-aep/Scripts/python.exe');
  const inspector = `
import json, math, sys
from pathlib import Path
import py_aep

proj = py_aep.parse(sys.argv[1]).project
report = {'comps': {}}
for comp in proj.compositions:
    layers = []
    for lyr in comp.layers:
        info = {
            'name': lyr.name,
            'index': lyr.index,
            'enabled': lyr.enabled,
            'null': bool(getattr(lyr, 'null_layer', False)),
            'parent': lyr.parent.name if lyr.parent else None,
            'source': lyr.source.name if getattr(lyr, 'source', None) else None,
            'source_file': str(lyr.source.file) if getattr(lyr, 'source', None) and getattr(lyr.source, 'file', None) else None,
            'pos': list(lyr.transform.position.value),
            'anchor': list(lyr.transform.anchor_point.value),
            'scale': list(lyr.transform.scale.value),
            'rot': float(lyr.transform.rotation.value),
            'has_matte': lyr.track_matte_layer is not None or str(getattr(lyr, 'track_matte_type', '')) not in ('', 'TrackMatteType.NO_TRACK_MATTE', 'None'),
            'matte_name': lyr.track_matte_layer.name if lyr.track_matte_layer else None,
        }
        try:
            rv = lyr['ADBE Root Vectors Group']
            verts = []
            for group in rv:
                for p in group['ADBE Vectors Group']:
                    if p.match_name == 'ADBE Vector Shape - Group':
                        sh = p['ADBE Vector Shape'].value
                        verts.append({'vertices': sh.vertices, 'closed': sh.closed})
            if verts:
                info['shapes'] = verts
        except Exception:
            pass
        layers.append(info)
    report['comps'][comp.name] = {'width': comp.width, 'height': comp.height, 'layers': layers}
print(json.dumps(report))
`;
  const {stdout} = await run(python, ['-c', inspector, result.project], {env: {...process.env, PYTHONUTF8: '1'}});
  const parsed = JSON.parse(stdout);
  for (const im of packet.images) {
    const compName = im.name + (im.matte ? ' crop' : ' skew');
    const innerComp = parsed.comps[compName];
    assert.ok(innerComp, `AE ${aeVersion}: missing wrapper comp ${compName}`);
    const nullLyr = innerComp.layers.find(l => l.null);
    const imgLyr = innerComp.layers.find(l => l.source_file);
    assert.ok(nullLyr && imgLyr, `AE ${aeVersion}: missing skew null/footage in ${compName}`);
    assert.equal(nullLyr.enabled, false, `AE ${aeVersion}: skew null must stay disabled`);
    assert.equal(imgLyr.parent, nullLyr.name, `AE ${aeVersion}: footage must parent to skew null`);
    assert.ok(nullLyr.index > imgLyr.index, `AE ${aeVersion}: skew null must sit below footage (keep track matte adjacent)`);
    assert.deepEqual(await fs.readFile(imgLyr.source_file), rawBytes, `AE ${aeVersion}: original image bytes preserved`);
    if (im.matte) {
      const matteLyr = innerComp.layers.find(l => l.name.endsWith(' matte'));
      assert.ok(matteLyr, `AE ${aeVersion}: missing matte layer in ${compName}`);
      assert.equal(matteLyr.index, imgLyr.index - 1, `AE ${aeVersion}: matte must sit directly above footage`);
      if (im.nodeMatrix) {
        assert.ok(matteLyr.shapes && matteLyr.shapes.length === 1, `AE ${aeVersion}: skewed matte must emit bezier path`);
        assert.equal(matteLyr.shapes[0].closed, true);
      }
    }
    const expected = expectedPixelMatrix(im, 160, 80);
    const got = composeAeRig(nullLyr.rot, nullLyr.scale[0], nullLyr.scale[1], imgLyr.rot);
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `AE ${aeVersion} ${im.name} M[${k}]`);
    }
  }
}

async function verifyAeShapeBuilder(packet) {
  const parserSrc = await fs.readFile(path.resolve(__dirname, '../host/figma/svgParser.js'), 'utf8');
  const jsxSrc = await fs.readFile(path.resolve(__dirname, '../host/figma/aeShapeBuilder.jsx'), 'utf8');
  const compLayers = [];
  function makePropBag(initial = {}) {
    const store = {...initial};
    return {
      _store: store,
      property(key) {
        if (!store[key]) store[key] = makePropBag();
        return store[key];
      },
      addProperty(key) {
        const child = makePropBag();
        child.matchName = key;
        if (!store._list) store._list = [];
        store._list.push(child);
        store[key] = child;
        return child;
      },
      setValue(v) { this.value = v; },
    };
  }
  function makeLayer(kind, source) {
    const lyr = {
      kind, source: source || null, name: '', enabled: true, parent: null,
      _props: makePropBag({
        'ADBE Transform Group': makePropBag({
          'ADBE Anchor Point': makePropBag({value: [0, 0, 0]}),
          'ADBE Position': makePropBag({value: [0, 0, 0]}),
          'ADBE Scale': makePropBag({value: [100, 100, 100]}),
          'ADBE Rotate Z': makePropBag({value: 0}),
          'ADBE Opacity': makePropBag({value: 100}),
        }),
        'ADBE Root Vectors Group': makePropBag(),
      }),
      property(k) { return this._props.property(k); },
      get index() { return compLayers.indexOf(this) + 1; },
      moveBefore(other) {
        const i = compLayers.indexOf(this); if (i >= 0) compLayers.splice(i, 1);
        compLayers.splice(compLayers.indexOf(other), 0, this);
      },
      moveAfter(other) {
        const i = compLayers.indexOf(this); if (i >= 0) compLayers.splice(i, 1);
        compLayers.splice(compLayers.indexOf(other) + 1, 0, this);
      },
      setTrackMatte(mt, type) { this._matte = mt; this._matteType = type; },
    };
    compLayers.unshift(lyr);
    return lyr;
  }
  const precomposed = [];
  class CompItem {}
  class FootageItem {}
  const comp = new CompItem();
  Object.defineProperty(comp, 'numLayers', {get() { return compLayers.length; }});
  Object.assign(comp, {
    width: 380, height: 320,
    layer(idx) { return compLayers[idx - 1]; },
    layers: {
      add(src) { return makeLayer('av', src); },
      addNull() { return makeLayer('null'); },
      addShape() { return makeLayer('shape'); },
      precompose(indices, name) {
        const list = Array.from(indices);
        const sorted = [...list].sort((a, b) => a - b);
        assert.deepEqual(list, sorted, 'precompose indices must be ascending');
        const members = list.map(i => compLayers[i - 1]);
        for (const m of members) compLayers.splice(compLayers.indexOf(m), 1);
        const sub = Object.assign(new CompItem(), {name, members, numLayers: members.length, layer: i => members[i - 1]});
        precomposed.push(sub);
        makeLayer('comp', sub);
        return sub;
      },
    },
  });
  const sandbox = {
    CompItem, FootageItem,
    TrackMatteType: {ALPHA: 1, LUMA: 2},
    BlendingMode: {NORMAL: 1},
    Shape: function Shape() {},
    File: Object.assign(function File(p) { this.fsName = p; this.exists = true; }, {encode: s => s}),
    ImportOptions: function ImportOptions(f) { this.file = f; },
    app: {
      beginUndoGroup() {}, endUndoGroup() {},
      project: {
        numItems: 0,
        item() { return null; },
        importFile() { return Object.assign(new FootageItem(), {width: 160, height: 80}); },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(parserSrc, sandbox);
  vm.runInContext(jsxSrc, sandbox);

  const hostImages = packet.images.map((im, i) => ({...im, file: `${String(i).padStart(4, '0')}.png`}));
  const made = sandbox.AEShapeBuilder.buildImages(comp, hostImages, '/tmp/assets', []);
  assert.equal(made, packet.images.length, 'AE importer must build every skewed image without throwing: ' + sandbox.AEShapeBuilder.getDiag());
  assert.equal(precomposed.length, packet.images.length, 'Every skewed image must pack into its wrapper comp');

  for (let i = 0; i < packet.images.length; i++) {
    const im = packet.images[i];
    const sub = precomposed[i];
    const nullLyr = sub.members.find(m => m.kind === 'null');
    const imgLyr = sub.members.find(m => m.kind === 'av');
    assert.ok(nullLyr && imgLyr, `JSX ${im.name}: missing skew null or footage`);
    assert.equal(imgLyr.parent, nullLyr, `JSX ${im.name}: footage must parent to skew null`);
    const nullScale = nullLyr.property('ADBE Transform Group').property('ADBE Scale').value;
    const nullRot = nullLyr.property('ADBE Transform Group').property('ADBE Rotate Z').value;
    const imgRot = imgLyr.property('ADBE Transform Group').property('ADBE Rotate Z').value;
    const expected = expectedPixelMatrix(im, 160, 80);
    const got = composeAeRig(nullRot, nullScale[0], nullScale[1], imgRot);
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `JSX ${im.name} M[${k}]`);
    }
    if (im.matte) {
      const matteLyr = sub.members.find(m => m.kind === 'shape');
      assert.ok(matteLyr && imgLyr._matte === matteLyr, `JSX ${im.name}: matte must attach to footage`);
    }
  }
}

async function verifyPsd(packet) {
  const {buffer} = await buildPsdBuffer(packet);
  const psd = readPsd(buffer, {useImageData: true});
  const allLayers = [];
  (function walk(list) {
    for (const l of list || []) {
      allLayers.push(l);
      if (l.children) walk(l.children);
    }
  })(psd.children);

  const rounded = allLayers.find(l => l.name === 'Skew_rounded_fill');
  assert.ok(rounded && rounded.placedLayer && rounded.vectorMask, 'PSD skewed rounded image keeps smart object and vectorMask');
  const tf = rounded.placedLayer.transform;
  // Non-orthogonal corners: top edge (0->1) and left edge (0->3) must not be perpendicular
  const dot = (tf[2] - tf[0]) * (tf[6] - tf[0]) + (tf[3] - tf[1]) * (tf[7] - tf[1]);
  assert.ok(Math.abs(dot) > 100, 'PSD smart object corners must preserve skew');
  // Vector mask knots must include skewed X extent beyond unskewed right edge (20 + 100 = 120)
  const knotXs = rounded.vectorMask.paths[0].knots.map(k => k.points[2]);
  assert.ok(Math.max(...knotXs) > 135, `PSD skewed rounded matte must shear beyond x=135, got ${Math.max(...knotXs)}`);

  // Flipped skewed ellipse ([[0.9, -0.4], [0.25, -0.85]]) puts vertices at top-left & bottom-right;
  // center must be opaque while exterior top-right and bottom-left bounding corners stay transparent.
  const ellipse = allLayers.find(l => l.name === 'Skew_flipped_ellipse');
  assert.ok(ellipse && ellipse.imageData && ellipse.vectorMask, 'PSD skewed ellipse exports imageData and skewed vectorMask');
  const {width, height, data} = ellipse.imageData;
  const midIdx = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  const topRightIdx = (width - 1) * 4;
  const bottomLeftIdx = (height - 1) * width * 4;
  assert.ok(data[midIdx + 3] > 0, 'PSD warped skewed ellipse center must be opaque');
  assert.equal(data[topRightIdx + 3], 0, 'PSD warped skewed ellipse top-right exterior corner must be transparent');
  assert.equal(data[bottomLeftIdx + 3], 0, 'PSD warped skewed ellipse bottom-left exterior corner must be transparent');
}

async function verifyWeb(packet, tempDir) {
  const outDir = path.join(tempDir, 'web');
  await exportWeb(packet, outDir);
  const html = await fs.readFile(path.join(outDir, 'index.html'), 'utf8');
  // Both <image> and <clipPath> shapes must carry matrix(...) transforms for skewed nodes
  const matrixImages = html.match(/<image [^>]*transform="matrix\([^)]+\)"/g) || [];
  assert.equal(matrixImages.length, packet.images.length, 'Every skewed image in HTML must render via SVG matrix(...)');
  assert.match(html, /<clipPath id="f2a-iclip-\d+"><(?:rect|path)[^>]*transform="matrix\(/, 'Skewed rect matte must carry matrix(...)');
  assert.match(html, /<clipPath id="f2a-iclip-\d+"><ellipse[^>]*transform="matrix\(/, 'Skewed ellipse matte must carry matrix(...)');
}

async function check() {
  const rawBytes = png(160, 80);
  const {root, roundedFill, ellipseFit, skewedCrop, maskedSkew} = buildSkewScene();
  const h = harness(root);
  h.figma.getImageByHash = () => ({
    getBytesAsync: async () => rawBytes,
    getSizeAsync: async () => ({width: 160, height: 80}),
  });

  // 1) Original mode with imageCrops disabled: all skewed primitives export cleanly without error
  const res = await h.run(true, true, true, false, {
    target: 'aep', rasterScale: 'original', nativeImageMasks: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: false, masks: false, booleans: false},
  });
  const packet = assemblePacket(h, res.ship);
  assert.equal(packet.images.length, 5);
  assert.ok(packet.images.every(im => im.rasterScale === null && im.originalImage === true), 'All 5 skewed images retain original assets');
  assert.ok(packet.images.find(im => im.sourceId === roundedFill.id).nodeMatrix, 'Skewed FILL carries nodeMatrix');
  assert.ok(packet.images.find(im => im.sourceId === ellipseFit.id).nodeMatrix, 'Skewed flipped ELLIPSE carries nodeMatrix');
  assert.ok(packet.images.find(im => im.sourceId === skewedCrop.id).imageMatrix, 'Skewed CROP carries imageMatrix');
  assert.ok(packet.images.find(im => im.sourceId === maskedSkew.id).maskId, 'Masked skewed CROP keeps external maskId');

  // 2) Degenerate (zero-area) skewed matrix must be rejected with exact source nodeId
  const bad = skewedNode('RECTANGLE', 'Degenerate', [[1, 1, 0], [1, 1, 0]], 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  const badH = harness(group('Bad', [bad]));
  badH.figma.getImageByHash = h.figma.getImageByHash;
  await badH.context.exportSelectionSVG(true, true, true, true, true, false, {target: 'aep', skipReferences: true});
  const badErr = badH.messages.find(m => m.type === 'error');
  assert.ok(badErr && /零面积/.test(badErr.message) && badErr.nodeId === bad.id, 'Degenerate matrix must fail with layer locator');

  // 3) End-to-end verification across AEP (AE 26 + legacy AE 22), AE JSX, PSD, and Web
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-skewed-images-'));
  try {
    await verifyAep(packet, rawBytes, tempDir, '26.0');
    await verifyAep(packet, rawBytes, tempDir, '22.0');
    await verifyAeShapeBuilder(packet);
    await verifyPsd(packet);
    await verifyWeb(packet, tempDir);
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
  console.log('PASS: skewed images (node skew, flipped skew, skewed CROP, rounded/ellipse matte, independent mask, frame fill) verified end-to-end across Collector, AEP (26 & 22), AE JSX, PSD and Web');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
