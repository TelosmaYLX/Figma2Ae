'use strict';

const assert = require('node:assert/strict');
const {fork} = require('node:child_process');
const {once, EventEmitter} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {start} = require('../client/mkBridgeServer.js');
const {shipToAeBridge} = require('../scripts/openpencil-export.cjs');
const {harness} = require('./client-import-queue.cjs');

// Optionally replay two captured export packets instead of the tiny built-in fixtures.
function packet(file, name) {
  if (file) return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  return {name, svg:'<svg width="64" height="64"></svg>', nodes:[{id:name, fills:[], strokes:[]}],
    images:[0,1].map(i=>({name:name+i, data:Buffer.from(name+i).toString('base64')}))};
}

async function check() {
  const stuck = packet(process.argv[2], '中断');
  const next = packet(process.argv[3], '后续');
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f2a-bridge-idle-'));
  const queue = harness({outputDir});
  const events = new EventEmitter(), ids = [], aborted = [];
  const server = start({...queue.callbacks, port:0, httpBatchIdleMs:1500,
    onSvg(svg, meta) {
      ids.push(meta.batchId);
      return queue.callbacks.onSvg(svg, meta);
    },
    onAbort(message, id) {
      aborted.push(id);
      queue.callbacks.onAbort(message, id);
      events.emit('aborted', message);
    }
  });
  // Hold the first image ACK so the sender can be killed after exactly one
  // image is buffered and before it can send another image or export-abort.
  let requests = 0, sender;
  server.prependListener('request', (req, res) => {
    if (++requests === 2) res.end = body => events.emit('buffered', JSON.parse(body));
  });
  try {
    await once(server,'listening');
    const aePort = server.address().port;
    const signal = AbortSignal.timeout(10000);
    const buffered = once(events,'buffered',{signal});
    sender = fork(__filename, ['--sender'], {windowsHide:true});
    sender.send({stuck,aePort});
    assert.equal((await buffered)[0].buffered,1);
    const exited = once(sender,'exit',{signal});
    sender.kill('SIGKILL');
    await exited;

    const expired = once(events,'aborted',{signal});
    queue.setActiveComp(202);
    await shipToAeBridge(next,{aePort});
    assert.equal(queue.native.length,0, 'The queued batch waits for the first batch');
    assert.match((await expired)[0],/超时/);
    assert.deepEqual(aborted,[ids[0]]);
    assert.equal(queue.native.length,1);
    const {job} = queue.native[0];
    assert.equal(job.name,next.name);
    assert.equal(job.compId,202);
    const saved = JSON.parse(fs.readFileSync(job.imagesPath,'utf8'));
    assert.deepEqual(saved.map(i=>i.name),next.images.map(i=>i.name));
    for (const [i, image] of saved.entries()) {
      assert.deepEqual(fs.readFileSync(path.join(queue.assets,image.file)),Buffer.from(next.images[i].data,'base64'));
    }
    queue.finish();
    assert.equal(queue.native.length,1);
    console.log('PASS: killed HTTP sender after 1/' + stuck.images.length +
      ' images, recovered queue with all ' + next.images.length + ' images in order');
  } finally {
    if (sender && !sender.killed) sender.kill();
    await new Promise(resolve=>server.stop(resolve));
    fs.rmSync(outputDir,{recursive:true,force:true});
  }
}

if (process.argv[2] === '--sender') {
  process.once('message', ({stuck,aePort})=>shipToAeBridge(stuck,{aePort}));
} else {
  check().catch(error=>{console.error(error); process.exitCode=1;});
}
