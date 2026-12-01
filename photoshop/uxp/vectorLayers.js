'use strict';

const {constants} = require('photoshop');
const {layerRef, selectLayer, play} = require('./layerActions.js');
const {LayerKind, RasterizeType, BlendMode} = constants;
const shapeKinds = new Set([LayerKind.SOLIDFILL, LayerKind.GRADIENTFILL, LayerKind.PATTERNFILL]);
// In these modes Photoshop applies Fill while blending with the backdrop.
const separateFillModes = new Set([
  BlendMode.COLORBURN, BlendMode.LINEARBURN, BlendMode.COLORDODGE, BlendMode.LINEARDODGE,
  BlendMode.VIVIDLIGHT, BlendMode.LINEARLIGHT, BlendMode.HARDMIX, BlendMode.DIFFERENCE,
]);

async function bakeFillOpacity(document, layer) {
  const {name, opacity, blendMode} = layer;
  layer.opacity = 100;
  layer.blendMode = BlendMode.NORMAL;
  // Rasterizing a shape directly leaves its fill opacity on the resulting pixel layer.
  // The Smart Object renders fill and stroke together before it is rasterized.
  await play([selectLayer(layer), {_obj: 'newPlacedLayer'}]);
  const baked = document.activeLayers[0];
  await baked.rasterize(RasterizeType.ENTIRELAYER);
  baked.name = name;
  baked.opacity = opacity;
  baked.blendMode = blendMode;
  return baked;
}

async function prepareVectorLayers(document) {
  const candidates = [];
  function collect(layers) {
    for (const layer of Array.from(layers)) {
      if (!layer.visible) continue;
      if (layer.kind === LayerKind.GROUP) collect(layer.layers);
      else if (shapeKinds.has(layer.kind)) candidates.push(layer);
    }
  }
  collect(document.layers);
  if (!candidates.length) return;
  const descriptors = await play(candidates.map(layer => ({_obj: 'get', _target: [layerRef(layer)]})));
  const shapes = candidates.filter((layer, i) => descriptors[i].hasVectorMask && descriptors[i].vectorMaskEnabled !== false);
  if (!shapes.length) return;
  const paths = await play(shapes.map(layer => ({
    _obj: 'get', _target: [{_ref: 'path', _enum: 'path', _value: 'vectorMask'}, layerRef(layer)],
  })));
  for (let i = 0; i < shapes.length; i++) {
    let layer = shapes[i];
    const changedFill = layer.fillOpacity !== 100;
    // After Effects treats the remaining contours in a Photoshop path component as holes.
    const compound = paths[i].pathContents?.pathComponents?.some(component => component.subpathListKey?.length > 1);
    if (!changedFill && !compound) continue;
    if (changedFill && separateFillModes.has(layer.blendMode)) continue;
    const locked = layer.allLocked;
    if (locked) layer.allLocked = false;
    if (changedFill) layer = await bakeFillOpacity(document, layer);
    else await layer.rasterize(RasterizeType.SHAPE);
    if (locked) layer.allLocked = true;
  }
}

module.exports = {prepareVectorLayers};
