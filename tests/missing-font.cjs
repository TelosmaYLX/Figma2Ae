'use strict';

const assert = require('node:assert/strict');
const {node, group, harness} = require('./export-options.cjs');
const {mockFixturePng} = require('./direct-aep.cjs');
const {normalize} = require('../scripts/aep/packet.cjs');

function text(name, missing) {
  return node('TEXT', name, {hasMissingFont: missing, characters: name,
    fills: [{type: 'SOLID', color: {r: 1, g: 0, b: 0}}]});
}

async function mixed(target, useNodes = true) {
  const editable = text('正常文字', false);
  const outline = text('首屏_标题_Spectrummarket', true);
  const failed = text('无法转曲', true);
  const empty = text('空轮廓', true);
  const root = group('标题组', [editable, outline, failed, empty]);
  const h = harness(root);
  mockFixturePng(root);
  const flatten = h.figma.flatten;
  const attempts = [];
  h.figma.flatten = (nodes, parent) => {
    const copy = nodes[0];
    assert.ok(!root.children.includes(copy));
    attempts.push(copy.name);
    if (copy.name === failed.name) throw new Error('Cannot flatten unsupported node type');
    const vector = flatten(nodes, parent);
    if (copy.name === empty.name) vector.fillGeometry = [];
    return vector;
  };
  const {ship, images} = await h.run(useNodes, false, true, false, {target, skipReferences:true});
  assert.deepEqual(attempts, [outline.name, failed.name, empty.name]);
  assert.deepEqual(ship.texts.map(t => t.sourceId), [editable.id]);
  assert.deepEqual(ship.nodes.map(n => n.sourceId), [outline.id]);
  assert.deepEqual(images.map(im => [im.sourceId, im.ext]), [[failed.id,'png'], [empty.id,'png']]);
  assert.deepEqual(root.children, [editable, outline, failed, empty]);
  for (const n of root.children) {
    assert.equal(n.parent, root);
    assert.equal(n.characters, n.name);
    assert.equal(n.removed, undefined);
    assert.equal(n.fills.length, 1);
  }
  assert.equal(h.figma.currentPage.selection[0], root);
  const packet = {...ship, images: images.map((im, i) => ({...im, data: h.messages
    .filter(m => m.type === 'image-chunk' && m.index === i).map(m => m.dataPart).join('')}))};
  assert.equal(normalize(packet).shapes.length, 1);
  return packet;
}

async function checkLocalFonts() {
  const normal = text('normal', false), title = text('title', false), mixed = text('mixed', false);
  title.fontName = {family:'Beau Rivage', style:'Regular'};
  mixed.getStyledTextSegments = () => [normal, title].map(n => ({fontName:n.fontName,characters:n.name,fills:n.fills}));
  const root = group('local', [normal, title, mixed]);
  const h = harness(root);
  mockFixturePng(root);
  h.figma.missingLocalFonts = ['Beau Rivage'];
  const flatten = h.figma.flatten;
  h.figma.flatten = (nodes, parent) => {
    if (nodes[0].name === mixed.name) throw new Error('Cannot flatten');
    return flatten(nodes, parent);
  };
  const run = target => h.run(true,false,true,false,{target,skipReferences:true});
  const result = await run('web');
  assert.deepEqual(h.messages.filter(m => m.type === 'check-web-fonts').map(m => m.families), [['Arial','Beau Rivage']]);
  assert.deepEqual(result.ship.texts.map(n => n.sourceId), [normal.id]);
  assert.deepEqual(result.ship.nodes.map(n => n.sourceId), [title.id]);
  assert.deepEqual(result.images.map(n => n.sourceId), [mixed.id]);
  assert.equal((await run('aep')).ship.texts.length, 3);
  assert.ok(!h.messages.some(m => m.type === 'check-web-fonts'));
  h.figma.missingLocalFonts = [];
  assert.equal((await run('web')).ship.texts.length, 3);
  // If the UI never replies to check-web-fonts, export must recover via timeout instead of deadlocking.
  const origPost = h.figma.ui.postMessage;
  h.figma.ui.postMessage = m => {
    if (m.type === 'check-web-fonts') return;
    origPost(m);
  };
  try {
    const recovered = await h.run(true, false, true, false, {target: 'web', skipReferences: true, fontCheckTimeoutMs: 50});
    assert.equal(recovered.ship.texts.length, 3);
  } finally {
    h.figma.ui.postMessage = origPost;
  }
}

async function check() {
  await checkLocalFonts();
  for (const target of ['ae','aep','psd','web']) {
    const packet = await mixed(target);
    if (target === 'web') {
      const {counts} = require('../scripts/web/writer.cjs').renderWebBundle(packet);
      assert.deepEqual([counts.texts, counts.shapes, counts.images], [1, 1, 2]);
    }
    if (target === 'psd') {
      for (const photoshopTransfer of [false, true]) {
        const {counts} = await require('../scripts/psd/writer.cjs').buildPsdBuffer(packet, {photoshopTransfer});
        assert.deepEqual([counts.texts, counts.shapes, counts.images], [1, 1, 2]);
      }
    }
  }
  await mixed('ae', false);
  const solo = text('单独选择', true);
  const h = harness(solo);
  const flatten = h.figma.flatten;
  h.figma.flatten = () => {throw new Error('Missing font');};
  const fallback = await h.run(true, false, false, false, {target:'web', outlineTexts:true});
  assert.equal(fallback.images.length, 1);
  assert.equal(fallback.images[0].sourceId, solo.id);
  assert.equal(fallback.ship.texts.length, 0);
  h.figma.flatten = flatten;
  assert.equal((await h.run()).ship.nodes.length, 1);
  assert.equal((await h.run(true, false, true, true)).images.length, 1);
  solo.hasMissingFont = false;
  assert.equal((await h.run()).ship.texts.length, 1);
  assert.equal((await h.run(true,false,true,false,{outlineTexts:true})).ship.nodes.length, 1);
  console.log('PASS: per-layer missing fonts, outlines, PNG fallback, source identity and normal text modes');
}

module.exports = {mixed};
if (require.main === module) check().catch(error => { console.error(error); process.exitCode = 1; });
