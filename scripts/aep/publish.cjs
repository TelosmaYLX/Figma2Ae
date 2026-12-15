'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const aeFilename = require('../../host/figma/aeFilename.js');

async function stat(file) {
  return fs.lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

function isAsset(name) {
  return typeof name === 'string' && /^(?:\d{4,}|reference|img-[a-f0-9]{20}(?:-\d+)?)\.(?:png|jpe?g|gif|webp)$/.test(name);
}

async function assetNames(folder) {
  return (await stat(folder))?.isDirectory() ? (await fs.readdir(folder)).filter(isAsset) : [];
}

async function resolveOutput(kind, destination) {
  const target = path.resolve(destination);
  const web = kind === 'web';
  const entry = web ? 'index.html' : 'project.aep';
  const parent = path.dirname(target), base = path.basename(target);
  if ((base.toLowerCase() === entry || (!web && base.toLowerCase() === path.basename(parent).toLowerCase() + '.aep')) &&
      (await stat(target))?.isFile()) return {directory: parent, entry: base};
  const name = aeFilename(base.replace(web ? /\.html?$/i : /\.aep$/i, ''), 'Figma', 100);
  return {directory: path.join(parent, name), entry: web ? entry : name + '.aep'};
}

// Both formats use report.json and Windows treats Assets and assets as the same folder.
async function previousBundle(directory, web, entry) {
  const files = await fs.readdir(directory);
  const projects = files.filter(f => /\.aep$/i.test(f)).map(f => f.toLowerCase());
  const conflict = web ? projects.length : files.some(f => /^(?:index\.html|pages\.json)$/i.test(f));
  if (conflict) throw new Error('文件夹内已有' + (web ? ' AEP 工程' : ' HTML 页面') + '，请换个名称。');
  const report = path.join(directory, 'report.json');
  const prev = await stat(report) ? JSON.parse(await fs.readFile(report, 'utf8')) : null;
  const previousEntry = prev?.entry?.toLowerCase();
  if (!web && projects.length && (!projects.includes(entry.toLowerCase()) ||
      (projects.includes(previousEntry) && previousEntry !== entry.toLowerCase())))
    throw new Error('文件夹内已有其他 AEP 工程，请选择原工程或换个名称。');
  if (!prev) return null;
  if (!(web ? prev?.entry === 'index.html' : prev?.format === 'aep')) {
    throw new Error('文件夹内已有其他导出报告，请换个名称。');
  }
  // Older reports have no manifest. Only overwrite matching assets, never guess which are stale.
  if (!Array.isArray(prev.bundleAssets)) return {legacy: true};
  return {assets: new Set(prev.bundleAssets.filter(isAsset))};
}

async function recordAssets(directory, assetDir, entry) {
  const bundleAssets = await assetNames(path.join(directory, assetDir));
  const report = path.join(directory, 'report.json');
  const metadata = JSON.parse(await fs.readFile(report, 'utf8'));
  await fs.writeFile(report, JSON.stringify({...metadata, entry, bundleAssets}, null, 2) + '\n');
  return bundleAssets;
}

// Use the same exclusive lock and rollback for a bundle and an artboard manifest.
async function withStage(directory, signal, incremental, operation, parent) {
  const created = await fs.mkdir(directory, {recursive: true});
  const stage = path.join(directory, '.f2a-publish');
  const incoming = path.join(stage, 'new');
  const undo = [];
  const complete = [];
  let result;
  let cleanup = false;
  async function discard() {
    await fs.rm(stage, {recursive: true, force: true, maxRetries: 3})
      .catch(error => console.warn('导出完成，临时目录未清理', stage, error.message));
  }
  async function rollback() {
    let failure;
    for (const restore of undo.reverse()) {
      try { await restore(); }
      catch (error) { failure ||= error; }
    }
    if (failure) throw new Error('未能完全恢复，备份保留在 ' + stage, {cause: failure});
    if (cleanup) await discard();
    if (created) await fs.rmdir(directory).catch(() => {});
  }
  try {
    // An exclusive staging directory also prevents interleaved saves from two exporters.
    await fs.mkdir(stage);
    cleanup = true;
    async function replace(name, from, owned = true) {
      signal?.throwIfAborted();
      const file = path.join(directory, name);
      const old = await stat(file);
      const backup = path.join(stage, String(undo.length));
      if (old) {
        if (!owned || !old.isFile()) throw new Error('文件夹内已有同名文件「' + name + '」，请换个名称。');
        if (!from) {
          await fs.rename(file, backup);
          undo.push(() => fs.rename(backup, file));
          return true;
        }
        if (incremental && old.size === (await fs.stat(path.join(incoming, from))).size &&
            (await fs.readFile(file)).equals(await fs.readFile(path.join(incoming, from)))) return false;
        // Keep the original in place until its replacement succeeds, especially for a locked AEP.
        await fs.copyFile(file, backup);
      }
      if (!from) return false;
      await fs.rename(path.join(incoming, from), file);
      undo.push(old ? () => fs.rename(backup, file) : () => fs.unlink(file));
      return true;
    }

    result = await operation({incoming, replace, undo, complete});
    signal?.throwIfAborted();
  } catch (error) {
    await rollback();
    throw error;
  }
  if (parent) {
    // Hold the page lock and backups until its parent manifest has committed too.
    parent.undo.push(rollback);
    parent.complete.push(discard);
  } else {
    for (const finish of complete) await finish();
    await discard();
  }
  return result;
}

async function installBundle(source, directory, entry, web, options) {
  const assetDir = web ? 'assets' : 'Assets';
  const assetPath = path.join(directory, assetDir);
  return withStage(directory, options.signal, web, async ({incoming, replace, undo}) => {
    const previous = await previousBundle(directory, web, entry);
    if (web && await stat(path.join(directory, 'pages.json'))) throw new Error('请按画板分别导出到此文件夹。');
    if (web && options.createOnly && (previous || await stat(assetPath) || await stat(path.join(directory, entry))))
      throw new Error('输出文件夹已有导出文件，请选择新的文件夹或启用增量更新。');
    const assetStat = await stat(assetPath);
    if (assetStat && !assetStat.isDirectory()) throw new Error('素材目录不可用，请换个文件夹。');
    try { await fs.rename(source, incoming); }
    catch (error) {
      if (error.code !== 'EXDEV') throw error;
      await fs.cp(source, incoming, {recursive: true});
    }
    const assets = await recordAssets(incoming, assetDir, web ? 'index.html' : entry);
    if (assets.length && !assetStat) {
      await fs.mkdir(assetPath);
      undo.push(() => fs.rmdir(assetPath));
    }

    const next = new Set(assets);
    for (const name of previous?.assets || []) if (!next.has(name)) await replace(path.join(assetDir, name));
    for (const name of assets) {
      const file = path.join(assetDir, name);
      await replace(file, file, !!(previous?.legacy || previous?.assets?.has(name)));
    }
    let changes;
    if (web) {
      changes = await options.installWeb({directory, incoming, previous, replace});
    }
    await replace('report.json', 'report.json');
    try { await replace(entry, web ? 'index.html' : 'project.aep', !web || !!previous); }
    catch (error) {
      if (!web && ['EBUSY', 'EPERM', 'EACCES'].includes(error.code))
        throw new Error('无法覆盖已有的 ' + entry + '，请先在 After Effects 中关闭该工程。', {cause: error});
      throw error;
    }
    return changes;
  }, options.parentStage);
}

// CLI exports know the final directory up front. Write there so AEP absolute footage
// paths also resolve in readers that don't follow the relative paths stored by AE.
async function exportNewBundle(kind, packet, write, directory, options) {
  const web = kind === 'web';
  const files = web ? ['index.html', 'style.css', 'main.js', 'layers.json'] : ['project.aep', 'packet.json'];
  const assetDir = web ? 'assets' : 'Assets';
  await fs.mkdir(directory, {recursive: true});
  const lock = path.join(directory, '.f2a-publish');
  await fs.mkdir(lock);
  try {
    const names = await fs.readdir(directory);
    const existing = names.find(name => /^(?:assets|report\.json|pages\.json|index\.html)$|\.aep$/i.test(name) || files.includes(name.toLowerCase()));
    if (existing) throw new Error('输出文件夹已有 ' + existing + '，请选择新的文件夹');
    try {
      const result = await write(packet, directory, options);
      await recordAssets(directory, assetDir, files[0]);
      return result;
    } catch (error) {
      for (const name of files.concat('report.json')) await fs.rm(path.join(directory, name), {force: true});
      const folder = path.join(directory, assetDir);
      for (const name of await assetNames(folder)) await fs.rm(path.join(folder, name), {force: true});
      await fs.rmdir(folder).catch(() => {}); // Keep any unrelated files added during the export.
      throw error;
    }
  } finally { await fs.rmdir(lock); }
}

async function publishBundle(kind, packet, write, destinationFor, options) {
  const temporary = await fs.mkdtemp(path.join(path.resolve(options.tempRoot || os.tmpdir()), 'f2a-' + kind + '-'));
  try {
    const prepared = await write(packet, temporary, options);
    if (prepared.warnings.length && !options.allowWarnings) {
      const issue = prepared.warnings[0];
      throw new Error('图层「' + (issue.layer || '未知') + '」：' + (issue.detail || issue.code || '存在未导出的属性'));
    }
    const destination = await destinationFor(aeFilename(packet.name, 'Figma', 100));
    if (!destination) return {cancelled: true};
    options.signal?.throwIfAborted();
    const {directory, entry} = kind === 'web' && options.exactDirectory
      ? {directory: path.resolve(destination), entry: 'index.html'} : await resolveOutput(kind, destination);
    const changes = await installBundle(temporary, directory, entry, kind === 'web', options);
    return {...prepared, ...(changes && {changes}), directory, [kind === 'web' ? 'entry' : 'project']: path.join(directory, entry)};
  } finally {
    await fs.rm(temporary, {recursive: true, force: true});
  }
}

module.exports = {publishBundle, exportNewBundle, resolveOutput, withStage, stat};
