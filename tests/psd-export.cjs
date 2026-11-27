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
    async exportAsync() { return makeFakePngBytes(); },
    clone() {
      const c = makeNode(Object.assign({}, this, { parent: null, removed: false }));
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
  if (Array.isArray(node.children)) {
    node.appendChild = function (child) {
      child.parent = node;
      node.children.push(child);
    };
    for (const child of node.children) child.parent = node;
  }
  return node;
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
  await figmaMock.ui.onmessage({ type: 'export-psd', includeFont: false });
  assert.ok(postedToUi.some(m => m.type === 'psd-error'), 'empty selection must post psd-error');

  // 2b. Full frame hierarchy with text, shadow shape, mask, group, instance, hidden node, and blendMode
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
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
    getStyledTextSegments() {
      return [
        { characters: 'Hello', fontName: { family: 'MiSans', style: 'Bold' }, fontSize: 24, lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PIXELS', value: 1.2 }, textCase: 'UPPER', textDecoration: 'UNDERLINE', fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }] },
        { characters: '世界', fontName: { family: 'MiSans', style: 'Regular' }, fontSize: 20, lineHeight: { unit: 'PIXELS', value: 28 }, letterSpacing: { unit: 'PERCENT', value: 5 }, textCase: 'ORIGINAL', textDecoration: 'NONE', fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 0.5 }] }
      ];
    }
  });
  const shadowRect = makeNode({
    name: 'ShadowBox',
    type: 'RECTANGLE',
    x: 110, y: 140, width: 80, height: 60,
    blendMode: 'MULTIPLY',
    effects: [{ type: 'DROP_SHADOW', visible: true, offset: { x: 2, y: 4 }, radius: 6 }]
  });
  const maskBase = makeNode({ name: 'MaskShape', type: 'ELLIPSE', x: 110, y: 210, width: 50, height: 50, isMask: true });
  const maskedPhoto = makeNode({ name: 'Photo', type: 'RECTANGLE', x: 105, y: 205, width: 60, height: 60 });
  const nestedChild = makeNode({ name: 'GroupChild', type: 'VECTOR', x: 130, y: 270, width: 20, height: 20 });
  const subGroup = makeNode({ name: 'SubGroup', type: 'GROUP', x: 130, y: 270, width: 20, height: 20, children: [nestedChild] });
  const instChild = makeNode({ name: 'InstInner', type: 'RECTANGLE', x: 160, y: 270, width: 30, height: 30 });
  const instanceNode = makeNode({ name: 'ButtonInst', type: 'INSTANCE', x: 160, y: 270, width: 30, height: 30, children: [instChild] });
  const hiddenLayer = makeNode({ name: 'Hidden', type: 'RECTANGLE', x: 100, y: 60, width: 10, height: 10, visible: false });

  const rootFrame = makeNode({
    name: 'Hero/Banner:01',
    type: 'FRAME',
    x: 100, y: 60, width: 320, height: 400,
    cornerRadius: 16,
    fills: [{ type: 'SOLID', visible: true, color: { r: 0.1, g: 0.2, b: 0.3 }, opacity: 0.9 }],
    children: [titleText, shadowRect, maskBase, maskedPhoto, subGroup, instanceNode, hiddenLayer]
  });
  page.selection = [rootFrame];
  page.children = [rootFrame];

  // Export with editable text, non-rasterized group/instance, ignoreHidden: true
  postedToUi.length = 0;
  tempCreated.length = 0;
  await figmaMock.ui.onmessage({
    type: 'export-psd',
    includeFont: true,
    rasterizeGroup: false,
    rasterizeInstance: false,
    enableClip: true,
    ignoreHidden: true
  });

  const busyMsgs = postedToUi.filter(m => m.type === 'export-state').map(m => m.busy);
  assert.deepEqual(busyMsgs, [true, false], 'export-state must toggle true then false');
  assert.ok(postedToUi.some(m => m.type === 'psd-progress' && m.current === 1 && m.total === 1));
  const exportedMsg = postedToUi.find(m => m.type === 'psd-exported');
  assert.ok(exportedMsg, 'must post psd-exported');
  assert.equal(maskBase.isMask, true, 'isMask must be restored after export');
  assert.ok(tempCreated.length > 0 && tempCreated.every(n => n.removed), 'all temporary wrapper nodes must be cleaned up');

  const group0 = exportedMsg.data[0];
  assert.equal(group0.groupName, 'Hero/Banner:01');
  assert.equal(group0.width, 320);
  assert.equal(group0.height, 400);
  assert.equal(group0.blendMode, 'PASS_THROUGH', 'container with MULTIPLY child must be PASS_THROUGH');
  assert.equal(group0.layers[0].isSolidColor, true, 'frame SOLID fill becomes bottom solid color layer');
  assert.equal(group0.layers[0].cornerRadius, 16);

  const textLayer = group0.layers.find(l => l.name === 'Title');
  assert.equal(textLayer.isText, true);
  assert.equal(textLayer.styleRuns.length, 2);
  assert.equal(textLayer.justification, 'center');
  assert.equal(textLayer.strokeInfo.enabled, true);
  assert.equal(textLayer.left, 20);
  assert.equal(textLayer.top, 20);

  const photoLayer = group0.layers.find(l => l.name === 'Photo');
  assert.equal(photoLayer.clipping, true, 'sibling after mask must have clipping=true');
  assert.equal(group0.layers.some(l => l.name === 'Hidden'), false, 'hidden layer skipped when ignoreHidden=true');

  const grpLayer = group0.layers.find(l => l.name === 'SubGroup');
  assert.ok(Array.isArray(grpLayer.layers) && grpLayer.layers.length === 1, 'non-rasterized group preserves children');
  assert.equal(grpLayer.layers[0].left, 0, 'group child left is relative to group, avoiding double offset');

  const instLayer = group0.layers.find(l => l.name === 'ButtonInst');
  assert.ok(Array.isArray(instLayer.layers) && instLayer.layers.length === 1, 'non-rasterized instance preserves children');
  assert.equal(instLayer.layers[0].left, 0, 'instance child left is relative to instance, avoiding double offset');

  // Also test rasterized text/group/instance mode
  postedToUi.length = 0;
  await figmaMock.ui.onmessage({
    type: 'export-psd',
    includeFont: false,
    rasterizeGroup: true,
    rasterizeInstance: true,
    enableClip: true,
    ignoreHidden: false
  });
  const rasterMsg = postedToUi.find(m => m.type === 'psd-exported');
  assert.ok(rasterMsg);
  const rLayers = rasterMsg.data[0].layers;
  assert.equal(rLayers.find(l => l.name === 'Title').isRasterizedText, true);
  assert.equal(rLayers.find(l => l.name === 'SubGroup').isRasterizedGroup, true);
  assert.equal(rLayers.find(l => l.name === 'ButtonInst').isRasterizedInstance, true);
  assert.equal(rLayers.some(l => l.name === 'Hidden'), true, 'hidden layer included when ignoreHidden=false');

  // 3. Frontend ui.html end-to-end PSD generation & binary 8BPS verification
  const elements = {};
  for (const m of uiHtml.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements[m[1]] = { checked: /\bchecked\b/.test(m[0]), disabled: /\bdisabled\b/.test(m[0]), hidden: /\bhidden\b/.test(m[0]), textContent: '', className: '' };
  }
  elements['raster-scale'].value = '1';
  elements['native-image-masks'].value = 'separate';
  elements['text-mode'].value = 'editable';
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
    Date, Math, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, RegExp, JSON, Map, Set, Promise, Symbol,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, ArrayBuffer, DataView,
    TextEncoder, TextDecoder, isFinite, isNaN, parseInt, parseFloat
  });
  uiCtx.globalThis = uiCtx;

  const uiScript = uiHtml.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInContext(uiScript, uiCtx);

  // Disabled when nothing selected; enabled on selection even when AE is disconnected
  assert.equal(elements['export-psd'].disabled, true);
  windowObj.onmessage({ data: { pluginMessage: { type: 'selection', count: 1, frameSelected: true } } });
  assert.equal(elements['export-psd'].disabled, false, 'export-psd should be enabled offline when selection > 0');
  assert.equal(elements['ship'].disabled, true, 'ship stays disabled when AE disconnected');

  // Click export-psd
  elements['export-psd'].onclick();
  assert.equal(elements['export-psd'].disabled, true, 'export-psd disables while exporting');
  const exportReq = uiPosts.find(m => m.type === 'export-psd');
  assert.ok(exportReq, 'clicking export-psd posts export-psd message');
  assert.equal(exportReq.includeFont, true);
  assert.equal(exportReq.enableClip, true);
  assert.equal(exportReq.rasterizeGroup, false);
  assert.equal(exportReq.rasterizeInstance, false);
  assert.equal(exportReq.autoDetach, false);

  // Feed progress & real exported data (plus a maskInfo to exercise buildPsdLayerMask)
  windowObj.onmessage({ data: { pluginMessage: { type: 'psd-progress', current: 1, total: 1 } } });
  assert.ok(elements['msg'].textContent.includes('1/1'));

  const dataWithMask = JSON.parse(JSON.stringify(exportedMsg.data));
  dataWithMask[0].maskInfo = { imageData: Buffer.from(makeFakePngBytes()).toString('base64'), left: 0, top: 0, frameWidth: 16, frameHeight: 16 };
  windowObj.onmessage({ data: { pluginMessage: { type: 'psd-exported', data: dataWithMask } } });

  // Wait for async canvas + ag-psd build to finish
  for (let i = 0; i < 40 && !downloadedBlob; i++) {
    await new Promise(r => setTimeout(r, 15));
  }
  assert.ok(downloadedBlob, 'PSD Blob must be generated and downloaded');
  assert.equal(downloadedName, 'Hero_Banner_01.psd', 'filename sanitized from frame name');
  assert.ok(revokedUrl && revokedUrl.startsWith('blob:mock-'), 'ObjectURL must be revoked');
  assert.equal(elements['export-psd'].disabled, false, 'export-psd re-enabled after download');
  assert.equal(elements['msg'].className.trim(), 'msg ok');
  assert.ok(elements['msg'].textContent.includes('Hero_Banner_01.psd'));

  const psdBytes = new Uint8Array(downloadedBlob.parts[0]);
  const signature = String.fromCharCode(psdBytes[0], psdBytes[1], psdBytes[2], psdBytes[3]);
  assert.equal(signature, '8BPS', 'generated binary must have valid PSD 8BPS signature');
  assert.ok(psdBytes.byteLength > 500, 'generated PSD should contain layers and metadata, got ' + psdBytes.byteLength);

  // Also test psd-error unlocks button
  elements['export-psd'].onclick();
  assert.equal(elements['export-psd'].disabled, true);
  windowObj.onmessage({ data: { pluginMessage: { type: 'psd-error', message: '模拟失败' } } });
  assert.equal(elements['export-psd'].disabled, false);
  assert.equal(elements['msg'].className.trim(), 'msg err');
  assert.ok(elements['msg'].textContent.includes('模拟失败'));

  console.log('psd-export tests passed (generated ' + psdBytes.byteLength + ' bytes valid 8BPS PSD)');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
