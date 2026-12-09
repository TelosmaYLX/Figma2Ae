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

// Reconstruct pixel linear 2x2 from outer layer (R(rot) * diag(sx, sy) * ShearX(sum k)) * inner upright scale
function composeOuterSkew(rotDeg, outerScalePct, skewDegs, innerScalePct) {
  const rad = rotDeg * Math.PI / 180;
  const co = Math.cos(rad), so = Math.sin(rad);
  const sx = outerScalePct[0] / 100, sy = outerScalePct[1] / 100;
  const isx = innerScalePct[0] / 100, isy = innerScalePct[1] / 100;
  // AE ADBE Geometry2 with Skew Axis = 90 maps y -> x - y*tan(skewDeg) => k = -tan(skewDeg)
  let k = 0;
  for (const deg of skewDegs) k += -Math.tan(deg * Math.PI / 180);
  // M = R(rot) * diag(sx, sy) * [[1, k], [0, 1]] * diag(isx, isy)
  const a = (co * sx) * isx;
  const b = (so * sx) * isx;
  const c = (co * sx * k - so * sy) * isy;
  const d = (so * sx * k + co * sy) * isy;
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
  const skewPlain = [[1, 0.35, 30], [0.1, 1, 20]];
  const skewRounded = [[1, 0.28, 170], [0, 1, 20]];
  const skewFlipped = [[0.9, -0.4, 300], [0.25, -0.85, 110]];
  const straight = [[1, 0, 40], [0, 1, 150]];
  const maskedPos = [[1, 0, 200], [0, 1, 150]];

  // 1) Plain skewed FILL matching exact 2:1 source aspect ratio (100x50 for 160x80 photo): NO matte needed!
  const plainFill = skewedNode('RECTANGLE', 'Skew plain fill', skewPlain, 100, 50, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  // 2) Plain skewed FIT on sharp rectangle (90x60): NO matte needed!
  const plainFit = skewedNode('RECTANGLE', 'Skew plain fit', [[1, -0.25, 40], [0, 1, 230]], 90, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FIT'}],
  });
  // 3) Skewed rounded FILL: genuinely needs rounded matte inside upright precomp / PSD vectorMask / Web clipPath
  const roundedFill = skewedNode('RECTANGLE', 'Skew rounded fill', skewRounded, 100, 60, {
    cornerRadius: 12,
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  // 4) Skewed + flipped ellipse FIT: genuinely needs ellipse matte
  const ellipseFit = skewedNode('ELLIPSE', 'Skew flipped ellipse', skewFlipped, 90, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FIT'}],
  });
  // 5) Straight rounded rect with skewed CROP (overflows box -> needs outer matte)
  const skewedCrop = skewedNode('RECTANGLE', 'Skewed crop', straight, 100, 60, {
    cornerRadius: 6,
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'CROP', imageTransform: [[0.5, 0.22, 0.1], [-0.08, 0.6, 0.12]]}],
  });
  // 6) Masked skewed CROP (external independent alpha mask + skewed crop)
  const maskShape = skewedNode('RECTANGLE', 'Alpha mask', maskedPos, 100, 60, {
    isMask: true, maskType: 'ALPHA',
    fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}],
  });
  const maskedSkew = skewedNode('RECTANGLE', 'Masked skewed crop', maskedPos, 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'CROP', imageTransform: [[0.45, 0.25, 0.15], [0, 0.5, 0.1]]}],
  });
  // 7) Skewed FRAME matching 2:1 photo aspect (120x60) with stroke + editable child text: NO matte needed!
  const frameBg = skewedNode('FRAME', 'Skewed frame', [[1, 0.2, 180], [0, 1, 230]], 120, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
    strokes: [{type: 'SOLID', color: {r: 1, g: 0.2, b: 0.2}}], strokeWeight: 2,
    children: [node('TEXT', 'Editable label', {characters: 'Hello', fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}]})],
  });

  const root = skewedNode('FRAME', 'Skewed images root', [[1, 0, 10], [0, 1, 10]], 420, 320, {
    children: [plainFill, plainFit, roundedFill, ellipseFit, skewedCrop, group('Masked scope', [maskShape, maskedSkew]), frameBg],
  });
  return {root, plainFill, plainFit, roundedFill, ellipseFit, skewedCrop, maskShape, maskedSkew, frameBg};
}

async function verifyAep(packet, rawBytes, tempDir, aeVersion) {
  const outDir = path.join(tempDir, 'aep-' + aeVersion);
  const result = await exportAep({...packet, aeVersion}, outDir);
  assert.equal(result.warnings.length, 0, JSON.stringify(result.warnings));
  const python = process.env.F2A_PYTHON || path.resolve(__dirname, '../.venv-aep/Scripts/python.exe');
  const inspector = `
import json, sys
import py_aep

proj = py_aep.parse(sys.argv[1]).project
report = {'comps': {}}
for comp in proj.compositions:
    layers = []
    for lyr in comp.layers:
        skews = []
        try:
            for fx in lyr['ADBE Effect Parade']:
                if fx.match_name == 'ADBE Geometry2':
                    skews.append({
                        'name': fx.name,
                        'anchor': list(fx['ADBE Geometry2-0001'].value),
                        'pos': list(fx['ADBE Geometry2-0002'].value),
                        'skew': float(fx['ADBE Geometry2-0005'].value),
                        'axis': float(fx['ADBE Geometry2-0006'].value),
                    })
        except Exception:
            pass
        layers.append({
            'name': lyr.name,
            'index': lyr.index,
            'enabled': lyr.enabled,
            'null': bool(getattr(lyr, 'null_layer', False)),
            'source': lyr.source.name if getattr(lyr, 'source', None) else None,
            'source_file': str(lyr.source.file) if getattr(lyr, 'source', None) and getattr(lyr.source, 'file', None) else None,
            'pos': list(lyr.transform.position.value),
            'anchor': list(lyr.transform.anchor_point.value),
            'scale': list(lyr.transform.scale.value),
            'rot': float(lyr.transform.rotation.value),
            'skews': skews,
        })
    report['comps'][comp.name] = {'width': comp.width, 'height': comp.height, 'layers': layers}
print(json.dumps(report))
`;
  const {stdout} = await run(python, ['-c', inspector, result.project], {env: {...process.env, PYTHONUTF8: '1'}});
  const parsed = JSON.parse(stdout);

  // Confirm ZERO Null helper layers were created anywhere
  for (const [cname, c] of Object.entries(parsed.comps)) {
    assert.ok(c.layers.every(l => !l.null), `AE ${aeVersion}: comp ${cname} must not contain hidden skew Nulls`);
  }

  const noMatteNames = new Set(['Skew_plain_fill', 'Skew_plain_fit', 'Skewed_frame']);
  for (const im of packet.images) {
    const innerCompName = im.name + ' 原图';
    const innerComp = parsed.comps[innerCompName];
    assert.ok(innerComp, `AE ${aeVersion}: missing upright inner comp ${innerCompName}`);

    // Inside upright precomp: footage must be upright (rot === 0, uniform positive scale)
    const imgLyr = innerComp.layers.find(l => l.source_file);
    assert.ok(imgLyr, `AE ${aeVersion}: missing upright footage in ${innerCompName}`);
    assertClose(imgLyr.rot, 0, 1e-6, `AE ${aeVersion} ${innerCompName} inner rotation must be 0`);
    assert.ok(imgLyr.scale[0] > 0 && imgLyr.scale[1] > 0, `AE ${aeVersion} ${innerCompName} inner scale must be upright positive`);
    assert.deepEqual(await fs.readFile(imgLyr.source_file), rawBytes, `AE ${aeVersion}: original image bytes preserved`);

    // Uncropped skewed images must have ZERO matte layers inside or outside
    if (noMatteNames.has(im.name)) {
      assert.equal(innerComp.layers.length, 1, `AE ${aeVersion} ${im.name}: uncropped skewed image must NOT have a matte layer`);
      assert.equal(parsed.comps[im.name + ' crop'], undefined, `AE ${aeVersion} ${im.name}: must not create unnecessary crop wrapper`);
    } else if (im.nodeMatrix && !im.imageMatrix) {
      // Rounded/ellipse skewed node keeps upright matte inside upright precomp
      assert.equal(innerComp.layers.length, 2, `AE ${aeVersion} ${im.name}: rounded/ellipse skewed image keeps matte inside upright comp`);
      const matteLyr = innerComp.layers.find(l => l.name.endsWith(' matte'));
      assert.ok(matteLyr && matteLyr.index === imgLyr.index - 1 && matteLyr.rot === 0, `AE ${aeVersion} ${im.name}: upright matte sits directly above footage`);
    }

    // Find the outer layer referencing innerCompName in its parent comp
    let outerLyr = null;
    for (const c of Object.values(parsed.comps)) {
      const hit = c.layers.find(l => l.source === innerCompName);
      if (hit) { outerLyr = hit; break; }
    }
    assert.ok(outerLyr, `AE ${aeVersion}: missing outer layer referencing ${innerCompName}`);
    assert.ok(outerLyr.skews.length >= 1, `AE ${aeVersion} ${im.name}: outer precomp layer must carry ADBE Geometry2 skew effect`);
    for (const fx of outerLyr.skews) {
      assertClose(fx.axis, 90, 1e-6, `AE ${aeVersion} ${im.name} Skew Axis`);
      assertClose(fx.anchor[0], innerComp.width / 2, 1e-4, `AE ${aeVersion} ${im.name} effect anchor X`);
      assertClose(fx.anchor[1], innerComp.height / 2, 1e-4, `AE ${aeVersion} ${im.name} effect anchor Y`);
      assert.deepEqual(fx.anchor, fx.pos, `AE ${aeVersion} ${im.name}: effect anchor and position must coincide`);
    }
    const expected = expectedPixelMatrix(im, 160, 80);
    const got = composeOuterSkew(outerLyr.rot, outerLyr.scale, outerLyr.skews.map(s => s.skew), imgLyr.scale);
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `AE ${aeVersion} ${im.name} reconstructed M[${k}]`);
    }
  }
}

async function verifyAeShapeBuilder(packet) {
  const parserSrc = await fs.readFile(path.resolve(__dirname, '../host/figma/svgParser.js'), 'utf8');
  const jsxSrc = await fs.readFile(path.resolve(__dirname, '../host/figma/aeShapeBuilder.jsx'), 'utf8');
  const allComps = [];

  function makePropBag(initial = {}) {
    const store = {...initial};
    return {
      value: initial.value,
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
  class CompItem {}
  class FootageItem {}
  function makeComp(name, width, height) {
    const list = [];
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
          'ADBE Effect Parade': makePropBag(),
          'ADBE Root Vectors Group': makePropBag(),
        }),
        property(k) { return this._props.property(k); },
        get index() { return list.indexOf(this) + 1; },
        moveBefore(other) {
          const i = list.indexOf(this); if (i >= 0) list.splice(i, 1);
          list.splice(list.indexOf(other), 0, this);
        },
        moveAfter(other) {
          const i = list.indexOf(this); if (i >= 0) list.splice(i, 1);
          list.splice(list.indexOf(other) + 1, 0, this);
        },
        setTrackMatte(mt, type) { this._matte = mt; this._matteType = type; },
      };
      list.unshift(lyr);
      return lyr;
    }
    const c = new CompItem();
    Object.defineProperty(c, 'numLayers', {get() { return list.length; }});
    Object.assign(c, {
      name, width, height, duration: 10, frameRate: 30, _layers: list,
      layer(idx) { return list[idx - 1]; },
      layers: {
        add(src) { return makeLayer(src instanceof CompItem ? 'comp' : 'av', src); },
        addNull() { throw new Error('Should not create Null layers for skewed images'); },
        addShape() { return makeLayer('shape'); },
        precompose(indices, pcName) {
          const arr = Array.from(indices);
          const sorted = [...arr].sort((a, b) => a - b);
          assert.deepEqual(arr, sorted, 'precompose indices must be ascending');
          const members = arr.map(i => list[i - 1]);
          for (const m of members) list.splice(list.indexOf(m), 1);
          const sub = makeComp(pcName, width, height);
          sub._layers.push(...members);
          makeLayer('comp', sub);
          return sub;
        },
      },
    });
    allComps.push(c);
    return c;
  }

  const rootComp = makeComp('Main', 420, 320);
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
        items: {addComp(name, w, h) { return makeComp(name, w, h); }},
        importFile() { return Object.assign(new FootageItem(), {width: 160, height: 80}); },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(parserSrc, sandbox);
  vm.runInContext(jsxSrc, sandbox);

  const hostImages = packet.images.map((im, i) => ({...im, file: `${String(i).padStart(4, '0')}.png`}));
  const made = sandbox.AEShapeBuilder.buildImages(rootComp, hostImages, '/tmp/assets', []);
  assert.equal(made, packet.images.length, 'AE importer must build every skewed image: ' + sandbox.AEShapeBuilder.getDiag());

  const noMatteNames = new Set(['Skew_plain_fill', 'Skew_plain_fit', 'Skewed_frame']);
  for (const im of packet.images) {
    const innerComp = allComps.find(c => c.name === im.name + ' 原图');
    assert.ok(innerComp, `JSX: missing upright inner comp for ${im.name}`);
    const imgLyr = innerComp._layers.find(l => l.kind === 'av');
    assert.ok(imgLyr, `JSX: missing upright footage inside ${innerComp.name}`);
    assertClose(imgLyr.property('ADBE Transform Group').property('ADBE Rotate Z').value, 0, 1e-6, `JSX ${im.name} inner rotation must be 0`);
    if (noMatteNames.has(im.name)) {
      assert.equal(innerComp._layers.length, 1, `JSX ${im.name}: uncropped skewed image must NOT have a matte`);
    }
    let outerLyr = null;
    for (const c of allComps) {
      const hit = c._layers.find(l => l.source === innerComp);
      if (hit) { outerLyr = hit; break; }
    }
    assert.ok(outerLyr, `JSX: missing outer layer referencing ${innerComp.name}`);
    const fxList = outerLyr.property('ADBE Effect Parade')._store._list || [];
    const skewEffects = fxList.filter(fx => fx.matchName === 'ADBE Geometry2');
    assert.ok(skewEffects.length >= 1, `JSX ${im.name}: outer layer must carry ADBE Geometry2`);
    const outerTg = outerLyr.property('ADBE Transform Group');
    const innerTg = imgLyr.property('ADBE Transform Group');
    const expected = expectedPixelMatrix(im, 160, 80);
    const got = composeOuterSkew(
      outerTg.property('ADBE Rotate Z').value,
      outerTg.property('ADBE Scale').value,
      skewEffects.map(fx => fx.property('ADBE Geometry2-0005').value),
      innerTg.property('ADBE Scale').value
    );
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `JSX ${im.name} M[${k}]`);
    }
  }
}

async function verifyPsd(packet, rawBytes, label) {
  const {buffer} = await buildPsdBuffer(packet);
  const psd = readPsd(buffer, {useImageData: true});
  const allLayers = [];
  (function walk(list) {
    for (const l of list || []) {
      allLayers.push(l);
      if (l.children) walk(l.children);
    }
  })(psd.children);

  // Every skewed image (even at default 1x!) must be an editable Smart Object holding unskewed original bytes
  for (const im of packet.images) {
    const lyr = allLayers.find(l => l.name === im.name);
    assert.ok(lyr && lyr.placedLayer, `PSD (${label}) ${im.name}: must be a Smart Object`);
    assert.deepEqual([lyr.placedLayer.width, lyr.placedLayer.height], [160, 80], `PSD (${label}) ${im.name}: Smart Object holds unskewed original size`);
    const linked = (psd.linkedFiles || []).find(f => f.id === lyr.placedLayer.id);
    assert.ok(linked && Buffer.from(linked.data).equals(rawBytes), `PSD (${label}) ${im.name}: Smart Object holds exact unskewed original bytes`);
    const tf = lyr.placedLayer.transform;
    const dot = (tf[2] - tf[0]) * (tf[6] - tf[0]) + (tf[3] - tf[1]) * (tf[7] - tf[1]);
    assert.ok(Math.abs(dot) > 100, `PSD (${label}) ${im.name}: Smart Object transform must carry skew`);
  }

  // Uncropped skewed images must NOT have an unnecessary vectorMask
  for (const name of ['Skew_plain_fill', 'Skew_plain_fit', 'Skewed_frame']) {
    const lyr = allLayers.find(l => l.name === name);
    assert.equal(lyr.vectorMask, undefined, `PSD (${label}) ${name}: uncropped skewed image must NOT have a vectorMask`);
  }

  // Rounded & ellipse skewed images DO keep their skewed vectorMask
  const rounded = allLayers.find(l => l.name === 'Skew_rounded_fill');
  assert.ok(rounded && rounded.vectorMask, `PSD (${label}) Skew_rounded_fill: rounded corners keep vectorMask`);
  const ellipse = allLayers.find(l => l.name === 'Skew_flipped_ellipse');
  assert.ok(ellipse && ellipse.imageData && ellipse.vectorMask, `PSD (${label}) Skew_flipped_ellipse: ellipse keeps vectorMask`);
  const {width, height, data} = ellipse.imageData;
  const midIdx = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  assert.ok(data[midIdx + 3] > 0, `PSD (${label}) Skew_flipped_ellipse center opaque`);
  assert.equal(data[(width - 1) * 4 + 3], 0, `PSD (${label}) Skew_flipped_ellipse top-right exterior transparent`);
  assert.equal(data[((height - 1) * width) * 4 + 3], 0, `PSD (${label}) Skew_flipped_ellipse bottom-left exterior transparent`);
}

async function verifyWeb(packet, tempDir) {
  const outDir = path.join(tempDir, 'web');
  await exportWeb(packet, outDir);
  const html = await fs.readFile(path.join(outDir, 'index.html'), 'utf8');
  const matrixImages = html.match(/<image [^>]*transform="matrix\([^)]+\)"/g) || [];
  assert.equal(matrixImages.length, packet.images.length, 'Every skewed image in HTML must render via SVG matrix(...)');
  // Uncropped skewed images (plainFill, plainFit, frameBg) must NOT emit <clipPath>;
  // only roundedFill, ellipseFit, skewedCrop, maskedSkew (= 4) have clip paths.
  const clipPaths = html.match(/<clipPath id="f2a-iclip-\d+">/g) || [];
  assert.equal(clipPaths.length, 4, `Expected exactly 4 clipPaths (none for uncropped skewed images), got ${clipPaths.length}`);
  assert.match(html, /<clipPath id="f2a-iclip-\d+"><(?:rect|path)[^>]*transform="matrix\(/, 'Skewed rounded matte carries matrix(...)');
  assert.match(html, /<clipPath id="f2a-iclip-\d+"><ellipse[^>]*transform="matrix\(/, 'Skewed ellipse matte carries matrix(...)');
}

async function check() {
  const rawBytes = png(160, 80);
  const {root, plainFill, plainFit, roundedFill, ellipseFit, skewedCrop, maskedSkew} = buildSkewScene();
  const h = harness(root);
  h.figma.getImageByHash = () => ({
    getBytesAsync: async () => rawBytes,
    getSizeAsync: async () => ({width: 160, height: 80}),
  });

  // 1) Original mode with imageCrops disabled: all 7 skewed primitives export cleanly without error
  const resOrig = await h.run(true, true, true, false, {
    target: 'aep', rasterScale: 'original', nativeImageMasks: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: false, masks: false, booleans: false},
  });
  const packetOrig = assemblePacket(h, resOrig.ship);
  assert.equal(packetOrig.images.length, 7);
  assert.ok(packetOrig.images.every(im => im.rasterScale === null && im.originalImage === true));
  assert.ok(packetOrig.images.find(im => im.sourceId === plainFill.id).nodeMatrix);
  assert.ok(packetOrig.images.find(im => im.sourceId === plainFit.id).nodeMatrix);
  assert.ok(packetOrig.images.find(im => im.sourceId === roundedFill.id).nodeMatrix);
  assert.ok(packetOrig.images.find(im => im.sourceId === ellipseFit.id).nodeMatrix);
  assert.ok(packetOrig.images.find(im => im.sourceId === skewedCrop.id).imageMatrix);
  assert.ok(packetOrig.images.find(im => im.sourceId === maskedSkew.id).maskId);

  // 2) Default 1x PSD export (NOT 'original'): skewed images MUST STILL become editable Smart Objects in PSD
  const res1x = await h.run(true, true, true, false, {
    target: 'psd', rasterScale: 1, nativeImageMasks: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: true, masks: false, booleans: false},
  });
  const packet1x = assemblePacket(h, res1x.ship);
  // Filter to the non-baked skewed images (all except standalone skewedCrop which bakes at 1x)
  const skewed1x = {...packet1x, images: packet1x.images.filter(im => !im.rasterScale)};
  assert.equal(skewed1x.images.length, 6, '1x PSD keeps 6 unbaked skewed images (all node-skew + masked crop)');
  assert.ok(skewed1x.images.every(im => !im.originalImage), '1x mode does not set originalImage flag');

  // 2b) Default precompLayers: true must NOT double-nest standalone skewed images:
  // their single yellow precomp holds the upright image directly, with skew on that outer layer.
  const resSingle = await h.run(true, true, true, false, {
    target: 'aep', rasterScale: 'original', nativeImageMasks: true, precompLayers: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: false, masks: false, booleans: false},
  });
  const packetSingle = assemblePacket(h, resSingle.ship);
  const plainSingle = packetSingle.images.find(im => im.sourceId === plainFill.id);
  assert.equal(plainSingle.singleLayer, true, 'precompLayers: true marks skewed node image as its own singleLayer precomp');
  assert.ok(!packetSingle.containers.some(c => c.singleLayer && c.name === 'Skew plain fill'),
    'precompLayers: true must not create a duplicate outer singleLayer container for a skewed image');

  // 3) Degenerate (zero-area) skewed matrix must be rejected with exact source nodeId
  const bad = skewedNode('RECTANGLE', 'Degenerate', [[1, 1, 0], [1, 1, 0]], 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  const badH = harness(group('Bad', [bad]));
  badH.figma.getImageByHash = h.figma.getImageByHash;
  await badH.context.exportSelectionSVG(true, true, true, true, true, false, {target: 'aep', skipReferences: true});
  const badErr = badH.messages.find(m => m.type === 'error');
  assert.ok(badErr && /零面积/.test(badErr.message) && badErr.nodeId === bad.id, 'Degenerate matrix must fail with layer locator');

  // 4) End-to-end verification across AEP (AE 26 & 22), AE JSX, PSD (1x & original), and Web
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-skewed-images-'));
  try {
    await verifyAep(packetOrig, rawBytes, tempDir, '26.0');
    await verifyAep(packetOrig, rawBytes, tempDir, '22.0');
    await verifyAeShapeBuilder(packetOrig);
    await verifyPsd(packetOrig, rawBytes, 'original');
    await verifyPsd(skewed1x, rawBytes, '1x');
    await verifyWeb(packetOrig, tempDir);
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
  console.log('PASS: editable skewed images (upright precomp + outer ADBE Geometry2 skew in AE/AEP, unskewed Smart Object + outer skew in PSD even at 1x, zero redundant mattes) verified across all targets');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
