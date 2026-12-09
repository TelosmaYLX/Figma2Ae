'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {randomUUID} = require('node:crypto');
const autostartService = require('../client/autostartService.js');

const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

async function verifyPowerShellSyntax() {
  for (const script of ['set-autostart.ps1', 'start-aep-export.ps1', 'install-f2a.ps1', 'install-aep-component.ps1']) {
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:F2A_SCRIPT, [ref]$null, [ref]$e); if ($e) { $e; exit 1 }'],
    {windowsHide: true, env: {...process.env, F2A_SCRIPT: path.join(root, 'scripts', script)}});
  }
}

async function verifyRegistryLifecycle() {
  const scratch = fs.realpathSync.native(await fsp.mkdtemp(path.join(os.tmpdir(), 'F2A 自启测试 ')));
  const regRoot = 'HKCU:\\Software\\F2A-AutoStartTest-' + randomUUID();
  const env = {...process.env, F2A_AUTOSTART_REG_ROOT: regRoot};
  try {
    const installDir = path.join(scratch, '安装 目录');
    const relocatedDir = path.join(scratch, '迁移 目录');
    const workspaceDir = path.join(scratch, '源码 目录');
    for (const dir of [installDir, relocatedDir, workspaceDir]) {
      await fsp.mkdir(path.join(dir, 'scripts'), {recursive: true});
      await fsp.mkdir(path.join(dir, '.venv-aep', 'Scripts'), {recursive: true});
      await fsp.copyFile(path.join(root, 'scripts/set-autostart.ps1'), path.join(dir, 'scripts/set-autostart.ps1'));
      await fsp.copyFile(path.join(root, 'scripts/autostart-aep.pyw'), path.join(dir, 'scripts/autostart-aep.pyw'));
      await fsp.writeFile(path.join(dir, '.venv-aep/Scripts/pythonw.exe'), '');
    }
    await fsp.mkdir(path.join(workspaceDir, '.git'), {recursive: true});

    // 1. Fresh state: unset & disabled.
    const initial = await autostartService.status(installDir, {env});
    assert.equal(initial.enabled, false);
    assert.equal(initial.registered, false);
    assert.equal(initial.preference, 'unset');
    assert.equal(initial.isWorkspace, false);

    // 2. Sync on formal install defaults to enabled.
    const synced = await autostartService.sync(installDir, {env});
    assert.equal(synced.enabled, true);
    assert.equal(synced.registered, true);
    assert.equal(synced.disabledByTaskManager, false);
    assert.equal(synced.preference, 'enabled');
    assert.ok(synced.command.includes(path.join(installDir, '.venv-aep', 'Scripts', 'pythonw.exe')));
    assert.ok(synced.command.includes(path.join(installDir, 'scripts', 'autostart-aep.pyw')));
    assert.match(synced.command, /--node "/);

    // 3. Explicit disable persists opt-out across future syncs (e.g. upgrades).
    const disabled = await autostartService.disable(installDir, {env});
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.registered, false);
    assert.equal(disabled.preference, 'disabled');
    const syncedAfterDisable = await autostartService.sync(installDir, {env});
    assert.equal(syncedAfterDisable.enabled, false);
    assert.equal(syncedAfterDisable.registered, false);
    assert.equal(syncedAfterDisable.preference, 'disabled');

    // 4. Explicit enable turns it back on.
    const reenabled = await autostartService.enable(installDir, {env});
    assert.equal(reenabled.enabled, true);
    assert.equal(reenabled.preference, 'enabled');

    // 5. Simulated Windows Task Manager disable (StartupApproved\Run first byte = 0x03).
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      'New-Item -Path ($env:F2A_AUTOSTART_REG_ROOT + "\\StartupApproved\\Run") -Force | Out-Null; ' +
      'New-ItemProperty -Path ($env:F2A_AUTOSTART_REG_ROOT + "\\StartupApproved\\Run") -Name F2AExportService -PropertyType Binary -Value ([byte[]](3,0,0,0,0,0,0,0,0,0,0,0)) -Force | Out-Null'],
    {windowsHide: true, env});
    const tmStatus = await autostartService.status(installDir, {env});
    assert.equal(tmStatus.registered, true);
    assert.equal(tmStatus.disabledByTaskManager, true);
    assert.equal(tmStatus.enabled, false);

    // Passive sync refreshes relocated path but respects Task Manager disable.
    const tmSync = await autostartService.sync(relocatedDir, {env});
    assert.equal(tmSync.disabledByTaskManager, true);
    assert.equal(tmSync.enabled, false);
    assert.ok(tmSync.command.includes(path.join(relocatedDir, 'scripts', 'autostart-aep.pyw')));

    // Explicit enable clears Task Manager disabled flag and re-enables.
    const tmCleared = await autostartService.enable(relocatedDir, {env});
    assert.equal(tmCleared.disabledByTaskManager, false);
    assert.equal(tmCleared.enabled, true);

    // 6. Workspace checkout guard: Sync is read-only; Enable/Disable reject without AllowWorkspace.
    const wsSync = await autostartService.sync(workspaceDir, {env});
    assert.equal(wsSync.isWorkspace, true);
    assert.equal(wsSync.enabled, true, 'workspace sync must not mutate formal install entry');
    assert.ok(wsSync.command.includes(path.join(relocatedDir, 'scripts', 'autostart-aep.pyw')));
    await assert.rejects(autostartService.enable(workspaceDir, {env}), /源码开发版/);
    await assert.rejects(autostartService.disable(workspaceDir, {env}), /源码开发版/);
  } finally {
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      'if (Test-Path -LiteralPath $env:F2A_AUTOSTART_REG_ROOT) { Remove-Item -LiteralPath $env:F2A_AUTOSTART_REG_ROOT -Recurse -Force }'],
    {windowsHide: true, env}).catch(() => {});
    await fsp.rm(scratch, {recursive: true, force: true});
  }
}

async function verifyLauncherEndToEnd() {
  const pythonw = path.join(root, '.venv-aep', 'Scripts', 'pythonw.exe');
  const python = path.join(root, '.venv-aep', 'Scripts', 'python.exe');
  assert.ok(fs.existsSync(pythonw), '.venv-aep/Scripts/pythonw.exe must exist');

  // Verify Python syntax and writable fallback + log rotation unit logic directly.
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-autostart-py-'));
  const port = await freePort();
  const mutexName = 'Local\\F2A-AutoStart-Test-' + randomUUID();
  const logDir = path.join(scratch, 'logs');
  let spawnedPid = null;
  try {
    await fsp.mkdir(logDir, {recursive: true});
    // Seed 5 older fake log pairs to verify rotation keeps only the newest entries.
    const baseTime = Date.now() / 1000 - 100;
    for (let i = 1; i <= 5; i++) {
      const out = path.join(logDir, `service-${port}-2026010${i}-000000-000.out.log`);
      const err = path.join(logDir, `service-${port}-2026010${i}-000000-000.err.log`);
      await fsp.writeFile(out, 'old ' + i);
      await fsp.writeFile(err, '');
      await fsp.utimes(out, baseTime + i, baseTime + i);
      await fsp.utimes(err, baseTime + i, baseTime + i);
    }

    // Launch real aep-server.cjs via pythonw.exe (windowless) on an isolated test port.
    const started = Date.now();
    await run(pythonw, [
      path.join(root, 'scripts/autostart-aep.pyw'),
      '--project-root', root,
      '--node', process.execPath,
      '--port', String(port),
      '--log-dir', logDir,
      '--keep-logs', '3',
      '--wait-seconds', '10',
      '--mutex-name', mutexName,
    ], {windowsHide: true, timeout: 15000});
    assert.ok(Date.now() - started < 12000, 'pythonw launcher exits immediately once the service is healthy');

    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.service, 'f2a-aep');
    assert.equal(health.version, 3);

    // Find the test node process bound to this port so we can cleanly terminate it in finally.
    const findOut = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $c.OwningProcess }`],
    {windowsHide: true});
    spawnedPid = Number(findOut.stdout.trim()) || null;
    assert.ok(spawnedPid > 0, 'aep-server node process should be listening on test port');

    // Rotation should keep 2 previous runs + 1 newly created run = 3 runs (6 files).
    const logsAfterFirst = (await fsp.readdir(logDir)).filter(f => f.startsWith(`service-${port}-`)).sort();
    assert.equal(logsAfterFirst.length, 6, 'log rotation keeps newest 3 runs (out+err pairs): ' + logsAfterFirst.join(', '));
    assert.ok(!logsAfterFirst.some(f => f.includes('20260101') || f.includes('20260102') || f.includes('20260103')));

    // Second invocation sees healthy service and returns immediately without creating new logs.
    await run(pythonw, [
      path.join(root, 'scripts/autostart-aep.pyw'),
      '--project-root', root,
      '--node', process.execPath,
      '--port', String(port),
      '--log-dir', logDir,
      '--keep-logs', '3',
      '--mutex-name', mutexName,
    ], {windowsHide: true, timeout: 5000});
    const logsAfterSecond = (await fsp.readdir(logDir)).filter(f => f.startsWith(`service-${port}-`)).sort();
    assert.deepEqual(logsAfterSecond, logsAfterFirst, 'second invocation is a no-op when service is already running');

    // Verify unwritable directory fallback to LOCALAPPDATA in autostart-aep.pyw.
    const fallbackOut = await run(python, ['-c', [
      'import importlib.machinery, importlib.util, os, sys, json',
      'loader = importlib.machinery.SourceFileLoader("autostart_aep", sys.argv[1])',
      'spec = importlib.util.spec_from_loader(loader.name, loader)',
      'mod = importlib.util.module_from_spec(spec)',
      'loader.exec_module(mod)',
      'orig = mod.is_writable_dir',
      'blocked = os.path.normcase(os.path.join(sys.argv[2], "artifacts", "aep-service"))',
      'mod.is_writable_dir = lambda d: False if os.path.normcase(d) == blocked else orig(d)',
      'os.environ["LOCALAPPDATA"] = sys.argv[3]',
      'print(json.dumps({"resolved": mod.resolve_log_dir(sys.argv[2], None)}))',
    ].join('; '), path.join(root, 'scripts/autostart-aep.pyw'), path.join(scratch, 'readonly-root'), path.join(scratch, 'localappdata')],
    {windowsHide: true});
    const fallback = JSON.parse(fallbackOut.stdout.trim());
    assert.equal(path.resolve(fallback.resolved), path.resolve(path.join(scratch, 'localappdata', 'F2A', 'logs')));
  } finally {
    if (spawnedPid) {
      try { process.kill(spawnedPid); } catch {}
    }
    await fsp.rm(scratch, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
}

async function verifySettingsPanel() {
  const html = fs.readFileSync(path.join(root, 'client/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'client/style.css'), 'utf8');
  const source = fs.readFileSync(path.join(root, 'client/settingsPanel.js'), 'utf8');

  // Markup checks: gear button sits after mk-update inside header actions, popover starts hidden, checkbox defaults checked.
  assert.ok(html.indexOf('id="mk-update"') < html.indexOf('id="mk-settings"'), 'settings button must sit to the right of Check Update');
  assert.match(html, /id="mk-settings"[^>]*>[\s\S]*?<svg viewBox="0 0 24 24"/, 'settings button renders a vector SVG gear icon');
  assert.match(html, /id="mk-settings-popover"[^>]*hidden/, 'settings popover starts hidden');
  assert.match(html, /type="checkbox" id="mk-autostart" checked/, 'auto-start checkbox is checked by default');
  assert.ok(html.indexOf('src="updatePanel.js"') < html.indexOf('src="settingsPanel.js"'));
  assert.match(css, /\.mk-settings-popover\{[^}]*top:calc\(100% \+ 7px\)/, 'popover drops downward below gear button');
  assert.match(css, /\.mk-settings-popover::before,\.mk-settings-popover::after/, 'popover carries an upward bubble caret');

  function makeElement(id, extra = {}) {
    const listeners = {};
    const el = {
      id, hidden: false, disabled: false, checked: true, textContent: '', attrs: {},
      focused: 0,
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      dispatch(type, ev = {}) { (listeners[type] || []).slice().forEach(fn => fn(ev)); },
      setAttribute(name, value) { el.attrs[name] = String(value); },
      focus() { el.focused++; },
      ...extra,
    };
    return el;
  }

  function mount({cep = true, platform = 'win32', isWorkspace = false, serviceMock = null} = {}) {
    const docListeners = {}, winListeners = {}, reports = [];
    const button = makeElement('mk-settings');
    const popover = makeElement('mk-settings-popover', {hidden: true});
    const checkbox = makeElement('mk-autostart', {checked: true});
    const hint = makeElement('mk-autostart-hint');
    const wrap = {contains: target => target === button || target === popover || target === checkbox};
    button.parentNode = wrap;
    const elements = {'mk-settings': button, 'mk-settings-popover': popover, 'mk-autostart': checkbox, 'mk-autostart-hint': hint};
    const extension = path.resolve('F2A test install');
    const windowObj = {
      MKReport: (msg, err) => reports.push({msg, err: !!err}),
      addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
      dispatch(type, ev = {}) { (winListeners[type] || []).slice().forEach(fn => fn(ev)); },
    };
    if (cep) windowObj.__adobe_cep__ = {getSystemPath: () => extension};
    const documentObj = {
      getElementById: id => elements[id] || null,
      addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
      dispatch(type, ev = {}) { (docListeners[type] || []).slice().forEach(fn => fn(ev)); },
    };
    vm.runInNewContext(source, {
      window: windowObj,
      document: documentObj,
      process: {platform},
      Promise,
      require(name) {
        if (name === 'path') return path;
        if (name === 'fs') return {existsSync: file => isWorkspace && path.basename(file) === '.git'};
        if (name.endsWith('autostartService.js')) return serviceMock;
        throw new Error('Unexpected require: ' + name);
      }
    });
    return {button, popover, checkbox, hint, documentObj, windowObj, reports};
  }

  // Case A: Formal Windows install — auto-syncs default enabled, popover toggle/outside/Escape/blur, toggle disable/enable & error revert.
  {
    const calls = [];
    let failNext = false;
    let state = {enabled: true, registered: true, disabledByTaskManager: false, preference: 'enabled', isWorkspace: false};
    const serviceMock = {
      sync: async () => { calls.push('sync'); return {...state}; },
      status: async () => { calls.push('status'); return {...state}; },
      disable: async () => {
        calls.push('disable');
        if (failNext) { failNext = false; throw Object.assign(new Error('denied'), {userMessage: '注册表拒绝访问'}); }
        state = {...state, enabled: false, registered: false, preference: 'disabled'};
        return {...state};
      },
      enable: async () => {
        calls.push('enable');
        state = {...state, enabled: true, registered: true, disabledByTaskManager: false, preference: 'enabled'};
        return {...state};
      },
    };
    const ui = mount({serviceMock});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['sync']);
    assert.equal(ui.checkbox.checked, true);
    assert.equal(ui.checkbox.disabled, false);
    assert.equal(ui.popover.hidden, true);

    // Click gear opens popover and refreshes status.
    ui.button.dispatch('click', {stopPropagation() {}});
    assert.equal(ui.popover.hidden, false);
    assert.equal(ui.button.attrs['aria-expanded'], 'true');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['sync', 'status']);

    // Uncheck disables auto-start and reports in log.
    ui.checkbox.checked = false;
    ui.checkbox.dispatch('change');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.checkbox.checked, false);
    assert.equal(ui.checkbox.disabled, false);
    assert.match(ui.reports.at(-1).msg, /已关闭/);

    // Check re-enables auto-start.
    ui.checkbox.checked = true;
    ui.checkbox.dispatch('change');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.checkbox.checked, true);
    assert.match(ui.reports.at(-1).msg, /已开启/);

    // Failure during toggle reverts checkbox and logs error.
    failNext = true;
    ui.checkbox.checked = false;
    ui.checkbox.dispatch('change');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.checkbox.checked, true, 'checkbox reverts when registry write fails');
    assert.equal(ui.reports.at(-1).err, true);
    assert.match(ui.reports.at(-1).msg, /注册表拒绝访问/);

    // Task Manager disable surfaces specific hint on reopen.
    state = {...state, enabled: false, disabledByTaskManager: true};
    ui.documentObj.dispatch('keydown', {key: 'Escape'});
    assert.equal(ui.popover.hidden, true);
    assert.equal(ui.button.focused, 1);
    ui.button.dispatch('click', {stopPropagation() {}});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.checkbox.checked, false);
    assert.match(ui.hint.textContent, /任务管理器/);

    // Outside click and window blur close popover.
    ui.documentObj.dispatch('click', {target: {id: 'outside'}});
    assert.equal(ui.popover.hidden, true);
    ui.button.dispatch('click', {stopPropagation() {}});
    assert.equal(ui.popover.hidden, false);
    ui.windowObj.dispatch('blur');
    assert.equal(ui.popover.hidden, true);
  }

  // Case B: Workspace (.git) panel — read-only status only, never calls sync/enable/disable.
  {
    const calls = [];
    const ui = mount({
      isWorkspace: true,
      serviceMock: {
        sync: async () => { calls.push('sync'); return {}; },
        status: async () => { calls.push('status'); return {enabled: false, registered: false, preference: 'unset', isWorkspace: true}; },
        enable: async () => { calls.push('enable'); return {}; },
        disable: async () => { calls.push('disable'); return {}; },
      }
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['status']);
    assert.equal(ui.checkbox.disabled, true);
    assert.equal(ui.checkbox.checked, true);
    assert.match(ui.hint.textContent, /源码开发版/);
  }

  // Case C: Non-CEP preview mode & macOS CEP.
  {
    const preview = mount({cep: false});
    assert.equal(preview.checkbox.checked, true);
    preview.button.dispatch('click', {stopPropagation() {}});
    assert.equal(preview.popover.hidden, false);

    const mac = mount({cep: true, platform: 'darwin'});
    assert.equal(mac.checkbox.checked, false);
    assert.equal(mac.checkbox.disabled, true);
    assert.match(mac.hint.textContent, /Windows/);
  }
}

async function main() {
  await verifyPowerShellSyntax();
  await verifyRegistryLifecycle();
  await verifyLauncherEndToEnd();
  await verifySettingsPanel();
  console.log('PASS: autostart launcher (pythonw), log rotation/fallback, Windows registry & Task Manager states, workspace guard, and AE settings popover UI');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
