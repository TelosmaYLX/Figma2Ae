(function () {
  'use strict';

  var cep = window.__adobe_cep__;
  var workspace = document.getElementById('f2t-workspace');
  var notice = document.getElementById('f2t-notice');
  var status = document.getElementById('f2t-status');
  var retry = document.getElementById('f2t-retry');
  var aeTools = { label: 'AeTools', directory: 'aetools', host: 'F2AAeToolsHost', bindings: {}, mounts: [] };
  var quickComp = { label: 'QuickComp', directory: 'quickcomp', host: 'F2AQuickCompHost', bindings: {}, mounts: [] };
  var sections = [
    ['tabExport', '动画'],
    ['tabNewbie', '新手'],
    ['tabTools', '辅助'],
    ['tabSettings', '其他']
  ];
  var views = [];
  var activeView;
  var pageStorage = 'f2a.aeToolsPage';
  var queue = Promise.resolve();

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
  var quickCompCropLabels = {
    '单帧': '单帧裁切', '全片': '全片裁切', '蒙版': '蒙版裁切',
    'Single Frame': 'Single Frame Crop', 'Full Range': 'Full Range Crop', 'Mask': 'Mask Crop'
  };

  function controlText(provider, text) {
    return provider === quickComp ? quickCompCropLabels[text] || text : text;
  }

  function renderStatus() {
    var messages = activeView.providers.map(function (provider) { return provider.message; }).filter(Boolean);
    status.textContent = messages.join(' ');
    notice.hidden = !messages.length;
    retry.hidden = !activeView.providers.some(function (provider) { return provider.canRetry; });
  }

  function showStatus(provider, message, canRetry) {
    provider.message = message;
    provider.canRetry = canRetry;
    if (activeView.providers.indexOf(provider) !== -1) renderStatus();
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

  function updateControls(provider, state) {
    Object.keys(provider.bindings).forEach(function (id) {
      var binding = provider.bindings[id];
      var control = binding.control;
      var view = state[id];
      if (typeof view.text === 'string') control.textContent = controlText(provider, view.text);
      if (typeof view.help === 'string') control.title = view.help;
      if (binding.heading) return;
      control.disabled = !view.enabled || (binding.action && binding.pending > 0);
      if (binding.pending) return;
      if (control.type === 'text' && document.activeElement !== control) control.value = view.value;
      if (control.type === 'radio' || control.type === 'checkbox') control.checked = view.value;
    });
  }

  function applyState(provider, result) {
    updateControls(provider, result.state);
    // Recursive crop yields to AE between comps. Refresh once the native panel unlocks.
    if (result.busy && !provider.refreshing) {
      provider.refreshing = true;
      setTimeout(function () {
        evaluate(provider.host + '.refresh()').then(function (next) {
          provider.refreshing = false;
          applyState(provider, next);
        }, function (error) {
          provider.refreshing = false;
          showStatus(provider, error.message, false);
        });
      }, 250);
    }
  }

  function invoke(provider, node, value) {
    var binding = provider.bindings[node.id];
    binding.pending++;
    if (binding.action) binding.control.disabled = true;
    queue = queue.then(function () {
      showStatus(provider, '', false);
      return evaluate(provider.host + '.invoke(' + node.id + ',' + literal(value) + ')');
    }).then(function (result) {
      binding.pending--;
      applyState(provider, result);
      if (result.error) showStatus(provider, result.error, false);
    }, function (error) {
      binding.pending--;
      if (binding.action) binding.control.disabled = false;
      showStatus(provider, error.message, false);
    });
  }

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function render(provider, node, parentId, heading) {
    var control, wrapper, label, content;
    switch (node.type) {
      case 'group':
      case 'panel':
        content = element('div', node.row ? 'f2t-row' : 'f2t-column');
        node.children.forEach(function (child) {
          var el = render(provider, child, node.id, node.text || heading);
          if (el) content.appendChild(el);
        });
        if (!content.children.length) return null;
        if (node.type === 'group' || provider === quickComp) return content;
        wrapper = element('section', 'f2t-group');
        if (node.text) {
          var title = element('h3', 'f2t-heading', node.text);
          provider.bindings[node.id] = { control: title, heading: true };
          wrapper.appendChild(title);
        }
        wrapper.appendChild(content);
        return wrapper;
      case 'statictext':
        return node.text ? element('span', 'f2t-label', node.text) : null;
      case 'button':
        control = element('button', 'f2t-button', controlText(provider, node.text));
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
        control.onclick = function (event) {
          var keys = provider === quickComp ? {
            ctrl: event.ctrlKey || event.metaKey,
            shift: event.shiftKey,
            alt: event.altKey
          } : null;
          invoke(provider, node, keys);
        };
        break;
      case 'checkbox':
      case 'radiobutton':
        wrapper = element('label', 'f2t-choice');
        control = element('input');
        control.type = node.type === 'checkbox' ? 'checkbox' : 'radio';
        if (control.type === 'radio') control.name = 'f2t-radio-' + parentId;
        control.onclick = function () { invoke(provider, node, control.checked); };
        wrapper.appendChild(control);
        wrapper.appendChild(element('span', '', node.text));
        break;
      case 'edittext':
        control = element('input', 'f2t-field');
        control.type = 'text';
        label = fieldLabels[node.name] || node.help || heading;
        if (node.characters && node.characters <= 4) control.classList.add('f2t-number');
        if (node.name === 'inputToolRename' || node.name === 'eventName') control.placeholder = label;
        control.onchange = function () { invoke(provider, node, control.value); };
        control.onkeydown = function (event) { if (event.key === 'Enter') control.blur(); };
        break;
      default:
        throw new Error('AeTools 控件无法加载：' + node.type);
    }
    if (label) control.setAttribute('aria-label', label);
    if (node.help || label) (wrapper || control).title = node.help || label;
    provider.bindings[node.id] = { control: control, action: node.type === 'button', pending: 0 };
    return wrapper || control;
  }

  function renderTabs() {
    var nav = element('div', 'f2t-tabs');
    var pages = element('div', 'f2t-pages');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'AeTools');

    function select(selected) {
      activeView = selected;
      views.forEach(function (view) {
        var active = view === selected;
        view.button.classList.toggle('active', active);
        view.button.setAttribute('aria-selected', String(active));
        view.button.tabIndex = active ? 0 : -1;
        view.page.hidden = !active;
      });
      pages.scrollTop = 0;
      try { localStorage.setItem(pageStorage, selected.name); } catch (error) { }
      renderStatus();
      selected.providers.forEach(load);
    }

    sections.forEach(function (section, index) {
      var name = section[0], title = section[1];
      var button = element('button', 'f2o-nav-tab', title);
      var page = element('div', 'f2t-page');
      var view = { name: name, button: button, page: page, providers: [aeTools] };
      // Keep the QuickComp actions together above the export tools with the existing card surface and spacing.
      if (name === 'tabExport') {
        var quickSection = element('section', 'f2t-group f2t-quickcomp');
        view.providers.unshift(quickComp);
        quickComp.mounts.push({ name: 'tabQuickComp', title: 'QuickComp', target: quickSection });
        page.appendChild(quickSection);
      }
      var controls = element('div', 'f2t-controls');
      aeTools.mounts.push({ name: name, title: title, target: controls });
      page.appendChild(controls);
      button.id = 'f2t-tab-' + name;
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', 'f2t-page-' + name);
      page.id = 'f2t-page-' + name;
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', button.id);
      page.tabIndex = 0;
      button.onclick = function () { select(view); };
      button.onkeydown = function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        var next = views[(index + (event.key === 'ArrowRight' ? 1 : -1) + views.length) % views.length].button;
        next.click();
        next.focus();
      };
      views.push(view);
      nav.appendChild(button);
      pages.appendChild(page);
    });
    workspace.appendChild(nav);
    workspace.appendChild(pages);
    var saved;
    try { saved = localStorage.getItem(pageStorage); } catch (error) { }
    select(views.filter(function (view) { return view.name === saved; })[0] || views[0]);
  }

  function load(provider) {
    if (provider.ready || provider.loading) return;
    if (!cep) {
      showStatus(provider, '请在 After Effects 中打开 ' + provider.label + '。', false);
      return;
    }
    provider.loading = true;
    showStatus(provider, '正在加载 ' + provider.label + '…', false);
    var root = decodeURIComponent(cep.getSystemPath('extension')).replace(/^file:\/\/(?:\/(?=[a-z]:))?/i, '');
    var bridge = literal(root + '/host/' + provider.directory + '/bridge.jsx');
    evaluate('if (typeof ' + provider.host + ' === "undefined") $.evalFile(new File(' + bridge + ')); ' + provider.host + '.open();')
      .then(function (model) {
        provider.mounts.forEach(function (mount) {
          var tab = model.tabs.filter(function (node) { return node.name === mount.name; })[0];
          var content = document.createDocumentFragment();
          if (provider === quickComp) content.appendChild(element('h3', 'f2t-heading', mount.title));
          tab.children.forEach(function (child) {
            var el = render(provider, child, tab.id, mount.title);
            if (el) content.appendChild(el);
          });
          mount.target.textContent = '';
          mount.target.appendChild(content);
        });
        applyState(provider, model);
        provider.ready = true;
        provider.loading = false;
        showStatus(provider, '', false);
      }).catch(function (error) {
        provider.bindings = {};
        provider.loading = false;
        showStatus(provider, error.message, true);
      });
  }

  function open() {
    if (!activeView) renderTabs();
  }

  if (cep) {
    cep.addEventListener('com.f2a.aetools.openLink', function (event) {
      if (/^https?:\/\//i.test(event.data)) window.cep.util.openURLInDefaultBrowser(event.data);
    });
  }
  retry.onclick = function () {
    activeView.providers.forEach(function (provider) { if (provider.canRetry) load(provider); });
  };
  window.F2AAeToolsPanel = { open: open };
})();
