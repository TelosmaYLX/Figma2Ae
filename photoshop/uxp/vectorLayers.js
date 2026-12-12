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

async function needsBackdrop(layer) {
  // The normal layer descriptor omits Blend If and Knockout. Photoshop's
  // per-layer JSON includes the non-default blend options.
  const [info] = await play([{_obj: 'get', _target: [{_ref: 'property', _property: 'json'}, layerRef(layer)]}]);
  return /"(?:blendRange|channelRestrictions|knockout|blendInterior|blendClipped|transparencyShapesLayer)"\s*:/.test(info.json);
}

const validCompoundOps = new Set(['add', 'subtract', 'interfaceIconFrameDimmed', 'xor']);
const editableStyleKinds = new Set(['dropShadow', 'innerShadow', 'solidFill', 'frameFX']);

function canMigrateStyles(desc) {
  if (!desc.layerEffects || desc.layerFXVisible === false) return true;
  const seen = new Set();
  for (const [key, value] of Object.entries(desc.layerEffects)) {
    const kind = key.replace(/Multi$/, '');
    for (const style of Array.isArray(value) ? value : [value]) {
      if (!style?.enabled) continue;
      if (!editableStyleKinds.has(kind) || seen.has(kind) ||
          (kind === 'frameFX' && style.paintType?._value !== 'solidColor')) return false;
      seen.add(kind);
    }
  }
  return true;
}

function canConvertCompound(layer, desc, path, clippedAbove) {
  if (layer.kind !== LayerKind.SOLIDFILL || clippedAbove || desc.group) return false;
  if (desc.hasUserMask || !canMigrateStyles(desc) || (desc.vectorMaskFeather > 0) ||
      (desc.vectorMaskDensity != null && desc.vectorMaskDensity !== 255)) return false;
  const stroke = desc.AGMStrokeStyleInfo;
  const fillEnabled = !stroke || stroke.fillEnabled !== false;
  const strokeEnabled = Boolean(stroke && stroke.strokeEnabled);
  if (!fillEnabled && !strokeEnabled) return false;
  if (strokeEnabled) {
    if (stroke.strokeStyleContent?._obj !== 'solidColorLayer') return false;
    if (stroke.strokeStyleLineDashSet?.length) return false;
    if (stroke.strokeStyleBlendMode?._value !== 'normal') return false;
    const width = stroke.strokeStyleLineWidth;
    if (!width || (width._unit !== 'pixelsUnit' && width._unit !== 'pointsUnit') || !(width._value > 0)) return false;
  }
  const components = path.pathContents?.pathComponents;
  if (!components || !components.length) return false;
  for (let i = 0; i < components.length; i++) {
    const component = components[i];
    const op = component.shapeOperation?._value;
    if (op && !validCompoundOps.has(op)) return false;
    if (i === 0 && op && op !== 'add' && op !== 'xor') return false;
    const list = component.subpathListKey;
    if (!list || !list.length) return false;
    if (components.length > 1 && list.length > 1 && component.windingFill === true) return false;
    for (const sub of list) {
      if (!sub || !sub.closedSubpath || !sub.points || sub.points.length < 2) return false;
    }
  }
  return true;
}

async function prepareVectorLayers(document, convertShapes) {
  const candidates = [];
  function collect(layers) {
    const list = Array.from(layers);
    for (let i = 0; i < list.length; i++) {
      const layer = list[i];
      if (!layer.visible) continue;
      if (layer.kind === LayerKind.GROUP) collect(layer.layers);
      else if (shapeKinds.has(layer.kind)) {
        candidates.push({layer, clippedAbove: Boolean(i > 0 && list[i - 1].isClippingMask)});
      }
    }
  }
  collect(document.layers);
  if (!candidates.length) return;
  const descriptors = await play(candidates.map(item => ({_obj: 'get', _target: [layerRef(item.layer)]})));
  const shapes = [];
  for (let i = 0; i < candidates.length; i++) {
    if (descriptors[i].hasVectorMask && descriptors[i].vectorMaskEnabled !== false) {
      shapes.push({...candidates[i], desc: descriptors[i]});
    }
  }
  if (!shapes.length) return;
  const paths = await play(shapes.map(item => ({
    _obj: 'get', _target: [{_ref: 'path', _enum: 'path', _value: 'vectorMask'}, layerRef(item.layer)],
  })));
  for (let i = 0; i < shapes.length; i++) {
    const {desc, clippedAbove} = shapes[i];
    let layer = shapes[i].layer;
    const changedFill = layer.fillOpacity !== 100;
    // After Effects treats the remaining contours in a Photoshop path component as holes.
    const compound = paths[i].pathContents?.pathComponents?.some(component => component.subpathListKey?.length > 1);
    if (!changedFill && !compound) continue;
    if (convertShapes && (!changedFill || desc.layerEffects) && canConvertCompound(layer, desc, paths[i], clippedAbove)) continue;
    if (changedFill && (separateFillModes.has(layer.blendMode) || await needsBackdrop(layer))) continue;
    const locked = layer.allLocked;
    if (locked) layer.allLocked = false;
    if (changedFill) layer = await bakeFillOpacity(document, layer);
    else await layer.rasterize(RasterizeType.SHAPE);
    if (locked) layer.allLocked = true;
  }
}

module.exports = {prepareVectorLayers};
