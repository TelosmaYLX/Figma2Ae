'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {exportWeb, publishWeb, exportWebBatch, publishWebPage} = require('./web/project.cjs');
const aeFilename = require('../host/figma/aeFilename.js');
const run = promisify(execFile);

function outputName(name) {
  return aeFilename(name, 'Figma', 100);
}

async function chooseWebDestination(options = {}) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const initialName = outputName(options.name || 'Figma').replace(/\.html?$/i, '') + '.html';
  const {stdout} = await run(powershell, [
    '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'web/choose-web-destination.ps1'),
  ], {
    windowsHide: true,
    env: {
      ...process.env,
      F2A_WEB_INITIAL_NAME: initialName,
      F2A_WEB_DIALOG_TITLE: '保存 HTML 前端页面文件夹',
      F2A_WEB_DIALOG_FILTER: 'HTML 页面文件夹 (*.html)|*.html',
      F2A_WEB_DEFAULT_EXT: 'html',
      F2A_WEB_EXPORT_KIND: 'web',
    },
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

if (require.main === module) {
  const [input, output, ...flags] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node scripts/export-web.cjs packet.json output-directory [--batch] [--update]');
    process.exitCode = 1;
  } else {
    fs.readFile(path.resolve(input), 'utf8')
      .then(source => {
        const data = JSON.parse(source);
        const options = {update: flags.includes('--update')};
        return flags.includes('--batch') ? exportWebBatch(Array.isArray(data) ? data : [data], output, options)
          : exportWeb(data, output, options);
      })
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}

module.exports = {exportWeb, publishWeb, exportWebBatch, publishWebPage, chooseWebDestination, openWebPreview};
