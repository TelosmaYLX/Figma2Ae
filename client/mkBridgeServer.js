/*
 * mkBridgeServer.js — Overlord-style localhost bridge.
 * A dependency-free WebSocket server that runs in the CEP panel's Node context (AE side).
 * The Figma plugin connects to ws://localhost:PORT and "ships" SVG; this server receives it,
 * saves a temp .svg, and calls back so the panel can run runSvgToShapes() in ExtendScript.
 *
 * No npm deps — implements the WebSocket handshake + minimal frame codec by hand,
 * so it works in a vanilla CEP Node runtime.
 *
 *   var bridge = require('./mkBridgeServer.js');
 *   var server = bridge.start({
 *     port: 7365,
 *     onSvg: function (svg, meta) {
 *       var p = bridge.saveTemp(svg);
 *       // csInterface.evalScript('runSvgToShapes("' + p.replace(/\\/g,'/') + '")', cb);
 *       return { ok: true };                  // returned to the plugin as an ack
 *     },
 *     onStatus: function (s) { console.log('[bridge]', s); }
 *   });
 */

var http = require('http');
var crypto = require('crypto');

var WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

// ---- frame decode (client->server frames are masked) -----------------------
function decodeFrames(buf, state) {
  // state.partial carries leftover bytes between chunks
  var data = state.partial ? Buffer.concat([state.partial, buf]) : buf;
  state.partial = null;
  var msgs = [];
  var offset = 0;
  while (offset + 2 <= data.length) {
    var b0 = data[offset], b1 = data[offset + 1];
    var fin = (b0 & 0x80) !== 0;
    var opcode = b0 & 0x0f;
    var masked = (b1 & 0x80) !== 0;
    var len = b1 & 0x7f;
    var p = offset + 2;
    if (len === 126) { if (p + 2 > data.length) break; len = data.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (p + 8 > data.length) break; len = data.readUInt32BE(p) * 0x100000000 + data.readUInt32BE(p + 4); p += 8; } // 32-bit math (legacy-Node safe)
    var mask = null;
    if (masked) { if (p + 4 > data.length) break; mask = data.slice(p, p + 4); p += 4; }
    if (p + len > data.length) break; // wait for more
    var payload = data.slice(p, p + len);
    if (masked) { for (var i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]; }
    msgs.push({ opcode: opcode, fin: fin, payload: payload });
    offset = p + len;
  }
  if (offset < data.length) state.partial = data.slice(offset);
  return msgs;
}

// ---- frame encode (server->client frames are unmasked) ---------------------
function encodeText(str) {
  var payload = Buffer.from(str, 'utf8');
  var len = payload.length, header;
  if (len < 126) { header = Buffer.from([0x81, len]); }
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeUInt32BE(Math.floor(len / 0x100000000), 2); header.writeUInt32BE(len % 0x100000000, 6); }
  return Buffer.concat([header, payload]);
}
function encodeClose() { return Buffer.from([0x88, 0x00]); }
function encodePong(payload) {
  var p = payload || Buffer.alloc(0);
  return Buffer.concat([Buffer.from([0x8a, p.length]), p]);
}

function start(opts) {
  opts = opts || {};
  var port = opts.port == null ? 7365 : opts.port;
  var onSvg = opts.onSvg || function () { return { ok: true }; };
  var onImages = opts.onImages || function () { return { ok: true }; };
  // A Figma window and an OpenPencil export can stream at the same time.
  // Older senders have one implicit batch per WebSocket, or one for HTTP.
  var batches = new Map();
  var httpBatchIdleMs = opts.httpBatchIdleMs || 5 * 60 * 1000;
  function removeBatch(batch) {
    if (batch.timer) clearTimeout(batch.timer);
    batches.delete(batch.id);
  }
  function abortImages(batch, message) {
    removeBatch(batch);
    if (opts.onAbort) opts.onAbort(message, batch.id);
    return { ok: false, error: message };
  }
  // HTTP has no persistent client socket. A sender that exits without an abort
  // must not leave the import queue waiting for its first image or final commit.
  function resetHttpIdleTimer(batch) {
    if (batch.client.via !== 'http' || !batch.explicit || !batch.id) return;
    if (batch.timer) clearTimeout(batch.timer);
    batch.timer = setTimeout(function () {
      abortImages(batch, '图片接收超时，已取消导入');
    }, httpBatchIdleMs);
  }
  function flushImages(batch) {
    if (batch.count !== batch.expected) return abortImages(batch, '图片数据不完整，已取消导入');
    var result;
    try { result = onImages(batch.images, batch.id); }
    catch (e) { return abortImages(batch, e.message); }
    if (result && result.ok === false) return abortImages(batch, result.error || '图片导入失败');
    removeBatch(batch);
    return { ok: true, flushed: true };
  }
  function receiveImage(batch, msg) {
    if (!batch) return { ok: false, error: '没有等待图片的导入任务' };
    if (msg.type === 'export-abort') return abortImages(batch, msg.message || '导出失败，已取消导入');
    if (msg.type === 'images-complete') return flushImages(batch);
    var index = msg.index == null ? batch.count : msg.index;
    if (!msg.image || !Number.isInteger(index) || index < 0 || index >= batch.expected ||
        batch.images[index] || (msg.total != null && msg.total !== batch.expected))
      return abortImages(batch, '图片序号或数量错误，已取消导入');
    batch.images[index] = msg.image;
    batch.count++;
    if (batch.explicit) {
      resetHttpIdleTimer(batch);
    } else {
      if (batch.count === batch.expected) return flushImages(batch);
      if (batch.timer) clearTimeout(batch.timer);
      batch.timer = setTimeout(function () { flushImages(batch); }, 2000);
    }
    return { ok: true, buffered: batch.count };
  }
  var onStatus = opts.onStatus || function () {};

  var server = http.createServer(function (req, res) {
    if (opts.onPhotoshop && req.url.indexOf('/photoshop/') === 0) {
      opts.onPhotoshop(req, res);
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Private-Network':'true'});
      res.end(); return;
    }
    if (req.url === '/aep/start' && req.method === 'POST') {
      function started(error) {
        res.writeHead(error ? 400 : 200, {'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
        res.end(JSON.stringify(error ? {ok:false,error:error.message} : {ok:true}));
      }
      try {
        if (!opts.onStartAep) throw new Error('请更新并重新打开 AE 的 F2A 面板。');
        opts.onStartAep(started);
      } catch (error) { started(error); }
      return;
    }
    if (req.url === '/image-folder') {
      function reply(error, directory) {
        res.writeHead(error ? 400 : 200, {'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
        res.end(JSON.stringify(error ? {error:error.message} : {directory:directory || null, preserveImageFilters:true, singleLayerLabel:true, preserveBackgroundBlur:true}));
      }
      try {
        if (req.method === 'GET' && opts.onGetImageFolder) reply(null, opts.onGetImageFolder());
        else if (req.method === 'POST' && opts.onChooseImageFolder) opts.onChooseImageFolder(reply);
        else reply(new Error('请重新打开 AE 的 F2A 面板'));
      } catch (error) { reply(error); }
      return;
    }
    // simple health check + HTTP file fallback (plugin can POST here if WS is blocked)
    if (req.method === 'POST') {
      var chunks = [];
      req.on('data', function (c) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); });
      req.on('end', function () {
        var ack = safeHandle(Buffer.concat(chunks).toString('utf8'), { via: 'http' });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify(ack));
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end('f2a bridge up on ' + port);
  });

  var sockets = new Set();
  server.on('connection', function (socket) {
    sockets.add(socket);
    socket.once('close', function () { sockets.delete(socket); });
  });
  server.stop = function (callback) {
    batches.forEach(function (batch) { abortImages(batch, '连接已关闭，已取消导入'); });
    server.close(callback);
    // CEP's Node does not close idle HTTP connections or upgraded WebSockets here.
    sockets.forEach(function (socket) { socket.destroy(); });
  };

  server.on('upgrade', function (req, socket) {
    var key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n'
    );
    onStatus('client connected');
    var state = { partial: null, frags: [] };
    var client = { via: 'ws', legacyId: Symbol() };
    socket.once('close', function () {
      batches.forEach(function (batch) {
        if (batch.client === client) abortImages(batch, '连接已断开，已取消导入');
      });
    });
    socket.on('data', function (chunk) {
      var msgs = decodeFrames(chunk, state);
      for (var i = 0; i < msgs.length; i++) {
        var m = msgs[i];
        if (m.opcode === 0x8) { socket.write(encodeClose()); socket.end(); onStatus('client closed'); return; }
        if (m.opcode === 0x9) { socket.write(encodePong(m.payload)); continue; } // ping
        if (m.opcode === 0xa) { continue; }                                       // pong
        // Data frames: 0x1 text / 0x2 binary begin a message, 0x0 continues it.
        // Reassemble across frames until FIN=1 (browsers fragment large messages).
        if (m.opcode === 0x1 || m.opcode === 0x2) { state.frags = [m.payload]; }
        else if (m.opcode === 0x0) { state.frags.push(m.payload); }
        else { continue; }
        if (m.fin) {
          var text = Buffer.concat(state.frags).toString('utf8');
          state.frags = [];
          var ack = safeHandle(text, client);
          socket.write(encodeText(JSON.stringify(ack)));
        }
      }
    });
    socket.on('error', function () {});
  });

  function safeHandle(text, meta) {
    try {
      // message is JSON: { type:"svg", svg:"<svg...>", name:"Frame 1" }  (or raw SVG)
      // NOTE: this is a WHITELIST — a field that is not copied here never reaches the panel.
      // Forgetting to add one is silent: organize mode looked completely dead for exactly that
      // reason, because `containers` was dropped right here.
      var msg = null, svg, name, texts = null, effects = null, shift = null, nodes = null, batchId;
      var containers = null, organize = false, imageCount = 0, vnStats = null, compSize = null, compDuration = null, compFrameRate = null;
      if (text.charAt(0) === '{') {
        msg = JSON.parse(text);
        batchId = msg.batchId || meta.legacyId;
        if (msg.type === 'export-abort' || msg.type === 'images-complete' || msg.type === 'image')
          return receiveImage(batches.get(batchId), msg);
        svg = msg.svg; name = msg.name; texts = msg.texts || null; effects = msg.effects || null; shift = msg.shift || null; nodes = msg.nodes || null;
        containers = msg.containers || null; organize = !!msg.organize; imageCount = msg.imageCount || 0; vnStats = msg.vnStats || null;
        compSize = msg.compSize || null;
        compDuration = msg.compDuration || null;
        compFrameRate = msg.compFrameRate || null;
      }
      else { svg = text; }
      if (!svg || svg.indexOf('<svg') === -1) return { ok: false, error: 'no svg in message' };
      if (!Number.isInteger(imageCount) || imageCount < 0) return { ok: false, error: '图片数量错误' };
      if (imageCount && batches.has(batchId))
        return abortImages(batches.get(batchId), '导入任务重复，请重新发送');
      var result = onSvg(svg, { name: name, via: meta.via, batchId: batchId, texts: texts, effects: effects, shift: shift, nodes: nodes,
                                containers: containers, organize: organize, imageCount: imageCount, vnStats: vnStats,
                                compSize: compSize, compDuration: compDuration, compFrameRate: compFrameRate });
      if (imageCount && (!result || result.ok !== false)) {
        var batch = { id: batchId, client: meta, images: [], expected: imageCount,
                      count: 0, explicit: !!msg.imageBatch };
        batches.set(batchId, batch);
        resetHttpIdleTimer(batch);
      }
      return result || { ok: true };
    } catch (e) {
      onStatus('handle error: ' + e.message);
      return { ok: false, error: String(e.message || e) };
    }
  }

  // A port held by a stale panel context must surface instead of leaving the bar at "starting".
  server.on('error', function (e) {
    onStatus('error: ' + (e && e.code ? e.code : (e && e.message) || e));
  });
  server.listen(port, '127.0.0.1', function () { onStatus('listening on ' + port); });
  return server;
}

// ---- save incoming SVG to a temp file for ExtendScript to read -------------
var savedSerial = 0;
function saveTemp(svg, name) {
  var fs = require('fs'), os = require('os'), path = require('path');
  var safe = (name || 'figma').replace(/[^A-Za-z0-9_-]+/g, '_');
  var p = path.join(os.tmpdir(), 'f2a_' + safe + '_' + Date.now() + '_' + (++savedSerial) + '.svg');
  fs.writeFileSync(p, svg, 'utf8');
  return p;
}

module.exports = { start: start, saveTemp: saveTemp, decodeFrames: decodeFrames, encodeText: encodeText, acceptKey: acceptKey };
