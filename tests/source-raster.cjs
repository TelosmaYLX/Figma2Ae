'use strict';

const assert = require('node:assert/strict');
const {node, group, harness} = require('./export-options.cjs');
const {png} = require('./direct-aep.cjs');

const solid = {type: 'SOLID', color: {r: 1, g: 0, b: 0}};
const geometry = [{windingRule: 'NONZERO', data: 'M0 0H100V60H0Z'}];

async function vector() {
  const shape = node('VECTOR', 'Two regions', {
    fillGeometry: geometry,
    vectorNetwork: {regions: [{fills: [solid]}, {fills: [{...solid, color: {r: 0, g: 0, b: 1}}]}]},
  });
  const h = harness(node('FRAME', 'Page', {children: [shape]}));
  shape.fills = h.figma.mixed;
  const renders = [];
  shape.exportAsync = async function (opts) {
    renders.push(this.type);
    return this.type === 'FRAME' && opts.useAbsoluteBounds ? png(100, 60) : png(1, 1);
  };
  const options = {rasterVectorShapes: true, skipReferences: true};
  const mixed = await h.run(true, true, true, false, options);
  assert.deepEqual([mixed.images[0].natW, mixed.images[0].natH], [100, 60]);
  shape.fills = [solid];
  delete shape.vectorNetwork;
  await h.run(true, true, true, false, options);
  assert.deepEqual(renders, ['FRAME', 'VECTOR'], 'Ordinary shapes still export directly');
}

async function text() {
  const title = node('TEXT', 'Ink', {fills: [{type: 'IMAGE', imageHash: 'photo', scaleMode: 'FILL'}]});
  const h = harness(node('FRAME', 'Page', {children: [title]}));
  const rect = im => [im.x, im.y, im.w, im.h];
  for (const [op, scale, bounds] of [
    [false, 1, [0, 0, 100, 60]], [true, 1, [-1, -1, 102, 62]], [true, 2, [-0.5, -0.5, 101, 61]],
  ]) {
    h.figma.__f2aOpenPencil = op;
    const result = await h.run(true, true, true, false, {rasterScale: scale, skipReferences: true, precompLayers: true});
    assert.deepEqual(rect(result.images[0]), bounds);
    const wrapper = result.ship.containers.find(c => c.singleLayer && c.sourceId === title.id);
    assert.deepEqual(rect(wrapper.cb), bounds, 'AE must not clip the padded ink at the precomp edge');
  }
}

function createRectangle() {
  return {
    resizeWithoutConstraints(w, h) { this.width = w; this.height = h; },
    remove() { this.removed = true; },
  };
}

async function luma() {
  const mask = node('RECTANGLE', 'Mask', {isMask: true, maskType: 'LUMINANCE', opacity: 0.5,
    fills: [{...solid, opacity: 0.5}], fillGeometry: geometry});
  const title = node('TEXT', 'Title', {fills: [solid]});
  const art = node('RECTANGLE', 'Art', {fills: [solid], fillGeometry: geometry});
  const root = node('FRAME', 'Page', {children: [mask, title, art]});
  const h = harness(root);
  h.figma.createRectangle = createRectangle;
  let renders = 0;
  mask.exportAsync = async function () {
    const [matte, white] = this.children;
    assert.equal(matte.isMask, true);
    assert.equal(matte.maskType, 'LUMINANCE');
    assert.equal(matte.opacity, 0.5);
    assert.equal(matte.fills[0].opacity, 0.5);
    assert.equal(white.width, this.width);
    assert.equal(white.height, this.height);
    assert.deepEqual({...white.fills[0].color}, {r: 1, g: 1, b: 1});
    renders++;
    return png(this.width, this.height);
  };
  const options = {nativeImageMasks: true, rasterize: {masks: true}, skipReferences: true};
  for (const target of ['ae', 'aep', 'psd', 'web']) {
    const {ship, images} = await h.run(true, true, true, false, {...options, target});
    assert.equal(images.length, 1);
    const matte = images[0];
    assert.ok(matte.maskSource && !matte.maskId);
    assert.equal(matte.maskType, 'ALPHA');
    assert.equal(matte.opacity, 1);
    const scope = ship.containers.find(c => c.maskId === matte.maskSource);
    assert.ok(scope && ship.texts[0].path.includes(scope.id) && ship.nodes[0].path.includes(scope.id));
    assert.equal(ship.nodes.length, 1, 'No duplicate vector matte');
  }
  assert.equal(renders, 4);
  assert.equal(mask.isMask, true);
  assert.equal(mask.parent, root);
  assert.equal(mask.maskType, 'LUMINANCE');
  const native = await h.run(true, true, true, false, {...options, rasterize: {masks: false}});
  assert.ok(native.ship.nodes.some(n => n.maskSource && n.maskType === 'LUMINANCE'));
  mask.maskType = 'ALPHA';
  const alpha = await h.run(true, true, true, false, options);
  assert.ok(alpha.ship.nodes.some(n => n.maskSource && n.maskType === 'ALPHA'));
  assert.equal(renders, 4);
}

async function flatLuma() {
  for (const grouped of [true, false]) {
    const mask = node('RECTANGLE', 'Coverage', {isMask: true, maskType: 'LUMINANCE',
      opacity: 0.5, fills: [solid], fillGeometry: geometry});
    const pair = ['A', 'B'].map(name => node('RECTANGLE', name, {fills: [solid], fillGeometry: geometry}));
    const children = [mask, ...(grouped ? [group('Pair', pair)] : pair)];
    const h = harness(node('FRAME', 'Overlapping', {children}));
    h.figma.createRectangle = createRectangle;
    for (const target of ['ae', 'aep', 'psd', 'web']) {
      const output = await h.run(true, true, false, false, {
        target, nativeImageMasks: true, rasterize: {masks: true}, skipReferences: true,
      });
      assert.equal(output.images.length, 1, 'Shared coverage must be applied to the combined artwork');
      assert.ok(!output.images[0].maskSource);
      assert.ok(!output.ship.nodes?.length, 'Do not apply a partial matte independently to overlapping layers');
    }
  }
}

async function gradientLabel() {
  const mask = node('RECTANGLE', 'Mask', {isMask: true, maskType: 'LUMINANCE',
    opacity: 0.5, fills: [solid], fillGeometry: geometry});
  const title = node('TEXT', 'Gradient', {fills: [{type: 'GRADIENT_LINEAR', gradientStops: [
    {position: 0, color: {r: 1, g: 0, b: 0, a: 1}}, {position: 1, color: {r: 0, g: 0, b: 1, a: 1}},
  ]}]});
  const h = harness(node('FRAME', 'Page', {children: [mask, title]}));
  h.figma.createRectangle = createRectangle;
  const result = await h.run(true, true, true, false, {
    target: 'psd', nativeImageMasks: true, rasterize: {masks: true}, skipReferences: true,
  });
  assert.equal(result.images.length, 1);
  assert.ok(!result.images[0].maskSource && !result.ship.texts?.length,
    'Keep the source gradient when PSD text cannot represent it');
}

Promise.all([vector(), text(), luma(), flatLuma(), gradientLabel()]).then(() => {
  console.log('PASS: mixed vector PNG, OpenPencil glyph ink padding and source luminance mattes');
}).catch(error => { console.error(error); process.exitCode = 1; });
