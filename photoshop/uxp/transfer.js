'use strict';

const {app, action, constants, core} = require('photoshop');
const {storage} = require('uxp');
const {selectionTree, linkedSelection, isolateCopy} = require('./selection.js');
const {planBlendRenames, planClearBlendRenames, formatBlendResult, formatClearBlendResult} = require('./blendNames.js');
const {readLayerTree, play, setLayerLock, renameLayer} = require('./layerActions.js');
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

async function stage(current, file, layered, readGroupMasks, convertShapes) {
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
        await prepareVectorLayers(copy, !!convertShapes);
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

async function runBlendRenamePlan(current, buildPlan, formatMessage, commandName) {
  const document = current?.document || (app.documents.length ? app.activeDocument : null);
  if (!document) throw new Error('请先打开 Photoshop 文档。');
  let outcome;
  await core.executeAsModal(async executionContext => {
    const tree = await readLayerTree(document);
    const plan = buildPlan(tree);
    if (!plan.renames.length) {
      outcome = {changed: 0, message: formatMessage(plan.summary), summary: plan.summary};
      return;
    }
    const hostControl = executionContext && executionContext.hostControl;
    const suspensionID = hostControl && typeof hostControl.suspendHistory === 'function'
      ? await hostControl.suspendHistory({documentID: document.id, name: commandName})
      : null;
    let committed = false;
    let unlocked = false;
    try {
      if (plan.unlockIds.length) {
        await play(plan.unlockIds.map(id => setLayerLock(id, false)));
        unlocked = true;
      }
      await play(plan.renames.map(item => renameLayer(item.id, item.name)));
      if (unlocked) {
        await play(plan.unlockIds.slice().reverse().map(id => setLayerLock(id, true)));
        unlocked = false;
      }
      committed = true;
    } finally {
      if (unlocked) {
        await play(plan.unlockIds.slice().reverse().map(id => setLayerLock(id, true))).catch(() => {});
      }
      if (suspensionID != null) {
        await hostControl.resumeHistory(suspensionID, committed);
      }
    }
    outcome = {changed: plan.renames.length, message: formatMessage(plan.summary), summary: plan.summary};
  }, {commandName});
  return outcome;
}

async function markBlends(current) {
  return runBlendRenamePlan(current, planBlendRenames, formatBlendResult, '标注叠加模式');
}

async function clearBlends(current) {
  return runBlendRenamePlan(current, planClearBlendRenames, formatClearBlendResult, '清除叠加标注');
}

module.exports = {selection, localDocumentPath, link, stage, markBlends, clearBlends};
