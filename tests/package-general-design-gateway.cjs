'use strict';

// Verifies the gateway edition of the general-design skill: skill files at the ZIP root, the
// complete F2A runtime in F2A-Windows-x64/, a runtime manifest that still matches its files,
// a bootable runtime MCP, the installer file sync and the built ZIP checksum.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn, execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {createHash} = require('node:crypto');
const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const builder = require('../scripts/package-general-design-gateway.cjs');
const {privacyIssues} = require('../scripts/package-dist.cjs');
const {version} = require('../version.json');

async function walk(directory) {
  const out = [];
  for (const entry of await fsp.readdir(directory, {withFileTypes: true})) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out.sort();
}

function listTools(pkg) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(pkg, 'mcp/server.cjs')], {cwd: pkg, stdio: ['pipe', 'pipe', 'pipe']});
    let buffer = '';
    let stderr = '';
    let sentList = false;
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP tools/list timed out')); }, 30000);
    child.stderr.on('data', data => { stderr += data.toString(); });
    child.on('error', reject);
    child.stdout.on('data', data => {
      buffer += data.toString();
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1 && !sentList) {
          sentList = true;
          child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n');
          child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: 2, method: 'tools/list', params: {}}) + '\n');
        } else if (message.id === 2) {
          clearTimeout(timer);
          child.stdin.end();
          setTimeout(() => child.kill(), 200);
          resolve(message.result.tools.map(tool => tool.name));
        }
      }
    });
    child.on('exit', code => { if (code && code !== 0) { clearTimeout(timer); reject(new Error('MCP exited early: ' + stderr)); } });
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: 1, method: 'initialize',
      params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'package-test', version: '0.0.1'}}}) + '\n');
  });
}

(async () => {
  const staging = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-gd-gateway-test-'));
  try {
    const target = path.join(staging, builder.name);
    await builder.stage(target);
    const runtime = path.join(target, builder.runtimeFolder);

    // Outer layer: exactly the skill the gateway loads.
    const outer = await walk(target).then(files => files.map(file => path.relative(target, file).split(path.sep).join('/'))
      .filter(file => !file.startsWith(builder.runtimeFolder + '/')));
    for (const file of ['SKILL.md', 'references/mcp-tools-cheatsheet.md', 'references/delivery-checklists.md',
      'references/gateway-runtime.md', 'scripts/check_html_export.cjs']) {
      assert.ok(outer.includes(file), 'outer skill file missing: ' + file);
    }
    assert.ok(!outer.some(file => file.startsWith('F2A-') && file !== 'F2A-Windows-x64'), 'only the runtime folder may start with F2A-');
    for (const file of builder.skillFiles(builder.skill)) {
      const relative = file.slice(builder.skill.length + 1);
      assert.deepEqual(await fsp.readFile(path.join(target, relative)), await fsp.readFile(path.join(root, file)), relative);
    }
    const outerSkill = await fsp.readFile(path.join(target, 'SKILL.md'), 'utf8');
    assert.match(outerSkill, /^---\r?\nname: f2a-general-design\r?\n/);
    assert.ok(outerSkill.includes('gateway-runtime.md') && outerSkill.includes('F2A-Windows-x64/'));
    const identifiers = [path.basename(os.homedir()), os.hostname()];
    for (const file of outer) {
      assert.deepEqual(privacyIssues(await fsp.readFile(path.join(target, file)), identifiers), [], file);
    }
    console.log('PASS: skill files at archive root (SKILL.md, references/, scripts/)');

    // Inner layer: the complete F2A runtime, staged like the full Windows package.
    assert.equal((await fsp.stat(path.join(target, builder.runtimeFolder))).isDirectory(), true);
    for (const file of ['install.cmd', 'INSTALL.md', 'README.txt', 'package-manifest.json', 'version.json',
      'client/index.html', 'client/main.js', 'CSXS/manifest.xml',
      'figma-plugin/code.js', 'figma-plugin/ui.html', 'figma-plugin/manifest.json',
      'host/figma/aeShapeBuilder.jsx', 'host/figma/figmaRunner.jsx', 'host/motion/aeMotionPresets.jsx',
      'host/motion/motionEngine.jsx', 'host/photoshop/import.jsx', 'host/aetools/bridge.jsx', 'host/aetools/AETools.jsx',
      'host/quickcomp/bridge.jsx', 'host/quickcomp/QuickComp.jsx',
      'mcp/server.cjs', 'mcp/relay.cjs', 'mcp/launcher.cjs', 'mcp/vendor/surehand/surehand-ae.mjs',
      'scripts/aep/writer.py', 'scripts/aep/publish.cjs', 'scripts/web/writer.cjs', 'scripts/psd/writer.cjs',
      'scripts/export-aep.cjs', 'scripts/export-psd.cjs', 'scripts/export-web.cjs', 'scripts/aep-server.cjs',
      'scripts/autostart-aep.pyw', 'scripts/openpencil-export.cjs', 'scripts/install-f2a.ps1', 'scripts/install-files.cjs',
      'scripts/install-mcp.ps1', 'scripts/install-mcp-dsh.cjs', 'scripts/update-f2a.ps1',
      'ae-plugins/FigmaImageGrade.aex', 'ae-plugins/FigmaBackgroundBlur.aex', 'ae-plugins/QuickComp.aex',
      'ae-plugins/F2APhotoshopLayer.aex', 'F2A-Photoshop-Setup.exe', 'F2A-Tray.exe', 'licenses/cursor-talk-to-figma-mcp.txt',
      'photoshop/uxp/manifest.json', 'openpencil/start-panel.cmd',
      'skills/f2a-figma-layer-tidy/SKILL.md', 'skills/f2a-motion-production/SKILL.md']) {
      assert.equal((await fsp.stat(path.join(runtime, file))).isFile(), true, 'runtime file missing: ' + file);
    }
    await assert.rejects(fsp.access(path.join(runtime, 'skills', 'f2a-general-design')), 'outer skill is not duplicated inside the runtime');
    const installer = await fsp.readFile(path.join(runtime, 'F2A-Photoshop-Setup.exe'));
    assert.equal(installer.subarray(0, 2).toString('ascii'), 'MZ');
    const innerUi = await fsp.readFile(path.join(runtime, 'figma-plugin/ui.html'), 'utf8');
    assert.ok(innerUi.includes('导出为 AEP 工程') && innerUi.includes('发送到 Photoshop') && innerUi.includes('导出为 HTML 网页'));
    assert.ok(innerUi.includes('导出为 HTML 网页') && !innerUi.includes('Layer-tidy build'));
    const innerManifest = JSON.parse(await fsp.readFile(path.join(runtime, 'figma-plugin/manifest.json'), 'utf8'));
    assert.equal(innerManifest.name, 'F2A — 导入到 After Effects');
    assert.equal(innerManifest.id, 'f2a-ship-to-ae');
    console.log('PASS: complete F2A runtime inside ' + builder.runtimeFolder + '/');

    // The runtime manifest must match the files that remain in the runtime (the outer skill was removed).
    const manifest = JSON.parse(await fsp.readFile(path.join(runtime, 'package-manifest.json'), 'utf8'));
    assert.equal(manifest.name, 'F2A-Windows-x64');
    assert.equal(manifest.version, version);
    assert.ok(manifest.files.length > 100);
    assert.ok(!manifest.files.some(entry => entry.path.replaceAll('\\', '/').startsWith('skills/f2a-general-design/')),
      'runtime manifest no longer lists the outer skill');
    assert.ok(manifest.files.some(entry => entry.path === 'skills/f2a-figma-layer-tidy/SKILL.md'));
    assert.ok(manifest.files.some(entry => entry.path === 'skills/f2a-motion-production/SKILL.md'));
    for (const entry of manifest.files) {
      assert.ok(!path.isAbsolute(entry.path) && !entry.path.includes('..'), entry.path);
      const file = path.join(runtime, entry.path);
      const data = await fsp.readFile(file);
      assert.equal(data.length, entry.bytes, 'bytes mismatch: ' + entry.path);
      assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, 'sha256 mismatch: ' + entry.path);
    }
    console.log('PASS: runtime package-manifest.json (' + manifest.files.length + ' files) matches its files');

    // install-files.cjs must accept the runtime as a complete package (it fails on missing manifest files).
    const fakeProfile = path.join(staging, 'profile');
    const installTarget = path.join(staging, 'installed');
    await fsp.mkdir(fakeProfile, {recursive: true});
    const installEnv = {...process.env, USERPROFILE: fakeProfile, HOME: fakeProfile, NODE_PATH: ''};
    delete installEnv.CODEX_HOME; delete installEnv.DSH_HOME; delete installEnv.CLAUDE_CONFIG_DIR;
    await run(process.execPath, [path.join(runtime, 'scripts/install-files.cjs'), installTarget],
      {windowsHide: true, env: installEnv, timeout: 60000});
    const installed = JSON.parse(await fsp.readFile(path.join(installTarget, 'package-manifest.json'), 'utf8'));
    assert.equal(installed.version, version);
    for (const file of ['client/index.html', 'mcp/server.cjs', 'figma-plugin/code.js', 'scripts/aep/writer.py', 'F2A-Photoshop-Setup.exe', 'F2A-Tray.exe']) {
      assert.equal((await fsp.stat(path.join(installTarget, file))).size > 0, true, 'not installed: ' + file);
    }
    await assert.rejects(fsp.access(path.join(installTarget, 'skills', 'f2a-general-design')), 'outer skill is not installed by the inner package');
    console.log('PASS: runtime install-files.cjs copies and validates every listed file');

    const tools = await listTools(runtime);
    assert.ok(tools.length >= 216, 'expected the full Figma + layer + export + AE tool set');
    for (const name of ['get_f2a_status', 'get_design_context', 'batch', 'export_html', 'export_aep', 'export_pdf',
      'save_screenshots', 'ae_status', 'ae_render_frame', 'ae_run_script']) {
      assert.ok(tools.includes(name), 'MCP tool missing: ' + name);
    }
    console.log('PASS: runtime MCP boots and lists ' + tools.length + ' tools');

    const ps = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:F2A_INSTALL_SCRIPT, [ref]$null, [ref]$e); if ($e) { $e | ForEach-Object { $_.Message }; exit 1 }'],
    {windowsHide: true, env: {...process.env, F2A_INSTALL_SCRIPT: path.join(runtime, 'scripts/install-f2a.ps1')}});
    assert.equal(ps.stderr, '');
    console.log('PASS: runtime installer PowerShell syntax');

    await builder.build();
    const bytes = await fsp.readFile(builder.output);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal((await fsp.readFile(builder.output + '.sha256', 'utf8')).trim(), sha256 + '  ' + path.basename(builder.output));
    const listed = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead($env:F2A_ZIP); $z.Entries.FullName; $z.Dispose()'],
    {windowsHide: true, env: {...process.env, F2A_ZIP: builder.output}});
    const entries = listed.stdout.split(/\r?\n/).map(line => line.trim().replaceAll('\\', '/')).filter(Boolean);
    const stagedFiles = (await walk(target)).map(file => path.relative(target, file).split(path.sep).join('/'));
    const fileEntries = new Set(entries.filter(entry => !entry.endsWith('/')));
    for (const file of stagedFiles) assert.ok(fileEntries.has(file), 'zip is missing ' + file);
    assert.ok(fileEntries.has('SKILL.md'), 'SKILL.md must be at the archive root');
    assert.ok([...fileEntries].some(entry => entry.startsWith('references/')), 'references/ at the archive root');
    assert.ok(fileEntries.has('scripts/check_html_export.cjs'), 'skill scripts/ at the archive root');
    assert.ok(fileEntries.has('F2A-Windows-x64/install.cmd'), 'complete F2A runtime in F2A-Windows-x64/');
    assert.equal(fileEntries.size, stagedFiles.length, 'no extra files in the archive');
    assert.ok(!entries.some(entry => entry.startsWith('F2A-GeneralDesign-Gateway')), 'skill sits at the archive root, not in a wrapper folder');
    assert.ok(![...fileEntries].some(entry => entry.startsWith('F2A-Windows-x64/skills/f2a-general-design/')));
    console.log('PASS: built ZIP ' + path.basename(builder.output) + ' (' + bytes.length + ' bytes, ' + fileEntries.size + ' files)');
  } finally {
    await fsp.rm(staging, {recursive: true, force: true});
  }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
