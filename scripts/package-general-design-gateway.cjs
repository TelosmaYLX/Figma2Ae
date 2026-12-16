'use strict';

// Build the gateway edition of the general-design skill. The skill sits at the ZIP root
// (SKILL.md, references/, scripts/) so a skill gateway can load it directly; the complete F2A
// runtime sits beside it in F2A-Windows-x64/ so the package keeps every F2A feature.
// The runtime is staged by package-dist (same allowlist, installer and Photoshop setup as the
// full Windows package). The outer skill replaces its copy inside the runtime, and the runtime's
// package-manifest.json is kept in sync so that install.cmd still validates and installs cleanly.
const fs = require('node:fs/promises');
const {readdirSync} = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {createHash} = require('node:crypto');
const {privacyIssues, stagePackage} = require('./package-dist.cjs');
const {version} = require('../version.json');
const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const skill = 'skills/f2a-general-design';
const runtimeFolder = 'F2A-Windows-x64';
const name = 'F2A-GeneralDesign-Gateway-v' + version;
const output = path.join(root, 'dist', name + '.zip');

function skillFiles(directory) {
  return readdirSync(path.join(root, directory), {withFileTypes: true}).flatMap(entry => {
    if (entry.name.startsWith('.') || /^(?:__pycache__|node_modules|artifacts)$/i.test(entry.name)) return [];
    const file = directory + '/' + entry.name;
    if (entry.isDirectory()) return skillFiles(file);
    return entry.isFile() && !/\.(?:pyc|pyo|log|map)$/i.test(entry.name) ? [file] : [];
  });
}

function walk(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : entry.isFile() ? [full] : [];
  });
}

async function stage(target) {
  const identifiers = [path.basename(os.homedir()), os.hostname()];
  const check = (file, data) => {
    const issues = privacyIssues(data, identifiers);
    if (issues.length) throw new Error('Privacy check failed in ' + file + ': ' + issues.join(', '));
  };

  // 1. Complete F2A runtime, staged exactly like F2A-Windows-x64-v<version>.zip.
  const runtime = path.join(target, runtimeFolder);
  await stagePackage(runtime);

  // 2. The general-design skill lives at the archive root only: remove its runtime copy and
  //    drop its entries from the runtime manifest so install.cmd / update-f2a stay consistent.
  const movedPrefix = 'skills/f2a-general-design/';
  await fs.rm(path.join(runtime, 'skills', 'f2a-general-design'), {recursive: true, force: true});
  const manifestFile = path.join(runtime, 'package-manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  const before = manifest.files.length;
  manifest.files = manifest.files.filter(entry => !entry.path.replaceAll('\\', '/').startsWith(movedPrefix));
  if (manifest.files.length === before) throw new Error('The runtime manifest did not list ' + movedPrefix);
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');

  // 3. Outer layer: the skill the gateway loads (SKILL.md + references/ + scripts/).
  for (const file of skillFiles(skill)) {
    const relative = file.slice(skill.length + 1);
    const data = await fs.readFile(path.join(root, file));
    check(relative, data);
    const destination = path.join(target, relative);
    await fs.mkdir(path.dirname(destination), {recursive: true});
    await fs.writeFile(destination, data);
  }
  return walk(target).sort();
}

async function build() {
  if (process.platform !== 'win32') throw new Error('Build this ZIP on Windows.');
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-general-design-gateway-'));
  try {
    const target = path.join(staging, name);
    const staged = await stage(target);
    const archive = path.join(staging, name + '.zip');
    // includeBaseDirectory=false: SKILL.md is at the archive root, like the reference gateway zip.
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
      '[IO.Compression.ZipFile]::CreateFromDirectory($env:F2A_ZIP_SOURCE, $env:F2A_ZIP_TARGET, [IO.Compression.CompressionLevel]::Optimal, $false)'],
    {windowsHide: true, env: {...process.env, F2A_ZIP_SOURCE: target, F2A_ZIP_TARGET: archive}});
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.copyFile(archive, output);
    const bytes = await fs.readFile(output);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await fs.writeFile(output + '.sha256', sha256 + '  ' + path.basename(output) + '\n');
    console.log(JSON.stringify({file: output, files: staged.length, bytes: bytes.length, sha256}));
  } finally {
    await fs.rm(staging, {recursive: true, force: true});
  }
}

if (require.main === module) build().catch(error => {console.error(error.message); process.exitCode = 1;});
module.exports = {name, skill, runtimeFolder, output, skillFiles, stage, build};
