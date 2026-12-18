'use strict';

// End-to-end regression suite for F2A MCP reliability, bug fixes, and high-throughput design ops:
// - Bug 1: set_corner_radius partial corners (figma.mixed Symbol) + postMessage structuredClone safety
// - Bug 2: a:0 alpha handling in create_frame / create_text / set_fill_color / set_stroke_color + padding:0 default
// - Bug 3: create_frame / create_text appendChild BEFORE layoutSizingHorizontal/Vertical (FILL works directly)
// - Bug 4: create_text awaits font load + characters assignment (non-empty characters & width) + fontFamily/fontStyle
// - Bug 5: mcpQueue self-healing after timeout, out-of-band ping, short ping timeout, /sessions live probe
// - P0-2: batch compact mode by default vs verbose:true
// - P1-3: declarative create_tree with upfront font load + atomic error cleanup
// - P1-4: clone_node overrides & includeChildren map
// - P2-5: get_node compact / depth / fields options
// - P2-6: batch upfront font preflight & cleanupOnError

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {once} = require('node:events');
const {connectPlugin, mcpClient, result} = require('./mcp.cjs');
const {start} = require('../mcp/relay.cjs');

const AVAILABLE_FONTS = new Set([
  'Inter::Regular',
  'Inter::Medium',
  'Inter::Semi Bold',
  'Inter::Bold',
  'Noto Sans SC::Regular',
  'Noto Sans SC::Medium',
  'Noto Sans SC::Semi Bold',
  'Noto Sans SC::Bold',
]);

function installRichFigmaMock({figma, nodes, page}) {
  let seq = 100;
  const loadedFonts = new Set();
  nodes.set(page.id, page);
  figma.editorType = 'figma';
  figma.mode = 'default';
  figma.apiVersion = '1.0.0';
  figma.getNodeByIdAsync = async id => nodes.get(id) || null;
  figma.loadFontAsync = async font => {
    // Asynchronous delay to expose any missing await (Bug 4).
    await new Promise(resolve => setTimeout(resolve, 10));
    const key = `${font.family}::${font.style}`;
    if (!AVAILABLE_FONTS.has(key)) {
      throw new Error(`Cannot load font "${font.family} ${font.style}"`);
    }
    loadedFonts.add(key);
  };

  function appendChild(child) {
    if (child.parent && child.parent.children) {
      const idx = child.parent.children.indexOf(child);
      if (idx >= 0) child.parent.children.splice(idx, 1);
    }
    child.parent = this;
    this.children.push(child);
  }

  function insertChild(index, child) {
    if (child.parent && child.parent.children) {
      const idx = child.parent.children.indexOf(child);
      if (idx >= 0) child.parent.children.splice(idx, 1);
    }
    const at = Math.max(0, Math.min(index, this.children.length));
    child.parent = this;
    this.children.splice(at, 0, child);
  }

  page.appendChild = appendChild;
  page.insertChild = insertChild;

  function makeNode(type, defaultName) {
    const n = {
      id: '3:' + (++seq),
      type,
      name: defaultName || type,
      visible: true,
      locked: false,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      opacity: 1,
      blendMode: type === 'FRAME' || type === 'GROUP' ? 'PASS_THROUGH' : 'NORMAL',
      fills: type === 'FRAME' ? [{type: 'SOLID', color: {r: 1, g: 1, b: 1}, opacity: 1, visible: true, blendMode: 'NORMAL', boundVariables: {}}] : [],
      strokes: [],
      strokeWeight: 1,
      strokeAlign: 'INSIDE',
      strokeCap: 'NONE',
      strokeJoin: 'MITER',
      dashPattern: [],
      effects: [],
      constraints: {horizontal: 'MIN', vertical: 'MIN'},
      boundVariables: {},
      absoluteTransform: [[1, 0, 0], [0, 1, 0]],
      relativeTransform: [[1, 0, 0], [0, 1, 0]],
      absoluteBoundingBox: {x: 0, y: 0, width: 100, height: 100},
      absoluteRenderBounds: {x: 0, y: 0, width: 100, height: 100},
      layoutAlign: 'INHERIT',
      layoutGrow: 0,
      layoutPositioning: 'AUTO',
      _lsh: 'FIXED',
      _lsv: 'FIXED',
      _tl: 0, _tr: 0, _br: 0, _bl: 0,
      parent: null,
      removed: false,
      resize(w, h) {
        this.width = w;
        this.height = h;
        this.absoluteBoundingBox = {x: this.x, y: this.y, width: w, height: h};
        this.absoluteRenderBounds = {x: this.x, y: this.y, width: w, height: h};
      },
      remove() {
        if (this.parent && this.parent.children) {
          const idx = this.parent.children.indexOf(this);
          if (idx >= 0) this.parent.children.splice(idx, 1);
        }
        this.parent = null;
        this.removed = true;
        nodes.delete(this.id);
        if (Array.isArray(this.children)) {
          for (const kid of this.children.slice()) kid.remove();
        }
      },
      clone() {
        const copy = makeNode(this.type, this.name);
        copy.x = this.x;
        copy.y = this.y;
        copy.width = this.width;
        copy.height = this.height;
        copy.visible = this.visible;
        copy.opacity = this.opacity;
        copy.fills = JSON.parse(JSON.stringify(this.fills || []));
        copy.strokes = JSON.parse(JSON.stringify(this.strokes || []));
        copy.strokeWeight = this.strokeWeight;
        copy._tl = this._tl; copy._tr = this._tr; copy._br = this._br; copy._bl = this._bl;
        if (this.type === 'FRAME') {
          copy.layoutMode = this.layoutMode;
          copy.layoutWrap = this.layoutWrap;
          copy.paddingTop = this.paddingTop;
          copy.paddingRight = this.paddingRight;
          copy.paddingBottom = this.paddingBottom;
          copy.paddingLeft = this.paddingLeft;
          copy.itemSpacing = this.itemSpacing;
          copy.primaryAxisAlignItems = this.primaryAxisAlignItems;
          copy.counterAxisAlignItems = this.counterAxisAlignItems;
          copy.clipsContent = this.clipsContent;
        }
        if (this.type === 'TEXT') {
          copy.fontName = {...this.fontName};
          copy.fontSize = this.fontSize;
          copy._characters = this._characters;
          copy.width = this.width;
          copy.height = this.height;
        }
        if (Array.isArray(this.children)) {
          for (const kid of this.children) copy.appendChild(kid.clone());
        }
        return copy;
      },
    };

    // Real Figma invariant: FILL can ONLY be set when attached to an auto-layout parent!
    Object.defineProperty(n, 'layoutSizingHorizontal', {
      enumerable: true,
      get() { return this._lsh; },
      set(val) {
        if (val === 'FILL' && (!this.parent || !this.parent.layoutMode || this.parent.layoutMode === 'NONE')) {
          throw new Error('in set_layoutSizingHorizontal: FILL can only be set on children of auto-layout frames');
        }
        if (val === 'HUG' && this.type === 'FRAME' && this.layoutMode === 'NONE') {
          throw new Error('in set_layoutSizingHorizontal: HUG can only be set on auto-layout frames');
        }
        this._lsh = val;
      },
    });
    Object.defineProperty(n, 'layoutSizingVertical', {
      enumerable: true,
      get() { return this._lsv; },
      set(val) {
        if (val === 'FILL' && (!this.parent || !this.parent.layoutMode || this.parent.layoutMode === 'NONE')) {
          throw new Error('in set_layoutSizingVertical: FILL can only be set on children of auto-layout frames');
        }
        if (val === 'HUG' && this.type === 'FRAME' && this.layoutMode === 'NONE') {
          throw new Error('in set_layoutSizingVertical: HUG can only be set on auto-layout frames');
        }
        this._lsv = val;
      },
    });

    // Real Figma cornerRadius behavior: returns figma.mixed (Symbol) when corners differ!
    if (type === 'FRAME' || type === 'RECTANGLE') {
      Object.defineProperties(n, {
        topLeftRadius: { enumerable: true, get() { return this._tl; }, set(v) { this._tl = v; } },
        topRightRadius: { enumerable: true, get() { return this._tr; }, set(v) { this._tr = v; } },
        bottomRightRadius: { enumerable: true, get() { return this._br; }, set(v) { this._br = v; } },
        bottomLeftRadius: { enumerable: true, get() { return this._bl; }, set(v) { this._bl = v; } },
        cornerRadius: {
          enumerable: true,
          get() {
            if (this._tl === this._tr && this._tr === this._br && this._br === this._bl) return this._tl;
            return figma.mixed;
          },
          set(v) {
            this._tl = this._tr = this._br = this._bl = v;
          },
        },
        cornerSmoothing: { enumerable: true, writable: true, value: 0 },
      });
    }

    if (type === 'FRAME' || type === 'GROUP') {
      n.children = [];
      n.appendChild = appendChild;
      n.insertChild = insertChild;
    }
    if (type === 'FRAME') {
      Object.assign(n, {
        layoutMode: 'NONE',
        layoutWrap: 'NO_WRAP',
        clipsContent: true,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        itemSpacing: 0,
        primaryAxisAlignItems: 'MIN',
        counterAxisAlignItems: 'MIN',
        primaryAxisSizingMode: 'FIXED',
        counterAxisSizingMode: 'FIXED',
        layoutGrids: [],
      });
    }
    if (type === 'TEXT') {
      n.width = 0;
      n.height = 0;
      n.fontName = {family: 'Inter', style: 'Regular'};
      n.fontSize = 12;
      n.lineHeight = {unit: 'AUTO'};
      n.letterSpacing = {unit: 'PIXELS', value: 0};
      n.textAlignHorizontal = 'LEFT';
      n.textAlignVertical = 'TOP';
      n.textAutoResize = 'WIDTH_AND_HEIGHT';
      n.textCase = 'ORIGINAL';
      n.textDecoration = 'NONE';
      n.textTruncation = 'DISABLED';
      n.maxLines = null;
      n._characters = '';
      Object.defineProperty(n, 'characters', {
        enumerable: true,
        get() { return this._characters; },
        set(val) {
          const key = `${this.fontName.family}::${this.fontName.style}`;
          if (!loadedFonts.has(key)) {
            throw new Error(`Cannot write to node with unloaded font "${key}"`);
          }
          this._characters = String(val);
          this.width = this._characters.length * (this.fontSize * 0.6);
          this.height = this.fontSize * 1.2;
          this.absoluteBoundingBox = {x: this.x, y: this.y, width: this.width, height: this.height};
        },
      });
    }

    nodes.set(n.id, n);
    page.appendChild(n);
    return n;
  }

  figma.createFrame = () => makeNode('FRAME', 'Frame');
  figma.createRectangle = () => makeNode('RECTANGLE', 'Rectangle');
  figma.createEllipse = () => makeNode('ELLIPSE', 'Ellipse');
  figma.createText = () => makeNode('TEXT', 'Text');
  figma.group = (list, parent) => {
    const g = makeNode('GROUP', 'Group');
    for (const item of list) g.appendChild(item);
    parent.appendChild(g);
    return g;
  };
}

async function check() {
  const relay = start({port: 0, commandTimeout: 400, pingTimeout: 120, probeTimeout: 150, heartbeatInterval: 0});
  await once(relay.server, 'listening');
  const port = relay.server.address().port;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-reliability-'));
  let plugin, client;

  try {
    await require('../scripts/package-aep-service.cjs').copyMcp(temp);
    client = mcpClient(path.join(temp, 'mcp/server.cjs'), port);
    await client.init();

    plugin = await connectPlugin(port, 'Reliability Doc', installRichFigmaMock);
    // Enforce Figma's real structuredClone barrier on postMessage so any Symbol leak throws immediately!
    const rawPostMessage = plugin.figma.ui.postMessage;
    plugin.figma.ui.postMessage = message => {
      structuredClone(message);
      return rawPostMessage(message);
    };

    const callJson = async (name, args = {}) => {
      const text = result(await client.tool(name, args));
      return JSON.parse(text);
    };

    // --- Bug 1: set_corner_radius partial corners (figma.mixed Symbol) must NOT crash postMessage ---
    const radiusBatch = await callJson('batch', {
      ops: [
        {tool: 'create_frame', params: {x: 0, y: 0, width: 200, height: 100, name: '圆角卡片'}},
        {tool: 'set_corner_radius', params: {nodeId: '$0', radius: 6, corners: [true, true, false, false]}},
      ],
      verbose: true,
    });
    assert.equal(radiusBatch.ok, true);
    assert.equal(radiusBatch.results[1].result.cornerRadius, 'mixed');
    assert.equal(radiusBatch.results[1].result.topLeftRadius, 6);
    assert.equal(radiusBatch.results[1].result.topRightRadius, 6);
    assert.equal(radiusBatch.results[1].result.bottomRightRadius, 0);
    assert.equal(radiusBatch.results[1].result.bottomLeftRadius, 0);

    // Defensive postMessage Symbol sanitization even if an arbitrary handler returns a Symbol.
    const savedExec = plugin.main.F2AMCP.execute;
    plugin.main.F2AMCP.execute = async () => ({mixedVal: plugin.figma.mixed, extraSym: Symbol('extra')});
    const symDirect = await fetch(`http://127.0.0.1:${port}/command`, {
      method: 'POST',
      body: JSON.stringify({sessionId: (await callJson('get_f2a_status')).sessions[0].id, command: 'get_selection', params: {}}),
    }).then(r => r.json());
    plugin.main.F2AMCP.execute = savedExec;
    assert.deepEqual(symDirect.result, {mixedVal: 'mixed', extraSym: 'Symbol(extra)'});

    // --- Bug 2 + Bug 3: create_frame a:0 transparency, padding:0 default, FILL sizing after appendChild ---
    const layoutBatch = await callJson('batch', {
      ops: [
        {
          tool: 'create_frame',
          params: {
            name: '外层自动布局',
            width: 320,
            height: 200,
            layoutMode: 'VERTICAL',
            itemSpacing: 8,
            fillColor: {r: 0, g: 0, b: 0, a: 0},
          },
        },
        {
          tool: 'create_frame',
          params: {
            name: '填满子框',
            parentId: '$0',
            layoutMode: 'HORIZONTAL',
            layoutSizingHorizontal: 'FILL',
            layoutSizingVertical: 'HUG',
            fills: [],
            cornerRadius: [4, 4, 0, 0],
          },
        },
        {
          tool: 'create_frame',
          params: {
            name: '普通子框也能FILL',
            parentId: '$0',
            width: 100,
            height: 32,
            layoutMode: 'NONE',
            layoutSizingHorizontal: 'FILL',
            fillColor: null,
          },
        },
        {
          tool: 'set_fill_color',
          params: {nodeId: '$2', r: 0.2, g: 0.4, b: 0.6, a: 0},
        },
        {
          tool: 'set_stroke_color',
          params: {nodeId: '$2', r: 1, g: 1, b: 1, a: 0, weight: 0},
        },
      ],
    });
    assert.equal(layoutBatch.ok, true);
    const outerFrame = plugin.nodes.get(layoutBatch.results[0].id);
    const fillChild = plugin.nodes.get(layoutBatch.results[1].id);
    const plainFillChild = plugin.nodes.get(layoutBatch.results[2].id);
    assert.equal(outerFrame.fills.length, 0, 'a:0 on create_frame produces transparent frame (fills:[]), not solid black');
    assert.equal(outerFrame.paddingTop, 0, 'create_frame auto-layout padding defaults to 0, not 10');
    assert.equal(outerFrame.paddingRight, 0);
    assert.equal(outerFrame.paddingBottom, 0);
    assert.equal(outerFrame.paddingLeft, 0);
    assert.equal(fillChild.parent, outerFrame);
    assert.equal(fillChild.layoutSizingHorizontal, 'FILL', 'FILL succeeds because appendChild happens before layoutSizing');
    assert.equal(fillChild.layoutSizingVertical, 'HUG');
    assert.equal(fillChild.fills.length, 0);
    assert.equal(fillChild.topLeftRadius, 4);
    assert.equal(fillChild.bottomLeftRadius, 0);
    assert.equal(plainFillChild.layoutSizingHorizontal, 'FILL', 'layoutSizingHorizontal applies even when child layoutMode is NONE');
    assert.equal(plainFillChild.fills[0].opacity, 0, 'set_fill_color preserves a:0');
    assert.equal(plainFillChild.strokes[0].opacity, 0, 'set_stroke_color preserves a:0');
    assert.equal(plainFillChild.strokeWeight, 0, 'set_stroke_color preserves weight:0');

    // Standalone MCP tool wrapper for set_fill_color/set_stroke_color also preserves a:0.
    result(await client.tool('set_fill_color', {nodeId: plainFillChild.id, r: 1, g: 0, b: 0, a: 0}));
    assert.equal(plainFillChild.fills[0].opacity, 0);

    // Invalid parentId must not leave orphaned frames on the page.
    const pageCountBefore = plugin.figma.currentPage.children.length;
    const badParent = await client.tool('create_frame', {name: 'Orphan', parentId: 'missing:999'});
    assert.equal(badParent.isError, true);
    assert.equal(plugin.figma.currentPage.children.length, pageCountBefore);

    // --- Bug 4: create_text awaits font load + characters, supports fontFamily/fontStyle/color/a:0 ---
    const textBatch = await callJson('batch', {
      ops: [
        {
          tool: 'create_text',
          params: {
            parentId: outerFrame.id,
            text: '皮肤',
            fontFamily: 'Noto Sans SC',
            fontStyle: 'SemiBold', // tests space alias -> 'Semi Bold'
            fontSize: 13.5,
            fontColor: {r: 1, g: 1, b: 1, a: 0},
            layoutSizingHorizontal: 'FILL',
          },
        },
      ],
      verbose: true,
    });
    assert.equal(textBatch.ok, true);
    const createdTextResult = textBatch.results[0].result;
    assert.equal(createdTextResult.characters, '皮肤', 'create_text returns written characters, never empty string');
    assert.ok(createdTextResult.width > 0, 'create_text returns measured width > 0');
    assert.equal(createdTextResult.fontSize, 13.5, 'fractional fontSize preserved');
    assert.deepEqual(createdTextResult.fontName, {family: 'Noto Sans SC', style: 'Semi Bold'});
    assert.equal(createdTextResult.fills[0].opacity, 0, 'create_text preserves fontColor a:0');
    assert.equal(plugin.nodes.get(createdTextResult.id).layoutSizingHorizontal, 'FILL');

    // --- P0-2: batch compact mode dramatically shrinks payload size ---
    const compactOps = [];
    for (let i = 0; i < 20; i++) {
      compactOps.push({tool: 'create_frame', params: {parentId: outerFrame.id, name: '行_' + i, width: 200, height: 28, fillColor: '#222222'}});
    }
    const compactText = result(await client.tool('batch', {ops: compactOps}));
    const verboseText = result(await client.tool('batch', {ops: compactOps, verbose: true}));
    assert.ok(compactText.length < verboseText.length * 0.45,
      `compact batch (${compactText.length}B) must be much smaller than verbose (${verboseText.length}B)`);
    const compactParsed = JSON.parse(compactText);
    assert.equal(compactParsed.results[0].result, undefined);
    assert.ok(compactParsed.results[0].id);
    assert.equal(compactParsed.results[0].name, '行_0');

    // --- P1-3: create_tree declarative nested build + upfront font check + atomic cleanup ---
    const treeRes = await callJson('create_tree', {
      tree: {
        type: 'FRAME',
        name: '属性行模板',
        ref: 'row',
        width: 280,
        height: 32,
        layoutMode: 'HORIZONTAL',
        padding: [4, 12],
        itemSpacing: 8,
        counterAxisAlignItems: 'CENTER',
        cornerRadius: 6,
        children: [
          {
            type: 'TEXT',
            name: '标签',
            ref: 'label',
            text: '缩放',
            fontFamily: 'Noto Sans SC',
            fontStyle: 'Regular',
            fontSize: 12,
            color: '#CCCCCC',
          },
          {
            type: 'FRAME',
            name: '值框',
            layoutMode: 'HORIZONTAL',
            layoutSizingHorizontal: 'FILL',
            layoutSizingVertical: 'HUG',
            padding: [4, 8],
            fillColor: '#2A2A2A',
            cornerRadius: [4, 4, 4, 4],
            children: [
              {
                type: 'TEXT',
                name: '数值',
                ref: 'value',
                text: '100.0 %',
                fontFamily: 'Noto Sans SC',
                fontStyle: 'Medium',
                fontSize: 12,
                color: '#FFFFFF',
              },
            ],
          },
          {
            type: 'ELLIPSE',
            name: '状态点',
            width: 8,
            height: 8,
            fillColor: '#00FF88',
          },
        ],
      },
      includeMap: true,
    });
    assert.equal(treeRes.ok, true);
    assert.equal(treeRes.count, 5);
    assert.equal(treeRes.refs.row, treeRes.id);
    assert.equal(treeRes.nodes.length, 5);
    const rowTemplate = plugin.nodes.get(treeRes.id);
    assert.equal(rowTemplate.fills.length, 0, 'create_tree FRAME defaults to transparent fills:[]');
    assert.equal(rowTemplate.paddingTop, 4);
    assert.equal(rowTemplate.paddingRight, 12);
    assert.equal(plugin.nodes.get(treeRes.refs.label).characters, '缩放');
    assert.equal(plugin.nodes.get(treeRes.refs.value).characters, '100.0 %');

    // create_tree with missing font fails upfront with ZERO nodes created.
    const countBeforeBadTree = plugin.figma.currentPage.children.length;
    const badFontTree = await client.tool('create_tree', {
      tree: {
        type: 'FRAME',
        name: '不应残留',
        children: [{type: 'TEXT', text: '坏字体', fontFamily: 'NonExistent Font', fontStyle: 'UltraHeavy'}],
      },
    });
    assert.equal(badFontTree.isError, true);
    assert.equal(plugin.figma.currentPage.children.length, countBeforeBadTree, 'failed create_tree font check leaves zero nodes');

    // create_tree runtime failure mid-tree atomically cleans up root!
    const badRuntimeTree = await client.tool('create_tree', {
      tree: {
        type: 'FRAME',
        name: '中途失败根',
        layoutMode: 'NONE',
        children: [
          {type: 'RECTANGLE', name: '子1', width: 10, height: 10},
          {type: 'FRAME', name: '非法FILL', layoutSizingHorizontal: 'FILL'},
        ],
      },
    });
    assert.equal(badRuntimeTree.isError, true);
    assert.equal(plugin.figma.currentPage.children.length, countBeforeBadTree, 'failed create_tree atomically removes root');

    // --- P1-4: clone_node with overrides & includeChildren ---
    const cloned = await callJson('clone_node', {
      nodeId: rowTemplate.id,
      name: '播放速率行',
      y: 40,
      includeChildren: true,
      overrides: {
        '标签': '播放速率',
        '值框/数值': {text: '125.0 %', color: '#00CCFF'},
        '状态点': {visible: false, opacity: 0.5},
        '不存在的节点': 'ignored',
      },
    });
    assert.equal(cloned.name, '播放速率行');
    assert.equal(cloned.appliedOverrides, 3);
    assert.deepEqual(cloned.unmatchedOverrides, ['不存在的节点']);
    assert.ok(cloned.children['标签'] && cloned.children['数值'] && cloned.children['状态点']);
    assert.equal(plugin.nodes.get(cloned.children['标签']).characters, '播放速率');
    assert.equal(plugin.nodes.get(cloned.children['数值']).characters, '125.0 %');
    assert.equal(plugin.nodes.get(cloned.children['状态点']).visible, false);
    assert.equal(plugin.nodes.get(cloned.children['状态点']).opacity, 0.5);
    // Original template untouched!
    assert.equal(plugin.nodes.get(treeRes.refs.label).characters, '缩放');

    // --- P2-5: get_node compact / depth / fields ---
    const fullNode = await callJson('get_node', {nodeId: rowTemplate.id});
    const compactNode = await callJson('get_node', {nodeId: rowTemplate.id, compact: true});
    const depth0Node = await callJson('get_node', {nodeId: rowTemplate.id, compact: true, depth: 0});
    const pickedNode = await callJson('get_node', {nodeId: rowTemplate.id, compact: true, fields: ['width', 'layout', 'characters']});
    assert.ok(JSON.stringify(compactNode).length < JSON.stringify(fullNode).length, 'compact get_node is smaller than full');
    assert.equal(compactNode.node.fills, undefined, 'compact mode omits fills');
    assert.equal(compactNode.node.layout.mode, 'HORIZONTAL', 'compact mode keeps layout');
    assert.equal(compactNode.node.children[0].characters, '缩放', 'compact mode keeps text characters');
    assert.equal(depth0Node.node.children, undefined);
    assert.equal(depth0Node.node.truncated, true);
    assert.equal(depth0Node.node.childCount, 3);
    assert.equal(pickedNode.node.x, undefined, 'fields projection excludes unrequested fields');
    assert.equal(pickedNode.node.width, 280);
    assert.equal(pickedNode.node.children[0].characters, '缩放');

    // --- P2-6: batch upfront font preflight & cleanupOnError ---
    const pageCountBeforePreflight = plugin.figma.currentPage.children.length;
    const preflightFail = await callJson('batch', {
      ops: [
        {tool: 'create_frame', params: {name: '不应创建的框', width: 50, height: 50}},
        {tool: 'create_text', params: {parentId: '$0', text: '不存在字重', fontFamily: 'Noto Sans SC', fontStyle: 'BlackItalic'}},
      ],
    });
    assert.equal(preflightFail.ok, false);
    assert.equal(preflightFail.preflightFailed, true);
    assert.equal(preflightFail.applied, 0);
    assert.equal(preflightFail.failedIndex, 1);
    assert.equal(preflightFail.rolledBack, true);
    assert.equal(plugin.figma.currentPage.children.length, pageCountBeforePreflight, 'font preflight fails before any node is created');

    // cleanupOnError removes newly created scene nodes when a later op fails.
    const cleanupRes = await callJson('batch', {
      ops: [
        {tool: 'create_frame', params: {name: '临时框1', width: 50, height: 50}},
        {tool: 'create_rectangle', params: {parentId: '$0', name: '临时矩1', width: 20, height: 20}},
        {tool: 'delete_node', params: {nodeId: 'missing:777'}},
      ],
      cleanupOnError: true,
    });
    assert.equal(cleanupRes.ok, false);
    assert.equal(cleanupRes.failedIndex, 2);
    assert.equal(cleanupRes.rolledBack, true);
    assert.equal(cleanupRes.cleanedUp.length, 2);
    assert.equal(plugin.figma.currentPage.children.length, pageCountBeforePreflight, 'cleanupOnError removes all newly created nodes');

    // --- Bug 5: Channel self-healing after hung command, out-of-band ping, short pingTimeout, /sessions probe ---
    const statusOk = await callJson('get_f2a_status');
    assert.equal(statusOk.sessions[0].responsive, true);
    assert.equal(statusOk.sessions[0].busy, false);

    // 1. Out-of-band ping responds immediately while a slow command is running!
    let releaseSlow;
    const origExecute = plugin.main.F2AMCP.execute;
    plugin.main.F2AMCP.execute = (cmd, params) => {
      if (cmd === 'get_selection') return new Promise(resolve => { releaseSlow = () => resolve({selectionCount: 0, selection: []}); });
      return origExecute(cmd, params);
    };
    const slowPromise = client.tool('get_selection');
    await new Promise(resolve => setTimeout(resolve, 30));
    const pingWhileBusy = await callJson('ping');
    assert.equal(pingWhileBusy.busy, true, 'out-of-band ping succeeds immediately while queue is busy');
    assert.equal(pingWhileBusy.activeCommand, 'get_selection');
    const statusWhileBusy = await callJson('get_f2a_status');
    assert.equal(statusWhileBusy.sessions[0].responsive, true);
    assert.equal(statusWhileBusy.sessions[0].busy, true);
    releaseSlow();
    result(await slowPromise);

    // 2. Hung command times out -> relay sends cancel -> mcpQueue self-heals so the NEXT command succeeds!
    let shouldHang = true;
    plugin.main.F2AMCP.execute = (cmd, params) => {
      if (cmd === 'get_selection' && shouldHang) return new Promise(() => {});
      return origExecute(cmd, params);
    };
    const hungReply = await client.tool('get_selection');
    assert.match(hungReply.content[0].text, /超时/);
    shouldHang = false;
    plugin.main.F2AMCP.execute = origExecute;
    // Allow cancel message to process and immediately run the next command — MUST NOT cascade timeout!
    const recovered = await callJson('get_selection');
    assert.equal(recovered.selectionCount, 0, 'mcpQueue recovers immediately after a timed-out hung command');

    // 3. Short ping timeout: hung ping fails in ~pingTimeout (120ms), NOT commandTimeout (400ms)!
    plugin.main.F2AMCP.execute = (cmd, params) => {
      if (cmd === 'ping') return new Promise(() => {});
      return origExecute(cmd, params);
    };
    const t0 = Date.now();
    const hungPing = await client.tool('ping');
    const pingElapsed = Date.now() - t0;
    plugin.main.F2AMCP.execute = origExecute;
    assert.equal(hungPing.isError, true);
    assert.match(hungPing.content[0].text, /超时/);
    assert.ok(pingElapsed < 350, `ping timed out in ${pingElapsed}ms (expected < 350ms using short pingTimeout)`);

    // 4. Live probe detects unresponsive plugin main thread instead of fake online!
    const origOnMsg = plugin.figma.ui.onmessage;
    plugin.figma.ui.onmessage = msg => {
      if (msg && msg.type === 'mcp-probe') return; // simulate frozen plugin main thread
      return origOnMsg(msg);
    };
    const frozenStatus = await callJson('get_f2a_status');
    plugin.figma.ui.onmessage = origOnMsg;
    assert.equal(frozenStatus.sessions[0].responsive, false, 'get_f2a_status reports responsive:false when plugin stops answering probes');

    console.log('PASS: Bugs 1-5 + P0/P1/P2 (mixed cornerRadius postMessage safety, a:0 alpha, padding:0, appendChild-before-FILL, awaited create_text + fontFamily/fontStyle, compact batch + font preflight + cleanupOnError, declarative create_tree, clone_node overrides, get_node compact/depth/fields, mcpQueue self-healing + out-of-band ping + live probe)');
  } finally {
    if (client) await client.close();
    if (plugin) await plugin.close();
    relay.server.closeAllConnections();
    await new Promise(resolve => relay.server.close(resolve));
    await fs.rm(temp, {recursive: true, force: true});
  }
}

check().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
