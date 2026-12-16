'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {fixture, png} = require('./direct-aep.cjs');
const {exportWeb, exportWebBatch} = require('../scripts/export-web.cjs');

const read = file => fs.readFile(file, 'utf8');
const json = async file => JSON.parse(await read(file));

async function snapshot(dir) {
  const result = {};
  for (const item of await fs.readdir(dir, {withFileTypes: true})) {
    const file = path.join(dir, item.name);
    result[item.name] = item.isDirectory() ? await snapshot(file) : await fs.readFile(file);
  }
  return result;
}

async function check() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-pages-'));
  try {
    const packet = {...await fixture(), name: '首页 #1 / <test>', fileKey: 'file', sourceId: '5:1'};
    const second = {...packet, sourceId: '5:2'};
    const out = path.join(root, '预览');
    const batch = await exportWebBatch([packet, second], out);
    const [page, sibling] = batch.pages;
    const manifest = await json(batch.manifest);
    assert.notEqual(page.directory, sibling.directory);
    assert.equal(manifest.pages.length, 2);
    assert.equal(batch.entry, page.entry);
    assert.equal(path.dirname(page.directory), out);
    assert.deepEqual((await fs.readdir(out)).sort(), ['pages.json', ...manifest.pages.map(p => p.folder)].sort());
    for (const board of manifest.pages) await fs.access(path.join(out, board.entry));
    const html = await read(page.entry);
    assert.match(html, /style\.css[\s\S]+main\.js/);
    assert.doesNotMatch(html, /motion\.(css|js)|interaction\.js/);
    assert.deepEqual((await fs.readdir(page.directory)).sort(), ['assets', 'index.html', 'layers.json', 'main.js', 'report.json', 'style.css']);
    assert.equal('changes' in page, false);
    assert.equal('changes' in await json(path.join(page.directory, 'report.json')), false);
    assert.equal('hash' in (await json(page.layers)).layers[0], false);
    const saved = await snapshot(out);
    await assert.rejects(exportWebBatch([packet], out), /文件夹/);
    await assert.rejects(exportWeb(packet, out), /各画框独立导出html/);
    assert.deepEqual(await snapshot(out), saved);
    const fresh = path.join(root, 'fresh');
    for (const bad of [packet, {...second, svg: ''}, {...second, sourceId: null}]) {
      await assert.rejects(exportWebBatch([packet, bad], fresh));
      await assert.rejects(fs.access(fresh), {code:'ENOENT'});
    }

    const collision = path.join(root, 'other');
    await fs.mkdir(collision);
    await fs.writeFile(path.join(collision, 'index.html'), 'original');
    await assert.rejects(exportWebBatch([second], collision));
    await assert.rejects(exportWeb(packet, collision));
    assert.deepEqual(await fs.readdir(collision), ['index.html']);
    assert.equal(await read(path.join(collision, 'index.html')), 'original');

    const controller = new AbortController();
    async function* cancel() {
      yield packet;
      controller.abort();
      yield second;
    }
    await assert.rejects(exportWebBatch(cancel(), fresh, {signal: controller.signal}), {name: 'AbortError'});
    assert.deepEqual(await snapshot(out), saved);

    // Verify compact short-hash DOM IDs (no f2a- prefix on layers/defs) and indexed Windows-safe image asset names.
    const namingDir = path.join(root, 'naming');
    const tinyPng = png(16, 16).toString('base64');
    const namedPacket = {
      ...packet,
      name: '命名测试页',
      sourceId: '9:1',
      nodes: [
        {...packet.nodes[0], id: 'n1', sourceId: '9:10', name: '顶部导航 / 按钮'},
        {...packet.nodes[0], id: 'n2', sourceId: '9:11', name: '2026主背景'},
      ],
      texts: [
        {...packet.texts[0], id: 't1', sourceId: '9:12', name: '主标题'},
      ],
      images: [
        {...packet.images[0], sourceId: '9:20', name: '主图:<A>/"B"\\C|D?E*F #1 50%.png', reference: false, data: tinyPng, ext: 'png', natW: 16, natH: 16},
        {...packet.images[0], sourceId: '9:21', name: '***???', reference: false, data: tinyPng, ext: 'png', natW: 16, natH: 16},
        {...packet.images[0], sourceId: '9:1', name: '命名测试页_原图对照', reference: true, data: tinyPng, ext: 'png', natW: 16, natH: 16},
      ],
      imageCount: 3,
    };
    const namedRes = await exportWeb(namedPacket, namingDir);
    const namedHtml = await read(namedRes.entry);
    const namedCss = await read(path.join(namingDir, 'style.css'));
    const namedLayers = await json(path.join(namingDir, 'layers.json'));
    const namedAssets = (await fs.readdir(path.join(namingDir, 'assets'))).sort();
    assert.deepEqual(namedAssets, ['0000_主图ABCDEF 1 50.png', '0001.png', 'reference.png']);
    const flatLayers = [];
    (function walk(list) { for (const item of list || []) { flatLayers.push(item); walk(item.children); } })(namedLayers.layers);
    assert.ok(flatLayers.every(item => !item.id.startsWith('f2a-')), 'layer DOM IDs should not carry f2a- prefix');
    const navLayer = flatLayers.find(item => item.name === '顶部导航 / 按钮');
    const numLayer = flatLayers.find(item => item.name === '2026主背景');
    const titleLayer = flatLayers.find(item => item.name === '主标题');
    assert.match(navLayer.id, /^顶部导航-按钮-[0-9a-f]{6}$/);
    assert.match(numLayer.id, /^shape-2026主背景-[0-9a-f]{6}$/);
    assert.match(titleLayer.id, /^主标题-[0-9a-f]{6}$/);
    assert.doesNotMatch(namedHtml, /id="f2a-(?!stage")/);
    assert.doesNotMatch(namedCss, /#f2a-(?!stage\b)/);
    assert.match(namedHtml, /assets\/0000_主图ABCDEF 1 50\.png/);
    console.log('PASS: static boards, manifest, collisions, batch rollback, short-hash IDs and indexed Windows-safe image names');
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
