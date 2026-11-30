'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
  return {
    children: [],
    classList: { add() {}, toggle() {} },
    appendChild(child) { this.children.push(child); },
    setAttribute() {},
  };
}

async function check() {
  const elements = new Map();
  const timers = [];
  const state = enabled => ['单帧', '选项', '全片', '蒙版'].map(text => ({ enabled, text }));
  const quickComp = {
    state: state(true),
    tabs: [{ name: 'tabQuickComp', children: [
      { id: 4, type: 'panel', text: '裁剪合成', row: true, children: [
        { id: 0, type: 'button', text: '单帧' },
        { id: 2, type: 'button', text: '全片' },
        { id: 3, type: 'button', text: '蒙版' },
      ] },
      { id: 1, type: 'button', text: '选项' },
    ] }],
  };
  let bridgeCalls = 0;
  const window = { __adobe_cep__: {
    getSystemPath: () => 'file:///C:/F2A',
    addEventListener() {},
    evalScript(script, respond) {
      if (script.endsWith('F2AAeToolsHost.open();')) return respond('ERROR: 未找到 AETools');
      if (script.endsWith('F2AQuickCompHost.open();')) return respond(JSON.stringify(quickComp));
      bridgeCalls++;
      if (script === 'F2AQuickCompHost.invoke(0,{"ctrl":true,"shift":false,"alt":true})') {
        return respond(JSON.stringify({ state: state(false), busy: true }));
      }
      assert.equal(script, 'F2AQuickCompHost.refresh()');
      respond(JSON.stringify({ state: state(true), busy: false }));
    },
  } };
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    createElement: element,
    createDocumentFragment: element,
  };
  const script = fs.readFileSync(path.join(__dirname, '../client/aeToolsPanel.js'), 'utf8');
  const storage = new Map([['f2a.aeToolsPage', 'tabQuickComp']]);
  const localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  vm.runInNewContext(script, { window, document, localStorage, setTimeout: fn => timers.push(fn) });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  window.F2AAeToolsPanel.open();
  await flush();
  assert.equal(elements.get('f2t-status').textContent, '未找到 AETools');

  const [nav, pages] = elements.get('f2t-workspace').children;
  assert.equal(nav.children.length, 4);
  assert.equal(storage.get('f2a.aeToolsPage'), 'tabExport');
  const [quickSection, exportSection] = pages.children[0].children;
  assert.equal(quickSection.className, 'f2t-group f2t-quickcomp');
  assert.equal(exportSection.className, 'f2t-controls');
  const [heading, cropRow, options] = quickSection.children[0].children;
  const [crop] = cropRow.children;
  assert.equal(heading.textContent, 'QuickComp');
  assert.equal(cropRow.className, 'f2t-row');
  assert.deepEqual(cropRow.children.map(button => button.textContent), ['单帧裁切', '全片裁切', '蒙版裁切']);
  assert.equal(crop.disabled, false);
  crop.onclick({ ctrlKey: true, metaKey: false, shiftKey: false, altKey: true });
  await flush();
  assert.equal(crop.disabled, true);
  assert.equal(options.disabled, true);
  assert.equal(timers.length, 1);
  timers.shift()();
  await flush();
  assert.equal(crop.disabled, false);
  assert.equal(options.disabled, false);
  assert.equal(crop.textContent, '单帧裁切');
  assert.equal(timers.length, 0);
  assert.equal(bridgeCalls, 2);
  console.log('PASS: QuickComp mounts before export tools and retains modifiers and crop state');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
