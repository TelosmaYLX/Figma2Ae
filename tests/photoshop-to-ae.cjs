'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {create} = require('../client/photoshopBridge.js');
const {start} = require('../client/mkBridgeServer.js');
const {selectionTree, pruneCopy} = require('../photoshop/uxp/selection.js');
const {files} = require('../scripts/package-dist.cjs');

async function checkSelection() {
  const layer = (id, extra = {}) => ({id, name: String(id), kind: 'pixel', visible: true, ...extra});
  const group = layer(10, {kind: 'group', layers: [layer(11), layer(12)]});
  const clipping = layer(21, {isClippingMask: true});
  const document = {layers: [group, clipping, layer(22), layer(30)]};
  const partial = selectionTree(document, [11, 21]);
  assert.deepEqual(partial.map(node => node.keep), [true, true, true, false]);
  assert.deepEqual(partial[0].children.map(node => node.keep), [true, false]);
  const wholeGroup = selectionTree(document, [10]);
  assert.deepEqual(wholeGroup.map(node => node.keep), [true, false, false, false]);
  assert.ok(wholeGroup[0].children.every(node => node.all));
  const adjustment = layer(99, {kind: 'curves'});
  const passThrough = layer(10, {kind: 'group', blendMode: 'passThrough', layers: [adjustment, layer(11)]});
  const stack = {layers: [layer(100), passThrough, clipping, layer(101), layer(102, {visible: false})]};
  assert.deepEqual(selectionTree(stack, [10]).map(node => node.keep), [false, true, true, true, false]);
  assert.ok(selectionTree({layers: [adjustment, layer(101)]}, [99])[1].all);
  const isolated = {...passThrough, blendMode: 'normal'};
  const selectedAdjustment = selectionTree({layers: [isolated, layer(101)]}, [99]);
  assert.equal(selectedAdjustment[0].children[1].all, true);
  assert.equal(selectedAdjustment[1].keep, false);
  const deleted = [];
  function copies(items) {
    return items.map(item => ({allLocked: true, layers: copies(item.layers || []), delete() {
      assert.equal(this.allLocked, false);
      deleted.push(item.id);
    }}));
  }
  await pruneCopy(copies(document.layers), partial);
  assert.deepEqual(deleted, [30, 12]);
}

async function checkBridge() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-ps-bridge-test-'));
  const context = {projectFile: path.join(scratch, '项目.aep'), target: 23};
  const psd = Buffer.alloc(30);
  psd.write('8BPS');
  psd.writeUInt16BE(1, 4);
  psd.writeUInt32BE(80, 14);
  psd.writeUInt32BE(90, 18);
  let job, rejectImport = false;
  const server = start({port: 0, onPhotoshop: create({
    extension: path.resolve(__dirname, '..'), literal: JSON.stringify, imageFolder: () => '',
    evaluate(script, callback) {
      if (script.endsWith('.target()')) {
        callback(['target', context.target, encodeURIComponent('目标'), encodeURIComponent(context.projectFile)].join('\t'));
        return;
      }
      job = JSON.parse(script.slice(script.indexOf('F2APhotoshop.receive(') + 'F2APhotoshop.receive('.length, -1));
      fs.readFile(job.file).then(async bytes => {
        assert.deepEqual(bytes, psd);
        await fs.writeFile(path.join(job.scratch, 'frame-00001.png'), 'verification');
        await fs.writeFile(path.join(job.scratch, 'frame-00002.png'), 'verification');
        callback(rejectImport ? 'error\t导入失败' : ['ok', encodeURIComponent('目标'), 'layers', 2].join('\t'));
      }).catch(error => callback('error\t' + encodeURIComponent(error.message)));
    },
  })});
  try {
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/photoshop';
    const browser = await fetch(url + '/import', {method:'OPTIONS', headers:{'Access-Control-Request-Headers':'x-f2a-photoshop'}});
    assert.equal(browser.headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(url + '/target')).status, 403);
    const headers = {'X-F2A-Photoshop': '1'};
    const destination = await (await fetch(url + '/target', {headers})).json();
    assert.equal(destination.id, 23);
    assert.equal(destination.name, '目标');
    assert.match(destination.token, /^[0-9a-f]{64}$/);
    function submit(target) {
      return fetch(url + '/import?target=' + target + '&name=' + encodeURIComponent('组: 组合') + '&group=1', {
        method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: psd,
      });
    }
    context.target = 24;
    const wrong = await submit(destination.token);
    assert.equal(wrong.status, 400);
    assert.match((await wrong.json()).error, /目标已切换/);
    context.target = 23;
    const response = await submit(destination.token);
    assert.deepEqual(await response.json(), {ok: true, composition: '目标', mode: 'layers', layers: 2});
    assert.equal(job.targetId, 23);
    assert.equal(job.group, true);
    assert.equal(job.name, '组: 组合');
    const delivered = job.file;
    const folder = path.join(scratch, 'Assets', 'Photoshop');
    assert.equal(path.dirname(delivered), folder);
    assert.doesNotMatch(path.basename(delivered), /:/);
    await assert.rejects(fs.access(job.scratch), {code:'ENOENT'});
    rejectImport = true;
    assert.equal((await submit(destination.token)).status, 400);
    await assert.rejects(fs.access(job.file), {code:'ENOENT'});
    await assert.rejects(fs.access(job.scratch), {code:'ENOENT'});
    await fs.unlink(delivered);
    await fs.rmdir(folder);
    await fs.rmdir(path.dirname(folder));
  } finally {
    await new Promise(resolve => server.stop(resolve));
    await fs.rmdir(scratch);
  }
}

async function checkRestart() {
  const server = start({port: 0});
  await once(server, 'listening');
  const port = server.address().port;
  const upgrade = http.get('http://127.0.0.1:' + port, {headers: {
    Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13',
  }});
  const [, socket] = await once(upgrade, 'upgrade');
  const closed = once(socket, 'close');
  socket.resume();
  await new Promise((resolve, reject) => server.stop(error => error ? reject(error) : resolve()));
  await closed;
  const resumed = start({port});
  try {
    await once(resumed, 'listening');
    const response = await fetch('http://127.0.0.1:' + port + '/health');
    assert.equal(response.status, 200);
  } finally { await new Promise(resolve => resumed.stop(resolve)); }
}

(async () => {
  await checkSelection();
  await checkBridge();
  await checkRestart();
  for (const entry of ['photoshop/uxp/manifest.json', 'photoshop/uxp/transfer.js', 'host/photoshop/import.jsx']) {
    assert.ok(files.includes(entry), entry);
  }
  assert.ok(files.every(entry => !entry.startsWith('photoshop/sdk/')));
  console.log('PASS: Photoshop groups, adjustment and clipping dependencies, bridge restart, asset cleanup and packaging');
})().catch(error => { console.error(error); process.exitCode = 1; });
