'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const aeFilename = require('../host/figma/aeFilename.js');
const {confirmExport} = require('./confirm-export.cjs');

// The picker names a project folder. It can also select the actual entry
// file inside an existing export.
async function chooseBundleEntry(destinationFor, name, extension) {
  const destination = await destinationFor(aeFilename(name, 'Figma', 100));
  if (!destination) return null;
  const selected = path.resolve(destination);
  const parent = path.dirname(selected);
  const folderName = aeFilename(path.basename(selected).replace(extension === 'aep' ? /\.aep$/i : /\.html?$/i, ''), 'Figma', 100);
  const entryName = extension === 'aep' ? folderName + '.aep' : 'index.html';
  const entryNames = extension === 'aep' ? [path.basename(parent).toLowerCase() + '.aep', 'project.aep'] : ['index.html'];
  if (entryNames.includes(path.basename(selected).toLowerCase())) {
    try { if ((await fs.stat(selected)).isFile()) return selected; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return path.join(parent, folderName, entryName);
}

async function saveBundle(write, chooseEntry, sourceName, assetsName, options, checkWarnings) {
  const temporary = await fs.mkdtemp(path.join(options.tempRoot || os.tmpdir(), 'f2a-' + path.extname(sourceName).slice(1) + '-'));
  try {
    const result = await write(temporary);
    if (checkWarnings && result.warnings.length) {
      const issue = result.warnings[0];
      throw new Error('图层「' + (issue.layer || '未知') + '」：' + (issue.detail || issue.code || '存在未导出的属性'));
    }
    const entry = await chooseEntry();
    if (!entry) return {cancelled: true};
    const directory = path.dirname(entry);
    if (path.basename(entry) !== sourceName) await fs.rename(path.join(temporary, sourceName), path.join(temporary, path.basename(entry)));
    const names = await fs.readdir(temporary);
    // Even an export with no images replaces a previous bundle's asset folder.
    const affected = [...new Set([...names, assetsName])];
    options.signal?.throwIfAborted();
    await fs.mkdir(directory, {recursive: true});
    // Use the backup directory to serialize independent exporters targeting the same bundle.
    const backup = path.join(directory, '.f2a-export-backup');
    try { await fs.mkdir(backup); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('导出目录中已有备份，请检查后重试：' + backup);
      throw error;
    }
    const saved = [], installed = [];
    try {
      if (!await confirmExport(directory, affected.map(name => path.join(directory, name)), options)) {
        await fs.rmdir(backup);
        return {cancelled: true};
      }
      options.signal?.throwIfAborted();
      for (const name of affected) {
        const current = path.join(directory, name);
        try {
          if (name !== assetsName && (await fs.lstat(current)).isDirectory()) {
            throw new Error('同名文件夹已存在：' + current);
          }
          await fs.rename(current, path.join(backup, name));
          saved.push(name);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      for (const name of names) {
        installed.push(name);
        await fs.cp(path.join(temporary, name), path.join(directory, name), {recursive: true});
      }
      options.signal?.throwIfAborted();
    } catch (error) {
      for (const name of installed) await fs.rm(path.join(directory, name), {recursive: true, force: true});
      for (const name of saved) await fs.rename(path.join(backup, name), path.join(directory, name));
      await fs.rmdir(backup);
      throw error;
    }
    await fs.rm(backup, {recursive: true, force: true});
    return {...result, directory, [sourceName === 'project.aep' ? 'project' : 'entry']: entry};
  } finally {
    await fs.rm(temporary, {recursive: true, force: true});
  }
}

module.exports = {chooseBundleEntry, saveBundle};
