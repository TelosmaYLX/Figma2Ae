'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const aeFilename = require('../host/figma/aeFilename.js');
const { writePsdFile } = require('./psd/writer.cjs');
const run = promisify(execFile);

function outputName(name) {
  return aeFilename(name, 'Figma', 100);
}

function psdPath(parent, name) {
  return path.join(parent, outputName(String(name || '').replace(/\.psd$/i, '')) + '.psd');
}

async function choosePsdDestination(options = {}) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const initialName = outputName(options.name || 'Figma') + '.psd';
  const { stdout } = await run(powershell, [
    '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'web/choose-web-destination.ps1'),
  ], {
    windowsHide: true,
    env: {
      ...process.env,
      F2A_WEB_INITIAL_NAME: initialName,
      F2A_WEB_DIALOG_TITLE: '保存 PSD 文件',
      F2A_WEB_DIALOG_FILTER: 'Photoshop 文件 (*.psd)|*.psd',
      F2A_WEB_DEFAULT_EXT: 'psd',
      F2A_WEB_EXPORT_KIND: 'psd',
    },
  });
  return JSON.parse(stdout.trim()).directory;
}

async function exportPsd(packet, outputPath, options = {}) {
  const target = path.resolve(outputPath);
  const isFile = /\.psd$/i.test(target);
  const finalFile = isFile ? target : path.join(target, outputName(packet.name) + '.psd');
  return writePsdFile(packet, finalFile, options);
}

async function insertPsdInPhotoshop(file) {
  const script = await fs.readFile(path.join(__dirname, 'psd/insert-photoshop.jsx'), 'utf8');
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    '$photoshop = New-Object -ComObject Photoshop.Application',
    '$photoshop.DoJavaScript($env:F2A_PHOTOSHOP_JSX, @($env:F2A_PHOTOSHOP_PSD))',
  ].join('\r\n');
  let documentName;
  try {
    const {stdout} = await run(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-Command', command], {
      windowsHide: true, timeout: 60000,
      env: {...process.env, F2A_PHOTOSHOP_JSX: script, F2A_PHOTOSHOP_PSD: file},
    });
    documentName = stdout.trim();
  } catch (cause) {
    throw new Error('无法将图层放入 Photoshop。', {cause});
  }
  if (!documentName) throw new Error('请先在 Photoshop 中打开目标文档。');
  return documentName;
}

async function sendPsdToPhotoshop(packet, options = {}) {
  if (process.platform !== 'win32' && !options.insertPsdInPhotoshop) {
    throw new Error('发送到 Photoshop 需要 Windows。');
  }
  const directory = await fs.mkdtemp(path.join(path.resolve(options.tempRoot || os.tmpdir()), 'f2a-photoshop-'));
  const file = path.join(directory, 'transfer.psd');
  try {
    await writePsdFile(packet, file, {photoshopTransfer: true});
    const documentName = await (options.insertPsdInPhotoshop || insertPsdInPhotoshop)(file);
    return {documentName};
  } finally {
    await fs.rm(file, {force: true});
    await fs.rmdir(directory);
  }
}

async function publishPsd(packet, destinationFor, options = {}) {
  const temporary = await fs.mkdtemp(path.join(path.resolve(options.tempRoot || os.tmpdir()), 'f2a-psd-'));
  try {
    const tempFile = path.join(temporary, 'output.psd');
    const prepared = await writePsdFile(packet, tempFile, options);
    if (prepared.warnings.length) {
      const issue = prepared.warnings[0];
      throw new Error('图层「' + (issue.layer || '未知') + '」：' + (issue.detail || issue.code || '存在未导出的属性'));
    }
    const destination = await destinationFor(outputName(packet.name));
    if (!destination) return { cancelled: true };
    options.signal?.throwIfAborted();
    const target = path.resolve(destination);
    const parent = path.dirname(target);
    await fs.mkdir(parent, { recursive: true });
    const finalFile = psdPath(parent, path.basename(target));
    const pending = finalFile + '.f2a';
    try {
      await fs.copyFile(tempFile, pending);
      options.signal?.throwIfAborted();
      try { await fs.rename(pending, finalFile); }
      catch (error) {
        throw new Error('无法覆盖已有的 ' + path.basename(finalFile) + '，请先在 Photoshop 中关闭该文件。', {cause: error});
      }
      return {
        ...prepared,
        directory: parent,
        file: finalFile,
        entry: finalFile,
      };
    } catch (error) {
      await fs.rm(pending, { force: true });
      throw error;
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node scripts/export-psd.cjs packet.json output.psd');
    process.exitCode = 1;
  } else {
    fs.readFile(path.resolve(input), 'utf8')
      .then(source => exportPsd(JSON.parse(source), path.resolve(output)))
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}

module.exports = { exportPsd, publishPsd, choosePsdDestination, sendPsdToPhotoshop };
