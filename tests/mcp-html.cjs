'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {once} = require('node:events');
const path = require('node:path');
const {mcpClient, result} = require('./mcp.cjs');
const {connectFixture} = require('./mcp-aep.cjs');
const {node, mockFigma} = require('./export-options.cjs');
const {fixtureScene, mockFixturePng, png} = require('./direct-aep.cjs');
const {start} = require('../mcp/relay.cjs');

async function check(htmlParts) {
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'f2a-html-'));
  const directory = path.join(root, '动效 #1');
  const relay = start({port: 0});
  let chunks = 0;
  relay.sockets.on('connection', socket => {
    // An AEP-only relay advertises aepParts even though it cannot join HTML chunks.
    const send = socket.send.bind(socket);
    socket.send = data => {
      const msg = JSON.parse(data);
      if (!htmlParts && msg.type === 'ready') delete msg.htmlParts;
      send(JSON.stringify(msg));
    };
    socket.on('message', data => { if (JSON.parse(data).type === 'aep-part') chunks++; });
  });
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
    // Panel AE settings (PNG text + rasterize vector shapes) must not leak into HTML export.
    plugin.elements['text-mode'].value = 'png';
    plugin.elements['raster-vector-shapes'].checked = true;
    const web = JSON.parse(result(await client.tool('export_html', {directory})));
    assert.equal(chunks > 0, htmlParts, 'only chunk HTML when the relay advertises htmlParts');
    assert.equal(web.entry, path.join(directory, 'index.html'));
    assert.equal(web.counts.texts, 1, 'MCP HTML export must keep editable text even if panel text-mode is png');
    assert.ok(web.counts.shapes >= 3, 'MCP HTML export must keep vector shapes even if panel raster-vector-shapes is checked');
    const explicitPng = JSON.parse(result(await client.tool('export_html', {directory:path.join(root,'png-text'), textMode:'png'})));
    assert.equal(explicitPng.counts.texts, 0, 'explicit MCP textMode=png must still rasterize text');
    assert.ok(explicitPng.counts.shapes >= 3, 'explicit MCP textMode=png must still ignore panel raster-vector-shapes');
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
    assert.equal('changes' in web, false);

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
    const single = JSON.parse(result(await client.tool('export_html', {directory:path.join(root,'single'), batch:true, nodeIds:[second.id]})));
    assert.equal(single.pageCount, 1);
    assert.equal(single.pages[0].sourceId, second.id);
    assert.deepEqual(page.selection.map(n => n.id), [fixture.scene.id, second.id]);
    console.log('PASS: MCP HTML, overwrite protection, stable layers, batch selection, explicit board selection');
  } finally {
    if (plugin) await plugin.close();
    await client.close();
    relay.server.closeAllConnections();
    await new Promise(resolve => relay.server.close(resolve));
    await fs.rm(root, {recursive:true, force:true});
  }
}
async function checkBatchTimeoutAndCaching() {
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'f2a-html-cache-'));
  // Intentionally short commandTimeout: export commands must never trip the 60s/80ms relay timer.
  const relay = start({port: 0, commandTimeout: 80});
  await once(relay.server, 'listening');
  const port = relay.server.address().port;
  const client = mcpClient(path.resolve(__dirname, '../mcp/server.cjs'), port);
  let plugin;
  try {
    const sharedPng = png(48, 32);
    const sharedHash = 'shared-image-hash';
    let getBytesCalls = 0;
    let getSizeCalls = 0;
    const fontChecks = [];
    const makeBoard = (title, extraFont) => {
      const picA = node('RECTANGLE', 'Shared Photo A', {
        width: 48, height: 32,
        absoluteBoundingBox: {x: 40, y: 80, width: 48, height: 32},
        absoluteRenderBounds: {x: 40, y: 80, width: 48, height: 32},
        absoluteTransform: [[1, 0, 40], [0, 1, 80]],
        fills: [{type: 'IMAGE', imageHash: sharedHash, scaleMode: 'FILL'}],
      });
      const picB = node('RECTANGLE', 'Shared Photo B', {
        width: 48, height: 32,
        absoluteBoundingBox: {x: 100, y: 80, width: 48, height: 32},
        absoluteRenderBounds: {x: 100, y: 80, width: 48, height: 32},
        absoluteTransform: [[1, 0, 100], [0, 1, 80]],
        fills: [{type: 'IMAGE', imageHash: sharedHash, scaleMode: 'FILL'}],
      });
      const textNormal = node('TEXT', 'Normal Text', {
        characters: 'Hello', fontName: {family: 'Arial', style: 'Regular'}, fontSize: 16,
        fills: [{type: 'SOLID', color: {r: 0, g: 0, b: 0}}],
      });
      const textMissing = node('TEXT', 'Missing Text', {
        characters: 'Fancy', fontName: {family: 'Unavailable Font', style: 'Regular'}, fontSize: 18,
        fills: [{type: 'SOLID', color: {r: 1, g: 0, b: 0}}],
      });
      const children = [picA, picB, textNormal, textMissing];
      if (extraFont) {
        children.push(node('TEXT', 'Extra Text', {
          characters: 'Extra', fontName: {family: extraFont, style: 'Regular'}, fontSize: 16,
          fills: [{type: 'SOLID', color: {r: 0, g: 0, b: 1}}],
        }));
      }
      const frame = node('FRAME', title, {
        width: 320, height: 240,
        absoluteBoundingBox: {x: 20, y: 30, width: 320, height: 240},
        absoluteRenderBounds: {x: 20, y: 30, width: 320, height: 240},
        absoluteTransform: [[1, 0, 20], [0, 1, 30]],
        children,
      });
      mockFigma(frame);
      mockFixturePng(frame);
      const origExport = frame.exportAsync;
      frame.exportAsync = async opts => {
        await new Promise(resolve => setTimeout(resolve, 120));
        return origExport.call(frame, opts);
      };
      return frame;
    };

    const board1 = makeBoard('Board 1');
    const board2 = makeBoard('Board 2');
    const board3 = makeBoard('Board 3', 'Late Font');
    const fixture = await connectFixture(port);
    plugin = fixture.plugin;
    const {figma} = plugin;
    const page = figma.currentPage;
    figma.getImageByHash = hash => {
      assert.equal(hash, sharedHash);
      return {
        async getBytesAsync() { getBytesCalls++; return sharedPng; },
        async getSizeAsync() { getSizeCalls++; return {width: 48, height: 32}; },
      };
    };
    const {figma: flattenMock} = mockFigma(board1);
    figma.flatten = flattenMock.flatten;
    const origPost = figma.ui.postMessage;
    figma.ui.postMessage = msg => {
      if (msg && msg.type === 'check-web-fonts') {
        fontChecks.push(Array.from(msg.families));
        figma.ui.onmessage({
          type: 'web-fonts-checked',
          missing: msg.families.filter(f => f === 'Unavailable Font'),
        });
        return;
      }
      return origPost(msg);
    };
    for (const board of [board1, board2, board3]) {
      page.appendChild(board);
      plugin.nodes.set(board.id, board);
    }
    page.selection = [board1, board2, board3];
    await client.init();

    const outDir = path.join(root, 'batch-cached');
    const batchRes = JSON.parse(result(await client.tool('export_html', {
      directory: outDir, batch: true,
    }, {progressToken: 'html-batch-token'})));
    assert.equal(batchRes.pageCount, 3);
    assert.deepEqual(batchRes.pages.map(p => p.sourceId), [board1.id, board2.id, board3.id]);
    assert.equal(getBytesCalls, 1, 'shared image hash should only call getBytesAsync once across all 3 boards');
    assert.equal(getSizeCalls, 1, 'shared image hash should only call getSizeAsync once across all 3 boards');
    assert.deepEqual(fontChecks, [
      ['Arial', 'Unavailable Font'],
      ['Late Font'],
    ], 'font detection must be reused across boards and only check unseen families');
    const progressEvents = client.notifications.filter(n => n.method === 'notifications/progress' && n.params?.progressToken === 'html-batch-token');
    assert.ok(progressEvents.length >= 4, 'MCP progress notifications should be emitted for batch HTML export');
    for (const pageInfo of batchRes.pages) {
      const assetsDir = path.join(pageInfo.directory, 'assets');
      const assetFiles = (await fs.readdir(assetsDir)).filter(f => f !== 'reference.png');
      assert.equal(assetFiles.length, 2, 'each board should still write both shared image layers');
      for (const file of assetFiles) {
        const written = await fs.readFile(path.join(assetsDir, file));
        assert.deepEqual(written, sharedPng, 'cached image bytes written to disk must match original PNG');
      }
      const layers = JSON.parse(await fs.readFile(pageInfo.layers, 'utf8'));
      const flat = [];
      (function collect(list) { for (const item of list || []) { flat.push(item); collect(item.children); } })(layers.layers);
      assert.ok(flat.some(item => item.name === 'Missing Text' && item.kind === 'shape'), 'cached missing-font detection must outline missing text on every board');
      assert.ok(!flat.some(item => item.name === 'Missing Text' && item.kind === 'text'), 'cached missing-font detection must not keep missing text as live text');
    }
    // Verify socket disconnect during an active agent export clears busy state instead of deadlocking.
    const dropDir = path.join(root, 'after-drop');
    const origExportAsync = board1.exportAsync;
    let releaseSlow;
    board1.exportAsync = async opts => {
      await new Promise(resolve => { releaseSlow = resolve; });
      return origExportAsync.call(board1, opts);
    };
    const droppedCall = client.tool('export_html', {directory: path.join(root, 'dropped'), nodeIds: [board1.id]});
    for (let i = 0; i < 40 && !releaseSlow; i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(releaseSlow, 'export should be in flight before disconnecting');
    await plugin.close();
    const droppedReply = await droppedCall;
    assert.equal(droppedReply.isError, true);
    assert.match(droppedReply.content[0].text, /断开/);
    releaseSlow();
    board1.exportAsync = origExportAsync;
    await new Promise(r => setTimeout(r, 50));
    // Reconnect a fresh socket via the UI's own connectMcp or verify UI unlocked aepBusy/export-aep button.
    assert.equal(plugin.elements['export-aep'].disabled, false, 'UI must clear aepBusy after MCP socket disconnect');
    plugin = null;
    console.log('PASS: MCP HTML export unlimited timeout, progress notifications, reused font checks, cross-board image caching, and disconnect recovery');
  } finally {
    if (plugin) await plugin.close();
    await client.close();
    relay.server.closeAllConnections();
    await new Promise(resolve => relay.server.close(resolve));
    await fs.rm(root, {recursive: true, force: true});
  }
}

check(true)
  .then(() => check(false))
  .then(() => checkBatchTimeoutAndCaching())
  .catch(error => {console.error(error); process.exitCode = 1;});
