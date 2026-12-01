'use strict';

var fs = require('fs');
var fsp = fs.promises;
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var stream = require('stream');
var pipeline = require('util').promisify(stream.pipeline);
var filename = require('../host/figma/aeFilename.js');

function send(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

var MAX_PSD_SIZE = 2 * 1024 * 1024 * 1024;
var IMPORT_MODES = ['ACTIVE_COMP', 'FOOTAGE', 'COMP', 'COMP_CROPPED_LAYERS'];

function create(options) {
  var busy = false;
  function loadScript(file) {
    return '$.evalFile(new File(' + options.literal(path.join(options.extension, file).replace(/\\/g, '/')) + ')); ';
  }
  var host = loadScript('host/photoshop/import.jsx');
  var shapes = 'if (typeof AEShapeBuilder === "undefined" || !AEShapeBuilder.addShapeGroup) {' +
    loadScript('host/figma/aeShapeBuilder.jsx') + '} ' + loadScript('host/photoshop/shapes.jsx');
  var groupMasks = loadScript('host/photoshop/groupMasks.jsx');
  function evaluate(call, expected, loadShapes, loadGroupMasks) {
    return new Promise(function (resolve, reject) {
      options.evaluate(host + (loadShapes ? shapes : '') + (loadGroupMasks ? groupMasks : '') + 'F2APhotoshop.' + call, function (output) {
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
    var fields = await evaluate('target()', 'target');
    return {id: Number(fields[1]), name: decodeURIComponent(fields[2]), projectFile: decodeURIComponent(fields[3])};
  }

  async function receive(req, url) {
    if (busy) throw new Error('正在导入 Photoshop 图层，请稍候。');
    if (req.headers['content-type'] !== 'application/octet-stream') throw new Error('请发送分层 PSD。');
    var size = req.headers['content-length'];
    if (size != null && (!Number.isSafeInteger(Number(size)) || Number(size) < 26 || Number(size) > MAX_PSD_SIZE)) {
      throw new Error('PSD 文件大小超出支持范围。');
    }
    var token = url.searchParams.get('target');
    if (!token || !/^[0-9a-f]{64}$/.test(token)) {
      throw new Error('AE 目标项目无效。');
    }
    var importAs = url.searchParams.get('importAs');
    if (importAs === null) importAs = 'COMP_CROPPED_LAYERS';
    if (IMPORT_MODES.indexOf(importAs) === -1) throw new Error('PSD 导入方式无效。');
    var convertShapes = importAs !== 'FOOTAGE' && url.searchParams.get('convertShapes') === '1';
    var groupMaskTag = importAs !== 'FOOTAGE' && url.searchParams.get('groupMaskTag');
    if (groupMaskTag && !/^F2A_Mask_[1-9][0-9]{0,5}_[a-z0-9]{1,40}$/.test(groupMaskTag)) {
      throw new Error('Photoshop 组蒙版数据无效。');
    }
    var useActiveComp = importAs === 'ACTIVE_COMP' || url.searchParams.has('compId');
    var compId = useActiveComp ? Number(url.searchParams.get('compId')) : 0;
    if (useActiveComp && (!Number.isSafeInteger(compId) || compId <= 0 || importAs === 'FOOTAGE')) {
      throw new Error('AE 目标合成无效。');
    }
    var name = (url.searchParams.get('name') || 'Photoshop').slice(0, 100);
    var assetName = filename(name, 'Photoshop', 100);
    busy = true;
    var scratch, shapeFile, assetDir, asset, retained = false;
    try {
      var destination = await target();
      var projectFile = destination.projectFile;
      if (targetToken(projectFile) !== token) throw new Error('AE 项目已切换，请重新发送。');
      if (useActiveComp && destination.id !== compId) {
        throw new Error('AE 当前合成已切换，请重新发送。');
      }
      scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-ps-ae-'));
      var staging = path.join(scratch, 'selection.psd');
      var bytes = 0;
      var measure = new stream.Transform({transform: function (chunk, encoding, done) {
        bytes += chunk.length;
        if (bytes > MAX_PSD_SIZE) done(new Error('PSD 文件大小超出支持范围。'));
        else done(null, chunk);
      }});
      await pipeline(req, measure, fs.createWriteStream(staging, {flags: 'wx'}));
      if (bytes < 26) throw new Error('PSD 文件不完整。');
      var header = Buffer.alloc(26);
      var file = await fsp.open(staging, 'r');
      try { await file.read(header, 0, header.length, 0); }
      finally { await file.close(); }
      if (header.toString('ascii', 0, 4) !== '8BPS' || header.readUInt16BE(4) !== 1 ||
          header.readUInt32BE(14) < 1 || header.readUInt32BE(14) > 30000 ||
          header.readUInt32BE(18) < 1 || header.readUInt32BE(18) > 30000) throw new Error('PSD 画布无效或超出 AE 的尺寸范围。');
      var base = projectFile ? path.join(path.dirname(projectFile), 'Assets') :
        (options.imageFolder() || path.join(process.env.LOCALAPPDATA || os.homedir(), 'F2A', 'Assets'));
      var folder = path.join(base, 'Photoshop');
      await fsp.mkdir(folder, {recursive: true});
      // AE names the imported item from the PSD. Keep the filename and isolate repeated sends.
      assetDir = await fsp.mkdtemp(path.join(folder, 'PSD-'));
      asset = path.join(assetDir, assetName + '.psd');
      await fsp.copyFile(staging, asset, fs.constants.COPYFILE_EXCL);
      var job = {file: asset, projectFile: projectFile, importAs: importAs};
      if (compId) job.compId = compId;
      if (groupMaskTag) job.groupMaskTag = groupMaskTag;
      if (convertShapes) {
        var data;
        try { data = require('./photoshopShapes.js').readShapes(await fsp.readFile(staging)); }
        catch (error) { console.warn('[Photoshop shapes]', error.message); }
        if (data) {
          shapeFile = path.join(scratch, 'shapes.json');
          await fsp.writeFile(shapeFile, options.literal(data), 'utf8');
          job.shapeFile = shapeFile;
        }
      }
      var result = await evaluate('receive(' + options.literal(job) + ')', 'ok', !!shapeFile, !!groupMaskTag);
      retained = true;
      var importedName = decodeURIComponent(result[1]);
      if (result[2] === 'footage') return {ok: true, footage: importedName, mode: 'footage'};
      var reply = {ok: true, composition: importedName, mode: 'layers', layers: Number(result[3])};
      if (convertShapes) reply.shapes = Number(result[4]) || 0;
      return reply;
    } finally {
      if (asset && !retained) await fsp.unlink(asset).catch(logCleanupError);
      if (assetDir && !retained) await fsp.rmdir(assetDir).catch(logCleanupError);
      if (scratch) {
        if (shapeFile) await fsp.unlink(shapeFile).catch(logCleanupError);
        await fsp.unlink(path.join(scratch, 'selection.psd')).catch(logCleanupError);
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
        send(res, 200, {id: destination.id, name: destination.name, token: targetToken(destination.projectFile),
          importModes: IMPORT_MODES, canTargetComp: true, canConvertShapes: true, canPreserveGroupMasks: true});
      } else if (req.method === 'POST' && url.pathname === '/photoshop/import') {
        send(res, 200, await receive(req, url));
      } else send(res, 404, {error: '接口不存在。'});
    } catch (error) { if (!res.destroyed) send(res, 400, {error: error.message}); }
  };
}

module.exports = {create: create};
