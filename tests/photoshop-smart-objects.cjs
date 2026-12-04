'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {writePsd} = require('../scripts/psd/ag-psd.cjs');
const {encodePngRgba} = require('../openpencil/png.cjs');
const {create} = require('../client/photoshopBridge.js');
const {readLayout, planLayout} = require('../client/photoshopLayout.js');
const {extract, linkedSources, stamp} = require('../client/photoshopSmartObjects.js');

const bitmap = 'e411c13a-6687-4f97-874b-17ede610d851';
const documentId = 'a41d914e-b44d-431a-aaf9-8341cde5554f';
const pixels = {width: 3, height: 2, data: new Uint8ClampedArray(24).fill(255)};
const rect = [10, 20, 13, 20, 13, 22, 10, 22];
function png(red) {
  const data = new Uint8Array(12 * 8 * 4).fill(255);
  for (let i = 0; i < data.length; i += 4) data[i] = red;
  return encodePngRgba(12, 8, data);
}
function placed(name, id, asset = bitmap, transform = rect) {
  return {name, id, left: 10, top: 20, imageData: pixels,
    placedLayer: {id: asset, type: 'raster', width: 12, height: 8, transform}};
}

function fixture(image, asset = bitmap) {
  const layer = placed('Repeat', 4, asset);
  layer.vectorMask = {paths: [{operation: 'combine', knots: [[10, 20], [13, 20], [13, 22], [10, 22]]
    .map(([x, y]) => ({points: [x, y, x, y, x, y]}))}]};
  const inner = Buffer.from(writePsd({width: 12, height: 8, children: [
    {name: 'Paint', imageData: pixels}, placed('Nested', 7, asset),
  ], linkedFiles: [{id: asset, name: 'Nested.png', data: image}]}, {psb: true}));
  const masked = placed('Masked', 13, asset);
  masked.mask = {left: 10, top: 20, imageData: pixels};
  const clipped = placed('Clip', 10, asset);
  clipped.clipping = true;
  const mirrored = [14, 12, 14, 15, 16, 15, 16, 12];
  const files = [{id: asset, name: 'Native.png', data: image}, {id: documentId, name: 'Layers.psb', data: inner}];
  const doc = Buffer.from(writePsd({width: 40, height: 40, linkedFiles: files, children: [
    {name: 'Other', id: 24, imageData: pixels},
    {name: 'Selected', id: 22, children: [layer, placed('Repeat', 6, asset, mirrored),
      placed('Document', 8, documentId), masked, placed('Skew', 12, asset, [10, 20, 13, 20, 14, 22, 11, 22])]},
    {name: 'Base', imageData: pixels}, clipped,
  ]}));
  return {doc, inner};
}

async function run(root) {
  const original = path.join(root, 'Source %20.psd'), before = png(30), after = png(150);
  const source = fixture(before);
  await fs.writeFile(original, source.doc);
  const layout = await readLayout(original);
  const selection = [{name: 'Base', clipping: [{name: 'Clip'}, {name: 'Base'}]},
    {name: 'Selected', group: true, selected: true}, {name: 'Other'}];
  const all = planLayout(layout, null, true);
  assert.deepEqual(all.smartObjects[0].path, [[1, 'Base'], [1, 'Clip']]);
  const selected = planLayout(layout, selection, true).smartObjects;
  assert.equal(selected.length, 5);
  const transfer = {files: []};
  const {job, bindings} = await extract(original, selected, () => root, transfer);
  assert.equal(job.skipped, 2, 'keep pixel masks and skew in the native PSD layer');
  assert.equal(job.instances.length, 3);
  assert.equal(job.resources.length, 3, 'two outer placements share their source');
  const [doc, flip, masked] = job.instances;
  assert.equal(flip.resource, masked.resource);
  assert.deepEqual(flip.path, [[2, 'Selected'], [4, 'Repeat']]);
  assert.deepEqual(masked.path, [[2, 'Selected'], [5, 'Repeat']]);
  assert.deepEqual(flip.scale, [25, -25]);
  assert.equal(flip.rotation, 90);
  assert.deepEqual(masked.position, [11.5, 21]);
  assert.deepEqual(masked.scale, [25, 25]);
  for (const [i, point] of masked.mask.vertices.entries()) {
    const expected = [[0, 0], [12, 0], [12, 8], [0, 8]][i];
    assert.ok(point.every((p, j) => Math.abs(p - expected[j]) < 0.001));
  }
  assert.deepEqual(await fs.readFile(job.resources[flip.resource].file), before);
  const layered = job.resources[doc.resource];
  assert.ok(layered.layered);
  assert.deepEqual(await fs.readFile(layered.file), source.inner);
  const child = layered.children.instances[0];
  assert.deepEqual(child.path, [[1, 'Nested']]);
  const nested = job.resources[child.resource].file;
  assert.deepEqual(await fs.readFile(nested), before);

  // Reopen the receiver, refresh two levels, and relink by Photoshop layer ID
  // when Replace Contents assigns a new embedded UUID.
  await linkedSources().register(transfer.directory, {source: original, assets: bindings,
    stamp: stamp(await fs.stat(original)), dependencies: {}});
  const updated = fixture(after, '68695c4e-943d-469a-a8fd-a4a216c54eef');
  await fs.writeFile(original, updated.doc);
  await fs.utimes(original, new Date(), new Date(Date.now() + 2000));
  const links = linkedSources(), reloaded = [];
  const refresh = () => links.refresh('current', () => [transfer.directory], files => reloaded.push(...files));
  await refresh();
  assert.deepEqual(reloaded.sort(), transfer.files.slice().sort());
  assert.deepEqual(await fs.readFile(nested), after);
  assert.deepEqual(await fs.readFile(layered.file), updated.inner);
  await refresh();
  assert.equal(reloaded.length, 3, 'unchanged content is not reloaded');

  const server = http.createServer(create({extension: path.join(__dirname, '..'), imageFolder: () => root,
    literal: JSON.stringify, evaluate(script, done) {
      if (script.endsWith('F2APhotoshop.target()')) return done('target\t17\tMain\t');
      assert.ok(script.includes('host/photoshop/smartObjects.jsx'));
      done('error\t' + encodeURIComponent('Test rejection'));
    }}));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/photoshop', headers = {'X-F2A-Photoshop': '1'};
    const target = await (await fetch(url + '/target', {headers})).json();
    const response = await fetch(url + '/import-source?expandSmartObjects=1&target=' + target.token,
      {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify({file: original, selection})});
    assert.equal((await response.json()).error, 'Test rejection');
    assert.deepEqual(await fs.readdir(path.join(root, 'Photoshop')), [], 'failed imports clean only their own resources');
    assert.deepEqual(await fs.readFile(nested), after);
  } finally { server.close(); }
}

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-smart-objects-'));
  try { await run(root); } finally { await fs.rm(root, {recursive: true, force: true}); }
  console.log('PASS: original pixels, placement, nested PSB, linked refresh and failed transfer cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
