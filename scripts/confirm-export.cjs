'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);

async function askToReplace(target, options) {
  const destinations = [target, ...(options.additionalTargets || [])].join('\n');
  const message = '已有导出文件，是否覆盖？\n' + destinations;
  if (process.platform === 'win32') {
    const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    // Native Yes/No message box, foreground, with No selected by default.
    const command = "(New-Object -ComObject WScript.Shell).Popup($env:F2A_OVERWRITE_MESSAGE, 0, 'F2A', 0x50124)";
    const {stdout} = await run(shell, ['-NoProfile', '-NonInteractive', '-STA', '-Command', command], {
      windowsHide: true, signal: options.signal, env: {...process.env, F2A_OVERWRITE_MESSAGE: message},
    });
    return stdout.trim() === '6';
  }
  if (!process.stdin.isTTY) throw new Error('已有导出文件，请选择新的输出路径：' + destinations);
  const readline = require('node:readline/promises').createInterface({input: process.stdin, output: process.stderr});
  try { return /^y(es)?$/i.test((await readline.question(message + ' [y/N] ', {signal: options.signal})).trim()); }
  finally { readline.close(); }
}

async function confirmExport(target, entries, options = {}) {
  for (const entry of entries) {
    try { await fs.lstat(entry); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    return (options.confirmOverwrite || askToReplace)(target, options);
  }
  return true;
}

module.exports = {confirmExport};
