'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {createRequire} = require('node:module');
const {pathToFileURL} = require('node:url');
const {mcpClient, result} = require('./mcp.cjs');
const {start} = require('../mcp/relay.cjs');
const catalog = require('../mcp/vendor/surehand/catalog.json');
const mcpDirectory = path.resolve(__dirname, '../mcp');
const mcpRequire = createRequire(path.join(mcpDirectory, 'package.json'));
const {Client} = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');

// A stand-in for Surehand in the render tests. Record the calls across the actual
// stdio boundary and write the output only when the background render is sent.
async function mockRenderTools() {
  const {McpServer} = mcpRequire('@modelcontextprotocol/sdk/server/mcp.js');
  const {StdioServerTransport} = mcpRequire('@modelcontextprotocol/sdk/server/stdio.js');
  const {z} = mcpRequire('zod');
  const server = new McpServer({name:'test-renderer', version:'1'});
  const log = path.join(path.dirname(process.argv[1]), 'calls');
  const settingsFile = path.join(path.dirname(log), 'queue.json');
  async function renderQueueItem(args) {
    assert.equal(args.rqIndex, 7);
    assert.equal(args.save, true);
    await fs.appendFile(log, 'render item 7\n');
    return {content:[{type:'text', text:'Started queue item 7'}]};
  }
  server.tool('ae_call', {tool:z.string(), args:z.record(z.string(), z.unknown())}, async ({tool, args}) => {
    if (tool === 'ae_render_background') return renderQueueItem(args);
    assert.equal(tool, 'ae_get_render_settings');
    assert.deepEqual(args, {index:7});
    await fs.appendFile(log, 'read item 7\n');
    return {content:[{type:'text', text:await fs.readFile(settingsFile, 'utf8')}]};
  });
  server.tool('ae_run_script', {code:z.string(), args:z.object({comp_id:z.literal(1)}),
    undoGroup:z.literal('Queue F2A MP4')}, async ({code}) => {
    assert.match(code, /queue\.items\.add\(comp\)/);
    await fs.appendFile(log, 'queue\n');
    return {content:[{type:'text', text:JSON.stringify({index:3, template:'H.264'})}]};
  });
  server.tool('ae_render_background', {rqIndex:z.number(), output:z.string().optional(),
    startFrame:z.number().int().optional(), endFrame:z.number().int().optional(),
    outputModuleTemplate:z.literal('H.264').optional(), save:z.literal(true)}, async args => {
    if (args.rqIndex === 7) return renderQueueItem(args);
    assert.equal(args.rqIndex, 3);
    assert.equal(args.outputModuleTemplate, 'H.264');
    await fs.appendFile(log, 'render\n');
    await fs.writeFile(args.output, 'rendered MP4');
    return {content:[{type:'text', text:'Started test render'}]};
  });
  await server.connect(new StdioServerTransport());
}

async function checkQueueOutputs(client, entry, vendor) {
  const root = path.dirname(entry);
  const movie = path.join(root, 'new.mp4');
  const sequence = path.join(root, 'frames', '渲染.[###].png');
  const frame = sequence.replace('[###]', '009');
  await fs.mkdir(path.dirname(frame));
  const setOutputs = paths => fs.writeFile(path.join(vendor, 'queue.json'), JSON.stringify({
    index:7, outputModules:paths.map(file => ({file})),
  }));
  await setOutputs([movie, sequence]);
  const args = {rqIndex:7, save:true};
  for (const [tool, parameters] of [['ae_render_background', args], ['ae_call', {tool:'ae_render_background', args}]]) {
    const render = () => client.tool(tool, parameters);
    const log = path.join(vendor, 'calls');
    await fs.writeFile(log, '');
    await fs.rm(entry + '.approve', {force:true});
    await fs.rm(entry + '.prompts', {force:true});
    assert.match(result(await render()), /Started queue item 7/, 'all outputs are new');
    await fs.writeFile(frame, 'existing frame');
    const cancelled = await render(); // Only the second module collides.
    assert.equal(cancelled.isError, true);
    assert.match(cancelled.content[0].text, /已取消|新的输出路径/);
    assert.equal(await fs.readFile(frame, 'utf8'), 'existing frame');
    await assert.rejects(fs.access(movie), {code:'ENOENT'});
    assert.equal(await fs.readFile(log, 'utf8'), 'read item 7\nrender item 7\nread item 7\n');
    if (process.platform === 'win32') {
      await fs.writeFile(movie, 'existing movie');
      await fs.writeFile(entry + '.approve', '');
      assert.match(result(await render()), /Started queue item 7/);
      const prompts = (await fs.readFile(entry + '.prompts', 'utf8')).trim().split('\n')
        .map(line => JSON.parse(line).split('\n').slice(1));
      assert.deepEqual(prompts, [[movie, sequence], [movie, sequence]], 'one dialog per collision, listing both modules');
      assert.equal(await fs.readFile(log, 'utf8'), 'read item 7\nrender item 7\nread item 7\nread item 7\nrender item 7\n');
      await fs.unlink(movie);
    }
    await fs.unlink(frame);
  }

  await fs.rm(entry + '.approve', {force:true});
  const implicit = path.join(path.dirname(frame), '镜头.png');
  for (const number of [9, 20]) {
    await fs.writeFile(sequence.replace('[###]', String(number).padStart(3, '0')), 'existing frame');
    await fs.writeFile(implicit + String(number).padStart(5, '0'), 'existing frame');
  }
  // A literal template/base name is not one of the numbered frames.
  await fs.writeFile(sequence, 'literal template');
  await fs.writeFile(implicit, 'literal base');
  for (const render of [
    range => client.tool('ae_render_background', {...args, output:implicit, ...range}),
    range => client.tool('ae_call', {tool:'ae_render_background', args:{...args, ...range}}),
  ]) {
    for (const range of [{startFrame:10, endFrame:19}, {endFrame:0}, {startFrame:21}]) {
      assert.match(result(await render(range)), /Started queue item 7/, JSON.stringify(range));
    }
    for (const range of [{startFrame:9, endFrame:12}, {startFrame:15, endFrame:20}, {endFrame:9}, {startFrame:20}]) {
      const collision = await render(range);
      assert.equal(collision.isError, true, JSON.stringify(range));
      assert.match(collision.content[0].text, /已取消|新的输出路径/);
    }
  }
  await fs.writeFile(movie, 'existing movie');
  const movieCollision = await client.tool('ae_render_background', {...args, startFrame:10, endFrame:19});
  assert.equal(movieCollision.isError, true, 'a movie is a single file even for a partial render');
  assert.match(movieCollision.content[0].text, /已取消|新的输出路径/);

  await setOutputs([movie, null]);
  const log = path.join(vendor, 'calls');
  await fs.writeFile(log, '');
  const unknown = await client.tool('ae_render_background', args);
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /全部输出路径/);
  assert.equal(await fs.readFile(log, 'utf8'), 'read item 7\n');
}

async function checkRenderTools(directory, port) {
  const root = path.join(directory, 'MP4');
  const entry = path.join(root, 'server.cjs');
  const vendor = path.join(root, 'vendor', 'surehand');
  const log = path.join(vendor, 'calls');
  await fs.mkdir(vendor, {recursive:true});
  await fs.copyFile(path.join(mcpDirectory, 'server.cjs'), entry);
  await fs.writeFile(path.join(vendor, 'surehand-ae.mjs'),
    'import fixture from ' + JSON.stringify(pathToFileURL(__filename).href) + '; await fixture.mockRenderTools();');
  const client = mcpClient(entry, port, ['--require', require.resolve('./mcp-export-dialog.cjs')]);
  try {
    await client.init();
    const outputPath = path.join(root, '预览.mp4');
    const render = () => client.tool('ae_render_mp4', {comp_id:1, outputPath});
    await fs.writeFile(outputPath, 'original MP4');
    const declined = await render();
    assert.equal(declined.isError, true);
    assert.match(declined.content[0].text, /已取消|新的输出路径/);
    assert.equal(await fs.readFile(outputPath, 'utf8'), 'original MP4');
    await assert.rejects(fs.access(log), {code:'ENOENT'}, 'cancel before modifying the queue');
    if (process.platform === 'win32') await fs.writeFile(entry + '.approve', '');
    else await fs.unlink(outputPath); // Headless stdio cannot approve an overwrite.
    assert.match(result(await render()), /Started test render/);
    assert.equal(await fs.readFile(outputPath, 'utf8'), 'rendered MP4');
    assert.equal(await fs.readFile(log, 'utf8'), 'queue\nrender\n');
    if (process.platform === 'win32') {
      const prompts = (await fs.readFile(entry + '.prompts', 'utf8')).trim().split('\n');
      assert.deepEqual(prompts.map(line => JSON.parse(line).split('\n').pop()), [outputPath, outputPath]);
    }
    await checkQueueOutputs(client, entry, vendor);
  } finally { await client.close(); }
}

async function check() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'F2A Surehand 中文 '));
  assert.equal(path.dirname(directory), os.tmpdir());
  const relay = start({port: 0, idleTimeout: 60000});
  let jsx;
  let motion = {path: [['ADBE Transform Group', 1], ['ADBE Opacity', 1]], type: 'OneD', keys: [], value: 70};
  const bridge = http.createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/health') {
      response.end(JSON.stringify({name: 'aemcp-bridge', version: catalog.version, host: {appVersion: '26.0'}}));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    jsx = JSON.parse(Buffer.concat(chunks).toString('utf8')).script;
    if (jsx.includes('return captureMotion(args);')) {
      const target = JSON.parse(/"snapshotFile":("(?:[^"\\]|\\.)*")/.exec(jsx)[1]);
      const snapshot = {project: 'Reference.aep', revision: 5, comp: 4, name: 'Motion reference',
        layers: [{id: 72, name: '卡片', tracks: [motion], omitted: []}]};
      await fs.writeFile(target, JSON.stringify(snapshot));
    }
    let result = {};
    if (jsx.includes('outputModules: oms')) {
      result = {index:4, outputModules:[{file:path.join(directory,'new.mov')}, {file:path.join(directory,'existing.mp4')}]};
    }
    if (jsx.includes('C.stagger')) result = {steps: [{ok: true, result: {move: 'fade'}}], failed: -1};
    if (jsx.includes('return applyMotion(args);')) result = {steps: [{ok: true, result: {tracks: 1}}], failed: -1};
    response.end(JSON.stringify({ok: true, result: JSON.stringify({ok: true, result, logs: []})}));
  }).listen(0, '127.0.0.1');
  const client = new Client({name: 'F2A Surehand test', version: '1'});
  const call = (name, args = {}) => client.callTool({name, arguments: args});
  const firstText = result => result.content.find(value => value.type === 'text')?.text || '';

  try {
    await Promise.all([once(relay.server, 'listening'), once(bridge, 'listening')]);
    const config = path.join(directory, 'config.json');
    await fs.writeFile(config, JSON.stringify({bridgePort: bridge.address().port, token: 'test'}));
    const entry = path.join(directory, 'server.cjs');
    await fs.copyFile(path.join(mcpDirectory, 'server.cjs'), entry);
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['--require', require.resolve('./mcp-export-dialog.cjs'), entry],
      cwd: directory,
      env: {
        F2A_MCP_PORT: String(relay.server.address().port),
        SUREHAND_AE_CONFIG: config,
        SUREHAND_AE_NO_AUTOSETUP: '1',
        SUREHAND_AE_NO_ACTIVITY_LOG: '1',
        F2A_MOTION_LIBRARY: path.join(directory, 'Motion Library'),
        NODE_PATH: '',
      },
    }));
    const {tools} = await client.listTools();
    assert.deepEqual(tools.filter(tool => tool.name.startsWith('ae_')).map(tool => tool.name).sort(),
      [...catalog.tools.map(tool => tool.name), 'ae_animate', 'ae_stagger', 'ae_text_reveal', 'ae_transition', 'ae_render_mp4',
        'ae_motion_record', 'ae_motion_save', 'ae_motion_list', 'ae_motion_import', 'ae_motion_apply'].sort());
    assert.ok(tools.find(tool => tool.name === 'ae_set_keyframes')?.inputSchema.required.includes('keyframes'));
    assert.equal(!!(await call('get_f2a_status')).isError, false);
    const absent = await call('ae_status');
    assert.equal(absent.isError, true);
    assert.match(firstText(absent), /Surehand 组件缺失/);
    assert.deepEqual(JSON.parse(firstText(await call('ae_motion_list'))).clips, []);

    const vendor = path.join(directory, 'vendor', 'surehand');
    await fs.mkdir(vendor, {recursive: true});
    await fs.copyFile(path.join(mcpDirectory, 'vendor', 'surehand', 'surehand-ae.mjs'), path.join(vendor, 'surehand-ae.mjs'));
    await fs.writeFile(path.join(directory, '素材.png'), 'test file');
    const [catalogResult, filesResult] = await Promise.all([
      call('ae_tools', {describe: ['ae_find_files']}),
      call('ae_call', {tool: 'ae_find_files', args: {roots: [directory], pattern: '*.png'}}),
    ]);
    assert.equal(!!catalogResult.isError, false);
    assert.equal(JSON.parse(firstText(catalogResult))[0].callDirectly, false);
    assert.equal(!!filesResult.isError, false, firstText(filesResult));
    assert.match(firstText(filesResult), /素材\.png/);

    const rendered = await call('ae_add_to_render_queue', {comp: 1, outputModuleTemplate: '中文 😀'});
    assert.equal(!!rendered.isError, false, firstText(rendered));
    assert.ok(jsx.includes('"outputModuleTemplate":"\\u4e2d\\u6587 \\ud83d\\ude00"'));
    assert.ok(!jsx.includes('中文 😀'));
    const symbolicProject = path.join(directory, "工程 # 'A&B'.aep");
    for (const name of ['ae_open_project', 'ae_save_project']) {
      const handled = await call(name, {path: symbolicProject});
      assert.equal(!!handled.isError, false, firstText(handled));
      assert.ok(jsx.includes('File.encode(args.path)') && jsx.includes(" # 'A&B'.aep"));
      assert.ok(jsx.includes('f.fsName.indexOf("%")'));
    }

    const animated = await call('ae_animate', {layer_ids: [72], move: 'fade', duration: 0.4});
    assert.equal(!!animated.isError, false, firstText(animated));
    assert.match(firstText(animated), /one undo step/);
    assert.ok(jsx.includes('"command":"animate","options":{"layer_ids":[72],"move":"fade","duration":0.4}'));

    const existingMp4 = path.join(directory, 'existing.mp4');
    await checkRenderTools(directory, relay.server.address().port);

    for (const [output, existing] of [[existingMp4, existingMp4],
      [path.join(directory, 'shot.[###].png'), path.join(directory, 'shot.009.png')],
      [path.join(directory, 'shot.png'), path.join(directory, 'shot.png00009')]]) {
      await fs.writeFile(existing, 'existing render');
      for (const [name, args] of [['ae_render_background', {comp:1, output}],
        ['ae_call', {tool:'ae_render_background', args:{comp:1, output}}]]) {
        const before = jsx;
        const stopped = await call(name, args);
        assert.equal(stopped.isError, true);
        assert.match(firstText(stopped), /已取消|新的输出路径/);
        assert.equal(jsx, before, 'cancel before reaching AE');
        assert.equal(await fs.readFile(existing, 'utf8'), 'existing render');
      }
    }
    const queueRender = await call('ae_render_background', {rqIndex:4, save:true});
    assert.equal(queueRender.isError, true);
    assert.match(firstText(queueRender), /已取消|新的输出路径/);
    assert.match(jsx, /it\.numOutputModules/);
    assert.match(jsx, /om\.file\.fsName/);
    assert.match(jsx, /"index":4/);
    assert.match(jsx, /"undoGroup":false/);

    const mark = JSON.parse(firstText(await call('ae_motion_record', {comp_id: 4, layer_ids: [72]})));
    const noEdit = await call('ae_motion_save', {recording_id: mark.recording_id, name: 'No edits'});
    assert.equal(noEdit.isError, true);
    motion = {...motion, value: undefined, keys: [
      {time: 2.5, value: 40, inInterp: 'bezier', outInterp: 'bezier', inEase: [{speed: 8, influence: 61}], outEase: [{speed: 7, influence: 49}]},
      {time: 3, value: 100, inInterp: 'hold', outInterp: 'hold'},
    ]};
    const saved = JSON.parse(firstText(await call('ae_motion_save', {recording_id: mark.recording_id, name: '手调淡入', tags: ['UI']})));
    assert.equal(saved.duration, 0.5);
    const record = JSON.parse(await fs.readFile(saved.file, 'utf8'));
    assert.equal(record.clip.origin, 2.5);
    assert.deepEqual(record.clip.layers[0].tracks[0].keys.map(key => key.time), [0, 0.5]);
    assert.equal(JSON.parse(firstText(await call('ae_motion_list', {query: 'ui'}))).clips[0].id, saved.id);
    const imported = JSON.parse(firstText(await call('ae_motion_import', {file: saved.file, name: 'Imported fade'})));
    assert.equal(imported.contentHash, saved.contentHash);
    assert.notEqual(imported.id, saved.id);
    const applied = await call('ae_motion_apply', {clip_id: imported.id, comp_id: 5, layer_ids: [121]});
    assert.equal(!!applied.isError, false, firstText(applied));
    assert.match(firstText(applied), /one undo step/);
    assert.ok(jsx.includes('"layer_ids":[121]') && jsx.includes('"influence":61') && jsx.includes('"replaceTracks":false'));

    const corruptFile = path.join(directory, 'corrupt.json');
    record.clip.layers[0].tracks[0].keys[0].value = 0;
    await fs.writeFile(corruptFile, JSON.stringify(record));
    const corrupt = await call('ae_motion_import', {file: corruptFile});
    assert.equal(corrupt.isError, true);
    assert.match(firstText(corrupt), /content hash/);

    motion = {path: [['ADBE Transform Group', 1], ['ADBE Position', 1]], type: 'ThreeD_SPATIAL', keys: [], value: [56, 130, 0]};
    const staticRecording = JSON.parse(firstText(await call('ae_motion_record')));
    motion = {...motion, value: [72, 149, 0]};
    const moved = JSON.parse(firstText(await call('ae_motion_save', {recording_id: staticRecording.recording_id, name: 'Static move'})));
    const movedRecord = JSON.parse(await fs.readFile(moved.file, 'utf8'));
    assert.deepEqual(movedRecord.clip.layers[0].tracks[0].positionReference, [56, 130, 0]);

    const unavailable = await call('ae_call', {tool: 'ae_not_a_tool'});
    assert.equal(unavailable.isError, true);
    assert.match(firstText(unavailable), /Unknown tool/);
    assert.equal(!!(await call('get_f2a_status')).isError, false);
    console.log('PASS: relocated F2A, Surehand discovery, Unicode JSX, motion recording, portable library and Figma availability');
  } finally {
    await client.close();
    relay.server.closeAllConnections();
    bridge.closeAllConnections();
    await Promise.all([new Promise(resolve => relay.server.close(resolve)), new Promise(resolve => bridge.close(resolve))]);
    await fs.rm(directory, {recursive: true, force: true});
  }
}

if (require.main === module) check().catch(error => {console.error(error); process.exitCode = 1;});
module.exports = {mockRenderTools};
