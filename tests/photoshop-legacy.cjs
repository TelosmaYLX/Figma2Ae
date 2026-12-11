'use strict';

// Run this file with the Node versions bundled in CEP 9 and 10 as well as current Node.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {start} = require('../client/mkBridgeServer.js');
const {create} = require('../client/photoshopBridge.js');
const layout = require('../client/photoshopLayout.js');
const updater = require('../client/updateRelease.js');
const {writePsd} = require('../scripts/psd/ag-psd.cjs');
const root = path.resolve(__dirname, '..');

function remove(directory) {
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name);
    if (fs.statSync(file).isDirectory()) remove(file);
    else fs.unlinkSync(file);
  }
  fs.rmdirSync(directory);
}

function classicPanel(scratch, source) {
  const shared = path.join(scratch, 'shared');
  fs.mkdirSync(shared);
  fs.copyFileSync(path.join(root, 'photoshop/uxp/selection.js'), path.join(shared, 'selection.js'));
  fs.copyFileSync(path.join(root, 'photoshop/uxp/blendNames.js'), path.join(shared, 'blendNames.js'));
  const selected = {documentId: 4, ids: [9], groupCount: 1, name: 'Group', file: source};
  const tree = {layers: [{id: 9, kind: 'group', name: 'Group', layers: [{id: 8, name: 'Shape'}]}]};
  const blendTreeData = {layers: [
    {id: 9, kind: 'group', name: '光效组', blendMode: 'passThrough', allLocked: true, layers: [
      {id: 8, name: '辉光', blendMode: 'SftL', allLocked: true},
      {id: 7, name: '旧叠加（滤色）', blendMode: 'normal', allLocked: false},
    ]},
    {id: 1, name: 'Background', blendMode: 'screen', isBackgroundLayer: true, allLocked: true},
  ]};
  const appliedBlendCalls = [];
  const host = {
    selection: () => selected,
    tree(id, linkedFile) {
      assert.strictEqual(id, selected.documentId);
      if (linkedFile) assert.strictEqual(linkedFile, source);
      return tree;
    },
    stage(id, flags, file, layered, canReadMasks, convertShapes) {
      assert.strictEqual(id, selected.documentId);
      assert.strictEqual(flags[0].selected, true);
      assert.strictEqual(layered, true);
      assert.strictEqual(convertShapes, true);
      fs.copyFileSync(source, file);
      return true;
    },
    blendTree(id) {
      assert.strictEqual(id, selected.documentId);
      return blendTreeData;
    },
    applyBlendRenames(id, renames, unlockIds, historyName) {
      assert.strictEqual(id, selected.documentId);
      appliedBlendCalls.push({renames, unlockIds, historyName});
      return renames.length;
    },
  };
  const cep = {
    getSystemPath: () => scratch,
    getHostEnvironment: () => JSON.stringify({appSkinInfo: {panelBackgroundColor: {color: {red: 50, green: 50, blue: 50}}}}),
    addEventListener() {},
    evalScript(script, done) { done(JSON.stringify({value: vm.runInNewContext(script, {F2AClassicPS: host})})); },
  };
  const window = {__adobe_cep__: cep};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'photoshop/cep/classic.js'), 'utf8'),
    {window, document: {body: {style: {}}}, require, Buffer});
  window.F2AClassicPhotoshop._appliedBlendCalls = appliedBlendCalls;
  return window.F2AClassicPhotoshop;
}

function checkClassicHostBlendRenames() {
  const stringMap = new Map();
  const idToString = new Map();
  const idToChar = new Map();
  let nextId = 100;
  function stringIDToTypeID(s) {
    if (!stringMap.has(s)) {
      const id = nextId++;
      stringMap.set(s, id);
      idToString.set(id, s);
    }
    return stringMap.get(s);
  }
  const charOnlySoftLight = 9001;
  idToChar.set(charOnlySoftLight, 'SftL');

  function makeDesc(entries) {
    const map = new Map();
    for (const key of Object.keys(entries)) map.set(stringIDToTypeID(key), entries[key]);
    return {
      hasKey: id => map.has(id),
      getInteger: id => map.get(id),
      getString: id => map.get(id),
      getBoolean: id => map.get(id),
      getEnumerationValue: id => map.get(id),
      getObjectValue: id => map.get(id),
      putReference(k, v) { map.set(k, v); },
      putBoolean(k, v) { map.set(k, v); },
      putString(k, v) { map.set(k, v); },
      putObject(k, _cls, v) { map.set(k, v); },
      _map: map,
    };
  }

  const layersByIndex = {
    0: makeDesc({layerID: 1, name: 'Background', layerSection: stringIDToTypeID('layerSectionContent'), mode: stringIDToTypeID('normal'), background: true, layerLocking: makeDesc({protectAll: true})}),
    1: makeDesc({layerID: 2, name: '</Layer group>', layerSection: stringIDToTypeID('layerSectionEnd')}),
    2: makeDesc({layerID: 8, name: '辉光', layerSection: stringIDToTypeID('layerSectionContent'), mode: charOnlySoftLight, background: false, layerLocking: makeDesc({protectAll: true})}),
    3: makeDesc({layerID: 9, name: '外组', layerSection: stringIDToTypeID('layerSectionStart'), mode: stringIDToTypeID('passThrough'), background: false, layerLocking: makeDesc({protectAll: true})}),
  };
  const actions = [];
  const historyNames = [];
  const ctx = vm.createContext({
    stringIDToTypeID,
    typeIDToStringID: id => idToString.get(id) || '',
    typeIDToCharID: id => idToChar.get(id) || '',
    DialogModes: {NO: 1},
    ActionReference: function () {
      this.props = {};
      this.putProperty = (_c, k) => { this.props.property = idToString.get(k); };
      this.putEnumerated = () => {};
      this.putIndex = (_c, i) => { this.props.index = i; };
      this.putIdentifier = (_c, id) => { this.props.id = id; };
    },
    ActionDescriptor: function () { return makeDesc({}); },
    executeActionGet(ref) {
      if (ref.props.property === 'documentID') return makeDesc({documentID: 4});
      if (ref.props.property === 'numberOfLayers') return makeDesc({numberOfLayers: 3});
      if (ref.props.property === 'hasBackgroundLayer') return makeDesc({hasBackgroundLayer: true});
      return layersByIndex[ref.props.index];
    },
    executeAction(actionId, desc) {
      const name = idToString.get(actionId);
      const targetId = desc._map.get(stringIDToTypeID('null')).props.id;
      if (name === 'applyLocking') {
        const lock = desc._map.get(stringIDToTypeID('layerLocking'))._map.get(stringIDToTypeID('protectAll'));
        actions.push(['lock', targetId, lock]);
      } else if (name === 'set') {
        const nextName = desc._map.get(stringIDToTypeID('to'))._map.get(stringIDToTypeID('name'));
        actions.push(['rename', targetId, nextName]);
      }
    },
    app: {
      displayDialogs: 0,
      documents: [{}],
      activeDocument: {
        suspendHistory(label, script) {
          historyNames.push(label);
          vm.runInContext(script, ctx);
        },
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'photoshop/cep/host.jsx'), 'utf8'), ctx);
  const treeResp = JSON.parse(ctx.F2AClassicPS.blendTree(4));
  assert.ok(!treeResp.error, treeResp.error);
  assert.deepStrictEqual(treeResp.value, {
    layers: [
      {
        id: 9, name: '外组', kind: 'group', blendMode: 'passThrough', isBackgroundLayer: false, allLocked: true,
        layers: [{id: 8, name: '辉光', blendMode: 'SftL', isBackgroundLayer: false, allLocked: true}],
      },
      {id: 1, name: 'Background', blendMode: 'normal', isBackgroundLayer: true, allLocked: true},
    ],
  });
  const renameResp = JSON.parse(ctx.F2AClassicPS.applyBlendRenames(4, [{id: 8, name: '辉光（柔光）'}], [9, 8], '标注叠加模式'));
  assert.strictEqual(renameResp.value, 1);
  const clearResp = JSON.parse(ctx.F2AClassicPS.applyBlendRenames(4, [{id: 8, name: '辉光'}], [9, 8], '清除叠加标注'));
  assert.strictEqual(clearResp.value, 1);
  assert.deepStrictEqual(historyNames, ['标注叠加模式', '清除叠加标注']);
  assert.deepStrictEqual(actions.slice(0, 5), [
    ['lock', 9, false],
    ['lock', 8, false],
    ['rename', 8, '辉光（柔光）'],
    ['lock', 8, true],
    ['lock', 9, true],
  ]);
  assert.deepStrictEqual(actions.slice(5), [
    ['lock', 9, false],
    ['lock', 8, false],
    ['rename', 8, '辉光'],
    ['lock', 8, true],
    ['lock', 9, true],
  ]);
}

async function checkSubset(scratch) {
  const original = path.join(scratch, 'many.psd'), subset = path.join(scratch, 'one.psd');
  const children = Array.from({length: 40}, (_, i) => ({id: i + 1, name: 'Layer ' + i, imageData: {
    width: 2, height: 2, data: new Uint8ClampedArray(16).fill(60 + i),
  }}));
  fs.writeFileSync(original, Buffer.from(writePsd({width: 12, height: 12, children})));
  const full = await layout.readLayout(original, true);
  const plan = layout.planSubset(full, full.roots.map((node, i) => ({name: node.name, selected: i === 2})));
  await layout.writeSubset(original, subset, full, plan);
  const compact = await layout.readLayout(subset, true);
  assert.deepStrictEqual(compact.roots.map(node => node.id), [full.roots[2].id]);
  const sourceBytes = fs.readFileSync(original), subsetBytes = fs.readFileSync(subset);
  compact.roots[0].channels.forEach((channel, i) => {
    const source = full.roots[2].channels[i];
    assert.deepStrictEqual(subsetBytes.slice(channel.at, channel.at + channel.len), sourceBytes.slice(source.at, source.at + source.len));
  });
}

async function checkUpdate(scratch) {
  const bytes = Buffer.from('local update fixture');
  const manifest = {file: 'F2A-Windows-x64-v2.0.0.zip', version: '2.0.0',
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'), notes: 'Update'};
  const update = await updater.check('1.0.0', {get: () => Buffer.from(JSON.stringify(manifest))});
  let archive;
  await updater.install(scratch, update, {get: () => bytes, execute(program, args) {
    archive = args[args.indexOf('-Archive') + 1];
    assert.deepStrictEqual(fs.readFileSync(archive), bytes);
  }});
  assert.ok(archive && !fs.existsSync(path.dirname(archive)));
}

async function checkSmartObject(scratch) {
  const smart = require('../client/photoshopSmartObjects.js');
  const file = path.join(scratch, 'placed.psd'), id = 'ec2fb402-6b8f-4906-928e-dbf3be13f1d9';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+irx8AAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(file, Buffer.from(writePsd({width: 8, height: 8, children: [{name: 'Art:/底',
    imageData: {width: 1, height: 1, data: new Uint8ClampedArray(4).fill(255)},
    placedLayer: {id, type: 'raster', width: 1, height: 1, transform: [2, 3, 2.25, 3, 2.25, 3.25, 2, 3.25]}}],
    linkedFiles: [{id, name: 'Art.png', data: png}]})));
  const plan = layout.planLayout(await layout.readLayout(file), null, true), transfer = {files: []};
  const data = await smart.extract(file, plan.smartObjects, () => scratch, transfer);
  assert.strictEqual(path.basename(transfer.files[0]), 'Art底.png');
  assert.strictEqual(data.job.resources[0].name, 'Art:/底');
  assert.deepStrictEqual(data.job.instances[0].scale, [25, 25]);
  assert.deepStrictEqual(fs.readFileSync(transfer.files[0]), png);
  const skewFile = path.join(scratch, 'skewed.psd');
  fs.writeFileSync(skewFile, Buffer.from(writePsd({width: 16, height: 16, children: [{name: 'Skewed',
    imageData: {width: 1, height: 1, data: new Uint8ClampedArray(4).fill(255)},
    placedLayer: {id, type: 'raster', width: 4, height: 4, transform: [2, 2, 6, 2, 8, 6, 4, 6]}}],
    linkedFiles: [{id, name: 'Art.png', data: png}]})));
  const skewPlan = layout.planLayout(await layout.readLayout(skewFile), null, true);
  assert.strictEqual((await smart.extract(skewFile, skewPlan.smartObjects, () => scratch, {files: []})).job.instances.length, 0);
  const skewData = await smart.extract(skewFile, skewPlan.smartObjects, () => scratch, {files: []}, skewFile, {expandAll: false, preserveSkew: true});
  assert.strictEqual(skewData.job.instances.length, 1);
  assert.ok(skewData.job.instances[0].skew);
  const plainOnlySkew = await smart.extract(file, plan.smartObjects, () => scratch, {files: []}, file, {expandAll: false, preserveSkew: true});
  assert.strictEqual(plainOnlySkew.job.instances.length, 0);
  assert.strictEqual(plainOnlySkew.job.skipped, 0);
  const support = path.join(transfer.directory, '.f2a');
  fs.mkdirSync(support);
  await smart.linkedSources().register(support, {source: file, stamp: smart.stamp(fs.statSync(file)), assets: data.bindings});
  await smart.linkedSources().refresh('AE', () => [transfer.directory], () => { throw Error('unchanged source'); });
}

async function run() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'f2a-legacy-'));
  let server, temporary;
  try {
    const source = path.join(scratch, '原稿.psd');
    const points = [[2, 2], [7, 2], [7, 7], [2, 7]];
    const vector = {name: 'Shape', vectorFill: {type: 'color', color: {r: 255, g: 20, b: 40}},
      vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero',
        knots: points.map(([x, y]) => ({linked: true, points: [x, y, x, y, x, y]}))}]}};
    const mask = {imageData: {width: 6, height: 6, data: new Uint8ClampedArray(6 * 6 * 4).fill(128)}};
    const pixel = {name: 'Pixel', imageData: {width: 180, height: 180, data: new Uint8ClampedArray(crypto.randomBytes(180 * 180 * 4))}};
    const bytes = Buffer.from(writePsd({width: 180, height: 180, children: [{name: 'Group', mask, children: [pixel, vector]}]}));
    assert.ok(bytes.length > 65536, 'Exercise multiple HTTP chunks and sequential writes');
    fs.writeFileSync(source, bytes);
    const jobs = [];
    const receive = create({extension: root, literal: JSON.stringify, imageFolder: () => scratch,
      evaluate(script, done) {
        if (script.endsWith('.target()')) { done('target\t7\tTarget\t\t0'); return; }
        const call = 'F2APhotoshop.receive(';
        const job = JSON.parse(script.slice(script.lastIndexOf(call) + call.length, -1));
        assert.deepStrictEqual(fs.readFileSync(job.file), bytes);
        if (job.importAs !== 'FOOTAGE') {
          assert.strictEqual(job.layout.masks.length, 1);
          assert.strictEqual(fs.readFileSync(job.layout.maskFile).toString('ascii', 0, 4), '8BPS');
        }
        if (job.shapeFile) assert.ok(fs.readFileSync(job.shapeFile, 'utf8').indexOf('Shape') >= 0);
        jobs.push(job);
        done(job.importAs === 'FOOTAGE' ? 'ok\tArtwork\tfootage' : 'ok\tArtwork\tlayers\t1\t1\t1');
      }});
    server = start({port: 0, onPhotoshop: receive});
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://localhost:' + server.address().port + '/photoshop';
    const panel = classicPanel(scratch, source);
    async function request(endpoint, body, type) {
      const headers = {'X-F2A-Photoshop': '1'};
      if (type) headers['Content-Type'] = type;
      const reply = await panel.fetch(base + endpoint, {method: body ? 'POST' : 'GET', headers, body});
      const data = await reply.json();
      assert.ok(reply.ok, data.error);
      return data;
    }
    const state = await panel.refreshSelection();
    assert.strictEqual(state.name, panel.selection().name);
    const blendRes = await panel.markBlends(state);
    assert.strictEqual(blendRes.changed, 2);
    assert.strictEqual(blendRes.message, '已更新 2 个图层名称（标注 1、移除 1）');
    const clearRes = await panel.clearBlends(state);
    assert.strictEqual(clearRes.changed, 1);
    assert.strictEqual(clearRes.message, '已清除 1 个叠加标注');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(panel._appliedBlendCalls)), [
      {renames: [{id: 8, name: '辉光（柔光）'}, {id: 7, name: '旧叠加'}], unlockIds: [9, 8], historyName: '标注叠加模式'},
      {renames: [{id: 7, name: '旧叠加'}], unlockIds: [9], historyName: '清除叠加标注'},
    ]);
    checkClassicHostBlendRenames();
    const target = await request('/target');
    assert.ok(target.canReadGroupMasks);
    const query = '?target=' + target.token;
    const linked = await panel.link(state, panel.localDocumentPath(state));
    await request('/import-source' + query + '&compId=7', JSON.stringify(linked), 'application/json');
    assert.strictEqual(jobs[0].file, source);
    assert.strictEqual(jobs[0].selection[0].selected, true);
    assert.strictEqual(jobs[0].compId, 7);
    temporary = await (await panel.storage.localFileSystem.getTemporaryFolder()).createFile('selection.psd');
    await panel.stage(state, temporary, true, target.canReadGroupMasks, true);
    const stagedQuery = query + '&convertShapes=1&expandSmartObjects=1&sourceDocument=' + encodeURIComponent(panel.localDocumentPath(state));
    const staged = await request('/import-staged' + stagedQuery,
      JSON.stringify({file: temporary.nativePath}), 'application/json');
    assert.strictEqual(staged.shapes, 1);
    assert.ok(jobs[1].shapeFile);
    assert.strictEqual(path.dirname(path.dirname(jobs[1].file)), path.join(scratch, '原稿_智能对象组', '.f2a'));
    assert.strictEqual(path.dirname(jobs[1].layout.maskFile), path.dirname(jobs[1].file));
    assert.ok(!fs.existsSync(jobs[1].shapeFile));
    const raw = await request('/import' + query + '&importAs=FOOTAGE', await temporary.read(), 'application/octet-stream');
    assert.strictEqual(raw.footage, 'Artwork');
    assert.strictEqual(jobs.length, 3);
    await checkSubset(scratch);
    await checkSmartObject(scratch);
    await checkUpdate(scratch);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (temporary) await temporary.delete();
    remove(scratch);
  }
  console.log('PASS ' + process.version + ': CEP panel, linked selection, PSD copy/upload, mask, shape, subset and updater');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
