'use strict';

const assert = require('node:assert/strict');
const {node, harness} = require('./export-options.cjs');
const {normalize} = require('../scripts/aep/packet.cjs');
const {buildPsdBuffer} = require('../scripts/psd/writer.cjs');
const {readPsd} = require('../scripts/psd/ag-psd.cjs');
const {renderWebBundle} = require('../scripts/web/writer.cjs');
const white = {type: 'SOLID', color: {r: 1, g: 1, b: 1}};
const black = {type: 'SOLID', color: {r: 0, g: 0, b: 0}};
const geo = data => ({data, windingRule: 'NONZERO'});
const rect = (name, props) => node('RECTANGLE', name, {
  fillGeometry: [geo('M0 0H100V60H0Z')], fills: [white], children: [], ...props,
});

async function checkOpenPencilBorders() {
  const props = {
    strokes: [black], strokeWeight: 0, strokeTopWeight: 0, strokeRightWeight: 0,
    strokeBottomWeight: 4, strokeLeftWeight: 0,
    strokeGeometry: [geo('M0 56 L0 64 L100 64 L100 56 L0 56 Z')],
  };
  const edges = ['INSIDE','CENTER','OUTSIDE'].map(strokeAlign => rect(strokeAlign, {...props, strokeAlign}));
  const narrow = ['INSIDE','CENTER','OUTSIDE'].map(strokeAlign => rect('Thin '+strokeAlign,
    {...props, strokeAlign, width:15, height:4, strokeBottomWeight:12}));
  const sides = rect('Sides', {...props, strokeTopWeight: 2, strokeRightWeight: 3, strokeLeftWeight: 5, strokeAlign: 'INSIDE'});
  const curved = rect('Curved', {...props, strokeAlign: 'INSIDE', cornerRadius: 12});
  const frame = node('FRAME', 'Frame border', {...props, strokeAlign:'OUTSIDE', clipsContent:true,
    fills:[white], fillGeometry:[geo('M0 0H100V60H0Z')], children:[rect('Child', {})]});
  const h = harness(node('FRAME', 'Page', {children:[...edges,...narrow,sides,curved,frame]}));
  h.figma.__f2aOpenPencil = true;
  h.figma.createRectangle = () => ({});
  const proxy = h.context._tempRectProxy({...props, strokeWeight:4, strokeBottomWeight:0});
  assert.equal(proxy.strokeWeight, 4);
  assert.equal(Object.hasOwn(proxy, 'strokeBottomWeight'), false, 'Writing 0 would disable the uniform border');
  assert.equal(h.context._tempRectProxy(props).strokeBottomWeight, 4);
  for (const target of ['ae','aep','psd','web']) {
    const {ship} = await h.run(true, true, true, false, {target, skipReferences:true, enableClip:true});
    const outline = name => ship.nodes.find(n=>n.name===name).outlinedStrokes[0].paths[0];
    assert.equal(outline('INSIDE').d, 'M0 56H100V60H0Z');
    assert.equal(outline('CENTER').d, 'M0 58H100V62H0Z');
    assert.equal(outline('OUTSIDE').d, 'M0 60H100V64H0Z');
    assert.equal(outline('Thin INSIDE').d, 'M0 0H15V4H0Z');
    assert.equal(outline('Thin CENTER').d, 'M0 0H15V10H0Z');
    assert.equal(outline('Thin OUTSIDE').d, 'M0 4H15V16H0Z');
    assert.equal(outline('Sides').d, 'M0 0L100 0L100 60L0 60ZM5 2L97 2L97 56L5 56Z');
    assert.equal(outline('Sides').evenOdd, true);
    assert.match(outline('Curved').d, /C/);
    assert.equal(ship.containers.find(c=>c.name==='Frame border').clip, false);
    assert.ok(ship.containers.some(c=>c.sourceId===frame.id && c.clip));
  }
}

async function check(target) {
  const run = {target, skipReferences: true, nativeImageMasks: true, mergeBlends: true};
  const cursor = node('VECTOR', 'Cursor', {
    children: [], fillGeometry: [geo('M0 0H20V20H0Z'), geo('M4 4H16V16H4Z')],
    vectorNetwork: {regions: [{fills: [black]}, {fills: [white]}]},
  });
  const sides = {
    strokeTopWeight: 0, strokeRightWeight: 0, strokeBottomWeight: 4, strokeLeftWeight: 0,
    strokeAlign: 'INSIDE', strokes: [black], strokeGeometry: [geo('M0 56H100V60H0Z')],
  };
  const border = rect('Border', sides);
  const children = [
    cursor, border, rect('Bottom', {...sides, strokeWeight: 0, fills: []}),
    rect('Plain', {strokes: [black], strokeWeight: 0}),
  ];
  const h = harness(node('FRAME', 'Frame', {children}));
  cursor.fills = border.strokeWeight = h.figma.mixed;
  const {ship, images} = await h.run(true, true, true, false, run);
  assert.equal(images.length, 0);
  const find = name => ship.nodes.find(n => n.name === name);
  const parts = ship.nodes.filter(n => n.name === 'Cursor');
  assert.deepEqual(parts.map(n => n.fills[0].color), [[0, 0, 0], [1, 1, 1]]);
  assert.deepEqual(parts.map(n => n.paths[0].d), cursor.fillGeometry.map(g => g.data));
  assert.equal(find('Plain').strokes.length, 0);
  assert.equal(find('Border').strokes.length, 0);
  assert.equal(find('Border').outlinedStrokes[0].paths[0].d, sides.strokeGeometry[0].data);
  assert.equal(find('Bottom').paths[0].d, sides.strokeGeometry[0].data);
  assert.equal(find('Bottom').prim, null);

  const packet = {...ship, images: []};
  if (target === 'psd') {
    const {buffer} = await buildPsdBuffer(packet);
    const doc = readPsd(buffer, {skipCompositeImageData: true, skipLayerImageData: true});
    const layers = doc.children.flatMap(layer => layer.children || [layer]);
    assert.equal(layers.filter(layer => layer.name === 'Cursor').length, 2);
    assert.equal(layers.filter(layer => layer.name.startsWith('Border')).length, 2);
    assert.ok(layers.every(layer => !layer.vectorStroke));
    const points = layers.find(layer => layer.name === 'Bottom').vectorMask.paths[0].knots;
    assert.deepEqual(points.map(k => Math.round(k.points[3])), [56, 56, 60, 60]);
  } else if (target === 'web') {
    assert.match(renderWebBundle(packet).html, /M0 56/);
  } else {
    const shapes = normalize(packet).shapes;
    assert.equal(shapes.filter(s => s.name === 'Cursor').length, 2);
    assert.deepEqual(shapes.find(s => s.name === 'Bottom').subpaths[0].verts,
      [[0, 56], [100, 56], [100, 60], [0, 60]]);
    assert.ok(shapes.find(s => s.name === 'Border').extraPaints.some(p => p.subpaths));
  }

  const mask = rect('Mask', {isMask: true, maskType: 'ALPHA'});
  const text = node('TEXT', 'Editable', {children: [], fills: [black]});
  const masked = harness(node('FRAME', 'Masked', {children: [mask, text]}));
  const result = await masked.run(true, true, true, false, run);
  assert.equal(result.images.length, 0);
  assert.ok(result.ship.nodes[0].maskSource);
  assert.equal(result.ship.texts[0].maskId, result.ship.nodes[0].maskSource);

  const blend = rect('Blend', {opacity: 0.5, fills: [white, {...black, blendMode: 'MULTIPLY'}]});
  const merged = await harness(node('FRAME', 'Blend parent', {children: [blend]})).run(true, true, true, false, run);
  assert.equal(merged.ship.nodes.length, 0);
  assert.equal(merged.images.length, 1);
  assert.ok(merged.images[0].mergedBlend);

  const photo = node('VECTOR', 'Photo region', {
    children: [], fillGeometry: cursor.fillGeometry,
    vectorNetwork: {regions: [{fills: [white]}, {fills: [{type: 'IMAGE', scaleMode: 'FILL', imageHash: 'a'}]}]},
  });
  const mixed = harness(node('FRAME', 'Mixed vector', {children: [photo]}));
  photo.fills = mixed.figma.mixed;
  const rendered = await mixed.run(true, true, true, false, run);
  assert.equal(rendered.ship.nodes.length, 0);
  assert.equal(rendered.images.length, 1);
  assert.equal(rendered.images[0].sourceId, photo.id);
}

(async () => {
  await checkOpenPencilBorders();
  for (const target of ['ae', 'aep', 'psd', 'web']) await check(target);
  console.log('PASS: mixed regions, empty leaf children, single-side and zero-width strokes on all four targets');
})().catch(error => { console.error(error); process.exitCode = 1; });
