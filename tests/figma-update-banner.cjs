'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {once} = require('node:events');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const aepServer = require('../scripts/aep-server.cjs');
const {createDocument} = require('./fake-dom.cjs');

const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

async function verifyUpdateScriptSyntax() {
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-ps-check-'));
  try {
    const target = path.join(scratch, 'F2A');
    await fsp.mkdir(path.join(target, 'scripts'), {recursive: true});
    const server = aepServer.start({port: 0, quiet: true, installDir: target});
    await once(server, 'listening');
    let expectedInstallId;
    try {
      const health = await (await fetch('http://127.0.0.1:' + server.address().port + '/health')).json();
      expectedInstallId = health.installId;
      assert.match(expectedInstallId, /^[a-f0-9]{16}$/);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
      $e = $null
      $ast = [System.Management.Automation.Language.Parser]::ParseFile($env:F2A_SCRIPT, [ref]$null, [ref]$e)
      if ($e) { $e; exit 1 }
      foreach ($name in @('Get-InstallId', 'Test-MatchesServerCommandLine')) {
        $fn = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
        if (-not $fn) { throw "Missing helper: $name" }
        Invoke-Expression $fn.Extent.Text
      }
      $psId = Get-InstallId $env:F2A_TARGET
      if ($psId -ne $env:F2A_INSTALL_ID) { throw "installId mismatch: $psId vs $($env:F2A_INSTALL_ID)" }
      $canonical = [IO.Path]::GetFullPath((Join-Path $env:F2A_TARGET 'scripts\\aep-server.cjs'))
      $shortCmd = 'D:\\Node\\node.exe ' + (Join-Path $env:F2A_TARGET 'scripts\\aep-server.cjs')
      $slashCmd = '"C:\\Program Files\\nodejs\\node.exe" "' + ((Join-Path $env:F2A_TARGET 'scripts/aep-server.cjs') -replace '\\\\', '/') + '"'
      $otherCmd = 'node.exe C:\\Other\\F2A\\scripts\\aep-server.cjs'
      if (-not (Test-MatchesServerCommandLine $shortCmd $canonical)) { throw "Failed to match short path cmdline: $shortCmd" }
      if (-not (Test-MatchesServerCommandLine $slashCmd $canonical)) { throw "Failed to match forward-slash cmdline: $slashCmd" }
      if (Test-MatchesServerCommandLine $otherCmd $canonical) { throw "Falsely matched unrelated cmdline" }
    `], {windowsHide: true, env: {...process.env, F2A_SCRIPT: path.join(root, 'scripts/update-f2a.ps1'), F2A_TARGET: target, F2A_INSTALL_ID: expectedInstallId}});

    // Also verify install-f2a.ps1's self-contained residual-service fallback helpers.
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
      $e = $null
      $ast = [System.Management.Automation.Language.Parser]::ParseFile($env:F2A_INSTALL_SCRIPT, [ref]$null, [ref]$e)
      if ($e) { $e; exit 1 }
      foreach ($name in @('Get-F2AInstallId', 'Test-F2AServerCommandLine')) {
        $fn = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
        if (-not $fn) { throw "Missing helper in install-f2a.ps1: $name" }
        Invoke-Expression $fn.Extent.Text
      }
      $psId = Get-F2AInstallId $env:F2A_TARGET
      if ($psId -ne $env:F2A_INSTALL_ID) { throw "install-f2a installId mismatch: $psId vs $($env:F2A_INSTALL_ID)" }
      $canonical = [IO.Path]::GetFullPath((Join-Path $env:F2A_TARGET 'scripts\\aep-server.cjs'))
      $shortCmd = 'D:\\Node\\node.exe ' + (Join-Path $env:F2A_TARGET 'scripts\\aep-server.cjs')
      $slashCmd = '"C:\\Program Files\\nodejs\\node.exe" "' + ((Join-Path $env:F2A_TARGET 'scripts/aep-server.cjs') -replace '\\\\', '/') + '"'
      if (-not (Test-F2AServerCommandLine $shortCmd $canonical)) { throw "install-f2a failed to match short path cmdline" }
      if (-not (Test-F2AServerCommandLine $slashCmd $canonical)) { throw "install-f2a failed to match forward-slash cmdline" }
    `], {windowsHide: true, env: {...process.env, F2A_INSTALL_SCRIPT: path.join(root, 'scripts/install-f2a.ps1'), F2A_TARGET: target, F2A_INSTALL_ID: expectedInstallId}});
  } finally {
    await fsp.rm(scratch, {recursive: true, force: true});
  }
}

async function verifyServerUpdateRoutes() {
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-self-update-'));
  try {
    // 1. Source workspace (.git present): reports canInstall=false and refuses /update/install.
    const wsDir = path.join(scratch, 'workspace');
    await fsp.mkdir(path.join(wsDir, '.git'), {recursive: true});
    await fsp.writeFile(path.join(wsDir, 'version.json'), '{"version":"1.3.4"}');
    const wsServer = aepServer.start({
      port: 0, quiet: true, installDir: wsDir,
      updateStatusFile: path.join(scratch, 'ws-status.json'),
      updater: {async check() { return {version: '1.4.0', notes: 'Notes', sha256: 'a'.repeat(64), url: 'https://example.test/x.zip'}; }}
    });
    await once(wsServer, 'listening');
    try {
      const base = 'http://127.0.0.1:' + wsServer.address().port;
      const health = await (await fetch(base + '/health')).json();
      assert.equal(health.appVersion, '1.3.4');
      assert.equal(health.canUpdate, false);
      assert.equal(health.updateSupported, true);
      const checked = await (await fetch(base + '/update/check')).json();
      assert.equal(checked.canInstall, false);
      assert.equal(checked.installed, '1.3.4');
      const refused = await fetch(base + '/update/install', {method: 'POST'});
      assert.equal(refused.status, 400);
      assert.match((await refused.json()).error, /源码开发版/);
    } finally {
      wsServer.closeAllConnections();
      await new Promise(resolve => wsServer.close(resolve));
    }

    // 2. Formal install: check, cache, download/checksum failure, detached install handoff & status reporting.
    const installDir = path.join(scratch, 'installed');
    await fsp.mkdir(installDir, {recursive: true});
    await fsp.writeFile(path.join(installDir, 'package-manifest.json'), JSON.stringify({name: 'F2A-Windows-x64', version: '1.3.4'}));
    const statusFile = path.join(scratch, 'status', 'update-status.json');
    let checkCalls = 0, failPrepare = false;
    const launched = [];
    const available = {version: '1.4.0', notes: '新增直接更新', sha256: 'b'.repeat(64), url: 'https://github.com/TelosmaYLX/Figma2Ae/releases/download/v1.4.0/F2A-Windows-x64-v1.4.0.zip'};
    const server = aepServer.start({
      port: 0, quiet: true, installDir, updateStatusFile: statusFile,
      updater: {
        async check(installed) {
          checkCalls++;
          return installed === '1.4.0' ? null : available;
        },
        async prepareArchive(update) {
          if (failPrepare) {
            failPrepare = false;
            throw Object.assign(new Error('checksum mismatch'), {userMessage: '安装包校验失败。'});
          }
          const dir = await fsp.mkdtemp(path.join(scratch, 'archive-'));
          const archive = path.join(dir, 'F2A-Windows-x64.zip');
          await fsp.writeFile(archive, 'zip-bytes');
          return {temporary: dir, archive};
        },
        async cleanupTemporary(dir) { await fsp.rm(dir, {recursive: true, force: true}); },
        launchDetachedInstaller(ext, update, archive, opts) {
          launched.push({ext, update, archive, opts});
        }
      }
    });
    await once(server, 'listening');
    try {
      const base = 'http://127.0.0.1:' + server.address().port;
      const health = await (await fetch(base + '/health')).json();
      assert.equal(health.appVersion, '1.3.4');
      assert.equal(health.canUpdate, true);

      const firstCheck = await (await fetch(base + '/update/check')).json();
      assert.equal(firstCheck.canInstall, true);
      assert.equal(firstCheck.update.version, '1.4.0');
      assert.equal(checkCalls, 1);
      // Cached within 5 minutes; ?force=1 bypasses cache.
      await fetch(base + '/update/check');
      assert.equal(checkCalls, 1);
      await fetch(base + '/update/check?force=1');
      assert.equal(checkCalls, 2);

      // Failed checksum reports error cleanly and never launches installer.
      failPrepare = true;
      const badInstall = await fetch(base + '/update/install', {method: 'POST'});
      assert.equal(badInstall.status, 400);
      assert.match((await badInstall.json()).error, /校验失败/);
      assert.equal(launched.length, 0);

      // Successful handoff returns 200 immediately and writes installing status.
      const goodInstall = await fetch(base + '/update/install', {method: 'POST'});
      assert.equal(goodInstall.status, 200);
      assert.deepEqual(await goodInstall.json(), {ok: true, state: 'installing', version: '1.4.0'});
      assert.equal(launched.length, 1);
      assert.equal(launched[0].ext, installDir);
      assert.equal(launched[0].opts.statusFile, statusFile);
      const midStatus = await (await fetch(base + '/update/status')).json();
      assert.equal(midStatus.state, 'installing');

      // Duplicate install request while installing returns 409.
      const dup = await fetch(base + '/update/install', {method: 'POST'});
      assert.equal(dup.status, 409);

      // Simulate detached installer reporting failure (e.g. UAC cancelled).
      await fsp.writeFile(statusFile, JSON.stringify({state: 'failed', version: '1.4.0', error: 'The operation was canceled by the user', updatedAt: new Date().toISOString()}));
      const failedStatus = await (await fetch(base + '/update/status')).json();
      assert.equal(failedStatus.state, 'failed');
      assert.match(failedStatus.error, /管理员授权/);

      // Simulate stale 'installing' status left behind AFTER package-manifest.json is already bumped to 1.4.0
      // (e.g. if the old aep-server did not restart or status write raced): must self-heal to 'completed' and
      // invalidate the stale pendingUpdate cache instead of looping the Figma update banner on every reopen.
      await fsp.writeFile(path.join(installDir, 'package-manifest.json'), JSON.stringify({name: 'F2A-Windows-x64', version: '1.4.0'}));
      await fsp.writeFile(statusFile, JSON.stringify({state: 'installing', version: '1.4.0', error: null, updatedAt: new Date().toISOString()}));
      const healedStatus = await (await fetch(base + '/update/status')).json();
      assert.equal(healedStatus.state, 'completed', 'stale installing status heals to completed once installed version reaches target');
      assert.equal(healedStatus.installed, '1.4.0');
      const healedCheck = await (await fetch(base + '/update/check')).json();
      assert.equal(healedCheck.installed, '1.4.0');
      assert.equal(healedCheck.update, null, 'pendingUpdate cache invalidates when installed version changes');
      assert.equal(healedCheck.status.state, 'completed');
      const alreadyLatest = await fetch(base + '/update/install', {method: 'POST'});
      assert.equal(alreadyLatest.status, 400);
      assert.match((await alreadyLatest.json()).error, /最新版本/);

      // Normal completed status file continues to report completed.
      await fsp.writeFile(statusFile, JSON.stringify({state: 'completed', version: '1.4.0', error: null, updatedAt: new Date().toISOString()}));
      const doneStatus = await (await fetch(base + '/update/status')).json();
      assert.equal(doneStatus.state, 'completed');
      assert.equal(doneStatus.installed, '1.4.0');
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  } finally {
    await fsp.rm(scratch, {recursive: true, force: true});
  }
}

async function verifyFigmaBannerUi() {
  const html = fs.readFileSync(path.join(root, 'figma-plugin/ui.html'), 'utf8');
  assert.ok(html.length < 100000, 'ui.html remains compact');
  assert.ok(!/id="(?:dot|conn|mcp-dot|mcp-status)"/.test(html), 'AE/MCP status rows are removed from ui.html');
  assert.ok(!/\.status\s*\{/.test(html), 'unused .status style is removed');
  assert.match(html, /<div id="update-banner" class="update-banner"[^>]*hidden/, 'update banner starts hidden');
  assert.ok(html.indexOf('id="update-banner"') < html.indexOf('class="settings send-settings"'), 'update banner sits at the top above the send panel');

  function mountUi(fetchImpl) {
    const elements = {}, timers = [];
    const documentObj = createDocument();
    for (const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
      const element = documentObj.createElement('div');
      element.checked = /\bchecked\b/.test(m[0]);
      element.disabled = /\bdisabled\b/.test(m[0]);
      element.hidden = /\bhidden\b/.test(m[0]);
      elements[m[1]] = element;
    }
    documentObj.getElementById = id => elements[id] || null;
    elements['raster-scale'].value = '1';
    elements['text-mode'].value = 'vector';
    elements['native-image-masks'].value = 'separate';
    elements['aep-version'].value = '26.0';
    elements['aep-duration'].value = '10';
    elements['aep-fps'].value = '30';
    let clock = 1000;
    const windowObj = {};
    const ctx = vm.createContext({
      window: windowObj,
      document: documentObj,
      Date: {now: () => clock},
      setTimeout(fn, delay) { const handle = {fn, delay, cleared: false}; timers.push(handle); return handle; },
      clearTimeout(handle) { if (handle) handle.cleared = true; },
      WebSocket: function () { this.readyState = 0; this.send = () => {}; },
      parent: {postMessage() {}},
      fetch: fetchImpl,
      console: {log() {}, warn() {}, error() {}},
    });
    vm.runInContext(html.match(/<script>([\s\S]*)<\/script>/)[1], ctx);
    async function flushTimers(delayFilter) {
      const batch = timers.splice(0);
      for (const item of batch) {
        if (item.cleared) continue;
        if (delayFilter && item.delay !== delayFilter) { timers.push(item); continue; }
        clock += item.delay;
        item.fn();
      }
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));
    }
    return {elements, flushTimers, windowObj};
  }

  // Case 1: Source workspace (canInstall=false) keeps banner hidden.
  {
    const ui = mountUi(async url => {
      assert.equal(url, 'http://127.0.0.1:7366/update/check');
      return {ok: true, json: async () => ({installed: '1.3.4', canInstall: false, update: {version: '1.4.0', notes: 'test'}})};
    });
    await ui.flushTimers(150);
    assert.equal(ui.elements['update-banner'].hidden, true, 'source workspace does not show install banner');
  }

  // Case 2: Offline 7366 service keeps banner hidden and leaves #msg clean.
  {
    const ui = mountUi(async () => { throw new TypeError('Failed to fetch'); });
    await ui.flushTimers(150);
    assert.equal(ui.elements['update-banner'].hidden, true);
    assert.equal(ui.elements.msg.textContent, '');
  }

  // Case 3: Available update -> click install -> survives service restart outage -> transitions to done banner.
  {
    let statusCalls = 0;
    const ui = mountUi(async (url, opts) => {
      if (url.endsWith('/update/check')) {
        return {ok: true, json: async () => ({
          installed: '1.3.4', canInstall: true,
          update: {version: '1.4.0', notes: '新增直接更新\n支持 <免 AE> 升级'}
        })};
      }
      if (url.endsWith('/update/install')) {
        assert.equal(opts.method, 'POST');
        return {ok: true, json: async () => ({ok: true, state: 'installing', version: '1.4.0'})};
      }
      if (url.endsWith('/update/status')) {
        statusCalls++;
        if (statusCalls === 1) throw new TypeError('service restarting');
        if (statusCalls === 2) return {ok: true, json: async () => ({installed: '1.3.4', state: 'installing', version: '1.4.0'})};
        return {ok: true, json: async () => ({installed: '1.4.0', state: 'completed', version: '1.4.0'})};
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    await ui.flushTimers(150);
    assert.equal(ui.elements['update-banner'].hidden, false);
    assert.equal(ui.elements['update-title'].textContent, '发现新版 v1.4.0');
    assert.equal(ui.elements['update-sub'].textContent, '');
    assert.equal(ui.elements['update-action'].textContent, '立即更新');
    assert.equal(ui.elements['update-notes-wrap'].hidden, false);
    assert.equal(ui.elements['update-notes'].textContent, '新增直接更新\n支持 <免 AE> 升级');

    // Click direct update button.
    ui.elements['update-action'].onclick();
    assert.equal(ui.elements['export-aep'].disabled, true, 'exports pause while self-update runs');
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.elements['update-action'].textContent, '安装中…');
    assert.equal(ui.elements['update-action'].disabled, true);

    // Poll 1: transient connection error while service restarts.
    await ui.flushTimers(800);
    assert.equal(ui.elements['update-action'].textContent, '安装中…');
    // Poll 2: still installing.
    await ui.flushTimers(800);
    assert.equal(ui.elements['update-action'].textContent, '安装中…');
    // Poll 3: new version 1.4.0 online.
    await ui.flushTimers(800);
    assert.match(ui.elements['update-banner'].className, /\bis-done\b/);
    assert.equal(ui.elements['update-title'].textContent, '已更新到 v1.4.0');
    assert.match(ui.elements['update-sub'].textContent, /重新打开/);
    assert.match(ui.elements['update-sub'].textContent, /任务栏托盘或 AE 中重启服务/);
    assert.equal(ui.elements['update-action'].hidden, true);
    assert.equal(ui.elements['export-aep'].disabled, false);
  }

  // Case 4: Install failure shows error state with Retry button.
  {
    const ui = mountUi(async url => {
      if (url.endsWith('/update/check')) {
        return {ok: true, json: async () => ({installed: '1.3.4', canInstall: true, update: {version: '1.4.0', notes: ''}})};
      }
      if (url.endsWith('/update/install')) {
        return {ok: false, json: async () => ({error: '安装包校验失败。'})};
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    await ui.flushTimers(150);
    assert.equal(ui.elements['update-notes-wrap'].hidden, true, 'empty notes keep disclosure hidden');
    ui.elements['update-action'].onclick();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.match(ui.elements['update-banner'].className, /\bis-error\b/);
    assert.equal(ui.elements['update-sub'].textContent, '安装包校验失败。');
    assert.equal(ui.elements['update-action'].textContent, '重试');
    assert.equal(ui.elements['update-action'].disabled, false);
  }

  // Case 5: Legacy un-restarted server returning stale installing/update for an already-installed version
  // must keep the banner hidden on plugin reopen (never loop "已更新到 vX / 请关闭并重新打开本插件生效").
  {
    let statusPolls = 0;
    const ui = mountUi(async url => {
      if (url.endsWith('/update/check')) {
        return {ok: true, json: async () => ({
          installed: '1.4.6', canInstall: true,
          update: {version: '1.4.6', notes: 'stale cached update'},
          status: {installed: '1.4.6', state: 'installing', version: '1.4.6'}
        })};
      }
      if (url.endsWith('/update/status')) {
        statusPolls++;
        return {ok: true, json: async () => ({installed: '1.4.6', state: 'installing', version: '1.4.6'})};
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    await ui.flushTimers(150);
    await ui.flushTimers(800);
    assert.equal(statusPolls, 0, 'reopened plugin must not poll stale installing status for already-installed version');
    assert.equal(ui.elements['update-banner'].hidden, true, 'banner stays hidden when installed version already reached target');
  }
}

async function main() {
  await verifyUpdateScriptSyntax();
  await verifyServerUpdateRoutes();
  await verifyFigmaBannerUi();
  console.log('PASS: Figma panel status rows removed, conditional update banner, direct no-AE self-update handoff, restart polling and error recovery');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
