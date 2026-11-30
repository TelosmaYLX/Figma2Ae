'use strict';

const {entrypoints, storage} = require('uxp');
const {selection, stage} = require('./transfer.js');
const base = 'http://localhost:7365/photoshop';

const sendButton = document.getElementById('send');
const destination = document.getElementById('target');
const selected = document.getElementById('selection');
const result = document.getElementById('result');
const importMode = document.getElementById('import-mode');
const importOptions = document.getElementById('import-options');
const defaultImport = importOptions.querySelector('[selected]');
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

function updateSelection() {
  const current = selection();
  const groups = current ? current.groupCount : 0;
  const layers = current ? current.ids.length - groups : 0;
  const counts = [];
  if (groups) counts.push(groups + ' 个组');
  if (layers) counts.push(layers + ' 个图层');
  selected.textContent = counts.length ? '已选 ' + counts.join('、') : '请选择图层或组';
  sendButton.disabled = busy || !target || !counts.length;
}

async function refresh() {
  if (busy) return;
  updateSelection();
  if (refreshing) return;
  refreshing = true;
  try {
    const receiver = await request('/target');
    if (!receiver.importModes) throw new Error('请刷新 AE 的 F2A 面板。');
    target = receiver;
    destination.textContent = 'AE 已连接';
  } catch (error) {
    target = null;
    destination.textContent = error.message;
  } finally {
    refreshing = false;
    updateSelection();
  }
}

sendButton.addEventListener('click', async () => {
  if (busy || !target) return;
  const current = selection();
  if (!current || !current.ids.length) { await refresh(); return; }
  const receiver = target.token;
  const name = current.group ? current.group.name : current.document.name.replace(/\.(psd|psb)$/i, '');
  const importAs = (importOptions.children[importMode.selectedIndex] || defaultImport).getAttribute('data-import-as');
  let file;
  busy = sendButton.disabled = importMode.disabled = true;
  result.textContent = '正在发送图层…';
  try {
    const temporary = await storage.localFileSystem.getTemporaryFolder();
    file = await temporary.createFile('f2a-' + Date.now() + '.psd');
    await stage(current, file);
    const query = '/import?target=' + receiver + '&name=' + encodeURIComponent(name) + '&importAs=' + importAs;
    const data = await request(query, {
      method: 'POST', headers: {'Content-Type': 'application/octet-stream'},
      body: await file.read({format: storage.formats.binary}),
    });
    result.textContent = '已导入「' + (data.footage || data.composition) + '」';
  } catch (error) { result.textContent = error.message; }
  finally {
    if (file) await file.delete().catch(() => {});
    busy = false;
    importMode.disabled = false;
    await refresh();
  }
});

entrypoints.setup({panels: {photoshopToAe: {
  show() { refresh(); if (!timer) timer = setInterval(refresh, 1500); },
  hide() { clearInterval(timer); timer = null; },
}}});
