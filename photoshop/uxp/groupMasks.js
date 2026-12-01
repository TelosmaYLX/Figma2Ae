'use strict';

const {action, constants} = require('photoshop');

const layerRef = layer => ({_ref: 'layer', _id: layer.id});

async function play(commands) {
  const results = await action.batchPlay(commands.map(command => ({
    ...command, _options: {dialogOptions: 'dontDisplay'},
  })), {});
  for (const result of results) if (result._obj === 'error') throw new Error(result.message);
  return results;
}

function selection(value) {
  return {_obj: 'set', _target: [{_ref: 'channel', _property: 'selection'}], to: {_enum: 'ordinal', _value: value}};
}

function selectLayer(layer, add) {
  const command = {_obj: 'select', _target: [layerRef(layer)], makeVisible: false};
  if (add) command.selectionModifier = {_enum: 'selectionModifierType', _value: 'addToSelection'};
  return command;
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

async function stageGroupMasks(document, removeLayer) {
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
