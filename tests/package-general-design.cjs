'use strict';

// Verifies the standalone general-design package: inventory, privacy, MCP boot, HTML export runtime,
// installer syntax and the built ZIP checksum.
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
const builder = require('../scripts/package-general-design.cjs');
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
  const staging = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-gd-test-'));
  try {
    const target = path.join(staging, builder.name);
    const staged = await builder.stage(target);
    const relative = (await walk(target)).map(file => path.relative(target, file).split(path.sep).join('/'));
    assert.equal(relative.length, builder.entries.length + 1, 'one README plus every listed entry');

    for (const file of ['install.cmd', 'install.ps1', 'README.md', 'scripts/install-mcp-dsh.cjs',
      'mcp/server.cjs', 'mcp/relay.cjs', 'mcp/launcher.cjs', 'mcp/THIRD_PARTY_LICENSES.txt',
      'figma-plugin/code.js', 'figma-plugin/ui.html', 'figma-plugin/manifest.json',
      'skills/f2a-general-design/SKILL.md', 'skills/f2a-general-design/references/mcp-tools-cheatsheet.md',
      'skills/f2a-general-design/references/delivery-checklists.md', 'skills/f2a-general-design/scripts/check_html_export.cjs',
      'scripts/export-web.cjs', 'scripts/web/project.cjs', 'scripts/web/writer.cjs', 'scripts/web/runtime.cjs',
      'scripts/aep/publish.cjs', 'scripts/aep/packet.cjs', 'host/figma/aeFilename.js', 'host/figma/svgParser.js',
      'client/figmaImageGrade.js', 'licenses/cursor-talk-to-figma-mcp.txt', 'licenses/figwright.txt']) {
      assert.ok(relative.includes(file), 'missing ' + file);
    }
    assert.ok(!relative.some(file => /(?:^|\/)(?:\.git|\.agents|\.venv[^/]*|node_modules|runtime|artifacts|tests|docs)(?:\/|$)|\.(?:exe|dll|pyc|pyo|log|map)$/i.test(file)));

    const manifest = JSON.parse(await fsp.readFile(path.join(target, 'figma-plugin/manifest.json'), 'utf8'));
    assert.equal(manifest.name, 'F2A — 导入到 After Effects');
    assert.equal(manifest.id, 'f2a-ship-to-ae');
    const ui = await fsp.readFile(path.join(target, 'figma-plugin/ui.html'), 'utf8');
    const stagedPs1 = await fsp.readFile(path.join(target, 'install.ps1'));
    assert.deepEqual([...stagedPs1.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'packaged installer carries a UTF-8 BOM');
    assert.equal(Buffer.from(builder.installerBytes('install.ps1', Buffer.from('#Requires -Version 5.1\n')))
      .subarray(0, 3).toString('hex'), 'efbbbf', 'BOM is added when the checkout has none');
    assert.ok((await fsp.readFile(path.join(target, 'install.cmd'), 'utf8')).includes('\r\n'), 'install.cmd uses CRLF');
    assert.ok(ui.includes('导出为 AEP 工程') && ui.includes('发送到 Photoshop') && ui.includes('导出为 HTML 网页'),
      'general-design package ships the full Figma panel, not the layer-tidy strip');
    assert.ok(!ui.includes('Layer-tidy build'), 'layer-tidy-only stylesheet must not be present');
    const skill = await fsp.readFile(path.join(target, 'skills/f2a-general-design/SKILL.md'), 'utf8');
    assert.match(skill, /^---\r?\nname: f2a-general-design\r?\n/);
    assert.ok(skill.includes('export_html') && skill.includes('batch'));
    await assert.rejects(fsp.access(path.join(target, 'scripts/distribution/general-design/install.ps1')));
    assert.ok(relative.includes('install.ps1'), 'installer is packaged at the root');

    const identifiers = [path.basename(os.homedir()), os.hostname()];
    for (const file of await walk(target)) {
      const data = await fsp.readFile(file);
      assert.deepEqual(privacyIssues(data, identifiers), [], path.relative(target, file));
    }
    console.log('PASS: inventory, full Figma panel, skill front matter, privacy scan');

    const tools = await listTools(target);
    assert.ok(tools.length >= 216, 'expected the full Figma + layer + export tool set');
    for (const name of ['get_f2a_status', 'get_selection', 'get_design_context', 'get_node', 'batch', 'search_nodes',
      'set_text', 'set_fills', 'set_corner_radius', 'save_screenshots', 'export_pdf', 'export_html',
      'get_design_styles', 'get_variable_defs', 'swap_component']) {
      assert.ok(tools.includes(name), 'MCP tool missing: ' + name);
    }
    console.log('PASS: packaged MCP boots and lists ' + tools.length + ' tools');

    // The packaged HTML export runtime must work without the repository or an installed F2A.
    const exportDir = path.join(staging, 'html-out');
    const runner = path.join(staging, 'run-export.cjs');
    await fsp.writeFile(runner, [
      "'use strict';",
      "const path = require('node:path');",
      "const pkg = process.argv[2];",
      "const out = process.argv[3];",
      "const {exportWeb} = require(path.join(pkg, 'scripts/export-web.cjs'));",
      "exportWeb({svg: '<svg width=\"120\" height=\"80\" xmlns=\"http://www.w3.org/2000/svg\"></svg>', nodes: []}, out)",
      "  .then(r => console.log(JSON.stringify(r)))",
      "  .catch(e => { console.error(e.stack || e); process.exit(1); });",
      '',
    ].join('\n'));
    const exported = await run(process.execPath, [runner, target, exportDir], {windowsHide: true});
    const result = JSON.parse(exported.stdout.trim().split(/\r?\n/).filter(Boolean).pop());
    assert.equal(path.basename(result.entry), 'index.html');
    for (const file of ['index.html', 'style.css', 'main.js', 'layers.json', 'report.json']) {
      assert.ok((await fsp.stat(path.join(exportDir, file))).size > 0, file);
    }
    const checker = path.join(target, 'skills/f2a-general-design/scripts/check_html_export.cjs');
    const checked = await run(process.execPath, [checker, exportDir, '--json'], {windowsHide: true});
    assert.equal(JSON.parse(checked.stdout).ok, true);
    await assert.rejects(run(process.execPath, [checker, path.join(staging, 'no-such-export')], {windowsHide: true}));
    console.log('PASS: packaged export_html runtime writes a page and check_html_export validates it');

    const ps = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:F2A_INSTALL_SCRIPT, [ref]$null, [ref]$e); if ($e) { $e | ForEach-Object { $_.Message }; exit 1 }'],
    {windowsHide: true, env: {...process.env, F2A_INSTALL_SCRIPT: path.join(target, 'install.ps1')}});
    assert.equal(ps.stderr, '');
    console.log('PASS: installer PowerShell syntax');

    await builder.build();
    assert.ok(builder.output.endsWith('F2A-GeneralDesign-Skill-MCP-v' + version + '.zip'));
    const bytes = await fs.promises.readFile(builder.output);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal((await fsp.readFile(builder.output + '.sha256', 'utf8')).trim(), sha256 + '  ' + path.basename(builder.output));
    const listed = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead($env:F2A_ZIP); $z.Entries.FullName; $z.Dispose()'],
    {windowsHide: true, env: {...process.env, F2A_ZIP: builder.output}});
    const entries = listed.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    assert.equal(entries.length, staged.length);
    for (const entry of entries) assert.ok(entry.startsWith(builder.name + '/'), entry);
    console.log('PASS: built ZIP ' + path.basename(builder.output) + ' (' + bytes.length + ' bytes, ' + entries.length + ' entries)');
  } finally {
    await fsp.rm(staging, {recursive: true, force: true});
  }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
