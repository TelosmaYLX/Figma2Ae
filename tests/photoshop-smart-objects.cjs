'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {once} = require('node:events');
const {readPsd, writePsd} = require('../scripts/psd/ag-psd.cjs');
const {decodePngRgba, encodePngRgba} = require('../openpencil/png.cjs');
const {create} = require('../client/photoshopBridge.js');
const {readLayout, planLayout} = require('../client/photoshopLayout.js');
const {extract, linkedSources, stamp} = require('../client/photoshopSmartObjects.js');
const {registrationPlan} = require('../client/photoshopRegistration.js');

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

async function checkLayerNames(root) {
  const group = path.join(root, '海报_智能对象组'), original = path.join(root, '海报.psd');
  const otherId = 'f95db90b-2a36-43d7-9dfe-e97e61b0245e';
  const common = png(60), other = png(180);
  function design(subtitleId) {
    return Buffer.from(writePsd({width: 40, height: 40, children: [
      placed('主标题', 1), placed('副标题', 2, subtitleId),
      placed('徽章', 3), placed('徽章', 4, otherId), placed('装饰/发光.v2.PNG', 5),
    ], linkedFiles: [{id: bitmap, name: 'stock.png', data: common}, {id: otherId, name: 'stock.png', data: other}]}));
  }
  await fs.mkdir(group);
  await fs.writeFile(original, design(bitmap));
  const plan = planLayout(await readLayout(original), null, true);
  const transfer = {files: []}, exported = await extract(original, plan.smartObjects, () => group, transfer);
  const resources = exported.job.resources;
  const filenames = resources.map(x => path.basename(x.file)).sort();
  assert.deepEqual(filenames, ['主标题.png', '副标题.png', '徽章 (2).png', '徽章.png', '装饰发光.v2.png'].sort());
  assert.deepEqual(resources.map(x => x.name).sort(), ['主标题', '副标题', '徽章', '徽章 (2)', '装饰/发光.v2.PNG'].sort());
  for (const r of resources) assert.equal(path.dirname(r.file), group);
  assert.deepEqual(await fs.readFile(path.join(group, '主标题.png')), common);
  assert.deepEqual(await fs.readFile(path.join(group, '副标题.png')), common);
  assert.notDeepEqual(await fs.readFile(path.join(group, '徽章.png')), await fs.readFile(path.join(group, '徽章 (2).png')));

  const support = path.join(group, '.f2a');
  await fs.mkdir(support);
  const data = {source: original, assets: exported.bindings, stamp: stamp(await fs.stat(original)), dependencies: {}};
  await linkedSources().register(support, data);
  const legacy = path.join(root, 'Smart Objects'), oldName = 'SO-1-stock.png';
  await fs.mkdir(legacy);
  await fs.writeFile(path.join(legacy, oldName), common);
  const subtitle = data.assets.find(a => a.name === '副标题.png');
  await fs.writeFile(path.join(legacy, 'f2a-smart-links.json'), JSON.stringify(
    {...data, assets: [{...subtitle, name: oldName}]}));
  // Change just one PS layer's contents while its old source is still used by the title.
  await fs.writeFile(original, design(otherId));
  await fs.utimes(original, new Date(), new Date(Date.now() + 3000));
  const reloaded = [];
  await linkedSources().refresh('reopen', () => [group, legacy], files => reloaded.push(...files));
  assert.deepEqual(reloaded.sort(), [path.join(group, '副标题.png'), path.join(legacy, oldName)].sort());
  assert.deepEqual(await fs.readFile(path.join(group, '主标题.png')), common);
  assert.deepEqual(await fs.readFile(path.join(group, '副标题.png')), other);
}

async function checkWindowsLayerFilenames(root) {
  const folder = path.join(root, '符号_智能对象组'), original = path.join(root, '符号.psd');
  const invalid = '<>:"/\\|?*';
  const cases = [
    ['装' + invalid + '饰', '装饰.png'],
    ['购/买', '购买.png'], ['购:买', '购买 (2).png', '购:买 (2)'],
    [invalid, '智能对象.png'], ['??', '智能对象 (2).png', '?? (2)'],
    ['C?ON.v2', '_CON.v2.png'], ['标\x01题\x1f.  ', '标题.png'],
    ['图.v2.P?NG*.', '图.v2.png'], ['100%_全角：？', '100%_全角：？.png'],
    ['字面%2F', '字面_2F.png'],
  ];
  const bytes = png(80);
  const children = cases.map(([title], i) => placed(title, i + 1)).reverse();
  await fs.mkdir(folder);
  await fs.writeFile(original, Buffer.from(writePsd({width: 40, height: 40, children,
    linkedFiles: [{id: bitmap, name: 'stock.png', data: bytes}]})));
  const plan = planLayout(await readLayout(original), null, true);
  const {job, bindings} = await extract(original, plan.smartObjects, () => folder, {files: []});
  assert.equal(job.resources.length, cases.length);
  for (const [i, [title, filename, display = title]] of cases.entries()) {
    const resource = job.resources[i];
    assert.equal(resource.name, display);
    assert.equal(resource.file, path.join(folder, filename));
    assert.equal(bindings[i].name, filename);
    assert.deepEqual(await fs.readFile(resource.file), bytes);
  }
}

function checkSourcePixels() {
  // Raw RGB composites, with the same two samples in all three big-endian channels.
  for (const depth of [16, 32]) {
    const samples = depth === 16 ? [0x1234, 0x9abc] : [0.125, 0.75];
    const bytes = Buffer.alloc(40 + 6 * depth / 8);
    bytes.write('8BPS'); bytes.writeUInt16BE(1, 4); bytes.writeUInt16BE(3, 12);
    bytes.writeUInt32BE(1, 14); bytes.writeUInt32BE(2, 18);
    bytes.writeUInt16BE(depth, 22); bytes.writeUInt16BE(3, 24);
    for (let i = 0; i < 6; i++) {
      if (depth === 16) bytes.writeUInt16BE(samples[i % 2], 40 + i * 2);
      else bytes.writeFloatBE(samples[i % 2], 40 + i * 4);
    }
    const original = Buffer.from(bytes);
    const doc = readPsd(bytes, {skipLayerImageData: true, skipCompositeImageData: true, deferSmartObjectPixels: true});
    const a = doc.readPixels().data, b = doc.readPixels().data;
    assert.deepEqual([a[0], a[4]], samples);
    assert.deepEqual(a, b);
    assert.deepEqual(bytes, original);
  }
  // RGB and grayscale PNGs can store their transparent color in a tRNS chunk.
  const keyed = [
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAABnRSTlMAHgAoADJP/2iqAAAAD0lEQVR4nGOU0zBiYGAEAAJTAHur3JXtAAAAAElFTkSuQmCC',
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAAnRSTlMAHoyc8FsAAAALSURBVHicY5RjBAAAQwAhIgHVUAAAAABJRU5ErkJggg==',
  ];
  for (const png of keyed) {
    const rgba = decodePngRgba(Buffer.from(png, 'base64')).data;
    assert.deepEqual([rgba[3], rgba[7]], [0, 255]);
  }
}

function raster(w, h, sample, alphaOnly = false) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, value = sample(x + 0.5, y + 0.5);
      if (alphaOnly) data[i + 3] = value;
      else {
        data[i] = data[i + 1] = data[i + 2] = value;
        data[i + 3] = 255;
      }
    }
  }
  return {width: w, height: h, data};
}

async function checkRegistration(root) {
  const width = 144, height = 112, scale = 0.75;
  function texture(x, y) {
    return 128 + 35 * Math.sin(x * 0.27 + y * 0.13) + 29 * Math.cos(y * 0.31 - x * 0.08) +
      23 * Math.sin(y * 0.19 + x * 0.36);
  }

  const art = raster(width, height, texture);
  const file = {id: bitmap, name: 'texture.png', data: encodePngRgba(width, height, art.data)};
  // Only the stored render contains the displacements. Two instances share an AE source.
  function instance(name, id, left, top, shift, flipped = false) {
    const w = (flipped ? height : width) * scale, h = (flipped ? width : height) * scale;
    const transform = flipped
      ? [left, top, left, top + h, left + w, top + h, left + w, top]
      : [left, top, left + w, top, left + w, top + h, left, top + h];
    const imageData = raster(w, h, (x, y) => {
      const u = (flipped ? y - shift[1] : x - shift[0]) / scale;
      const v = (flipped ? x - shift[0] : y - shift[1]) / scale;
      return texture(u, v);
    });
    return {name, id, left, top, imageData, placedLayer: {id: bitmap, type: 'raster', width, height, transform}};
  }
  const first = instance('Repeat', 1, 8, 12, [0.47, -0.28]);
  const second = instance('Repeat', 2, 132, 19, [-0.39, 0.51], true);
  const aligned = instance('Aligned', 3, 16, 129, [0, 0]);
  const flat = instance('Blank', 4, 150, 140, [0, 0]);
  flat.imageData = raster(108, 84, () => 120);
  const unrelated = instance('Stale source', 5, 16, 230, [0, 0]);
  unrelated.imageData = raster(108, 84, (x, y) => 128 + 60 * Math.sin(x * 0.8 - y * 0.7));
  const corners = [[146, 46], [194, 46], [194, 96], [146, 96]];
  second.vectorMask = {paths: [{operation: 'combine', knots: corners.map(([x, y]) => ({points: [x, y, x, y, x, y]}))}]};
  const inside = instance('Inside', 20, 8, 12, [-0.27, 0.36]);
  const innerBytes = Buffer.from(writePsd({width, height, imageData: art, children: [inside], linkedFiles: [file]}, {psb: true}));
  const outer = instance('Layered', 6, 130, 230, [0.35, 0.23]);
  outer.placedLayer.id = documentId;
  const split = instance('Conflicting patches', 7, 8, 330, [0, 0]);
  split.imageData = raster(108, 84, (x, y) => texture((x + (x < 54 ? 0.43 : -0.43)) / scale, y / scale));
  const alpha = instance('Alpha only', 8, -18, 430, [0, 0]);
  alpha.placedLayer.id = '3ce50f42-f35c-4327-889b-7722c0fd840d';
  alpha.imageData = raster(108, 84, (x, y) => texture((x + 0.34) / scale, (y - 0.29) / scale), true);
  const alphaArt = raster(width, height, texture, true);
  const original = path.join(root, 'registration.psd'), out = path.join(root, 'registered');
  await fs.mkdir(out);
  await fs.writeFile(original, Buffer.from(writePsd({width: 300, height: 530,
    children: [first, second, aligned, flat, unrelated, outer, split, alpha], linkedFiles: [
      file, {id: documentId, name: 'layered.psb', data: innerBytes},
      {id: alpha.placedLayer.id, name: 'transparent.png', data: encodePngRgba(width, height, alphaArt.data)},
    ]})));

  const plan = planLayout(await readLayout(original), null, true);
  const {job} = await extract(original, plan.smartObjects, () => out, {files: []});
  const [transparent, conflicting, layered, stale, blank, correct, mirrored, repeated] = job.instances;
  assert.equal(job.skipped, 0);
  assert.equal(repeated.resource, mirrored.resource);
  function checkPosition(spec, expected) {
    expected.forEach((value, i) => assert.ok(Math.abs(spec.position[i] - value) < 0.04,
      spec.position + ' vs ' + expected));
  }
  checkPosition(repeated, [62.47, 53.72]);
  checkPosition(mirrored, [173.61, 73.51]);
  assert.deepEqual(correct.position, [70, 171]);
  assert.deepEqual(blank.position, [204, 182]);
  assert.deepEqual(stale.position, [70, 272]);
  assert.deepEqual(conflicting.position, [62, 372]);
  checkPosition(transparent, [35.66, 472.29]);
  checkPosition(layered, [184.35, 272.23]);
  checkPosition(job.resources[layered.resource].children.instances[0], [61.73, 54.36]);
  mirrored.mask.vertices.forEach(([u, v], i) => {
    const x = mirrored.position[0] + (v - height / 2) * scale;
    const y = mirrored.position[1] + (u - width / 2) * scale;
    assert.ok(Math.abs(x - corners[i][0]) < 0.001 && Math.abs(y - corners[i][1]) < 0.001);
  });
}

async function checkPhotoshopSampling(root) {
  const width = 144, height = 112, left = 32, top = 16;
  const stripes = x => 128 + 43 * Math.sin(x * 0.26) + 29 * Math.cos(x * 0.39);
  const source = raster(width, height, stripes);
  // Model the opposite shifts seen with bicubic and nearest in native PS at the same zoom.
  const cases = [['Clean', 91, 0], ['Corner tail', 91, 0.47], ['Bicubic', 245, -0.35],
    ['Nearest', 245, 0.55], ['Four times', 576, -1.5]];
  const children = cases.map(([name, w, dx], i) => {
    const right = left + w, bottom = top + height;
    const transform = [left, top, right, top, right, bottom, left, bottom];
    const nonAffineTransform = transform.slice();
    if (i) nonAffineTransform[6] += Number.EPSILON * left;
    return {name, id: i + 1, left, top, imageData: raster(w, height, x => stripes((x - dx) * width / w)),
      placedLayer: {id: bitmap, type: 'raster', width, height, transform, nonAffineTransform}};
  });
  const bytes = Buffer.from(writePsd({width: 640, height: 160, children,
    imageResources: {versionInfo: {writerName: 'Adobe Photoshop', readerName: 'Adobe Photoshop', hasRealMergedData: true, fileVersion: 1}},
    linkedFiles: [{id: bitmap, name: 'Stripes.png', data: encodePngRgba(width, height, source.data)}]}));
  const doc = readPsd(bytes, {skipLayerImageData: true, skipCompositeImageData: true});
  const clean = doc.children[0], tail = doc.children[1];
  assert.equal(registrationPlan(clean, doc), null);
  assert.deepEqual(registrationPlan(tail, doc).limits, [1, 0]);
  function planFor(corners) {
    return registrationPlan({...clean, placedLayer: {...clean.placedLayer, nonAffineTransform: corners}}, doc);
  }
  const translated = tail.placedLayer.nonAffineTransform.slice();
  translated[0] = translated[6];
  assert.equal(planFor(translated), null, 'both left corners moving together preserves an upright edge');
  const yTail = clean.placedLayer.transform.slice();
  yTail[3] += Number.EPSILON * top;
  assert.deepEqual(planFor(yTail).limits, [1, 0], 'a Y-coordinate tail can also switch horizontal sampling');
  assert.deepEqual(planFor([32, 16, 176, 16, 176, 72, 32, 72]).limits, [0, 1], '50% can land on nearest-neighbor ties');
  assert.deepEqual(planFor([176, 16, 32, 16, 32, 128, 176, 128]).limits, [1, 1], 'preserve mirrored placement matching');

  const original = path.join(root, 'Photoshop sampling.psd'), out = path.join(root, 'stripes');
  await fs.mkdir(out);
  await fs.writeFile(original, bytes);
  const plan = planLayout(await readLayout(original), null, true);
  const {job} = await extract(original, plan.smartObjects, () => out, {files: []});
  assert.equal(job.instances.length, cases.length);
  for (const [name, w, dx] of cases) {
    const spec = job.instances.find(i => job.resources[i.resource].name === name);
    assert.ok(Math.abs(spec.position[0] - (left + w / 2 + dx)) < 0.04, name + ' X = ' + spec.position[0]);
    assert.equal(spec.position[1], top + height / 2);
  }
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
  assert.equal(job.resources[flip.resource].name, 'Repeat');
  assert.equal(path.basename(job.resources[flip.resource].file), 'Repeat.png');
  const layered = job.resources[doc.resource];
  assert.ok(layered.layered);
  assert.equal(layered.name, 'Document');
  assert.equal(path.basename(layered.file), 'Document.psb');
  assert.deepEqual(await fs.readFile(layered.file), source.inner);
  const child = layered.children.instances[0];
  assert.deepEqual(child.path, [[1, 'Nested']]);
  const nested = job.resources[child.resource].file;
  assert.equal(path.basename(nested), 'Nested.png');
  assert.deepEqual(await fs.readFile(nested), before);

  // Reopen the receiver, refresh two levels, and relink by Photoshop layer ID
  // when Replace Contents assigns a new embedded UUID.
  const support = path.join(transfer.directory, '.f2a');
  await fs.mkdir(support);
  await linkedSources().register(support, {source: original, assets: bindings,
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

  const sidecar = path.join(root, 'Source _20_智能对象组'), configured = path.join(root, 'Configured');
  let projectFile = '', rejectImport = true, keepOnlyFirst = false, jobSent;
  const server = http.createServer(create({extension: path.join(__dirname, '..'), imageFolder: () => configured,
    literal: JSON.stringify, evaluate(script, done) {
      if (script.endsWith('F2APhotoshop.target()')) return done('target\t17\tMain\t' + encodeURIComponent(projectFile));
      assert.ok(script.includes('host/photoshop/smartObjects.jsx'));
      jobSent = JSON.parse(script.split('F2APhotoshop.receive(').pop().slice(0, -1));
      const ids = keepOnlyFirst ? [0] : jobSent.smartObjects.resources.map((_, i) => i);
      done(rejectImport ? 'error\tTest%20rejection' : ['ok', 'Art', 'layers', 1, 0, 0, ids.length, 0, ids.join(',')].join('\t'));
    }}));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/photoshop', headers = {'X-F2A-Photoshop': '1'};
    async function send(endpoint, body, documentPath) {
      const target = await (await fetch(url + '/target', {headers})).json();
      const query = new URLSearchParams({target: target.token, expandSmartObjects: '1'});
      if (documentPath) query.set('sourceDocument', documentPath);
      const raw = Buffer.isBuffer(body);
      const response = await fetch(url + endpoint + '?' + query, {method: 'POST',
        headers: {...headers, 'Content-Type': raw ? 'application/octet-stream' : 'application/json'},
        body: raw ? body : JSON.stringify(body)});
      return response.json();
    }
    function checkFolder(expected, fallback = false) {
      assert.ok(jobSent.smartObjects.resources.length, 'the receiver extracted smart object files');
      for (const item of jobSent.smartObjects.resources) {
        if (fallback) {
          assert.deepEqual(path.relative(expected, path.dirname(item.file)).split(path.sep),
            [path.basename(path.dirname(jobSent.file)), 'Smart Objects']);
        } else assert.equal(path.dirname(item.file), expected);
      }
    }
    const linked = {file: original, selection};
    assert.equal((await send('/import-source', linked)).error, 'Test rejection');
    await assert.rejects(fs.stat(sidecar), {code: 'ENOENT'});

    rejectImport = false;
    assert.ok((await send('/import-source', linked)).ok);
    checkFolder(sidecar); // New AE project, no AEP on disk.
    assert.deepEqual((await fs.readdir(sidecar)).sort(), ['.f2a', 'Document.psb', 'Nested.png', 'Repeat.png']);
    const firstFile = jobSent.smartObjects.resources[0].file;
    const savedProjectDir = path.join(root, 'AE');
    await fs.mkdir(savedProjectDir);
    projectFile = path.join(savedProjectDir, 'Scene.aep');
    assert.ok((await send('/import-source', linked)).ok);
    checkFolder(sidecar);
    assert.equal(path.basename(jobSent.smartObjects.resources[0].file), 'Document (2).psb');
    assert.equal(jobSent.smartObjects.resources[0].name, 'Document (2)');
    assert.equal((await fs.readdir(path.join(sidecar, '.f2a'))).length, 2);
    assert.deepEqual(await fs.readFile(firstFile), updated.inner);

    const staged = path.join(root, 'spool', 'selection.psd');
    await fs.mkdir(path.dirname(staged));
    await fs.writeFile(staged, source.doc); // Unsaved edits differ from the saved document.
    assert.ok((await send('/import-staged', {file: staged}, original)).ok);
    checkFolder(sidecar);
    assert.deepEqual(await fs.readFile(jobSent.file), source.doc);
    assert.equal(path.dirname(path.dirname(jobSent.file)), path.join(sidecar, '.f2a'));
    await assert.rejects(fs.stat(path.join(savedProjectDir, 'Assets')), {code: 'ENOENT'});
    await assert.rejects(fs.stat(configured), {code: 'ENOENT'});

    // A snapshot's relative image link still starts at the design file's directory.
    const relative = 'Relative.png';
    await fs.writeFile(path.join(root, relative), before);
    const external = Buffer.from(writePsd({width: 40, height: 40, children: [placed('Linked', 5)], linkedFiles: [
      {id: bitmap, name: relative, childDocumentID: documentId,
        linkedFile: {name: relative, relativePath: relative, fileSize: before.length}},
    ]}));
    assert.ok((await send('/import', external, original)).ok);
    checkFolder(sidecar);
    assert.deepEqual(await fs.readFile(jobSent.smartObjects.resources[0].file), before);
    const largeDoc = path.join(root, 'Large 100%.psb');
    await fs.writeFile(largeDoc, source.inner);
    assert.ok((await send('/import-staged', {file: staged}, largeDoc)).ok);
    checkFolder(path.join(root, 'Large 100%_智能对象组'));
    assert.ok((await send('/import-staged', {file: staged})).ok);
    checkFolder(path.join(savedProjectDir, 'Assets', 'Photoshop'), true);
    projectFile = '';
    assert.ok((await send('/import-staged', {file: staged})).ok);
    checkFolder(path.join(configured, 'Photoshop'), true);

    const metadataDir = path.join(sidecar, '.f2a');
    const previousIndexes = await fs.readdir(metadataDir);
    keepOnlyFirst = true;
    assert.ok((await send('/import-source', linked)).ok);
    const [newIndex] = (await fs.readdir(metadataDir)).filter(name => !previousIndexes.includes(name));
    const registered = JSON.parse(await fs.readFile(path.join(metadataDir, newIndex), 'utf8')).assets;
    assert.deepEqual(registered.map(a => a.name), [path.basename(jobSent.smartObjects.resources[0].file)]);
    for (const discarded of jobSent.smartObjects.resources.slice(1)) await assert.rejects(fs.stat(discarded.file), {code: 'ENOENT'});
    const completed = await fs.readdir(sidecar), completedIndexes = await fs.readdir(metadataDir);
    rejectImport = true;
    assert.equal((await send('/import-source', linked)).error, 'Test rejection');
    assert.deepEqual(await fs.readdir(sidecar), completed, 'failed retry preserves previous exports');
    assert.deepEqual(await fs.readdir(metadataDir), completedIndexes);

    // The independent mask PSD is live footage too. A PSB update must not
    // leave its group mask at the version captured by the first import.
    rejectImport = false;
    const maskSource = path.join(root, '图层蒙版.psd');
    const saveMask = async (value, id = 81, color = 52) => {
      const plane = {...pixels, data: new Uint8ClampedArray(pixels.data.length).fill(value)};
      const paint = {...pixels, data: new Uint8ClampedArray(pixels.data)};
      paint.data[0] = color;
      const inner = Buffer.from(writePsd({width: 12, height: 8, children: [
        {id, name: 'Folder', children: [{name: 'Paint', imageData: paint}],
          mask: {top: 0, left: 0, imageData: plane}},
      ]}, {psb: true, noBackground: true}));
      await fs.writeFile(maskSource, Buffer.from(writePsd({width: 40, height: 40,
        children: [placed('画面', 18, documentId)],
        linkedFiles: [{id: documentId, name: 'Nested.psb', data: inner}]}, {noBackground: true})));
      await fs.utimes(maskSource, new Date(), new Date(Date.now() + value * 1000));
    };
    await saveMask(32);
    assert.ok((await send('/import-source', {file: maskSource, selection: [{name: '画面', selected: true}]})).ok);
    const resource = jobSent.smartObjects.resources[0], sheet = resource.layout.maskFile;
    const first = await fs.readFile(sheet);
    const seconds = async file => Math.floor((await fs.stat(file)).mtimeMs / 1000);
    const firstTimes = await Promise.all([resource.file, sheet].map(seconds));
    const updates = [], masks = linkedSources();
    const refreshMask = () => masks.refresh('reopened', () => [path.dirname(resource.file)], files => updates.push(...files));
    await saveMask(220);
    await refreshMask();
    assert.deepEqual(updates.sort(), [resource.file, sheet].sort());
    assert.notEqual(await seconds(resource.file), firstTimes[0], 'AE caches the PSB by whole seconds');
    assert.notEqual(await seconds(sheet), firstTimes[1], 'the updated mask must invalidate its own cache');
    const second = await fs.readFile(sheet);
    assert.notDeepEqual(first, second);
    await refreshMask();
    assert.equal(updates.length, 2);
    await saveMask(220, 81, 115);
    await refreshMask();
    assert.deepEqual(updates.slice(2), [resource.file], 'a color edit does not rewrite an unchanged mask');
    await saveMask(112, 93);
    await refreshMask();
    assert.deepEqual(await fs.readFile(sheet), second, 'a new group can reuse the same name and position');
  } finally { server.close(); }
}

async function checkSkewedSmartObjects(root) {
  function composeNullSkew(nullRotDeg, nullScalePct, childRotDeg) {
    const ro = nullRotDeg * Math.PI / 180, ri = childRotDeg * Math.PI / 180;
    const co = Math.cos(ro), so = Math.sin(ro), ci = Math.cos(ri), si = Math.sin(ri);
    const sx = nullScalePct[0] / 100, sy = nullScalePct[1] / 100;
    return [
      co * sx * ci - so * sy * si,
      so * sx * ci + co * sy * si,
      co * (-sx * si) - so * sy * ci,
      so * (-sx * si) + co * sy * ci,
    ];
  }
  function cornersFromAffine(w, h, a, b, c, d, tx, ty) {
    return [
      tx, ty,
      tx + a * w, ty + b * w,
      tx + a * w + c * h, ty + b * w + d * h,
      tx + c * h, ty + d * h,
    ];
  }
  function close(actual, expected, eps, msg) {
    assert.ok(Math.abs(actual - expected) <= eps, `${msg}: expected ${expected}, got ${actual}`);
  }

  const width = 96, height = 64;
  const texture = (u, v) => 128 + 42 * Math.sin(u * 0.25 + v * 0.08) + 33 * Math.cos(u * 0.11 - v * 0.29);
  const srcArt = raster(width, height, texture);
  const srcPng = encodePngRgba(width, height, srcArt.data);

  // 1) Skewed raster Smart Object with deliberate subpixel sampling shift (+0.41, -0.29) to test calibrate()
  const [a1, b1, c1, d1, tx1, ty1] = [1.1, 0.18, 0.36, 0.92, 40, 30];
  const tf1 = cornersFromAffine(width, height, a1, b1, c1, d1, tx1, ty1);
  const det1 = a1 * d1 - b1 * c1;
  const shift1 = [0.41, -0.29];
  const xs1 = [tf1[0], tf1[2], tf1[4], tf1[6]], ys1 = [tf1[1], tf1[3], tf1[5], tf1[7]];
  const l1 = Math.floor(Math.min(...xs1)), t1 = Math.floor(Math.min(...ys1));
  const w1 = Math.ceil(Math.max(...xs1)) - l1, h1 = Math.ceil(Math.max(...ys1)) - t1;
  const cx1 = (tf1[0] + tf1[4]) / 2, cy1 = (tf1[1] + tf1[5]) / 2;
  const cachedData = new Uint8ClampedArray(w1 * h1 * 4);
  for (let y = 0; y < h1; y++) {
    for (let x = 0; x < w1; x++) {
      const dx = (l1 + x + 0.5) - (cx1 + shift1[0]), dy = (t1 + y + 0.5) - (cy1 + shift1[1]);
      const u = (d1 * dx - c1 * dy) / det1 + width / 2;
      const v = (-b1 * dx + a1 * dy) / det1 + height / 2;
      if (u < 0 || u >= width || v < 0 || v >= height) continue;
      const val = Math.max(0, Math.min(255, Math.round(texture(u, v))));
      const idx = (y * w1 + x) * 4;
      cachedData[idx] = cachedData[idx + 1] = cachedData[idx + 2] = val;
      cachedData[idx + 3] = 255;
    }
  }
  const cached1 = {width: w1, height: h1, data: cachedData};
  const skewedRaster = {
    name: 'Skew Photo', id: 101, left: l1, top: t1, imageData: cached1,
    placedLayer: {id: bitmap, type: 'raster', width, height, transform: tf1},
  };

  // 2) Skewed + flipped raster Smart Object with a skewed vectorMask
  const [a2, b2, c2, d2, tx2, ty2] = [0.85, -0.22, -0.35, -0.95, 220, 140];
  const tf2 = cornersFromAffine(width, height, a2, b2, c2, d2, tx2, ty2);
  const maskLocal = [[12, 8], [84, 8], [84, 56], [12, 56]];
  const maskDoc = maskLocal.map(([u, v]) => [tx2 + a2 * u + c2 * v, ty2 + b2 * u + d2 * v]);
  const skewedFlippedMasked = {
    name: 'Skew Flip Mask', id: 102, left: 10, top: 10, imageData: pixels,
    placedLayer: {id: bitmap, type: 'raster', width, height, transform: tf2},
    vectorMask: {paths: [{operation: 'combine', knots: maskDoc.map(([x, y]) => ({points: [x, y, x, y, x, y]}))}]},
  };

  // 3) Skewed .psb Smart Object containing editable upright text + a nested skewed raster Smart Object
  const [aIn, bIn, cIn, dIn, txIn, tyIn] = [0.5, 0.08, -0.15, 0.5, 16, 12];
  const tfIn = cornersFromAffine(width, height, aIn, bIn, cIn, dIn, txIn, tyIn);
  const innerPsb = Buffer.from(writePsd({
    width: 120, height: 80,
    children: [
      {type: 'text', name: 'Headline', blendMode: 'normal', opacity: 1,
        text: {text: 'Skewed Text', shapeType: 'box', boxBounds: [0, 0, 100, 24], transform: [1, 0, 0, 1, 10, 10],
          style: {font: {name: 'ArialMT'}, fontSize: 18, fillColor: {r: 0, g: 0, b: 0, a: 255}}}},
      {name: 'Nested Skew', id: 201, left: 10, top: 10, imageData: pixels,
        placedLayer: {id: bitmap, type: 'raster', width, height, transform: tfIn}},
    ],
    linkedFiles: [{id: bitmap, name: 'Nested.png', data: srcPng}],
  }, {psb: true}));
  const [a3, b3, c3, d3, tx3, ty3] = [1, 0.14, 0.32, 1, 200, 200];
  const tf3 = cornersFromAffine(120, 80, a3, b3, c3, d3, tx3, ty3);
  const skewedPsb = {
    name: 'Skew Text Comp', id: 103, left: 200, top: 200, imageData: pixels,
    placedLayer: {id: documentId, type: 'raster', width: 120, height: 80, transform: tf3},
  };

  // 4) Non-affine perspective trapezoid Smart Object: MUST still be skipped even with preserveSkew: true!
  const perspective = {
    name: 'Perspective', id: 104, left: 10, top: 240, imageData: pixels,
    placedLayer: {id: bitmap, type: 'raster', width, height, transform: [10, 240, 100, 245, 120, 310, 5, 300]},
  };

  // 5) Plain upright (unskewed) Smart Object: must NOT be extracted or counted in skipped in skew-only mode!
  const plainSmart = {
    name: 'Plain Smart', id: 105, left: 10, top: 280, imageData: pixels,
    placedLayer: {id: bitmap, type: 'raster', width, height, transform: [10, 280, 106, 280, 106, 344, 10, 344]},
  };

  const docFile = path.join(root, 'skewed-smart.psd');
  const docBytes = Buffer.from(writePsd({
    width: 420, height: 360,
    children: [skewedRaster, skewedFlippedMasked, skewedPsb, perspective, plainSmart],
    linkedFiles: [
      {id: bitmap, name: 'Photo.png', data: srcPng},
      {id: documentId, name: 'SkewText.psb', data: innerPsb},
    ],
  }));
  await fs.writeFile(docFile, docBytes);

  const plan = planLayout(await readLayout(docFile), null, true);
  assert.equal(plan.smartObjects.length, 5);

  // With expandAll=true, preserveSkew=false (default): plain extracts, 3 skewed + 1 perspective are skipped
  const offDir = path.join(root, 'skew-off');
  await fs.mkdir(offDir);
  const off = await extract(docFile, plan.smartObjects, () => offDir, {files: []});
  assert.equal(off.job.instances.length, 1, 'default preserveSkew=false expands only plain smart objects');
  assert.equal(off.job.resources[off.job.instances[0].resource].name, 'Plain Smart');
  assert.equal(off.job.skipped, 4);

  // Independent skew-only mode (expandAll=false, preserveSkew=true): extracts ONLY the 3 affine skewed smart objects,
  // leaves Plain Smart untouched (NOT counted in skipped!), and still skips perspective (skipped=1)!
  const skewOnlyDir = path.join(root, 'skew-only');
  await fs.mkdir(skewOnlyDir);
  const skewOnly = await extract(docFile, plan.smartObjects, () => skewOnlyDir, {files: []}, docFile, {expandAll: false, preserveSkew: true});
  assert.equal(skewOnly.job.instances.length, 3, 'skew-only mode extracts only the 3 affine skewed smart objects');
  assert.ok(skewOnly.job.instances.every(i => i.skew), 'skew-only mode never extracts unskewed smart objects');
  assert.equal(skewOnly.job.skipped, 1, 'skew-only mode counts only non-affine perspective as skipped, not unskewed plain smart objects');

  // With expandAll=true, preserveSkew=true: plain + all 3 affine skewed smart objects + nested skewed child extract; perspective still skipped!
  const onDir = path.join(root, 'skew-on');
  await fs.mkdir(onDir);
  const on = await extract(docFile, plan.smartObjects, () => onDir, {files: []}, docFile, {expandAll: true, preserveSkew: true});
  assert.equal(on.job.instances.length, 4, 'expandAll+preserveSkew extracts plain + all 3 affine skewed smart objects');
  assert.equal(on.job.skipped, 1, 'perspective trapezoid must remain skipped');

  const inst1 = on.job.instances.find(i => on.job.resources[i.resource].name === 'Skew Photo');
  const inst2 = on.job.instances.find(i => on.job.resources[i.resource].name === 'Skew Flip Mask');
  const inst3 = on.job.instances.find(i => on.job.resources[i.resource].name === 'Skew Text Comp');
  assert.ok(inst1 && inst1.skew && inst2 && inst2.skew && inst3 && inst3.skew);

  // Verify SVD reconstruction for all 3 + nested skewed child
  for (const [inst, exp, label] of [
    [inst1, [a1, b1, c1, d1], 'Skew Photo'],
    [inst2, [a2, b2, c2, d2], 'Skew Flip Mask'],
    [inst3, [a3, b3, c3, d3], 'Skew Text Comp'],
  ]) {
    const got = composeNullSkew(inst.skew.rotation, inst.skew.scale, inst.rotation);
    for (let k = 0; k < 4; k++) close(got[k], exp[k], 1e-4, `${label} M[${k}]`);
  }
  // Verify calibrate() measured and corrected the deliberate subpixel sampling shift on skewed raster!
  close(inst1.position[0], cx1 + shift1[0], 0.05, 'Skew Photo calibrated X');
  close(inst1.position[1], cy1 + shift1[1], 0.05, 'Skew Photo calibrated Y');
  // Verify skewed vectorMask knots mapped accurately back to source [0..width, 0..height]
  inst2.mask.vertices.forEach(([u, v], idx) => {
    close(u, maskLocal[idx][0], 1e-3, `Skew Flip Mask vertex[${idx}].u`);
    close(v, maskLocal[idx][1], 1e-3, `Skew Flip Mask vertex[${idx}].v`);
  });
  // Verify nested skewed smart object inside .psb
  const nestedInst = on.job.resources[inst3.resource].children.instances[0];
  assert.ok(nestedInst && nestedInst.skew, 'nested skewed smart object inside .psb must also extract with skew');
  const gotNested = composeNullSkew(nestedInst.skew.rotation, nestedInst.skew.scale, nestedInst.rotation);
  for (let k = 0; k < 4; k++) close(gotNested[k], [aIn, bIn, cIn, dIn][k], 1e-4, `Nested Skew M[${k}]`);

  // Verify AE host/photoshop/smartObjects.jsx + import.jsx appendLayers with mock AE VM
  const smartJsx = await fs.readFile(path.resolve(__dirname, '../host/photoshop/smartObjects.jsx'), 'utf8');
  assert.ok(!/[^\x00-\x7f]/.test(smartJsx), 'host/photoshop/smartObjects.jsx must stay pure ASCII to prevent ExtendScript mojibake');
  const importJsx = await fs.readFile(path.resolve(__dirname, '../host/photoshop/import.jsx'), 'utf8');
  let nextId = 1;
  const projectItems = [];
  class FootageItem {
    constructor(name, w, h, parentFolder) {
      this.id = nextId++; this.name = name; this.width = w; this.height = h;
      this.pixelAspect = 1; this.parentFolder = parentFolder || null;
    }
    remove() { const i = projectItems.indexOf(this); if (i >= 0) projectItems.splice(i, 1); }
  }
  class CompItem {
    constructor(name, w, h, parentFolder) {
      this.id = nextId++; this.name = name; this.width = w; this.height = h;
      this.pixelAspect = 1; this.duration = 10; this.frameRate = 30;
      this.parentFolder = parentFolder || null;
      this._layers = [];
      this.selectedLayers = [];
      const self = this;
      this.layers = {
        add(src) { return self._makeLayer(src); },
        addNull() {
          const nullSrc = new FootageItem('Null', 100, 100, null);
          projectItems.push(nullSrc);
          const l = self._makeLayer(nullSrc);
          l.nullLayer = true;
          return l;
        },
      };
    }
    get numLayers() { return this._layers.length; }
    layer(i) { return this._layers[i - 1]; }
    _makeLayer(src) {
      const comp = this;
      const mkProp = v => ({value: v, setValue(nv) { this.value = Array.isArray(nv) ? nv.slice() : nv; }});
      const masks = [];
      const maskParade = i => masks[i - 1];
      Object.defineProperty(maskParade, 'numProperties', {get() { return masks.length; }});
      maskParade.addProperty = () => {
        const m = {
          maskMode: null, inverted: false,
          _shape: mkProp(null),
          property(k) { if (k === 'ADBE Mask Shape') return this._shape; },
        };
        masks.push(m);
        return m;
      };
      const lyr = {
        name: src ? src.name : 'Layer', source: src, containingComp: comp,
        enabled: true, locked: false, selected: false, parent: null, outPoint: comp.duration,
        nullLayer: false, hasTrackMatte: false,
        anchorPoint: mkProp([0, 0]), position: mkProp([0, 0]), scale: mkProp([100, 100]), rotation: mkProp(0),
        property(k) { if (k === 'ADBE Mask Parade') return maskParade; return null; },
        replaceSource(newSrc) { this.source = newSrc; },
        moveBefore(other) {
          const i = comp._layers.indexOf(this); if (i >= 0) comp._layers.splice(i, 1);
          comp._layers.splice(comp._layers.indexOf(other), 0, this);
        },
        moveAfter(other) {
          const i = comp._layers.indexOf(this); if (i >= 0) comp._layers.splice(i, 1);
          comp._layers.splice(comp._layers.indexOf(other) + 1, 0, this);
        },
        setTrackMatte(matte, type) { this.hasTrackMatte = !!matte; this.trackMatteLayer = matte || null; this.trackMatteType = type; },
        setParentWithJump(p) { this.parent = p; },
        copyToComp(dest) {
          const c = dest._makeLayer(this.source);
          c.name = this.name; c.enabled = this.enabled; c.nullLayer = this.nullLayer;
          c.anchorPoint.setValue(this.anchorPoint.value);
          c.position.setValue(this.position.value);
          c.scale.setValue(this.scale.value);
          c.rotation.setValue(this.rotation.value);
          const mp = c.property('ADBE Mask Parade');
          for (let mi = 0; mi < masks.length; mi++) {
            const cm = mp.addProperty('ADBE Mask Atom');
            cm.maskMode = masks[mi].maskMode;
            cm.inverted = masks[mi].inverted;
            cm.property('ADBE Mask Shape').setValue(masks[mi].property('ADBE Mask Shape').value);
          }
          return c;
        },
        remove() { const i = comp._layers.indexOf(this); if (i >= 0) comp._layers.splice(i, 1); },
      };
      Object.defineProperty(lyr, 'index', {get() { return comp._layers.indexOf(this) + 1; }});
      comp._layers.unshift(lyr);
      return lyr;
    }
    openInViewer() {}
    remove() { const i = projectItems.indexOf(this); if (i >= 0) projectItems.splice(i, 1); }
  }
  const rootFolder = {id: nextId++, name: 'Root'};
  const sourceComp = new CompItem('skewed-smart', 420, 360, rootFolder);
  const destComp = new CompItem('Active Target', 420, 360, rootFolder);
  projectItems.push(sourceComp, destComp);
  // Build native PSD placeholder layers in PSD paint order (bottom to top so top is index 1)
  for (const [nm, w, h] of [['Skew Photo', w1, h1], ['Skew Flip Mask', 10, 10], ['Skew Text Comp', 10, 10], ['Perspective', 10, 10], ['Plain Smart', 10, 10]]) {
    const f = new FootageItem(nm, w, h, rootFolder);
    projectItems.push(f);
    const l = sourceComp.layers.add(f);
    l.name = nm;
  }
  // Prepare imported nested .psb CompItem for when smartObjects.jsx imports Skew Text Comp.psb
  function makeImportedPsb() {
    const c = new CompItem('Skew Text Comp', 120, 80, rootFolder);
    const headline = new FootageItem('Headline', 100, 24, rootFolder);
    const nested = new FootageItem('Nested Skew', 10, 10, rootFolder);
    projectItems.push(c, headline, nested);
    c.layers.add(headline).name = 'Headline';
    c.layers.add(nested).name = 'Nested Skew';
    return c;
  }
  const aeSandbox = {
    CompItem, FootageItem,
    ImportAsType: {COMP_CROPPED_LAYERS: 'COMP_CROPPED_LAYERS', FOOTAGE: 'FOOTAGE', COMP: 'COMP'},
    MaskMode: {ADD: 'ADD'},
    Shape: function Shape() {},
    File: Object.assign(function File(p) { this.fsName = p; this.exists = true; }, {encode: s => s}),
    ImportOptions: function ImportOptions(f) { this.file = f; this.canImportAs = () => true; },
    isValid: x => !!x,
    // Simulate F2APhotoshopLayout inserting a group track matte between capture() and smartObjects.apply()
    F2APhotoshopLayout: {
      prepare() { return {}; },
      capture() {},
      apply(comp) {
        const target = comp._layers.find(l => l.name === 'Skew Flip Mask');
        const mf = new FootageItem('Group Matte', 10, 10, rootFolder);
        projectItems.push(mf);
        const ml = comp.layers.add(mf);
        ml.name = 'Group Matte';
        ml.enabled = false;
        ml.moveBefore(target);
        target.setTrackMatte(ml, 'ALPHA');
        return 1;
      },
    },
    app: {
      beginUndoGroup() {}, endUndoGroup() {},
      project: {
        file: null, rootFolder, activeItem: destComp,
        get numItems() { return projectItems.length; },
        item(i) { return projectItems[i - 1]; },
        items: {
          addComp(name, w, h) {
            const c = new CompItem(name, w, h, rootFolder);
            projectItems.push(c);
            return c;
          },
        },
        importFile(io) {
          const p = decodeURI(io.file.fsName);
          if (p.endsWith('skewed-smart.psd')) return sourceComp;
          if (p.endsWith('.psb')) return makeImportedPsb();
          const f = new FootageItem(path.basename(p), width, height, rootFolder);
          projectItems.push(f);
          return f;
        },
      },
    },
  };
  vm.createContext(aeSandbox);
  vm.runInContext(smartJsx, aeSandbox);
  vm.runInContext(importJsx, aeSandbox);

  // Run full F2APhotoshop.receive into active destComp using skew-only job (exercises capture + layout matte + apply + appendLayers!)
  const reply = aeSandbox.F2APhotoshop.receive({
    projectFile: '', importAs: 'COMP_CROPPED_LAYERS', compId: destComp.id,
    file: docFile, layout: {stacks: [], masks: []}, smartObjects: skewOnly.job,
  });
  const fields = reply.split('\t');
  assert.equal(fields[0], 'ok', 'AE receive with skewed smart objects must succeed: ' + reply);
  assert.equal(Number(fields[6]), 4, '3 outer skewed + 1 nested skewed = 4 expanded');
  assert.equal(Number(fields[7]), 1, 'perspective layer remains 1 skipped');

  // Verify destination active comp layers (Null sits ABOVE layer, or ABOVE adjacent matte):
  const photoLyr = destComp._layers.find(l => l.name === 'Skew Photo');
  assert.ok(photoLyr && photoLyr.source instanceof CompItem && photoLyr.source.name === 'Skew Photo 原图',
    'Skewed raster Smart Object must wrap unskewed footage in upright 原图 precomp');
  assert.equal(photoLyr.source._layers[0].rotation.value, 0, 'Inner raster footage must be upright 0 deg');
  assert.ok(photoLyr.parent && photoLyr.parent.nullLayer && !photoLyr.parent.enabled && photoLyr.parent.name === 'Skew Photo 倾斜',
    'Skewed raster precomp layer must parent to disabled 倾斜 Null in destination comp');
  assert.equal(photoLyr.parent.index, photoLyr.index - 1, 'Null sits directly above unmatted layer');
  assert.deepEqual(Array.from(photoLyr.position.value), [0, 0], 'Child local position stays [0,0] after appendLayers');
  assert.deepEqual(Array.from(photoLyr.scale.value), [100, 100], 'Child local scale stays [100,100] after appendLayers');
  const photoGot = composeNullSkew(photoLyr.parent.rotation.value, photoLyr.parent.scale.value, photoLyr.rotation.value);
  for (let k = 0; k < 4; k++) close(photoGot[k], [a1, b1, c1, d1][k], 1e-4, `AE dest Skew Photo M[${k}]`);

  const maskLyr = destComp._layers.find(l => l.name === 'Skew Flip Mask');
  const matteLyr = destComp._layers.find(l => l.name === 'Group Matte');
  assert.ok(maskLyr && matteLyr, 'Skew Flip Mask and its track matte missing');
  assert.ok(maskLyr.parent && maskLyr.parent.nullLayer, 'Skew Flip Mask must parent to skew Null');
  assert.equal(matteLyr.index, maskLyr.index - 1, 'Track matte stays directly above Skew Flip Mask');
  assert.equal(maskLyr.parent.index, matteLyr.index - 1, 'Skew Null sits directly above the adjacent track matte');
  assert.equal(maskLyr.property('ADBE Mask Parade').numProperties, 1, 'Skew Flip Mask keeps its affine-mapped vector mask');

  const psbLyr = destComp._layers.find(l => l.name === 'Skew Text Comp');
  assert.ok(psbLyr && psbLyr.source instanceof CompItem && psbLyr.source.name === 'Skew Text Comp',
    'Skewed .psb Smart Object reuses its upright .psb CompItem directly without double-nesting');
  assert.ok(psbLyr.parent && psbLyr.parent.nullLayer && !psbLyr.parent.enabled && psbLyr.parent.name === 'Skew Text Comp 倾斜');
  assert.equal(psbLyr.parent.index, psbLyr.index - 1, 'Skew Null sits directly above Skew Text Comp');
  const nestedLyr = psbLyr.source._layers.find(l => l.name === 'Nested Skew');
  assert.ok(nestedLyr && nestedLyr.source instanceof CompItem && nestedLyr.source.name === 'Nested Skew 原图',
    'Nested skewed raster inside .psb also gets upright precomp + skew Null');
  assert.ok(nestedLyr.parent && nestedLyr.parent.nullLayer && nestedLyr.parent.name === 'Nested Skew 倾斜');
  assert.equal(nestedLyr.parent.index, nestedLyr.index - 1, 'Nested skew Null sits directly above Nested Skew');

  // Plain Smart was NOT touched in skew-only mode (remains native FootageItem without Null parent)
  const plainLyr = destComp._layers.find(l => l.name === 'Plain Smart');
  assert.ok(plainLyr && plainLyr.source instanceof FootageItem && !plainLyr.parent,
    'Unskewed Smart Object stays native in skew-only mode');

  // Verify HTTP bridge respects expandSmartObjects=1 and preserveSkew=1 independently + loads scripts as UTF-8
  let lastJob, lastScript;
  const srv = http.createServer(create({
    extension: path.join(__dirname, '..'), imageFolder: () => root, literal: JSON.stringify,
    evaluate(script, done) {
      if (script.endsWith('F2APhotoshop.target()')) return done('target\t1\tMain\t');
      lastScript = script;
      lastJob = JSON.parse(script.split('F2APhotoshop.receive(').pop().slice(0, -1));
      const sm = lastJob.smartObjects;
      done(['ok', 'Main', 'layers', 5, 0, 0, sm ? sm.instances.length : 0, sm ? sm.skipped : 0, ''].join('\t'));
    },
  }));
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  try {
    const base = 'http://127.0.0.1:' + srv.address().port + '/photoshop', headers = {'X-F2A-Photoshop': '1'};
    const tgt = await (await fetch(base + '/target', {headers})).json();
    assert.equal(tgt.canPreserveSmartSkew, true, 'Bridge target must advertise canPreserveSmartSkew');

    // 1) expandSmartObjects=1 only: expands Plain Smart, skips skewed ones
    await fetch(base + '/import?target=' + tgt.token + '&expandSmartObjects=1', {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: docBytes,
    });
    assert.ok(lastScript.includes('f.encoding="UTF-8"') && !lastScript.includes('$.evalFile'),
      'Bridge must load JSX with explicit UTF-8 encoding instead of $.evalFile');
    assert.equal(lastJob.smartObjects.instances.length, 1, 'Bridge without preserveSkew=1 expands only plain smart objects');

    // 2) preserveSkew=1 ONLY (independent of expandSmartObjects!): expands only the 3 affine skewed smart objects
    await fetch(base + '/import?target=' + tgt.token + '&preserveSkew=1', {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: docBytes,
    });
    assert.equal(lastJob.smartObjects.instances.length, 3, 'Independent preserveSkew=1 expands only the 3 affine skewed smart objects');
    assert.ok(lastJob.smartObjects.instances.every(i => i.skew), 'Independent preserveSkew=1 emits only skewed placements');
    assert.equal(lastJob.smartObjects.skipped, 1, 'Independent preserveSkew=1 skips only perspective, not plain smart objects');

    // 3) Both expandSmartObjects=1 and preserveSkew=1: expands plain + 3 affine skewed
    await fetch(base + '/import?target=' + tgt.token + '&expandSmartObjects=1&preserveSkew=1', {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: docBytes,
    });
    assert.equal(lastJob.smartObjects.instances.length, 4, 'Bridge with both options expands plain + 3 skewed smart objects');

    // 4) preserveSkew=1 ONLY on a PSD with ONLY plain smart objects: omits job.smartObjects completely
    const plainOnlyBytes = Buffer.from(writePsd({
      width: 120, height: 120, children: [plainSmart],
      linkedFiles: [{id: bitmap, name: 'Photo.png', data: srcPng}],
    }));
    await fetch(base + '/import?target=' + tgt.token + '&preserveSkew=1', {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: plainOnlyBytes,
    });
    assert.equal(lastJob.smartObjects, undefined, 'preserveSkew=1 on PSD without skewed smart objects omits job.smartObjects');

    // An expanded smart object can have ranges on the placement and a
    // separate clipping stack, mask and underlying range inside the PSB.
    const neutral = [0, 0, 255, 255], split = [40, 80, 160, 210];
    function ranges(src, dest) {
      return {compositeGrayBlendSource: src, compositeGraphBlendDestinationRange: dest, ranges: []};
    }
    const nested = Buffer.from(writePsd({width: 12, height: 8, children: [
      {name: 'Bottom', imageData: pixels},
      {name: 'Folder', children: [{name: 'Content', imageData: pixels}], blendMode: 'normal',
        mask: {top: 0, left: 0, imageData: pixels}, blendingRanges: ranges(neutral, split)},
      {name: 'Texture', imageData: pixels, blendingRanges: ranges(split, neutral)},
      {name: 'Clip', imageData: pixels, clipping: true},
    ]}, {psb: true, noBackground: true}));
    const ranged = Buffer.from(writePsd({width: 40, height: 40, children: [
      {...placed('Placed', 8, documentId), blendingRanges: ranges(split, neutral)},
    ], linkedFiles: [{id: documentId, name: 'Nested.psb', data: nested}]}, {noBackground: true}));
    const sent = await fetch(base + '/import?target=' + tgt.token + '&expandSmartObjects=1&compId=1', {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: ranged,
    });
    assert.ok(sent.ok, await sent.text());
    const smart = lastJob.smartObjects;
    assert.equal(smart.instances[0].ranged, true);
    const spec = smart.resources[0].layout;
    assert.deepEqual(spec.ranges.map(x => x.path), [[[1, 'Texture']], [[2, 'Folder']]]);
    assert.equal(spec.ranges[0].native, true);
    assert.deepEqual(spec.ranges[1].under, split);
    assert.deepEqual(spec.masks[0].path, [[2, 'Folder']]);
    assert.ok(lastScript.includes('host/photoshop/layerLayout.jsx'));
    // The mock AE receiver reports no retained resources.
    await assert.rejects(fs.access(spec.maskFile), {code: 'ENOENT'});
    await assert.rejects(fs.access(smart.resources[0].file), {code: 'ENOENT'});
  } finally { srv.close(); }
}

async function checkSmartObjectMaskFeathers(root) {
  const dir = path.join(root, 'feathered-smart');
  await fs.mkdir(dir);
  const knots = [[10, 10], [90, 10], [90, 50], [10, 50]].map(([x, y]) => ({linked: true, points: [x, y, x, y, x, y]}));
  // Nested .psb smart object containing a vector shape with vectorMaskFeather: 40 (matches i;恭喜获得文字底.psb).
  const innerPsb = Buffer.from(writePsd({
    width: 120, height: 60,
    children: [
      {
        name: '椭圆 6',
        vectorFill: {type: 'color', color: {r: 255, g: 188, b: 144}},
        vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]},
        mask: {top: 10, left: 10, bottom: 50, right: 90, defaultColor: 0, fromVectorData: true, vectorMaskDensity: 1, vectorMaskFeather: 40},
      },
      {name: 'i;弹框分割线', vectorFill: {type: 'color', color: {r: 248, g: 179, b: 159}},
        vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]}},
    ],
  }, {psb: true}));
  const srcArt = raster(80, 40, (u, v) => 128 + u + v);
  const srcPng = encodePngRgba(80, 40, srcArt.data);
  const psbId = '11111111-2222-3333-4444-555555555555';
  const imgId = '66666666-7777-8888-9999-aaaaaaaaaaaa';
  // Outer PSD has: (1) nested .psb smart object, (2) scaled raster smart object with own vectorMaskFeather: 20,
  // (3) skewed raster smart object with own vectorMaskFeather: 20 (must fall back to rasterized).
  const outerPsd = Buffer.from(writePsd({
    width: 300, height: 200,
    children: [
      {
        name: 'i;恭喜获得文字底', id: 10, left: 0, top: 0,
        imageData: {width: 1, height: 1, data: new Uint8ClampedArray(4).fill(255)},
        placedLayer: {id: psbId, type: 'raster', width: 120, height: 60, transform: [20, 30, 140, 30, 140, 90, 20, 90]},
      },
      {
        name: 'Scaled Masked Smart', id: 11, left: 0, top: 0,
        imageData: {width: 1, height: 1, data: new Uint8ClampedArray(4).fill(255)},
        // Scale X = 50% (40/80), Scale Y = 200% (80/40)
        placedLayer: {id: imgId, type: 'raster', width: 80, height: 40, transform: [10, 10, 50, 10, 50, 90, 10, 90]},
        vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]},
        mask: {top: 10, left: 10, bottom: 50, right: 90, defaultColor: 0, fromVectorData: true, vectorMaskDensity: 1, vectorMaskFeather: 20},
      },
      {
        name: 'Skewed Feathered Smart', id: 12, left: 0, top: 0,
        imageData: {width: 1, height: 1, data: new Uint8ClampedArray(4).fill(255)},
        placedLayer: {id: imgId, type: 'raster', width: 80, height: 40, transform: [10, 10, 90, 10, 110, 50, 30, 50]},
        vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]},
        mask: {top: 10, left: 10, bottom: 50, right: 90, defaultColor: 0, fromVectorData: true, vectorMaskDensity: 1, vectorMaskFeather: 20},
      },
    ],
    linkedFiles: [
      {id: psbId, name: 'i;恭喜获得文字底.psb', data: innerPsb},
      {id: imgId, name: 'Card.png', data: srcPng},
    ],
  }));
  const psdFile = path.join(dir, 'outer.psd');
  await fs.writeFile(psdFile, outerPsd);
  const plan = planLayout(await readLayout(psdFile), null, true);
  const transfer = {files: []};
  const extracted = await extract(psdFile, plan.smartObjects, () => dir, transfer, psdFile, {expandAll: true, preserveSkew: true});
  assert.equal(extracted.job.instances.length, 2, 'skewed feathered smart object falls back while upright ones expand');
  assert.equal(extracted.job.skipped, 1);
  const psbResource = extracted.job.resources.find(r => r.name === 'i;恭喜获得文字底');
  assert.deepEqual(psbResource.feathers, [{path: [[2, '椭圆 6']], feather: 104}]);
  const scaledInst = extracted.job.instances.find(i => i.path[0][1] === 'Scaled Masked Smart');
  // 20 * 2.6 = 52 in doc space -> /0.5 on X = 104, /2.0 on Y = 26 in layer space
  assert.deepEqual(scaledInst.mask.feather, [104, 26]);

  // Execute host/photoshop/smartObjects.jsx and verify both nested .psb layer feather and own mask feather are applied.
  const smartJsx = await fs.readFile(path.join(__dirname, '../host/photoshop/smartObjects.jsx'), 'utf8');
  let nextId = 1;
  const mkProp = v => ({value: v, setValue(nv) { this.value = Array.isArray(nv) ? Array.from(nv) : nv; }});
  class FootageItem {
    constructor(name, w, h, parentFolder) {
      this.id = nextId++; this.name = name; this.width = w; this.height = h;
      this.pixelAspect = 1; this.parentFolder = parentFolder || null;
    }
  }
  class CompItem {
    constructor(name, w, h, parentFolder) {
      this.id = nextId++; this.name = name; this.width = w; this.height = h;
      this.pixelAspect = 1; this.duration = 10; this.frameRate = 30;
      this.parentFolder = parentFolder || null;
      this._layers = [];
    }
    get numLayers() { return this._layers.length; }
    layer(i) { return this._layers[i - 1]; }
    addLayer(name, src, maskCount = 0) {
      const masks = Array.from({length: maskCount}, () => ({
        maskMode: null, inverted: false, _shape: mkProp(null), _feather: mkProp([0, 0]),
        property(k) { return k === 'ADBE Mask Shape' ? this._shape : k === 'ADBE Mask Feather' ? this._feather : null; },
      }));
      const parade = i => masks[i - 1];
      Object.defineProperty(parade, 'numProperties', {get() { return masks.length; }});
      parade.addProperty = () => {
        const m = {
          maskMode: null, inverted: false, _shape: mkProp(null), _feather: mkProp([0, 0]),
          property(k) { return k === 'ADBE Mask Shape' ? this._shape : k === 'ADBE Mask Feather' ? this._feather : null; },
        };
        masks.push(m);
        return m;
      };
      const l = {
        name, source: src, containingComp: this, locked: false, outPoint: 10,
        anchorPoint: mkProp([0, 0]), position: mkProp([0, 0]), scale: mkProp([100, 100]), rotation: mkProp(0),
        property(k) { return k === 'ADBE Mask Parade' ? parade : null; },
        replaceSource(s) { this.source = s; },
        _masks: masks,
      };
      this._layers.push(l);
      return l;
    }
  }
  const rootFolder = {id: 0};
  const hostComp = new CompItem('Outer', 300, 200, rootFolder);
  // Matches AE layer order: top-to-bottom reverse of ag-psd children
  hostComp.addLayer('Skewed Feathered Smart', new FootageItem('Skewed Feathered Smart', 300, 200, rootFolder));
  const scaledLyr = hostComp.addLayer('Scaled Masked Smart', new FootageItem('Scaled Masked Smart', 300, 200, rootFolder), 1);
  const psbHostLyr = hostComp.addLayer('i;恭喜获得文字底', new FootageItem('i;恭喜获得文字底', 300, 200, rootFolder));
  const importedPsbComp = new CompItem('i;恭喜获得文字底', 120, 60, rootFolder);
  importedPsbComp.addLayer('i;弹框分割线', new FootageItem('i;弹框分割线', 120, 60, rootFolder), 1);
  const ellipse6 = importedPsbComp.addLayer('椭圆 6', new FootageItem('椭圆 6', 120, 60, rootFolder), 1);

  const ctx = vm.createContext({
    CompItem, FootageItem,
    MaskMode: {ADD: 1},
    ImportAsType: {COMP_CROPPED_LAYERS: 'COMP_CROPPED_LAYERS', FOOTAGE: 'FOOTAGE'},
    Shape: function () {},
    ImportOptions: function (f) { this.file = f; this.canImportAs = () => true; },
    File: function (p) { this.fsName = p; },
    app: {
      project: {
        importFile(io) {
          if (decodeURI(io.file.fsName).endsWith('.psb')) return importedPsbComp;
          return new FootageItem('Card.png', 80, 40, rootFolder);
        },
      },
    },
  });
  ctx.File.encode = s => s;
  vm.runInContext(smartJsx, ctx);
  const captured = ctx.F2APhotoshopSmartObjects.capture(hostComp, extracted.job.instances);
  const res = ctx.F2APhotoshopSmartObjects.apply(hostComp, captured, extracted.job);
  assert.equal(res[0], 2);
  assert.equal(psbHostLyr.source, importedPsbComp);
  assert.deepEqual(ellipse6._masks[0]._feather.value, [104, 104], 'nested .psb layer receives restored mask feather');
  assert.deepEqual(scaledLyr._masks[0]._feather.value, [104, 26], 'scaled smart object own mask receives scale-compensated feather');
}

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-smart-objects-'));
  try {
    await run(root);
    await checkLayerNames(root);
    await checkWindowsLayerFilenames(root);
    checkSourcePixels();
    await checkRegistration(root);
    await checkPhotoshopSampling(root);
    await checkSkewedSmartObjects(root);
    await checkSmartObjectMaskFeathers(root);
  } finally { await fs.rm(root, {recursive: true, force: true}); }
  console.log('PASS: PS layer names, aliases, duplicate names, nested PSB, subpixel registration, optional skew preservation, flat storage, legacy links and cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
