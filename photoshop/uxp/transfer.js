'use strict';

const {app, action, constants, core} = require('photoshop');
const {storage} = require('uxp');
const {selectionTree, linkedSelection, isolateCopy} = require('./selection.js');
const {readLayerTree} = require('./layerActions.js');
const {stageGroupMasks} = require('./groupMasks.js');
const {prepareVectorLayers} = require('./vectorLayers.js');

function selection() {
  if (!app.documents.length) return null;
  const document = app.activeDocument;
  const layers = Array.from(document.activeLayers);
  const groups = layers.filter(layer => layer.kind === 'group');
  return {
    document, ids: layers.map(layer => layer.id), groupCount: groups.length,
    name: layers.length === 1 ? layers[0].name : document.title.replace(/\.(psd|psb)$/i, ''),
  };
}

function localDocumentPath(current) {
  const document = current?.document;
  if (!document || document.cloudDocument) return '';
  const file = document.path;
  return typeof file === 'string' && /^(?:[a-z]:[\\/]|\/(?!\/)).*\.ps[db]$/i.test(file) ? file : '';
}

async function link(current, file) {
  if (!current.document.saved) throw new Error('请先保存 PSD。');
  return {file, selection: linkedSelection(await readLayerTree(current.document), current.ids)};
}

async function removeLayer(layer) {
  if (layer.kind !== 'group') return layer.delete();
  // Photoshop can remove the group alone and promote its remaining children.
  const [result] = await action.batchPlay([{
    _obj: 'delete', _target: [{_ref: 'layer', _id: layer.id}], deleteContained: true,
    _options: {dialogOptions: 'dontDisplay'},
  }], {});
  if (result._obj === 'error') throw new Error(result.message);
}

async function stage(current, file, layered, readGroupMasks) {
  let groupMaskTag = '';
  await core.executeAsModal(async () => {
    const tree = selectionTree(await readLayerTree(current.document), current.ids);
    const copy = await current.document.duplicate('F2A');
    try {
      await isolateCopy(copy.layers, tree, {
        moveBefore: (layer, before) => layer.move(before, constants.ElementPlacement.PLACEBEFORE),
        remove: removeLayer,
      });
      if (layered) {
        await prepareVectorLayers(copy);
        groupMaskTag = await stageGroupMasks(copy, removeLayer, readGroupMasks);
      }
      const [save] = await action.batchPlay([{
        _obj: 'save',
        as: {_obj: 'photoshop35Format', maximizeCompatibility: true},
        in: {_path: storage.localFileSystem.createSessionToken(file), _kind: 'local'},
        documentID: copy.id,
        copy: true,
        embedProfiles: true,
        _options: {dialogOptions: 'dontDisplay'},
      }], {});
      if (save._obj === 'error') throw new Error(save.message);
    } finally { await copy.closeWithoutSaving(); }
  }, {commandName: '发送 Photoshop 图层到 AE'});
  return groupMaskTag;
}

module.exports = {selection, localDocumentPath, link, stage};
