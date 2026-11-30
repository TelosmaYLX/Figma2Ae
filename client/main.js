/* ===== f2a — panel logic ===== */
(function () {
  "use strict";

  var refresh = document.getElementById("mk-refresh");
  if (refresh) refresh.onclick = function () {
    if (refresh.disabled) return;
    var bridge = window.MKFigma;
    function reload() { window.location.reload(); }
    function reloadPanel() {
      if (bridge && bridge.stopBridge) bridge.stopBridge(reload);
      else reload();
    }
    if (!bridge || !bridge.restartExportService) { reloadPanel(); return; }
    refresh.disabled = true;
    logLine("正在重启本地导出服务…");
    bridge.restartExportService(function (error) {
      if (!error) { reloadPanel(); return; }
      logLine(error.message, "err");
      refresh.disabled = false;
    });
  };

  // ---- Live log ------------------------------------------------------------
  // One timestamped line per event. The bridge modules report through MKReport, so the console
  // shows what they are doing from the first tick, including updater progress.
  var logList = document.getElementById("mk-log");
  var logCount = document.getElementById("mk-log-count");
  var logCap = 200;
  function stamp(now) {
    return ("0" + now.getHours()).slice(-2) + ":" + ("0" + now.getMinutes()).slice(-2) + ":" + ("0" + now.getSeconds()).slice(-2);
  }
  function syncLogCount() {
    if (!logCount || !logList) return;
    var n = logList.children.length;
    logCount.textContent = String(n);
    logCount.hidden = n === 0;
  }
  function logLine(text, tone) {
    if (!logList) return;
    var str = String(text == null ? "" : text);
    var line = document.createElement("div");
    line.className = "mk-log-line" + (tone ? " " + tone : "");
    var time = document.createElement("span");
    time.className = "mk-log-time";
    time.textContent = stamp(new Date());
    var body = document.createElement("span");
    body.className = "mk-log-text";
    if (str.indexOf("\n") !== -1) {
      var parts = str.split("\n");
      var main = document.createElement("span");
      main.className = "mk-log-main";
      main.textContent = parts[0];
      body.appendChild(main);
      for (var i = 1; i < parts.length; i++) {
        if (!parts[i]) continue;
        var sub = document.createElement("span");
        sub.className = "mk-log-sub" + (/^注意：/.test(parts[i]) ? " is-warn" : "");
        sub.textContent = parts[i];
        body.appendChild(sub);
      }
    } else {
      body.textContent = str;   // AE and Figma text stays literal
    }
    line.appendChild(time); line.appendChild(body);
    logList.appendChild(line);
    while (logList.children.length > logCap) logList.removeChild(logList.firstChild);
    syncLogCount();
    logList.scrollTop = logList.scrollHeight;
  }
  window.MKLog = logLine;

  var clearLog = document.getElementById("mk-log-clear");
  if (clearLog && logList) clearLog.onclick = function () { logList.innerHTML = ""; syncLogCount(); };

  // ---- Resizable console ---------------------------------------------------
  // The log used to be pinned to a single 72px row, so a tall AE panel could never show more
  // than a few lines. Its top grip drags the console taller or shorter; the height is clamped
  // so the motion library and status bars keep their space, and it is remembered next launch.
  var logConsoleEl = typeof document.querySelector === "function" ? document.querySelector(".mk-console") : null;
  var logResize = document.getElementById("mk-log-resize");
  var LOG_HEIGHT_DEFAULT = 72, LOG_HEIGHT_MIN = 56, LOG_HEIGHT_RESERVED = 200;
  var LOG_HEIGHT_KEY = "f2a.logHeight";
  var logHeight = LOG_HEIGHT_DEFAULT;

  function logHeightMax() {
    if (!logConsoleEl || typeof logConsoleEl.getBoundingClientRect !== "function") return LOG_HEIGHT_MIN;
    var rect = logConsoleEl.getBoundingClientRect();
    if (!rect || !isFinite(rect.bottom)) return LOG_HEIGHT_MIN;
    return Math.max(LOG_HEIGHT_MIN, Math.round(rect.bottom - LOG_HEIGHT_RESERVED));
  }
  function paintLogHeight(height) {
    var next = Math.max(LOG_HEIGHT_MIN, Math.min(logHeightMax(), Math.round(height)));
    logHeight = next;
    if (logConsoleEl && logConsoleEl.style && logConsoleEl.style.setProperty)
      logConsoleEl.style.setProperty("--log-height", next + "px");
    if (logResize && logResize.setAttribute) {
      logResize.setAttribute("aria-valuenow", String(next));
      logResize.setAttribute("aria-valuemin", String(LOG_HEIGHT_MIN));
      logResize.setAttribute("aria-valuemax", String(logHeightMax()));
    }
    return next;
  }
  function storeLogHeight() {
    try { if (typeof localStorage !== "undefined") localStorage.setItem(LOG_HEIGHT_KEY, String(logHeight)); } catch (e) {}
  }
  function storedLogHeight() {
    try {
      if (typeof localStorage !== "undefined") {
        var raw = Number(localStorage.getItem(LOG_HEIGHT_KEY));
        if (isFinite(raw) && raw > 0) return raw;
      }
    } catch (e) {}
    return LOG_HEIGHT_DEFAULT;
  }

  if (logConsoleEl && logResize && typeof logResize.addEventListener === "function" && typeof window.addEventListener === "function") {
    var logDrag = null;
    function setDraggingClass(on) {
      if (logConsoleEl.classList) logConsoleEl.classList.toggle("is-resizing", !!on);
      if (document.body && document.body.classList) document.body.classList.toggle("mk-log-dragging", !!on);
    }
    function moveLogDrag(ev) {
      if (!logDrag) return;
      // Fail-safe: if pointerup was swallowed by an iframe or host edge outside the panel,
      // stop dragging the moment a move event reports that the primary mouse button is no longer held.
      if (typeof ev.buttons === "number" && (ev.buttons & 1) === 0) {
        endLogDrag();
        return;
      }
      paintLogHeight(logDrag.height + (logDrag.y - ev.clientY));
      if (ev.preventDefault) ev.preventDefault();
    }
    function endLogDrag() {
      if (!logDrag) return;
      var activeDrag = logDrag;
      logDrag = null;
      setDraggingClass(false);
      if (activeDrag.pointerId != null && typeof logResize.releasePointerCapture === "function") {
        try {
          if (typeof logResize.hasPointerCapture !== "function" || logResize.hasPointerCapture(activeDrag.pointerId)) {
            logResize.releasePointerCapture(activeDrag.pointerId);
          }
        } catch (e) {}
      }
      storeLogHeight();
      window.removeEventListener("pointermove", moveLogDrag, true);
      window.removeEventListener("pointerup", endLogDrag, true);
      window.removeEventListener("pointercancel", endLogDrag, true);
      window.removeEventListener("mouseup", endLogDrag, true);
      window.removeEventListener("blur", endLogDrag, false);
      window.removeEventListener("contextmenu", endLogDrag, true);
      if (typeof logResize.removeEventListener === "function") {
        logResize.removeEventListener("lostpointercapture", endLogDrag, false);
      }
    }
    // Drag tracking uses capture-phase window listeners + pointer capture + iframe pointer suppression
    // so releasing over the embedded OpenPencil iframe or outside the AE CEP pane never leaves a stuck drag.
    logResize.addEventListener("pointerdown", function (ev) {
      if ((ev.button != null && ev.button !== 0) ||
          (logConsoleEl.classList && logConsoleEl.classList.contains("is-collapsed"))) return;
      if (logDrag) endLogDrag();
      var rect = logConsoleEl.getBoundingClientRect();
      logDrag = {
        y: ev.clientY,
        height: rect && isFinite(rect.height) ? rect.height : logHeight,
        pointerId: ev.pointerId != null ? ev.pointerId : null
      };
      setDraggingClass(true);
      if (logDrag.pointerId != null && typeof logResize.setPointerCapture === "function") {
        try { logResize.setPointerCapture(logDrag.pointerId); } catch (e) {}
      }
      window.addEventListener("pointermove", moveLogDrag, true);
      window.addEventListener("pointerup", endLogDrag, true);
      window.addEventListener("pointercancel", endLogDrag, true);
      window.addEventListener("mouseup", endLogDrag, true);
      window.addEventListener("blur", endLogDrag, false);
      window.addEventListener("contextmenu", endLogDrag, true);
      logResize.addEventListener("lostpointercapture", endLogDrag, false);
      if (ev.preventDefault) ev.preventDefault();
    });
    logResize.addEventListener("dblclick", function () {
      paintLogHeight(LOG_HEIGHT_DEFAULT);
      storeLogHeight();
    });
    logResize.addEventListener("keydown", function (ev) {
      if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
      paintLogHeight(logHeight + (ev.key === "ArrowUp" ? (ev.shiftKey ? 48 : 16) : (ev.shiftKey ? -48 : -16)));
      storeLogHeight();
      if (ev.preventDefault) ev.preventDefault();
    });
    window.addEventListener("resize", function () {
      if (!logDrag) paintLogHeight(logHeight);
    }, false);
    paintLogHeight(storedLogHeight());
  }

  // CEP's embedded Chromium context menu is oversized and only offers browser commands
  // (back / reload / print), which do not belong in the panel. Suppress it everywhere so a
  // right-click in the motion library cannot open that large native menu.
  document.addEventListener("contextmenu", function (ev) {
    ev.preventDefault();
  }, false);

  // figmaBridge loads after this file but may report before the log exists, so it calls this
  // guarded hook instead of the widget directly.
  window.MKReport = function (text, isErr) {
    var tone = typeof isErr === "string" ? isErr : (isErr ? "err" : "");
    logLine(text, tone);
  };

  logLine("F2A 面板已加载", "ok");
})();
