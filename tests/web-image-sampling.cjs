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

  // Primitive skewed images (node skew or skewed CROP, inside masks or on frames) preserve
  // original source bytes and carry exact nodeMatrix/imageMatrix across all targets, while
  // non-primitive skewed shapes (e.g. POLYGON) still safely fall back to Figma raster output.
  const skewTransform = [[1, 0.25, 20], [0, 1, 30]];
  const skewFill = picture('Skew fill', 'large', 'FILL');
  skewFill.absoluteTransform = skewTransform;
  skewFill.absoluteBoundingBox = {x: 20, y: 30, width: 115, height: 60};
  skewFill.absoluteRenderBounds = {x: 20, y: 30, width: 115, height: 60};
  const skewMarkedOriginal = picture('*Skew original', 'large', 'FIT');
  skewMarkedOriginal.absoluteTransform = skewTransform;
  skewMarkedOriginal.absoluteBoundingBox = {x: 20, y: 30, width: 115, height: 60};
  skewMarkedOriginal.absoluteRenderBounds = {x: 20, y: 30, width: 115, height: 60};
  const skewCrop = picture('Skew crop', 'large', 'CROP', {imageTransform: [[0.5, 0.2, 0.1], [0, 0.5, 0.1]]});
  const skewMask = node('RECTANGLE', 'Skew mask', {isMask: true, maskType: 'ALPHA',
    fills: [{type: 'SOLID', color: {r: 1, g: 1, b: 1}}],
    fillGeometry: [{data: 'M0 0H100V60H0Z', windingRule: 'NONZERO'}]});
  const skewMasked = picture('Skew masked crop', 'large', 'CROP', {imageTransform: [[0.5, 0.2, 0.1], [0, 0.5, 0.1]]});
  const skewChildText = node('TEXT', 'Skew frame caption');
  const skewFrame = node('FRAME', 'Skew frame', {
    fillGeometry: [{data: 'M0 0H100V60H0Z', windingRule: 'NONZERO'}],
    fills: [{type: 'IMAGE', imageHash: 'large', scaleMode: 'FILL'}],
    strokes: [{type: 'SOLID', color: {r: 1, g: 0, b: 0}}], strokeWeight: 2,
    children: [skewChildText],
    absoluteTransform: skewTransform,
    absoluteBoundingBox: {x: 20, y: 30, width: 115, height: 60},
    absoluteRenderBounds: {x: 20, y: 30, width: 115, height: 60},
  });
  const skewPolygon = node('POLYGON', 'Skew polygon', {
    fills: [{type: 'IMAGE', imageHash: 'large', scaleMode: 'FILL'}],
    absoluteTransform: skewTransform,
    absoluteBoundingBox: {x: 20, y: 30, width: 115, height: 60},
    absoluteRenderBounds: {x: 20, y: 30, width: 115, height: 60},
  });
  const skewedScene = group('Skewed scene', [
    skewFill, skewMarkedOriginal, skewCrop, group('Skew masked group', [skewMask, skewMasked]), skewFrame, skewPolygon,
  ]);
  const skewedHarness = harness(skewedScene);
  skewedHarness.figma.getImageByHash = h.figma.getImageByHash;
  skewedHarness.figma.createRectangle = () => {
    const rect = h.figma.createRectangle();
    Object.defineProperty(rect, 'relativeTransform', {
      set(m) {
        rect.absoluteTransform = m;
        const xs = [m[0][2], m[0][2] + m[0][0] * rect.width, m[0][2] + m[0][1] * rect.height, m[0][2] + m[0][0] * rect.width + m[0][1] * rect.height];
        const ys = [m[1][2], m[1][2] + m[1][0] * rect.width, m[1][2] + m[1][1] * rect.height, m[1][2] + m[1][0] * rect.width + m[1][1] * rect.height];
        const box = {x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys)};
        rect.absoluteBoundingBox = box;
        rect.absoluteRenderBounds = box;
      },
      get() { return rect.absoluteTransform; },
    });
    return rect;
  };
  for (const target of ['ae', 'aep', 'psd', 'web']) {
    // Default (preserveSkew omitted / false): all skewed images flatten to raster PNGs without nodeMatrix/imageMatrix.
    for (const rasterScale of [1, 'original']) {
      const flatResult = await skewedHarness.run(true, true, true, false, {
        ...settings, target, rasterScale, skipReferences: true, deferHashImages: true,
      });
      const flatDeferred = skewedHarness.messages.filter(m => m.type === 'image-deferred').map(m => m.meta);
      assert.equal(flatDeferred.length, 0, `${target} @ ${rasterScale}: preserveSkew=false must not defer skewed original bytes`);
      const byFlatId = id => flatResult.images.find(im => im.sourceId === id);
      for (const layer of [skewFill, skewMarkedOriginal, skewCrop, skewMasked, skewFrame, skewPolygon]) {
        const im = byFlatId(layer.id);
        assert.ok(im, `${target} @ ${rasterScale} (flat): missing image for ${layer.name}`);
        assert.equal(im.rasterScale, 1, `${layer.name} must rasterize flat when preserveSkew is false`);
        assert.equal(im.nodeMatrix, null, `${layer.name} must omit nodeMatrix when preserveSkew is false`);
        assert.equal(im.imageMatrix, null, `${layer.name} must omit imageMatrix when preserveSkew is false`);
      }
      const flatMaskedOut = byFlatId(skewMasked.id);
      const flatMaskNode = flatResult.ship.nodes.find(n => n.sourceId === skewMask.id);
      assert.ok(flatMaskedOut.maskId && flatMaskNode && flatMaskedOut.maskId === flatMaskNode.maskSource,
        'Flattened skewed image inside independent mask still preserves its vector mask');
      assert.ok(flatResult.ship.texts.some(t => t.sourceId === skewChildText.id),
        'Flattened skewed container image fill keeps unskewed child text editable');
      assert.ok(flatResult.ship.nodes.some(n => n.sourceId === skewFrame.id && n.strokes.length === 1),
        'Flattened skewed container keeps its own vector stroke alongside the rasterized fill');
    }

    // Opt-in preserveSkew: true preserves raw original bytes & exact nodeMatrix/imageMatrix on primitives.
    for (const rasterScale of [1, 'original']) {
      const result = await skewedHarness.run(true, true, true, false, {
        ...settings, target, rasterScale, preserveSkew: true, skipReferences: true, deferHashImages: true,
      });
      const deferred = skewedHarness.messages.filter(m => m.type === 'image-deferred').map(m => m.meta);
      const allImages = [...result.images, ...deferred];
      const bySourceId = id => allImages.find(im => im.sourceId === id);
      const deferredIds = new Set(deferred.map(m => m.sourceId));
      // Primitive skewed FILL/FIT, masked skewed CROP and skewed FRAME preserve raw original bytes.
      for (const layer of [skewFill, skewMasked, skewFrame]) {
        const im = bySourceId(layer.id);
        assert.ok(im, `${target} @ ${rasterScale}: missing image for ${layer.name}`);
        assert.equal(im.rasterScale, null, `${layer.name} must keep original bytes without rasterizing`);
        assert.ok(deferredIds.has(layer.id), `${layer.name} must defer raw bytes instead of baking`);
      }
      assert.equal(bySourceId(skewFill.id).nodeMatrix.length, 6);
      assert.equal(bySourceId(skewFrame.id).nodeMatrix.length, 6);
      assert.equal(bySourceId(skewMasked.id).imageMatrix.length, 6);
      // Marked *Skew original and standalone Skew crop keep original bytes under rasterScale: 'original'.
      const markedIm = bySourceId(skewMarkedOriginal.id);
      const cropIm = bySourceId(skewCrop.id);
      if (rasterScale === 'original') {
        assert.equal(markedIm.rasterScale, null);
        assert.equal(markedIm.originalImage, true);
        assert.equal(markedIm.nodeMatrix.length, 6);
        assert.equal(cropIm.rasterScale, null);
        assert.equal(cropIm.originalImage, true);
        assert.equal(cropIm.imageMatrix.length, 6);
      } else {
        assert.equal(markedIm.rasterScale, 1);
        assert.equal(cropIm.rasterScale, 1);
      }
      // Non-primitive skewed shape (POLYGON) still safely rasterizes its fill.
      const polyIm = bySourceId(skewPolygon.id);
      assert.equal(polyIm.rasterScale, 1, 'Non-primitive skewed polygon must still fall back to raster');
      assert.equal(polyIm.nodeMatrix, null);
      const maskedOut = bySourceId(skewMasked.id);
      const maskNode = result.ship.nodes.find(n => n.sourceId === skewMask.id);
      assert.ok(maskedOut.maskId && maskNode && maskedOut.maskId === maskNode.maskSource,
        'Skewed image inside independent mask preserves its vector mask');
      assert.ok(result.ship.texts.some(t => t.sourceId === skewChildText.id),
        'Skewed container image fill keeps child text editable');
      assert.ok(result.ship.nodes.some(n => n.sourceId === skewFrame.id && n.strokes.length === 1),
        'Skewed container keeps its own vector stroke alongside the image fill');
    }
  }
  console.log('PASS: original image bytes, dimensions and crop across all targets; native 1–4x web and PSD sampling; native skewed images + non-primitive fallback');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
