'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const aeFilename = require('../../host/figma/aeFilename.js');
const {publishBundle, resolveOutput, withStage, stat} = require('../aep/publish.cjs');
const {writeWebBundle, digest} = require('./writer.cjs');

function publishWeb(packet, destinationFor, options = {}) {
  const fitOptions = !options.exactDirectory && options.fit == null ? {fit: 'width', ...options} : options;
  return publishBundle('web', packet, writeWebBundle, destinationFor, fitOptions);
}

function exportWeb(packet, directory, options = {}) {
  return publishWeb(packet, () => directory, {
    allowWarnings: true, ...options, exactDirectory: true, createOnly: true,
  });
}

// Consume an async iterable so only one board's image data needs to be in memory.
async function exportWebBatch(packets, directory, options = {}) {
  directory = path.resolve(directory);
  const started = performance.now();
  return withStage(directory, options.signal, async stage => {
    const {incoming, replace} = stage;
    // The panel submits one board per request. Only retain this export's entries.
    const pages = options.batchPages || [];
    const files = await fs.readdir(directory);
    if (files.some(file => /^(?:report\.json|layers\.json|index\.html)$|\.aep$/i.test(file)) ||
        (!options.batchPages && files.includes('pages.json')))
      throw new Error('输出文件夹已有工程，请选择新的文件夹。');
    const seen = new Set(pages.map(p => JSON.stringify([p.fileKey, p.sourceId])));
    const decodedCache = options.decodedCache instanceof Map ? options.decodedCache : new Map();
    const results = [];
    for await (const packet of packets) {
      options.signal?.throwIfAborted();
      const {sourceId, fileKey = null} = packet;
      if (!sourceId) throw new Error('缺少画板 ID，请更新 F2A 插件后重试。');
      const identity = JSON.stringify([fileKey, sourceId]);
      if (seen.has(identity)) throw new Error('重复的画板：' + sourceId);
      seen.add(identity);
      const name = packet.name || 'Figma';
      const folder = aeFilename(name, 'Figma', 48) + '-' + digest(identity).slice(0, 10);
      const target = path.join(directory, folder);
      const old = await stat(target);
      if (old && (!options.batchPages || !old.isDirectory())) throw new Error('画板目录冲突：' + folder);
      const result = await publishWeb(packet, () => target, {
        ...(options.batchPages && options.fit == null ? {fit: 'width'} : null),
        ...options, decodedCache, exactDirectory: true, createOnly: !options.batchPages, parentStage: stage,
      });
      pages.push({sourceId, fileKey, name, folder, width: result.width, height: result.height, entry: folder + '/index.html'});
      results.push({...result, name, layers: path.join(target, 'layers.json')});
    }
    if (!results.length) throw new Error('请至少选择一个画板。');
    await fs.mkdir(incoming);
    await fs.writeFile(path.join(incoming, 'pages.json'), JSON.stringify({format: 'f2a-web', pages}, null, 2) + '\n');
    await replace('pages.json', 'pages.json', !!options.batchPages);
    return {directory, entry: results[0].entry, manifest: path.join(directory, 'pages.json'),
      pages: results, pageCount: pages.length, totalMs: Math.round(performance.now() - started)};
  });
}

async function publishWebPage(packet, destinationFor, options) {
  const pageName = typeof packet?.pageName === 'string' ? packet.pageName.trim() : '';
  const defaultName = aeFilename(pageName.replace(/\.html?$/i, ''), '画板导出', 100);
  const destination = await destinationFor(defaultName);
  if (!destination) return {cancelled: true};
  const {directory} = await resolveOutput('web', destination);
  return exportWebBatch([packet], directory, options);
}

module.exports = {exportWeb, publishWeb, exportWebBatch, publishWebPage};
