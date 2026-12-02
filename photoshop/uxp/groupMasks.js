'use strict';

const {constants} = require('photoshop');
const {layerRef, selectLayer, play} = require('./layerActions.js');

function selection(value) {
  return {_obj: 'set', _target: [{_ref: 'channel', _property: 'selection'}], to: {_enum: 'ordinal', _value: value}};
}

async function fillWhite(layer) {
  await play([selectLayer(layer), selection('allEnum'), {
    _obj: 'fill', using: {_enum: 'fillContents', _value: 'white'},
    opacity: {_unit: 'percentUnit', _value: 100}, mode: {_enum: 'blendMode', _value: 'normal'},
  }, selection('none')]);
}

async function renderMask(document, group, descriptor, tag, removeLayer) {
  // A white layer under the duplicated group mask gives Photoshop's own alpha,
  // including the mask's density, feather and document-space position.
  // Photoshop's Layer.duplicate() can fail while repositioning a copied group.
  await play([selectLayer(group), {_obj: 'duplicate', _target: [layerRef(group)]}]);
  const copy = document.activeLayers[0];
  if (copy.allLocked) copy.allLocked = false;
  const top = document.layers[0];
  if (copy.id !== top.id) copy.move(top, constants.ElementPlacement.PLACEBEFORE);
  if (copy.isClippingMask) copy.isClippingMask = false;
  copy.visible = true;
  copy.opacity = 100;
  copy.blendMode = constants.BlendMode.NORMAL;
  const prepare = [selectLayer(copy)];
  // AE already imports the original vector path, so render only the pixel mask.
  if (descriptor.hasVectorMask) prepare.push({
    _obj: 'delete', _target: [{_ref: 'path', _enum: 'path', _value: 'vectorMask'}, layerRef(copy)],
  });
  if (descriptor.layerEffects && descriptor.layerFXVisible !== false) prepare.push({_obj: 'disableLayerStyle'});
  await play(prepare);

  const white = await document.createLayer();
  if (white.parent?.id !== copy.id) white.move(copy, constants.ElementPlacement.PLACEINSIDE);
  await fillWhite(white);
  for (const child of Array.from(copy.layers)) {
    if (child.id === white.id) continue;
    if (child.allLocked) child.allLocked = false;
    await removeLayer(child);
  }
  // Merging the group alone can transfer its mask to the result as a live mask.
  const blank = await document.createLayer();
  blank.move(copy, constants.ElementPlacement.PLACEAFTER);
  await play([selectLayer(copy), selectLayer(blank, true), {_obj: 'mergeLayersNew'}]);
  const matte = document.activeLayers[0];
  const bounds = matte.bounds;
  const empty = bounds.left === bounds.right || bounds.top === bounds.bottom;
  if (empty) await fillWhite(matte); // AE may omit an empty PSD layer. Restore zero opacity after import.
  matte.name = tag + '_' + group.id + '_' + (descriptor.userMaskLinked === false ? 'u' : 'l') + (empty ? '0' : '1');
  matte.visible = false;
  const locked = group.allLocked;
  if (locked) group.allLocked = false;
  matte.move(group, constants.ElementPlacement.PLACEINSIDE);
  if (locked) group.allLocked = true;
}

function rectangularPath(path) {
  const components = path.pathContents?.pathComponents;
  if (components?.length !== 1 || components[0].shapeOperation?._value !== 'add') return null;
  const paths = components[0].subpathListKey;
  if (paths?.length !== 1 || !paths[0].closedSubpath || paths[0].points?.length !== 4) return null;
  const points = paths[0].points;
  const xy = point => [point.horizontal._value, point.vertical._value];
  const anchors = points.map(point => xy(point.anchor));
  for (let i = 0; i < 4; i++) {
    const [x, y] = anchors[i], prev = anchors[(i + 3) % 4], next = anchors[(i + 1) % 4];
    if (!((prev[0] === x && prev[1] !== y && next[0] !== x && next[1] === y) ||
          (prev[1] === y && prev[0] !== x && next[1] !== y && next[0] === x))) return null;
    for (const handle of [points[i].forward, points[i].backward]) {
      if (handle && (xy(handle)[0] !== x || xy(handle)[1] !== y)) return null;
    }
  }
  return {left: Math.min(...anchors.map(p => p[0])), top: Math.min(...anchors.map(p => p[1])),
    right: Math.max(...anchors.map(p => p[0])), bottom: Math.max(...anchors.map(p => p[1]))};
}

function hasBoundedArtwork(group) {
  // Hidden artwork can be enabled later. Adjustments can affect the backdrop outside their own bounds.
  const kinds = constants.LayerKind;
  return Array.from(group.layers).every(layer => layer.visible && (layer.kind === kinds.GROUP
    ? hasBoundedArtwork(layer)
    : [kinds.NORMAL, kinds.SMARTOBJECT, kinds.TEXT, kinds.SOLIDFILL, kinds.GRADIENTFILL, kinds.PATTERNFILL].includes(layer.kind)));
}

async function removeCoveringGroupClip(document, group, descriptor) {
  if (!descriptor.hasVectorMask || descriptor.vectorMaskEnabled === false || descriptor.vectorMaskFeather ||
      descriptor.vectorMaskDensity !== 255 || !group.visible ||
      (descriptor.layerEffects && descriptor.layerFXVisible !== false)) return;
  const path = {_ref: 'path', _enum: 'path', _value: 'vectorMask'};
  await play([selectLayer(group)]);
  const [info] = await play([{_obj: 'get', _target: [path]}]);
  const rect = rectangularPath(info);
  if (!rect || !hasBoundedArtwork(group)) return;
  const setEnabled = enabled => ({_obj: 'set', _target: [layerRef(group)],
    to: {_obj: 'layer', vectorMaskEnabled: enabled}});
  const locked = group.allLocked;
  if (locked) group.allLocked = false;
  try {
    await play([setEnabled(false)]);
    const b = group.bounds;
    // PSD stores path points in normalized fixed-point coordinates.
    const ex = document.width / 16777216, ey = document.height / 16777216;
    if (b.right > b.left && b.bottom > b.top && b.left >= rect.left - ex && b.right <= rect.right + ex &&
        b.top >= rect.top - ey && b.bottom <= rect.bottom + ey) {
      await play([{_obj: 'delete', _target: [path]}]);
      descriptor.hasVectorMask = false;
    } else await play([setEnabled(true)]);
  } finally {
    if (locked) group.allLocked = true;
  }
}

async function stageGroupMasks(document, removeLayer, readFromPsd = false) {
  const groups = [];
  function collect(layers) {
    for (const layer of Array.from(layers)) {
      if (layer.kind !== 'group') continue;
      groups.push(layer);
      collect(layer.layers);
    }
  }
  collect(document.layers);
  if (!groups.length) return '';
  const descriptors = await play(groups.map(group => ({_obj: 'get', _target: [layerRef(group)]})));
  for (let i = 0; i < groups.length; i++) await removeCoveringGroupClip(document, groups[i], descriptors[i]);
  if (readFromPsd) return '';
  const count = descriptors.filter(descriptor => descriptor.hasUserMask && descriptor.userMaskEnabled !== false).length;
  if (!count) return '';
  const tag = 'F2A_Mask_' + count + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  for (let i = 0; i < groups.length; i++) {
    const descriptor = descriptors[i];
    if (!descriptor.hasUserMask || descriptor.userMaskEnabled === false) continue;
    await renderMask(document, groups[i], descriptor, tag, removeLayer);
  }
  return tag;
}

module.exports = {stageGroupMasks};
