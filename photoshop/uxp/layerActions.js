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

module.exports = {layerRef, selectLayer, play};
