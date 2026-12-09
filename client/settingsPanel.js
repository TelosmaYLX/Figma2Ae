/* ===== f2a — header settings popover & logon auto-start ===== */
(function () {
  'use strict';

  var button = document.getElementById('mk-settings');
  var popover = document.getElementById('mk-settings-popover');
  var wrap = button && button.parentNode ? button.parentNode : null;
  var checkbox = document.getElementById('mk-autostart');
  var hint = document.getElementById('mk-autostart-hint');
  if (!button || !popover || !checkbox) return;

  var DEFAULT_HINT = '登录 Windows 时后台启动导出服务，无需先打开 AE';
  var TASK_MANAGER_HINT = '已在任务管理器中禁用，勾选后将重新启用';
  var WORKSPACE_DEFAULT_HINT = '源码开发版不自动注册开机自启，正式安装版默认开启';
  var WORKSPACE_MANAGED_HINT = '源码开发版不修改开机自启，请在正式安装版中设置';
  var NON_WINDOWS_HINT = '开机自启仅支持 Windows x64';

  var isOpen = false;
  var busy = false;
  var cep = typeof window.__adobe_cep__ !== 'undefined' ? window.__adobe_cep__ : null;
  var isWin = typeof process !== 'undefined' && process && process.platform === 'win32';
  var service = null;
  var extension = '';
  var isWorkspace = false;
  var initialized = false;

  function report(message, failed) {
    if (typeof window.MKReport === 'function') window.MKReport(message, failed);
  }

  function setHint(text) {
    if (hint) hint.textContent = text;
  }

  function setOpen(next) {
    next = !!next;
    if (isOpen === next) return;
    isOpen = next;
    popover.hidden = !next;
    if (typeof button.setAttribute === 'function') {
      button.setAttribute('aria-expanded', next ? 'true' : 'false');
    }
    if (next && service && !busy && !isWorkspace) {
      refreshStatus(false);
    }
  }

  function applyState(state) {
    if (!state) return;
    if (isWorkspace || state.isWorkspace) {
      checkbox.disabled = true;
      if (state.preference === 'unset' && !state.registered) {
        checkbox.checked = true;
        setHint(WORKSPACE_DEFAULT_HINT);
      } else {
        checkbox.checked = !!state.enabled;
        setHint(WORKSPACE_MANAGED_HINT);
      }
      return;
    }
    checkbox.disabled = false;
    checkbox.checked = !!state.enabled;
    setHint(state.disabledByTaskManager ? TASK_MANAGER_HINT : DEFAULT_HINT);
  }

  function refreshStatus(syncFirst) {
    if (!service || busy) return Promise.resolve();
    busy = true;
    checkbox.disabled = true;
    var call = syncFirst ? service.sync(extension) : service.status(extension);
    return call.then(function (state) {
      initialized = true;
      busy = false;
      applyState(state);
    }).catch(function (error) {
      busy = false;
      checkbox.disabled = isWorkspace;
      if (syncFirst) {
        report((error && error.userMessage) || '读取开机自启状态失败。', true);
      }
    });
  }

  button.addEventListener('click', function (ev) {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    setOpen(!isOpen);
  });

  if (typeof document.addEventListener === 'function') {
    document.addEventListener('click', function (ev) {
      if (!isOpen) return;
      var target = ev && ev.target;
      if (wrap && typeof wrap.contains === 'function' && target && wrap.contains(target)) return;
      if (target === button || target === popover) return;
      setOpen(false);
    });
    document.addEventListener('keydown', function (ev) {
      if (!isOpen || !ev || ev.key !== 'Escape') return;
      setOpen(false);
      if (typeof button.focus === 'function') button.focus();
    });
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('blur', function () {
      if (isOpen) setOpen(false);
    });
  }

  // Non-CEP preview mode: keep popover interactive with default-checked state.
  if (!cep) {
    checkbox.checked = true;
    setHint(DEFAULT_HINT);
    return;
  }

  if (!isWin) {
    checkbox.checked = false;
    checkbox.disabled = true;
    setHint(NON_WINDOWS_HINT);
    return;
  }

  var path = require('path');
  var fs = require('fs');
  extension = decodeURIComponent(cep.getSystemPath('extension')).replace(/^file:\/\/\/?/, '');
  isWorkspace = fs.existsSync(path.join(extension, '.git'));
  service = require(path.join(extension, 'client/autostartService.js'));

  checkbox.addEventListener('change', function () {
    if (busy || isWorkspace || !service) return;
    var want = !!checkbox.checked;
    busy = true;
    checkbox.disabled = true;
    var action = want ? service.enable(extension) : service.disable(extension);
    action.then(function (state) {
      busy = false;
      applyState(state);
      report(state && state.enabled ? '已开启导出服务开机自启。' : '已关闭导出服务开机自启。');
    }).catch(function (error) {
      busy = false;
      checkbox.checked = !want;
      checkbox.disabled = false;
      report((error && error.userMessage) || '开机自启设置失败，请重试。', true);
    });
  });

  refreshStatus(!isWorkspace);
})();
