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
        fillRect(x, y, w, h) {
          const buf = ensureBuf();
          for (let i = 0; i < buf.length; i += 4) {
            buf[i] = 20; buf[i + 1] = 40; buf[i + 2] = 80; buf[i + 3] = 255;
          }
        },
        beginPath() {}, moveTo() {}, lineTo() {}, arcTo() {}, closePath() {},
        fill() { this.fillRect(0, 0, self.width, self.height); },
        drawImage() {
          const buf = ensureBuf();
          for (let i = 0; i < buf.length; i += 4) {
            buf[i] = 200; buf[i + 1] = 100; buf[i + 2] = 50; buf[i + 3] = 255;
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
    }
  };
}

function makeFakePngBytes() {
  return new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]);
}

function makeNode(props) {
  const node = Object.assign({
    id: 'n-' + Math.random().toString(36).slice(2, 8),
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
    async exportAsync() { this._exportCount++; return makeFakePngBytes(); },
    clone() {
      const c = makeNode(Object.assign({}, this, { parent: null, removed: false, _exportCount: 0 }));
      return c;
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
  if (Array.isArray(node.children)) {
    node.appendChild = function (child) {
      child.parent = node;
      node.children.push(child);
    };
    for (const child of node.children) child.parent = node;
  }
  return node;
}

// Extract readPsd from the embedded ag-psd bundle for genuine binary round-trip verification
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
  assert.equal(typeof sandbox.window.readPsd, 'function');
  return sandbox.window.readPsd;
}

(async () => {
  // 1. Markup placement, single script tag, and cleanliness checks
  const aepIdx = uiHtml.indexOf('id="export-aep"');
  const psdIdx = uiHtml.indexOf('id="export-psd"');
  const webIdx = uiHtml.indexOf('id="export-web"');
  assert.ok(aepIdx > 0 && psdIdx > 0 && webIdx > 0, 'export-aep, export-psd, and export-web must all exist');
  assert.ok(aepIdx < psdIdx && psdIdx < webIdx, 'export-psd must sit after export-aep and above export-web');

  const scriptOpenCount = (uiHtml.match(/<script>/g) || []).length;
  const scriptCloseCount = (uiHtml.match(/<\/script>/g) || []).length;
  assert.equal(scriptOpenCount, 1, 'ui.html must keep a single <script> tag');
  assert.equal(scriptCloseCount, 1, 'ui.html must keep a single </script> tag');

  for (const forbidden of ['docs.popo.netease.com', 'update_limits.php', 'bootstrap.min.js.map']) {
    assert.equal(uiHtml.includes(forbidden), false, 'ui.html must not contain ' + forbidden);
    assert.equal(codeJs.includes(forbidden), false, 'code.js must not contain ' + forbidden);
  }
  const ids = [path.basename(os.homedir()), os.hostname()];
  assert.deepEqual(privacyIssues(Buffer.from(uiHtml, 'utf8'), ids), []);
  assert.deepEqual(privacyIssues(Buffer.from(codeJs, 'utf8'), ids), []);

  // 2. Backend code.js PSD export engine tests
  const postedToUi = [];
  const tempCreated = [];
  const page = { id: '0:1', name: 'Page 1', type: 'PAGE', selection: [], children: [] };
  page.appendChild = (n) => { n.parent = page; page.children.push(n); };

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
    createImage() {
      return { hash: 'h1', async getSizeAsync() { return { width: 120, height: 40 }; } };
    },
    createRectangle() {
      const r = makeNode({ type: 'RECTANGLE', name: 'pad', resize(w, h) { this.width = w; this.height = h; } });
      tempCreated.push(r);
      return r;
    },
    group(nodes, parent) {
      const g = makeNode({ type: 'GROUP', name: 'tmpGroup', children: nodes.slice() });
      g.parent = parent;
      if (parent && Array.isArray(parent.children)) parent.children.push(g);
      tempCreated.push(g);
      return g;
    },
    flatten(nodes, parent) {
      const src = nodes[0];
      // Simulate Figma flattening text into a compound path with outer + inner hole (like letter O)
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
      tempCreated.push(vec);
      return vec;
    },
    ui: {
      onmessage: null,
      postMessage(msg) { postedToUi.push(msg); }
    },
    clientStorage: {
      async getAsync() { return null; },
      async setAsync() {}
    }
  };

  vm.runInNewContext(codeJs, {
    figma: figmaMock,
    __html__: '',
    console,
    Math, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, RegExp, Date, JSON, Map, Set, Promise, Symbol,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, ArrayBuffer, DataView,
    setTimeout, clearTimeout, isFinite, isNaN, parseInt, parseFloat
  });

  // 2a. Empty selection reports psd-error
  postedToUi.length = 0;
  await figmaMock.ui.onmessage({ type: 'export-psd', textMode: 'vector' });
  assert.ok(postedToUi.some(m => m.type === 'psd-error'), 'empty selection must post psd-error');

  // 2b. Full frame hierarchy covering vector shapes, gradient+stroke, stroke-only line, outlined text,
  //     shadow raster fallback, * raster mark, mask clipping, folder clipsContent, hidden node, and blendMode
  const titleText = makeNode({
    name: 'Title',
    type: 'TEXT',
    x: 120, y: 80, width: 200, height: 40,
    characters: 'Hello世界',
    fontName: { family: 'MiSans', style: 'Medium' },
    fontSize: 24,
    textAlignHorizontal: 'CENTER',
    paragraphSpacing: 6,
    paragraphIndent: 12,
    strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0.8 }],
    strokeWeight: 2,
    strokeAlign: 'OUTSIDE',
    fills: [{ type: 'SOLID', color: { r: 1, g: 0.5, b: 0 }, opacity: 1 }],
    getStyledTextSegments() {
      return [
        { characters: 'Hello', fontName: { family: 'MiSans', style: 'Bold' }, fontSize: 24, lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PIXELS', value: 1.2 }, textCase: 'UPPER', textDecoration: 'UNDERLINE', fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }] },
        { characters: '世界', fontName: { family: 'MiSans', style: 'Regular' }, fontSize: 20, lineHeight: { unit: 'PIXELS', value: 28 }, letterSpacing: { unit: 'PERCENT', value: 5 }, textCase: 'ORIGINAL', textDecoration: 'NONE', fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 0.5 }] }
      ];
    }
  });
  const gradCard = makeNode({
    name: 'GradCard',
    type: 'RECTANGLE',
    x: 110, y: 130, width: 120, height: 60,
    cornerRadius: 8,
    opacity: 0.8,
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
    strokeAlign: 'INSIDE',
    strokeCap: 'ROUND',
    strokeJoin: 'ROUND',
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
  const shadowRect = makeNode({
    name: 'ShadowBox',
    type: 'RECTANGLE',
    x: 110, y: 210, width: 80, height: 60,
    blendMode: 'MULTIPLY',
    fills: [{ type: 'SOLID', visible: true, color: { r: 0.2, g: 0.5, b: 0.9 }, opacity: 1 }],
    effects: [{ type: 'DROP_SHADOW', visible: true, offset: { x: 2, y: 4 }, radius: 6 }]
  });
  const markedRaster = makeNode({
    name: '*ForcePng',
    type: 'RECTANGLE',
    x: 200, y: 210, width: 40, height: 40,
    fills: [{ type: 'SOLID', visible: true, color: { r: 0, g: 1, b: 0 }, opacity: 1 }]
  });
  const maskBase = makeNode({ name: 'MaskShape', type: 'ELLIPSE', x: 110, y: 280, width: 50, height: 50, isMask: true, fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 1, b: 1 }, opacity: 1 }], fillGeometry: [{ windingRule: 'NONZERO', data: 'M25 0C38.8 0 50 11.2 50 25C50 38.8 38.8 50 25 50C11.2 50 0 38.8 0 25C0 11.2 11.2 0 25 0Z' }] });
  const maskedPhoto = makeNode({ name: 'Photo', type: 'RECTANGLE', x: 105, y: 275, width: 60, height: 60, fills: [{ type: 'IMAGE', visible: true }] });
  const nestedChild = makeNode({ name: 'GroupChild', type: 'VECTOR', x: 130, y: 340, width: 20, height: 20, fills: [{ type: 'SOLID', visible: true, color: { r: 0.9, g: 0.2, b: 0.4 }, opacity: 1 }], fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L20 0L10 20Z' }] });
  const subGroup = makeNode({ name: 'SubGroup', type: 'GROUP', x: 130, y: 340, width: 20, height: 20, children: [nestedChild] });
  const instChild = makeNode({ name: 'InstInner', type: 'RECTANGLE', x: 160, y: 340, width: 30, height: 30, fills: [{ type: 'SOLID', visible: true, color: { r: 0.3, g: 0.3, b: 0.3 }, opacity: 1 }] });
  const instanceNode = makeNode({ name: 'ButtonInst', type: 'INSTANCE', x: 160, y: 340, width: 30, height: 30, children: [instChild] });
  const hiddenLayer = makeNode({ name: 'Hidden', type: 'RECTANGLE', x: 100, y: 60, width: 10, height: 10, visible: false, fills: [{ type: 'SOLID', visible: true, color: { r: 0, g: 0, b: 0 }, opacity: 1 }] });

  const rootFrame = makeNode({
    name: 'Hero/Banner:01',
    type: 'FRAME',
    x: 100, y: 60, width: 320, height: 400,
    clipsContent: true,
    cornerRadius: 16,
    fills: [{ type: 'SOLID', visible: true, color: { r: 0.1, g: 0.2, b: 0.3 }, opacity: 0.9 }],
    children: [titleText, gradCard, dividerLine, shadowRect, markedRaster, maskBase, maskedPhoto, subGroup, instanceNode, hiddenLayer]
  });
  page.selection = [rootFrame];
  page.children = [rootFrame];

  // 2c. Default vector mode (textMode='vector', rasterVectorShapes=false, organize=true)
  postedToUi.length = 0;
  tempCreated.length = 0;
  await figmaMock.ui.onmessage({
    type: 'export-psd',
    textMode: 'vector',
    organize: true,
    rasterVectorShapes: false,
    rasterizeGroup: false,
    rasterizeInstance: false,
    enableClip: true,
    ignoreHidden: true
  });

  const busyMsgs = postedToUi.filter(m => m.type === 'export-state').map(m => m.busy);
  assert.deepEqual(busyMsgs, [true, false], 'export-state must toggle true then false');
  const vectorExportMsg = postedToUi.find(m => m.type === 'psd-exported');
  assert.ok(vectorExportMsg, 'must post psd-exported');
  assert.equal(maskBase.isMask, true, 'isMask must be restored after export');
  assert.ok(tempCreated.length > 0 && tempCreated.every(n => n.removed), 'all temporary nodes (flatten + wrapper) must be cleaned up');

  const vGroup = vectorExportMsg.data[0];
  assert.equal(vGroup.blendMode, 'PASS_THROUGH');
  assert.ok(vGroup.clipVectorPaths && vGroup.clipVectorPaths.length === 1, 'clipsContent frame carries folder clipVectorPaths');
  assert.equal(vGroup.layers[0].isVectorShape, true, 'frame SOLID fill exports as native vector shape when rasterVectorShapes=false');
  assert.equal(vGroup.layers[0].fillOpacity, 0.9);

  // Vector text exported via flatten with ZERO PNG exportAsync calls!
  const vTextLayer = vGroup.layers.find(l => l.name === 'Title');
  assert.equal(vTextLayer.isVectorShape, true, 'textMode=vector exports text as native PSD vector shape');
  assert.equal(vTextLayer.isVectorText, true);
  assert.equal(titleText._exportCount, 0, 'vector text must NOT rasterize via exportAsync');

  // Gradient + stroke rectangle exported as vector with ZERO PNG exportAsync calls!
  const vGradLayer = vGroup.layers.find(l => l.name === 'GradCard');
  assert.equal(vGradLayer.isVectorShape, true);
  assert.equal(vGradLayer.vectorFill.style, 'linear');
  assert.equal(vGradLayer.vectorStroke.strokeEnabled, true);
  assert.equal(vGradLayer.vectorStroke.lineAlignment, 'inside');
  assert.equal(gradCard._exportCount, 0, 'clean gradient+stroke vector must NOT rasterize via exportAsync');

  // Stroke-only line exported as vector with fillEnabled=false!
  const vLineLayer = vGroup.layers.find(l => l.name === 'Divider');
  assert.equal(vLineLayer.isVectorShape, true);
  assert.equal(vLineLayer.vectorStroke.fillEnabled, false);
  assert.equal(vLineLayer.vectorStroke.strokeEnabled, true);
  assert.equal(dividerLine._exportCount, 0, 'stroke-only line must NOT rasterize via exportAsync');

  // Shadow box & *ForcePng & IMAGE fill photo automatically fall back to PNG rasterization!
  assert.ok(vGroup.layers.find(l => l.name === 'ShadowBox').imageData, 'shadow shape falls back to PNG');
  assert.ok(vGroup.layers.find(l => l.name === '*ForcePng').imageData, '* marked layer is forced to PNG');
  assert.ok(vGroup.layers.find(l => l.name === 'Photo').imageData, 'IMAGE fill falls back to PNG');
  assert.equal(vGroup.layers.find(l => l.name === 'Photo').clipping, true);
  assert.equal(vGroup.layers.some(l => l.name === 'Hidden'), false);

  // Nested group child is vector too
  const vGrpLayer = vGroup.layers.find(l => l.name === 'SubGroup');
  assert.equal(vGrpLayer.layers[0].isVectorShape, true);

  // 2d. Editable text mode + organize=false (flat) + ignoreHidden=false
  postedToUi.length = 0;
  await figmaMock.ui.onmessage({
    type: 'export-psd',
    textMode: 'editable',
    organize: false,
    rasterVectorShapes: false,
    rasterizeGroup: false,
    rasterizeInstance: false,
    enableClip: true,
    ignoreHidden: false
  });
  const editableMsg = postedToUi.find(m => m.type === 'psd-exported');
  assert.ok(editableMsg);
  const eLayers = editableMsg.data[0].layers;
  const eText = eLayers.find(l => l.name === 'Title');
  assert.equal(eText.isText, true);
  assert.equal(eText.styleRuns.length, 2);
  assert.equal(eText.justification, 'center');
  assert.equal(eLayers.some(l => l.name === 'SubGroup'), false, 'organize=false flattens SubGroup');
  assert.ok(eLayers.find(l => l.name === 'GroupChild'), 'flattened GroupChild is promoted to top level');
  const eHidden = eLayers.find(l => l.name === 'Hidden');
  assert.ok(eHidden && eHidden.hidden === true, 'hidden layer kept with hidden=true when ignoreHidden=false');

  // 2e. Force raster mode (textMode='png', rasterVectorShapes=true, rasterizeGroup=true, rasterizeInstance=true)
  postedToUi.length = 0;
  await figmaMock.ui.onmessage({
    type: 'export-psd',
    textMode: 'png',
    organize: true,
    rasterVectorShapes: true,
    rasterizeGroup: true,
    rasterizeInstance: true,
    enableClip: true,
    ignoreHidden: true
  });
  const rasterMsg = postedToUi.find(m => m.type === 'psd-exported');
  assert.ok(rasterMsg);
  const rLayers = rasterMsg.data[0].layers;
  assert.equal(rLayers[0].isSolidColor, true, 'frame background uses raster isSolidColor when rasterVectorShapes=true');
  assert.equal(rLayers.find(l => l.name === 'Title').isRasterizedText, true);
  assert.ok(rLayers.find(l => l.name === 'GradCard').imageData, 'GradCard rasterized when rasterVectorShapes=true');
  assert.equal(rLayers.find(l => l.name === 'SubGroup').isRasterizedGroup, true);
  assert.equal(rLayers.find(l => l.name === 'ButtonInst').isRasterizedInstance, true);

  // 3. Frontend ui.html end-to-end PSD generation & ag-psd readPsd round-trip verification!
  const elements = {};
  for (const m of uiHtml.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements[m[1]] = { checked: /\bchecked\b/.test(m[0]), disabled: /\bdisabled\b/.test(m[0]), hidden: /\bhidden\b/.test(m[0]), textContent: '', className: '' };
  }
  elements['raster-scale'].value = '1';
  elements['native-image-masks'].value = 'separate';
  elements['text-mode'].value = 'vector'; // Default F2A option!
  elements['aep-version'].value = '26.0';
  elements['aep-duration'].value = '10';
  elements['aep-fps'].value = '30';

  const uiPosts = [];
  let downloadedName = null;
  let downloadedBlob = null;
  let revokedUrl = null;
  const blobStore = new Map();
  let urlSeq = 0;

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
    constructor(parts, opts) {
      this.parts = parts;
      this.type = opts && opts.type;
    }
  }

  const windowObj = {};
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
              downloadedName = this.download;
              downloadedBlob = blobStore.get(this.href);
            }
          };
        }
        throw new Error('Unexpected createElement: ' + tag);
      }
    },
    Image: MockImage,
    Blob: MockBlob,
    URL: {
      createObjectURL(blob) {
        const u = 'blob:mock-' + (++urlSeq);
        blobStore.set(u, blob);
        return u;
      },
      revokeObjectURL(u) { revokedUrl = u; }
    },
    WebSocket: function () { this.readyState = 0; this.send = () => {}; },
    fetch: () => Promise.reject(new Error('offline')),
    parent: { postMessage({ pluginMessage }) { uiPosts.push(pluginMessage); } },
    setTimeout() { return 1; },
    clearTimeout() {},
    Date, Math, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, RegExp, Date, JSON, Map, Set, Promise, Symbol,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, ArrayBuffer, DataView,
    TextEncoder, TextDecoder, isFinite, isNaN, parseInt, parseFloat
  });
  uiCtx.globalThis = uiCtx;

  const uiScript = uiHtml.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInContext(uiScript, uiCtx);

  assert.equal(elements['export-psd'].disabled, true);
  windowObj.onmessage({ data: { pluginMessage: { type: 'selection', count: 1, frameSelected: true } } });
  assert.equal(elements['export-psd'].disabled, false);

  elements['export-psd'].onclick();
  assert.equal(elements['export-psd'].disabled, true);
  const exportReq = uiPosts.find(m => m.type === 'export-psd');
  assert.ok(exportReq);
  assert.equal(exportReq.textMode, 'vector');
  assert.equal(exportReq.includeFont, false);
  assert.equal(exportReq.organize, true);
  assert.equal(exportReq.rasterVectorShapes, false);
  assert.equal(exportReq.enableClip, true);

  // Feed the vector export data (with compound text path, gradient+stroke, stroke-only line, folder clip mask, raster fallback)
  windowObj.onmessage({ data: { pluginMessage: { type: 'psd-exported', data: vectorExportMsg.data } } });
  for (let i = 0; i < 40 && !downloadedBlob; i++) {
    await new Promise(r => setTimeout(r, 15));
  }
  assert.ok(downloadedBlob, 'PSD Blob must be generated and downloaded');
  assert.equal(downloadedName, 'Hero_Banner_01.psd');
  assert.ok(revokedUrl && revokedUrl.startsWith('blob:mock-'));
  assert.equal(elements['export-psd'].disabled, false);
  assert.equal(elements['msg'].className.trim(), 'msg ok');

  const psdBytes = new Uint8Array(downloadedBlob.parts[0]);
  const signature = String.fromCharCode(psdBytes[0], psdBytes[1], psdBytes[2], psdBytes[3]);
  assert.equal(signature, '8BPS');

  // Round-trip parse the actual PSD binary with ag-psd readPsd!
  const readPsd = loadEmbeddedReadPsd();
  const parsed = readPsd(psdBytes, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
  assert.equal(parsed.width, 320);
  assert.equal(parsed.height, 400);
  assert.equal(parsed.children.length, 1);

  const parsedRoot = parsed.children[0];
  assert.equal(parsedRoot.name, 'Hero/Banner:01');
  assert.ok(parsedRoot.vectorMask && parsedRoot.vectorMask.paths.length === 1, 'root folder has vectorMask from clipsContent');

  const parsedBg = parsedRoot.children[0];
  assert.ok(parsedBg.vectorMask && parsedBg.vectorMask.paths.length === 1, 'frame background is a native PSD vector shape');
  assert.equal(parsedBg.vectorFill.type, 'color');
  assert.ok(Math.abs(parsedBg.fillOpacity - 0.9) < 0.02, 'fillOpacity preserved accurately');

  const parsedText = parsedRoot.children.find(l => l.name === 'Title');
  assert.ok(parsedText.vectorMask, 'outlined text has vectorMask');
  assert.equal(parsedText.vectorMask.paths.length, 2, 'compound glyph path keeps both outer contour and inner hole');
  assert.equal(parsedText.vectorMask.paths[0].operation, 'combine', 'outer contour starts path component');
  assert.equal(parsedText.vectorMask.paths[1].operation, undefined, 'inner hole stays inside same compound component (-1) so hole is punched');
  assert.equal(parsedText.vectorMask.paths[0].knots.length, 4);
  assert.equal(parsedText.vectorFill.type, 'color');
  assert.equal(parsedText.vectorStroke.strokeEnabled, true);

  const parsedGrad = parsedRoot.children.find(l => l.name === 'GradCard');
  assert.ok(parsedGrad.vectorMask, 'gradient card has vectorMask');
  assert.equal(parsedGrad.vectorFill.type, 'solid');
  assert.equal(parsedGrad.vectorFill.style, 'linear');
  assert.equal(parsedGrad.vectorFill.colorStops.length, 2);
  assert.equal(parsedGrad.vectorStroke.strokeEnabled, true);
  assert.equal(parsedGrad.vectorStroke.lineAlignment, 'inside');
  assert.equal(parsedGrad.vectorStroke.lineDashSet.length, 2);
  assert.ok(Math.abs(parsedGrad.opacity - 0.8) < 0.02, 'layer opacity 0.8 preserved accurately (not clamped to 1)');

  const parsedLine = parsedRoot.children.find(l => l.name === 'Divider');
  assert.ok(parsedLine.vectorMask && parsedLine.vectorMask.paths[0].open === true, 'line has open vector path');
  assert.equal(parsedLine.vectorStroke.strokeEnabled, true);
  assert.equal(parsedLine.vectorStroke.fillEnabled, false);

  // Also test psd-error unlocks button
  elements['export-psd'].onclick();
  assert.equal(elements['export-psd'].disabled, true);
  windowObj.onmessage({ data: { pluginMessage: { type: 'psd-error', message: '模拟失败' } } });
  assert.equal(elements['export-psd'].disabled, false);
  assert.equal(elements['msg'].className.trim(), 'msg err');

  console.log('psd-export vector + round-trip tests passed (' + psdBytes.byteLength + ' bytes valid 8BPS PSD)');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
