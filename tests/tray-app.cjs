'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {execFile, spawn} = require('node:child_process');
const {promisify} = require('node:util');
const {randomUUID} = require('node:crypto');
const aepServer = require('../scripts/aep-server.cjs');
const {buildTrayApp, trayExecutable, privacyIssues} = require('../scripts/package-dist.cjs');
const autostartService = require('../client/autostartService.js');

const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

async function main() {
  if (process.platform !== 'win32') {
    console.log('SKIP: F2A tray app tests require Windows');
    return;
  }

  const scratch = fs.realpathSync.native(await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-tray-test-')));
  const installDir = path.join(scratch, 'F2A 安装目录');
  const regRoot = 'HKCU:\\Software\\F2A-TrayTest-' + randomUUID();
  const regEnv = {...process.env, F2A_AUTOSTART_REG_ROOT: regRoot};
  const spawned = [];

  try {
    await fsp.mkdir(path.join(installDir, 'scripts'), {recursive: true});
    await fsp.writeFile(path.join(installDir, 'package-manifest.json'), JSON.stringify({name: 'F2A-Windows-x64', version: '1.4.6'}));
    await fsp.copyFile(path.join(root, 'scripts/set-autostart.ps1'), path.join(installDir, 'scripts/set-autostart.ps1'));
    await fsp.copyFile(path.join(root, 'scripts/autostart-aep.pyw'), path.join(installDir, 'scripts/autostart-aep.pyw'));

    // 1. Build F2A.exe and verify PE header, manifest, OpenPencil logo resource, and privacy scan.
    const trayPath = path.join(installDir, trayExecutable);
    const bytes = await buildTrayApp(trayPath);
    assert.equal(trayExecutable, 'F2A.exe');
    assert.equal(bytes.subarray(0, 2).toString('ascii'), 'MZ');
    assert.ok(bytes.includes('asInvoker'), 'tray exe must run asInvoker (no UAC prompt)');
    assert.ok(bytes.includes('PerMonitorV2'), 'tray exe must declare Per-Monitor V2 DPI awareness');
    assert.ok(bytes.includes('f2a-logo.png'), 'tray exe must embed the OpenPencil F2A logo');
    assert.ok(!bytes.includes('requireAdministrator'));
    assert.deepEqual(privacyIssues(bytes, [path.basename(os.homedir()), os.hostname()]), []);

    // 1b. Running F2A.exe from a dist/ subfolder without --install-dir must auto-resolve the parent dir.
    const distSubdir = path.join(installDir, 'dist');
    await fsp.mkdir(distSubdir, {recursive: true});
    const distExe = path.join(distSubdir, trayExecutable);
    await fsp.copyFile(trayPath, distExe);
    const autoProbeFile = path.join(scratch, 'auto-probe.json');
    await run(distExe, ['--probe', '--port', '1', '--probe-out', autoProbeFile], {windowsHide: true, timeout: 10000});
    const autoProbe = JSON.parse(await fsp.readFile(autoProbeFile, 'utf8'));
    assert.equal(autoProbe.installDir.toLowerCase(), installDir.toLowerCase(), 'dist/F2A.exe resolves parent installDir');

    // 2. Verify set-autostart.ps1 prefers F2A.exe --autostart when present.
    const synced = await autostartService.sync(installDir, {env: regEnv});
    assert.equal(synced.enabled, true);
    assert.equal(synced.command, '"' + trayPath + '" --autostart');
    const disabled = await autostartService.disable(installDir, {env: regEnv});
    assert.equal(disabled.enabled, false);
    const reenabled = await autostartService.enable(installDir, {env: regEnv});
    assert.equal(reenabled.enabled, true);
    assert.equal(reenabled.command, '"' + trayPath + '" --autostart');

    // 3. Verify --probe against a live aep-server.cjs (icon rendering, HTTP proxy bypass, installId parity).
    const server = aepServer.start({port: 0, quiet: true, installDir});
    await once(server, 'listening');
    const port = server.address().port;
    try {
      const health = await (await fetch('http://127.0.0.1:' + port + '/health')).json();
      const probeFile = path.join(scratch, 'probe.json');
      await run(trayPath, ['--probe', '--install-dir', installDir, '--port', String(port), '--probe-out', probeFile], {windowsHide: true, timeout: 10000});
      const probe = JSON.parse(await fsp.readFile(probeFile, 'utf8'));
      assert.equal(probe.installId, health.installId, 'tray installId must match aep-server.cjs installId');
      assert.equal(probe.serviceOnline, true);
      assert.equal(probe.serviceAppVersion, '1.4.6');
      assert.equal(probe.serviceInstallId, health.installId);
      assert.equal(probe.canUpdate, true);
      assert.equal(probe.isWorkspace, false);

      // 4. Launch live F2A-Tray.exe: verify single-instance mutex + graceful exit on .f2a-update-tray!
      const first = spawn(trayPath, ['--install-dir', installDir, '--port', String(port), '--no-launch-service'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      spawned.push(first);
      let firstExited = false;
      const firstExitPromise = new Promise(resolve => first.once('exit', code => { firstExited = true; resolve(code); }));
      await new Promise(resolve => setTimeout(resolve, 600));
      assert.equal(firstExited, false, 'first tray instance must remain running');

      // Second instance for the same installDir must exit immediately due to single-instance mutex.
      const second = spawn(trayPath, ['--install-dir', installDir, '--port', String(port), '--no-launch-service'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      spawned.push(second);
      const secondExit = await Promise.race([
        new Promise(resolve => second.once('exit', code => resolve(code))),
        new Promise(resolve => setTimeout(() => resolve('TIMEOUT'), 4000)),
      ]);
      assert.equal(secondExit, 0, 'duplicate tray instance must exit cleanly with code 0');
      assert.equal(firstExited, false, 'first tray instance stays alive after duplicate attempt');

      // Writing .f2a-update-tray must make the live tray exit gracefully so self-updates can replace F2A-Tray.exe.
      const t0 = Date.now();
      const signalPath = path.join(installDir, '.f2a-update-tray');
      await fsp.writeFile(signalPath, 'update-test');
      const exitCode = await Promise.race([
        firstExitPromise,
        new Promise(resolve => setTimeout(() => resolve('TIMEOUT'), 5000)),
      ]);
      assert.equal(exitCode, 0, 'tray must exit with code 0 when .f2a-update-tray is written');
      assert.ok(Date.now() - t0 < 3000, 'tray exited promptly on update signal');

      // Ensure F2A.exe is completely unlocked and replaceable immediately after exit.
      await fsp.copyFile(trayPath, path.join(scratch, 'copy.exe'));
      await fsp.rename(path.join(scratch, 'copy.exe'), trayPath);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }

    // 4b. Verify POST /shutdown rejects browser Origin header (403), and F2A.exe --stop-service gracefully stops aep-server.cjs.
    const childPort = 17993;
    const srvChild = spawn(process.execPath, ['-e',
      `require(process.argv[1]).start({port:${childPort}, quiet:true, installDir:process.argv[2], updateSignal:process.argv[3]});`,
      path.join(root, 'scripts/aep-server.cjs'), installDir, path.join(installDir, '.f2a-update-aep'),
    ], {windowsHide: true, stdio: 'ignore'});
    spawned.push(srvChild);
    const srvExitPromise = new Promise(resolve => srvChild.once('exit', code => resolve(code)));
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch('http://127.0.0.1:' + childPort + '/health');
        if (res.ok) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const crossOrigin = await fetch('http://127.0.0.1:' + childPort + '/shutdown', {
      method: 'POST',
      headers: {Origin: 'https://example.com'},
    });
    assert.equal(crossOrigin.status, 403, 'POST /shutdown must reject cross-origin browser requests');
    await run(trayPath, ['--stop-service', '--install-dir', installDir, '--port', String(childPort)], {windowsHide: true, timeout: 10000});
    const srvCode = await Promise.race([srvExitPromise, new Promise(resolve => setTimeout(() => resolve('TIMEOUT'), 3000))]);
    assert.equal(srvCode, 0, 'F2A.exe --stop-service must gracefully stop aep-server.cjs');
    assert.equal(fs.existsSync(path.join(installDir, '.f2a-update-aep')), false, '.f2a-update-aep must not be left behind');

    // 5. Verify PowerShell syntax of update-f2a.ps1 and install-f2a.ps1 after tray hooks.
    for (const script of ['update-f2a.ps1', 'install-f2a.ps1', 'set-autostart.ps1']) {
      await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
        '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:F2A_SCRIPT, [ref]$null, [ref]$e); if ($e) { $e; exit 1 }'],
      {windowsHide: true, env: {...process.env, F2A_SCRIPT: path.join(root, 'scripts', script)}});
    }

    console.log('PASS: F2A.exe build (' + bytes.length + ' bytes), OpenPencil logo, parent-dir resolution, privacy/manifest, autostart registration, live /health probe, single-instance mutex, and .f2a-update-tray graceful unlock');
  } finally {
    for (const proc of spawned) {
      if (proc.exitCode === null) {
        try { proc.kill(); } catch {}
      }
    }
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      'if (Test-Path -LiteralPath $env:F2A_AUTOSTART_REG_ROOT) { Remove-Item -LiteralPath $env:F2A_AUTOSTART_REG_ROOT -Recurse -Force }'],
    {windowsHide: true, env: regEnv}).catch(() => {});
    await fsp.rm(scratch, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
