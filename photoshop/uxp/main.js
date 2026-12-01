'use strict';

const {entrypoints, storage} = require('uxp');
const {selection, stage} = require('./transfer.js');
const base = 'http://localhost:7365/photoshop';

const sendButton = document.getElementById('send');
const targetLabel = document.getElementById('target');
const selected = document.getElementById('selection');
const result = document.getElementById('result');
const destinationPicker = document.getElementById('destination');
const layerSizeField = document.getElementById('layer-size-field');
const layerSizePicker = document.getElementById('layer-size');
const shapeOption = document.getElementById('convert-shapes');
let timer;
let busy = false;
let refreshing = false;
let target = null;

async function request(url, options) {
  let response;
  const headers = {'X-F2A-Photoshop': '1', ...options?.headers};
  try { response = await fetch(base + url, {...options, headers}); }
  catch (error) { throw new Error('AE 未连接，请打开或刷新 F2A。'); }
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('请更新并刷新 AE 的 F2A 面板。');
  if (!response.ok) throw new Error(data.error);
  return data;
}

function choice(picker) {
  const options = picker.children[0].children;
  return (options[picker.selectedIndex] || options[0]).getAttribute('data-value');
}

function updateSelection() {
  const current = selection();
  const groups = current ? current.groupCount : 0;
  const layers = current ? current.ids.length - groups : 0;
  const counts = [];
  if (groups) counts.push(groups + ' 个组');
  if (layers) counts.push(layers + ' 个图层');
  selected.textContent = counts.length ? '已选 ' + counts.join('、') : '请选择图层或组';
  const destination = choice(destinationPicker);
  const useActiveComp = destination === 'current';
  if (destination === 'footage') layerSizeField.setAttribute('hidden', '');
  else layerSizeField.removeAttribute('hidden');
  if (target) {
    targetLabel.textContent = !useActiveComp ? 'AE 已连接' :
      target.id ? '目标合成「' + target.name + '」' : '请在 AE 打开目标合成。';
  }
  sendButton.disabled = busy || !target || !counts.length || (useActiveComp && !target.id);
}

async function refresh() {
  if (busy) return;
  updateSelection();
  if (refreshing) return;
  refreshing = true;
  try {
    const receiver = await request('/target');
    if (!receiver.canTargetComp || !receiver.canConvertShapes) throw new Error('请刷新 AE 的 F2A 面板。');
    target = receiver;
  } catch (error) {
    target = null;
    targetLabel.textContent = error.message;
  } finally {
    refreshing = false;
    updateSelection();
  }
}

destinationPicker.addEventListener('change', updateSelection);
sendButton.addEventListener('click', async () => {
  if (sendButton.disabled) return;
  const current = selection();
  if (!current || !current.ids.length) { await refresh(); return; }
  const receiver = target;
  const destination = choice(destinationPicker);
  const importAs = destination === 'footage' ? 'FOOTAGE' : choice(layerSizePicker);
  const compId = destination === 'current' ? receiver.id : 0;
  const convertShapes = destination !== 'footage' && shapeOption.checked;
  let file;
  busy = sendButton.disabled = destinationPicker.disabled = layerSizePicker.disabled = true;
  shapeOption.disabled = true;
  result.textContent = '正在发送图层…';
  try {
    const temporary = await storage.localFileSystem.getTemporaryFolder();
    file = await temporary.createFile('f2a-' + Date.now() + '.psd');
    const groupMaskTag = await stage(current, file, importAs !== 'FOOTAGE');
    if (groupMaskTag && !receiver.canPreserveGroupMasks) throw new Error('请更新并刷新 AE 的 F2A 面板。');
    let query = '/import?target=' + receiver.token + '&name=' + encodeURIComponent(current.name) + '&importAs=' + importAs;
    if (compId) query += '&compId=' + compId;
    if (convertShapes) query += '&convertShapes=1';
    if (groupMaskTag) query += '&groupMaskTag=' + groupMaskTag;
    const data = await request(query, {
      method: 'POST', headers: {'Content-Type': 'application/octet-stream'},
      body: await file.read({format: storage.formats.binary}),
    });
    const imported = (compId ? '已添加到「' : '已导入「') + (data.footage || data.composition) + '」';
    result.textContent = convertShapes ? imported + (data.shapes ? ' · ' + data.shapes + ' 个形状' : ' · 无可转换形状') : imported;
  } catch (error) { result.textContent = error?.message || String(error); }
  finally {
    if (file) await file.delete().catch(() => {});
    busy = false;
    destinationPicker.disabled = layerSizePicker.disabled = false;
    shapeOption.disabled = false;
    await refresh();
  }
});

entrypoints.setup({panels: {photoshopToAe: {
  show() { refresh(); if (!timer) timer = setInterval(refresh, 1500); },
  hide() { clearInterval(timer); timer = null; },
}}});
