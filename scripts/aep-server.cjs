'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const {existsSync, readFileSync, writeFileSync, mkdirSync, watchFile, unwatchFile, realpathSync} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFile, execFileSync, spawn} = require('node:child_process');
const {promisify} = require('node:util');
const {createHash, randomUUID} = require('node:crypto');
const {statSync} = require('node:fs');
const {publishAep, chooseDestination, AE_VERSIONS} = require('./export-aep.cjs');
const run = promisify(execFile);

// The service is started once in the background and reused by every panel / plugin window, so a
// restart of AE or Figma does not restart it. Reload the web exporter whenever its sources change
// on disk, otherwise exports keep running whatever writer was loaded when the service started.
const WEB_MODULES = ['./export-web.cjs', './web/writer.cjs', './web/runtime.cjs', './web/project.cjs', './aep/packet.cjs', './aep/publish.cjs', '../client/figmaImageGrade.js', '../host/figma/aeFilename.js']
  .map(file => require.resolve(file));
let webStamp = null;
let webApi = null;
function loadWeb() {
  const stamp = WEB_MODULES.map(file => { try { return statSync(file).mtimeMs; } catch { return 0; } }).join('|');
  if (!webApi || stamp !== webStamp) {
    if (webApi) for (const file of WEB_MODULES) delete require.cache[file];
    webApi = require('./export-web.cjs');
    webStamp = stamp;
  }
  return webApi;
}
loadWeb();

const PSD_MODULES = ['./export-psd.cjs', './psd/writer.cjs', './psd/ag-psd.cjs', '../openpencil/decode-image.cjs', '../openpencil/png.cjs', '../host/figma/aeFilename.js']
  .map(file => require.resolve(file));
let psdStamp = null;
let psdApi = null;
function loadPsd() {
  const stamp = PSD_MODULES.map(file => { try { return statSync(file).mtimeMs; } catch { return 0; } }).join('|');
  if (!psdApi || stamp !== psdStamp) {
    if (psdApi) for (const file of PSD_MODULES) delete require.cache[file];
    psdApi = require('./export-psd.cjs');
    psdStamp = stamp;
  }
  return psdApi;
}
loadPsd();

function friendlyUpdateError(detail) {
  const text = String(detail || '').trim();
  if (!text) return '更新失败，请重试。';
  if (text.includes('Finish the AEP export')) return '请完成当前导出任务后再更新。';
  if (/administrator installer|canceled|cancelled/i.test(text)) return '管理员授权未完成，请重试。';
  if (text.includes('checksum')) return '安装包校验失败，请重试。';
  if (text.includes('already changed')) return '当前版本已发生变化，请刷新重试。';
  return text;
}

function readInstallState(installDir) {
  const manifestPath = path.join(installDir, 'package-manifest.json');
  const canInstall = existsSync(manifestPath) && !existsSync(path.join(installDir, '.git'));
  const versionPath = canInstall ? manifestPath : path.join(installDir, 'version.json');
  let version = null;
  try {
    if (existsSync(versionPath)) {
      const parsed = JSON.parse(readFileSync(versionPath, 'utf8'));
      if (typeof parsed.version === 'string' && parsed.version.trim()) version = parsed.version.trim();
    }
  } catch {}
  return {version, canInstall};
}

function computeInstallId(installDir) {
  let canonical = path.resolve(installDir);
  try { canonical = realpathSync.native ? realpathSync.native(canonical) : realpathSync(canonical); } catch {}
  return createHash('sha256').update(canonical.replace(/[\\/]+$/, '').toLowerCase()).digest('hex').slice(0, 16);
}

function compareVersions(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return null;
  const pa = a.trim().split('.').map(Number);
  const pb = b.trim().split('.').map(Number);
  if (pa.length !== 3 || pb.length !== 3 || pa.some(Number.isNaN) || pb.some(Number.isNaN)) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function isVersionAtLeast(installed, target) {
  const cmp = compareVersions(installed, target);
  return cmp !== null ? cmp >= 0 : (!!installed && installed === target);
}

function defaultUpdateStatusFile() {
  const base = process.env.LOCALAPPDATA || os.tmpdir();
  return path.join(base, 'F2A', 'update-status.json');
}

function start(options = {}) {
  const installDir = path.resolve(options.installDir || path.join(__dirname, '..'));
  const installId = computeInstallId(installDir);
  const updateStatusFile = options.updateStatusFile || defaultUpdateStatusFile();
  const loadUpdater = () => options.updater || require('../client/updateRelease.js');
  const exports = new Map();
  let queue = Promise.resolve();
  let draining = null;
  let pendingUpdate = null;
  let pendingCheckedAt = 0;
  let pendingCheckedVersion = null;
  let updateRuntime = {state: 'idle', version: null, error: null, updatedAt: null};

  function readDiskUpdateStatus() {
    try {
      if (!existsSync(updateStatusFile)) return null;
      return JSON.parse(readFileSync(updateStatusFile, 'utf8'));
    } catch { return null; }
  }

  function writeDiskUpdateStatus(payload) {
    try {
      mkdirSync(path.dirname(updateStatusFile), {recursive: true});
      writeFileSync(updateStatusFile, JSON.stringify(payload), 'utf8');
    } catch {}
  }

  function currentUpdateStatus(meta = readInstallState(installDir)) {
    if (updateRuntime.state === 'downloading') {
      return {installed: meta.version, canInstall: meta.canInstall, ...updateRuntime};
    }
    if (updateRuntime.state === 'installing') {
      const runtimeAgeMs = updateRuntime.updatedAt ? (Date.now() - Date.parse(updateRuntime.updatedAt)) : 0;
      const runtimeDone = updateRuntime.version && meta.version && isVersionAtLeast(meta.version, updateRuntime.version);
      if (runtimeDone || (Number.isFinite(runtimeAgeMs) && runtimeAgeMs >= 10 * 60 * 1000)) {
        const completedVersion = updateRuntime.version;
        const completedAt = updateRuntime.updatedAt;
        updateRuntime = {state: 'idle', version: null, error: null, updatedAt: null};
        if (runtimeDone) {
          return {installed: meta.version, canInstall: meta.canInstall, state: 'completed', version: completedVersion, error: null, updatedAt: completedAt};
        }
      }
    }
    const disk = readDiskUpdateStatus();
    if (disk && typeof disk.state === 'string') {
      const ageMs = disk.updatedAt ? (Date.now() - Date.parse(disk.updatedAt)) : 0;
      if (disk.state === 'completed') {
        return {installed: meta.version, canInstall: meta.canInstall, state: 'completed', version: disk.version || meta.version, error: null, updatedAt: disk.updatedAt || null};
      }
      if (disk.state === 'failed') {
        if (disk.version && meta.version && isVersionAtLeast(meta.version, disk.version)) {
          return {installed: meta.version, canInstall: meta.canInstall, state: 'idle', version: null, error: null, updatedAt: null};
        }
        return {installed: meta.version, canInstall: meta.canInstall, state: 'failed', version: disk.version || null, error: friendlyUpdateError(disk.error), updatedAt: disk.updatedAt || null};
      }
      if (disk.state === 'installing') {
        const targetVersion = disk.version || updateRuntime.version;
        if (targetVersion && meta.version && isVersionAtLeast(meta.version, targetVersion)) {
          return {installed: meta.version, canInstall: meta.canInstall, state: 'completed', version: targetVersion, error: null, updatedAt: disk.updatedAt || null};
        }
        if (!Number.isFinite(ageMs) || ageMs < 10 * 60 * 1000) {
          return {installed: meta.version, canInstall: meta.canInstall, state: 'installing', version: targetVersion, error: null, updatedAt: disk.updatedAt || null};
        }
      }
    }
    return {installed: meta.version, canInstall: meta.canInstall, ...updateRuntime};
  }

  function enqueue(task) {
    if (draining) throw new Error('本地导出服务正在刷新，请稍后重试。');
    const job = queue.then(task);
    queue = job.catch(() => {});
    return job;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const pathname = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && pathname === '/health') {
      const meta = readInstallState(installDir);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({service: 'f2a-aep', version: 3, installId, appVersion: meta.version, canUpdate: meta.canInstall, updateSupported: true, aeVersions: AE_VERSIONS, preserveImageFilters: true, preserveBackgroundBlur: true, singleLayerLabel: true, webExport: true, webBatch: true, psdExport: true, photoshopInsert: true, openFile: true, draining: !!draining})); return;
    }
    if (req.method === 'GET' && pathname === '/update/status') {
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
      res.end(JSON.stringify(currentUpdateStatus())); return;
    }
    if (req.method === 'GET' && pathname === '/update/check') {
      const meta = readInstallState(installDir);
      const force = /[?&]force=1(?:&|$)/.test(req.url || '');
      if (!meta.version) {
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({installed: null, canInstall: false, update: null, status: currentUpdateStatus(meta)})); return;
      }
      try {
        const staleCache = pendingCheckedVersion !== meta.version || !pendingCheckedAt || (Date.now() - pendingCheckedAt) > 5 * 60 * 1000;
        let update = staleCache ? null : pendingUpdate;
        if (force || staleCache) {
          update = await loadUpdater().check(meta.version);
          pendingUpdate = update;
          pendingCheckedAt = Date.now();
          pendingCheckedVersion = meta.version;
        }
        if (update && isVersionAtLeast(meta.version, update.version)) update = null;
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({installed: meta.version, canInstall: meta.canInstall, update: update || null, status: currentUpdateStatus(meta)}));
      } catch (error) {
        res.writeHead(502, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({error: error.userMessage || '检查更新失败，请稍后重试。'}));
      }
      return;
    }
    if (req.method === 'POST' && pathname === '/update/install') {
      const meta = readInstallState(installDir);
      if (!meta.canInstall) {
        res.writeHead(400, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({error: '源码开发版请通过 Git 更新。'})); return;
      }
      const statusNow = currentUpdateStatus(meta);
      if (draining || updateRuntime.state === 'downloading' || statusNow.state === 'installing') {
        res.writeHead(409, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({error: '正在执行更新，请稍候。'})); return;
      }
      let prepared = null;
      try {
        const updater = loadUpdater();
        const cachedValid = pendingCheckedVersion === meta.version && pendingUpdate && !isVersionAtLeast(meta.version, pendingUpdate.version);
        const update = cachedValid ? pendingUpdate : await updater.check(meta.version);
        if (!update || isVersionAtLeast(meta.version, update.version)) {
          pendingUpdate = null;
          pendingCheckedVersion = meta.version;
          pendingCheckedAt = Date.now();
          res.writeHead(400, {'Content-Type': 'application/json; charset=utf-8'});
          res.end(JSON.stringify({error: '当前已是最新版本。'})); return;
        }
        pendingUpdate = update;
        updateRuntime = {state: 'downloading', version: update.version, error: null, updatedAt: new Date().toISOString()};
        prepared = await updater.prepareArchive(update);
        const now = new Date().toISOString();
        writeDiskUpdateStatus({state: 'installing', version: update.version, error: null, updatedAt: now});
        const logFile = path.join(path.dirname(updateStatusFile), 'update.log');
        updater.launchDetachedInstaller(installDir, update, prepared.archive, {statusFile: updateStatusFile, logFile});
        prepared = null; // Ownership transferred to detached installer (-CleanupArchiveParent).
        updateRuntime = {state: 'installing', version: update.version, error: null, updatedAt: now};
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({ok: true, state: 'installing', version: update.version}));
      } catch (error) {
        if (prepared) {
          try { await loadUpdater().cleanupTemporary(prepared.temporary); } catch {}
        }
        const message = error.userMessage || friendlyUpdateError(error.message);
        updateRuntime = {state: 'failed', version: pendingUpdate ? pendingUpdate.version : null, error: message, updatedAt: new Date().toISOString()};
        res.writeHead(400, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({error: message}));
      }
      return;
    }
    if (req.method === 'POST' && pathname === '/shutdown') {
      // Only native local clients (F2A.exe / PowerShell scripts) may request graceful shutdown;
      // reject browser/iframe origins so web pages cannot stop the local export service.
      if (req.headers.origin) {
        res.writeHead(403, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({error: 'Forbidden'})); return;
      }
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', Connection: 'close'});
      res.end(JSON.stringify({ok: true, installId, shuttingDown: true}));
      if (!draining && server.listening) {
        const pending = draining = queue;
        pending.then(() => {
          if (draining !== pending) return;
          if (server.listening) {
            server.close();
            if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
          }
        });
      }
      return;
    }
    if (req.method !== 'POST' || !['/export', '/export-web', '/export-psd', '/send-photoshop', '/open-directory', '/open-file', '/open-preview'].includes(pathname)) { res.writeHead(404); res.end(); return; }
    try {
      const parts = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > 512 * 1024 * 1024) throw new Error('导出数据超过 512 MB');
        parts.push(part);
      }
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (req.url === '/open-directory') {
        const record = exports.get(body.exportId);
        const directory = typeof record === 'string' ? record : record?.directory;
        if (!directory) throw new Error('请先完成导出');
        try { await fs.access(directory); }
        catch (error) { if (error.code === 'ENOENT') throw new Error('导出文件夹已被移动或删除'); throw error; }
        await (options.openDirectory || openDirectory)(directory);
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({ok:true})); return;
      }
      if (req.url === '/open-file') {
        const record = exports.get(body.exportId);
        const file = record && typeof record === 'object' ? (record.file || record.entry) : null;
        if (!file) throw new Error('请先完成导出');
        try { await fs.access(file); }
        catch (error) { if (error.code === 'ENOENT') throw new Error('导出文件已被移动或删除'); throw error; }
        await (options.openFile || openFile)(file, {aeVersion: record.aeVersion || null});
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({ok:true})); return;
      }
      if (req.url === '/open-preview') {
        const record = exports.get(body.exportId);
        const entry = record && typeof record === 'object' ? record.entry : null;
        if (!entry) throw new Error('请先完成 HTML 网页导出');
        try { await fs.access(entry); }
        catch (error) { if (error.code === 'ENOENT') throw new Error('导出的网页文件已被移动或删除'); throw error; }
        await (options.openPreview || loadWeb().openWebPreview)(entry);
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({ok:true})); return;
      }
      if (req.url === '/export-web') {
        const result = await enqueue(async () => {
          const {publishWeb, publishWebPage, exportWebBatch, chooseWebDestination} = loadWeb();
          const choose = name => (options.chooseWebDestination || options.chooseDestination || chooseWebDestination)({...options, name});
          // A continuation can only write to the directory picked for this batch.
          const session = body.batchId && exports.get(body.batchId);
          if (body.batchId && !session?.batch) throw new Error('画板导出已结束，请重新导出。');
          const batchPages = session ? session.batch : [];
          const webOptions = {fit: 'width', ...options, ...(body.fit ? {fit: body.fit} : {})};
          const prepared = session
            ? await exportWebBatch([body.packet], session.directory, {...webOptions, batchPages})
            : body.batch ? await publishWebPage(body.packet, choose, {...webOptions, batchPages})
              : await publishWeb(body.packet, choose, webOptions);
          if (prepared.cancelled) return prepared;
          const exportId = body.batchId || randomUUID();
          exports.set(exportId, {directory: prepared.directory, file: prepared.entry, entry: prepared.entry,
            batch: body.batch && body.more ? batchPages : null, aeVersion: null});
          return {...prepared, exportId};
        });
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify(result));
        if (!options.quiet && !result.cancelled) console.log('Web: ' + result.entry + ' (' + result.totalMs + ' ms)');
        return;
      }
      if (req.url === '/export-psd') {
        const result = await enqueue(async () => {
          const {publishPsd, choosePsdDestination} = loadPsd();
          const prepared = await publishPsd(body.packet,
            name => (options.choosePsdDestination || options.chooseDestination || choosePsdDestination)({...options, name}), options);
          if (prepared.cancelled) return prepared;
          const exportId = randomUUID();
          exports.set(exportId, {directory: prepared.directory, file: prepared.file, entry: prepared.file, aeVersion: null});
          return {...prepared, exportId};
        });
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify(result));
        if (!options.quiet && !result.cancelled) console.log('PSD: ' + result.file + ' (' + result.totalMs + ' ms)');
        return;
      }
      if (req.url === '/send-photoshop') {
        const result = await enqueue(() => loadPsd().sendPsdToPhotoshop(body.packet, options));
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify(result));
        return;
      }
      const result = await enqueue(async () => {
        const prepared = await publishAep(body.packet,
          name => (options.chooseDestination || chooseDestination)({...options, name}), options);
        if (prepared.cancelled) return prepared;
        const exportId = randomUUID();
        exports.set(exportId, {directory: prepared.directory, file: prepared.project, entry: null, aeVersion: prepared.aeVersion || body.packet?.aeVersion || null});
        return {...prepared, exportId};
      });
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
      res.end(JSON.stringify(result));
      if (!options.quiet && !result.cancelled) console.log('AEP: ' + result.project + ' (' + result.totalMs + ' ms)');
    } catch (error) {
      if (error.cause) console.error(error.cause.stderr || error.cause);
      res.writeHead(400, {'Content-Type': 'application/json; charset=utf-8'});
      res.end(JSON.stringify({error: error.message, nodeId: error.nodeId || null}));
    }
  });
  server.requestTimeout = 0;
  server.listen(options.port ?? 7366, '127.0.0.1', () => {
    if (!options.quiet) console.log('F2A AEP: http://127.0.0.1:' + server.address().port + '\n导出时选择位置和名称');
  });
  if (options.updateSignal) {
    // Keep the health check online until queued exports have finished. The launcher
    // can then bind the same port without overlapping two export queues.
    const onSignal = current => {
      if (!current.nlink) { draining = null; return; }
      if (draining || !server.listening) return;
      const pending = draining = queue;
      pending.then(() => {
        if (draining !== pending) return;
        if (existsSync(options.updateSignal) && server.listening) {
          server.close();
          if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
        }
        else draining = null;
      });
    };
    watchFile(options.updateSignal, {interval: 250, persistent: false}, onSignal);
    const stopWatching = () => unwatchFile(options.updateSignal, onSignal);
    server.once('close', stopWatching);
    server.once('error', stopWatching);
  }
  return server;
}

async function openDirectory(directory) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  await run(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', path.join(__dirname, 'open-aep-directory.ps1'), '-Directory', directory], {windowsHide:true, timeout:15000});
}

function defaultAepHandlerMajor() {
  if (process.platform !== 'win32' || typeof execFileSync !== 'function') return null;
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.aep\\UserChoice', '/v', 'ProgId'],
      {encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']});
    const match = /ProgId\s+REG_SZ\s+[^\r\n]*?\.(\d+)\s*(?:\r?\n|$)/i.exec(out);
    return match ? Number(match[1]) : null;
  } catch { return null; }
}

function findCompatibleAeExe(minMajor) {
  if (process.platform !== 'win32' || typeof execFileSync !== 'function' || !Number.isFinite(minMajor)) return null;
  const candidates = [];
  for (const key of ['HKLM\\SOFTWARE\\Adobe\\After Effects', 'HKLM\\SOFTWARE\\WOW6432Node\\Adobe\\After Effects', 'HKCU\\SOFTWARE\\Adobe\\After Effects']) {
    let out = '';
    try {
      out = execFileSync('reg', ['query', key, '/s', '/v', 'InstallPath'],
        {encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']});
    } catch { continue; }
    const pattern = /(?:^|\n)([^\r\n]+)\r?\n\s*InstallPath\s+REG_SZ\s+([^\r\n]+)/gi;
    let match;
    while ((match = pattern.exec(out))) {
      const version = parseFloat(match[1].slice(match[1].lastIndexOf('\\') + 1));
      if (!Number.isFinite(version) || version < minMajor) continue;
      const exe = path.join(match[2].trim(), 'AfterFX.exe');
      if (existsSync(exe)) candidates.push({version, exe});
    }
  }
  candidates.sort((a, b) => a.version - b.version);
  return candidates.length ? candidates[0].exe : null;
}

function launchDetached(exe, args) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(exe, args, {detached: true, stdio: 'ignore', windowsHide: false});
    child.once('error', error => { if (!settled) { settled = true; reject(error); } });
    child.once('spawn', () => {
      child.unref();
      if (!settled) { settled = true; resolve(); }
    });
  });
}

async function openFile(filePath, options = {}) {
  const target = path.resolve(filePath);
  if (process.platform === 'win32') {
    if (/\.aep$/i.test(target) && options.aeVersion) {
      const targetMajor = parseInt(String(options.aeVersion).split('.')[0], 10);
      const defaultMajor = defaultAepHandlerMajor();
      if (Number.isFinite(targetMajor) && Number.isFinite(defaultMajor) && targetMajor > defaultMajor) {
        const aeExe = findCompatibleAeExe(targetMajor);
        if (aeExe) {
          await launchDetached(aeExe, [target]);
          return;
        }
      }
    }
    const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    try {
      await run(powershell, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
        '-Command', 'Start-Process -FilePath $env:F2A_OPEN_FILE',
      ], {windowsHide: true, timeout: 15000, env: {...process.env, F2A_OPEN_FILE: target}});
    } catch (error) {
      const detail = String(error.stderr || error.message || '');
      if (/No application is associated|没有应用程序与此操作的指定文件有关联/i.test(detail)) {
        throw new Error('未找到可打开该文件的默认程序，请先安装对应软件或使用「打开文件夹」', {cause: error});
      }
      throw error;
    }
    return;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  await run(opener, [target], {timeout: 15000});
}

if (require.main === module) {
  const envPort = Number(process.env.F2A_AEP_PORT);
  const port = process.argv.includes('--workspace')
    ? 17366
    : (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : 7366);
  start({port, updateSignal: path.join(__dirname, '..', '.f2a-update-aep')});
}
module.exports = {start, openDirectory, openFile, loadWeb, loadPsd};
