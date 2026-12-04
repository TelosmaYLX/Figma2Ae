'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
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
  } finally { server.close(); }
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
  } finally { await fs.rm(root, {recursive: true, force: true}); }
  console.log('PASS: PS layer names, aliases, duplicate names, nested PSB, subpixel registration, flat storage, legacy links and cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
