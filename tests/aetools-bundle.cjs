'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const directory = path.join(__dirname, '../host/aetools');
const bridge = fs.readFileSync(path.join(directory, 'bridge.jsx'), 'utf8');
const source = fs.readFileSync(path.join(directory, 'AETools.jsx'), 'utf8');
const installed = 'C:/F2A CEP/host/aetools';

function check(script, version) {
  let sourceReads = 0;
  let projectReads = 0;
  let standaloneChecks = 0;
  let activeItem = null;
  const alerts = [];
  function CompItem() {}
  function AVLayer(init) { Object.assign(this, init); }
  function MarkerValue(comment) { this.comment = comment; }
  class ExtendScriptError extends Error {
    constructor(message) {
      super(message);
      this.description = this.message;
    }
  }
  function File(name) { this.name = name; this.parent = { fullName: path.posix.dirname(name) }; }
  File.prototype.open = function () { return this.name === installed + '/AETools.jsx'; };
  File.prototype.read = function () { sourceReads++; return script; };
  File.prototype.close = function () {};

  const context = vm.createContext({
    $: { fileName: installed + '/bridge.jsx' },
    // ExtendScript lets the script create these tables with bare assignments.
    _pystr: undefined,
    _pyvalue: undefined,
    File,
    CompItem,
    AVLayer,
    MarkerValue,
    Error: ExtendScriptError,
    app: {
      project: { get activeItem() { projectReads++; return activeItem; } },
      beginUndoGroup() {},
      endUndoGroup() {},
    },
    Socket: function () { standaloneChecks++; throw new Error('Unexpected AETools update check'); },
    alert: message => alerts.push(message),
  });
  vm.runInContext(bridge, context);
  const host = context.F2AAeToolsHost;
  const raw = host.open();
  assert.ok(raw.startsWith('{'), raw);
  const model = JSON.parse(raw);
  assert.deepEqual(model.tabs.map(tab => tab.name), ['tabExport', 'tabSettings']);
  const controls = node => [node, ...node.children.flatMap(controls)];
  const exportControls = controls(model.tabs[0]);
  assert.equal(exportControls.find(node => node.name === 'version').text, version);
  const exportTools = exportControls.find(node => node.name === 'panel1');
  const anchorRow = exportTools.children.find(node => node.name === 'anchorLeft');
  assert.equal(anchorRow.row, true);
  assert.deepEqual(anchorRow.children.map(node => node.name), ['btnAnchorExtract', 'btnAnchorApply']);
  const manualMarkPanel = exportControls.find(node => node.name === 'panel2');
  const spriteRow = manualMarkPanel.children.find(node => node.name === 'groupQuick');
  assert.equal(spriteRow.row, true);
  assert.deepEqual(spriteRow.children.map(node => node.name), [
    'spriteMarkerButton', 'btnSpriteMarkerHelp', 'quickLoopSprite', 'spriteFromCurrentCheck', 'spritePlusOneCheck',
  ]);

  assert.deepEqual(model.tabs[1].children.map(node => node.name), [
    'panelUnifiedRename',
    'panelParentTools',
    'panelQuickTool',
    'panelProjectTool',
    'panelMemoryTool',
    'panel3',
    'panel4',
    'extraPanel',
    'atlasPanel',
  ]);
  const allControls = model.tabs.flatMap(controls);
  for (const removed of ['panelAnchorHelper', 'quickShotPanelNewbie', 'panelPrecompTool', 'sitePanel', 'noBrainMarkerButtonNewbie']) {
    assert.ok(!allControls.some(node => node.name === removed), `${removed} should be hidden`);
  }

  const atlasControls = controls(model.tabs[1]);
  const rectangle = atlasControls.find(node => node.name === 'rectangleRadio');
  const pixelSquare = atlasControls.find(node => node.name === 'pixelSquareRadio');
  assert.equal(model.state[rectangle.id].value, false);
  assert.equal(model.state[pixelSquare.id].value, true);
  host.invoke(rectangle.id, true);
  const changed = JSON.parse(host.open()).state;
  assert.equal(changed[rectangle.id].value, true);
  assert.equal(changed[pixelSquare.id].value, false);

  const exportButton = exportControls.find(node => node.name === 'exportButton');
  assert.equal(JSON.parse(host.invoke(exportButton.id, null)).error, undefined);
  assert.equal(sourceReads, 1);
  assert.equal(standaloneChecks, 0);
  assert.ok(projectReads > 0, 'Export must reach the original project validation');
  assert.equal(alerts.length, 1);

  activeItem = new CompItem();
  activeItem.time = 0.25;
  activeItem.selectedLayers = [{ name: 'Anchor source', anchorPoint: { value: [12, 34] } }];
  const [copy, paste] = anchorRow.children;
  assert.equal(JSON.parse(host.invoke(copy.id, null)).error, undefined);
  let applied;
  activeItem.selectedLayers = [{ anchorPoint: {
    isTimeVarying: true,
    setValueAtTime(time, value) { applied = [time, ...value]; },
  } }];
  assert.equal(JSON.parse(host.invoke(paste.id, null)).error, undefined);
  assert.deepEqual(applied, [0.25, 12, 34]);

  let spriteMarker;
  activeItem.frameRate = 30;
  activeItem.workAreaStart = 0;
  activeItem.workAreaDuration = 1;
  activeItem.selectedLayers = [new AVLayer({
    inPoint: 0,
    outPoint: 1,
    marker: {
      numKeys: 0,
      setValueAtTime(time, marker) { spriteMarker = [time, marker.comment]; },
    },
  })];
  const [spriteButton, , quickLoop, , spritePlusOne] = spriteRow.children;
  host.invoke(quickLoop.id, false);
  host.invoke(spritePlusOne.id, true);
  assert.equal(JSON.parse(host.invoke(spriteButton.id, null)).error, undefined);
  assert.deepEqual(spriteMarker, [0, 'Sprite:31;false']);
}

const versionPattern = /var VERSION_STRING = ['"](v\d+\.\d+\.\d+)['"]/;
check(source, source.match(versionPattern)[1]);
check(source.replace(versionPattern, "var VERSION_STRING = 'v99.1.2'")
  .replace(/AETools\d+_buildUI/g, 'AETools9912_buildUI'), 'v99.1.2');
console.log('PASS: bundled AETools layout, pixel-square atlas default, anchor copy/paste and F2A update ownership');
