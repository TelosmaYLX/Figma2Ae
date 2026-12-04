'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {once} = require('node:events');
const path = require('node:path');
const {connectPlugin, mcpClient, result} = require('./mcp.cjs');
const {mockFigma} = require('./export-options.cjs');
const {fixtureScene, mockFixturePng} = require('./direct-aep.cjs');
const {start} = require('../mcp/relay.cjs');

async function connectFixture(port) {
  const scene = fixtureScene();
  const {figma: exportMock} = mockFigma(scene);
  mockFixturePng(scene);
  const plugin = await connectPlugin(port, 'F2A selection fixture', ({figma, page}) => {
    for (const method of ['createFrame', 'group', 'loadFontAsync', 'base64Encode']) figma[method] = exportMock[method];
    page.appendChild(scene);
    page.selection = [scene];
  });
  return {plugin, scene};
}

async function check() {
  const root = path.resolve(__dirname, '..');
  const artifacts = path.join(root, 'artifacts');
  await fs.mkdir(artifacts, {recursive: true});
  const temporary = await fs.mkdtemp(path.join(artifacts, 'mcp-aep-'));
  const output = path.join(temporary, 'exports');
  await fs.mkdir(output);
  const relay = start({port: 0});
  let receivedParts = 0;
  relay.sockets.on('connection', socket => socket.on('message', data => {
    if (JSON.parse(data).type === 'aep-part') receivedParts++;
  }));
  await once(relay.server, 'listening');
  const port = relay.server.address().port;
  const entry = path.join(temporary, 'mcp-test.cjs');
  await fs.writeFile(entry, 'require(' + JSON.stringify(require.resolve('../mcp/server.cjs')) + ')');
  const client = mcpClient(entry, port, ['--require', require.resolve('./mcp-export-dialog.cjs')]);
  let plugin;
  try {
    const fixture = await connectFixture(port);
    plugin = fixture.plugin;
    const page = plugin.figma.currentPage;
    await client.init();
    plugin.elements['text-mode'].value = 'vector';
    plugin.elements['aep-duration'].value = '15';
    plugin.elements['aep-fps'].value = '24';
    const projectName = "本地工程 _20 # + [卡片] 'A&B'";
    const destination = path.join(output, "本地工程 %20 # + [卡片] 'A&B'.aep");
    const args = {destination, textMode: 'editable', aeVersion: '25.0'};

    page.selection = [];
    const empty = await client.tool('export_aep', args);
    assert.equal(empty.isError, true);
    assert.match(empty.content[0].text, /至少选择/);
    assert.deepEqual(await fs.readdir(output), []);
    page.selection = [fixture.scene];

    const project = JSON.parse(result(await client.tool('export_aep', args)));
    assert.equal(project.composition, fixture.scene.name);
    assert.ok(Number.isInteger(project.compositionId) && project.compositionId > 0);
    assert.equal(project.project, path.join(output, projectName, projectName + '.aep'));
    assert.equal(project.counts.texts, 1);
    assert.ok(project.counts.shapes >= 3);
    assert.equal(project.counts.images, 2);
    assert.equal((await fs.readdir(path.join(project.directory, 'Assets'))).length, 2);
    const report = JSON.parse(await fs.readFile(path.join(project.directory, 'report.json'), 'utf8'));
    assert.equal(report.aeVersion, '25.0');
    assert.equal(report.duration, 15);
    assert.equal(report.frameRate, 24);
    const original = await fs.readFile(project.project);
    assert.equal(original.subarray(0, 4).toString(), 'RIFX');

    const next = {...args, duration: 5, frameRate: 60, preserveImageFilters: true};
    if (process.platform === 'win32') {
      assert.deepEqual(JSON.parse(result(await client.tool('export_aep', next))), {cancelled:true});
      assert.deepEqual(await fs.readFile(project.project), original);
      await fs.writeFile(entry + '.approve', '');
    } else {
      next.destination = path.join(output, '60fps.aep');
    }
    const second = JSON.parse(result(await client.tool('export_aep', next)));
    assert.equal(second.duration, 5);
    assert.equal(second.frameRate, 60);
    assert.notDeepEqual(await fs.readFile(second.project), original);
    if (process.platform === 'win32') {
      assert.equal(second.project, project.project);
      const prompts = (await fs.readFile(entry + '.prompts', 'utf8')).trim().split('\n');
      assert.deepEqual(prompts.map(line => JSON.parse(line).split('\n').pop()), [project.directory, project.directory]);
    }
    const reserved = JSON.parse(result(await client.tool('export_aep', {...args, destination: path.join(output, 'COM¹.aep')})));
    assert.equal(reserved.project, path.join(output, '_COM¹', '_COM¹.aep'));
    assert.equal(page.selection.length, 1);
    assert.equal(page.selection[0], fixture.scene);
    assert.equal(page.children.length, 1);
    assert.ok(receivedParts >= 2);
    console.log('PASS: Figma selection to editable AEP through MCP, including raster assets, version selection and overwrite handling');
  } finally {
    if (plugin) await plugin.close();
    await client.close();
    relay.server.closeAllConnections();
    await new Promise(resolve => relay.server.close(resolve));
    await fs.rm(temporary, {recursive:true, force:true});
  }
}

if (require.main === module) check().catch(error => {console.error(error); process.exitCode = 1;});
module.exports = {connectFixture};
