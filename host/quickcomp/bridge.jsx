/* Exposes the bundled QuickComp's original ScriptUI actions to the F2A panel. */
// QuickComp.jsx and the AEX come from TelosmaYLX/QuickComp at 7359cfe376ee32058e1ee691fcf1c7585f62681c.
var F2AQuickCompHost = (function () {
  var sourceFile = new File(new File($.fileName).parent.fullName + "/QuickComp.jsx");
  var session;

  function createSession() {
    sourceFile.encoding = "UTF-8";
    if (!sourceFile.open("r")) throw new Error("无法读取 QuickComp.jsx。");
    var source;
    try { source = sourceFile.read(); }
    finally { sourceFile.close(); }

    var startup = /^[ \t]*BPC_Main\(this\);[ \t]*\r?$/m;
    var showPalette = "if (BPC_PALETTE != null && !(thisObj instanceof Panel)) { BPC_PALETTE.show(); }";
    var readKeys = "function qc_modKeys() {";
    if (!startup.test(source) || source.indexOf(showPalette) < 0 || source.indexOf(readKeys) < 0) {
      throw new Error("QuickComp 脚本与 F2A 接口不匹配。");
    }

    // Keep the ScriptUI controls and their handlers, and leave the floating main window hidden.
    // The modifier snapshot has to come from the CEP click. AE evaluates it asynchronously.
    var modifiers = null;
    source = source.replace(/^\uFEFF/, "").replace(/^#target\b[^\r\n]*$/gm, "")
      .replace(startup, "").replace(showPalette, "return BPC_PALETTE;")
      .replace(readKeys, readKeys + "\nif (modifiers) return modifiers;");
    var palette = eval("(function () {\n" + source + "\nreturn BPC_Main(null);\n}())");
    var controls = [];

    function describe(node) {
      var id = controls.length;
      controls.push(node);
      var children = [];
      if (node.children) {
        for (var i = 0; i < node.children.length; i++) children.push(describe(node.children[i]));
      }
      return { id: id, type: node.type, text: node.text, help: node.helpTip, row: true, children: children };
    }

    function recursiveCropRunning() {
      return typeof $.global.__qcRecursiveCropStep === "function";
    }

    function getState() {
      var busy = recursiveCropRunning();
      var result = [];
      for (var i = 0; i < controls.length; i++) {
        var node = controls[i];
        result.push({ enabled: !busy && node.enabled, text: node.text, help: node.helpTip });
      }
      return { state: result, busy: busy };
    }

    var page = { name: "tabQuickComp", children: describe(palette.grp).children };
    return {
      open: function () {
        var model = getState();
        model.tabs = [page];
        return JSON.stringify(model);
      },
      refresh: function () { return JSON.stringify(getState()); },
      invoke: function (id, keys) {
        var node = controls[id];
        var error;
        if (node && !recursiveCropRunning() && node.enabled && typeof node.onClick === "function") {
          modifiers = keys;
          try { node.onClick(); }
          catch (e) { error = e.message || String(e); }
          finally { modifiers = null; }
        }
        var result = getState();
        result.error = error;
        return JSON.stringify(result);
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
    invoke: function (id, keys) { return session.invoke(id, keys); },
    refresh: function () { return session.refresh(); }
  };
})();
