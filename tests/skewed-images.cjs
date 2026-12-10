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
    ...(type === 'TEXT' ? {} : {fillGeometry: [{data: `M0 0H${w}V${h}H0Z`, windingRule: 'NONZERO'}]}),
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

function expectedTextMatrix(t) {
  if (t.nodeMatrix && t.nodeMatrix.length >= 4) {
    return [t.nodeMatrix[0], t.nodeMatrix[1], t.nodeMatrix[2], t.nodeMatrix[3]];
  }
  const rad = (t.rotation || 0) * Math.PI / 180;
  const cs = Math.cos(rad), sn = Math.sin(rad);
  const k = t.skewX ? Math.tan(t.skewX * Math.PI / 180) : 0;
  return [cs, sn, cs * k - sn, sn * k + cs];
}

// Reconstruct linear 2x2 from outer Null parent: R(nullRot) * diag(nsx, nsy) * R(childRot) * diag(isx, isy)
function composeNullParentSkew(nullRotDeg, nullScalePct, childRotDeg, innerScalePct = [100, 100]) {
  const ro = nullRotDeg * Math.PI / 180;
  const ri = childRotDeg * Math.PI / 180;
  const co = Math.cos(ro), so = Math.sin(ro);
  const ci = Math.cos(ri), si = Math.sin(ri);
  const sx = nullScalePct[0] / 100, sy = nullScalePct[1] / 100;
  const isx = innerScalePct[0] / 100, isy = innerScalePct[1] / 100;
  const a = (co * sx * ci - so * sy * si) * isx;
  const b = (so * sx * ci + co * sy * si) * isx;
  const c = (co * (-sx * si) - so * sy * ci) * isy;
  const d = (so * (-sx * si) + co * sy * ci) * isy;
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
  // 3) Skewed FILL matching 16:9 photo (1920x1080) resized to integer 679x382 (0.111px rounding diff): NO matte needed!
  const roundingFill = skewedNode('RECTANGLE', 'Rounding fill', [[1, 0.22, 420], [-0.08, 1, 40]], 679, 382, {
    fills: [{type: 'IMAGE', imageHash: 'photo16x9', scaleMode: 'FILL'}],
  });
  // 4) Genuinely cropped skewed FILL (100x60 for 160x80 photo, 20px overflow): MUST keep matte!
  const croppedFill = skewedNode('RECTANGLE', 'Skew cropped fill', [[1, 0.18, 420], [0, 1, 440]], 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  // 5) Skewed rounded FILL: genuinely needs rounded matte inside upright precomp / PSD vectorMask / Web clipPath
  const roundedFill = skewedNode('RECTANGLE', 'Skew rounded fill', skewRounded, 100, 60, {
    cornerRadius: 12,
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  // 6) Skewed + flipped ellipse FIT: genuinely needs ellipse matte
  const ellipseFit = skewedNode('ELLIPSE', 'Skew flipped ellipse', skewFlipped, 90, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FIT'}],
  });
  // 7) Straight rounded rect with skewed CROP (overflows box -> needs outer matte)
  const skewedCrop = skewedNode('RECTANGLE', 'Skewed crop', straight, 100, 60, {
    cornerRadius: 6,
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'CROP', imageTransform: [[0.5, 0.22, 0.1], [-0.08, 0.6, 0.12]]}],
  });
  // 8) Masked skewed CROP (external independent alpha mask + skewed crop)
  const maskShape = skewedNode('RECTANGLE', 'Alpha mask', maskedPos, 100, 60, {
    isMask: true, maskType: 'ALPHA',
    fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}],
  });
  const maskedSkew = skewedNode('RECTANGLE', 'Masked skewed crop', maskedPos, 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'CROP', imageTransform: [[0.45, 0.25, 0.15], [0, 0.5, 0.1]]}],
  });
  // 9) Skewed FRAME matching 2:1 photo aspect (120x60) with stroke + editable child text: NO matte needed!
  const frameBg = skewedNode('FRAME', 'Skewed frame', [[1, 0.2, 180], [0, 1, 230]], 120, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
    strokes: [{type: 'SOLID', color: {r: 1, g: 0.2, b: 0.2}}], strokeWeight: 2,
    children: [node('TEXT', 'Editable label', {characters: 'Hello', fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}]})],
  });
  // 10) Skewed editable plain text (both horizontal & vertical skew)
  const skewPlainText = skewedNode('TEXT', 'Skew plain text', [[1, 0.32, 60], [-0.14, 1, 320]], 110, 28, {
    characters: 'Skew Title',
    fontSize: 20,
    fills: [{type: 'SOLID', color: {r: 0.1, g: 0.2, b: 0.8}}],
  });
  // 11) Skewed editable rich text (multiple style runs)
  const skewRichText = skewedNode('TEXT', 'Skew rich text', [[0.95, -0.26, 200], [0.15, 1.05, 320]], 140, 30, {
    characters: 'Rich Skew',
    fontSize: 18,
    fills: [{type: 'SOLID', color: {r: 0.2, g: 0.2, b: 0.2}}],
    getStyledTextSegments() {
      return [
        {characters: 'Rich ', fontName: {family: 'Arial', style: 'Bold'}, fontSize: 18, fills: [{type: 'SOLID', color: {r: 0.9, g: 0.1, b: 0.1}}]},
        {characters: 'Skew', fontName: {family: 'Arial', style: 'Regular'}, fontSize: 16, fills: [{type: 'SOLID', color: {r: 0.1, g: 0.6, b: 0.2}}]},
      ];
    },
  });
  // 12) Skewed multiline box text (unskewed local box lw=120, lh=44; inflated AABB larger)
  const skewBoxText = skewedNode('TEXT', 'Skew box text', [[1, 0.28, 60], [0.12, 1, 380]], 120, 44, {
    characters: 'Line One\nLine Two',
    fontSize: 16,
    textAutoResize: 'HEIGHT',
    fills: [{type: 'SOLID', color: {r: 0, g: 0, b: 0}}],
  });
  // 13) Group containing skewed image + skewed text (for organize() nested precomp test)
  const nestedSkewImg = skewedNode('RECTANGLE', 'Nested skew img', [[1, 0.24, 560], [0.06, 1, 440]], 100, 50, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  const nestedSkewTxt = skewedNode('TEXT', 'Nested skew txt', [[1, -0.2, 560], [0.1, 1, 510]], 100, 24, {
    characters: 'Nested',
    fontSize: 16,
    fills: [{type: 'SOLID', color: {r: 0.3, g: 0.3, b: 0.3}}],
  });
  const nestedGroup = group('Skew group', [nestedSkewImg, nestedSkewTxt], {
    x: 540, y: 430, width: 150, height: 120,
    absoluteBoundingBox: {x: 540, y: 430, width: 150, height: 120},
    absoluteRenderBounds: {x: 540, y: 430, width: 150, height: 120},
    absoluteTransform: [[1, 0, 540], [0, 1, 430]],
  });

  const root = skewedNode('FRAME', 'Skewed images root', [[1, 0, 10], [0, 1, 10]], 1200, 620, {
    children: [
      plainFill, plainFit, roundingFill, croppedFill, roundedFill, ellipseFit,
      skewedCrop, group('Masked scope', [maskShape, maskedSkew]), frameBg,
      skewPlainText, skewRichText, skewBoxText, nestedGroup,
    ],
  });
  return {
    root, plainFill, plainFit, roundingFill, croppedFill, roundedFill, ellipseFit,
    skewedCrop, maskShape, maskedSkew, frameBg, skewPlainText, skewRichText, skewBoxText,
    nestedSkewImg, nestedSkewTxt, nestedGroup,
  };
}

function addLegacySkewXText(packet) {
  const legacy = {
    sourceId: 'legacy-skew-x',
    name: 'Legacy skewX text',
    characters: 'Italic Legacy',
    fontSize: 18,
    family: 'Arial',
    style: 'Regular',
    color: [0.1, 0.1, 0.1],
    opacity: 1,
    fillOpacity: 1,
    align: 'LEFT',
    vAlign: 'TOP',
    x: 240, y: 400, w: 120, h: 24, lw: 120, lh: 24, cx: 300, cy: 412,
    rotation: 12,
    skewX: -18,
    path: [],
    z: 999,
  };
  return {...packet, texts: [...(packet.texts || []), legacy]};
}

async function verifyAep(packet, bytesBySize, tempDir, aeVersion) {
  const outDir = path.join(tempDir, 'aep-' + aeVersion);
  const result = await exportAep({...packet, aeVersion}, outDir);
  assert.equal(result.warnings.length, 0, JSON.stringify(result.warnings));
  const python = process.env.F2A_PYTHON || path.resolve(__dirname, '../.venv-aep/Scripts/python.exe');
  const inspector = `
import json, sys
import py_aep

proj = py_aep.parse(sys.argv[1]).project
report = {'comps': []}
for comp in proj.compositions:
    layers = []
    for lyr in comp.layers:
        geom_fx = []
        try:
            for fx in lyr['ADBE Effect Parade']:
                if fx.match_name == 'ADBE Geometry2':
                    geom_fx.append(fx.name)
        except Exception:
            pass
        text_skews = []
        is_text = type(lyr).__name__ == 'TextLayer'
        if is_text:
            try:
                for anim in lyr['ADBE Text Properties']['ADBE Text Animators']:
                    for prop in anim['ADBE Text Animator Properties']:
                        if prop.match_name == 'ADBE Text Skew':
                            text_skews.append(float(prop.value))
            except Exception:
                pass
        layers.append({
            'name': lyr.name,
            'index': lyr.index,
            'enabled': lyr.enabled,
            'null': bool(getattr(lyr, 'null_layer', False)),
            'is_text': is_text,
            'parent_index': lyr.parent.index if lyr.parent else None,
            'parent_name': lyr.parent.name if lyr.parent else None,
            'source': lyr.source.name if getattr(lyr, 'source', None) else None,
            'source_file': str(lyr.source.file) if getattr(lyr, 'source', None) and getattr(lyr.source, 'file', None) else None,
            'pos': list(lyr.transform.position.value),
            'anchor': list(lyr.transform.anchor_point.value),
            'scale': list(lyr.transform.scale.value),
            'rot': float(lyr.transform.rotation.value),
            'geom_fx': geom_fx,
            'text_skews': text_skews,
        })
    report['comps'].append({'name': comp.name, 'width': comp.width, 'height': comp.height, 'layers': layers})
print(json.dumps(report))
`;
  const {stdout} = await run(python, ['-c', inspector, result.project], {env: {...process.env, PYTHONUTF8: '1'}});
  const parsed = JSON.parse(stdout);
  const findComp = name => parsed.comps.find(c => c.name === name);

  // Confirm ZERO ADBE Geometry2 effects and ZERO ADBE Text Skew animators anywhere
  for (const c of parsed.comps) {
    for (const l of c.layers) {
      assert.equal(l.geom_fx.length, 0, `AE ${aeVersion}: ${c.name}/${l.name} must NOT use ADBE Geometry2`);
      assert.equal(l.text_skews.length, 0, `AE ${aeVersion}: ${c.name}/${l.name} must NOT use ADBE Text Skew`);
    }
  }

  const noMatteNames = new Set(['Skew_plain_fill', 'Skew_plain_fit', 'Rounding_fill', 'Skewed_frame', 'Nested_skew_img']);
  for (const im of packet.images) {
    const innerCompName = im.name + ' 原图';
    const innerComp = findComp(innerCompName);
    assert.ok(innerComp, `AE ${aeVersion}: missing upright inner comp ${innerCompName}`);

    // Tight upright inner comp (no effect padding)
    if (im.nodeMatrix && !im.imageMatrix) {
      assert.equal(innerComp.width, Math.max(4, Math.ceil(im.cw ?? im.w)), `AE ${aeVersion} ${im.name}: tight inner comp width`);
      assert.equal(innerComp.height, Math.max(4, Math.ceil(im.ch ?? im.h)), `AE ${aeVersion} ${im.name}: tight inner comp height`);
    }

    // Inside upright precomp: footage must be upright (rot === 0, uniform positive scale)
    const imgLyr = innerComp.layers.find(l => l.source_file);
    assert.ok(imgLyr, `AE ${aeVersion}: missing upright footage in ${innerCompName}`);
    assertClose(imgLyr.rot, 0, 1e-6, `AE ${aeVersion} ${innerCompName} inner rotation must be 0`);
    assert.ok(imgLyr.scale[0] > 0 && imgLyr.scale[1] > 0, `AE ${aeVersion} ${innerCompName} inner scale must be upright positive`);
    const nw = im.natW || 160, nh = im.natH || 80;
    const expectedBytes = bytesBySize[`${nw}x${nh}`];
    assert.deepEqual(await fs.readFile(imgLyr.source_file), expectedBytes, `AE ${aeVersion} ${im.name}: original image bytes preserved`);

    // Uncropped skewed images (including 679x382 rounding) must have ZERO matte layers inside or outside
    if (noMatteNames.has(im.name)) {
      assert.equal(innerComp.layers.length, 1, `AE ${aeVersion} ${im.name}: uncropped skewed image must NOT have a matte layer`);
      assert.equal(findComp(im.name + ' crop'), undefined, `AE ${aeVersion} ${im.name}: must not create unnecessary crop wrapper`);
    } else if (im.nodeMatrix && !im.imageMatrix) {
      // Rounded/ellipse/genuinely cropped skewed node keeps upright matte inside upright precomp
      assert.equal(innerComp.layers.length, 2, `AE ${aeVersion} ${im.name}: cropped/rounded/ellipse skewed image keeps matte inside upright comp`);
      const matteLyr = innerComp.layers.find(l => l.name.endsWith(' matte'));
      assert.ok(matteLyr && matteLyr.index === imgLyr.index - 1 && matteLyr.rot === 0, `AE ${aeVersion} ${im.name}: upright matte sits directly above footage`);
    }

    // Find the outer precomp layer and its outer skew Null parent
    let outerComp = null, outerLyr = null;
    for (const c of parsed.comps) {
      const hit = c.layers.find(l => l.source === innerCompName);
      if (hit) { outerComp = c; outerLyr = hit; break; }
    }
    assert.ok(outerLyr, `AE ${aeVersion}: missing outer layer referencing ${innerCompName}`);
    assert.ok(outerLyr.parent_index != null, `AE ${aeVersion} ${im.name}: outer precomp layer must be parented to skew Null`);
    const skewNull = outerComp.layers.find(l => l.index === outerLyr.parent_index);
    assert.ok(skewNull && skewNull.null && !skewNull.enabled, `AE ${aeVersion} ${im.name}: parent must be a disabled Null`);
    const matteAbove = outerComp.layers.find(l => l.index === outerLyr.index - 1 && !l.null && l.name.endsWith(' matte'));
    const expectedNullIndex = matteAbove ? matteAbove.index - 1 : outerLyr.index - 1;
    assert.equal(skewNull.index, expectedNullIndex, `AE ${aeVersion} ${im.name}: skew Null must sit directly above outer layer (or its matte)`);
    assertClose(outerLyr.pos[0], 0, 1e-4, `AE ${aeVersion} ${im.name} child local pos X`);
    assertClose(outerLyr.pos[1], 0, 1e-4, `AE ${aeVersion} ${im.name} child local pos Y`);
    assertClose(outerLyr.scale[0], 100, 1e-4, `AE ${aeVersion} ${im.name} child local scale X`);
    assertClose(outerLyr.scale[1], 100, 1e-4, `AE ${aeVersion} ${im.name} child local scale Y`);

    const expected = expectedPixelMatrix(im, nw, nh);
    const got = composeNullParentSkew(skewNull.rot, skewNull.scale, outerLyr.rot, imgLyr.scale);
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `AE ${aeVersion} ${im.name} reconstructed M[${k}]`);
    }
  }

  // Verify every skewed editable text layer has an upright inner precomp + outer Null parent
  const skewedTexts = (packet.texts || []).filter(t => t.nodeMatrix || t.skewX);
  assert.ok(skewedTexts.length >= 4, `AE ${aeVersion}: expected at least 4 skewed texts`);
  for (const t of skewedTexts) {
    const innerCompName = t.singleLayer ? t.name : (t.name + ' 原文字');
    const innerComp = findComp(innerCompName);
    assert.ok(innerComp, `AE ${aeVersion}: missing upright inner text comp ${innerCompName}`);
    const innerTxt = innerComp.layers.find(l => l.is_text);
    assert.ok(innerTxt, `AE ${aeVersion}: missing editable upright TextLayer inside ${innerCompName}`);
    assertClose(innerTxt.rot, 0, 1e-6, `AE ${aeVersion} text ${t.name}: inner text rotation must be 0`);
    assertClose(innerTxt.scale[0], 100, 1e-4, `AE ${aeVersion} text ${t.name}: inner text scale X must be 100`);
    assertClose(innerTxt.scale[1], 100, 1e-4, `AE ${aeVersion} text ${t.name}: inner text scale Y must be 100`);
    assert.equal(innerTxt.parent_index, null, `AE ${aeVersion} text ${t.name}: inner text must NOT be skewed/parented`);

    let hostComp = null, outerLyr = null;
    for (const c of parsed.comps) {
      const hit = c.layers.find(l => l.source === innerCompName);
      if (hit) { hostComp = c; outerLyr = hit; break; }
    }
    assert.ok(outerLyr, `AE ${aeVersion}: missing outer precomp layer referencing ${innerCompName}`);
    assert.ok(outerLyr.parent_index != null, `AE ${aeVersion} text ${t.name}: outer precomp layer must be parented to skew Null`);
    const skewNull = hostComp.layers.find(l => l.index === outerLyr.parent_index);
    assert.ok(skewNull && skewNull.null && !skewNull.enabled, `AE ${aeVersion} text ${t.name}: parent must be disabled Null`);
    const matteAbove = hostComp.layers.find(l => l.index === outerLyr.index - 1 && !l.null && l.name.endsWith(' matte'));
    const expectedNullIndex = matteAbove ? matteAbove.index - 1 : outerLyr.index - 1;
    assert.equal(skewNull.index, expectedNullIndex, `AE ${aeVersion} text ${t.name}: skew Null sits directly above outer precomp (or its matte)`);
    assertClose(outerLyr.pos[0], 0, 1e-4, `AE ${aeVersion} text ${t.name} local pos X`);
    assertClose(outerLyr.pos[1], 0, 1e-4, `AE ${aeVersion} text ${t.name} local pos Y`);
    const expected = expectedTextMatrix(t);
    const got = composeNullParentSkew(skewNull.rot, skewNull.scale, outerLyr.rot);
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `AE ${aeVersion} text ${t.name} reconstructed M[${k}]`);
    }
  }
}

async function verifyAeShapeBuilder(packet) {
  const parserSrc = await fs.readFile(path.resolve(__dirname, '../host/figma/svgParser.js'), 'utf8');
  const jsxSrc = await fs.readFile(path.resolve(__dirname, '../host/figma/aeShapeBuilder.jsx'), 'utf8');
  const allComps = [];
  let nextCompId = 1;

  function makePropBag(initial = {}) {
    const store = {...initial};
    return {
      value: initial.value,
      _store: store,
      get numProperties() { return (store._list || []).length; },
      property(key) {
        if (typeof key === 'number') return (store._list || [])[key - 1];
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
  class TextLayer {}
  function makeComp(name, width, height) {
    const list = [];
    const comp = new CompItem();
    comp.id = nextCompId++;
    function makeLayer(kind, source) {
      const lyr = kind === 'text' ? new TextLayer() : {};
      Object.assign(lyr, {
        kind, source: source || null, name: '', enabled: true, parent: null, containingComp: comp,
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
          'ADBE Text Properties': makePropBag({
            'ADBE Text Document': makePropBag({
              value: {
                characterRange() { return {}; },
              },
            }),
            'ADBE Text Animators': makePropBag(),
          }),
        }),
        property(k) { return this._props.property(k); },
        sourceRectAtTime() { return {left: 0, top: -16, width: 80, height: 20}; },
        moveBefore(other) {
          const i = list.indexOf(this); if (i >= 0) list.splice(i, 1);
          list.splice(list.indexOf(other), 0, this);
        },
        moveAfter(other) {
          const i = list.indexOf(this); if (i >= 0) list.splice(i, 1);
          list.splice(list.indexOf(other) + 1, 0, this);
        },
        setTrackMatte(mt, type) { this._matte = mt; this._matteType = type; },
        remove() { const i = list.indexOf(this); if (i >= 0) list.splice(i, 1); },
      });
      Object.defineProperty(lyr, 'index', {get() { return this.containingComp._layers.indexOf(this) + 1; }});
      list.unshift(lyr);
      return lyr;
    }
    Object.defineProperty(comp, 'numLayers', {get() { return list.length; }});
    Object.assign(comp, {
      name, width, height, duration: 10, frameRate: 30, time: 0, _layers: list,
      layer(idx) { return list[idx - 1]; },
      layers: {
        add(src) { return makeLayer(src instanceof CompItem ? 'comp' : 'av', src); },
        addNull() { return makeLayer('null'); },
        addShape() { return makeLayer('shape'); },
        addText(chars) { const l = makeLayer('text'); l._text = chars; return l; },
        addBoxText(size, chars) { const l = makeLayer('text'); l._boxSize = Array.from(size); l._text = chars; return l; },
        precompose(indices, pcName) {
          const arr = Array.from(indices);
          const sorted = [...arr].sort((a, b) => a - b);
          assert.deepEqual(arr, sorted, 'precompose indices must be ascending');
          const members = arr.map(i => list[i - 1]);
          for (const m of members) list.splice(list.indexOf(m), 1);
          const sub = makeComp(pcName, width, height);
          for (const m of members) {
            m.containingComp = sub;
            sub._layers.push(m);
          }
          makeLayer('comp', sub);
          return sub;
        },
      },
    });
    allComps.push(comp);
    return comp;
  }

  const dimsByFile = {};
  const hostImages = packet.images.map((im, i) => {
    const file = `${String(i).padStart(4, '0')}.png`;
    dimsByFile[file] = {width: im.natW || 160, height: im.natH || 80};
    return {...im, file};
  });

  const rootComp = makeComp('Main', 1200, 620);
  const sandbox = {
    CompItem, FootageItem, TextLayer,
    TrackMatteType: {ALPHA: 1, LUMA: 2},
    BlendingMode: {NORMAL: 1},
    ParagraphJustification: {LEFT_JUSTIFY: 1, CENTER_JUSTIFY: 2, RIGHT_JUSTIFY: 3, FULL_JUSTIFY_LASTLINE_LEFT: 4},
    Shape: function Shape() {},
    File: Object.assign(function File(p) { this.fsName = p; this.exists = true; }, {encode: s => s}),
    ImportOptions: function ImportOptions(f) { this.file = f; },
    app: {
      beginUndoGroup() {}, endUndoGroup() {},
      project: {
        numItems: 0,
        item() { return null; },
        items: {addComp(name, w, h) { return makeComp(name, w, h); }},
        importFile(io) {
          const base = path.basename(io.file.fsName);
          const d = dimsByFile[base] || {width: 160, height: 80};
          return Object.assign(new FootageItem(), d);
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(parserSrc, sandbox);
  vm.runInContext(jsxSrc, sandbox);

  const madeImgs = sandbox.AEShapeBuilder.buildImages(rootComp, hostImages, '/tmp/assets', []);
  assert.equal(madeImgs, hostImages.length, 'AE importer must build every skewed image: ' + sandbox.AEShapeBuilder.getDiag());
  const madeTexts = sandbox.AEShapeBuilder.buildText(rootComp, packet.texts);
  assert.equal(madeTexts, packet.texts.length, 'AE importer must build every text layer: ' + sandbox.AEShapeBuilder.getDiag());

  // Record original Null position of Nested_skew_img before organize()
  const nestedInner = allComps.find(c => c.name === 'Nested_skew_img 原图');
  const nestedOuterBefore = rootComp._layers.find(l => l.source === nestedInner);
  const nestedNullBeforePos = Array.from(nestedOuterBefore.parent.property('ADBE Transform Group').property('ADBE Position').value);

  // Run organize() so Skew group precomposes its skewed image + skewed text + their Null parents together
  const groupContainers = (packet.containers || []).filter(c => c.name === 'Skew group');
  assert.equal(groupContainers.length, 1, 'Expected Skew group container in packet');
  const organized = sandbox.AEShapeBuilder.organize(rootComp, groupContainers);
  assert.equal(organized, 1, 'organize() must build Skew group precomp: ' + sandbox.AEShapeBuilder.getDiag());

  // Verify Skew group precomp kept Null parents together and did NOT double-shift parented children!
  const grpComp = allComps.find(c => c.name === 'Skew group');
  assert.ok(grpComp, 'JSX: missing Skew group precomp after organize()');
  const nestedTxtInner = allComps.find(c => c.name === 'Nested skew txt 原文字');
  assert.ok(nestedTxtInner, 'JSX: missing upright inner text comp for Nested skew txt');
  const grpImgLyr = grpComp._layers.find(l => l.source === nestedInner);
  const grpTxtLyr = grpComp._layers.find(l => l.source === nestedTxtInner);
  assert.ok(grpImgLyr && grpImgLyr.parent && grpImgLyr.parent.containingComp === grpComp, 'JSX organize(): skewed image Null moved into group precomp');
  assert.ok(grpTxtLyr && grpTxtLyr.parent && grpTxtLyr.parent.containingComp === grpComp, 'JSX organize(): skewed text Null moved into group precomp');
  assert.deepEqual(Array.from(grpImgLyr.property('ADBE Transform Group').property('ADBE Position').value), [0, 0, 0],
    'JSX organize(): parented skewed image child must NOT be double-shifted');
  assert.deepEqual(Array.from(grpTxtLyr.property('ADBE Transform Group').property('ADBE Position').value), [0, 0, 0],
    'JSX organize(): parented skewed text child must NOT be double-shifted');
  const gc = groupContainers[0];
  const expectedDx = -Math.floor(gc.x + 1e-6), expectedDy = -Math.floor(gc.y + 1e-6);
  const movedNullPos = grpImgLyr.parent.property('ADBE Transform Group').property('ADBE Position').value;
  assertClose(movedNullPos[0], nestedNullBeforePos[0] + expectedDx, 1e-4, 'JSX organize(): Null X shifted by precomp origin');
  assertClose(movedNullPos[1], nestedNullBeforePos[1] + expectedDy, 1e-4, 'JSX organize(): Null Y shifted by precomp origin');

  // Verify ZERO ADBE Geometry2 effects anywhere in JSX comps
  for (const c of allComps) {
    for (const l of c._layers) {
      const fxList = l.property('ADBE Effect Parade')._store._list || [];
      assert.equal(fxList.filter(fx => fx.matchName === 'ADBE Geometry2').length, 0, `JSX ${c.name}/${l.name}: must NOT carry ADBE Geometry2`);
    }
  }

  const noMatteNames = new Set(['Skew_plain_fill', 'Skew_plain_fit', 'Rounding_fill', 'Skewed_frame', 'Nested_skew_img']);
  for (const im of packet.images) {
    const innerComp = allComps.find(c => c.name === im.name + ' 原图');
    assert.ok(innerComp, `JSX: missing upright inner comp for ${im.name}`);
    const imgLyr = innerComp._layers.find(l => l.kind === 'av');
    assert.ok(imgLyr, `JSX: missing upright footage inside ${innerComp.name}`);
    assertClose(imgLyr.property('ADBE Transform Group').property('ADBE Rotate Z').value, 0, 1e-6, `JSX ${im.name} inner rotation must be 0`);
    if (noMatteNames.has(im.name)) {
      assert.equal(innerComp._layers.length, 1, `JSX ${im.name}: uncropped skewed image must NOT have a matte`);
    } else if (im.nodeMatrix && !im.imageMatrix) {
      assert.equal(innerComp._layers.length, 2, `JSX ${im.name}: cropped/rounded/ellipse skewed image keeps matte inside upright comp`);
    }
    let outerLyr = null;
    for (const c of allComps) {
      const hit = c._layers.find(l => l.source === innerComp);
      if (hit) { outerLyr = hit; break; }
    }
    assert.ok(outerLyr && outerLyr.parent && outerLyr.parent.kind === 'null' && !outerLyr.parent.enabled,
      `JSX ${im.name}: outer layer must parent to disabled skew Null`);
    const imgMatteAbove = outerLyr.containingComp._layers.find(l => l.index === outerLyr.index - 1 && l.kind !== 'null' && /matte/.test(l.name));
    assert.equal(outerLyr.parent.index, imgMatteAbove ? imgMatteAbove.index - 1 : outerLyr.index - 1,
      `JSX ${im.name}: skew Null must sit directly above outer layer (or its matte)`);
    const nullTg = outerLyr.parent.property('ADBE Transform Group');
    const outerTg = outerLyr.property('ADBE Transform Group');
    const innerTg = imgLyr.property('ADBE Transform Group');
    const expected = expectedPixelMatrix(im, im.natW || 160, im.natH || 80);
    const got = composeNullParentSkew(
      nullTg.property('ADBE Rotate Z').value,
      nullTg.property('ADBE Scale').value,
      outerTg.property('ADBE Rotate Z').value,
      innerTg.property('ADBE Scale').value
    );
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `JSX ${im.name} M[${k}]`);
    }
  }

  // Verify skewed editable text layers in JSX use upright inner precomp + outer Null parent
  const skewedTexts = packet.texts.filter(t => t.nodeMatrix || t.skewX);
  for (const t of skewedTexts) {
    const innerComp = allComps.find(c => c.name === (t.singleLayer ? t.name : (t.name + ' 原文字')));
    assert.ok(innerComp, `JSX text ${t.name}: missing upright inner text comp`);
    const innerTxt = innerComp._layers.find(l => l.kind === 'text');
    assert.ok(innerTxt, `JSX text ${t.name}: missing upright editable TextLayer inside inner comp`);
    assertClose(innerTxt.property('ADBE Transform Group').property('ADBE Rotate Z').value, 0, 1e-6, `JSX text ${t.name}: inner rotation must be 0`);
    assert.equal(innerTxt.parent, null, `JSX text ${t.name}: inner text must NOT be skewed`);
    if (t.box) {
      assert.deepEqual(innerTxt._boxSize, [t.lw, t.lh], `JSX text ${t.name}: skewed box text must use unskewed [lw, lh]`);
    }
    let outerLyr = null;
    for (const c of allComps) {
      const hit = c._layers.find(l => l.source === innerComp);
      if (hit) { outerLyr = hit; break; }
    }
    assert.ok(outerLyr && outerLyr.parent && outerLyr.parent.kind === 'null' && !outerLyr.parent.enabled,
      `JSX text ${t.name}: outer precomp layer must parent to disabled skew Null`);
    const txtMatteAbove = outerLyr.containingComp._layers.find(l => l.index === outerLyr.index - 1 && l.kind !== 'null' && /matte/.test(l.name));
    assert.equal(outerLyr.parent.index, txtMatteAbove ? txtMatteAbove.index - 1 : outerLyr.index - 1,
      `JSX text ${t.name}: skew Null must sit directly above outer precomp (or its matte)`);
    const nullTg = outerLyr.parent.property('ADBE Transform Group');
    const outerTg = outerLyr.property('ADBE Transform Group');
    const expected = expectedTextMatrix(t);
    const got = composeNullParentSkew(
      nullTg.property('ADBE Rotate Z').value,
      nullTg.property('ADBE Scale').value,
      outerTg.property('ADBE Rotate Z').value
    );
    for (let k = 0; k < 4; k++) {
      assertClose(got[k], expected[k], 1e-4, `JSX text ${t.name} M[${k}]`);
    }
  }
}

async function verifyPsd(packet, bytesBySize, label) {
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
    const nw = im.natW || 160, nh = im.natH || 80;
    const expectedBytes = bytesBySize[`${nw}x${nh}`];
    assert.ok(lyr && lyr.placedLayer, `PSD (${label}) ${im.name}: must be a Smart Object`);
    assert.deepEqual([lyr.placedLayer.width, lyr.placedLayer.height], [nw, nh], `PSD (${label}) ${im.name}: Smart Object holds unskewed original size`);
    const linked = (psd.linkedFiles || []).find(f => f.id === lyr.placedLayer.id);
    assert.ok(linked && Buffer.from(linked.data).equals(expectedBytes), `PSD (${label}) ${im.name}: Smart Object holds exact unskewed original bytes`);
    const tf = lyr.placedLayer.transform;
    const dot = (tf[2] - tf[0]) * (tf[6] - tf[0]) + (tf[3] - tf[1]) * (tf[7] - tf[1]);
    assert.ok(Math.abs(dot) > 100, `PSD (${label}) ${im.name}: Smart Object transform must carry skew`);
  }

  // Uncropped skewed images (including 679x382 rounding!) must NOT have an unnecessary vectorMask
  for (const name of ['Skew_plain_fill', 'Skew_plain_fit', 'Rounding_fill', 'Skewed_frame', 'Nested_skew_img']) {
    const lyr = allLayers.find(l => l.name === name);
    assert.equal(lyr.vectorMask, undefined, `PSD (${label}) ${name}: uncropped skewed image must NOT have a vectorMask`);
  }

  // Genuinely cropped, rounded & ellipse skewed images DO keep their skewed vectorMask
  for (const name of ['Skew_cropped_fill', 'Skew_rounded_fill', 'Skew_flipped_ellipse']) {
    const lyr = allLayers.find(l => l.name === name);
    assert.ok(lyr && lyr.vectorMask, `PSD (${label}) ${name}: genuinely cropped/rounded/ellipse image keeps vectorMask`);
  }

  const ellipse = allLayers.find(l => l.name === 'Skew_flipped_ellipse');
  assert.ok(ellipse && ellipse.imageData, `PSD (${label}) Skew_flipped_ellipse has imageData`);
  const {width, height, data} = ellipse.imageData;
  const midIdx = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  assert.ok(data[midIdx + 3] > 0, `PSD (${label}) Skew_flipped_ellipse center opaque`);
  assert.equal(data[(width - 1) * 4 + 3], 0, `PSD (${label}) Skew_flipped_ellipse top-right exterior transparent`);
  assert.equal(data[((height - 1) * width) * 4 + 3], 0, `PSD (${label}) Skew_flipped_ellipse bottom-left exterior transparent`);

  // Every skewed text layer must be an editable Smart Object (.psb) holding an unskewed upright Type Layer,
  // with the skew transform applied on the outer Smart Object itself!
  for (const t of (packet.texts || []).filter(tt => tt.nodeMatrix || tt.skewX)) {
    const lyr = allLayers.find(l => l.name === t.name);
    assert.ok(lyr && lyr.placedLayer, `PSD (${label}) text ${t.name}: must be a Smart Object`);
    const linked = (psd.linkedFiles || []).find(f => f.id === lyr.placedLayer.id);
    assert.ok(linked && linked.name.endsWith('.psb') && linked.type === '8BPB',
      `PSD (${label}) text ${t.name}: Smart Object must embed a .psb document`);
    const innerDoc = readPsd(linked.data, {useImageData: true});
    assert.equal(innerDoc.children.length, 1, `PSD (${label}) text ${t.name}: inner .psb holds the single upright text layer`);
    const innerTxt = innerDoc.children[0];
    assert.ok(innerTxt && innerTxt.text, `PSD (${label}) text ${t.name}: inner .psb layer must be editable Type Layer`);
    const expStr = t.segs ? t.segs.map(s => s.characters).join('') : t.characters;
    assert.equal(innerTxt.text.text, expStr, `PSD (${label}) text ${t.name}: inner editable text content preserved`);
    assert.deepEqual(innerTxt.text.transform.slice(0, 4), [1, 0, 0, 1],
      `PSD (${label}) text ${t.name}: inner text layer must be upright/unskewed`);
    // Outer Smart Object corners must reconstruct the exact Figma affine matrix
    const tf = lyr.placedLayer.transform;
    const iw = lyr.placedLayer.width, ih = lyr.placedLayer.height;
    const exp = expectedTextMatrix(t);
    assertClose((tf[2] - tf[0]) / iw, exp[0], 1e-4, `PSD (${label}) text ${t.name} outer M[0]`);
    assertClose((tf[3] - tf[1]) / iw, exp[1], 1e-4, `PSD (${label}) text ${t.name} outer M[1]`);
    assertClose((tf[6] - tf[0]) / ih, exp[2], 1e-4, `PSD (${label}) text ${t.name} outer M[2]`);
    assertClose((tf[7] - tf[1]) / ih, exp[3], 1e-4, `PSD (${label}) text ${t.name} outer M[3]`);
    assert.ok(lyr.imageData && lyr.imageData.width > 0 && lyr.imageData.height > 0,
      `PSD (${label}) text ${t.name}: outer Smart Object carries valid preview imageData`);
    if (t.psdPreview && t.psdPreview._real) {
      assert.ok(lyr.imageData.data[3] > 0, `PSD (${label}) text ${t.name}: decoded Figma preview pixels are opaque`);
    }
  }
  // Unskewed text stays a normal live Type Layer (not wrapped in a Smart Object)
  const normalTxt = allLayers.find(l => l.name === 'Editable label');
  assert.ok(normalTxt && normalTxt.text && !normalTxt.placedLayer,
    `PSD (${label}): unskewed text stays a normal editable Type Layer`);
}

async function verifyWeb(packet, tempDir) {
  const outDir = path.join(tempDir, 'web');
  await exportWeb(packet, outDir);
  const html = await fs.readFile(path.join(outDir, 'index.html'), 'utf8');
  const css = await fs.readFile(path.join(outDir, 'style.css'), 'utf8');
  const matrixImages = html.match(/<image [^>]*transform="matrix\([^)]+\)"/g) || [];
  assert.equal(matrixImages.length, packet.images.length, 'Every skewed image in HTML must render via SVG matrix(...)');
  // Uncropped skewed images (plainFill, plainFit, roundingFill, frameBg, nestedSkewImg) must NOT emit <clipPath>;
  // only croppedFill, roundedFill, ellipseFit, skewedCrop, maskedSkew (= 5) have clip paths.
  const clipPaths = html.match(/<clipPath id="f2a-iclip-\d+">/g) || [];
  assert.equal(clipPaths.length, 5, `Expected exactly 5 clipPaths (none for uncropped/rounding skewed images), got ${clipPaths.length}`);
  assert.match(html, /<clipPath id="f2a-iclip-\d+"><(?:rect|path)[^>]*transform="matrix\(/, 'Skewed rounded matte carries matrix(...)');
  assert.match(html, /<clipPath id="f2a-iclip-\d+"><ellipse[^>]*transform="matrix\(/, 'Skewed ellipse matte carries matrix(...)');
  // Skewed editable text layers emit CSS transform: matrix(a, b, c, d, 0, 0) in style.css
  const skewedNodeTexts = (packet.texts || []).filter(t => t.nodeMatrix);
  const cssTextMatrices = css.match(/transform: matrix\([^)]+, 0, 0\);/g) || [];
  assert.equal(cssTextMatrices.length, skewedNodeTexts.length, 'Every nodeMatrix skewed text must emit CSS transform: matrix(...)');
  assert.match(css, /transform: rotate\(12deg\) skewX\(-18deg\);/, 'Legacy skewX text emits CSS rotate + skewX');
}

async function check() {
  const raw2x1 = png(160, 80);
  const raw16x9 = png(1920, 1080);
  const bytesBySize = {'160x80': raw2x1, '1920x1080': raw16x9};
  const {
    root, plainFill, plainFit, roundingFill, croppedFill, roundedFill, ellipseFit,
    skewedCrop, maskedSkew, skewPlainText, skewRichText, skewBoxText,
  } = buildSkewScene();
  const h = harness(root);
  h.figma.getImageByHash = hash => {
    const is16x9 = hash === 'photo16x9';
    return {
      getBytesAsync: async () => (is16x9 ? raw16x9 : raw2x1),
      getSizeAsync: async () => (is16x9 ? {width: 1920, height: 1080} : {width: 160, height: 80}),
    };
  };

  // 1) With preserveSkew: true in original mode (imageCrops disabled): all 10 skewed image primitives + skewed editable texts export cleanly
  const resOrig = await h.run(true, true, true, false, {
    target: 'aep', rasterScale: 'original', nativeImageMasks: true, preserveSkew: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: false, masks: false, booleans: false},
  });
  assert.equal(resOrig.ship.preserveSkew, true);
  const packetOrig = addLegacySkewXText(assemblePacket(h, resOrig.ship));
  assert.equal(packetOrig.images.length, 10);
  assert.ok(packetOrig.images.every(im => im.rasterScale === null && im.originalImage === true));
  for (const n of [plainFill, plainFit, roundingFill, croppedFill, roundedFill, ellipseFit]) {
    assert.ok(packetOrig.images.find(im => im.sourceId === n.id).nodeMatrix, `Missing nodeMatrix for ${n.name}`);
  }
  assert.ok(packetOrig.images.find(im => im.sourceId === skewedCrop.id).imageMatrix);
  assert.ok(packetOrig.images.find(im => im.sourceId === maskedSkew.id).maskId);
  for (const tn of [skewPlainText, skewRichText, skewBoxText]) {
    const collected = packetOrig.texts.find(t => t.sourceId === tn.id);
    assert.ok(collected && Array.isArray(collected.nodeMatrix) && collected.nodeMatrix.length === 6,
      `Collector must emit rebased 6-element nodeMatrix for skewed text ${tn.name}`);
    assertClose(collected.nodeMatrix[4], tn.absoluteTransform[0][2] - 10, 1e-4, `${tn.name} rebased tx`);
    assertClose(collected.nodeMatrix[5], tn.absoluteTransform[1][2] - 10, 1e-4, `${tn.name} rebased ty`);
  }

  // 2) Default 1x PSD export with preserveSkew: true (NOT 'original'): skewed images AND skewed texts MUST become editable Smart Objects in PSD
  const textPreviewPng = png(48, 24);
  skewPlainText.exportAsync = async opts => opts.format === 'PNG' ? textPreviewPng : Buffer.from('<svg/>');
  const res1x = await h.run(true, true, true, false, {
    target: 'psd', rasterScale: 1, nativeImageMasks: true, preserveSkew: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: true, masks: false, booleans: false},
  });
  const packet1x = addLegacySkewXText(assemblePacket(h, res1x.ship));
  const plainTxt1x = packet1x.texts.find(t => t.sourceId === skewPlainText.id);
  assert.ok(plainTxt1x && plainTxt1x.psdPreview && plainTxt1x.psdPreview.data, 'PSD export captures preview PNG for skewed text Smart Object');
  plainTxt1x.psdPreview._real = true;
  const skewed1x = {...packet1x, images: packet1x.images.filter(im => !im.rasterScale)};
  assert.equal(skewed1x.images.length, 9, '1x PSD keeps 9 unbaked skewed images (all node-skew + masked crop)');
  assert.ok(skewed1x.images.every(im => !im.originalImage), '1x mode does not set originalImage flag');

  // 2b) Default precompLayers: true with preserveSkew: true must NOT double-nest standalone skewed images or skewed texts
  const resSingle = await h.run(true, true, true, false, {
    target: 'aep', rasterScale: 'original', nativeImageMasks: true, precompLayers: true, preserveSkew: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: false, masks: false, booleans: false},
  });
  const packetSingle = assemblePacket(h, resSingle.ship);
  const plainSingle = packetSingle.images.find(im => im.sourceId === plainFill.id);
  assert.equal(plainSingle.singleLayer, true, 'precompLayers: true marks skewed node image as its own singleLayer precomp');
  assert.ok(!packetSingle.containers.some(c => c.singleLayer && c.name === 'Skew plain fill'),
    'precompLayers: true must not create a duplicate outer singleLayer container for a skewed image');
  const textSingle = packetSingle.texts.find(t => t.sourceId === skewPlainText.id);
  assert.equal(textSingle.singleLayer, true, 'precompLayers: true marks skewed text as its own singleLayer precomp');
  assert.ok(!packetSingle.containers.some(c => c.singleLayer && c.name === 'Skew plain text'),
    'precompLayers: true must not create a duplicate outer singleLayer container for a skewed text');

  // 2c) Default preserveSkew: false (unchecked): ALL skewed images and skewed editable texts rasterize flat
  //     (no skew Nulls in AE/AEP, no Smart Objects in PSD), while unskewed editable text & independent masks remain intact.
  const flatPng = png(64, 40);
  const flatScene = buildSkewScene();
  const flatH = harness(flatScene.root);
  flatH.figma.getImageByHash = h.figma.getImageByHash;
  flatH.figma.createRectangle = () => {
    const r = skewedNode('RECTANGLE', 'TempRect', [[1, 0, 0], [0, 1, 0]], 10, 10, {});
    r.resizeWithoutConstraints = (w, h) => { r.width = w; r.height = h; };
    Object.defineProperty(r, 'relativeTransform', {
      set(m) {
        r.absoluteTransform = m;
        const box = boxFromTransform(m, r.width, r.height);
        r.absoluteBoundingBox = box;
        r.absoluteRenderBounds = box;
      },
      get() { return r.absoluteTransform; },
    });
    r.exportAsync = async () => flatPng;
    r.remove = () => { r.removed = true; };
    return r;
  };
  (function patchExport(n) {
    n.exportAsync = async opts => opts.format === 'PNG' ? flatPng : Buffer.from('<svg/>');
    if (n.children) n.children.forEach(patchExport);
  })(flatScene.root);
  const resFlat = await flatH.run(true, true, true, false, {
    target: 'aep', rasterScale: 'original', nativeImageMasks: true, skipReferences: true,
    rasterize: {effects: false, paints: false, imageCrops: false, masks: false, booleans: false},
  });
  assert.equal(resFlat.ship.preserveSkew, false, 'preserveSkew defaults to false');
  const packetFlat = assemblePacket(flatH, resFlat.ship);
  assert.equal(packetFlat.images.length, 14, '10 skewed images + 4 skewed editable texts are all flattened to raster PNGs');
  for (const im of packetFlat.images) {
    assert.equal(im.rasterScale, 1, `${im.name} must be rasterized flat when preserveSkew is off`);
    assert.equal(im.nodeMatrix, null, `${im.name} must not emit nodeMatrix when preserveSkew is off`);
    assert.equal(im.imageMatrix, null, `${im.name} must not emit imageMatrix when preserveSkew is off`);
  }
  const flatMasked = packetFlat.images.find(im => im.sourceId === flatScene.maskedSkew.id);
  assert.ok(flatMasked && flatMasked.maskId, 'Flattened skewed image inside independent mask still preserves its vector mask');
  assert.equal(packetFlat.texts.length, 1, 'Only unskewed editable text stays in texts when preserveSkew is off');
  assert.equal(packetFlat.texts[0].name, 'Editable label');
  assert.ok(packetFlat.nodes.some(n => n.sourceId === flatScene.frameBg.id && n.strokes.length === 1),
    'Skewed container still keeps its vector stroke when image fill is flattened');

  // Vector text mode (outlineTexts: true) keeps skewed text as vector paths even when preserveSkew is false
  const flatVecScene = buildSkewScene();
  const flatVecH = harness(flatVecScene.root);
  flatVecH.figma.getImageByHash = h.figma.getImageByHash;
  flatVecH.figma.createRectangle = flatH.figma.createRectangle;
  (function patchVecExport(n) {
    n.exportAsync = async opts => opts.format === 'PNG' ? flatPng : Buffer.from('<svg/>');
    if (n.type === 'TEXT') n.fillGeometry = [{data: 'M0 0H20V10H0Z', windingRule: 'NONZERO'}];
    if (n.children) n.children.forEach(patchVecExport);
  })(flatVecScene.root);
  const resFlatVec = await flatVecH.run(true, true, true, false, {
    target: 'aep', outlineTexts: true, rasterScale: 1, nativeImageMasks: true, skipReferences: true,
  });
  const packetFlatVec = assemblePacket(flatVecH, resFlatVec.ship);
  assert.equal(packetFlatVec.texts.length, 0, 'Vector text mode emits no text layers');
  assert.equal(packetFlatVec.images.length, 10, 'Vector skewed texts stay vector shapes instead of rasterizing');
  assert.ok(packetFlatVec.nodes.some(n => n.sourceId === flatVecScene.skewPlainText.id),
    'Skewed vector text remains in shape nodes when preserveSkew is off');

  // 3) Degenerate (zero-area) skewed image & text matrices must be rejected with exact source nodeId
  const badImg = skewedNode('RECTANGLE', 'Degenerate img', [[1, 1, 0], [1, 1, 0]], 100, 60, {
    fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}],
  });
  const badImgH = harness(group('BadImg', [badImg]));
  badImgH.figma.getImageByHash = h.figma.getImageByHash;
  await badImgH.context.exportSelectionSVG(true, true, true, true, true, false, {target: 'aep', skipReferences: true});
  const badImgErr = badImgH.messages.find(m => m.type === 'error');
  assert.ok(badImgErr && /零面积/.test(badImgErr.message) && badImgErr.nodeId === badImg.id, 'Degenerate image matrix must fail with layer locator');

  const badTxt = skewedNode('TEXT', 'Degenerate text', [[1, 1, 0], [1, 1, 0]], 100, 30, {
    characters: 'Bad', fills: [{type: 'SOLID', color: {r: 0, g: 0, b: 0}}],
  });
  const badTxtH = harness(group('BadTxt', [badTxt]));
  await badTxtH.context.exportSelectionSVG(true, true, true, true, true, false, {target: 'aep', skipReferences: true});
  const badTxtErr = badTxtH.messages.find(m => m.type === 'error');
  assert.ok(badTxtErr && /零面积/.test(badTxtErr.message) && badTxtErr.nodeId === badTxt.id, 'Degenerate text matrix must fail with layer locator');

  // 4) End-to-end verification across AEP (AE 26 & 22 + singleLayer), AE JSX (+ organize()), PSD (1x & original), and Web
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-skewed-images-'));
  try {
    await verifyAep(packetOrig, bytesBySize, tempDir, '26.0');
    await verifyAep(packetOrig, bytesBySize, tempDir, '22.0');
    // Also verify precompLayers: true (singleLayer) skewed image & text export cleanly to AEP without double-nesting
    const singleOut = path.join(tempDir, 'aep-single');
    const singleRes = await exportAep({...packetSingle, aeVersion: '26.0'}, singleOut);
    assert.equal(singleRes.warnings.length, 0, JSON.stringify(singleRes.warnings));
    const py = process.env.F2A_PYTHON || path.resolve(__dirname, '../.venv-aep/Scripts/python.exe');
    const {stdout: sOut} = await run(py, ['-c', `
import json, sys, py_aep
p = py_aep.parse(sys.argv[1]).project
res = [{'name': c.name, 'label': int(c.label), 'layers': [{'name': l.name, 'src': l.source.name if getattr(l, 'source', None) else None, 'parent': l.parent.name if l.parent else None, 'is_text': type(l).__name__ == 'TextLayer', 'rot': float(l.transform.rotation.value), 'label': int(l.label)} for l in c.layers]} for c in p.compositions]
print(json.dumps(res))
`, singleRes.project], {env: {...process.env, PYTHONUTF8: '1'}});
    const singleComps = JSON.parse(sOut);
    const txtYellow = singleComps.find(c => c.name === 'Skew plain text');
    assert.ok(txtYellow && txtYellow.label === 2, 'singleLayer skewed text inner comp must be yellow and named without suffix');
    assert.ok(txtYellow.layers.some(l => l.is_text && Math.abs(l.rot) < 1e-6 && !l.parent), 'singleLayer skewed text inner layer must be upright editable TextLayer');
    const txtOuter = singleComps.flatMap(c => c.layers).find(l => l.src === 'Skew plain text');
    assert.ok(txtOuter && txtOuter.label === 2 && txtOuter.parent === 'Skew plain text 倾斜', 'singleLayer skewed text outer precomp layer must be yellow and parented to skew Null');
    await verifyAeShapeBuilder(packetOrig);
    await verifyPsd(packetOrig, bytesBySize, 'original');
    await verifyPsd(skewed1x, bytesBySize, '1x');
    await verifyWeb(packetOrig, tempDir);

    // 5) Verify flattened (preserveSkew: false) packet produces ZERO skew Nulls in AEP and ZERO Smart Objects in PSD
    const flatAepDir = path.join(tempDir, 'aep-flat');
    const flatAepRes = await exportAep({...packetFlat, aeVersion: '26.0'}, flatAepDir);
    assert.equal(flatAepRes.warnings.length, 0, JSON.stringify(flatAepRes.warnings));
    const {stdout: flatOut} = await run(py, ['-c', `
import json, sys, py_aep
p = py_aep.parse(sys.argv[1]).project
nulls = [l.name for c in p.compositions for l in c.layers if getattr(l, 'null_layer', False) or l.name.endswith(' 倾斜')]
parents = [l.parent.name for c in p.compositions for l in c.layers if l.parent is not None]
print(json.dumps({'nulls': nulls, 'parents': parents}))
`, flatAepRes.project], {env: {...process.env, PYTHONUTF8: '1'}});
    const flatReport = JSON.parse(flatOut);
    assert.deepEqual(flatReport.nulls, [], 'Flattened AEP must create zero skew Null layers');
    assert.deepEqual(flatReport.parents, [], 'Flattened AEP must have zero skew parent links');

    const {buffer: flatPsdBuf} = await buildPsdBuffer(packetFlat);
    const flatPsd = readPsd(new Uint8Array(flatPsdBuf), {useImageData: true, skipCompositeImageData: true, skipThumbnail: true});
    const flatPsdLayers = [];
    (function walkPsd(children) {
      for (const ch of children || []) {
        flatPsdLayers.push(ch);
        if (ch.children) walkPsd(ch.children);
      }
    })(flatPsd.children);
    assert.equal(flatPsdLayers.filter(l => l.placedLayer).length, 0, 'Flattened PSD must create zero Smart Objects');
    assert.equal((flatPsd.linkedFiles || []).length, 0, 'Flattened PSD must embed zero linked Smart Object files');
    assert.ok(flatPsdLayers.some(l => l.name === 'Editable label' && l.text && !l.placedLayer),
      'Flattened PSD keeps unskewed text as a live Type Layer');
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
  console.log('PASS: preserveSkew opt-in (upright precomp + outer Null parent, PSD Smart Objects, Web matrix) and default flat rasterization (zero skew Nulls / zero Smart Objects) verified');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
