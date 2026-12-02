/* Runs the bundled AETools script in AE and exposes its controls to the CEP panel. */
var F2AAeToolsHost = (function () {
  var sourceFile = new File(new File($.fileName).parent.fullName + "/AETools.jsx");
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
    sourceFile.encoding = "UTF-8";
    if (!sourceFile.open("r")) throw new Error("无法读取 F2A 内置的 AETools.jsx。");
    try { return sourceFile.read(); }
    finally { sourceFile.close(); }
  }

  function createSession() {
    var source = readScript();
    var startup = /^[ \t]*mainWin = AETools\d+_buildUI\(this\);[ \t]*\r?$/m;
    if (!startup.test(source)) throw new Error("AETools 脚本与 F2A 接口不匹配。");

    // Skip the floating palette and keep the source's globals inside this session.
    source = source.replace(/^\uFEFF/, "").replace(/^#target(?:engine)?\b[^\r\n]*$/gm, "")
      .replace(startup, "")
      .replace(/system\.callSystem\('C:\/Program Files\/Internet Explorer\/iexplore\.exe ' \+ ([^)]+)\)/g, "openLink($1)");
    // The bundled version is updated by F2A. Export does not need the standalone version check.
    var tools = eval("(function () {\n" + source +
      "\nif (typeof checkVersion === 'function') checkVersion = function () { return true; };" +
      "\nreturn { version: VERSION_STRING, build: buildWin, bind: setWinWidgets, stringify: JSON.stringify };\n}())");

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

    function findControl(name) {
      for (var i = 0; i < controls.length; i++) {
        if (controls[i].name === name) return controls[i];
      }
    }

    var root = control("root", null);
    var widgets = tools.build(root);
    widgets.version.text = tools.version;
    tools.bind(widgets);
    var tabs = root.children[0];

    widgets.rectangleRadio.value = false;
    widgets.pixelSquareRadio.value = true;
    findControl("tabNewbie").visible = false;

    function moveControl(node, target, index) {
      var siblings = node.parent.children;
      for (var i = 0; i < siblings.length; i++) {
        if (siblings[i] === node) {
          siblings.splice(i, 1);
          break;
        }
      }
      node.parent = target;
      if (typeof index === "number") target.children.splice(index, 0, node);
      else target.children.push(node);
    }

    var anchorActions = widgets.btnAnchorExtract.parent;
    anchorActions.orientation = "row";
    moveControl(anchorActions, findControl("panel1"));
    findControl("panelAnchorHelper").visible = false;

    var spriteActions = widgets.spriteMarkerButton.parent;
    spriteActions.orientation = "row";
    moveControl(spriteActions, findControl("panel2"));

    findControl("quickShotPanelNewbie").visible = false;
    findControl("panelPrecompTool").visible = false;
    findControl("sitePanel").visible = false;

    var settingsTab = findControl("tabSettings");
    var movedTools = ["panelUnifiedRename", "panelParentTools", "panelQuickTool"];
    for (var i = 0; i < movedTools.length; i++) {
      moveControl(findControl(movedTools[i]), settingsTab, i);
    }
    findControl("tabTools").visible = false;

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
        return tools.stringify({ tabs: describe(tabs).children, state: state() });
      },
      invoke: function (id, value) {
        var node = controls[id];
        var error;
        if (node && isAvailable(node)) {
          try {
            switch (node.type) {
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
