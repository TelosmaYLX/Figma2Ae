'use strict';

const {action} = require('photoshop');

const layerRef = layer => ({_ref: 'layer', _id: layer.id});

function selectLayer(layer, add) {
  const command = {_obj: 'select', _target: [layerRef(layer)], makeVisible: false};
  if (add) command.selectionModifier = {_enum: 'selectionModifierType', _value: 'addToSelection'};
  return command;
}

async function play(commands) {
  const results = await action.batchPlay(commands.map(command => ({
    ...command, _options: {dialogOptions: 'dontDisplay'},
  })), {});
  for (const result of results) if (result._obj === 'error') throw new Error(result.message);
  return results;
}

function setLayerLock(id, locked) {
  return {
    _obj: 'applyLocking',
    _target: [{_ref: 'layer', _id: id}],
    layerLocking: {_obj: 'layerLocking', protectAll: !!locked},
  };
}

function renameLayer(id, name) {
  return {
    _obj: 'set',
    _target: [{_ref: 'layer', _id: id}],
    to: {_obj: 'layer', name: String(name)},
  };
}

async function readLayerTree(document) {
  const [result] = await play([{
    _obj: 'multiGet', _target: {_ref: [{_ref: 'document', _id: document.id}]},
    extendedReference: [
      ['layerID', 'name', 'layerSection', 'group', 'background', 'mode', 'layerLocking',
        'hasUserMask', 'userMaskEnabled', 'hasVectorMask', 'vectorMaskEnabled'],
      {_obj: 'layer', index: document.backgroundLayer ? 0 : 1, count: -1},
    ],
    options: {failOnMissingProperty: false, failOnMissingElement: false},
  }]);
  const root = {layers: []}, parents = [root];
  // Photoshop lists records from the bottom up, with both ends of each group.
  for (let i = result.list.length - 1; i >= 0; i--) {
    const record = result.list[i], section = record.layerSection._value;
    if (section === 'layerSectionEnd') {
      if (parents.length > 1) parents.pop();
      continue;
    }
    const layer = {id: record.layerID, name: record.name,
      isClippingMask: record.group, isBackgroundLayer: record.background};
    if (record.mode && record.mode._value) layer.blendMode = record.mode._value;
    if (record.layerLocking && record.layerLocking.protectAll) layer.allLocked = true;
    parents[parents.length - 1].layers.push(layer);
    if (section === 'layerSectionStart') {
      layer.kind = 'group';
      if ((record.hasUserMask && record.userMaskEnabled !== false) ||
          (record.hasVectorMask && record.vectorMaskEnabled !== false)) layer.masked = true;
      layer.layers = [];
      parents.push(layer);
    }
  }
  return root;
}

module.exports = {layerRef, selectLayer, setLayerLock, renameLayer, play, readLayerTree};
