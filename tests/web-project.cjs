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
    await fs.writeFile(path.join(out, 'index.html'), 'external entry');
    await fs.writeFile(path.join(out, 'main.js'), 'external code');
    const custom = ['motion.js', 'motion.css', 'interaction.js', 'my-font.woff2'];
    for (const file of custom) await fs.writeFile(path.join(page.directory, file), 'manual ' + file);
    const untouched = await snapshot(sibling.directory);
    const assets = path.join(page.directory, 'assets');
    const image = (await fs.readdir(assets)).find(file => file.startsWith('img-'));
    const generated = ['index.html', 'style.css', 'main.js', 'layers.json', 'assets/' + image];
    const files = [...custom, ...generated].map(file => path.join(page.directory, file)).concat(batch.entry, batch.manifest);
    const time = new Date('2020-01-01T00:00:00.000Z');
    for (const file of files) await fs.utimes(file, time, time);

    const repeat = await exportWebBatch([packet], out, {update: true});
    assert.ok(repeat.pages[0].changes.unchanged > 0);
    for (const file of files) assert.equal((await fs.stat(file)).mtimeMs, time.getTime(), file + ' was rewritten');
    const updated = structuredClone(packet);
    updated.name = '新首页';
    updated.texts[0].characters = 'New copy';
    updated.texts[0].name = '标题';
    const removed = updated.nodes.splice(1, 1)[0];
    updated.nodes.unshift({...updated.nodes[0], id: 'temp', sourceId:'42:0', name:'New layer', z: 0.5});
    const result = await exportWebBatch([updated], out, {update: true});
    assert.equal(result.pageCount, 2);
    assert.equal(result.pages[0].entry, page.entry);
    assert.equal((await json(result.manifest)).pages[0].name, updated.name);
    assert.deepEqual(await snapshot(sibling.directory), untouched);
    const changes = result.pages[0].changes;
    assert.deepEqual(changes.added.map(l => l.sourceId), ['42:0']);
    assert.deepEqual(changes.removed.map(l => l.sourceId), [removed.sourceId]);
    assert.deepEqual(changes.changed.map(l => l.sourceId), [updated.texts[0].sourceId]);
    assert.equal(changes.changed[0].id, page.changes.added.find(l => l.sourceId === packet.texts[0].sourceId).id);
    assert.deepEqual((await json(path.join(page.directory, 'report.json'))).changes, changes);
    for (const file of custom) assert.equal(await read(path.join(page.directory, file)), 'manual ' + file);
    assert.equal((await fs.stat(path.join(assets, image))).mtimeMs, time.getTime());
    updated.images[0].data = png(32, 32).toString('base64');
    const replaced = await exportWebBatch([updated], out, {update: true});
    assert.deepEqual(replaced.pages[0].changes.changed.map(l => l.sourceId), [updated.images[0].sourceId]);
    assert.deepEqual(await fs.readFile(path.join(assets, image)), png(32, 32));

    assert.equal(await read(path.join(out, 'index.html')), 'external entry');
    assert.equal(await read(path.join(out, 'main.js')), 'external code');
    const saved = await snapshot(out);
    for (const bad of [packet, {...second, svg: ''}, {...second, sourceId: null}]) {
      await assert.rejects(exportWebBatch([packet, bad], out, {update: true}));
      assert.deepEqual(await snapshot(out), saved, 'a later page error must roll back previously staged pages');
    }
    await assert.rejects(exportWebBatch([packet], out), /增量更新/);
    await assert.rejects(exportWeb(packet, out, {update: true}));
    assert.deepEqual(await snapshot(out), saved);

    const legacy = path.join(root, 'legacy');
    const legacyPage = await exportWebBatch([packet], legacy);
    const old = await json(legacyPage.manifest);
    const oldFolder = old.pages[0].folder;
    await fs.mkdir(path.join(legacy, 'pages'));
    await fs.rename(path.join(legacy, oldFolder), path.join(legacy, 'pages', oldFolder));
    old.pages[0].entry = 'pages/' + old.pages[0].entry;
    await fs.writeFile(legacyPage.manifest, JSON.stringify(old));
    const legacyUpdate = await exportWebBatch([updated], legacy, {update:true});
    assert.equal(legacyUpdate.entry, path.join(legacy, old.pages[0].entry));
    await fs.access(legacyUpdate.entry);

    const collision = path.join(root, 'other');
    await fs.mkdir(collision);
    await fs.writeFile(path.join(collision, 'index.html'), 'original');
    await assert.rejects(exportWebBatch([second], collision, {update: true}));
    await assert.rejects(exportWeb(packet, collision, {update: true}));
    assert.deepEqual(await fs.readdir(collision), ['index.html']);
    assert.equal(await read(path.join(collision, 'index.html')), 'original');

    const controller = new AbortController();
    async function* cancel() {
      yield packet;
      controller.abort();
      yield second;
    }
    await assert.rejects(exportWebBatch(cancel(), out, {update: true, signal: controller.signal}), {name: 'AbortError'});
    assert.deepEqual(await snapshot(out), saved);
    console.log('PASS: independent boards, incremental files, stable IDs, motion preservation, change reports, collisions and batch rollback');
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
