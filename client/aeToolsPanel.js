(function () {
  'use strict';

  var cep = window.__adobe_cep__;
  var shell = document.getElementById('f2t-shell');
  var workspace = document.getElementById('f2t-workspace');
  var notice = document.getElementById('f2t-notice');
  var status = document.getElementById('f2t-status');
  var retry = document.getElementById('f2t-retry');
  var bindings = {};
  var queue = Promise.resolve();
  var loading = false;
  var ready = false;

  var fieldLabels = {
    frameNum: '截图数',
    eventName: '事件名称',
    inputToolRename: '新名称',
    inputSecondsTool: '工作区时长（秒）',
    inputLayerSecsTool: '图层时长（秒）',
    inputLoopTimes: '循环次数',
    inputHeadTailSeconds: '循环时长（秒）',
    inputHeadTailOverlap: '重叠时长（秒）',
    autoInputTool: '自动清理间隔（分钟）'
  };
  var anchorLabels = { '↖': '左上', '↑': '上中', '↗': '右上', '←': '左中', '●': '中心', '→': '右中', '↙': '左下', '↓': '下中', '↘': '右下' };

  function showStatus(message, canRetry) {
    status.textContent = message;
    notice.hidden = !message;
    retry.hidden = !canRetry;
  }

  function literal(value) {
    return JSON.stringify(value).replace(/[^\x20-\x7e]/g, function (character) {
      return '\\u' + ('0000' + character.charCodeAt(0).toString(16)).slice(-4);
    });
  }

  function evaluate(script) {
    return new Promise(function (resolve, reject) {
      cep.evalScript(script, function (raw) {
        if (raw && raw.indexOf('ERROR: ') === 0) return reject(new Error(raw.slice(7)));
        try { resolve(JSON.parse(raw)); }
        catch (error) { reject(new Error('AE 脚本执行失败。')); }
      });
    });
  }

  function updateControls(state) {
    Object.keys(bindings).forEach(function (id) {
      var binding = bindings[id];
      var control = binding.control;
      var view = state[id];
      control.disabled = !view.enabled || (binding.action && binding.pending > 0);
      if (binding.pending) return;
      if (control.type === 'text' && document.activeElement !== control) control.value = view.value;
      if (control.type === 'radio' || control.type === 'checkbox') control.checked = view.value;
    });
  }

  function invoke(node, value) {
    var binding = bindings[node.id];
    if (binding) {
      binding.pending++;
      if (binding.action) binding.control.disabled = true;
    }
    queue = queue.then(function () {
      showStatus('', false);
      return evaluate('F2AAeToolsHost.invoke(' + node.id + ',' + literal(value) + ')');
    }).then(function (result) {
      if (binding) binding.pending--;
      updateControls(result.state);
      if (result.error) showStatus(result.error, false);
    }, function (error) {
      if (binding) {
        binding.pending--;
        if (binding.action) binding.control.disabled = false;
      }
      showStatus(error.message, false);
    });
  }

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function render(node, parentId, heading) {
    var control, wrapper, label, content;
    switch (node.type) {
      case 'group':
      case 'panel':
        content = element('div', node.row ? 'f2t-row' : 'f2t-column');
        node.children.forEach(function (child) {
          var el = render(child, node.id, node.text || heading);
          if (el) content.appendChild(el);
        });
        if (!content.children.length) return null;
        if (node.type === 'group') return content;
        wrapper = element('section', 'f2t-group');
        if (node.text) wrapper.appendChild(element('h3', 'f2t-heading', node.text));
        wrapper.appendChild(content);
        return wrapper;
      case 'statictext':
        return node.text ? element('span', 'f2t-label', node.text) : null;
      case 'button':
        control = element('button', 'f2t-button', node.text);
        control.type = 'button';
        if (node.text === '?') {
          control.classList.add('f2t-help');
          label = heading + '帮助';
        } else if (anchorLabels[node.text]) {
          control.classList.add('f2t-anchor');
          label = '锚点移到' + anchorLabels[node.text];
        } else if (node.name === 'exportButton' || node.name === 'exportButtonNewbie') {
          control.classList.add('f2t-primary');
        }
        control.onclick = function () { invoke(node, null); };
        break;
      case 'checkbox':
      case 'radiobutton':
        wrapper = element('label', 'f2t-choice');
        control = element('input');
        control.type = node.type === 'checkbox' ? 'checkbox' : 'radio';
        if (control.type === 'radio') control.name = 'f2t-radio-' + parentId;
        control.onclick = function () { invoke(node, control.checked); };
        wrapper.appendChild(control);
        wrapper.appendChild(element('span', '', node.text));
        break;
      case 'edittext':
        control = element('input', 'f2t-field');
        control.type = 'text';
        label = fieldLabels[node.name] || node.help || heading;
        if (node.characters && node.characters <= 4) control.classList.add('f2t-number');
        if (node.name === 'inputToolRename' || node.name === 'eventName') control.placeholder = label;
        control.onchange = function () { invoke(node, control.value); };
        control.onkeydown = function (event) { if (event.key === 'Enter') control.blur(); };
        break;
      default:
        throw new Error('AeTools 控件无法加载：' + node.type);
    }
    if (label) control.setAttribute('aria-label', label);
    if (node.help || label) (wrapper || control).title = node.help || label;
    bindings[node.id] = { control: control, action: node.type === 'button', pending: 0 };
    return wrapper || control;
  }

  function renderTabs(model) {
    var nav = element('div', 'f2t-tabs');
    var pages = element('div', 'f2t-pages');
    var views = [];
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'AeTools');

    function select(id) {
      views.forEach(function (view) {
        var active = view.id === id;
        view.button.classList.toggle('active', active);
        view.button.setAttribute('aria-selected', String(active));
        view.button.tabIndex = active ? 0 : -1;
        view.page.hidden = !active;
      });
      pages.scrollTop = 0;
    }

    model.tabs.forEach(function (node, index) {
      var title = node.text.replace(/^[^\u4e00-\u9fffA-Za-z0-9]+/, '');
      var button = element('button', 'f2o-nav-tab', title);
      var page = element('div', 'f2t-page');
      button.id = 'f2t-tab-' + node.id;
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', 'f2t-page-' + node.id);
      page.id = 'f2t-page-' + node.id;
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', button.id);
      page.tabIndex = 0;
      button.onclick = function () { select(node.id); invoke(node, null); };
      button.onkeydown = function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        var next = views[(index + (event.key === 'ArrowRight' ? 1 : -1) + views.length) % views.length].button;
        next.click();
        next.focus();
      };
      node.children.forEach(function (child) {
        var el = render(child, node.id, title);
        if (el) page.appendChild(el);
      });
      views.push({ id: node.id, button: button, page: page });
      nav.appendChild(button);
      pages.appendChild(page);
    });
    select(model.selected);
    updateControls(model.state);
    workspace.appendChild(nav);
    workspace.appendChild(pages);
  }

  function open() {
    if (ready || loading) return;
    if (!cep) {
      showStatus('请在 After Effects 中打开 AeTools。', false);
      return;
    }
    loading = true;
    showStatus('正在加载 AeTools…', false);
    var root = decodeURIComponent(cep.getSystemPath('extension')).replace(/^file:\/\/(?:\/(?=[a-z]:))?/i, '');
    var bridge = literal(root + '/host/aetools/bridge.jsx');
    evaluate('if (typeof F2AAeToolsHost === "undefined") $.evalFile(new File(' + bridge + ')); F2AAeToolsHost.open();')
      .then(function (model) {
        renderTabs(model);
        ready = true;
        loading = false;
        showStatus('', false);
      }).catch(function (error) {
        bindings = {};
        loading = false;
        showStatus(error.message, true);
      });
  }

  if (cep) {
    cep.addEventListener('com.f2a.aetools.openLink', function (event) {
      if (/^https?:\/\//i.test(event.data)) window.cep.util.openURLInDefaultBrowser(event.data);
    });
  }
  retry.onclick = open;
  window.F2AAeToolsPanel = { open: open };
})();
