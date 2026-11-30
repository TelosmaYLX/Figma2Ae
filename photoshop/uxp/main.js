'use strict';

const {entrypoints, storage} = require('uxp');
const {selection, stage} = require('./transfer.js');
const base = 'http://localhost:7365/photoshop';

const sendButton = document.getElementById('send');
const destination = document.getElementById('target');
const selected = document.getElementById('selection');
const result = document.getElementById('result');
let timer;
let busy = false;
let refreshing = false;
let target = null;

async function request(url, options) {
  let response;
  const headers = {'X-F2A-Photoshop': '1', ...options?.headers};
  try { response = await fetch(base + url, {...options, headers}); }
  catch (error) { throw new Error('请打开 AE 的 F2A 面板。'); }
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('请更新并刷新 AE 的 F2A 面板。');
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function refresh() {
  if (busy || refreshing) return;
  refreshing = true;
  try {
    target = await request('/target');
    destination.textContent = target.id ? 'AE · ' + target.name : 'AE · 新建合成';
  } catch (error) {
    target = null;
    destination.textContent = error.message;
  } finally { refreshing = false; }
  const current = selection();
  const count = current ? current.ids.length : 0;
  selected.textContent = count ? '已选 ' + count + ' 个图层' : '请选择 Photoshop 图层';
  sendButton.disabled = busy || !target || !count;
}

sendButton.addEventListener('click', async () => {
  if (busy || !target) return;
  const current = selection();
  if (!current || !current.ids.length) { await refresh(); return; }
  const receiver = target.token;
  const name = current.document.name.replace(/\.(psd|psb)$/i, '');
  let file;
  busy = sendButton.disabled = true;
  result.textContent = '正在发送图层…';
  try {
    const temporary = await storage.localFileSystem.getTemporaryFolder();
    file = await temporary.createFile('f2a-' + Date.now() + '.psd');
    await stage(current, file);
    const data = await request('/import?target=' + receiver + '&name=' + encodeURIComponent(name), {
      method: 'POST', headers: {'Content-Type': 'application/octet-stream'},
      body: await file.read({format: storage.formats.binary}),
    });
    result.textContent = '已放入「' + data.composition + '」' +
      (data.mode === 'composite' ? ' · 保真预合成' : ' · ' + data.layers + ' 个图层');
  } catch (error) { result.textContent = error.message; }
  finally {
    if (file) await file.delete().catch(() => {});
    busy = false;
    await refresh();
  }
});

entrypoints.setup({panels: {photoshopToAe: {
  show() { refresh(); if (!timer) timer = setInterval(refresh, 1500); },
  hide() { clearInterval(timer); timer = null; },
}}});
