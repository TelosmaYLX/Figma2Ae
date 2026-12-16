(function () {
  'use strict';
  var cep = window.__adobe_cep__;
  if (!cep || process.platform !== 'win32') return;
  var path = require('path'), fs = require('fs');
  var extension = decodeURIComponent(cep.getSystemPath('extension')).replace(/^file:\/\/\/?/, '');
  var versionLabel = document.getElementById('mk-version');
  var manifest = path.join(extension, 'package-manifest.json');
  var canInstall = fs.existsSync(manifest) && !fs.existsSync(path.join(extension, '.git'));
  var versionFile = canInstall ? manifest : path.join(extension, 'version.json');
  if (!fs.existsSync(versionFile)) return;
  var installed = JSON.parse(fs.readFileSync(versionFile, 'utf8')).version;
  versionLabel.textContent = 'v' + installed;

  var button = document.getElementById('mk-update');
  var refresh = document.getElementById('mk-refresh');
  var notice = document.getElementById('mk-update-notice');
  var noticeTitle = document.getElementById('mk-update-title');
  var notes = document.getElementById('mk-update-notes');
  var updater = require(path.join(extension, 'client/updateRelease.js'));
  var pending = null;
  function report(message, failed) { window.MKReport(message, failed); }
  function renderNotes(text) {
    var renderer = window.F2AMarkdown;
    if (renderer && typeof renderer.render === 'function') renderer.render(notes, text);
    else notes.textContent = text;
  }
  if (notes && typeof notes.addEventListener === 'function') {
    notes.addEventListener('click', function (event) {
      var target = event && event.target;
      while (target && target !== notes && !(target.tagName && String(target.tagName).toLowerCase() === 'a')) {
        target = target.parentNode;
      }
      if (!target || target === notes) return;
      var href = typeof target.getAttribute === 'function' ? target.getAttribute('href') : '';
      if (!href || !/^(https?:\/\/|mailto:)/i.test(href)) return;
      if (event.preventDefault) event.preventDefault();
      if (window.cep && window.cep.util && typeof window.cep.util.openURLInDefaultBrowser === 'function') {
        window.cep.util.openURLInDefaultBrowser(href);
      }
    });
  }
  async function check(interactive) {
    button.disabled = true;
    button.textContent = '检查中…';
    try {
      var update = await updater.check(installed);
      pending = canInstall ? update : null;
      notice.hidden = !update;
      if (update) {
        noticeTitle.textContent = 'v' + update.version + ' · 有可用更新';
        renderNotes(update.notes || '暂无发布说明。');
        if (interactive) notice.open = true;
        report('发现新版 v' + update.version + (canInstall ? '。' : '，源码版请通过 Git 更新。'));
      } else if (interactive) report('暂无可用更新。');
    } catch (error) {
      if (interactive) report(error.userMessage || '检查更新失败，请重试。', true);
    } finally {
      button.textContent = pending ? '更新到 ' + pending.version : '检查更新';
      button.disabled = false;
    }
  }
  button.hidden = false;
  button.onclick = async function () {
    if (!pending) { await check(true); return; }
    button.disabled = true;
    refresh.disabled = true;
    button.textContent = '更新中…';
    try {
      await updater.install(extension, pending);
      button.textContent = '已更新';
      notice.hidden = true;
      notice.open = false;
      report('已更新到 ' + pending.version + '。请重启 AE，并重新打开 Figma 的 F2A 面板。');
    } catch (error) {
      button.textContent = '更新到 ' + pending.version;
      button.disabled = false;
      report(error.userMessage || '安装失败，请重试。', true);
    } finally {
      refresh.disabled = false;
    }
  };
  check(false);
})();
