'use strict';

const {app, action, core} = require('photoshop');
const {storage} = require('uxp');
const {selectionTree, pruneCopy} = require('./selection.js');

function selection() {
  if (!app.documents.length) return null;
  const document = app.activeDocument;
  const layers = Array.from(document.activeLayers);
  const groups = layers.filter(layer => layer.kind === 'group');
  return {
    document, ids: layers.map(layer => layer.id), groupCount: groups.length,
    group: layers.length === 1 && groups.length === 1 ? groups[0] : null,
  };
}

async function stage(current, file, includeDependencies) {
  await core.executeAsModal(async () => {
    const tree = selectionTree(current.document, current.ids, includeDependencies);
    const copy = await current.document.duplicate('F2A');
    try {
      await pruneCopy(copy.layers, tree);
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
}

module.exports = {selection, stage};
