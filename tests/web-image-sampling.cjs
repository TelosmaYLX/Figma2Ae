'use strict';

const assert = require('node:assert/strict');
const {node, group, harness} = require('./export-options.cjs');
const {png} = require('./direct-aep.cjs');

function picture(name, hash, mode, extra = {}) {
  return node('RECTANGLE', name, {
    fills: [{type: 'IMAGE', imageHash: hash, scaleMode: mode, ...extra}],
  });
}

async function check() {
  // The harness places each picture on a 100 x 60 pixel-aligned rectangle.
  const logo = picture('Logo', 'large', 'FIT', {opacity: 0.75});
  logo.opacity = 0.5;
  const cover = picture('Cover', 'large', 'FILL');
  const native = picture('Native', 'native', 'FILL');
  const graded = picture('Graded', 'large', 'FIT', {filters: {exposure: 0.4}});
  const mask = node('RECTANGLE', 'Mask', {isMask: true, maskType: 'ALPHA',
    fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}],
    fillGeometry: [{data: 'M0 0H100V60H0Z', windingRule: 'NONZERO'}]});
  const masked = picture('Masked', 'large', 'FILL');
  const scene = group('Scene', [logo, cover, native, graded, group('Masked group', [mask, masked])]);
  const h = harness(scene);
  const largePng = png(400, 240), nativePng = png(100, 60);
  h.figma.getImageByHash = hash => {
    const large = hash === 'large';
    return {getSizeAsync: async () => ({width: large ? 400 : 100, height: large ? 240 : 60}),
      getBytesAsync: async () => large ? largePng : nativePng};
  };
  const renderedPaints = [];
  h.figma.createRectangle = () => {
    const rect = node('RECTANGLE', 'Fill');
    rect.resizeWithoutConstraints = (width, height) => {
      rect.width = width;
      rect.height = height;
    };
    rect.exportAsync = async options => {
      assert.equal(options.format, 'PNG');
      assert.equal(options.constraint.value, 1);
      renderedPaints.push(...rect.fills);
      return png(rect.width, rect.height);
    };
    rect.remove = () => {};
    return rect;
  };

  const settings = {target: 'web', skipReferences: true, nativeImageMasks: true, preserveImageFilters: true};
  const {images, ship} = await h.run(true, true, true, false, settings);
  const byId = layer => images.find(image => image.sourceId === layer.id);
  assert.equal(images.length, 5);
  for (const layer of [logo, cover]) {
    const im = byId(layer);
    assert.deepEqual([im.rasterScale, im.natW, im.natH, im.cw, im.ch, im.matte],
      [1, 100, 60, 100, 60, null], layer.name + ' must ship at its displayed size');
  }
  assert.deepEqual(renderedPaints.map(p => p.scaleMode).sort(), ['FILL', 'FIT']);
  assert.equal(renderedPaints.find(p => p.scaleMode === 'FIT').opacity, 0.75);
  assert.equal(byId(logo).opacity, 0.5, 'The fill already contains paint opacity');
  assert.equal(byId(native).rasterScale, null);
  for (const layer of [graded, masked]) {
    const im = byId(layer);
    assert.deepEqual([im.rasterScale, im.natW, im.natH], [null, 400, 240]);
    const chunk = h.messages.find(m => m.type === 'image-chunk' && m.meta?.sourceId === layer.id);
    assert.deepEqual(Buffer.from(chunk.dataPart, 'base64'), largePng);
  }
  assert.equal(byId(graded).imageFilters.exposure, 0.4);
  const matte = ship.nodes.find(n => n.sourceId === mask.id);
  assert.ok(matte.maskSource);
  assert.equal(byId(masked).maskId, matte.maskSource);

  let svgLogoPaint;
  h.figma.currentPage.selection = [logo];
  logo.exportAsync = async function(options) {
    assert.equal(options.format, 'SVG');
    svgLogoPaint = this.fills[0].type;
    return Buffer.from('<svg width="100" height="60" viewBox="0 0 100 60"></svg>');
  };
  const legacy = await h.run(false, true, true, false, settings);
  assert.equal(svgLogoPaint, 'SOLID', 'The legacy SVG must not embed a second copy of the Logo');
  assert.equal(legacy.images.find(im => im.sourceId === logo.id).rasterScale, 1);
  assert.equal(logo.fills[0].imageHash, 'large');

  for (const options of [{rasterScale: 2}, {bicubicExport: true}, {rasterize: {imageCrops: false}}, {target: 'aep'}]) {
    await h.run(true, true, true, false, {...settings, ...options, deferHashImages: true});
    assert.ok(h.messages.some(m => m.type === 'image-deferred' && m.meta.sourceId === logo.id && m.hash === 'large'),
      'Original Logo should remain available for ' + JSON.stringify(options));
  }
  console.log('PASS: 1x HTML Logo sampling, original assets, editable grading and independent mask');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
