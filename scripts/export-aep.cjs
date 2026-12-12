'use strict';

const fs = require('node:fs/promises');
const {existsSync} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {publishBundle, exportNewBundle} = require('./aep/publish.cjs');
const aeFilename = require('../host/figma/aeFilename.js');
const {normalize, AE_VERSIONS} = require('./aep/packet.cjs');
const imageGradeEffect = require('../client/figmaImageGradeEffect.js');
const root = path.resolve(__dirname, '..');
const run = promisify(execFile);

function pythonPath(options = {}) {
  const bundled = path.join(root, 'runtime/python/python.exe');
  return options.python || process.env.F2A_PYTHON || (existsSync(bundled) ? bundled : path.join(root, '.venv-aep',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'));
}

async function chooseDestination(options = {}) {
  const initialName = outputName(options.name || 'Figma').replace(/\.aep$/i, '') + '.aep';
  if (process.platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const {stdout} = await run(powershell, [
      '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, 'web/choose-web-destination.ps1'),
    ], {
      windowsHide: true,
      env: {
        ...process.env,
        F2A_WEB_INITIAL_NAME: initialName,
        F2A_WEB_DIALOG_TITLE: '保存 AEP 工程文件夹',
        F2A_WEB_DIALOG_FILTER: 'AEP 工程文件夹 (*.aep)|*.aep',
        F2A_WEB_DEFAULT_EXT: 'aep',
        F2A_WEB_EXPORT_KIND: 'aep',
      },
    });
    return JSON.parse(stdout.trim()).directory;
  }
  const {stdout} = await run(pythonPath(options), [path.join(__dirname, 'aep/choose-destination.py'), initialName],
    {windowsHide: true, env: {...process.env, PYTHONUTF8: '1'}});
  return JSON.parse(stdout).directory;
}

async function writeAep(packet, directory, options = {}) {
  const started = performance.now();
  const model = normalize(packet);
  const input = path.join(directory, 'packet.json');
  let gradeTables, gradeMode = null;
  try {
    if (model.images.some(image => image.imageFilters)) {
      // Prefer the native Figma 调色 effect; the LUT graph is the fallback for machines
      // where the plug-in cannot be installed, and for AEP targets older than AE CC 2019.
      // The writer only reads gradeTables in LUT mode.
      const grade = imageGradeEffect.resolve(root, {mode: options.imageGradeMode, aeVersion: model.aeVersion});
      gradeMode = grade.mode;
      if (grade.mode === 'effect') {
        model.imageGradeEffect = true;
      } else {
        gradeTables = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-grade-'));
        model.gradeTables = gradeTables;
        require('../client/figmaImageGrade.js').writeTables(gradeTables, model.images);
      }
    }
    await fs.writeFile(input, JSON.stringify(model));
    await run(pythonPath(options), [path.join(__dirname, 'aep/writer.py'), input, directory],
      {windowsHide: true, maxBuffer: 8 * 1024 * 1024, signal: options.signal, env: {...process.env, PYTHONUTF8: '1'}});
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('AEP 导出组件缺少 Python，请重新安装');
    const detail = (error.stderr || error.message).trim();
    const last = detail.split(/\r?\n/).at(-1);
    let issue;
    try { issue = JSON.parse(last); } catch {}
    const failure = new Error(issue?.error || last.replace(/^\w*Error: /, ''), {cause: error});
    failure.nodeId = issue?.nodeId || null;
    throw failure;
  } finally {
    await fs.rm(input, {force: true});
    if (gradeTables) await fs.rm(gradeTables, {recursive:true, force:true});
  }
  const result = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
  result.imageGrade = gradeMode;
  result.totalMs = Math.round(performance.now() - started);
  // Packet may contain large base64 images. Keep only the deliverable and diagnostics.
  return {...result, directory, project: path.join(directory, 'project.aep')};
}

function outputName(name) {
  return aeFilename(name, 'Figma', 100);
}

function exportAep(packet, directory, options = {}) {
  return exportNewBundle('aep', packet, writeAep, directory, options);
}

function publishAep(packet, destinationFor, options = {}) {
  return publishBundle('aep', packet, writeAep, destinationFor, options);
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node scripts/export-aep.cjs packet.json output-directory');
    process.exitCode = 1;
  } else {
    fs.readFile(path.resolve(input), 'utf8')
      .then(source => exportAep(JSON.parse(source), path.resolve(output)))
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
module.exports = {exportAep, publishAep, chooseDestination, AE_VERSIONS};
