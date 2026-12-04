'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {chooseBundleEntry, saveBundle} = require('./export-bundle.cjs');
const {writeWebBundle} = require('./web/writer.cjs');
const run = promisify(execFile);

async function chooseWebDestination(options = {}) {
  const initialName = (options.name || 'Figma').replace(/\.html?$/i, '') + '.html';
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const {stdout} = await run(powershell, [
    '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'web/choose-web-destination.ps1'),
  ], {
    windowsHide: true,
    env: {...process.env, F2A_WEB_INITIAL_NAME: initialName},
  });
  return JSON.parse(stdout.trim()).directory;
}

async function openWebPreview(entryFile) {
  const target = path.resolve(entryFile);
  await fs.access(target);
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  await run(powershell, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-Command', 'Start-Process -FilePath $env:F2A_WEB_ENTRY',
  ], {windowsHide: true, timeout: 15000, env: {...process.env, F2A_WEB_ENTRY: target}});
}

function exportWeb(packet, directory, options = {}) {
  return saveBundle(temp => writeWebBundle(packet, temp, options), () => path.resolve(directory, 'index.html'),
    'index.html', 'assets', options, false);
}

function publishWeb(packet, destinationFor, options = {}) {
  return saveBundle(temp => writeWebBundle(packet, temp, options), () => chooseBundleEntry(destinationFor, packet.name, 'html'),
    'index.html', 'assets', options, true);
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node scripts/export-web.cjs packet.json output-directory');
    process.exitCode = 1;
  } else {
    fs.readFile(path.resolve(input), 'utf8')
      .then(source => exportWeb(JSON.parse(source), path.resolve(output)))
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}

module.exports = {exportWeb, publishWeb, chooseWebDestination, openWebPreview};
