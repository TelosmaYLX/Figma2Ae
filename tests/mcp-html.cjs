'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {once} = require('node:events');
const path = require('node:path');
const {mcpClient, result} = require('./mcp.cjs');
const {connectFixture} = require('./mcp-aep.cjs');
const {mockFigma} = require('./export-options.cjs');
const {fixtureScene, mockFixturePng} = require('./direct-aep.cjs');
const {start} = require('../mcp/relay.cjs');

async function check() {
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'f2a-html-'));
  const directory = path.join(root, '动效 #1');
  const relay = start({port: 0});
  await once(relay.server, 'listening');
  const port = relay.server.address().port;
  const client = mcpClient(path.resolve(__dirname, '../mcp/server.cjs'), port);
  let plugin;
  try {
    const fixture = await connectFixture(port);
    plugin = fixture.plugin;
    await client.init();
    const page = plugin.figma.currentPage;
    page.selection = [];
    assert.equal((await client.tool('export_html', {directory})).isError, true);
    page.selection = [fixture.scene];
    const web = JSON.parse(result(await client.tool('export_html', {directory})));
    assert.equal(web.entry, path.join(directory, 'index.html'));
    const html = await fs.readFile(web.entry, 'utf8');
    assert.match(html, /data-fit="width"/);
    assert.match(html, /data-layer-name=/);
    assert.ok(JSON.parse(await fs.readFile(web.layers, 'utf8')));
    assert.ok((await fs.readdir(path.join(directory,'assets'))).length);
    assert.equal((await client.tool('export_html', {directory})).isError, true);
    assert.equal(await fs.readFile(web.entry, 'utf8'), html);
    const fit = JSON.parse(result(await client.tool('export_html', {directory:path.join(root,'fit'), fit:'fit'})));
    assert.match(await fs.readFile(fit.entry, 'utf8'), /data-fit="fit"/);
    assert.equal(page.selection[0], fixture.scene);
    const motion = path.join(directory, 'motion.js');
    await assert.rejects(fs.access(motion), {code:'ENOENT'});
    await fs.writeFile(motion, 'window.keep = 1;');
    const refreshed = JSON.parse(result(await client.tool('export_html', {directory, update:true})));
    assert.deepEqual(refreshed.changes.changed, []);
    assert.deepEqual(refreshed.changes.added, []);
    assert.equal(await fs.readFile(motion,'utf8'), 'window.keep = 1;');

    const second = fixtureScene();
    mockFigma(second);
    mockFixturePng(second);
    page.appendChild(second);
    for (const frame of [fixture.scene, second]) plugin.nodes.set(frame.id, frame);
    page.selection = [fixture.scene, second];
    const project = path.join(root, '分画板');
    const batch = JSON.parse(result(await client.tool('export_html', {directory:project, batch:true})));
    assert.equal(batch.pageCount, 2);
    assert.deepEqual(batch.pages.map(p => p.sourceId), [fixture.scene.id, second.id]);
    assert.notEqual(batch.pages[0].directory, batch.pages[1].directory);
    assert.equal((await client.tool('export_html', {directory:project, batch:true})).isError,true);
    second.name = '另一张画板';
    const partial = JSON.parse(result(await client.tool('export_html', {directory:project, batch:true, update:true, nodeIds:[second.id]})));
    assert.equal(partial.pageCount, 2);
    assert.equal(partial.pages.length, 1);
    assert.equal(partial.pages[0].entry, batch.pages[1].entry);
    assert.equal(partial.pages[0].name, second.name);
    assert.deepEqual(page.selection.map(n => n.id), [fixture.scene.id, second.id]);
    console.log('PASS: MCP HTML, overwrite protection, stable layers, batch selection, targeted update and motion preservation');
  } finally {
    if (plugin) await plugin.close();
    await client.close();
    relay.server.closeAllConnections();
    await new Promise(resolve => relay.server.close(resolve));
    await fs.rm(root, {recursive:true, force:true});
  }
}
check().catch(error => {console.error(error); process.exitCode = 1;});
