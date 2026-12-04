'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const directory = path.join(__dirname, '../host/aetools');
const bridge = fs.readFileSync(path.join(directory, 'bridge.jsx'), 'utf8');
const source = fs.readFileSync(path.join(directory, 'AETools.jsx'), 'utf8');
const installed = 'C:/F2A CEP/host/aetools';

function checkManualExports(context, click) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'f2a-aetools-export-'));
  let pick;
  let replace = false;
  const prompts = [];
  const opened = [];
  class Entry {
    constructor(name) {
      this.fsName = path.resolve(name);
      assert.ok(this.fsName.startsWith(tmp + path.sep));
      this.fullName = this.fsName.split(path.sep).join('/');
    }
    get exists() { return fs.existsSync(this.fsName); }
  }
  class TestFile extends Entry {
    static saveDialog() { return pick; }
    open() { return true; }
    write(data) { fs.writeFileSync(this.fsName, data); }
    close() {}
    remove() { fs.unlinkSync(this.fsName); return true; }
  }
  class TestFolder extends Entry {
    create() { fs.mkdirSync(this.fsName, { recursive: true }); return true; }
    remove() { fs.rmdirSync(this.fsName); return true; }
    getFiles() {
      return fs.readdirSync(this.fsName, { withFileTypes: true }).map(entry =>
        new (entry.isDirectory() ? TestFolder : TestFile)(path.join(this.fsName, entry.name)));
    }
    execute() { opened.push(this.fsName); }
  }
  context.File = TestFile;
  context.Folder = TestFolder;
  context.app.version = '26.0';
  context.confirm = message => { prompts.push(message); return replace; };
  const comp = new context.CompItem();
  comp.name = 'intro';
  comp.selectedLayers = [new context.AVLayer({ source: new context.CompItem() })];
  const project = context.app.project = { activeItem: comp };
  let markAttempts = 0;
  context.app.beginUndoGroup = () => { markAttempts++; };
  try {
    click('exportButton');
    assert.deepEqual(fs.readdirSync(tmp), []);
    assert.deepEqual(prompts, []);

    for (const [radio, scale, suffix, ext] of [
      ['webRadio', null, 'web', 'html'],
      ['webRadio', 'halfPixelCheck', 'web_0.5X', 'html'],
      ['webRadio', 'standardPixelCheck', 'web_0.75X', 'html'],
      ['canvasRadio', null, 'canvas', 'json'],
      ['cocosRadio', null, 'cocos', 'json'],
    ]) {
      click(radio);
      if (scale) click(scale, true);
      pick = { parent: { fullName: tmp }, displayName: 'demo.' + ext };
      fs.writeFileSync(path.join(tmp, pick.displayName), 'selected');
      const folder = path.join(tmp, 'demo_' + suffix);
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, 'keep.txt'), 'original');
      click('exportButton');
      assert.equal(prompts.length, 1);
      assert.ok(prompts.pop().includes(folder));
      assert.equal(fs.readFileSync(path.join(folder, 'keep.txt'), 'utf8'), 'original');
      assert.equal(fs.readFileSync(path.join(tmp, pick.displayName), 'utf8'), 'selected');
    }
    assert.equal(markAttempts, 0);
    assert.deepEqual(opened, []);

    project.activeItem = null;
    project.selection = [comp, Object.assign(new context.CompItem(), { name: 'outro' })];
    const destination = path.join(tmp, 'demo_cocos');
    replace = true;
    click('exportToMultiInProjectButton');
    assert.deepEqual(opened, [destination]);
    assert.equal(prompts.length, 1);
    assert.equal(fs.existsSync(path.join(destination, 'keep.txt')), false);
    for (const name of ['intro', 'outro']) {
      assert.ok(fs.existsSync(path.join(destination, name, name + '.json')));
      assert.ok(fs.existsSync(path.join(destination, name, name + '_map.json')));
    }
    assert.equal(fs.readFileSync(path.join(tmp, 'demo.json'), 'utf8'), 'selected');

    pick.displayName = 'new';
    fs.mkdirSync(path.join(tmp, 'new_cocos'));
    click('exportToMultiInProjectButton');
    assert.equal(opened[1], path.join(tmp, 'new_cocos'));
    assert.equal(prompts.length, 1, 'an empty folder needs no overwrite prompt');

    click('webRadio');
    click('pxRadio');
    project.activeItem = Object.assign(new context.CompItem(), {
      markerProperty: { numKeys: 0 },
      selectedLayers: project.selection.map(source => new context.AVLayer({ source })),
    });
    pick.displayName = 'demo.html';
    click('exportToMultiInCompoundButton');
    const web = path.join(tmp, 'demo_web_0.75X');
    assert.equal(opened[2], web);
    assert.equal(prompts.length, 2);
    for (const name of ['intro', 'outro']) {
      assert.ok(fs.existsSync(path.join(web, name + '_px', name + '.html')));
    }
    assert.equal(fs.readFileSync(path.join(tmp, 'demo.html'), 'utf8'), 'selected');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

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
  checkManualExports(context, (name, value) => {
    const id = allControls.find(node => node.name === name).id;
    assert.equal(JSON.parse(host.invoke(id, value)).error, undefined);
  });
}

const versionPattern = /var VERSION_STRING = ['"](v\d+\.\d+\.\d+)['"]/;
check(source, source.match(versionPattern)[1]);
check(source.replace(versionPattern, "var VERSION_STRING = 'v99.1.2'")
  .replace('autoNoBrainMarkCheck.value = false;', 'autoNoBrainMarkCheck.value = true;')
  .replace(/AETools\d+_buildUI/g, 'AETools9912_buildUI'), 'v99.1.2');
console.log('PASS: bundled AETools controls, export destinations, overwrite confirmation and cancellation');
