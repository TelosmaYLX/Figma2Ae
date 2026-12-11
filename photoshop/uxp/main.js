'use strict';

const classic = typeof window !== 'undefined' && window.F2AClassicPhotoshop;
const {entrypoints, storage} = classic || require('uxp');
const {selection, localDocumentPath, link, stage, markBlends, clearBlends} = classic || require('./transfer.js');
const base = 'http://localhost:7365/photoshop';

const sendButton = document.getElementById('send');
const markBlendsButton = document.getElementById('mark-blends');
const clearBlendsButton = document.getElementById('clear-blends');
const targetLabel = document.getElementById('target');
const selected = document.getElementById('selection');
const result = document.getElementById('result');
const destinationOptions = Array.from(document.querySelectorAll('#destination input'));
const layerSizeField = document.getElementById('layer-size-field');
const layerSizeOptions = Array.from(document.querySelectorAll('#layer-size input'));
const shapeOption = document.getElementById('convert-shapes');
const smartOption = document.getElementById('expand-smart-objects');
const skewOption = document.getElementById('preserve-smart-skew');
let timer;
let busy = false;
let refreshing = false;
let target = null;

async function request(url, options) {
  let response;
  const headers = Object.assign({'X-F2A-Photoshop': '1'}, options && options.headers);
  try { response = await (classic ? classic.fetch : fetch)(base + url, Object.assign({}, options, {headers})); }
  catch (error) { throw new Error('AE 未连接，请打开或刷新 F2A。'); }
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('请更新并刷新 AE 的 F2A 面板。');
  if (!response.ok) throw new Error(data.error);
  return data;
}

function choice(options) {
  return options.find(option => option.checked).value;
}

function canLinkPsd(destination, receiver, documentPath) {
  return destination !== 'footage' && receiver && receiver.canLinkPsd && /\.psd$/i.test(documentPath);
}

function setOptionsDisabled(disabled) {
  const all = [...destinationOptions, ...layerSizeOptions, shapeOption, smartOption];
  if (skewOption) all.push(skewOption);
  if (markBlendsButton) all.push(markBlendsButton);
  if (clearBlendsButton) all.push(clearBlendsButton);
  for (const option of all) option.disabled = disabled;
}

function updateSelection() {
  const current = selection();
  const groups = current ? current.groupCount : 0;
  const layers = current ? current.ids.length - groups : 0;
  const counts = [];
  if (groups) counts.push(groups + ' 个组');
  if (layers) counts.push(layers + ' 个图层');
  selected.textContent = counts.length ? '已选 ' + counts.join('、') : '请选择图层或组';
  const destination = choice(destinationOptions);
  const useActiveComp = destination === 'current';
  if (destination === 'footage') layerSizeField.setAttribute('hidden', '');
  else layerSizeField.removeAttribute('hidden');
  shapeOption.disabled = busy;
  smartOption.disabled = busy;
  if (skewOption) skewOption.disabled = busy;
  if (target) {
    targetLabel.textContent = !useActiveComp ? 'AE 已连接' :
      target.id ? '目标合成「' + target.name + '」' : '请在 AE 打开目标合成。';
  }
  if (markBlendsButton) {
    markBlendsButton.disabled = busy || !current || typeof markBlends !== 'function';
  }
  if (clearBlendsButton) {
    clearBlendsButton.disabled = busy || !current || typeof clearBlends !== 'function';
  }
  sendButton.disabled = busy || !target || !counts.length || (useActiveComp && !target.id);
}

async function refresh() {
  if (busy || refreshing) return;
  refreshing = true;
  try {
    if (classic) await classic.refreshSelection();
    updateSelection();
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

for (const option of destinationOptions) option.addEventListener('change', updateSelection);
function bindBlendTool(button, handler, workingText, doneText) {
  if (!button) return;
  button.addEventListener('click', async () => {
    if (busy || button.disabled || typeof handler !== 'function') return;
    busy = sendButton.disabled = true;
    setOptionsDisabled(true);
    result.textContent = workingText;
    try {
      const current = classic ? await classic.refreshSelection() : selection();
      if (!current) throw new Error('请先打开 Photoshop 文档。');
      const outcome = await handler(current);
      result.textContent = (outcome && outcome.message) || doneText;
    } catch (error) {
      result.textContent = (error && error.message) || String(error);
    } finally {
      busy = false;
      setOptionsDisabled(false);
      await refresh();
    }
  });
}
bindBlendTool(markBlendsButton, markBlends, '正在标注叠加模式…', '标注完成');
bindBlendTool(clearBlendsButton, clearBlends, '正在清除叠加标注…', '清除完成');
sendButton.addEventListener('click', async () => {
  if (busy || sendButton.disabled) return;
  const receiver = target;
  const destination = choice(destinationOptions);
  const importAs = destination === 'footage' ? 'FOOTAGE' : choice(layerSizeOptions);
  const compId = destination === 'current' ? receiver.id : 0;
  let file;
  busy = sendButton.disabled = true;
  setOptionsDisabled(true);
  result.textContent = '正在发送图层…';
  try {
    const current = classic ? await classic.refreshSelection() : selection();
    if (!current || !current.ids.length) throw new Error('请选择图层或组。');
    const documentPath = localDocumentPath(current);
    const convertShapes = destination !== 'footage' && shapeOption.checked;
    const source = !convertShapes && canLinkPsd(destination, receiver, documentPath) && documentPath;
    const endpoint = source ? '/import-source' : receiver.canCopyStagedPsd ? '/import-staged' : '/import';
    let query = endpoint + '?target=' + receiver.token +
      '&name=' + encodeURIComponent(current.name) + '&importAs=' + importAs;
    if (compId) query += '&compId=' + compId;
    const wantExpand = destination !== 'footage' && receiver.canExpandSmartObjects && smartOption.checked;
    const wantSkew = destination !== 'footage' && receiver.canPreserveSmartSkew && skewOption && skewOption.checked;
    if (wantExpand) query += '&expandSmartObjects=1';
    if (wantSkew) query += '&preserveSkew=1';
    if ((wantExpand || wantSkew) && !source && documentPath) {
      query += '&sourceDocument=' + encodeURIComponent(documentPath);
    }
    let contentType, body;
    if (source) {
      contentType = 'application/json';
      body = JSON.stringify(await link(current, source));
    } else {
      const temporary = await storage.localFileSystem.getTemporaryFolder();
      file = await temporary.createFile('f2a-' + Date.now() + '.psd');
      const groupMaskTag = await stage(current, file, importAs !== 'FOOTAGE', receiver.canReadGroupMasks, convertShapes);
      if (groupMaskTag && !receiver.canPreserveGroupMasks) throw new Error('请更新并刷新 AE 的 F2A 面板。');
      if (convertShapes) query += '&convertShapes=1';
      if (groupMaskTag) query += '&groupMaskTag=' + groupMaskTag;
      if (receiver.canCopyStagedPsd) {
        contentType = 'application/json';
        body = JSON.stringify({file: file.nativePath});
      } else {
        contentType = 'application/octet-stream';
        body = await file.read({format: storage.formats.binary});
      }
    }
    const data = await request(query, {
      method: 'POST', headers: {'Content-Type': contentType}, body,
    });
    const imported = (compId ? '已添加到「' : '已导入「') + (data.footage || data.composition) + '」';
    let message = convertShapes ? imported + (data.shapes ? ' · ' + data.shapes + ' 个形状' : ' · 无可转换形状') : imported;
    if (data.expanded) message += ' · 已展开 ' + data.expanded + ' 个智能对象';
    if (data.preserved) message += ' · 栅格化导入 ' + data.preserved + ' 个';
    result.textContent = message;
  } catch (error) { result.textContent = error && error.message || String(error); }
  finally {
    if (file) await file.delete().catch(() => {});
    busy = false;
    setOptionsDisabled(false);
    await refresh();
  }
});

entrypoints.setup({panels: {photoshopToAe: {
  show() { refresh(); if (!timer) timer = setInterval(refresh, 1500); },
  hide() { clearInterval(timer); timer = null; },
}}});
