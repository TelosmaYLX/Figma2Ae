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
  const alerts = [];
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
    Error: ExtendScriptError,
    app: { project: { get activeItem() { projectReads++; return null; } } },
    Socket: function () { standaloneChecks++; throw new Error('Unexpected AETools update check'); },
    alert: message => alerts.push(message),
  });
  vm.runInContext(bridge, context);
  const host = context.F2AAeToolsHost;
  const raw = host.open();
  assert.ok(raw.startsWith('{'), raw);
  const model = JSON.parse(raw);
  assert.deepEqual(model.tabs.map(tab => tab.name), ['tabExport', 'tabNewbie', 'tabTools', 'tabSettings']);
  const controls = node => [node, ...node.children.flatMap(controls)];
  const exportControls = controls(model.tabs[0]);
  assert.equal(exportControls.find(node => node.name === 'version').text, version);
  const exportButton = exportControls.find(node => node.name === 'exportButton');
  assert.equal(JSON.parse(host.invoke(exportButton.id, null)).error, undefined);
  assert.equal(sourceReads, 1);
  assert.equal(standaloneChecks, 0);
  assert.ok(projectReads > 0, 'Export must reach the original project validation');
  assert.equal(alerts.length, 1);
}

const versionPattern = /var VERSION_STRING = ['"](v\d+\.\d+\.\d+)['"]/;
check(source, source.match(versionPattern)[1]);
check(source.replace(versionPattern, "var VERSION_STRING = 'v99.1.2'")
  .replace(/AETools\d+_buildUI/g, 'AETools9912_buildUI'), 'v99.1.2');
console.log('PASS: bundled AETools runs from F2A, uses the script version and skips the standalone update check');
