'use strict';

var fs = require('fs');
var fsp = require('./cepFiles.js');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var URL = require('url').URL;
var mkdir = require('util').promisify(fs.mkdir);
var photoshopFilename = require('../host/figma/aeFilename.js').fromPhotoshopLayer;
var photoshopLayout = require('./photoshopLayout.js');
var smartObjects = require('./photoshopSmartObjects.js');

function send(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

var MAX_PSD_SIZE = 2 * 1024 * 1024 * 1024;
var MAX_SOURCE_REQUEST = 2 * 1024 * 1024;
var IMPORT_MODES = ['ACTIVE_COMP', 'FOOTAGE', 'COMP', 'COMP_CROPPED_LAYERS'];

async function checkPsd(filePath) {
  var file = await fsp.open(filePath, 'r');
  var header = Buffer.alloc(26);
  var result;
  try { result = await file.read(header, 0, header.length, 0); }
  finally { await file.close(); }
  if (result.bytesRead < header.length) throw new Error('PSD 文件不完整。');
  if (header.toString('ascii', 0, 4) !== '8BPS' || header.readUInt16BE(4) !== 1 ||
      header.readUInt32BE(14) < 1 || header.readUInt32BE(14) > 30000 ||
      header.readUInt32BE(18) < 1 || header.readUInt32BE(18) > 30000) throw new Error('PSD 画布无效或超出 AE 的尺寸范围。');
}

// IncomingMessage on CEP 9 has no async iterator. Pause between writes so large
// transfers apply backpressure and the last write finishes before closing the file.
function readRequest(req, limit, message, append) {
  return new Promise(function (resolve, reject) {
    var size = 0, stopped = false, pending = Promise.resolve();
    function fail(error) {
      if (stopped) return;
      stopped = true;
      req.removeListener('data', receive);
      req.resume();
      pending.then(function () { reject(error); }, reject);
    }
    function abort() { fail(new Error('Photoshop 传输已中断。')); }
    function receive(chunk) {
      size += chunk.length;
      if (size > limit) { fail(new Error(message)); return; }
      req.pause();
      pending = Promise.resolve().then(function () { return append(chunk); });
      pending.then(function () { if (!stopped) req.resume(); }, fail);
    }
    req.once('error', fail);
    req.once('aborted', abort);
    req.once('end', function () { if (!stopped) pending.then(resolve, reject); });
    if (req.aborted) abort();
    else req.on('data', receive);
  });
}

function localPath(file) {
  return typeof file === 'string' && path.isAbsolute(file) && !/^[\\/]{2}/.test(file);
}

async function readSource(req, linked) {
  var chunks = [];
  await readRequest(req, MAX_SOURCE_REQUEST, 'PSD 文件信息过大。', function (chunk) { chunks.push(chunk); });
  var source;
  try { source = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch (error) { throw new Error('PSD 文件信息无效。'); }
  if (!source || !localPath(source.file) || path.extname(source.file).toLowerCase() !== '.psd' ||
      (linked && (!Array.isArray(source.selection) || !source.selection.length))) throw new Error('PSD 文件信息无效。');
  var stat = await fsp.stat(source.file).catch(function (error) {
    if (error.code === 'ENOENT') throw new Error('找不到 PSD 文件。');
    throw error;
  });
  if (!stat.isFile() || stat.size > MAX_PSD_SIZE) throw new Error('PSD 文件无效或超出支持范围。');
  if (linked) source.stamp = smartObjects.stamp(stat);
  return source;
}

function create(options) {
  var busy = false, syncing;
  var links = smartObjects.linkedSources();
  function photoshopFolder(projectFile) {
    var base = projectFile ? path.join(path.dirname(projectFile), 'Assets') :
      (options.imageFolder() || path.join(process.env.LOCALAPPDATA || os.homedir(), 'F2A', 'Assets'));
    return path.join(base, 'Photoshop');
  }
  function loadScript(file) {
    return '__F2A_SCRIPT_FILE=' + options.literal(path.join(options.extension, file).replace(/\\/g, '/')) + '; try{eval((function(f){f.encoding="UTF-8";if(!f.open("r"))throw Error("Cannot read "+f.fsName);var s;try{s=f.read();}finally{f.close();}return s;})(new File(File.encode(__F2A_SCRIPT_FILE))));}finally{__F2A_SCRIPT_FILE="";} ';
  }
  var host = loadScript('host/photoshop/import.jsx');
  var shapes = 'if (typeof AEShapeBuilder === "undefined" || !AEShapeBuilder.addShapeGroup) {' +
    loadScript('host/figma/aeShapeBuilder.jsx') + '} ' + loadScript('host/photoshop/shapes.jsx');
  var groupMasks = loadScript('host/photoshop/groupMasks.jsx');
  var sourceLinks = loadScript('host/photoshop/sourceLinks.jsx');
  var layoutScript = loadScript('host/photoshop/layerLayout.jsx');
  var smartScript = loadScript('host/photoshop/smartObjects.jsx');
  function evaluate(call, expected, job) {
    return new Promise(function (resolve, reject) {
      var scripts = job ? (job.shapeFile ? shapes : '') + (job.groupMaskTag ? groupMasks : '') +
        (job.selection ? sourceLinks : '') + (job.layout || job.groupMaskTag || job.smartObjects ? layoutScript : '') +
        (job.smartObjects ? smartScript : '') : '';
      options.evaluate(host + scripts + call, function (output) {
        try {
          var fields = String(output || '').split('\t');
          if (fields[0] === 'error') throw new Error(decodeURIComponent(fields[1]));
          if (fields[0] !== expected) throw new Error('AE 未能执行 Photoshop 导入。');
          resolve(fields);
        } catch (error) { reject(error); }
      });
    });
  }

  async function target() {
    var fields = await evaluate('F2APhotoshop.target()', 'target');
    return {id: Number(fields[1]), name: decodeURIComponent(fields[2]), projectFile: decodeURIComponent(fields[3]),
      canRelinkLayers: fields[4] === '1', numItems: Number(fields[5]) || 0};
  }

  async function receive(req, url, sourceKind) {
    if (busy) throw new Error('正在导入 Photoshop 图层，请稍候。');
    var linked = sourceKind === 'linked';
    var contentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (contentType !== (sourceKind ? 'application/json' : 'application/octet-stream')) {
      throw new Error(sourceKind ? 'PSD 文件信息无效。' : '请发送分层 PSD。');
    }
    var size = req.headers['content-length'];
    if (size != null && (!Number.isSafeInteger(Number(size)) ||
        Number(size) < (sourceKind ? 1 : 26) || Number(size) > (sourceKind ? MAX_SOURCE_REQUEST : MAX_PSD_SIZE))) {
      throw new Error('PSD 数据大小超出支持范围。');
    }
    var token = url.searchParams.get('target');
    if (!token || !/^[0-9a-f]{64}$/.test(token)) {
      throw new Error('AE 目标项目无效。');
    }
    var importAs = url.searchParams.get('importAs');
    if (importAs === null) importAs = 'COMP_CROPPED_LAYERS';
    if (IMPORT_MODES.indexOf(importAs) === -1 || (linked && importAs === 'FOOTAGE')) throw new Error('PSD 导入方式无效。');
    var convertShapes = !linked && importAs !== 'FOOTAGE' && url.searchParams.get('convertShapes') === '1';
    var expandSmart = importAs !== 'FOOTAGE' && url.searchParams.get('expandSmartObjects') === '1';
    var preserveSkew = importAs !== 'FOOTAGE' && url.searchParams.get('preserveSkew') === '1';
    var extractSmart = expandSmart || preserveSkew;
    var groupMaskTag = !linked && importAs !== 'FOOTAGE' && url.searchParams.get('groupMaskTag');
    if (groupMaskTag && !/^F2A_Mask_[1-9][0-9]{0,5}_[a-z0-9]{1,40}$/.test(groupMaskTag)) {
      throw new Error('Photoshop 组蒙版数据无效。');
    }
    var useActiveComp = importAs === 'ACTIVE_COMP' || url.searchParams.has('compId');
    var compId = useActiveComp ? Number(url.searchParams.get('compId')) : 0;
    if (useActiveComp && (!Number.isSafeInteger(compId) || compId <= 0 || importAs === 'FOOTAGE')) {
      throw new Error('AE 目标合成无效。');
    }
    var name = url.searchParams.get('name') || 'Photoshop';
    busy = true;
    var scratch, shapeFile, assetDir, asset, subsetFile, keepMasks, retained = false;
    var donors = [], maskFiles = [];
    var transfer = {files: []}, keptFiles = [], extracted;
    var groupDir, createdDirectories = [];
    try {
      if (syncing) await syncing;
      var destination = await target();
      var projectFile = destination.projectFile;
      if (targetToken(projectFile) !== token) throw new Error('AE 项目已切换，请重新发送。');
      if (useActiveComp && destination.id !== compId) {
        throw new Error('AE 当前合成已切换，请重新发送。');
      }
      var source = sourceKind && await readSource(req, linked);
      var documentPath = extractSmart && (linked ? source.file : url.searchParams.get('sourceDocument'));
      if (documentPath && !linked && (!localPath(documentPath) || !/\.ps[db]$/i.test(documentPath) ||
          !(await fsp.stat(documentPath)).isFile())) throw new Error('源 Photoshop 文档路径无效。');
      async function ensureDirectory(folder) {
        try { await mkdir(folder); createdDirectories.push(folder); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
        return folder;
      }
      async function sourceGroup() {
        if (!groupDir) {
          var suffix = smartObjects.groupSuffix;
          var base = photoshopFilename(path.parse(documentPath).name, 'Photoshop', 255 - suffix.length);
          groupDir = await ensureDirectory(path.join(path.dirname(documentPath), base + suffix));
        }
        return groupDir;
      }
      async function supportDirectory() {
        return ensureDirectory(path.join(await sourceGroup(), smartObjects.supportName));
      }
      async function assetDirectory() {
        if (!assetDir) {
          var folder = documentPath ? await supportDirectory() : photoshopFolder(projectFile);
          if (!documentPath) await fsp.mkdir(folder, {recursive: true});
          assetDir = await fsp.mkdtemp(path.join(folder, 'PSD-'));
          createdDirectories.push(assetDir);
        }
        return assetDir;
      }
      async function smartDirectory() {
        return documentPath ? sourceGroup() : ensureDirectory(path.join(await assetDirectory(), 'Smart Objects'));
      }
      async function scratchDirectory() {
        if (!scratch) scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-ps-ae-'));
        return scratch;
      }
      async function createLayout(file, data, plan, resource) {
        const nested = resource !== undefined;
        const knockouts = plan.knockouts;
        const isolate = !nested && compId && plan.isolate;
        if (!plan.stacks.length && !plan.masks.length && !plan.ranges.length && !plan.feathers.length &&
            !knockouts.length && !plan.unmasked.length && !isolate) return;
        const spec = {stacks: plan.stacks, ranges: plan.ranges, feathers: plan.feathers, masks: []};
        if (isolate) spec.isolate = true;
        if (plan.unmasked.length) spec.unmasked = plan.unmasked;
        if (knockouts.length) spec.knockouts = knockouts;
        if (plan.offsets.length) {
          const name = nested ? 'layers-' + resource + (data.psb ? '.psb' : '.psd') : 'layers.psd';
          donors.push(path.join(await scratchDirectory(), name));
          spec.donor = await photoshopLayout.writeDonor(file, scratch, plan.offsets, name);
        }
        if (plan.masks.length || plan.carriers.length) {
          const masks = nested || !groupMaskTag ? plan.masks : [];
          if (masks.length || plan.carriers.length) {
            spec.maskFile = path.join(await assetDirectory(), 'Masks-' + crypto.randomBytes(4).toString('hex') + '.psd');
            const entry = {file: spec.maskFile, resource};
            maskFiles.push(entry);
            const bytes = await photoshopLayout.writeMasks(file, spec.maskFile, data, masks, plan.carriers);
            if (linked && (masks.length || plan.carriers.some(c => c.mask)))
              entry.sheet = smartObjects.maskBinding(spec.maskFile, data, plan, bytes);
          }
          const used = spec.maskFile ? masks : plan.masks;
          spec.masks = used.map(m => ({key: 'M' + m.node.index, path: m.original, independent: m.independent,
            composite: m.composite}));
        }
        return spec;
      }
      var job = {projectFile: projectFile, importAs: importAs};
      if (linked) {
        job.file = source.file;
        job.selection = source.selection;
        job.name = name.slice(0, 100).replace(/[\uD800-\uDBFF]$/, '');
      } else {
        var assetName = photoshopFilename(name, 'Photoshop', 100);
        asset = path.join(await assetDirectory(), assetName + '.psd');
        if (source) await fsp.copyFile(source.file, asset, fs.constants.COPYFILE_EXCL);
        else {
          var output = await fsp.open(asset, 'wx');
          try {
            await readRequest(req, MAX_PSD_SIZE, 'PSD 文件大小超出支持范围。', function (chunk) {
              return output.writeFile(chunk);
            });
          } finally { await output.close(); }
        }
        job.file = asset;
      }
      await checkPsd(job.file);
      if (compId) job.compId = compId;
      if (groupMaskTag) job.groupMaskTag = groupMaskTag;
      if (importAs !== 'FOOTAGE') {
        var layout = await photoshopLayout.readLayout(job.file, linked && destination.canRelinkLayers);
        var plan = layout && photoshopLayout.planLayout(layout, job.selection, extractSmart);
        if (plan && plan.smartObjects.length) {
          extracted = await smartObjects.extract(job.file, plan.smartObjects, smartDirectory, transfer,
            documentPath || job.file, {expandAll: expandSmart, preserveSkew: preserveSkew, createLayout: createLayout});
          if (extracted.job.instances.length || extracted.job.skipped) job.smartObjects = extracted.job;
          else extracted = null;
        }
        if (plan && plan.selection) job.selection = plan.selection;
        const spec = plan && await createLayout(job.file, layout, plan);
        if (spec) job.layout = spec;
        else if (linked && layout && destination.canRelinkLayers) {
          var subset = photoshopLayout.planSubset(layout, source.selection);
          if (subset) {
            try {
              subsetFile = path.join(await scratchDirectory(), path.basename(job.file));
              await photoshopLayout.writeSubset(job.file, subsetFile, layout, subset);
              job.subset = {file: subsetFile, layers: subset.layers, selection: subset.selection,
                size: layout.size, modified: layout.modified};
            } catch (error) { console.warn('[Photoshop layer subset]', error.message); }
          }
        }
      }
      if (convertShapes) {
        var data;
        try { data = require('./photoshopShapes.js').readShapes(await fsp.readFile(asset)); }
        catch (error) { console.warn('[Photoshop shapes]', error.message); }
        if (data) {
          shapeFile = path.join(await scratchDirectory(), 'shapes.json');
          await fsp.writeFile(shapeFile, options.literal(data), 'utf8');
          job.shapeFile = shapeFile;
        }
      }
      var result = await evaluate('F2APhotoshop.receive(' + options.literal(job) + ')', 'ok', job);
      retained = true;
      keepMasks = Number(result[5]) > 0;
      var importedName = decodeURIComponent(result[1]);
      if (result[2] === 'footage') return {ok: true, footage: importedName, mode: 'footage'};
      var reply = {ok: true, composition: importedName, mode: 'layers', layers: Number(result[3])};
      if (convertShapes) reply.shapes = Number(result[4]) || 0;
      for (const mask of maskFiles) {
        if (!mask.sheet) continue;
        if (mask.resource !== undefined) extracted.bindings[mask.resource].sheet = mask.sheet;
        else if (keepMasks) await links.register(path.dirname(mask.file), {
          source: job.file, stamp: source.stamp, selection: source.selection, sheet: mask.sheet,
        });
      }
      if (extracted) {
        reply.expanded = Number(result[6]) || 0;
        reply.preserved = Number(result[7]) || 0;
        keptFiles = result[8] ? result[8].split(',').map(Number) : [];
        if (linked && keptFiles.length) await links.register(await supportDirectory(), {
          source: job.file, stamp: source.stamp, dependencies: extracted.dependencies,
          assets: keptFiles.map(index => extracted.bindings[index]),
        });
      }
      return reply;
    } finally {
      for (var i = 0; i < transfer.files.length; i++) {
        if (keptFiles.indexOf(i) === -1) await fsp.unlink(transfer.files[i]).catch(logCleanupError);
      }
      if (asset && !retained) await fsp.unlink(asset).catch(logCleanupError);
      for (const mask of maskFiles) {
        if (mask.resource === undefined ? !keepMasks : keptFiles.indexOf(mask.resource) === -1) {
          await fsp.unlink(mask.file).catch(logCleanupError);
        }
      }
      for (var d = createdDirectories.length - 1; d >= 0; d--) {
        await fsp.rmdir(createdDirectories[d]).catch(error => {
          if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') logCleanupError(error);
        });
      }
      if (scratch) {
        if (subsetFile) await fsp.unlink(subsetFile).catch(logCleanupError);
        for (const donor of donors) await fsp.unlink(donor).catch(logCleanupError);
        if (shapeFile) await fsp.unlink(shapeFile).catch(logCleanupError);
        await fsp.rmdir(scratch).catch(logCleanupError);
      }
      busy = false;
    }
  }

  function logCleanupError(error) {
    if (error.code !== 'ENOENT') console.warn('[Photoshop bridge cleanup]', error.message);
  }

  function targetToken(projectFile) {
    return crypto.createHash('sha256').update(projectFile).digest('hex');
  }

  return async function (req, res) {
    var url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.headers['x-f2a-photoshop'] !== '1') { send(res, 403, {error: '请从 Photoshop 的 F2A 面板发送。'}); return; }
      if (req.method === 'GET' && url.pathname === '/photoshop/target') {
        var destination = await target();
        if (!busy && !syncing) {
          var projectFile = destination.projectFile;
          var key = projectFile + '\t' + destination.numItems;
          syncing = links.refresh(key, async () => {
            if (!destination.numItems) return [];
            var dirs = await evaluate('F2APhotoshopSmartObjects.directories(' + options.literal(projectFile) + ')',
              'folders', {smartObjects: true});
            return dirs.slice(1).map(decodeURIComponent);
          }, files => evaluate('F2APhotoshopSmartObjects.reload(' +
            options.literal(projectFile) + ',' + options.literal(files) + ')', 'ok', {smartObjects: true}))
            .then(() => { syncing = null; }, error => {
              syncing = null;
              console.warn('[Photoshop smart object refresh]', error.message);
            });
        }
        send(res, 200, {id: destination.id, name: destination.name, token: targetToken(destination.projectFile),
          importModes: IMPORT_MODES, canTargetComp: true, canConvertShapes: true, canPreserveGroupMasks: true,
          canReadGroupMasks: true, canLinkPsd: true, canCopyStagedPsd: true, canExpandSmartObjects: true,
          canPreserveSmartSkew: true});
      } else if (req.method === 'POST' && url.pathname === '/photoshop/import') {
        send(res, 200, await receive(req, url));
      } else if (req.method === 'POST' && url.pathname === '/photoshop/import-source') {
        send(res, 200, await receive(req, url, 'linked'));
      } else if (req.method === 'POST' && url.pathname === '/photoshop/import-staged') {
        send(res, 200, await receive(req, url, 'staged'));
      } else send(res, 404, {error: '接口不存在。'});
    } catch (error) { if (!res.destroyed) send(res, 400, {error: error.message}); }
  };
}

module.exports = {create: create};
