'use strict';

const http = require('node:http');
const {ensureRelay} = require('../launcher.cjs');
let selectedSession = null;

function createAbortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error(typeof signal?.reason === 'string' ? signal.reason : 'The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function postRelay(port, route, body, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(createAbortError(signal)); return; }
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = payload === null ? {} : {
      'Content-Type': 'application/json',
      'Content-Length': payload.length,
    };
    let settled = false;
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(value);
    };
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: route,
      method: payload === null ? 'GET' : 'POST',
      headers,
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try {
          const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const error = new Error(result.error || ('HTTP ' + res.statusCode));
            error.nodeId = result.nodeId;
            finish(error);
            return;
          }
          finish(null, result);
        } catch (error) {
          finish(error);
        }
      });
      res.on('error', finish);
    });
    // Long multi-artboard exports must not hit Node fetch's 300s headers/body timeouts.
    req.setTimeout(0);
    const onAbort = () => {
      const error = createAbortError(signal);
      req.destroy(error);
      finish(error);
    };
    if (signal) signal.addEventListener('abort', onAbort, {once: true});
    req.on('error', finish);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function request(route, body, signal) {
  await new Promise((resolve, reject) => ensureRelay(error => error ? reject(error) : resolve()));
  const port = Number(process.env.F2A_MCP_PORT || 7367);
  return postRelay(port, route, body, signal);
}

async function status() { return request('/sessions'); }
async function selectSession(id = '') {
  const {sessions} = await status();
  if (!sessions.length) throw new Error('请在 Figma 文档中打开 F2A');
  if (!id || id === 'f2a') {
    if (sessions.length !== 1) throw new Error('已打开多个 F2A 文档，请用 get_f2a_status 查看，再用 join_channel 选择文档 ID');
    selectedSession = sessions[0].id;
  } else {
    const matches = sessions.filter(session => session.id === id || session.fileKey === id || session.name === id);
    if (matches.length !== 1) throw new Error('文档不存在或名称重复，请用 get_f2a_status 查看文档 ID');
    selectedSession = matches[0].id;
  }
  return sessions.find(session => session.id === selectedSession);
}

async function sendCommandToFigma(command, params = {}, signal) {
  if (!selectedSession) await selectSession();
  // An explicitly selected session remains pinned even if it closes. Never silently retarget edits.
  const {result} = await request('/command', {sessionId:selectedSession, command, params}, signal);
  return result;
}

module.exports = {status, selectSession, sendCommandToFigma};
