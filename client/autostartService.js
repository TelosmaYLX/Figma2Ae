'use strict';

/* Manage Windows logon auto-start for the F2A local export service via scripts/set-autostart.ps1.
 * Keep syntax ES5-compatible for older CEP Node runtimes. */
var childProcess = require('child_process');
var path = require('path');

function autostartError(message) {
  var error = new Error(message);
  error.userMessage = message;
  return error;
}

function firstLine(text) {
  var lines = String(text || '').trim().split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line) return line;
  }
  return '';
}

function runAction(extension, action, options) {
  options = options || {};
  return new Promise(function (resolve, reject) {
    if (process.platform !== 'win32') {
      reject(autostartError('开机自启仅支持 Windows x64。'));
      return;
    }
    var systemRoot = (process.env && process.env.SystemRoot) || 'C:\\Windows';
    var powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    var script = path.join(extension, 'scripts', 'set-autostart.ps1');
    var args = [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', script, '-Action', action, '-InstallDirectory', extension, '-Json'
    ];
    if (options.allowWorkspace) args.push('-AllowWorkspace');
    var execOpts = { windowsHide: true, timeout: 15000 };
    if (options.env) execOpts.env = options.env;

    var execute = options.execute || function (file, argv, opts, cb) {
      childProcess.execFile(file, argv, opts, cb);
    };
    execute(powershell, args, execOpts, function (error, stdout, stderr) {
      if (error) {
        var detail = firstLine(stderr) || firstLine(stdout) || error.message || '未知错误';
        reject(autostartError('开机自启设置失败：' + detail));
        return;
      }
      var raw = String(stdout || '').trim();
      var start = raw.indexOf('{');
      var end = raw.lastIndexOf('}');
      if (start === -1 || end < start) {
        reject(autostartError('无法读取开机自启状态。'));
        return;
      }
      try {
        resolve(JSON.parse(raw.slice(start, end + 1)));
      } catch (parseError) {
        reject(autostartError('无法解析开机自启状态。'));
      }
    });
  });
}

function status(extension, options) { return runAction(extension, 'Status', options); }
function sync(extension, options) { return runAction(extension, 'Sync', options); }
function enable(extension, options) { return runAction(extension, 'Enable', options); }
function disable(extension, options) { return runAction(extension, 'Disable', options); }

module.exports = {
  runAction: runAction,
  status: status,
  sync: sync,
  enable: enable,
  disable: disable
};
