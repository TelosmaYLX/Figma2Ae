'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {once} = require('node:events');
const {create} = require('../client/photoshopBridge.js');
const psdLayout = require('../client/photoshopLayout.js');
const {readShapes} = require('../client/photoshopShapes.js');
const {start} = require('../client/mkBridgeServer.js');
const {readPsd, writePsd} = require('../scripts/psd/ag-psd.cjs');
const {selectionTree, linkedSelection, isolateCopy} = require('../photoshop/uxp/selection.js');
const blendNames = require('../photoshop/uxp/blendNames.js');
const photoshopManifest = require('../photoshop/uxp/manifest.json');
const {files} = require('../scripts/package-dist.cjs');
const activeCompMode = 'ACTIVE_COMP';
const importModes = ['FOOTAGE', 'COMP', 'COMP_CROPPED_LAYERS'];
const groupMaskTag = 'F2A_Mask_2_test';

async function loadUxpModule(file, modules) {
  const source = await fs.readFile(path.resolve(__dirname, '../photoshop/uxp', file), 'utf8');
  const module = {exports: {}};
  vm.runInNewContext(source, {module, require: id => modules[id]});
  return module.exports;
}

const defaultRange = [0, 0, 255, 255];
const splitRange = [40, 80, 160, 210];
function blendingRanges(source = defaultRange, destination = defaultRange, channels = []) {
  return {compositeGrayBlendSource: source, compositeGraphBlendDestinationRange: destination, ranges: channels};
}

function vectorPsd() {
  const knots = [[10, 20], [40, 20], [40, 50], [10, 50]].map(([x, y]) => ({linked: true, points: [x, y, x, y, x, y]}));
  const layer = {
    name: '矩形', vectorFill: {type: 'color', color: {r: 255, g: 0, b: 0}},
    vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]},
    vectorStroke: {
      strokeEnabled: true, fillEnabled: true, lineWidth: {units: 'Points', value: 2}, resolution: 144,
      lineAlignment: 'inside', lineJoinType: 'round', content: {type: 'color', color: {r: 0, g: 0, b: 255}},
    },
  };
  return Buffer.from(writePsd({width: 100, height: 80, children: [layer]}));
}

async function checkLinkedSubset() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-linked-layers-'));
  try {
    const pixel = id => ({name: '同名', id, left: id, top: 3,
      imageData: {width: 2, height: 2, data: new Uint8ClampedArray(16).fill(id + 50)}});
    const nodes = Array.from({length: 40}, (_, i) => pixel(i + 1));
    nodes.push({name: '组', id: 100, children: [pixel(41), pixel(42)]});
    const source = path.join(folder, 'source.psd'), target = path.join(folder, 'subset.psd');
    const original = Buffer.from(writePsd({width: 64, height: 16, children: nodes}));
    await fs.writeFile(source, original);
    const layout = await psdLayout.readLayout(source, true);
    const selection = layout.roots.map(n => ({name: n.name}));
    selection[0] = {name: '组', group: true, children: [{name: '同名'}, {name: '同名', selected: true}]};
    selection[4].selected = true;
    const plan = psdLayout.planSubset(layout, selection);
    assert.deepEqual(plan.layers.map(l => [l.id, l.index]), [[41, layout.roots[0].children[1].index], [37, 36]]);
    await psdLayout.writeSubset(source, target, layout, plan);
    const small = await psdLayout.readLayout(target, true), bytes = await fs.readFile(target);
    assert.equal(Math.abs(small.signedCount), 4);
    for (const [a, b] of [[layout.roots[0].children[1], small.roots[0].children[0]], [layout.roots[4], small.roots[1]]]) {
      assert.equal(b.id, a.id);
      assert.deepEqual(bytes.subarray(b.recordAt, b.recordAt + b.recordLength), original.subarray(a.recordAt, a.recordAt + a.recordLength));
      b.channels.forEach((c, i) => assert.deepEqual(bytes.subarray(c.at, c.at + c.len),
        original.subarray(a.channels[i].at, a.channels[i].at + a.channels[i].len)));
    }
    assert.deepEqual(await fs.readFile(source), original);
    let ready = true, fail = false, staged;
    const server = http.createServer(create({extension: path.resolve(__dirname, '..'), literal: JSON.stringify,
      imageFolder: () => folder, evaluate(script, done) {
        if (script.endsWith('.target()')) { done('target\t0\t\t\t' + Number(ready)); return; }
        const call = 'F2APhotoshop.receive(';
        const job = JSON.parse(script.slice(script.indexOf(call) + call.length, -1));
        assert.equal(job.file, source);
        assert.equal(!!job.subset, ready);
        if (job.subset) {
          assert.deepEqual(job.subset.layers, plan.layers);
          staged = job.subset.file;
          assert.equal(path.basename(staged), path.basename(source));
        }
        done(fail ? 'error\tfailed' : 'ok\tselection\tlayers\t2');
      }}));
    server.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const url = 'http://127.0.0.1:' + server.address().port + '/photoshop';
      const headers = {'x-f2a-photoshop': '1', 'content-type': 'application/json'};
      const {token} = await (await fetch(url + '/target', {headers})).json();
      for (const state of ['fast', 'error', 'legacy']) {
        ready = state !== 'legacy'; fail = state === 'error'; staged = null;
        const res = await fetch(url + '/import-source?target=' + token, {
          method: 'POST', headers, body: JSON.stringify({file: source, selection}),
        });
        assert.equal(res.ok, !fail);
        if (ready) await assert.rejects(fs.stat(path.dirname(staged)), {code: 'ENOENT'});
      }
    } finally { await new Promise(resolve => server.close(resolve)); }
    assert.equal(psdLayout.planSubset(layout, [{name: '组', group: true, selected: true}, ...selection.slice(1)]), null);
    selection[4].name = 'stale';
    assert.equal(psdLayout.planSubset(layout, selection), null);
    selection[4].name = '同名';
    layout.roots[4].id = 0;
    assert.equal(psdLayout.planSubset(layout, selection), null);
  } finally { await fs.rm(folder, {recursive: true, force: true}); }
}

async function checkPassThroughClips() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-psd-pass-'));
  try {
    const file = path.join(folder, 'layers.psd');
    const imageData = {width: 4, height: 3, data: new Uint8ClampedArray(48).fill(128)};
    const pixel = (name, options) => ({name, imageData, ...options});
    const pass = (children, options) => ({name: 'folder', children, blendMode: 'pass through', ...options});
    const mask = {top: 1, left: 2, imageData, defaultColor: 0};
    const adjustment = {name: 'light', adjustment: {type: 'brightness/contrast', brightness: 10, contrast: 5},
      mask: {...mask, disabled: true}};
    const clip = pixel('clip', {clipping: true});
    async function layout(children) {
      await fs.writeFile(file, Buffer.from(writePsd({width: 8, height: 7, children}, {noBackground: true})));
      return psdLayout.readLayout(file);
    }
    const styles = await layout([{}, {disabled: true, dropShadow: [{enabled: true}]},
      {dropShadow: [{enabled: false}, {enabled: false}]}, {dropShadow: [{enabled: true}]}]
      .map(effects => pass([pixel('inside')], {effects})));
    assert.deepEqual(styles.roots.map(n => n.styles), [true, false, false, false]);
    assert.ok(styles.roots.every(n => n.blendTags.some(tag => tag.key === 'lrFX')));
    assert.equal(psdLayout.planLayout(styles).carriers.length, 1);

    const disabled = psdLayout.planLayout(await layout([pixel('back'), pass([pixel('inside')], {mask}),
      {...adjustment, clipping: true}, pixel('disabled pixel', {mask: adjustment.mask}), adjustment]));
    assert.deepEqual(disabled.unmasked, [{path: [[1, 'light']], donor: false}, {path: [[3, 'light']], donor: true}]);
    assert.equal(disabled.stacks[0].coverage, true);
    assert.equal(disabled.stacks[0].followMask, true);
    const unlinked = await layout([pixel('back'), pass([pixel('inside')],
      {mask: {...mask, positionRelativeToLayer: true}}), clip]);
    assert.equal(psdLayout.planLayout(unlinked).stacks[0].followMask, false);
    const native = psdLayout.planLayout(await layout([pixel('back'), {...adjustment, clipping: true}]));
    assert.deepEqual(native.unmasked, [{path: [[1, 'back'], [1, 'light']], donor: false}]);
    assert.deepEqual(psdLayout.planLayout(await layout([pixel('back'), {...adjustment, mask}])).unmasked, []);

    const paint = {blendMode: 'color dodge', transparencyShapesLayer: true, mask};
    const ranged = await layout([pixel('back'), pass([pixel('body'), pixel('glow',
      {...paint, blendingRanges: blendingRanges(splitRange)}), clip, pixel('cap')], {mask}), clip]);
    const plan = psdLayout.planLayout(ranged);
    const glow = ranged.roots[1].children[2];
    assert.deepEqual(plan.stacks[0].blends, [{index: 2, mode: 'div ', mask: 'M' + glow.index, alpha: 'A' + glow.index}]);
    assert.deepEqual(plan.carriers.map(c => c.mask.channel.id), [-2, -1]);
    assert.deepEqual(plan.ranges[0].gray, splitRange);
    assert.equal(plan.stacks[0].coverage, false);
    assert.equal(plan.stacks[0].followMask, true);
    assert.equal(psdLayout.planLayout(ranged, [
      {name: 'folder', clipping: [{name: 'clip'}, {name: 'folder', selected: true}]}, {name: 'back'},
    ]).stacks.length, 0);
    const shape = psdLayout.planLayout(await layout([pixel('back'), pass([pixel('body'), pixel('glow', paint)]), clip]));
    assert.deepEqual(shape.stacks[0].blends, [{index: 1, mode: 'div ', shape: true}]);
    assert.equal(shape.carriers.length, 0);

    const screen = pixel('screen', {blendMode: 'screen'});
    const through = await layout([pixel('back'), pass([pass([screen])])]);
    assert.equal(psdLayout.planLayout(through).isolate, true);
    assert.equal(psdLayout.planLayout(through, [{name: 'folder', selected: true}, {name: 'back'}]).isolate, false);
    assert.equal(psdLayout.planLayout(through, [{name: 'folder'}, {name: 'back', selected: true}]).isolate, false);
    through.roots[0].children[0].blend = 'norm';
    assert.equal(psdLayout.planLayout(through).isolate, false);
    assert.equal(psdLayout.planLayout(await layout([pixel('back'), screen])).isolate, false);
    const split = {...screen, blendingRanges: blendingRanges(splitRange)};
    assert.equal(psdLayout.planLayout(await layout([pixel('back'), split])).isolate, true);
    assert.equal(psdLayout.planLayout(await layout([split])).isolate, false);
  } finally { await fs.rm(folder, {recursive: true, force: true}); }
}

async function checkLayerLayout() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-psd-layout-'));
  try {
    const pixels = {width: 4, height: 3, data: new Uint8ClampedArray(48).fill(128)};
    const pixel = (name, extra) => ({name, imageData: pixels, ...extra});
    const mask = {top: 1, left: 2, imageData: pixels, defaultColor: 0};
    const group = (name, children, extra) => ({name, blendMode: 'pass through', children, ...extra});
    const base = group('同名', [pixel('混合', {blendMode: 'screen'})], {
      mask: {...mask, userMaskDensity: 0.6}, realMask: {...mask, defaultColor: 255},
    });
    const normal = group('同名', [pixel('a'), pixel('b', {effects: {innerShadow: [
      {enabled: true, blendMode: 'multiply', color: {r: 0, g: 0, b: 0}},
    ]}})], {mask});
    const original = Buffer.from(writePsd({width: 8, height: 7, children: [
      normal, pixel('pixel-base'), pixel('ordinary clip', {clipping: true}),
      base, pixel('复用', {clipping: true}), pixel('复用', {clipping: true}),
      group('禁用', [pixel('内')], {mask: {...mask, disabled: true}}),
    ]}));
    const file = path.join(folder, 'source.psd');
    await fs.writeFile(file, original);
    const layout = await psdLayout.readLayout(file), plan = psdLayout.planLayout(layout);
    assert.deepEqual(plan.stacks.map(s => s.base), [[[2, '同名']]]);
    assert.deepEqual(plan.stacks[0].top, [[[2, '复用']], [[3, '复用']]]);
    assert.deepEqual(plan.masks.map(m => [m.original, m.independent]),
      [[[[2, '同名']], false], [[[4, '同名']], true]]);
    assert.ok(plan.masks[1].node.children.find(node => node.name === 'b').styles);
    const donor = await psdLayout.writeDonor(file, folder, plan.offsets);
    const changed = await fs.readFile(donor);
    assert.deepEqual([...changed.keys()].filter(i => changed[i] !== original[i]), [...plan.offsets].sort((a, b) => a - b));
    assert.ok(plan.offsets.every(i => original[i] === 1 && changed[i] === 0));
    assert.equal(psdLayout.planLayout(await psdLayout.readLayout(donor)).stacks.length, 0);
    const sheet = path.join(folder, 'masks.psd');
    await psdLayout.writeMasks(file, sheet, layout, plan.masks);
    const layerData = await psdLayout.readLayout(sheet), bytes = await fs.readFile(sheet);
    assert.ok(plan.masks[0].node.channels.some(c => c.id === -3));
    for (const {node} of plan.masks) {
      const plane = layerData.roots.find(l => l.name === 'M' + node.index);
      assert.deepEqual(plane.mask, node.channels.some(c => c.id === -3)
        ? Buffer.concat([node.mask.subarray(0, 18), node.mask.subarray(36)]) : node.mask);
      assert.ok(plane.channels.every(c => c.id !== -3));
      const out = plane.channels.find(c => c.id === -2), src = node.channels.find(c => c.id === -2);
      assert.deepEqual(bytes.subarray(out.at, out.at + out.len), original.subarray(src.at, src.at + src.len));
    }
    assert.deepEqual(await fs.readFile(file), original);
    // When Photoshop's -2 plane already includes the vector mask, AE needs
    // the real (-3) user channel and its own bounds, density and enabled flag.
    const dual = plan.masks[0].node;
    dual.mask[17] |= 8;
    const dualSheet = path.join(folder, 'real-mask.psd');
    await psdLayout.writeMasks(file, dualSheet, layout, [plan.masks[0]]);
    const realMask = (await psdLayout.readLayout(dualSheet)).roots[0];
    assert.deepEqual(realMask.mask.subarray(0, 16), dual.mask.subarray(20, 36));
    assert.equal(realMask.mask[16], dual.mask[19]);
    assert.deepEqual(realMask.mask.subarray(18), dual.mask.subarray(36));
    const realSource = dual.channels.find(c => c.id === -3), realOutput = realMask.channels.find(c => c.id === -2);
    assert.deepEqual((await fs.readFile(dualSheet)).subarray(realOutput.at, realOutput.at + realOutput.len),
      original.subarray(realSource.at, realSource.at + realSource.len));
    dual.mask[18] |= 2;
    assert.equal(psdLayout.planLayout(layout).masks.length, 1);
    const mixed = Buffer.from(writePsd({width: 8, height: 7, children: [
      pixel('背景'), pixel('底', {blendingRanges: {compositeGrayBlendSource: [0, 200, 255, 255],
        compositeGraphBlendDestinationRange: [0, 0, 255, 255], ranges: []}}),
      pixel('下剪贴', {clipping: true}), group('剪贴组', [pixel('内部')], {clipping: true}),
      pixel('上剪贴', {clipping: true}),
    ]}));
    await fs.writeFile(file, mixed);
    const mixedPlan = psdLayout.planLayout(await psdLayout.readLayout(file));
    const stack = mixedPlan.stacks[0];
    assert.equal(stack.unwrap, 1);
    assert.deepEqual(stack.present, [null, [[1, '剪贴组']], [[2, '底'], [1, '下剪贴']]]);
    assert.deepEqual(stack.gray, [0, 200, 255, 255]);
    const partial = psdLayout.planLayout(await psdLayout.readLayout(file), [
      {name: '底', clipping: [{name: '上剪贴'}, {name: '剪贴组', group: true}, {name: '下剪贴'}, {name: '底'}]},
      {name: '背景', selected: true},
    ]);
    assert.deepEqual(partial.stacks, []);
    assert.deepEqual(partial.offsets, []);
    assert.deepEqual(partial.selection, [{name: '背景', selected: true, index: 3}]);
    const pixelBase = psdLayout.planLayout(await psdLayout.readLayout(file), [
      {name: '底', clipping: [{name: '上剪贴'}, {name: '剪贴组', group: true}, {name: '下剪贴'}, {name: '底', selected: true}]},
      {name: '背景'},
    ]);
    assert.equal(pixelBase.stacks[0].unwrap, 1);
    assert.ok(pixelBase.offsets.length);
    const grouped = Buffer.from(writePsd({width: 8, height: 7, children: [
      pixel('下方'), group('底组', [pixel('内部')], {mask}), group('剪贴组', [pixel('上方')], {clipping: true}),
    ]}));
    await fs.writeFile(file, grouped);
    const groupedLayout = await psdLayout.readLayout(file);
    const groupStack = psdLayout.planLayout(groupedLayout);
    assert.equal(groupStack.stacks.length, 1);
    assert.deepEqual(groupStack.offsets, []);
    const baseSelection = psdLayout.planLayout(groupedLayout, [
      {name: '底组', clipping: [{name: '剪贴组', group: true}, {name: '底组', group: true,
        children: [{name: '内部', selected: true}]}]}, {name: '下方', selected: true},
    ]);
    assert.deepEqual(baseSelection.offsets, []);
    assert.deepEqual(baseSelection.stacks, []);
    assert.deepEqual(baseSelection.masks.map(m => m.original), [[[2, '底组']]]);
    assert.deepEqual(baseSelection.selection, [
      {name: '底组', group: true, index: 2, children: [{name: '内部', selected: true, index: 1}]},
      {name: '下方', selected: true, index: 3},
    ]);
    // The last four bytes can be the only non-default range in the record.
    const blue = {sourceRange: defaultRange, destRange: splitRange};
    const red = {sourceRange: splitRange, destRange: defaultRange};
    const both = blendingRanges(splitRange, splitRange, [red, blue]);
    await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
      pixel('背景'), pixel('底', {blendingRanges: both, blendClippendElements: false}),
      pixel('剪贴', {clipping: true}), group('组', [pixel('叠底', {blendMode: 'multiply'}),
        pixel('滤色', {blendMode: 'screen'})], {blendingRanges: both}),
    ]}, {noBackground: true})));
    const dualRanges = await psdLayout.readLayout(file), prepared = psdLayout.planLayout(dualRanges);
    const [folderRange, clipsRange] = prepared.ranges;
    assert.equal(folderRange.destination, true);
    assert.deepEqual(folderRange.blends.map(l => l.mode), ['scrn', 'mul ']);
    assert.equal(clipsRange.composite, true);
    const rangeFile = path.join(folder, 'ranges.psd');
    await psdLayout.writeMasks(file, rangeFile, dualRanges, [], prepared.carriers);
    const support = (await psdLayout.readLayout(rangeFile)).roots;
    const slider = name => support.find(l => l.name === name);
    assert.equal(support.length, 3);
    assert.deepEqual(slider(folderRange.key).rangeBytes, dualRanges.roots[0].rangeBytes);
    const [sourceOnly, belowOnly] = clipsRange.pair.map(slider);
    assert.ok(sourceOnly.hasSource && !sourceOnly.hasUnder && sourceOnly.channelRanges);
    assert.ok(belowOnly.hasSource && !belowOnly.hasUnder && belowOnly.channelRanges);
    assert.deepEqual([...belowOnly.rangeBytes.subarray(8, 12)], defaultRange);
    assert.deepEqual([...belowOnly.rangeBytes.subarray(16, 20)], splitRange);
    const subset = psdLayout.planLayout(dualRanges, [
      {name: '组', selected: true, group: true}, {name: '底'}, {name: '背景'},
    ]);
    assert.equal(subset.ranges[0].destination, false);
    assert.deepEqual(subset.carriers[0].bytes, sourceOnly.rangeBytes);
    dualRanges.roots[0].children[0].hidden = true;
    dualRanges.roots[0].children[1].blend = 'norm';
    assert.ok(!psdLayout.planLayout(dualRanges).ranges[0].pass);
    dualRanges.roots[0].vectorMask = true;
    const parent = psdLayout.planLayout(dualRanges, [
      {name: '组', group: true, children: [{name: '滤色'}, {name: '叠底', selected: true}]},
      {name: '底'}, {name: '背景'},
    ]);
    assert.equal(parent.selection[0].keepGroup, true);
    // A base with both grouping options off applies its own range before
    // the clips, and the underlying range and user mask to the result.
    const independent = Buffer.from(writePsd({width: 8, height: 7, children: [
      pixel('下方'), pixel('基底', {left: 1, top: 2, mask, blendingRanges: both,
        transparencyShapesLayer: false, blendClippendElements: false, opacity: .65}),
      pixel('剪贴', {clipping: true, blendMode: 'screen'}),
    ]}, {noBackground: true}));
    await fs.writeFile(file, independent);
    const flatLayout = await psdLayout.readLayout(file), flatPlan = psdLayout.planLayout(flatLayout);
    const flat = flatPlan.ranges[0], rawBase = flatLayout.roots[1];
    assert.ok(rawBase.ignoreTransparency && flat.flat && flat.unclipped && flat.combined && flat.masked);
    assert.deepEqual(rawBase.bounds, [1, 2, 5, 5]);
    const sheets = await psdLayout.writeMasks(file, rangeFile, flatLayout, [], flatPlan.carriers);
    const plates = (await psdLayout.readLayout(rangeFile)).roots;
    const plate = key => plates.find(node => node.name === key);
    assert.deepEqual(plate(flat.input).rangeBytes, sourceOnly.rangeBytes);
    assert.deepEqual(plate(flat.gate).rangeBytes, belowOnly.rangeBytes);
    assert.deepEqual(plate(flat.key).mask, rawBase.mask);
    const alpha = plate(flat.alpha);
    assert.deepEqual([0, 4, 8, 12].map(at => alpha.mask.readInt32BE(at)), [2, 1, 5, 5]);
    const channelBytes = (layer, bytes, id) => {
      const {at, len} = layer.channels.find(c => c.id === id);
      return bytes.subarray(at, at + len);
    };
    assert.deepEqual(channelBytes(alpha, sheets, -2), channelBytes(rawBase, independent, -1));
    const stackOnly = [{name: '基底', clipping: [{name: '剪贴', selected: true},
      {name: '基底', selected: true}]}, {name: '下方'}];
    assert.equal(psdLayout.planLayout(flatLayout, stackOnly).ranges[0].gate, undefined);
    stackOnly[0].clipping[0].selected = false;
    assert.ok(!psdLayout.planLayout(flatLayout, stackOnly).ranges.some(r => r.unclipped));
    // A masked styled layer must evaluate source RGB before the style plate,
    // then read destination RGB only from a complete Photoshop backdrop.
    const shadow = {dropShadow: [{enabled: true, blendMode: 'multiply', color: {r: 0, g: 0, b: 0}}]};
    const styled = {mask, effects: shadow, transparencyShapesLayer: false};
    await fs.writeFile(file, Buffer.from(writePsd({width: 8, height: 7, children: [
      pixel('under'), pixel('single', {...styled, blendingRanges: both}),
      group('outer', [pixel('content')], {...styled, blendMode: 'normal'}),
    ]}, {noBackground: true})));
    const styledLayout = await psdLayout.readLayout(file);
    const styledPlan = psdLayout.planLayout(styledLayout);
    assert.ok(styledPlan.ranges[0].outer && styledPlan.ranges[0].bounds);
    assert.ok(styledPlan.ranges[1].dual && styledPlan.ranges[1].destination);
    assert.equal(psdLayout.planLayout(styledLayout, [
      {name: 'outer', group: true}, {name: 'single', selected: true}, {name: 'under'},
    ]).ranges[0].dual, undefined);
    const passWrapper = group('穿透', [pixel('滤色', {blendMode: 'screen'})], {opacity: .6, mask});
    await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
      pixel('底图'), group('组', [pixel('底'), passWrapper], {blendingRanges: both}),
    ]}, {noBackground: true})));
    const wrapped = await psdLayout.readLayout(file);
    assert.equal(psdLayout.planLayout(wrapped).ranges[0].blends[0].through, 1);
    const wrapper = wrapped.roots[0].children[0];
    wrapper.children.push({...wrapper.children[0]});
    assert.equal(psdLayout.planLayout(wrapped).ranges[0].blends, undefined,
      'a multi-layer pass-through wrapper cannot be treated as a single blend');
    const values = [blendingRanges(), blendingRanges(splitRange), blendingRanges(defaultRange, splitRange),
      blendingRanges(defaultRange, defaultRange, [blue])];
    for (const [i, ranges] of values.entries()) {
      await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
        pixel('base', {blendingRanges: ranges, blendClippendElements: i !== 2}), pixel('clip', {clipping: true}),
      ]}, {noBackground: true})));
      const data = await psdLayout.readLayout(file);
      const plan = psdLayout.planLayout(data, [{name: 'base', clipping: [{name: 'clip'}, {name: 'base', selected: true}]}]);
      assert.equal(plan.ranges.length, Number(i !== 0));
      assert.equal(!!plan.selection[0].keepBaseOptions, i !== 0);
      if (i) {
        assert.equal(plan.ranges[0].native, true);
        assert.equal(!!plan.ranges[0].separate, i === 2);
        assert.deepEqual(plan.ranges[0].gray, i === 1 ? splitRange : undefined);
      }
    }
    const rangedFolder = group('folder', [pixel('content')], {
      blendMode: 'normal', blendingRanges: blendingRanges(defaultRange, splitRange),
    });
    const below = pixel('lower');
    await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [below, rangedFolder]})));
    const folderLayout = await psdLayout.readLayout(file);
    assert.deepEqual(psdLayout.planLayout(folderLayout).ranges[0].under, splitRange);
    assert.equal(psdLayout.planLayout(folderLayout, [
      {name: 'folder', group: true, selected: true}, {name: 'lower'},
    ]).ranges.length, 0, 'an unselected backdrop must not become a matte');
    folderLayout.roots.push({...folderLayout.roots[1]});
    assert.deepEqual(psdLayout.planLayout(folderLayout).ranges[0].under, splitRange);
    assert.equal(psdLayout.planLayout(folderLayout, [
      {name: 'folder', group: true, selected: true}, {name: 'lower', selected: true}, {name: 'lower'},
    ]).ranges.length, 0, 'do not sample only one layer of a partially selected backdrop');
    const cutout = pixel('hole', {knockout: true, fillOpacity: .4});
    await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
      pixel('plain'), cutout, {...cutout, name: 'styled', effects: {dropShadow: [{enabled: true}]}},
      group('isolated', [pixel('under'), cutout]), group('dependent', [pixel('screen', {blendMode: 'screen'}), cutout]),
    ]}, {noBackground: true})));
    const holes = psdLayout.planLayout(await psdLayout.readLayout(file));
    assert.deepEqual(holes.knockouts, [
      {path: [[2, 'isolated'], [1, 'hole']], isolate: true},
      {path: [[4, 'hole']], isolate: false},
    ]);
    const background = {...pixels, data: new Uint8ClampedArray(48).fill(255)};
    await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
      {name: 'Background', imageData: background}, cutout,
    ]})));
    assert.deepEqual(psdLayout.planLayout(await psdLayout.readLayout(file)).knockouts, []);
    const clipping = pixel('clip', {clipping: true, blendMode: 'screen'});
    const clipped = [pixel('base'), clipping];
    await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: clipped}, {noBackground: true})));
    const plain = await psdLayout.readLayout(file);
    assert.deepEqual(psdLayout.planLayout(plain).ranges, [{path: [[1, 'base']], coverage: true, isolate: false}]);
    for (const pick of [0, 1]) {
      const clipping = ['clip', 'base'].map((name, i) => ({name, selected: pick === i}));
      assert.deepEqual(psdLayout.planLayout(plain, [{name: 'base', clipping}]).ranges, []);
    }
    for (const opts of [{blendMode: 'multiply'}, {channelBlendingRestrictions: [1]}]) {
      await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
        pixel('back'), pixel('base', opts), clipping,
      ]}, {noBackground: true})));
      const grouped = await psdLayout.readLayout(file);
      const range = psdLayout.planLayout(grouped).ranges[0];
      assert.ok(range.coverage && range.isolate);
      assert.deepEqual(psdLayout.planLayout(grouped, [
        {name: 'base', clipping: [{name: 'clip'}, {name: 'base', selected: true}]}, {name: 'back'},
      ]).ranges, []);
    }
    for (const opts of [{blendingRanges: blendingRanges(splitRange)}, {blendMode: 'multiply'}, {fillOpacity: .4}]) {
      await fs.writeFile(file, Buffer.from(writePsd({width: 4, height: 3, children: [
        pixel('back'), pixel('base', {...opts, blendClippendElements: false}),
        pixel('first', {clipping: true, blendMode: 'multiply'}), clipping,
      ]}, {noBackground: true})));
      const range = psdLayout.planLayout(await psdLayout.readLayout(file)).ranges[0];
      assert.ok(range.native && range.separate && range.composite);
    }
    const nestedHole = Buffer.from(writePsd({width: 4, height: 3, children: [
      {name: 'Background', imageData: background}, pixel('lower'),
      group('pass', [pixel('inside'), cutout]),
    ]}));
    const knko = nestedHole.indexOf('8BIMknko');
    assert.ok(knko > 0);
    nestedHole[knko + 12] = 2;
    await fs.writeFile(file, nestedHole);
    const deep = await psdLayout.readLayout(file);
    assert.deepEqual(psdLayout.planLayout(deep).knockouts, [
      {path: [[1, 'pass'], [1, 'hole']], isolate: false, pass: true, background: true},
    ]);
    deep.roots[0].blend = 'norm';
    assert.deepEqual(psdLayout.planLayout(deep).knockouts, [
      {path: [[1, 'pass'], [1, 'hole']], isolate: false},
    ]);
    // PSB stores 64-bit channel sizes and 32-bit PackBits row lengths.
    // Check the pixels in the auxiliary 8-bit PSD, not just its path.
    const nestedFile = path.join(folder, 'embedded.psb');
    await fs.writeFile(nestedFile, Buffer.from(writePsd({width: 8, height: 7, children: [
      pixel('lower'), group('folder', [pixel('inner')], {
        blendMode: 'normal', mask, blendingRanges: blendingRanges(defaultRange, splitRange),
      }), ...clipped,
    ]}, {psb: true, noBackground: true})));
    const embedded = await psdLayout.readLayout(nestedFile, false, true);
    const inner = psdLayout.planLayout(embedded);
    assert.equal(embedded.psb, true);
    assert.equal(inner.ranges[0].coverage, true);
    assert.deepEqual(inner.ranges[1].under, splitRange);
    assert.equal(inner.masks.length, 1);
    await psdLayout.writeMasks(nestedFile, sheet, embedded, inner.masks);
    const plane = readPsd(await fs.readFile(sheet), {useImageData: true, skipCompositeImageData: true}).children[0];
    assert.equal(plane.mask.imageData.width, 4);
    assert.equal(plane.mask.imageData.height, 3);
    assert.ok(plane.mask.imageData.data.every((v, i) => i % 4 === 3 || v === 128));
    const raw = Buffer.alloc(18), descriptor = Buffer.alloc(20);
    descriptor.writeInt32BE(1, 8);
    descriptor.writeInt32BE(4, 12);
    for (let i = 0; i < 4; i++) raw.writeFloatBE(i / 3, 2 + i * 4);
    await fs.writeFile(file, raw);
    await psdLayout.writeMasks(file, sheet, {width: 4, height: 1, depth: 32}, [
      {node: {index: 7, mask: descriptor, channels: [{id: -2, at: 0, len: raw.length}]}},
    ]);
    const hdr = await psdLayout.readLayout(sheet), data = await fs.readFile(sheet);
    const channel = hdr.roots[0].channels.find(c => c.id === -2);
    assert.equal(hdr.depth, 16);
    assert.deepEqual(require('node:zlib').inflateSync(data.subarray(channel.at + 2, channel.at + channel.len)),
      Buffer.from([0, 0, 85, 85, 170, 170, 255, 255]));
  } finally { await fs.rm(folder, {recursive: true, force: true}); }
}

async function checkSelection() {
  const leaf = id => ({id, kind: 'pixel'});
  const group = (id, layers) => ({id, kind: 'group', layers});
  const nested = group(12, [leaf(13), leaf(14)]);
  const outer = group(10, [leaf(11), nested, leaf(15)]);
  const document = {layers: [leaf(1), outer, {...leaf(21), isClippingMask: true}, leaf(22)]};
  async function stage(ids) {
    const parents = new Map();
    function copy(items) {
      const layers = items.map(item => ({id: item.id, allLocked: true, layers: copy(item.layers || []), delete() {
        assert.equal(this.allLocked, false);
        layers.splice(layers.indexOf(this), 1);
      }}));
      for (const layer of layers) parents.set(layer, layers);
      return layers;
    }
    const layers = copy(document.layers);
    await isolateCopy(layers, selectionTree(document, ids), {
      moveBefore(layer, anchor) {
        assert.equal(layer.allLocked, false);
        const old = parents.get(layer);
        const target = parents.get(anchor);
        old.splice(old.indexOf(layer), 1);
        target.splice(target.indexOf(anchor), 0, layer);
      },
      remove: layer => layer.delete(),
    });
    assert.ok(layers.every(layer => layer.allLocked));
    function stack(items) { return items.map(item => item.layers.length ? [item.id, stack(item.layers)] : item.id); }
    return stack(layers);
  }
  assert.deepEqual(await stage([13]), [13]);
  assert.deepEqual(await stage([12]), [[12, [13, 14]]]);
  assert.deepEqual(await stage([10, 13]), [[10, [11, [12, [13, 14]], 15]]]);
  assert.deepEqual(await stage([21, 15, 13, 11]), [11, 13, 15, 21]);
  nested.masked = true;
  assert.deepEqual(await stage([13, 15]), [[12, [13]], 15]);
  outer.masked = true;
  assert.deepEqual(await stage([13, 15, 1]), [1, [10, [[12, [13]], 15]]]);
  assert.deepEqual(await stage([12]), [[10, [[12, [13, 14]]]]]);
  assert.deepEqual(await stage([10]), [[10, [11, [12, [13, 14]], 15]]]);
}

async function checkBulkSelection() {
  const record = (layerID, name, section, properties) =>
    ({layerID, name, layerSection: {_value: 'layerSection' + section}, ...properties});
  const records = [
    record(1, 'Background', 'Content', {background: true}),
    record(2, '</Layer group>', 'End'), record(3, '</Layer group>', 'End'),
    record(4, '同名', 'Content'), record(5, '同名', 'Content', {group: true}),
    record(6, '内组', 'Start', {hasVectorMask: true}),
    record(7, '外组', 'Start', {hasUserMask: true, userMaskEnabled: false}), record(8, '顶层', 'Content'),
  ];
  let calls = 0;
  const photoshop = {action: {async batchPlay([command]) {
    calls++;
    assert.equal(command._obj, 'multiGet');
    assert.equal(command._target._ref[0]._id, 9);
    const range = command.extendedReference[1];
    assert.equal(range.count, -1);
    return [{list: range.index === 0 ? records : records.slice(1)}];
  }}};
  const {readLayerTree} = await loadUxpModule('layerActions.js', {photoshop});
  for (const backgroundLayer of [null, {id: 1}]) {
    const doc = {id: 9, backgroundLayer, get layers() { throw Error('per-layer host access'); }};
    const snapshot = await readLayerTree(doc);
    assert.equal(snapshot.layers[1].masked, undefined);
    assert.equal(snapshot.layers[1].layers[0].masked, true);
    assert.deepEqual(linkedSelection(snapshot, [5, 1]), [
      {name: '顶层'}, {name: '外组', group: true, children: [
        {name: '内组', group: true, children: [
          {name: '同名', background: undefined, clipping: [{name: '同名', selected: true}, {name: '同名'}]},
        ]},
      ]}, ...(backgroundLayer ? [{name: 'Background', background: true, selected: true}] : []),
    ]);
    assert.equal(snapshot.layers.map(layer => layer.id).join(','), backgroundLayer ? '8,7,1' : '8,7');
  }
  assert.equal(calls, 2);
}

async function checkLinkedLayers() {
  class CompItem {
    constructor(id, layers) {
      this.id = id;
      this.layers = layers;
      this.selectedLayers = [];
      for (const layer of layers) layer.comp = this;
    }
    get numLayers() { return this.layers.length; }
    layer(index) { return this.layers[index - 1]; }
  }
  class Layer {
    constructor(name, source, preserveTransparency = false) {
      Object.assign(this, {name, source, preserveTransparency});
    }
    get index() { return this.comp.layers.indexOf(this) + 1; }
    remove() { this.comp.layers.splice(this.index - 1, 1); }
    moveToBeginning() { this.remove(); this.comp.layers.unshift(this); }
    copyToComp(comp) {
      const copy = new Layer(this.name, this.source, this.preserveTransparency);
      copy.comp = comp;
      comp.layers.unshift(copy);
    }
  }
  const file = {name: '原 PSD'}, other = {name: '同名但未选中'};
  const group = new CompItem(2, [new Layer('同名', other), new Layer('同名', file)]);
  const clip = new CompItem(3, [new Layer('剪贴', file, true), new Layer('底层', other)]);
  const root = new CompItem(1, [
    new Layer('顶层', file), new Layer('底层', clip), new Layer('组', group), new Layer('背景', other),
  ]);
  const document = {layers: [
    {id: 1, name: '顶层'}, {id: 2, name: '剪贴', isClippingMask: true}, {id: 3, name: '底层'},
    {id: 4, name: '组', kind: 'group', layers: [{id: 5, name: '同名'}, {id: 6, name: '同名'}]},
    {id: 7, name: 'Background', isBackgroundLayer: true},
  ]};
  const vmContext = vm.createContext({CompItem});
  vm.runInContext(await fs.readFile(path.resolve(__dirname, '../host/photoshop/sourceLinks.jsx'), 'utf8'), vmContext);
  const layout = linkedSelection(document, [1, 2, 6]);
  vmContext.F2APhotoshopSourceLinks.retain(root, layout);
  assert.deepEqual(root.layers.map(layer => layer.name), ['顶层', '剪贴', '同名']);
  assert.ok(root.layers.every(layer => layer.source === file));
  assert.equal(root.layer(2).preserveTransparency, false);
  const masked = new Layer('组', group);
  const parent = new CompItem(5, [masked, new Layer('背景', other)]);
  vmContext.F2APhotoshopSourceLinks.retain(parent, [{...layout[2], keepGroup: true}]);
  assert.deepEqual(parent.layers, [masked]);
  assert.equal(group.numLayers, 1);
  assert.equal(group.layer(1).source, file);
  const wanted = new Layer('只发送这层', file);
  const skipped = new CompItem(6, [new Layer('未选组的内容', other)]);
  const separate = new CompItem(7, [new Layer('AE 生成的其他名字', skipped), wanted]);
  vmContext.F2APhotoshopSourceLinks.retain(separate, [
    {name: 'PS 的未选组', group: true}, {name: wanted.name, selected: true},
  ]);
  assert.deepEqual(separate.layers, [wanted]);
  const innerBase = new Layer('底层', file);
  const stack = new CompItem(8, [new Layer('剪贴', other, true), innerBase]);
  const wrapper = new Layer('底层', stack), onlyBase = new CompItem(9, [wrapper]);
  vmContext.F2APhotoshopSourceLinks.retain(onlyBase, [
    {name: '底层', keepBaseOptions: true, clipping: [{name: '剪贴'}, {name: '底层', selected: true}]},
  ]);
  assert.deepEqual(onlyBase.layers, [wrapper]);
  assert.deepEqual(stack.layers, [innerBase]);
}

async function checkDistributedMasks() {
  let next = 1;
  class CompItem {
    constructor() {
      this.id = next++;
      this.stack = [];
      this.layers = {add: (source) => {
        const layer = {id: next++, source, containingComp: this, enabled: true, property: () => null,
          get index() { return this.containingComp.stack.indexOf(this) + 1; },
          collapseTransformation: source instanceof CompItem, blendingMode: 'normal',
          setTrackMatte(matte, mode) { this.matte = matte; this.mode = mode; },
          moveAfter: target => { this.stack.splice(this.stack.indexOf(layer), 1); this.stack.splice(target.index, 0, layer); },
          moveToEnd: () => { this.stack.splice(this.stack.indexOf(layer), 1); this.stack.push(layer); }};
        this.stack.unshift(layer);
        return layer;
      }};
    }
    get numLayers() { return this.stack.length; }
    layer(i) { return this.stack[i - 1]; }
  }
  const ctx = vm.createContext({CompItem, isValid: layer => !layer.removed,
    TrackMatteType: {ALPHA: 'alpha'}, BlendingMode: {NORMAL: 'normal', STENCIL_ALPHA: 'stencil'}});
  vm.runInContext(await fs.readFile(path.resolve(__dirname, '../host/photoshop/layerLayout.jsx'), 'utf8'), ctx);
  const root = new CompItem(), mix = new CompItem(), plain = new CompItem();
  const background = root.layers.add({id: next++});
  const pass = root.layers.add(mix), isolated = root.layers.add(plain);
  const screen = mix.layers.add({id: next++}), shape = mix.layers.add(null);
  screen.blendingMode = 'screen';
  const lower = plain.layers.add({id: next++}), upper = plain.layers.add({id: next++});
  const mask = {id: next++, name: '蒙版'};
  function shadow(color) {
    const effect = key => ({value: key === 'innerShadow/mode2' ? 5 : color});
    Object.assign(effect, {matchName: 'innerShadow/enabled', enabled: true});
    return Object.assign(() => effect, {enabled: true, numProperties: 1});
  }
  upper.property = () => shadow([0, 0, 0, 1]);
  shape.property = () => shadow([0.5, 0.2, 0, 1]);
  pass.name = '彩色阴影'; isolated.name = '黑色阴影';
  const spec = {stacks: [], masks: [isolated, pass].map((layer, i) =>
    ({path: [[i + 1, layer.name]], independent: true}))};
  const state = ctx.F2APhotoshopLayout.prepare(root, spec);
  state.groups = {[mix.id]: mask, [plain.id]: mask};
  ctx.F2APhotoshopLayout.capture(root, state);
  assert.equal(ctx.F2APhotoshopLayout.apply(root, state), 3);
  assert.equal(pass.collapseTransformation, true);
  assert.equal(pass.matte, undefined);
  assert.equal(screen.blendingMode, 'screen');
  assert.equal(screen.matte, shape.matte);
  assert.equal(screen.matte.source, mask);
  assert.equal(screen.matte.enabled, false);
  assert.equal(screen.mode, 'alpha');
  assert.equal(background.matte, undefined);
  assert.equal(isolated.collapseTransformation, false);
  assert.equal(plain.layer(1).blendingMode, 'stencil');
  assert.equal(plain.layer(1).source, mask);
  assert.equal(upper.matte, undefined);
  assert.equal(lower.matte, undefined);

  const solo = new CompItem(), extracted = solo.layers.add(upper.source);
  solo.layers.precompose = ([index]) => {
    assert.equal(solo.layer(index), extracted);
    solo.stack.splice(index - 1, 1);
    const inner = new CompItem();
    inner.stack.push(extracted);
    extracted.containingComp = inner;
    solo.layers.add(inner).collapseTransformation = false;
    return inner;
  };
  assert.equal(ctx.F2APhotoshopLayout.apply(solo, state), 1);
  assert.equal(solo.layer(1).source.layer(1), extracted);
  assert.equal(solo.layer(1).matte.source, mask);
  assert.equal(extracted.matte, undefined);

  // The visible layer must retain the PSD's blend data. All four channels
  // sample the live clipping precomp, even after copying to another comp.
  ctx.FootageItem = class FootageItem {};
  const from = new CompItem(), stack = new CompItem(), psd = new ctx.FootageItem();
  psd.id = next++;
  const base = stack.layers.add(psd);
  base.anchorPoint = base.position = {value: [128, 8]};
  base.property = () => ({numProperties: 1}); // already masked
  stack.layers.add({id: next++});
  const wrapper = from.layers.add(stack);
  wrapper.name = 'texture';
  wrapper.collapseTransformation = false;
  wrapper.anchorPoint = {value: [128, 8], setValue(v) { this.value = v; }};
  wrapper.replaceSource = src => { wrapper.source = src; };
  const channels = [], destination = [];
  const effect = (bound) => i => ({setValue(index) { bound.push([i, index]); }});
  wrapper.property = () => ({addProperty(name) {
    assert.equal(name, 'ADBE Set Channels');
    return Object.assign(effect(channels), {propertyIndex: 1});
  }});
  const layout = ctx.F2APhotoshopLayout;
  const refs = layout.prepare(from, {stacks: [], masks: [], ranges: [{path: [[1, 'texture']], native: true}]});
  layout.capture(from, refs);
  layout.apply(from, refs);
  assert.equal(wrapper.source, psd);
  assert.equal(from.layer(2).source, stack);
  assert.equal(from.layer(2).enabled, false);
  assert.deepEqual(channels, [[1, 2], [3, 2], [5, 2], [7, 2]]);
  refs.channelInputs.push({layer: {removed: true}});
  layout.restoreChannelInputs(refs, from, {layer: () => ({property: () => () => effect(destination)})});
  assert.deepEqual(destination, channels);
  refs.channelInputs[0].alpha = {index: 3};
  destination.length = 0;
  layout.restoreChannelInputs(refs, from, {layer: () => ({property: () => () => effect(destination)})});
  assert.deepEqual(destination, [[1, 2], [3, 2], [5, 2], [7, 3]]);
}

async function checkPanelSend() {
  const source = await fs.readFile(path.resolve(__dirname, '../photoshop/uxp/main.js'), 'utf8');
  const {localDocumentPath, link} = await loadUxpModule('transfer.js', {
    photoshop: {}, uxp: {}, './selection.js': {linkedSelection}, './blendNames.js': blendNames,
    './groupMasks.js': {}, './vectorLayers.js': {},
    './layerActions.js': {readLayerTree: async doc => doc},
  });
  const receiver = {id: 0, name: '', token: 'scene', canTargetComp: true, canConvertShapes: true, canPreserveGroupMasks: true};
  const posts = [], sourcePosts = [], stagedPosts = [];
  let stagingError;
  let current;
  let copies = 0;
  let aeOffline = false;
  let blendCalls = 0;
  let clearBlendCalls = 0;
  const controls = {};
  for (const id of ['send', 'mark-blends', 'clear-blends', 'target', 'selection', 'result', 'layer-size-field', 'convert-shapes', 'expand-smart-objects', 'preserve-smart-skew']) {
    controls[id] = {
      addEventListener(event, handler) { this[event] = handler; },
      setAttribute(name) { this[name] = true; },
      removeAttribute(name) { this[name] = false; },
    };
  }
  const [uxpHtml, cepHtml] = await Promise.all(['uxp', 'cep'].map(host =>
    fs.readFile(path.resolve(__dirname, '../photoshop', host, 'index.html'), 'utf8')));
  function radios(html, group) {
    const inputs = html.matchAll(/<input type="radio" name="([^"]+)" value="([^"]+)"([^>]*)>([^<]+)/g);
    return Array.from(inputs).filter(([, name]) => name === group)
      .map(([, , value, attributes, label]) => ({value, checked: /\bchecked\b/.test(attributes), label}));
  }
  const destinations = radios(uxpHtml, 'destination'), sizes = radios(uxpHtml, 'layer-size');
  assert.deepEqual(destinations, radios(cepHtml, 'destination'));
  assert.deepEqual(sizes, radios(cepHtml, 'size'));
  assert.deepEqual(destinations.map(option => option.label), ['新建合成', '当前合成', '项目面板']);
  assert.deepEqual(sizes.map(option => option.label), ['画布大小', '保留图层大小']);
  const allRadios = [...destinations, ...sizes];
  assert.deepEqual(allRadios.filter(option => option.checked).map(option => option.value), ['new', 'COMP']);
  for (const html of [uxpHtml, cepHtml]) {
    assert.doesNotMatch(html, /link-source|链接原\s*PSD/);
    assert.doesNotMatch(html, /sub-check/);
    assert.match(html, /id="preserve-smart-skew"/);
    assert.match(html, /保留斜切变换/);
    assert.match(html, /id="mark-blends"/);
    assert.match(html, /标注叠加模式/);
    assert.match(html, /id="clear-blends"/);
    assert.match(html, /清除叠加标注/);
    assert.match(html, /cursor:\s*default/);
    assert.match(html, /cursor:\s*pointer/);
  }
  for (const option of allRadios) {
    option.addEventListener = function (event, handler) { this[event] = handler; };
  }
  function choose(options, value) {
    for (const option of options) option.checked = option.value === value;
    options.find(option => option.checked).change?.();
  }
  let binaryReads = 0;
  const file = {nativePath: 'C:/Temp/f2a-123.psd',
    read: async () => { binaryReads++; return new ArrayBuffer(30); }, delete: async () => {}};
  const context = vm.createContext({
    document: {
      getElementById: id => controls[id],
      querySelectorAll: selector => ({'#destination input': destinations, '#layer-size input': sizes})[selector],
    },
    require(id) {
      if (id === 'uxp') return {
        entrypoints: {setup() {}},
        storage: {formats: {binary: 'binary'}, localFileSystem: {
          getTemporaryFolder: async () => ({createFile: async () => { copies++; return file; }}),
        }},
      };
      assert.equal(id, './transfer.js');
      return {
        localDocumentPath,
        link,
        selection: () => current,
        async markBlends(state) {
          blendCalls++;
          assert.equal(state, current);
          assert.equal(controls.send.disabled, true);
          assert.equal(controls['mark-blends'].disabled, true);
          assert.equal(controls['clear-blends'].disabled, true);
          return {changed: 3, message: '已标注 3 个叠加图层'};
        },
        async clearBlends(state) {
          clearBlendCalls++;
          assert.equal(state, current);
          assert.equal(controls.send.disabled, true);
          assert.equal(controls['mark-blends'].disabled, true);
          assert.equal(controls['clear-blends'].disabled, true);
          return {changed: 2, message: '已清除 2 个叠加标注'};
        },
        async stage() {
          assert.ok([...allRadios, controls['convert-shapes'], controls['expand-smart-objects'], controls['preserve-smart-skew'], controls['mark-blends'], controls['clear-blends']].every(option => option.disabled));
          if (stagingError) throw stagingError;
          return '';
        },
      };
    },
    async fetch(url, options) {
      if (aeOffline) throw new Error('ECONNREFUSED');
      if (!options.method) return {ok: true, json: async () => receiver};
      const {pathname, searchParams: query} = new URL(url);
      if (pathname === '/photoshop/import-source') {
        assert.equal(options.headers['Content-Type'], 'application/json');
        sourcePosts.push({query, body: JSON.parse(options.body)});
        return {ok: true, json: async () => ({composition: receiver.name, expanded: 7, preserved: 25})};
      }
      if (pathname === '/photoshop/import-staged') {
        assert.equal(options.headers['Content-Type'], 'application/json');
        stagedPosts.push(JSON.parse(options.body));
      } else {
        assert.equal(pathname, '/photoshop/import');
        assert.equal(options.headers['Content-Type'], 'application/octet-stream');
      }
      posts.push(query);
      return {ok: true, json: async () => ({composition: query.has('compId') ? receiver.name : '组'})};
    },
  });
  vm.runInContext(source, context);

  await vm.runInContext('refresh()', context);
  assert.equal(controls.selection.textContent, '请选择图层或组');
  assert.equal(controls.send.disabled, true);
  await controls.send.click();
  assert.equal(posts.length, 0);
  current = {ids: [1], groupCount: 1, name: '组'};
  await vm.runInContext('refresh()', context);
  assert.equal(controls.selection.textContent, '已选 1 个组');
  assert.equal(controls.send.disabled, false);
  await controls.send.click();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].get('importAs'), 'COMP');
  assert.equal(posts[0].has('compId'), false);
  assert.equal(controls.result.textContent, '已导入「组」');

  choose(destinations, 'current');
  assert.equal(controls.send.disabled, true);
  receiver.id = 12;
  receiver.name = '当前合成';
  await vm.runInContext('refresh()', context);
  choose(sizes, 'COMP_CROPPED_LAYERS');
  assert.match(controls.target.textContent, /目标合成/);
  await controls.send.click();
  assert.equal(posts.length, 2);
  assert.equal(posts[1].get('compId'), '12');
  assert.equal(posts[1].get('importAs'), 'COMP_CROPPED_LAYERS');
  assert.match(controls.result.textContent, /已添加到/);

  choose(destinations, 'footage');
  assert.equal(controls['layer-size-field'].hidden, true);
  await controls.send.click();
  assert.equal(posts.length, 3);
  assert.equal(posts[2].get('importAs'), 'FOOTAGE');
  assert.equal(posts[2].has('compId'), false);
  choose(destinations, 'new');
  assert.equal(controls['layer-size-field'].hidden, false);
  assert.equal(sizes.find(option => option.checked).value, 'COMP_CROPPED_LAYERS');

  stagingError = 'Error: Invalid target for move.';
  await controls.send.click();
  assert.equal(controls.result.textContent, stagingError);
  assert.equal(controls.send.disabled, false);
  assert.ok([...allRadios, controls['convert-shapes']].every(option => !option.disabled));
  assert.equal(posts.length, 3);

  const document = {name: '原稿.psd', path: 'C:/Design/原稿.psd', saved: true,
    layers: [{id: 2, kind: 'pixel', name: '其他'}, {id: 1, kind: 'group', name: '组'}]};
  current.document = document;
  await vm.runInContext('refresh()', context);
  assert.equal(controls['convert-shapes'].disabled, false);

  stagingError = null;
  receiver.canLinkPsd = true;
  receiver.canExpandSmartObjects = true;
  // All three import checkboxes stay enabled at rest (never greyed out when not busy).
  assert.equal(controls['expand-smart-objects'].disabled, false);
  assert.equal(controls['preserve-smart-skew'].disabled, false);
  assert.equal(controls['convert-shapes'].disabled, false);
  controls['expand-smart-objects'].checked = true;
  await vm.runInContext('refresh()', context);
  assert.equal(controls['preserve-smart-skew'].disabled, false, 'options stay enabled at rest even if AE lacks capability');
  choose(sizes, 'COMP');
  assert.equal(controls['convert-shapes'].disabled, false, 'convert-shapes stays enabled at rest on local PSD');
  const previousCopies = copies;
  await controls.send.click();
  assert.equal(copies, previousCopies);
  assert.equal(sourcePosts.length, 1);
  assert.equal(sourcePosts[0].query.has('compId'), false);
  assert.equal(sourcePosts[0].query.get('importAs'), 'COMP');
  assert.equal(sourcePosts[0].query.get('expandSmartObjects'), '1');
  assert.equal(sourcePosts[0].query.has('preserveSkew'), false);
  assert.deepEqual(sourcePosts[0].body, {file: document.path,
    selection: [{name: '其他'}, {name: '组', group: true, selected: true}]});

  // Checking convert-shapes on a local PSD automatically switches to staged copy so shapes convert.
  controls['convert-shapes'].checked = true;
  await controls.send.click();
  assert.equal(copies, previousCopies + 1);
  assert.equal(posts.at(-1).get('convertShapes'), '1');
  assert.equal(sourcePosts.length, 1);
  controls['convert-shapes'].checked = false;

  receiver.canPreserveSmartSkew = true;
  controls['expand-smart-objects'].checked = false;
  await vm.runInContext('refresh()', context);
  assert.equal(controls['preserve-smart-skew'].disabled, false, 'skew toggle is independent of expand-smart-objects');
  controls['preserve-smart-skew'].checked = true;

  choose(destinations, 'current');
  await controls.send.click();
  assert.equal(sourcePosts.length, 2);
  assert.equal(sourcePosts[1].query.get('compId'), '12');
  assert.equal(sourcePosts[1].query.has('expandSmartObjects'), false, 'skew-only send omits expandSmartObjects');
  assert.equal(sourcePosts[1].query.get('preserveSkew'), '1');
  assert.equal(controls.result.textContent, '已添加到「当前合成」 · 已展开 7 个智能对象 · 栅格化导入 25 个');
  controls['expand-smart-objects'].checked = true;
  controls['preserve-smart-skew'].checked = false;
  document.saved = false;
  await controls.send.click();
  assert.equal(controls.result.textContent, '请先保存 PSD。');
  assert.equal(sourcePosts.length, 2);
  assert.equal(copies, previousCopies + 1);
  receiver.canLinkPsd = false; // Older AE panels still accept the staged copy.
  await vm.runInContext('refresh()', context);
  assert.equal(controls['convert-shapes'].disabled, false);
  await controls.send.click();
  assert.equal(copies, previousCopies + 2);
  assert.equal(sourcePosts.length, 2);
  assert.equal(posts.at(-1).get('sourceDocument'), document.path);

  receiver.canLinkPsd = true;
  document.cloudDocument = true;
  choose(destinations, 'new');
  assert.equal(controls['convert-shapes'].disabled, false);
  await controls.send.click();
  assert.equal(copies, previousCopies + 3);
  assert.equal(sourcePosts.length, 2);
  receiver.canCopyStagedPsd = true;
  const previousReads = binaryReads;
  await vm.runInContext('refresh()', context);
  await controls.send.click();
  assert.deepEqual(stagedPosts, [{file: file.nativePath}]);
  assert.equal(posts.at(-1).has('sourceDocument'), false);
  assert.equal(binaryReads, previousReads);
  document.cloudDocument = false;
  document.path = 'C:/Design/大画布 %20.psb';
  controls['expand-smart-objects'].checked = false;
  controls['preserve-smart-skew'].checked = true;
  await vm.runInContext('refresh()', context);
  assert.equal(controls['convert-shapes'].disabled, false);
  await controls.send.click();
  assert.equal(posts.at(-1).get('sourceDocument'), document.path, 'skew-only staged send includes sourceDocument');
  assert.equal(posts.at(-1).has('expandSmartObjects'), false);
  assert.equal(posts.at(-1).get('preserveSkew'), '1');
  controls['expand-smart-objects'].checked = true;
  controls['preserve-smart-skew'].checked = false;

  document.path = 'C:/Design/原稿.psd';
  document.saved = true;
  choose(destinations, 'footage');
  await controls.send.click();
  assert.equal(posts.at(-1).get('importAs'), 'FOOTAGE');
  assert.equal(sourcePosts.length, 2);

  // Blend tagging/clearing and option checkboxes stay enabled even when AE is disconnected.
  aeOffline = true;
  await vm.runInContext('refresh()', context);
  assert.equal(controls.send.disabled, true, 'send requires AE connection');
  assert.equal(controls['expand-smart-objects'].disabled, false);
  assert.equal(controls['preserve-smart-skew'].disabled, false);
  assert.equal(controls['convert-shapes'].disabled, false);
  assert.equal(controls['mark-blends'].disabled, false, 'mark-blends stays enabled offline');
  assert.equal(controls['clear-blends'].disabled, false, 'clear-blends stays enabled offline');
  await controls['mark-blends'].click();
  assert.equal(blendCalls, 1);
  assert.equal(controls.result.textContent, '已标注 3 个叠加图层');
  assert.equal(controls['mark-blends'].disabled, false);
  await controls['clear-blends'].click();
  assert.equal(clearBlendCalls, 1);
  assert.equal(controls.result.textContent, '已清除 2 个叠加标注');
  assert.equal(controls['clear-blends'].disabled, false);

  // With no open PS document, blend buttons are disabled while checkboxes stay enabled.
  current = null;
  await vm.runInContext('refresh()', context);
  assert.equal(controls['mark-blends'].disabled, true);
  assert.equal(controls['clear-blends'].disabled, true);
  assert.equal(controls['convert-shapes'].disabled, false);
  aeOffline = false;
}

async function checkBlendTagging() {
  // All 27 Photoshop non-default blend modes plus charID fallbacks and normal/passThrough defaults.
  const cases = [
    ['dissolve', '溶解'], ['Dslv', '溶解'],
    ['darken', '变暗'], ['multiply', '正片叠底'], ['Mltp', '正片叠底'],
    ['colorBurn', '颜色加深'], ['linearBurn', '线性加深'], ['darkerColor', '深色'],
    ['lighten', '变亮'], ['screen', '滤色'], ['Scrn', '滤色'],
    ['colorDodge', '颜色减淡'], ['linearDodge', '线性减淡'], ['lighterColor', '浅色'],
    ['overlay', '叠加'], ['softLight', '柔光'], ['SftL', '柔光'],
    ['hardLight', '强光'], ['vividLight', '亮光'], ['linearLight', '线性光'],
    ['pinLight', '点光'], ['hardMix', '实色混合'],
    ['difference', '差值'], ['exclusion', '排除'],
    ['blendSubtraction', '减去'], ['subtract', '减去'],
    ['blendDivide', '划分'], ['divide', '划分'],
    ['hue', '色相'], ['H   ', '色相'],
    ['saturation', '饱和度'], ['color', '颜色'], ['Clr ', '颜色'],
    ['luminosity', '明度'], ['Lmns', '明度'],
    ['BlendMode.LINEARDODGE', '线性减淡'],
  ];
  for (const [mode, cn] of cases) {
    assert.equal(blendNames.blendModeToCn(mode), cn, mode);
    assert.equal(blendNames.syncBlendName('光效', mode).name, '光效（' + cn + '）', mode);
  }
  assert.equal(blendNames.blendModeToCn('normal'), '');
  assert.equal(blendNames.blendModeToCn('passThrough'), '');
  assert.equal(blendNames.syncBlendName('光效（滤色）', 'softLight').name, '光效（柔光）');
  assert.equal(blendNames.syncBlendName('光效(线性减淡(添加))', 'linearDodge').name, '光效（线性减淡）');
  assert.equal(blendNames.syncBlendName('光效（滤色）（叠加）', 'normal').name, '光效');
  assert.equal(blendNames.syncBlendName('*阴影（50%）（正片叠底）', 'screen').name, '*阴影（50%）（滤色）');
  assert.equal(blendNames.syncBlendName('（柔光）', 'normal').name, '（柔光）', 'never strips name to empty');

  // End-to-end UXP transfer.markBlends: multiGet reads mode & layerLocking, unlocks outer-to-inner,
  // renames in a single suspendHistory transaction, skips background layer, and relocks inner-to-outer.
  const record = (layerID, name, section, extra) =>
    ({layerID, name, layerSection: {_value: 'layerSection' + section}, ...extra});
  const records = [
    record(1, '背景', 'Content', {background: true, mode: {_value: 'screen'}, layerLocking: {protectAll: true}}),
    record(2, '</Layer group>', 'End'),
    record(3, '</Layer group>', 'End'),
    record(4, '锁内光效', 'Content', {mode: {_value: 'linearDodge'}, layerLocking: {protectAll: true}}),
    record(5, '旧辉光（柔光）', 'Content', {mode: {_value: 'normal'}}),
    record(6, '内锁组', 'Start', {mode: {_value: 'passThrough'}, layerLocking: {protectAll: true}}),
    record(7, '外锁组（叠加）', 'Start', {mode: {_value: 'softLight'}, layerLocking: {protectAll: true}}),
    record(8, '已最新（滤色）', 'Content', {mode: {_value: 'screen'}}),
  ];
  const played = [];
  const historyEvents = [];
  let failRename = false;
  const photoshop = {
    app: {documents: []},
    action: {
      async batchPlay(commands) {
        if (commands.length === 1 && commands[0]._obj === 'multiGet') {
          assert.ok(commands[0].extendedReference[0].includes('mode'));
          assert.ok(commands[0].extendedReference[0].includes('layerLocking'));
          return [{list: records}];
        }
        played.push(commands.map(c => ({
          obj: c._obj,
          id: c._target[0]._id,
          name: c.to && c.to.name,
          lock: c.layerLocking && c.layerLocking.protectAll,
        })));
        if (failRename && commands.some(c => c._obj === 'set')) {
          return [{_obj: 'error', message: 'rename failed'}];
        }
        return commands.map(() => ({}));
      },
    },
    core: {
      async executeAsModal(fn) {
        return fn({
          hostControl: {
            async suspendHistory(opts) { historyEvents.push(['suspend', opts.documentID, opts.name]); return 77; },
            async resumeHistory(id, commit) { historyEvents.push(['resume', id, commit]); },
          },
        });
      },
    },
  };
  const layerActions = await loadUxpModule('layerActions.js', {photoshop});
  const transfer = await loadUxpModule('transfer.js', {
    photoshop, uxp: {}, './selection.js': {selectionTree, linkedSelection, isolateCopy},
    './blendNames.js': blendNames, './layerActions.js': layerActions,
    './groupMasks.js': {}, './vectorLayers.js': {},
  });
  const doc = {id: 19, backgroundLayer: {id: 1}};
  const res = await transfer.markBlends({document: doc});
  assert.equal(res.changed, 3);
  assert.equal(res.message, '已更新 3 个图层名称（标注 1、更新 1、移除 1）');
  assert.deepEqual(historyEvents, [['suspend', 19, '标注叠加模式'], ['resume', 77, true]]);
  assert.deepEqual(played, [
    // Outer locked group 7 -> inner locked group 6 -> locked child 4 (background 1 never touched)
    [
      {obj: 'applyLocking', id: 7, name: undefined, lock: false},
      {obj: 'applyLocking', id: 6, name: undefined, lock: false},
      {obj: 'applyLocking', id: 4, name: undefined, lock: false},
    ],
    [
      {obj: 'set', id: 7, name: '外锁组（柔光）', lock: undefined},
      {obj: 'set', id: 5, name: '旧辉光', lock: undefined},
      {obj: 'set', id: 4, name: '锁内光效（线性减淡）', lock: undefined},
    ],
    // Relock inner-to-outer: 4 -> 6 -> 7
    [
      {obj: 'applyLocking', id: 4, name: undefined, lock: true},
      {obj: 'applyLocking', id: 6, name: undefined, lock: true},
      {obj: 'applyLocking', id: 7, name: undefined, lock: true},
    ],
  ]);

  // Failure during rename restores locks and rolls back the history suspension.
  played.length = 0;
  historyEvents.length = 0;
  failRename = true;
  await assert.rejects(() => transfer.markBlends({document: doc}), /rename failed/);
  assert.deepEqual(historyEvents, [['suspend', 19, '标注叠加模式'], ['resume', 77, false]]);
  assert.deepEqual(played.at(-1), [
    {obj: 'applyLocking', id: 4, name: undefined, lock: true},
    {obj: 'applyLocking', id: 6, name: undefined, lock: true},
    {obj: 'applyLocking', id: 7, name: undefined, lock: true},
  ]);

  // No-op document does not open a history suspension.
  failRename = false;
  played.length = 0;
  historyEvents.length = 0;
  records.splice(0, records.length, record(8, '已最新（滤色）', 'Content', {mode: {_value: 'screen'}}));
  const noop = await transfer.markBlends({document: {id: 19, backgroundLayer: null}});
  assert.equal(noop.changed, 0);
  assert.equal(noop.message, '叠加模式标注已是最新（共 1 个）');
  assert.deepEqual(historyEvents, []);
  assert.deepEqual(played, []);

  // clearBlends removes known blend suffixes in its own suspendHistory entry, keeping bare suffixes and skipping background.
  records.splice(0, records.length,
    record(1, '背景（滤色）', 'Content', {background: true, mode: {_value: 'normal'}, layerLocking: {protectAll: true}}),
    record(2, '</Layer group>', 'End'),
    record(4, '锁内光效（线性减淡）', 'Content', {mode: {_value: 'linearDodge'}, layerLocking: {protectAll: true}}),
    record(5, '（柔光）', 'Content', {mode: {_value: 'softLight'}}),
    record(7, '外锁组（柔光）', 'Start', {mode: {_value: 'softLight'}, layerLocking: {protectAll: true}}),
  );
  const cleared = await transfer.clearBlends({document: doc});
  assert.equal(cleared.changed, 2);
  assert.equal(cleared.message, '已清除 2 个叠加标注');
  assert.deepEqual(historyEvents, [['suspend', 19, '清除叠加标注'], ['resume', 77, true]]);
  assert.deepEqual(played, [
    [{obj: 'applyLocking', id: 7, name: undefined, lock: false}, {obj: 'applyLocking', id: 4, name: undefined, lock: false}],
    [{obj: 'set', id: 7, name: '外锁组', lock: undefined}, {obj: 'set', id: 4, name: '锁内光效', lock: undefined}],
    [{obj: 'applyLocking', id: 4, name: undefined, lock: true}, {obj: 'applyLocking', id: 7, name: undefined, lock: true}],
  ]);

  // No suffixes left to clear is a no-op without history suspension.
  played.length = 0;
  historyEvents.length = 0;
  records.splice(0, records.length, record(8, '普通图层（选中态）', 'Content', {mode: {_value: 'screen'}}));
  const clearNoop = await transfer.clearBlends({document: {id: 19, backgroundLayer: null}});
  assert.equal(clearNoop.changed, 0);
  assert.equal(clearNoop.message, '当前文档没有可清除的叠加标注');
  assert.deepEqual(historyEvents, []);
  assert.deepEqual(played, []);
}

async function checkMaskFeathers() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-psd-feathers-'));
  try {
    const knots = [[10, 10], [70, 10], [70, 50], [10, 50]].map(([x, y]) => ({linked: true, points: [x, y, x, y, x, y]}));
    const pixels = {width: 4, height: 3, data: new Uint8ClampedArray(48).fill(200)};
    const maskPixels = {width: 4, height: 3, data: new Uint8ClampedArray(48).fill(255)};
    const vecShape = (name, feather, extra) => ({
      name,
      vectorFill: {type: 'color', color: {r: 255, g: 120, b: 80}},
      vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}], ...(extra && extra.vectorMask)},
      mask: feather != null ? {top: 10, left: 10, bottom: 50, right: 70, defaultColor: 0, fromVectorData: true, vectorMaskFeather: feather, ...(extra && extra.mask)} : undefined,
      ...(extra && extra.layer),
    });
    const psdBytes = Buffer.from(writePsd({
      width: 100, height: 80,
      children: [
        // Bottom -> top in ag-psd children
        vecShape('独立羽化椭圆', 40),
        vecShape('禁用矢量蒙版', 30, {vectorMask: {disable: true}}),
        // Dual pixel + vector mask (tests 36-byte realMask offset!)
        {
          name: '双蒙版羽化', left: 0, top: 0, imageData: pixels,
          mask: {top: 0, left: 0, bottom: 3, right: 4, defaultColor: 0, imageData: maskPixels, userMaskFeather: 10, vectorMaskFeather: 25},
          realMask: {top: 10, left: 10, bottom: 50, right: 70, defaultColor: 0, fromVectorData: true},
          vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]},
        },
        // Pure pixel clipping stack: base + clipped shape both with vectorMaskFeather
        vecShape('剪贴底椭圆', 150),
        vecShape('剪贴上层', 20, {layer: {clipping: true}}),
        // Group clipping stack: pixel clipped onto a group (comes from donor!)
        {name: '基底组', blendMode: 'pass through', children: [vecShape('组内羽化', 10)]},
        vecShape('组上剪贴羽化', 15, {layer: {clipping: true}}),
      ],
    }));
    const file = path.join(folder, 'feathers.psd');
    await fs.writeFile(file, psdBytes);
    const layout = await psdLayout.readLayout(file, true);
    const plan = psdLayout.planLayout(layout, null, false);
    assert.deepEqual(plan.feathers, [
      {path: [[1, '组上剪贴羽化']], feather: 39, donor: true},
      {path: [[1, '基底组'], [1, '组内羽化']], feather: 26},
      {path: [[2, '剪贴底椭圆'], [1, '剪贴上层']], feather: 52},
      {path: [[2, '剪贴底椭圆'], [2, '剪贴底椭圆']], feather: 390},
      {path: [[3, '双蒙版羽化']], feather: 65},
      {path: [[5, '独立羽化椭圆']], feather: 104},
    ]);

    // Verify host/photoshop/layerLayout.jsx prepare() applies feathers to comp and donor layers (including locked + multi-mask).
    const mkProp = v => ({value: v, setValue(nv) { this.value = Array.isArray(nv) ? Array.from(nv) : nv; }});
    function makeLayer(name, maskCount, locked, source) {
      const masks = Array.from({length: maskCount}, () => {
        const f = mkProp([0, 0]);
        return {property: k => k === 'ADBE Mask Feather' ? f : null, _feather: f};
      });
      const parade = i => masks[i - 1];
      Object.defineProperty(parade, 'numProperties', {get() { return masks.length; }});
      return {
        name, locked: !!locked, source: source || null,
        property: k => k === 'ADBE Mask Parade' ? parade : null,
        _masks: masks,
      };
    }
    class CompItem {
      constructor(layers) { this._layers = layers; }
      get numLayers() { return this._layers.length; }
      layer(i) { return this._layers[i - 1]; }
    }
    const innerLayer = makeLayer('组内羽化', 2, true);
    const soloLayer = makeLayer('独立羽化椭圆', 1, false);
    const mainComp = new CompItem([
      makeLayer('基底组', 0, false, new CompItem([innerLayer])),
      soloLayer,
    ]);
    const donorLayer = makeLayer('组上剪贴羽化', 1, false);
    const donorComp = new CompItem([donorLayer]);
    const ctx = vm.createContext({
      CompItem,
      ImportOptions: function (f) { this.file = f; },
      File: function (p) { this.fsName = p; },
      app: {project: {importFile: () => donorComp, numItems: 0}},
    });
    ctx.File.encode = s => s;
    vm.runInContext(await fs.readFile(path.resolve(__dirname, '../host/photoshop/layerLayout.jsx'), 'utf8'), ctx);
    ctx.F2APhotoshopLayout.prepare(mainComp, {
      donor: 'C:/Temp/donor.psd',
      stacks: [], masks: [], ranges: [],
      feathers: [
        {path: [[1, '基底组'], [1, '组内羽化']], feather: 26},
        {path: [[1, '组上剪贴羽化']], feather: 39, donor: true},
        {path: [[2, '独立羽化椭圆']], feather: 104},
      ],
    }, 'COMP_CROPPED_LAYERS', {});
    assert.deepEqual(innerLayer._masks.map(m => m._feather.value), [[26, 26], [26, 26]]);
    assert.equal(innerLayer.locked, true, 'locked layer is re-locked after setting feather');
    assert.deepEqual(donorLayer._masks[0]._feather.value, [39, 39]);
    assert.deepEqual(soloLayer._masks[0]._feather.value, [104, 104]);
  } finally { await fs.rm(folder, {recursive: true, force: true}); }
}

async function checkGroupMaskStaging() {
  const group = {id: 42, kind: 'group', layers: [], duplicate() { throw Error('Invalid target for move.'); }};
  const copy = {id: 43, kind: 'group', layers: []};
  const white = {id: 44, parent: copy};
  copy.layers.push(white);
  const blank = {id: 45, move(target, placement) {
    assert.equal(target, copy);
    assert.equal(placement, 'after');
  }};
  const matte = {id: 46, bounds: {left: 2, top: 3, right: 8, bottom: 9}, move(target, placement) {
    assert.equal(target, group);
    assert.equal(placement, 'inside');
    assert.equal(this.visible, false);
  }};
  const created = [white, blank];
  const document = {layers: [group], activeLayers: [group], async createLayer() { return created.shift(); }};
  const commands = [];
  const photoshop = {
    constants: {ElementPlacement: {PLACEAFTER: 'after', PLACEINSIDE: 'inside'}, BlendMode: {NORMAL: 'normal'}},
    action: {async batchPlay(batch) {
      return batch.map(command => {
        commands.push(command._obj);
        if (command._obj === 'get') return {hasUserMask: true};
        if (command._obj === 'duplicate') {
          assert.equal(command._target[0]._id, group.id);
          document.layers.unshift(copy);
          document.activeLayers = [copy];
        }
        if (command._obj === 'mergeLayersNew') document.activeLayers = [matte];
        return {};
      });
    }},
  };
  const actions = await loadUxpModule('layerActions.js', {photoshop});
  const {stageGroupMasks} = await loadUxpModule('groupMasks.js', {photoshop, './layerActions.js': actions});
  const tag = await stageGroupMasks(document, () => assert.fail('A copied child was removed'));
  assert.deepEqual(commands.slice(0, 3), ['get', 'select', 'duplicate']);
  assert.match(tag, /^F2A_Mask_1_/);
  assert.equal(matte.name, tag + '_42_l1');
}

async function checkVectorPreparation() {
  const changes = [];
  const shape = (id, name, fillOpacity, fields) => ({
    id, name, kind: 'solid', visible: true, fillOpacity, opacity: 40, blendMode: 'multiply',
    async rasterize(type) { changes.push([name, type]); },
    ...fields,
  });
  const logo = shape(1, 'Stroke with transparent fill', 0);
  const label = shape(2, 'Compound letters', 100, {allLocked: true});
  const simple = shape(3, 'Simple path', 100);
  const plainFill = shape(4, 'Unmasked fill', 100);
  const baked = shape(5, 'Smart Object', 100);
  const hidden = shape(6, 'Hidden path', 100, {visible: false});
  const interdependentFill = shape(7, 'Linear Light fill', 40, {blendMode: 'linearLight'});
  const rangedFill = shape(8, 'Blend If', 60);
  const document = {layers: [{kind: 'group', visible: true, layers: [logo, label, simple, plainFill, hidden, interdependentFill, rangedFill]}]};
  const pathSizes = {1: [1], 2: [4, 2], 3: [1], 7: [2], 8: [1]};
  const photoshop = {
    constants: {LayerKind: {SOLIDFILL: 'solid', GRADIENTFILL: 'gradient', PATTERNFILL: 'pattern', GROUP: 'group'},
      RasterizeType: {ENTIRELAYER: 'entire', SHAPE: 'shape'}, BlendMode: {NORMAL: 'normal', LINEARLIGHT: 'linearLight'}},
    action: {async batchPlay(batch) {
      return batch.map(command => {
        if (command._obj === 'get') {
          const target = command._target[0];
          if (target._ref === 'layer') {
            assert.notEqual(target._id, hidden.id);
            return {hasVectorMask: target._id !== plainFill.id};
          }
          if (target._property === 'json') {
            const blendOptions = command._target[1]._id === 8 ? {blendRange: [{srcBlackMin: 40}]} : {fillOpacity: {value: 0}};
            return {json: JSON.stringify({layers: [{blendOptions}]})};
          }
          const sizes = pathSizes[command._target[1]._id];
          return {pathContents: {pathComponents: sizes.map(length => ({subpathListKey: Array(length)}))}};
        }
        if (command._obj === 'newPlacedLayer') {
          assert.equal(logo.opacity, 100);
          assert.equal(logo.blendMode, 'normal');
          document.activeLayers = [baked];
        }
        return {};
      });
    }},
  };
  const actions = await loadUxpModule('layerActions.js', {photoshop});
  const {prepareVectorLayers} = await loadUxpModule('vectorLayers.js', {photoshop, './layerActions.js': actions});
  await prepareVectorLayers(document);
  assert.deepEqual(changes, [['Smart Object', 'entire'], ['Compound letters', 'shape']]);
  assert.equal(baked.name, logo.name);
  assert.equal(baked.opacity, 40);
  assert.equal(baked.blendMode, 'multiply');
  assert.equal(label.allLocked, true);

  // With convertShapes enabled, convertible compound solid shapes keep their vector mask.
  const keepChanges = [];
  const makeCompound = (id, name, extra) => ({
    id, name, kind: 'solid', visible: true, fillOpacity: 100, opacity: 100, blendMode: 'normal',
    async rasterize(type) { keepChanges.push([name, type]); },
    ...extra,
  });
  const convertible = makeCompound(11, 'Convertible compound');
  const styled = makeCompound(12, 'Styled compound', {fillOpacity: 0});
  const grad = makeCompound(13, 'Gradient compound', {kind: 'gradient'});
  const clipper = {id: 14, name: 'Clipped', kind: 'pixel', visible: true, isClippingMask: true};
  const clipBase = makeCompound(15, 'Clip base');
  const hiddenStyle = makeCompound(16, 'Compound with hidden style');
  const disabledStyle = makeCompound(17, 'Compound with disabled style');
  const unsupportedStyle = makeCompound(18, 'Compound with gradient overlay');
  const duplicateStyle = makeCompound(19, 'Compound with two shadows');
  const keepDoc = {layers: [convertible, styled, grad, clipper, clipBase, hiddenStyle, disabledStyle, unsupportedStyle, duplicateStyle]};
  const shadow = {enabled: true};
  const layerStyles = {
    12: {layerEffects: {dropShadow: shadow, frameFX: {enabled: true, paintType: {_value: 'solidColor'}}}},
    16: {layerFXVisible: false, layerEffects: {gradientFillMulti: [{enabled: true}]}},
    17: {layerEffects: {gradientFillMulti: [{enabled: false}]}},
    18: {layerEffects: {gradientFillMulti: [{enabled: true}]}},
    19: {layerEffects: {dropShadowMulti: [shadow, shadow]}},
  };
  const closedSub = {closedSubpath: true, points: [{}, {}, {}]};
  const keepPs = {
    constants: photoshop.constants,
    action: {async batchPlay(batch) {
      return batch.map(command => {
        if (command._obj === 'get' && command._target[0]._ref === 'layer') {
          const id = command._target[0]._id;
          return {hasVectorMask: true, vectorMaskEnabled: true, ...layerStyles[id]};
        }
        return {pathContents: {pathComponents: [{shapeOperation: {_value: 'add'}, subpathListKey: [closedSub, closedSub]}]}};
      });
    }},
  };
  const keepActions = await loadUxpModule('layerActions.js', {photoshop: keepPs});
  const {prepareVectorLayers: prepareWithShapes} = await loadUxpModule('vectorLayers.js', {
    photoshop: keepPs, './layerActions.js': keepActions,
  });
  await prepareWithShapes(keepDoc, true);
  assert.deepEqual(keepChanges, [
    ['Gradient compound', 'shape'],
    ['Clip base', 'shape'],
    ['Compound with gradient overlay', 'shape'],
    ['Compound with two shadows', 'shape'],
  ]);
}

async function checkCoveringGroupClip() {
  const mask = [[0,0],[30,0],[30,20],[0,20]].map(([x,y]) => ({
    anchor: {horizontal: {_value: x}, vertical: {_value: y}},
  }));
  const fixture = async ({overflow, feather = 0, hidden = false}) => {
    let enabled = true, removed = false;
    const group = {id: 31, kind: 'group', visible: true, allLocked: true,
      layers: [{kind: 'pixel', visible: !hidden}],
      get bounds() { assert.equal(enabled, false); return {left: 0, top: 0, right: overflow ? 31 : 30, bottom: 20}; }};
    const photoshop = {constants: {LayerKind: {GROUP: 'group', NORMAL: 'pixel'}}, action: {
      async batchPlay(commands) { return commands.map(command => {
        if (command._obj === 'get' && command._target[0]._ref === 'layer') {
          return {hasVectorMask: true, vectorMaskEnabled: true, vectorMaskFeather: feather, vectorMaskDensity: 255};
        }
        if (command._obj === 'get') return {pathContents: {pathComponents: [{shapeOperation: {_value: 'add'},
          subpathListKey: [{closedSubpath: true, points: mask}]}]}};
        if (command._obj === 'set') enabled = command.to.vectorMaskEnabled;
        if (command._obj === 'delete') removed = true;
        return {};
      }); },
    }};
    const actions = await loadUxpModule('layerActions.js', {photoshop});
    const {stageGroupMasks} = await loadUxpModule('groupMasks.js', {photoshop, './layerActions.js': actions});
    assert.equal(await stageGroupMasks({width: 64, height: 32, layers: [group]}), '');
    assert.equal(group.allLocked, true);
    assert.ok(removed || enabled);
    return removed;
  };
  assert.equal(await fixture({overflow: false}), true);
  assert.equal(await fixture({overflow: true}), false);
  assert.equal(await fixture({feather: 2}), false);
  assert.equal(await fixture({hidden: true}), false);
}

async function checkStagedMaskTag() {
  let closed = false;
  const prepare = [];
  const selectedLayer = {id: 1, kind: 'group', layers: []};
  const copy = {id: 24, layers: [selectedLayer], closeWithoutSaving() { closed = true; }};
  const document = {layers: [selectedLayer], duplicate: async () => copy};
  const file = {};
  const modules = {
    photoshop: {
      core: {async executeAsModal(callback) { await callback(); }},
      action: {async batchPlay([command]) {
        assert.equal(command._obj, 'save');
        assert.equal(command.documentID, copy.id);
        return [{}];
      }},
    },
    uxp: {storage: {localFileSystem: {createSessionToken(entry) {
      assert.equal(entry, file);
      return 'staged-psd';
    }}}},
    './selection.js': {selectionTree, isolateCopy},
    './blendNames.js': blendNames,
    './layerActions.js': {readLayerTree: async doc => doc},
    './vectorLayers.js': {async prepareVectorLayers(doc, asShapes) { assert.equal(doc, copy); prepare.push(['vectors', asShapes]); }},
    './groupMasks.js': {async stageGroupMasks() { prepare.push('masks'); return groupMaskTag; }},
  };
  const {stage} = await loadUxpModule('transfer.js', modules);
  assert.equal(await stage({document, ids: [1]}, file, true, false, true), groupMaskTag);
  assert.deepEqual(prepare, [['vectors', true], 'masks']);
  assert.equal(closed, true);
}

async function checkCompoundShapes() {
  const rect = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]
    .map(([x, y]) => ({linked: true, points: [x, y, x, y, x, y]}));
  const white = {type: 'color', color: {r: 255, g: 255, b: 255}};
  const blueStroke = (align = 'center') => ({
    strokeEnabled: true, fillEnabled: true, lineWidth: {units: 'Pixels', value: 4}, resolution: 72,
    lineAlignment: align, lineJoinType: 'round', content: {type: 'color', color: {r: 0, g: 0, b: 255}},
  });
  const psd = Buffer.from(writePsd({
    width: 200, height: 200,
    children: [
      // Mixed boolean operations: combine - subtract - subtract + combine + combine
      {
        name: 'Piggy', left: 10, top: 10, right: 190, bottom: 190, vectorFill: white,
        vectorMask: {paths: [
          {operation: 'combine', fillRule: 'even-odd', knots: rect(20, 60, 180, 180)},
          {operation: 'subtract', fillRule: 'even-odd', knots: rect(50, 80, 80, 140)},
          {operation: 'subtract', fillRule: 'even-odd', knots: rect(120, 80, 150, 140)},
          {operation: 'combine', fillRule: 'even-odd', knots: rect(10, 10, 50, 50)},
          {operation: 'combine', fillRule: 'even-odd', knots: rect(150, 10, 190, 50)},
        ]},
      },
      // All 4 operations with a multi-subpath even-odd component
      {
        name: 'AllOps', left: 0, top: 0, right: 200, bottom: 200, vectorFill: white,
        vectorMask: {paths: [
          {operation: 'combine', fillRule: 'even-odd', knots: rect(10, 10, 190, 190)},
          {operation: 'subtract', fillRule: 'even-odd', knots: rect(40, 40, 160, 160)},
          {fillRule: 'even-odd', knots: rect(70, 70, 130, 130)},
          {operation: 'intersect', fillRule: 'even-odd', knots: rect(20, 20, 180, 180)},
          {operation: 'exclude', fillRule: 'even-odd', knots: rect(90, 90, 110, 110)},
        ]},
      },
      // Single component with multiple subpaths (no stroke -> native fillRule, no Merge Paths)
      {
        name: 'DonutPlain', left: 20, top: 20, right: 180, bottom: 180, vectorFill: white,
        vectorMask: {paths: [
          {operation: 'combine', fillRule: 'even-odd', knots: rect(20, 20, 180, 180)},
          {fillRule: 'even-odd', knots: rect(60, 60, 140, 140)},
        ]},
      },
      // Single even-odd multi-subpath component with INSIDE stroke -> normalizes via Exclude Merge Paths
      {
        name: 'DonutInsideStroke', left: 20, top: 20, right: 180, bottom: 180, vectorFill: white,
        vectorStroke: blueStroke('inside'),
        vectorMask: {paths: [
          {operation: 'combine', fillRule: 'even-odd', knots: rect(20, 20, 180, 180)},
          {fillRule: 'even-odd', knots: rect(60, 60, 140, 140)},
        ]},
      },
      // Multi-component where a component has >1 subpaths with non-zero fillRule -> rejected safely
      {
        name: 'NonZeroMultiComp', left: 0, top: 0, right: 100, bottom: 100, vectorFill: white,
        vectorMask: {paths: [
          {operation: 'combine', fillRule: 'non-zero', knots: rect(0, 0, 100, 100)},
          {fillRule: 'non-zero', knots: rect(20, 20, 80, 80)},
          {operation: 'subtract', fillRule: 'non-zero', knots: rect(30, 30, 70, 70)},
        ]},
      },
      // First path subtract -> rejected safely
      {
        name: 'LeadSubtract', left: 0, top: 0, right: 100, bottom: 100, vectorFill: white,
        vectorMask: {paths: [
          {operation: 'subtract', fillRule: 'even-odd', knots: rect(10, 10, 90, 90)},
        ]},
      },
      // Multi open paths stroke-only combine -> allowed without pathOps
      {
        name: 'OpenLines', left: 10, top: 10, right: 90, bottom: 90,
        vectorStroke: {...blueStroke('center'), fillEnabled: false},
        vectorMask: {paths: [
          {open: true, operation: 'combine', fillRule: 'even-odd', knots: rect(10, 10, 50, 10).slice(0, 2)},
          {open: true, operation: 'combine', fillRule: 'even-odd', knots: rect(10, 50, 90, 50).slice(0, 2)},
        ]},
      },
      // Multi open paths with fill -> rejected safely
      {
        name: 'OpenFilled', left: 10, top: 10, right: 90, bottom: 90, vectorFill: white,
        vectorMask: {paths: [
          {open: true, operation: 'combine', fillRule: 'even-odd', knots: rect(10, 10, 50, 10).slice(0, 2)},
          {open: true, operation: 'combine', fillRule: 'even-odd', knots: rect(10, 50, 90, 50).slice(0, 2)},
        ]},
      },
    ],
  }));

  const data = readShapes(psd);
  assert.ok(data);
  const byName = name => data.layers.find(layer => layer.name === name);

  const piggy = byName('Piggy');
  assert.equal(piggy.shape.subpaths.length, 5);
  assert.deepEqual(piggy.shape.pathOps, [
    {mode: 3, items: [[0], [1], [2]]},
    {mode: 2, items: [[3], [4]]},
  ]);

  const allOps = byName('AllOps');
  assert.equal(allOps.shape.subpaths.length, 5);
  assert.deepEqual(allOps.shape.pathOps, [
    {mode: 3, items: [[0], [1, 2]]},
    {mode: 4, items: [[3]]},
    {mode: 5, items: [[4]]},
  ]);

  const donutPlain = byName('DonutPlain');
  assert.equal(donutPlain.shape.subpaths.length, 2);
  assert.equal(donutPlain.shape.pathOps, undefined);

  const donutStroke = byName('DonutInsideStroke');
  assert.equal(donutStroke.shape.subpaths.length, 2);
  assert.deepEqual(donutStroke.shape.pathOps, [{mode: 5, items: [[0], [1]]}]);

  assert.equal(byName('NonZeroMultiComp').shape, undefined);
  assert.equal(byName('LeadSubtract').shape, undefined);
  assert.equal(byName('OpenFilled').shape, undefined);

  const openLines = byName('OpenLines');
  assert.equal(openLines.shape.subpaths.length, 2);
  assert.equal(openLines.shape.pathOps, undefined);
  assert.equal(openLines.shape.strokeAlign, 'CENTER');

  // Verify host/photoshop/shapes.jsx + host/figma/aeShapeBuilder.jsx build Merge Paths and offset all subpaths.
  const builderSource = await fs.readFile(path.resolve(__dirname, '../host/figma/aeShapeBuilder.jsx'), 'utf8');
  const shapesSource = await fs.readFile(path.resolve(__dirname, '../host/photoshop/shapes.jsx'), 'utf8');
  const makeGroup = (matchName) => {
    const items = [];
    const group = {
      matchName,
      name: '',
      items,
      get numProperties() { return items.length; },
      addProperty(childMatch) {
        if (childMatch === 'ADBE Vector Group') {
          const inner = makeGroup('ADBE Vectors Group');
          const vg = {
            matchName: childMatch, name: '', inner,
            property(k) { return k === 'ADBE Vectors Group' ? inner : null; },
            moveTo(idx) {
              const cur = items.indexOf(vg);
              if (cur >= 0) { items.splice(cur, 1); items.splice(idx - 1, 0, vg); }
            },
          };
          items.push(vg);
          return vg;
        }
        const props = {};
        const leaf = {
          matchName: childMatch, name: '', props,
          property(k) {
            if (!props[k]) props[k] = {value: null, setValue(v) { this.value = v; }};
            return props[k];
          },
          moveTo(idx) {
            const cur = items.indexOf(leaf);
            if (cur >= 0) { items.splice(cur, 1); items.splice(idx - 1, 0, leaf); }
          },
        };
        items.push(leaf);
        return leaf;
      },
      property(k) {
        if (typeof k === 'number') return items[k - 1];
        return items.find(p => p.matchName === k) || null;
      },
    };
    return group;
  };
  class FootageItem {
    constructor(name) { this.name = name; this.usedIn = [true]; this.parentFolder = {id: 1, numItems: 1}; }
    remove() {}
  }
  class Shape {}
  const makeLayer = (name, source) => {
    const root = makeGroup('ADBE Root Vectors Group');
    const transform = {
      pos: {value: [0, 0], setValue(v) { this.value = v; }},
      op: {value: 100, setValue(v) { this.value = v; }},
      property(k) { return k === 'ADBE Position' ? this.pos : k === 'ADBE Opacity' ? this.op : null; },
    };
    const lyr = {
      name, source, locked: false, parent: null, hasTrackMatte: false, isTrackMatte: false,
      startTime: 0, inPoint: 0, outPoint: 10, blendingMode: 1, label: 1, enabled: true,
      root, transform,
      get index() { return compLayers.indexOf(lyr) + 1; },
      property(k) { return k === 'ADBE Root Vectors Group' ? root : k === 'ADBE Transform Group' ? transform : null; },
    };
    return lyr;
  };
  const compLayers = [];
  compLayers.push(makeLayer('AllOps', new FootageItem('AllOps')), makeLayer('DonutInsideStroke', new FootageItem('DonutInsideStroke')));
  const comp = {
    width: 200, height: 200,
    get numLayers() { return compLayers.length; },
    layer(i) { return compLayers[i - 1]; },
    layers: {
      addShape() {
        const s = makeLayer('Shape Layer', null);
        s.moveBefore = other => {
          compLayers.splice(compLayers.indexOf(s), 1);
          compLayers.splice(compLayers.indexOf(other), 0, s);
        };
        s.remove = () => compLayers.splice(compLayers.indexOf(s), 1);
        compLayers.unshift(s);
        return s;
      },
    },
  };
  for (const l of compLayers) l.remove = () => compLayers.splice(compLayers.indexOf(l), 1);
  const shapeJson = JSON.stringify({width: 200, height: 200, layers: [allOps, donutStroke]});
  const ctx = vm.createContext({
    $: {fileName: 'host/photoshop/shapes.jsx'},
    Shape, FootageItem, CompItem: class CompItem {},
    app: {project: {rootFolder: {id: 1}}},
    File: class File {
      open() { return true; }
      read() { return shapeJson; }
      close() {}
    },
  });
  vm.runInContext(builderSource, ctx);
  vm.runInContext(shapesSource, ctx);
  const converted = ctx.F2APhotoshopShapes.convert(comp, 'virtual.json', true);
  assert.equal(converted, 2);

  // Check AllOps shape structure & coordinate translation of ALL subpaths (position≈[100,100])
  const nearPair = (actual, expected) => {
    assert.ok(Math.abs(actual[0] - expected[0]) < 0.001, actual + ' != ' + expected);
    assert.ok(Math.abs(actual[1] - expected[1]) < 0.001, actual + ' != ' + expected);
  };
  const allOpsLayer = comp.layer(1);
  assert.equal(allOpsLayer.name, 'AllOps');
  nearPair(allOpsLayer.transform.pos.value, [100, 100]);
  const allOpsContents = allOpsLayer.root.items[0].inner.items;
  // Expected: Path(0), Group(Path(1), Path(2), Merge(5)), Merge(3), Path(3), Merge(4), Path(4), Merge(5), Fill
  assert.deepEqual(allOpsContents.map(p => p.matchName), [
    'ADBE Vector Shape - Group',
    'ADBE Vector Group',
    'ADBE Vector Filter - Merge',
    'ADBE Vector Shape - Group',
    'ADBE Vector Filter - Merge',
    'ADBE Vector Shape - Group',
    'ADBE Vector Filter - Merge',
    'ADBE Vector Graphic - Fill',
  ]);
  assert.equal(allOpsContents[2].props['ADBE Vector Merge Type'].value, 3);
  assert.equal(allOpsContents[4].props['ADBE Vector Merge Type'].value, 4);
  assert.equal(allOpsContents[6].props['ADBE Vector Merge Type'].value, 5);
  assert.deepEqual(allOpsContents[1].inner.items.map(p => p.matchName), [
    'ADBE Vector Shape - Group',
    'ADBE Vector Shape - Group',
    'ADBE Vector Filter - Merge',
  ]);
  assert.equal(allOpsContents[1].inner.items[2].props['ADBE Vector Merge Type'].value, 5);
  // Every subpath vertex must be shifted by -position ([100, 100])
  nearPair(allOpsContents[0].props['ADBE Vector Shape'].value.vertices[0], [-90, -90]);
  nearPair(allOpsContents[1].inner.items[0].props['ADBE Vector Shape'].value.vertices[0], [-60, -60]);
  nearPair(allOpsContents[1].inner.items[1].props['ADBE Vector Shape'].value.vertices[0], [-30, -30]);
  nearPair(allOpsContents[5].props['ADBE Vector Shape'].value.vertices[0], [-10, -10]);

  // Check DonutInsideStroke: Stroke group on top with Merge(5) + Offset(-2) + Stroke, Fill group below with Merge(5) + Fill
  const donutLayer = comp.layer(2);
  assert.equal(donutLayer.root.items.length, 2);
  assert.equal(donutLayer.root.items[0].name, 'Stroke');
  assert.deepEqual(donutLayer.root.items[0].inner.items.map(p => p.matchName), [
    'ADBE Vector Shape - Group',
    'ADBE Vector Shape - Group',
    'ADBE Vector Filter - Merge',
    'ADBE Vector Filter - Offset',
    'ADBE Vector Graphic - Stroke',
  ]);
  assert.equal(donutLayer.root.items[0].inner.items[2].props['ADBE Vector Merge Type'].value, 5);
  assert.equal(donutLayer.root.items[0].inner.items[3].props['ADBE Vector Offset Amount'].value, -2);
}

function checkStyledShapes() {
  const knots = [[10, 10], [80, 10], [80, 60], [10, 60]]
    .map(([x, y]) => ({linked: true, points: [x, y, x, y, x, y]}));
  const rect = {
    vectorFill: {type: 'color', color: {r: 60, g: 200, b: 20}},
    vectorMask: {paths: [{operation: 'combine', fillRule: 'non-zero', knots}]},
  };
  const drop = {enabled: true, blendMode: 'multiply', opacity: .64, size: {units: 'Pixels', value: 8}};
  const color = {enabled: true, blendMode: 'normal', opacity: .55, color: {r: 80, g: 10, b: 170}};
  const stroke = {...color, position: 'outside', fillType: 'color', size: {units: 'Pixels', value: 3}};
  const layers = [
    {...rect, name: 'Enabled styles', effects: {dropShadow: [drop], innerShadow: [drop], solidFill: [color], stroke: [stroke]}, fillOpacity: 0},
    {...rect, name: 'Hidden styles', effects: {disabled: true, dropShadow: [drop, drop]}, fillOpacity: .5},
    {...rect, name: 'Disabled styles', effects: {dropShadow: [{...drop, enabled: false}]}},
    {...rect, name: 'Stacked shadows', effects: {dropShadow: [drop, drop]}},
    {...rect, name: 'Custom contour', effects: {dropShadow: [{...drop, contour: {
      name: 'Custom', curve: [{x: 0, y: 0}, {x: 80, y: 140}, {x: 255, y: 255}],
    }}]}},
  ];
  const result = readShapes(Buffer.from(writePsd({width: 100, height: 80, children: layers})));
  const [custom, stacked, disabled, hidden, enabled] = result.layers;
  assert.equal(custom.shape, undefined);
  assert.equal(stacked.shape, undefined);
  assert.ok(disabled.shape);
  assert.equal(disabled.styles, undefined);
  assert.equal(hidden.styles, undefined);
  assert.ok(Math.abs(hidden.shape.fillOpacity - .5) < 1 / 255);
  assert.deepEqual(enabled.styles, ['dropShadow', 'innerShadow', 'solidFill', 'frameFX']);
  assert.equal(enabled.styleFillOpacity, 0);
  assert.equal(enabled.shape.fillOpacity, 1);
  const cases = [
    {blendingRanges: blendingRanges(splitRange), effects: {dropShadow: [drop]}},
    {blendingRanges: blendingRanges(defaultRange, splitRange)},
    {blendingRanges: blendingRanges(defaultRange, defaultRange, [{sourceRange: splitRange, destRange: defaultRange}])},
    {channelBlendingRestrictions: [1]}, {knockout: true}, {transparencyShapesLayer: false},
    {blendMode: 'color burn', fillOpacity: .5}, {blendInteriorElements: true},
  ];
  for (const options of cases) {
    const bytes = Buffer.from(writePsd({width: 100, height: 80, children: [
      {...rect, name: 'plain', blendingRanges: blendingRanges()}, {...rect, name: 'advanced', ...options},
    ]}));
    const data = readShapes(bytes);
    assert.equal(data.layers[0].shape, undefined, JSON.stringify(options));
    assert.ok(data.layers[1].shape, 'neutral ranges remain editable');
  }
}

async function checkBridge() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-ps-bridge-test-'));
  const projectFile = path.join(scratch, '项目.aep');
  const context = {projectFile, compId: 12, compName: '当前合成'};
  const psd = Buffer.alloc(30);
  psd.write('8BPS');
  psd.writeUInt16BE(1, 4);
  psd.writeUInt32BE(80, 14);
  psd.writeUInt32BE(90, 18);
  const vector = vectorPsd();
  const maskedPixels = {width: 1, height: 1, data: Uint8ClampedArray.from([140, 128, 64, 200])};
  const maskedPsd = Buffer.from(writePsd({width: 2, height: 2, children: [
    {name: '普通层', imageData: maskedPixels},
    {name: '组', children: [{name: '底', imageData: maskedPixels}], mask: {imageData: maskedPixels}},
    {name: '上', clipping: true, imageData: maskedPixels},
  ]}));
  const original = path.join(scratch, '原稿 %20.psd');
  const glow = path.join(scratch, '透光.psd');
  const glowPsd = Buffer.from(writePsd({width: 2, height: 2, children: [
    {name: 'base', imageData: maskedPixels},
    {name: 'pass', blendMode: 'pass through', children: [{name: 'light', blendMode: 'screen', imageData: maskedPixels}]},
  ]}, {noBackground: true}));
  await fs.writeFile(glow, glowPsd);
  const selection = [{name: '背景'}, {name: '组', group: true, selected: true}];
  await fs.writeFile(original, psd);
  let job, rejectImport = false;
  const stored = [];
  const server = start({port: 0, onPhotoshop: create({
    extension: path.resolve(__dirname, '..'), literal: JSON.stringify, imageFolder: () => '',
    evaluate(script, callback) {
      if (script.endsWith('.target()')) {
        callback(['target', context.compId, encodeURIComponent(context.compName), encodeURIComponent(context.projectFile)].join('\t'));
        return;
      }
      job = JSON.parse(script.slice(script.indexOf('F2APhotoshop.receive(') + 'F2APhotoshop.receive('.length, -1));
      fs.readFile(job.file).then(async bytes => {
        const expected = job.selection && job.selection.some(entry => entry.index) ? maskedPsd : job.shapeFile ? vector : psd;
        assert.deepEqual(bytes, job.file === glow ? glowPsd : expected);
        assert.equal(script.includes('host/photoshop/layerLayout.jsx'), !!(job.layout || job.groupMaskTag));
        if (job.layout?.maskFile) await fs.access(job.layout.maskFile);
        if (job.layout?.donor) await fs.access(job.layout.donor);
        assert.equal(script.includes('host/photoshop/groupMasks.jsx'), !!job.groupMaskTag);
        assert.equal(script.includes('host/photoshop/sourceLinks.jsx'), !!job.selection);
        if (job.shapeFile) {
          assert.match(script, /host\/photoshop\/shapes\.jsx/);
          const data = JSON.parse(await fs.readFile(job.shapeFile, 'utf8'));
          const shape = data.layers[0].shape;
          assert.equal(data.layers[0].name, '矩形');
          assert.deepEqual(shape.fill, [1, 0, 0]);
          assert.deepEqual(shape.stroke, [0, 0, 1]);
          assert.equal(shape.strokeWidth, 4);
          assert.equal(shape.strokeAlign, 'INSIDE');
          assert.ok(shape.subpaths[0].closed);
          assert.ok(Math.abs(shape.subpaths[0].verts[0][0] - 10) < 0.00001);
        }
        const footage = job.importAs === 'FOOTAGE';
        const name = job.compId ? context.compName : footage ? '组.psd' : '组';
        const output = ['ok', encodeURIComponent(name), footage ? 'footage' : 'layers', footage ? 0 : 2];
        if (job.shapeFile) output.push(1);
        if (job.layout) output.push(0, 1);
        callback(rejectImport ? 'error\t导入失败' : output.join('\t'));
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
    assert.equal(destination.id, context.compId);
    assert.equal(destination.name, context.compName);
    assert.match(destination.token, /^[0-9a-f]{64}$/);
    assert.deepEqual(destination.importModes, [activeCompMode, ...importModes]);
    assert.equal(destination.canTargetComp, true);
    assert.equal(destination.canConvertShapes, true);
    assert.equal(destination.canPreserveGroupMasks, true);
    assert.equal(destination.canReadGroupMasks, true);
    assert.equal(destination.canExpandSmartObjects, true);
    assert.equal(destination.canPreserveSmartSkew, true);
    assert.equal(destination.canLinkPsd, true);
    assert.equal(destination.canCopyStagedPsd, true);
    function submitSource(file, importAs, compId, requested = selection) {
      const query = new URLSearchParams({target: destination.token, name: '组: 组合', importAs});
      if (compId !== undefined) query.set('compId', compId);
      return fetch(url + '/import-source?' + query, {
        method: 'POST', headers: {...headers, 'Content-Type': 'application/json'},
        body: JSON.stringify({file, selection: requested}),
      });
    }
    function submit(target, importAs, compId, asShapes = false, maskTag) {
      const query = new URLSearchParams({target, name: '组: 组合'});
      if (importAs !== undefined) query.set('importAs', importAs);
      if (compId !== undefined) query.set('compId', compId);
      if (asShapes) query.set('convertShapes', '1');
      if (maskTag) query.set('groupMaskTag', maskTag);
      return fetch(url + '/import?' + query, {
        method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: asShapes ? vector : psd,
      });
    }
    context.projectFile = path.join(scratch, '另一项目.aep');
    const wrong = await submit(destination.token);
    assert.equal(wrong.status, 400);
    assert.match((await wrong.json()).error, /项目已切换/);
    assert.equal(job, undefined);
    context.projectFile = projectFile;
    const unsupported = await submit(destination.token, 'PROJECT');
    assert.equal(unsupported.status, 400);
    assert.match((await unsupported.json()).error, /导入方式无效/);
    assert.equal(job, undefined);
    context.compId = 13;
    const switchedComp = await submit(destination.token, 'COMP', destination.id);
    assert.equal(switchedComp.status, 400);
    assert.match((await switchedComp.json()).error, /当前合成已切换/);
    assert.equal(job, undefined);
    context.compId = destination.id;
    const folder = path.join(scratch, 'Assets', 'Photoshop');
    assert.equal((await submitSource('relative.psd', 'COMP')).status, 400);
    assert.equal((await submitSource(path.join(scratch, 'missing.psd'), 'COMP')).status, 400);
    assert.equal((await submitSource(original, 'FOOTAGE')).status, 400);
    assert.equal(job, undefined);
    for (const [importAs, compId] of [['COMP', undefined], ['COMP_CROPPED_LAYERS', destination.id]]) {
      const linked = await submitSource(original, importAs, compId);
      assert.equal(linked.status, 200);
      assert.equal((await linked.json()).composition, compId ? context.compName : '组');
      const expected = {file: original, projectFile, importAs, name: '组: 组合', selection};
      if (compId) expected.compId = compId;
      assert.deepEqual(job, expected);
    }
    const all = [{name: 'pass', group: true, selected: true}, {name: 'base', selected: true}];
    for (const compId of [destination.id, undefined]) {
      assert.equal((await submitSource(glow, 'COMP', compId, all)).status, 200);
      assert.equal(job.layout?.isolate, compId ? true : undefined);
    }
    await assert.rejects(fs.access(folder), {code:'ENOENT'});
    const malformed = await fetch(url + '/import?target=' + destination.token, {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/octet-stream'}, body: Buffer.alloc(40),
    });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await fs.readdir(folder), []);
    function submitStaged(file, importAs) {
      return fetch(url + '/import-staged?target=' + destination.token + '&importAs=' + importAs, {
        method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify({file}),
      });
    }
    for (const invalid of ['relative.psd', projectFile, path.join(scratch, 'absent.psd')]) {
      assert.equal((await submitStaged(invalid, 'FOOTAGE')).status, 400);
    }
    assert.equal((await submitStaged(original, 'COMP')).status, 200);
    const snapshot = job.file;
    stored.push(snapshot);
    assert.notEqual(snapshot, original);
    assert.equal(job.selection, undefined);
    await fs.writeFile(original, Buffer.alloc(40));
    assert.deepEqual(await fs.readFile(snapshot), psd);
    assert.equal((await submitStaged(original, 'FOOTAGE')).status, 400);
    assert.deepEqual(await fs.readdir(folder), [path.basename(path.dirname(snapshot))]);
    await fs.writeFile(original, psd);
    rejectImport = true;
    assert.equal((await submitSource(original, 'COMP')).status, 400);
    assert.deepEqual(await fs.readFile(original), psd);
    rejectImport = false;
    for (const importAs of [activeCompMode, 'COMP', 'COMP_CROPPED_LAYERS']) {
      const added = await submit(destination.token, importAs, destination.id);
      stored.push(job.file);
      assert.deepEqual(await added.json(), {ok: true, composition: context.compName, mode: 'layers', layers: 2});
      assert.deepEqual(job, {file: job.file, projectFile, importAs, compId: destination.id});
    }
    const response = await submit(destination.token);
    const delivered = job.file;
    stored.push(delivered);
    const layered = {ok: true, composition: '组', mode: 'layers', layers: 2};
    assert.deepEqual(await response.json(), layered);
    assert.deepEqual(job, {file: delivered, projectFile, importAs: 'COMP_CROPPED_LAYERS'});
    assert.equal(path.dirname(path.dirname(delivered)), folder);
    assert.doesNotMatch(path.basename(delivered), /:/);
    assert.equal(path.basename(delivered), '组 组合.psd');
    for (const importAs of importModes) {
      const imported = await submit(destination.token, importAs);
      stored.push(job.file);
      assert.equal(imported.status, 200);
      assert.equal(job.importAs, importAs);
      assert.notEqual(job.file, delivered);
      assert.equal(path.basename(job.file), path.basename(delivered));
      assert.deepEqual(await imported.json(), importAs === 'FOOTAGE' ? {ok: true, footage: '组.psd', mode: 'footage'} : layered);
    }
    const converted = await submit(destination.token, 'COMP', destination.id, true);
    stored.push(job.file);
    assert.deepEqual(await converted.json(), {ok: true, composition: context.compName, mode: 'layers', layers: 2, shapes: 1});
    await assert.rejects(fs.access(job.shapeFile), {code:'ENOENT'});
    const masked = await submit(destination.token, 'COMP', destination.id, true, groupMaskTag);
    stored.push(job.file);
    assert.equal(masked.status, 200);
    assert.equal(job.groupMaskTag, groupMaskTag);
    const flattened = await submit(destination.token, 'FOOTAGE', undefined, false, groupMaskTag);
    stored.push(job.file);
    assert.equal(flattened.status, 200);
    assert.equal(job.groupMaskTag, undefined);
    rejectImport = true;
    assert.equal((await submit(destination.token)).status, 400);
    await assert.rejects(fs.access(job.file), {code:'ENOENT'});
    await assert.rejects(fs.access(path.dirname(job.file)), {code:'ENOENT'});
    await fs.writeFile(original, maskedPsd);
    const requested = [
      {name: '组', clipping: [{name: '上', selected: true}, {name: '组', group: true, selected: true}]},
      {name: '普通层'},
    ];
    assert.equal((await submitSource(original, 'COMP', undefined, requested)).status, 400);
    await assert.rejects(fs.access(job.layout.donor), {code: 'ENOENT'});
    await assert.rejects(fs.access(job.layout.maskFile), {code: 'ENOENT'});
    rejectImport = false;
    assert.equal((await submitSource(original, 'COMP', undefined, requested)).status, 200);
    await assert.rejects(fs.access(path.dirname(job.layout.donor)), {code: 'ENOENT'});
    await fs.access(job.layout.maskFile);
    stored.push(job.layout.maskFile);
    const link = JSON.parse(await fs.readFile(path.join(path.dirname(job.layout.maskFile), '.f2a-masks.json'), 'utf8'));
    assert.deepEqual(link.selection, requested);
    assert.equal(link.source, original);
    assert.equal(link.sheet.name, path.basename(job.layout.maskFile));
    const plainSelection = [
      {name: '组', clipping: [{name: '上'}, {name: '组', group: true}]},
      {name: '普通层', selected: true},
    ];
    assert.equal((await submitSource(original, 'COMP', undefined, plainSelection)).status, 200);
    assert.equal(job.layout, undefined);
    assert.deepEqual(job.selection, [{name: '普通层', selected: true, index: 2}]);
    const onlyBase = [{name: '组', clipping: [{name: '上'}, {name: '组', group: true, selected: true}]}, {name: '普通层'}];
    assert.equal((await submitSource(original, 'COMP', undefined, onlyBase)).status, 200);
    assert.equal(job.layout.donor, undefined);
    assert.deepEqual(job.layout.stacks, []);
    assert.deepEqual(job.selection, [{name: '组', group: true, selected: true, index: 1}]);
    await fs.access(job.layout.maskFile);
    stored.push(job.layout.maskFile);
    assert.deepEqual(await fs.readFile(original), maskedPsd);
  } finally {
    await new Promise(resolve => server.stop(resolve));
    await fs.unlink(original);
    await fs.unlink(glow);
    for (const file of stored) {
      await fs.unlink(file);
      if (/^Masks-/.test(path.basename(file))) await fs.unlink(path.join(path.dirname(file), '.f2a-masks.json'));
      await fs.rmdir(path.dirname(file));
    }
    for (const dir of [path.join(scratch, 'Assets', 'Photoshop'), path.join(scratch, 'Assets'), scratch]) {
      await fs.rmdir(dir).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
}

async function checkNativeImport() {
  const source = await fs.readFile(path.resolve(__dirname, '../host/photoshop/import.jsx'), 'utf8');
  const modes = Object.fromEntries(importModes.map(name => [name, Symbol(name)]));
  const calls = [];
  const CompItem = class CompItem {};
  const leaf = {property: () => null, copyToComp(comp) { comp.numLayers++; calls.push('copy'); }};
  const existing = Object.assign(new CompItem(), {id: 12, name: 'Current comp', numLayers: 3,
    duration: 15, selectedLayers: [], layer: () => leaf});
  const imported = {name: 'Group 170', numLayers: 1, layer: () => leaf,
    openInViewer() { calls.push('open'); }, remove() { calls.push('remove'); }};
  const project = {file: {fsName: 'Scene.aep'}, activeItem: existing, numItems: 0, importFile(options) {
    calls.push(options.importAs, options.file.fsName);
    return options.importAs === modes.FOOTAGE ? {name: 'Group 170.psd'} : imported;
  }};
  const context = vm.createContext({app: {project, beginUndoGroup() {}, endUndoGroup() {}}, CompItem,
  F2APhotoshopLayout: {prepare() { return {groups: {}}; }, capture() {}, apply() { return 1; }},
  F2APhotoshopGroupMasks: {collect(comp, tag) {
    assert.equal(tag, groupMaskTag);
    assert.equal(comp, imported);
    calls.push('read masks');
  }},
  File: class File { static encode(path) { return encodeURI(path); } constructor(uri) { this.fsName = decodeURI(uri); } },
  ImportOptions: class ImportOptions {
    constructor(file) { this.file = file; }
    canImportAs(value) { return Object.values(modes).includes(value); }
  }, ImportAsType: modes});
  vm.runInContext(source, context);
  const host = context.F2APhotoshop;
  const job = {file: 'Group 170.psd', projectFile: 'Scene.aep'};
  assert.match(decodeURIComponent(host.receive({...job, importAs: 'COMP', compId: 13})), /^error\t.*当前合成已切换/);
  assert.deepEqual(calls, []);
  for (const importAs of [undefined, ...importModes]) {
    const footage = importAs === 'FOOTAGE';
    const output = host.receive({...job, importAs});
    assert.equal(decodeURIComponent(output), footage ? 'ok\tGroup 170.psd\tfootage\t0' : 'ok\tGroup 170\tlayers\t1');
    const expected = [modes[importAs || 'COMP_CROPPED_LAYERS'], job.file];
    if (!footage) expected.push('open');
    assert.deepEqual(calls.splice(0), expected);
  }
  for (const importAs of [activeCompMode, 'COMP', 'COMP_CROPPED_LAYERS']) {
    assert.equal(decodeURIComponent(host.receive({...job, importAs, compId: 12})), 'ok\tCurrent comp\tlayers\t1');
    const mode = importAs === activeCompMode ? 'COMP_CROPPED_LAYERS' : importAs;
    assert.deepEqual(calls.splice(0), [modes[mode], job.file, 'copy', 'remove']);
  }
  assert.match(host.receive({...job, groupMaskTag}), /^ok\t/);
  assert.deepEqual(calls.splice(0), [modes.COMP_CROPPED_LAYERS, job.file, 'read masks', 'open']);
  assert.match(host.receive({...job, groupMaskTag, compId: 12}), /^ok\t/);
  assert.deepEqual(calls.splice(0), [modes.COMP_CROPPED_LAYERS, job.file, 'read masks', 'copy', 'remove']);
  assert.equal(project.activeItem, existing);

  const shadow = {matchName: 'innerShadow/enabled', enabled: true};
  const fill = {value: 0};
  const options = Object.assign(() => () => fill, {enabled: true, matchName: 'ADBE Blend Options Group'});
  const styles = Object.assign(i => [options, shadow][i - 1], {enabled: false, numProperties: 2, property: () => options});
  leaf.property = () => styles;
  leaf.locked = true;
  assert.match(host.receive(job), /^ok\t/);
  assert.ok(leaf.locked && styles.enabled && options.enabled);
  assert.equal(shadow.enabled, false);
  assert.equal(fill.value, 0);
}

async function checkGroupMattes() {
  const source = await fs.readFile(path.resolve(__dirname, '../host/photoshop/groupMasks.jsx'), 'utf8');
  class FootageItem {}
  let next = 1;
  class CompItem {
    constructor(...layers) {
      this.id = next++;
      this.layers = layers;
      for (const layer of layers) layer.comp = this;
      layers.add = footage => {
        const matte = new Layer(footage.name, footage);
        matte.comp = this;
        layers.unshift(matte);
        return matte;
      };
    }
    get numLayers() { return this.layers.length; }
    layer(index) { return this.layers[index - 1]; }
  }
  function property(value) { return {value, setValue(newValue) { this.value = newValue; }}; }
  class Layer {
    constructor(name, item, position = [50, 30]) {
      this.name = name;
      this.source = item;
      this.position = property(position);
      this.opacity = property(100);
      this.enabled = true;
      this.startTime = this.inPoint = 0;
      this.outPoint = 6;
    }
    moveBefore(other) {
      this.remove();
      this.comp.layers.splice(this.comp.layers.indexOf(other), 0, this);
    }
    remove() { this.comp.layers.splice(this.comp.layers.indexOf(this), 1); }
    setTrackMatte(matte, type) { this.trackMatteLayer = matte; this.trackMatteType = type; }
  }
  const innerCarrier = new Layer(groupMaskTag + '_1_u0', new FootageItem(), [18, 31]);
  const outerCarrier = new Layer(groupMaskTag + '_2_l1', new FootageItem(), [27, 42]);
  const child = new Layer('Art', new FootageItem());
  const inner = new Layer('Group', new CompItem(child, innerCarrier));
  const outer = new Layer('Group', new CompItem(outerCarrier, inner));
  const existing = new Layer('Existing', new FootageItem());
  const comp = new CompItem(outer, existing);
  const masks = {};
  const context = vm.createContext({CompItem, FootageItem, app: {project: {items: {addComp() { return new CompItem(); }}}}});
  vm.runInContext(source, context);
  context.F2APhotoshopGroupMasks.collect(comp, groupMaskTag, masks);
  assert.equal(comp.layer(1), outer);
  assert.equal(comp.layer(2), existing);
  assert.equal(outer.source.layer(1), inner);
  assert.equal(inner.source.numLayers, 1);
  assert.equal(inner.source.layer(1), child);
  assert.equal(masks[inner.source.id].layer(1).opacity.value, 0);
  for (const [group, carrier] of [[inner, innerCarrier], [outer, outerCarrier]]) {
    const matte = masks[group.source.id].layer(1);
    assert.equal(group.trackMatteLayer, undefined);
    assert.equal(matte.source, carrier.source);
    assert.equal(matte.enabled, true);
    assert.deepEqual(matte.position.value, carrier.position.value);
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
  await checkBulkSelection();
  await checkLinkedSubset();
  await checkLayerLayout();
  await checkPassThroughClips();
  await checkDistributedMasks();
  await checkLinkedLayers();
  await checkPanelSend();
  await checkBlendTagging();
  await checkMaskFeathers();
  await checkGroupMaskStaging();
  await checkCoveringGroupClip();
  await checkVectorPreparation();
  await checkStagedMaskTag();
  await checkCompoundShapes();
  checkStyledShapes();
  await checkBridge();
  await checkNativeImport();
  await checkGroupMattes();
  await checkRestart();
  // Photoshop scans shared UXP extensions without automatically adding them to the Plugins menu.
  assert.equal(photoshopManifest.host.find(host => host.app === 'PS').data.addToPluginMenu, true);
  const displayName = 'F2A v' + photoshopManifest.version;
  assert.equal(photoshopManifest.name, displayName);
  assert.equal(photoshopManifest.entrypoints.find(entry => entry.id === 'photoshopToAe').label.default, displayName);
  for (const entry of ['photoshop/uxp/manifest.json', 'photoshop/uxp/transfer.js', 'photoshop/uxp/blendNames.js', 'photoshop/uxp/groupMasks.js',
    'photoshop/uxp/layerActions.js', 'photoshop/uxp/vectorLayers.js',
    'client/photoshopShapes.js', 'client/photoshopLayout.js', 'host/photoshop/import.jsx', 'host/photoshop/sourceLinks.jsx',
    'host/photoshop/layerLayout.jsx', 'host/photoshop/smartObjects.jsx', 'client/photoshopSmartObjects.js',
    'host/photoshop/shapes.jsx', 'host/photoshop/groupMasks.jsx', 'host/photoshop/dropShadow.ffx',
    'host/photoshop/solidFill.ffx', 'host/photoshop/frameFX.ffx', 'host/photoshop/blend-options.ffx']) {
    assert.ok(files.includes(entry), entry);
  }
  assert.ok(files.every(entry => !entry.startsWith('photoshop/sdk/')));
  console.log('PASS: Photoshop selection, original PSD links, PSD import, group mattes, vector paths and bridge restart');
})().catch(error => { console.error(error); process.exitCode = 1; });
