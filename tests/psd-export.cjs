'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { privacyIssues } = require('../scripts/package-dist.cjs');

const root = path.resolve(__dirname, '..');
const uiPath = path.join(root, 'figma-plugin/ui.html');
const codePath = path.join(root, 'figma-plugin/code.js');
const uiHtml = fs.readFileSync(uiPath, 'utf8');
const codeJs = fs.readFileSync(codePath, 'utf8');

// Valid 1x1 PNG bytes (so _pngSize reads exact dimensions 1x1)
const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
  0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0xF3, 0xFF, 0x61
]);

function createCanvasMock() {
  return {
    width: 1,
    height: 1,
    _pixels: null,
    getContext() {
      const self = this;
      const ensureBuf = () => {
        const len = Math.max(1, self.width) * Math.max(1, self.height) * 4;
        if (!self._pixels || self._pixels.length !== len) self._pixels = new Uint8ClampedArray(len);
        return self._pixels;
      };
      return {
        fillStyle: '#000',
        setTransform() {},
        translate() {},
        rotate() {},
        scale() {},
        fillRect() {
          const buf = ensureBuf();
          for (let i = 0; i < buf.length; i += 4) {
            buf[i] = 20; buf[i + 1] = 40; buf[i + 2] = 80; buf[i + 3] = 255;
          }
        },
        drawImage() {
          const buf = ensureBuf();
          for (let i = 0; i < buf.length; i += 4) {
            buf[i] = 180; buf[i + 1] = 90; buf[i + 2] = 40; buf[i + 3] = 255;
          }
        },
        getImageData(x, y, w, h) {
          const buf = ensureBuf();
          return { width: w || self.width, height: h || self.height, data: buf };
        },
        putImageData(imgData) {
          self._pixels = new Uint8ClampedArray(imgData.data);
        }
      };
    },
    toDataURL() {
      return 'data:image/png;base64,' + Buffer.from(PNG_1X1).toString('base64');
    }
  };
}

let idSeq = 1;
function makeNode(props) {
  const node = Object.assign({
    id: 'n:' + (idSeq++),
    name: 'Node',
    type: 'RECTANGLE',
    visible: true,
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    opacity: 1,
    blendMode: 'NORMAL',
    rotation: 0,
    removed: false,
    parent: null,
    fills: [],
    strokes: [],
    effects: [],
    _exportCount: 0,
    resize(w, h) { this.width = w; this.height = h; },
    resizeWithoutConstraints(w, h) { this.width = w; this.height = h; },
    async exportAsync() { this._exportCount++; return PNG_1X1; },
    clone() {
      const overrides = {
        id: 'n:' + (idSeq++),
        parent: null,
        removed: false,
        _exportCount: 0
      };
      if (Array.isArray(this.children)) overrides.children = this.children.map(ch => ch.clone());
      return makeNode(Object.assign({}, this, overrides));
    },
    outlineStroke() {
      const out = makeNode({
        type: 'VECTOR',
        name: this.name + ' stroke',
        x: this.x, y: this.y, width: this.width, height: this.height,
        absoluteBoundingBox: Object.assign({}, this.absoluteBoundingBox),
        absoluteTransform: this.absoluteTransform.map(r => r.slice()),
        fills: this.strokes.slice(),
        fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L120 0L120 60L0 60Z M2 2L2 58L118 58L118 2Z' }]
      });
      if (this.parent && typeof this.parent.appendChild === 'function') this.parent.appendChild(out);
      return out;
    },
    remove() {
      this.removed = true;
      if (this.parent && Array.isArray(this.parent.children)) {
        const idx = this.parent.children.indexOf(this);
        if (idx >= 0) this.parent.children.splice(idx, 1);
      }
    }
  }, props);
  if (!node.absoluteBoundingBox) {
    node.absoluteBoundingBox = { x: node.x, y: node.y, width: node.width, height: node.height };
  }
  if (!node.absoluteRenderBounds) {
    node.absoluteRenderBounds = Object.assign({}, node.absoluteBoundingBox);
  }
  if (!node.absoluteTransform) {
    node.absoluteTransform = [[1, 0, node.absoluteBoundingBox.x], [0, 1, node.absoluteBoundingBox.y]];
  }
  if (!node.relativeTransform) {
    node.relativeTransform = node.absoluteTransform.map(r => r.slice());
  }
  if (Array.isArray(node.children)) {
    node.appendChild = function (child) {
      if (child.parent && Array.isArray(child.parent.children)) {
        const prevIdx = child.parent.children.indexOf(child);
        if (prevIdx >= 0) child.parent.children.splice(prevIdx, 1);
      }
      child.parent = node;
      node.children.push(child);
    };
    for (const child of node.children) child.parent = node;
  }
  return node;
}

function loadEmbeddedReadPsd() {
  const bundleMatch = uiHtml.match(/var PsdBundle = \(\(\) => \{[\s\S]*?window\.writePsd = import_ag_psd\.writePsd\s*\}\)\(\)/);
  assert.ok(bundleMatch, 'ag-psd bundle must exist in ui.html');
  const exposed = bundleMatch[0].replace(
    'window.writePsd = import_ag_psd.writePsd',
    'window.writePsd = import_ag_psd.writePsd; window.readPsd = import_ag_psd.readPsd'
  );
  const sandbox = {
    window: {}, console,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, ArrayBuffer, DataView,
    TextEncoder, TextDecoder, Math, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, RegExp, Date, JSON, Map, Set,
    Buffer: undefined
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(exposed, sandbox);
  return sandbox.window.readPsd;
}

function createHarness() {
  const elements = {};
  for (const m of uiHtml.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements[m[1]] = { checked: /\bchecked\b/.test(m[0]), disabled: /\bdisabled\b/.test(m[0]), hidden: /\bhidden\b/.test(m[0]), textContent: '', className: '' };
  }
  elements['raster-scale'].value = '1';
  elements['native-image-masks'].value = 'separate';
  elements['text-mode'].value = 'vector';
  elements['aep-version'].value = '26.0';
  elements['aep-duration'].value = '10';
  elements['aep-fps'].value = '30';

  const page = makeNode({ id: '0:1', name: 'Page 1', type: 'PAGE', children: [] });
  page.selection = [];

  const uiPosts = [];
  const downloads = [];
  const blobStore = new Map();
  let urlSeq = 0;

  const windowObj = {};

  const figmaMock = {
    __html__: '',
    pluginId: 'f2a-test',
    mixed: Symbol('mixed'),
    root: { name: 'Doc' },
    currentPage: page,
    showUI() {},
    on() {},
    notify() {},
    closePlugin() {},
    commitUndo() {},
    base64Encode(bytes) { return Buffer.from(bytes).toString('base64'); },
    getImageByHash(hash) {
      return {
        hash,
        async getBytesAsync() { return PNG_1X1; }
      };
    },
    createFrame() {
      const f = makeNode({ type: 'FRAME', name: 'Temp', x: 0, y: 0, width: 100, height: 100, children: [] });
      page.appendChild(f);
      return f;
    },
    createRectangle() {
      const r = makeNode({ type: 'RECTANGLE', name: 'Rect', resize(w, h) { this.width = w; this.height = h; } });
      return r;
    },
    group(nodes, parent) {
      const g = makeNode({ type: 'GROUP', name: 'Group', children: [] });
      if (parent && typeof parent.appendChild === 'function') parent.appendChild(g);
      for (const n of nodes) g.appendChild(n);
      return g;
    },
    flatten(nodes, parent) {
      const src = nodes[0];
      const vec = makeNode({
        type: 'VECTOR',
        name: src.name,
        x: src.x, y: src.y, width: src.width, height: src.height,
        absoluteBoundingBox: Object.assign({}, src.absoluteBoundingBox),
        absoluteTransform: src.absoluteTransform.map(r => r.slice()),
        fills: src.fills,
        fillGeometry: [{
          windingRule: 'NONZERO',
          data: 'M0 0L40 0L40 40L0 40Z M10 10L10 30L30 30L30 10Z'
        }]
      });
      if (parent && typeof parent.appendChild === 'function') parent.appendChild(vec);
      return vec;
    },
    ui: {
      onmessage: null,
      postMessage(msg) {
        if (windowObj.onmessage) windowObj.onmessage({ data: { pluginMessage: msg } });
      }
    },
    clientStorage: {
      async getAsync() { return null; },
      async setAsync() {}
    }
  };

  class MockImage {
    set src(val) {
      this._src = val;
      this.naturalWidth = 16;
      this.naturalHeight = 16;
      this.width = 16;
      this.height = 16;
      Promise.resolve().then(() => { if (this.onload) this.onload(); });
    }
    get src() { return this._src; }
  }
  class MockBlob {
    constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; }
  }

  const uiCtx = vm.createContext({
    window: windowObj,
    self: windowObj,
    console,
    document: {
      hidden: false,
      getElementById: id => elements[id],
      createElement(tag) {
        if (tag === 'canvas') return createCanvasMock();
        if (tag === 'a') {
          return {
            href: '',
            download: '',
            click() {
              downloads.push({ name: this.download, blob: blobStore.get(this.href), href: this.href });
            }
          };
        }
        throw new Error('Unexpected createElement: ' + tag);
      }
    },
    Image: MockImage,
    Blob: MockBlob,
    URL: {
      createObjectURL(blob) { const u = 'blob:mock-' + (++urlSeq); blobStore.set(u, blob); return u; },
      revokeObjectURL() {}
    },
    WebSocket: function () { this.readyState = 0; this.send = () => {}; },
    fetch: () => Promise.reject(new Error('offline')),
    parent: {
      postMessage({ pluginMessage }) {
        uiPosts.push(pluginMessage);
        if (figmaMock.ui.onmessage) figmaMock.ui.onmessage(pluginMessage);
      }
    },
    setTimeout,
    clearTimeout,
    Date, Math, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, RegExp, JSON, Map, Set, Promise, Symbol,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, ArrayBuffer, DataView,
    TextEncoder, TextDecoder, isFinite, isNaN, parseInt, parseFloat
  });
  uiCtx.globalThis = uiCtx;

  const uiScript = uiHtml.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInContext(uiScript, uiCtx);

  vm.runInNewContext(codeJs, {
    figma: figmaMock,
    __html__: '',
    console,
    Math, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, RegExp, Date, JSON, Map, Set, Promise, Symbol,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, ArrayBuffer, DataView,
    setTimeout, clearTimeout, isFinite, isNaN, parseInt, parseFloat
  });

  return { elements, page, figmaMock, uiPosts, downloads, windowObj };
}

async function waitForDownload(downloads, count, elements) {
  for (let i = 0; i < 80 && downloads.length < count; i++) {
    await new Promise(r => setTimeout(r, 15));
  }
  assert.ok(downloads.length >= count, 'expected PSD download #' + count + ' (msg=' + (elements && elements.msg && elements.msg.textContent) + ')');
  return downloads[count - 1];
}

(async () => {
  // 1. Markup placement, single script tag, zero duplicate F2APsd engine, and privacy cleanliness
  const aepIdx = uiHtml.indexOf('id="export-aep"');
  const psdIdx = uiHtml.indexOf('id="export-psd"');
  const webIdx = uiHtml.indexOf('id="export-web"');
  assert.ok(aepIdx > 0 && psdIdx > 0 && webIdx > 0);
  assert.ok(aepIdx < psdIdx && psdIdx < webIdx, 'export-psd sits above export-web and below export-aep');
  assert.equal((uiHtml.match(/<script>/g) || []).length, 1);
  assert.equal((uiHtml.match(/<\/script>/g) || []).length, 1);
  assert.equal(codeJs.includes('F2APsd'), false, 'PSD must reuse exportSelectionSVG with zero duplicate walker in code.js');

  for (const forbidden of ['docs.popo.netease.com', 'update_limits.php', 'bootstrap.min.js.map']) {
    assert.equal(uiHtml.includes(forbidden), false);
    assert.equal(codeJs.includes(forbidden), false);
  }
  const ids = [path.basename(os.homedir()), os.hostname()];
  assert.deepEqual(privacyIssues(Buffer.from(uiHtml, 'utf8'), ids), []);
  assert.deepEqual(privacyIssues(Buffer.from(codeJs, 'utf8'), ids), []);

  const readPsd = loadEmbeddedReadPsd();

  // 2. End-to-end test through REAL ui.html + REAL code.js exportSelectionSVG!
  const h = createHarness();

  const titleText = makeNode({
    name: 'Title',
    type: 'TEXT',
    x: 120, y: 80, width: 160, height: 40,
    characters: 'Hello世界',
    fontName: { family: 'MiSans', style: 'Medium' },
    fontSize: 24,
    textAlignHorizontal: 'CENTER',
    textAutoResize: 'WIDTH_AND_HEIGHT',
    fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0.5, b: 0 }, opacity: 1 }],
    getStyledTextSegments() {
      return [
        { characters: 'Hello', fontName: { family: 'MiSans', style: 'Bold' }, fontSize: 24, lineHeight: { unit: 'PIXELS', value: 30 }, letterSpacing: { unit: 'PIXELS', value: 1.2 }, textCase: 'UPPER', textDecoration: 'UNDERLINE', fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 }, opacity: 1 }] },
        { characters: '世界', fontName: { family: 'MiSans', style: 'Regular' }, fontSize: 20, lineHeight: { unit: 'PIXELS', value: 28 }, letterSpacing: { unit: 'PERCENT', value: 5 }, textCase: 'ORIGINAL', textDecoration: 'NONE', fills: [{ type: 'SOLID', visible: true, color: { r: 0, g: 0, b: 1 }, opacity: 0.5 }] }
      ];
    }
  });
  const gradCard = makeNode({
    name: 'GradCard',
    type: 'RECTANGLE',
    x: 110, y: 130, width: 120, height: 60,
    cornerRadius: 8,
    opacity: 0.8,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M8 0L112 0C116.4 0 120 3.6 120 8L120 52C120 56.4 116.4 60 112 60L8 60C3.6 60 0 56.4 0 52L0 8C0 3.6 3.6 0 8 0Z' }],
    fills: [{
      type: 'GRADIENT_LINEAR',
      visible: true,
      opacity: 1,
      gradientTransform: [[1, 0, 0], [0, 1, 0]],
      gradientStops: [
        { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }
      ]
    }],
    strokes: [{ type: 'SOLID', visible: true, color: { r: 1, g: 1, b: 1 }, opacity: 0.9 }],
    strokeWeight: 2,
    strokeAlign: 'CENTER',
    strokeCap: 'ROUND',
    strokeJoin: 'ROUND'
  });
  const insideStrokeBox = makeNode({
    name: 'InsideStrokeBox',
    type: 'RECTANGLE',
    x: 110, y: 205, width: 80, height: 30,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L80 0L80 30L0 30Z' }],
    fills: [{ type: 'SOLID', visible: true, color: { r: 0.2, g: 0.3, b: 0.4 }, opacity: 1 }],
    strokes: [{ type: 'SOLID', visible: true, color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
    strokeWeight: 2,
    strokeAlign: 'INSIDE',
    dashPattern: [6, 3]
  });
  const dividerLine = makeNode({
    name: 'Divider',
    type: 'LINE',
    x: 110, y: 200, width: 100, height: 0,
    fills: [],
    fillGeometry: [],
    vectorPaths: [{ windingRule: 'NONE', data: 'M0 0L100 0' }],
    strokes: [{ type: 'SOLID', visible: true, color: { r: 0.8, g: 0.8, b: 0.8 }, opacity: 1 }],
    strokeWeight: 1.5,
    strokeAlign: 'CENTER'
  });
  const photoAvatar = makeNode({
    name: 'Avatar',
    type: 'ELLIPSE',
    x: 240, y: 130, width: 60, height: 60,
    fills: [{ type: 'IMAGE', visible: true, scaleMode: 'FILL', imageHash: 'img-avatar' }]
  });
  const markedRaster = makeNode({
    name: '*ForcePng',
    type: 'RECTANGLE',
    x: 200, y: 210, width: 40, height: 40,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L40 0L40 40L0 40Z' }],
    fills: [{ type: 'SOLID', visible: true, color: { r: 0, g: 1, b: 0 }, opacity: 1 }]
  });
  const maskBase = makeNode({
    name: 'MaskCircle',
    type: 'ELLIPSE',
    x: 110, y: 270, width: 50, height: 50,
    isMask: true,
    maskType: 'ALPHA',
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M25 0C38.8 0 50 11.2 50 25C50 38.8 38.8 50 25 50C11.2 50 0 38.8 0 25C0 11.2 11.2 0 25 0Z' }],
    fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 1, b: 1 }, opacity: 1 }]
  });
  const maskedBox = makeNode({
    name: 'MaskedBox',
    type: 'RECTANGLE',
    x: 105, y: 265, width: 60, height: 60,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L60 0L60 60L0 60Z' }],
    fills: [{ type: 'SOLID', visible: true, color: { r: 0.2, g: 0.6, b: 1 }, opacity: 1 }]
  });
  const maskGroup = makeNode({
    name: 'MaskGroup',
    type: 'GROUP',
    x: 105, y: 265, width: 60, height: 60,
    children: [maskBase, maskedBox]
  });
  const hiddenLayer = makeNode({
    name: 'Hidden',
    type: 'RECTANGLE',
    x: 100, y: 60, width: 10, height: 10,
    visible: false,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L10 0L10 10L0 10Z' }],
    fills: [{ type: 'SOLID', visible: true, color: { r: 0, g: 0, b: 0 }, opacity: 1 }]
  });

  const rootFrame = makeNode({
    name: 'Hero/Banner:01',
    type: 'FRAME',
    x: 100, y: 60, width: 320, height: 400,
    clipsContent: true,
    cornerRadius: 16,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M16 0L304 0C312.8 0 320 7.2 320 16L320 384C320 392.8 312.8 400 304 400L16 400C7.2 400 0 392.8 0 384L0 16C0 7.2 7.2 0 16 0Z' }],
    fills: [{ type: 'SOLID', visible: true, color: { r: 0.1, g: 0.2, b: 0.3 }, opacity: 0.9 }],
    children: [titleText, gradCard, insideStrokeBox, dividerLine, photoAvatar, markedRaster, maskGroup, hiddenLayer]
  });
  h.page.children = [rootFrame];
  h.page.selection = [rootFrame];

  // Selection updates UI offline without AE bridge
  h.windowObj.onmessage({ data: { pluginMessage: { type: 'selection', count: 1, frameSelected: true } } });
  assert.equal(h.elements['export-psd'].disabled, false, 'export-psd enabled offline when selection > 0');
  assert.equal(h.elements['ship'].disabled, true, 'ship remains disabled while AE is disconnected');

  // 2a. Default export: text-mode=vector, organize=true, native-image-masks=separate, raster-vector-shapes=false
  h.elements['export-psd'].onclick();
  const dl1 = await waitForDownload(h.downloads, 1, h.elements);
  assert.equal(dl1.name, 'Hero_Banner_01.psd');
  assert.equal(h.elements['export-psd'].disabled, false, 'button re-enabled after export');
  assert.equal(h.elements['msg'].className.trim(), 'msg ok');

  const req1 = h.uiPosts.find(m => m.type === 'ship-selection');
  assert.ok(req1 && req1.target === 'psd' && req1.outlineTexts === true && req1.precompLayers === false);

  const bytes1 = new Uint8Array(dl1.blob.parts[0]);
  assert.equal(String.fromCharCode(bytes1[0], bytes1[1], bytes1[2], bytes1[3]), '8BPS');

  const parsed1 = readPsd(bytes1, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
  assert.equal(parsed1.width, 320);
  assert.equal(parsed1.height, 400);
  assert.equal(parsed1.children.length, 2, 'root artwork folder + top 原图对照 reference layer');

  // Verify 原图对照 sits at VERY TOP and is hidden by default (100% matching AE)
  const refLayer = parsed1.children[parsed1.children.length - 1];
  assert.equal(refLayer.name, 'Hero_Banner_01_原图对照');
  assert.equal(refLayer.hidden, true);
  assert.equal(refLayer.left, 0);
  assert.equal(refLayer.top, 0);

  const artFolder = parsed1.children[0];
  assert.equal(artFolder.name, 'Hero/Banner:01');
  assert.ok(artFolder.vectorMask && artFolder.vectorMask.paths.length === 1, 'clipsContent frame gets folder vectorMask');

  const bgLayer = artFolder.children[0];
  assert.equal(bgLayer.name, 'Hero/Banner:01');
  assert.ok(bgLayer.vectorMask && bgLayer.vectorFill.type === 'color', 'frame bg is native vector shape');
  assert.ok(Math.abs(bgLayer.fillOpacity - 0.9) < 0.02);

  // Outlined vector text (compound path with outer + hole, zero PNG raster!)
  const vecText = artFolder.children.find(l => l.name === 'Title');
  assert.ok(vecText && vecText.vectorMask, 'text-mode=vector exports PSD vector shape');
  assert.equal(vecText.vectorMask.paths.length, 2, 'compound glyph keeps hole');
  assert.equal(vecText.vectorMask.paths[0].operation, 'combine');
  assert.equal(vecText.vectorMask.paths[1].operation, undefined);

  // Linear gradient + center stroke + 0.8 opacity
  const cardLayer = artFolder.children.find(l => l.name === 'GradCard');
  assert.ok(cardLayer && cardLayer.vectorMask && cardLayer.vectorFill.style === 'linear');
  assert.equal(cardLayer.vectorStroke.strokeEnabled, true);
  assert.equal(cardLayer.vectorStroke.lineAlignment, 'center');
  assert.ok(Math.abs(cardLayer.opacity - 0.8) < 0.02);

  // Dashed/inside stroke outlined via code.js outlineStroke (identical to AE!) into stacked PSD vector shapes
  const insideLayers = artFolder.children.filter(l => l.name.startsWith('InsideStrokeBox'));
  assert.equal(insideLayers.length, 2, 'dashed/inside-stroke shape emits fill + outlined stroke vector layers identically to AE');
  assert.ok(insideLayers[0].vectorMask && insideLayers[1].vectorMask);

  // Open stroke-only line
  const lineLayer = artFolder.children.find(l => l.name === 'Divider');
  assert.ok(lineLayer && lineLayer.vectorMask && lineLayer.vectorMask.paths[0].open === true);
  assert.equal(lineLayer.vectorStroke.fillEnabled, false);
  assert.equal(lineLayer.vectorStroke.strokeEnabled, true);

  // Photo fill with 原图 + 独立蒙版 (ellipse vectorMask!)
  const avatarLayer = artFolder.children.find(l => l.name === 'Avatar');
  assert.ok(avatarLayer && avatarLayer.vectorMask, 'native-image-masks=separate attaches ellipse vectorMask to original photo');

  // *ForcePng forced to raster (no vectorMask)
  const forcedLayer = artFolder.children.find(l => l.name === '_ForcePng' || l.name === '*ForcePng');
  assert.ok(forcedLayer && !forcedLayer.vectorMask, '* marked layer is rasterized just like AE');

  // Masked group: MaskCircle is NOT emitted as art layer; MaskedBox gets vector mask via wrapper/mask
  const parsedMaskGroup = artFolder.children.find(l => l.name === 'MaskGroup');
  assert.ok(parsedMaskGroup && parsedMaskGroup.children);
  assert.equal(parsedMaskGroup.children.some(l => l.name === 'MaskCircle'), false, 'maskSource is never emitted as visible art layer');
  assert.ok(parsedMaskGroup.children.some(l => l.vectorMask), 'masked sibling receives MaskCircle vectorMask');

  // Hidden layer omitted when ignoreHidden=true
  assert.equal(artFolder.children.some(l => l.name === 'Hidden'), false);

  // 2b. Editable text mode + organize=false + ignoreHidden=false
  h.elements['text-mode'].value = 'editable';
  h.elements['organize'].checked = false;
  h.elements['ignorehidden'].checked = false;
  h.elements['export-psd'].onclick();
  const dl2 = await waitForDownload(h.downloads, 2, h.elements);
  const parsed2 = readPsd(new Uint8Array(dl2.blob.parts[0]), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
  const topRef2 = parsed2.children[parsed2.children.length - 1];
  assert.equal(topRef2.name, 'Hero_Banner_01_原图对照');
  assert.equal(topRef2.hidden, true);
  const edText = parsed2.children.find(l => l.name === 'Title');
  assert.ok(edText && edText.text, 'text-mode=editable exports native PSD editable text');
  assert.equal(edText.text.text, 'HELLO世界');
  assert.equal(edText.text.styleRuns.length, 2);
  assert.equal(edText.text.paragraphStyle.justification, 'center');
  const keptHidden = parsed2.children.find(l => l.name === 'Hidden');
  assert.ok(keptHidden && keptHidden.hidden === true, 'ignoreHidden=false keeps hidden layer with hidden=true');

  // 2c. Force raster vector shapes + text-mode=png
  h.elements['text-mode'].value = 'png';
  h.elements['raster-vector-shapes'].checked = true;
  h.elements['organize'].checked = true;
  h.elements['ignorehidden'].checked = true;
  h.elements['export-psd'].onclick();
  const dl3 = await waitForDownload(h.downloads, 3, h.elements);
  const parsed3 = readPsd(new Uint8Array(dl3.blob.parts[0]), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
  const rFolder = parsed3.children[0];
  const rText = rFolder.children.find(l => l.name === 'Title');
  assert.ok(rText && !rText.text && !rText.vectorMask, 'text-mode=png rasterizes text');
  const rCard = rFolder.children.find(l => l.name === 'GradCard');
  assert.ok(rCard && !rCard.vectorMask, 'raster-vector-shapes=true rasterizes GradCard');

  console.log('psd-export unified AE-pipeline round-trip tests passed (' + bytes1.byteLength + ' bytes valid 8BPS PSD)');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
