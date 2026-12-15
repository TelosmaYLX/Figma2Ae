'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {fixture, png} = require('./direct-aep.cjs');
const {exportAep, publishAep} = require('../scripts/export-aep.cjs');
const {exportWeb, publishWeb} = require('../scripts/export-web.cjs');

async function snapshot(dir) {
  const tree = {};
  for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
    const file = path.join(dir, entry.name);
    tree[entry.name] = entry.isDirectory() ? await snapshot(file) : await fs.readFile(file);
  }
  return tree;
}

async function check() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-publish-'));
  try {
    const packet = await fixture();
    const changed = {...packet, name: '更新', duration: 7, imageCount: 0, images: []};
    const partial = {...changed, imageCount: 1, images: [{...packet.images[0], data: png(32, 32).toString('base64')}]};
    for (const web of [false, true]) {
      const name = web ? '网页' : '工程';
      const base = path.join(root, name);
      const destination = base + (web ? '.html' : '.aep');
      const publish = web ? publishWeb : publishAep;
      const other = web ? publishAep : publishWeb;
      const first = await publish(packet, () => destination, {tempRoot: root});
      const entry = first.project || first.entry;
      const assets = path.join(base, web ? 'assets' : 'Assets');
      const extra = path.join(assets, 'Photoshop', 'PSD-1', 'Extras.psd');
      await fs.mkdir(path.dirname(extra), {recursive: true});
      await fs.writeFile(extra, 'PSD');
      await fs.writeFile(path.join(assets, '1234.png'), 'user');
      await fs.writeFile(path.join(base, 'notes.txt'), 'notes');
      if (!web) await fs.writeFile(path.join(base, 'project.aep'), 'another project');
      const before = await snapshot(base);
      await assert.rejects(other(packet, () => base + (web ? '.aep' : '.html')), /文件夹/);
      await assert.rejects((web ? exportAep : exportWeb)(packet, base), /文件夹/);
      if (!web) await assert.rejects(publish(changed, () => path.join(base, 'project.aep')), /其他 AEP/);
      assert.deepEqual(await snapshot(base), before, 'cross-format collisions leave the whole bundle intact');

      // Exercise failures after assets and the report have been swapped.
      for (const cancel of [false, true]) {
        const controller = new AbortController();
        const rename = fs.rename;
        fs.rename = async (src, dest) => {
          if (!cancel && dest === entry) throw Object.assign(new Error('locked'), {code: 'EBUSY'});
          await rename(src, dest);
          if (cancel && dest === path.join(base, 'report.json')) controller.abort();
        };
        try {
          await assert.rejects(publish(partial, () => entry, {signal: controller.signal, tempRoot: root}),
            cancel ? {name: 'AbortError'} : /locked|无法覆盖/);
        } finally { fs.rename = rename; }
        assert.deepEqual(await snapshot(base), before, 'rollback restores every byte');
      }
      await publish(changed, () => destination, {tempRoot: root});
      assert.deepEqual((await fs.readdir(assets)).sort(), ['1234.png', 'Photoshop']);
      assert.equal(await fs.readFile(extra, 'utf8'), 'PSD');
      assert.equal(await fs.readFile(path.join(base, 'notes.txt'), 'utf8'), 'notes');
      if (!web) assert.equal(await fs.readFile(path.join(base, 'project.aep'), 'utf8'), 'another project');
      await publish(packet, () => entry, {tempRoot: root});
      assert.equal((await fs.readdir(assets)).length, 4, 'in-place overwrite restores both generated assets');
      const report = path.join(base, 'report.json');
      if (web) {
        const data = JSON.parse(await fs.readFile(report, 'utf8'));
        delete data.bundleAssets;
        await fs.writeFile(report, JSON.stringify(data));
        await assert.rejects(publish(partial, () => entry), /素材清单/);
        continue;
      }
      const legacy = JSON.parse(await fs.readFile(report, 'utf8'));
      delete legacy.bundleAssets;
      delete legacy.entry;
      await fs.writeFile(report, JSON.stringify(legacy));
      await publish(partial, () => entry, {tempRoot: root});
      assert.equal((await fs.readdir(assets)).length, 4, 'legacy exports retain unlisted assets');
      assert.deepEqual(await fs.readFile(path.join(assets, '0000.png')), png(32, 32));
      const restored = await snapshot(base);
      await assert.rejects(publish(packet, () => entry), /同名文件/);
      assert.deepEqual(await snapshot(base), restored, 'an unowned asset collision rolls back earlier writes');
    }
    const cli = path.join(root, 'CLI');
    await exportAep(packet, cli);
    const before = await snapshot(cli);
    await assert.rejects(publishAep(changed, () => cli + '.aep'), /其他 AEP/);
    assert.deepEqual(await snapshot(cli), before);
    await publishAep(changed, () => path.join(cli, 'project.aep'));
    assert.deepEqual(await fs.readdir(path.join(cli, 'Assets')), []);
    assert.deepEqual((await fs.readdir(root)).sort(), ['CLI', '工程', '网页']);
    console.log('PASS: AEP/Web collision isolation, rollback on lock and abort, owned assets and Photoshop files');
  } finally { await fs.rm(root, {recursive: true, force: true}); }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
