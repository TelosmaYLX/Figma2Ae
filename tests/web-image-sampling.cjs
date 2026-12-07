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
  const cropped = picture('Editable crop', 'wide', 'FILL');
  const native = picture('Native', 'native', 'FILL');
  const graded = picture('Graded', 'large', 'FIT', {filters: {exposure: 0.4}});
  const mask = node('RECTANGLE', 'Mask', {isMask: true, maskType: 'ALPHA',
    fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}],
    fillGeometry: [{data: 'M0 0H100V60H0Z', windingRule: 'NONZERO'}]});
  const masked = picture('Masked', 'large', 'FILL');
  const scene = group('Scene', [logo, cover, cropped, native, graded, group('Masked group', [mask, masked])]);
  const h = harness(scene);
  const largePng = png(400, 240), nativePng = png(100, 60), widePng = png(800, 240);
  h.figma.getImageByHash = hash => {
    if (hash === 'wide') return {getSizeAsync: async () => ({width: 800, height: 240}), getBytesAsync: async () => widePng};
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
      const scale = options.constraint.value;
      renderedPaints.push(...rect.fills);
      return png(rect.width * scale, rect.height * scale);
    };
    rect.remove = () => {};
    return rect;
  };

  const settings = {target: 'web', skipReferences: true, nativeImageMasks: true, preserveImageFilters: true};
  const {images, ship} = await h.run(true, true, true, false, settings);
  const byId = layer => images.find(image => image.sourceId === layer.id);
  assert.equal(images.length, 6);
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

  h.figma.currentPage.selection = [scene];
  for (const target of ['web', 'psd']) {
    for (const scale of [1, 2, 3, 4]) {
      const result = await h.run(true, true, true, false, {...settings, target, rasterScale: scale});
      for (const layer of [logo, cover]) {
        const im = result.images.find(image => image.sourceId === layer.id);
        assert.deepEqual([im.natW, im.natH, im.rasterScale, im.w, im.h], [100 * scale, 60 * scale, scale, 100, 60]);
      }
      for (const layer of [graded, masked]) {
        const im = result.images.find(image => image.sourceId === layer.id);
        assert.deepEqual([im.natW, im.natH, im.rasterScale], [400, 240, null]);
      }
      const crop = result.images.find(image => image.sourceId === cropped.id);
      assert.deepEqual([crop.natW, crop.natH, crop.rasterScale, crop.matte.kind], [800, 240, null, 'rect']);
    }
  }
  for (const options of [{bicubicExport: true}, {rasterize: {imageCrops: false}}, {target: 'ae'}, {target: 'aep'}]) {
    await h.run(true, true, true, false, {...settings, ...options, deferHashImages: true});
    assert.ok(h.messages.some(m => m.type === 'image-deferred' && m.meta.sourceId === logo.id && m.hash === 'large'),
      'Original Logo should remain available for ' + JSON.stringify(options));
  }
  const zoom = picture('Crop transform', 'large', 'CROP', {imageTransform: [[0.5,0,0.25],[0,0.5,0.25]]});
  const tile = picture('Tiled texture', 'large', 'TILE', {scalingFactor:0.08, rotation:30, opacity:0.7});
  const sourceLogo = picture('*Original logo', 'large', 'FIT');
  const original = harness(group('Originals', [sourceLogo, zoom, tile]));
  original.figma.getImageByHash = h.figma.getImageByHash;
  original.figma.createRectangle = h.figma.createRectangle;
  for (const target of ['ae', 'aep', 'psd', 'web']) {
    const result = await original.run(true, true, true, false, {...settings, target, rasterScale: 'original'});
    for (const n of [sourceLogo, zoom]) {
      const im = result.images.find(image => image.sourceId === n.id);
      assert.deepEqual([im.originalImage, im.natW, im.natH, im.rasterScale], [true, 400, 240, null]);
      assert.deepEqual(Buffer.from(original.messages.find(m => m.type === 'image-chunk' && m.meta?.sourceId === n.id).dataPart, 'base64'), largePng);
    }
    assert.equal(result.images.find(im => im.sourceId === zoom.id).imageMatrix.length, 6);
    const baked = result.images.find(im => im.sourceId === tile.id);
    assert.ok(!baked.originalImage && baked.rasterScale === 1);
  }
  const undercoat = {type:'SOLID', color:{r:0.1,g:0.2,b:0.3}};
  const caption = node('TEXT', 'Editable caption');
  const panel = node('FRAME', 'Patterned panel', {fills:[undercoat, tile.fills[0]], children:[caption]});
  const tiled = harness(group('Tiles', [panel, tile]));
  tiled.figma.createRectangle = h.figma.createRectangle;
  for (const target of ['ae','aep','psd','web']) {
    for (const rasterScale of [1,2,3,4]) {
      renderedPaints.length = 0;
      const result = await tiled.run(true,false,true,false,{target,rasterScale,skipReferences:true,deferHashImages:true});
      assert.deepEqual(renderedPaints, [undercoat,tile.fills[0],tile.fills[0]], 'Preserve tile scale, rotation, opacity and paint order');
      assert.deepEqual(result.images.map(im => [im.sourceId,im.natW,im.natH,im.rasterScale]),
        [panel,tile].map(n => [n.id,100*rasterScale,60*rasterScale,rasterScale]));
      assert.deepEqual(result.ship.texts.map(t => t.sourceId), [caption.id]);
      assert.ok(!tiled.messages.some(m => m.type === 'image-deferred'));
    }
  }
  console.log('PASS: original image bytes, dimensions and crop across all targets; native 1–4x web and PSD sampling');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
