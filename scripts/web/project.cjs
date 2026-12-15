'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const aeFilename = require('../../host/figma/aeFilename.js');
const {publishBundle, resolveOutput, withStage, stat} = require('../aep/publish.cjs');
const {writeWebBundle, userFiles, digest, escapeHtml} = require('./writer.cjs');

function flatten(tree) {
  const items = new Map();
  function visit(layers, parent) {
    for (const layer of layers) {
      const {id, sourceId, name, path, kind, hash, children} = layer;
      items.set(id, {id, sourceId, name, path, kind, hash, parent});
      if (children) visit(children, id);
    }
  }
  if (tree) visit(tree.layers, null);
  return items;
}

function layerChanges(before, after) {
  const old = flatten(before), current = flatten(after);
  const changes = {added: [], changed: [], removed: [], unchanged: 0};
  // Compare relative stacking only among surviving siblings.
  function order(items, other) {
    const last = new Map(), previous = new Map();
    for (const {id, parent} of items.values()) {
      if (other.get(id)?.parent !== parent) continue;
      previous.set(id, last.get(parent));
      last.set(parent, id);
    }
    return previous;
  }
  const from = order(old, current), to = order(current, old);
  const describe = ({id, name, sourceId, path, kind}) => ({id, name, sourceId, path, kind});
  for (const [id, item] of current) {
    const prev = old.get(id);
    if (!prev) changes.added.push(describe(item));
    else if (item.hash !== prev.hash || item.parent !== prev.parent || from.get(id) !== to.get(id)) {
      changes.changed.push({...describe(item), previousPath: prev.path});
    } else changes.unchanged++;
  }
  for (const [id, item] of old) if (!current.has(id)) changes.removed.push(describe(item));
  return changes;
}

async function installWeb({directory, incoming, previous, replace}) {
  const last = path.join(directory, 'layers.json');
  const before = previous && await stat(last) ? JSON.parse(await fs.readFile(last, 'utf8')) : null;
  const after = JSON.parse(await fs.readFile(path.join(incoming, 'layers.json'), 'utf8'));
  const changes = layerChanges(before, after);
  for (const file of ['style.css', 'main.js', 'layers.json']) await replace(file, file, !!previous);
  for (const file of Object.keys(userFiles)) {
    const existing = await stat(path.join(directory, file));
    if (!existing) await replace(file, file, false);
    else if (!existing.isFile()) throw new Error('动效文件路径不可用：' + file);
  }
  const report = path.join(incoming, 'report.json');
  const data = JSON.parse(await fs.readFile(report, 'utf8'));
  await fs.writeFile(report, JSON.stringify({...data, changes}, null, 2) + '\n');
  return changes;
}

function publishWeb(packet, destinationFor, options = {}) {
  return publishBundle('web', packet, writeWebBundle, destinationFor, {...options, installWeb});
}

function exportWeb(packet, directory, options = {}) {
  return publishWeb(packet, () => directory, {
    allowWarnings: true, ...options, exactDirectory: true, createOnly: !options.update,
  });
}

function projectIndex(pages) {
  const links = pages.map(page =>
    `    <a href="pages/${encodeURIComponent(page.folder)}/index.html"><span>${escapeHtml(page.name)}</span>` +
    `<small>${page.width} × ${page.height}</small></a>`).join('\n');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>画板预览</title>
  <style>
    * { box-sizing:border-box }
    body { margin:0; background:#17181b; color:#f4f4f5; font:15px/1.5 system-ui,sans-serif }
    main { margin:clamp(32px,8vw,88px) auto; padding:0 20px; max-width:720px }
    h1 { font-size:24px; margin:0 0 24px }
    a { display:flex; align-items:center; gap:16px; padding:16px; margin-top:8px;
        background:#24262b; color:inherit; text-decoration:none; border-radius:8px }
    span { flex:1; overflow-wrap:anywhere }
    small { color:#b7bdca; font-variant-numeric:tabular-nums }
    a:hover { background:#30343b }
    a:focus-visible { outline:2px solid #91bcff; outline-offset:2px }
  </style>
</head>
<body>
  <main>
    <h1>画板预览</h1>
${links}
  </main>
</body>
</html>
`;
}

async function readProject(directory, update) {
  const manifest = path.join(directory, 'pages.json');
  const files = await fs.readdir(directory);
  if (files.some(file => /^(?:report\.json|main\.js|layers\.json)$|\.aep$/i.test(file)))
    throw new Error('文件夹内已有单页或其他工程，请换个名称。');
  if (!await stat(manifest)) {
    if (files.some(file => /^(?:index\.html|pages)$/i.test(file))) throw new Error('文件夹内已有网页，请换个名称。');
    return [];
  }
  if (!update) throw new Error('输出文件夹已有画板，请启用增量更新。');
  const project = JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (project.format !== 'f2a-web' || !Array.isArray(project.pages) || project.pages.some(p =>
    !p.folder || aeFilename(p.folder, '', 80) !== p.folder || !Number.isFinite(p.width) || !Number.isFinite(p.height)))
    throw new Error('无效的 F2A 画板清单。');
  return project.pages;
}

// Consume an async iterable so only one board's image data needs to be in memory.
async function exportWebBatch(packets, directory, options = {}) {
  directory = path.resolve(directory);
  const started = performance.now();
  return withStage(directory, options.signal, true, async stage => {
    const {incoming, replace, undo} = stage;
    const pages = await readProject(directory, options.update);
    const existing = pages.length > 0;
    const root = path.join(directory, 'pages');
    const info = await stat(root);
    if (info && !info.isDirectory()) throw new Error('画板目录不可用。');
    if (!info) { await fs.mkdir(root); undo.push(() => fs.rmdir(root)); }
    const seen = new Set(), results = [];
    for await (const packet of packets) {
      options.signal?.throwIfAborted();
      const {sourceId, fileKey = null} = packet;
      if (!sourceId) throw new Error('缺少画板 ID，请更新 F2A 插件后重试。');
      const identity = JSON.stringify([fileKey, sourceId]);
      if (seen.has(identity)) throw new Error('重复的画板：' + sourceId);
      seen.add(identity);
      const index = pages.findIndex(p => p.sourceId === sourceId && p.fileKey === fileKey);
      const name = packet.name || 'Figma';
      const folder = index >= 0 ? pages[index].folder : aeFilename(name, 'Figma', 48) + '-' + digest(identity).slice(0, 10);
      const target = path.join(root, folder);
      const old = await stat(target);
      if (old && (index < 0 || !old.isDirectory())) throw new Error('画板目录冲突：' + folder);
      const result = await exportWeb(packet, target, {...options, update: index >= 0, parentStage: stage});
      const page = {sourceId, fileKey, name, folder, width: result.width, height: result.height, entry: 'pages/' + folder + '/index.html'};
      if (index >= 0) pages[index] = page;
      else pages.push(page);
      results.push({...result, name, layers: path.join(target, 'layers.json')});
    }
    if (!results.length) throw new Error('请至少选择一个画板。');
    await fs.mkdir(incoming);
    await fs.writeFile(path.join(incoming, 'pages.json'), JSON.stringify({format: 'f2a-web', pages}, null, 2) + '\n');
    await fs.writeFile(path.join(incoming, 'index.html'), projectIndex(pages));
    for (const file of ['pages.json', 'index.html']) await replace(file, file, existing);
    return {directory, entry: path.join(directory, 'index.html'), manifest: path.join(directory, 'pages.json'),
      pages: results, pageCount: pages.length, totalMs: Math.round(performance.now() - started)};
  });
}

async function publishWebPage(packet, destinationFor, options) {
  const destination = await destinationFor('画板预览');
  if (!destination) return {cancelled: true};
  const {directory} = await resolveOutput('web', destination);
  return exportWebBatch([packet], directory, {...options, update: true, allowWarnings: false});
}

module.exports = {exportWeb, publishWeb, exportWebBatch, publishWebPage};
