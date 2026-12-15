'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {fixture} = require('./direct-aep.cjs');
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
    console.log('PASS: static boards, manifest, collisions and batch rollback');
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
