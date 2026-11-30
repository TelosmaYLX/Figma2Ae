/* Runs the installed AETools 4.6.7 in AE and exposes its controls to the CEP panel. */
var F2AAeToolsHost = (function () {
  var session;
  var browserBridge;

  function openLink(url) {
    if (!browserBridge) browserBridge = new ExternalObject("lib:PlugPlugExternalObject");
    var event = new CSXSEvent();
    event.type = "com.f2a.aetools.openLink";
    event.data = url;
    event.dispatch();
  }

  function readScript() {
    var file = new File(Folder.startup.fullName + "/Scripts/ScriptUI Panels/AETools4.6.7.jsx");
    if (!file.exists) throw new Error("请将 AETools4.6.7.jsx 放入当前 AE 的 Scripts/ScriptUI Panels 文件夹。");
    file.encoding = "UTF-8";
    if (!file.open("r")) throw new Error("无法读取 AETools4.6.7.jsx。");
    try { return file.read(); }
    finally { file.close(); }
  }

  function createSession() {
    var source = readScript();
    var startup = /^[ \t]*mainWin = AETools462_buildUI\(this\);[ \t]*\r?$/m;
    if (!startup.test(source)) throw new Error("AETools 脚本与 4.6.7 接口不匹配。");

    // Skip the floating palette and keep the source's globals inside this session.
    source = source.replace(/^\uFEFF/, "").replace(/^#target(?:engine)?\b[^\r\n]*$/gm, "")
      .replace(startup, "")
      .replace(/system\.callSystem\('C:\/Program Files\/Internet Explorer\/iexplore\.exe ' \+ ([^)]+)\)/g, "openLink($1)");
    var tools = eval("(function () {\n" + source + "\nreturn { version: VERSION_STRING, build: buildWin, bind: setWinWidgets, stringify: JSON.stringify };\n}())");
    if (tools.version !== "v4.6.7") throw new Error("AeTools 需要 AETools 4.6.7。");

    var controls = [];
    // buildWin uses the ScriptUI control tree and size properties. Native dialogs in
    // the actual handlers still use AE's Window, File and project APIs directly.
    function control(type, parent, text, name) {
      var node = {
        id: controls.length, name: name || "", type: type, parent: parent,
        text: text || "", children: [], value: false, visible: true, enabled: true,
        preferredSize: {}, minimumSize: {}, maximumSize: {}
      };
      node.add = function (resource, bounds, label, properties) {
        // ScriptUI accepts both positional arguments and an inline resource for edittext.
        var inline = /name:\s*"([^"]+)"/.exec(resource);
        if (label && typeof label === "object") {
          properties = label;
          label = "";
        }
        var child = control(resource.split(/[\s{]/)[0], node, label, inline ? inline[1] : properties && properties.name);
        node.children.push(child);
        return child;
      };
      controls.push(node);
      return node;
    }

    var root = control("root", null);
    var widgets = tools.build(root);
    widgets.version.text = tools.version;
    // Cocos and Canvas disable web options in the novice page. Keep its format selector enabled.
    var noviceOptions = widgets.webSettingPanelNewbie.children;
    for (var i = 0; i < noviceOptions.length; i++) {
      if (noviceOptions[i].name === "detailSettingPanelNewbie") widgets.webSettingPanelNewbie = noviceOptions[i];
    }
    tools.bind(widgets);
    var tabs = root.children[0];

    function describe(node) {
      var children = [];
      for (var i = 0; i < node.children.length; i++) {
        var child = node.children[i];
        if (child.visible) children.push(describe(child));
      }
      return {
        id: node.id, name: node.name, type: node.type, text: node.text, help: node.helpTip,
        row: node.orientation === "row", characters: node.characters, children: children
      };
    }

    function isAvailable(node) {
      for (var current = node; current; current = current.parent) {
        if (!current.visible || !current.enabled) return false;
      }
      return true;
    }

    function state() {
      var result = [];
      for (var i = 0; i < controls.length; i++) {
        var node = controls[i];
        result.push({ enabled: isAvailable(node), value: node.type === "edittext" ? node.text : node.value });
      }
      return result;
    }

    return {
      open: function () {
        return tools.stringify({ selected: tabs.selection.id, tabs: describe(tabs).children, state: state() });
      },
      invoke: function (id, value) {
        var node = controls[id];
        var error;
        if (node && isAvailable(node)) {
          try {
            switch (node.type) {
              case "tab":
                tabs.selection = node;
                break;
              case "edittext":
                node.text = String(value);
                if (node.onChange) node.onChange();
                break;
              case "radiobutton":
                for (var i = 0; i < node.parent.children.length; i++) {
                  var peer = node.parent.children[i];
                  if (peer.type === "radiobutton") peer.value = peer === node;
                }
                if (node.onClick) node.onClick();
                break;
              case "checkbox":
                node.value = !!value;
                if (node.onClick) node.onClick();
                break;
              case "button":
                if (node.onClick) node.onClick();
                break;
            }
          } catch (e) { error = e.message || String(e); }
        }
        return tools.stringify({ state: state(), error: error });
      }
    };
  }

  return {
    open: function () {
      try {
        if (!session) session = createSession();
        return session.open();
      } catch (e) { return "ERROR: " + (e.message || String(e)); }
    },
    invoke: function (id, value) { return session.invoke(id, value); }
  };
})();
