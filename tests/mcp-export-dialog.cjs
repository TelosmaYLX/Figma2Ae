'use strict';

// Preloaded only by the MCP test child. Record which target would be shown
// and answer the native overwrite dialog without requiring a desktop session.
const cp = require('node:child_process');
const fs = require('node:fs');
const {promisify} = require('node:util');
const original = cp.execFile;
const execFile = promisify(original);
cp.execFile = (...args) => original(...args);
cp.execFile[promisify.custom] = async (exe, args, options) => {
  const message = options?.env?.F2A_OVERWRITE_MESSAGE;
  if (!message) return execFile(exe, args, options);
  fs.appendFileSync(process.argv[1] + '.prompts', JSON.stringify(message) + '\n');
  return {stdout: fs.existsSync(process.argv[1] + '.approve') ? '6' : '7', stderr: ''};
};
