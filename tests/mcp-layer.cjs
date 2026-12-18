'use strict';

// Layer commands are F2A's own additions to the embedded MCP block (mcp/src/layer-commands.js),
// dispatched ahead of the upstream handleCommand. This check runs the real figma-plugin/code.js in
// a VM against a fake Figma document, so it exercises the generated bundle rather than the source
// file: grouping requires one shared parent, ungrouping promotes children in place, reparenting
// keeps absolute positions, z-order lands where the index says, and a batch stops on the failing op
// while reporting what already applied.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../figma-plugin/code.js'), 'utf8');
let sequence = 0;
let autoNames = 0;
let trackNode = null;

const identity = () => [[1, 0, 0], [0, 1, 0]];

// Results and children arrays are created inside the plugin's realm, so deepEqual (which compares
// prototypes) needs a copy made in this realm first.
const hostIds = list => Array.from(list, item => (typeof item === 'string' ? item : item && item.id));

const composeTransform = (a, b) => [
  [a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1], a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2]],
  [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1], a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2]]
];

class FakeNode {
  constructor(type, name, extra = {}) {
    this.id = 'n' + (++sequence);
    this.type = type;
    this.name = name || type;
    this.children = [];
    this.parent = null;
    this.visible = true;
    this.locked = false;
    this.opacity = 1;
    this.blendMode = type === 'FRAME' || type === 'GROUP' ? 'PASS_THROUGH' : 'NORMAL';
    this.fills = [];
    this.strokes = [];
    this.effects = [];
    this.layoutMode = 'NONE';
    this.x = 0;
    this.y = 0;
    this.width = 100;
    this.height = 60;
    this._linear = [[1, 0], [0, 1]];
    if (type === 'FRAME' || type === 'COMPONENT' || type === 'INSTANCE') this.clipsContent = true;
    Object.assign(this, extra);
  }
  get relativeTransform() {
    return [
      [this._linear[0][0], this._linear[0][1], this.x || 0],
      [this._linear[1][0], this._linear[1][1], this.y || 0]
    ];
  }
  set relativeTransform(m) {
    this._linear = [[m[0][0], m[0][1]], [m[1][0], m[1][1]]];
    this.x = m[0][2];
    this.y = m[1][2];
  }
  // Compose full 2x3 affine transforms up to the page (skipping GROUP nodes, matching Figma).
  get absoluteTransform() {
    let parent = this.parent;
    while (parent && parent.type === 'GROUP') parent = parent.parent;
    const base = parent && parent.type !== 'PAGE' ? parent.absoluteTransform : identity();
    return composeTransform(base, this.relativeTransform);
  }
  resize(width, height) {
    this.width = width;
    this.height = height;
  }
  insertChild(index, child) {
    if (child.parent) {
      const siblings = child.parent.children;
      const current = siblings.indexOf(child);
      if (current >= 0) siblings.splice(current, 1);
    }
    const at = Math.max(0, Math.min(index, this.children.length));
    this.children.splice(at, 0, child);
    child.parent = this;
  }
  appendChild(child) {
    this.insertChild(this.children.length, child);
  }
  remove() {
    if (this.parent) {
      const siblings = this.parent.children;
      siblings.splice(siblings.indexOf(this), 1);
    }
    this.parent = null;
    this.removed = true;
  }
  // Figma's detachInstance() swaps the instance for a frame in place, keeps the position and hands
  // the children over; the instance id disappears and the frame gets a new one.
  detachInstance() {
    if (this.type !== 'INSTANCE') throw new Error('Only instances can be detached');
    if (this.parent && this.parent.type === 'INSTANCE') throw new Error('Cannot detach an instance inside an instance');
    const frame = new FakeNode('FRAME', this.name, {x: this.x, y: this.y, width: this.width, height: this.height});
    const parent = this.parent;
    if (parent) {
      const at = parent.children.indexOf(this);
      parent.insertChild(at, frame);
      for (const child of this.children.slice()) frame.appendChild(child);
      this.remove();
    }
    if (trackNode) trackNode(frame);
    return frame;
  }
}

class FakePage extends FakeNode {
  constructor(name) {
    super('PAGE', name, {selection: []});
  }
}

function harness() {
  const page = new FakePage('Layer page');
  const nodes = new Map([[page.id, page]]);
  const track = node => {
    nodes.set(node.id, node);
    return node;
  };
  trackNode = track;
  page.appendChild = function (child) {
    FakeNode.prototype.appendChild.call(this, child);
    track(child);
  };
  const figma = {
    root: {name: 'F2A layer test', children: [page]},
    fileKey: 'layer-test-key',
    currentPage: page,
    mixed: Symbol('mixed'),
    showUI() {},
    on() {},
    notify() {},
    commitUndo() {},
    getNodeByIdAsync(id) {
      return Promise.resolve(nodes.get(id) || null);
    },
    createFrame() {
      return track(new FakeNode('FRAME', 'Frame ' + (++autoNames)));
    },
    createRectangle() {
      return track(new FakeNode('RECTANGLE', 'Rectangle ' + (++autoNames)));
    },
    group(list, parent, index) {
      for (const node of list) {
        if (node.parent !== parent) throw new Error('Nodes must have the same parent to be grouped');
      }
      const group = track(new FakeNode('GROUP', 'Group ' + (++autoNames)));
      for (const node of list.slice()) group.appendChild(node);
      // Match Figma: when index is omitted, the new group lands at the top of parent.children.
      const at = typeof index === 'number' ? index : parent.children.length;
      parent.insertChild(at, group);
      return group;
    },
    ungroup(node) {
      if (node.type !== 'GROUP') throw new Error('Only groups can be ungrouped');
      const parent = node.parent;
      const at = parent.children.indexOf(node);
      const children = node.children.slice();
      for (let index = children.length - 1; index >= 0; index--) parent.insertChild(at, children[index]);
      node.remove();
      return children;
    }
  };
  const messages = [];
  figma.ui = {postMessage(message) { messages.push(message); }};
  const context = vm.createContext({
    figma,
    __html__: '',
    console: {log() {}, info() {}, debug() {}, warn() {}, error() {}},
    setTimeout,
    clearTimeout
  });
  vm.runInContext(source, context);
  const execute = (command, params) => context.F2AMCP.execute(command, params || {});
  const byName = name => {
    const stack = [page];
    while (stack.length) {
      const node = stack.pop();
      if (node.name === name) return node;
      for (const child of node.children) stack.push(child);
    }
    throw new Error('No node named ' + name);
  };
  const isWrite = command => context.F2AMCP.isWrite(command);
  return {page, figma, nodes, messages, execute, isWrite, byName};
}

async function check() {
  const f = harness();
  const add = (type, name, parent, x = 0, y = 0) => {
    const node = new FakeNode(type, name, {x, y});
    (parent || f.page).appendChild(node);
    f.nodes.set(node.id, node);
    return node;
  };

  // --- group_nodes -------------------------------------------------------------------------
  const badge = add('RECTANGLE', 'badge', null, 20, 20);
  const label = add('TEXT', 'label', null, 30, 30);
  const grouped = await f.execute('group_nodes', {nodeIds: [badge.id, label.id], name: '状态/徽标'});
  assert.equal(grouped.ok, true);
  assert.equal(grouped.type, 'GROUP');
  assert.equal(grouped.name, '状态/徽标');
  assert.equal(grouped.grouped.length, 2);
  const group = f.nodes.get(grouped.nodeId);
  assert.equal(f.byName('状态/徽标'), group);
  assert.deepEqual(hostIds(group.children), [badge.id, label.id]);
  assert.equal(group.parent, f.page);
  // A group never clips: that is the whole reason it is preferred over a frame wrapper.
  assert.equal('clipsContent' in group, false);

  // Siblings are a hard requirement; the error names the offender instead of failing silently.
  const other = add('RECTANGLE', 'elsewhere', add('FRAME', 'other parent', null, 400, 0), 5, 5);
  await assert.rejects(f.execute('group_nodes', {nodeIds: [badge.id, other.id]}), /different parent/);
  await assert.rejects(f.execute('group_nodes', {nodeIds: []}), /non-empty/);
  assert.equal(f.page.children.includes(badge), false);

  // Grouping middle siblings preserves their original z-order instead of jumping above top siblings.
  const zHost = add('FRAME', 'z-host', null, 1500, 0);
  const zBottom = add('RECTANGLE', '底层', zHost, 0, 0);
  const zMid1 = add('RECTANGLE', '中层1', zHost, 10, 10);
  const zMid2 = add('RECTANGLE', '中层2', zHost, 20, 20);
  const zTop = add('RECTANGLE', '顶层', zHost, 30, 30);
  const midGrouped = await f.execute('group_nodes', {nodeIds: [zMid2.id, zMid1.id], name: '中层组'});
  assert.equal(midGrouped.index, 1);
  assert.deepEqual(hostIds(zHost.children), [zBottom.id, midGrouped.nodeId, zTop.id]);
  assert.deepEqual(hostIds(f.nodes.get(midGrouped.nodeId).children), [zMid1.id, zMid2.id]);
  // Explicit index overrides default stacking position.
  const explicitGroup = await f.execute('group_nodes', {nodeIds: [zTop.id], name: '置底组', index: 0});
  assert.equal(explicitGroup.index, 0);
  assert.deepEqual(hostIds(zHost.children), [explicitGroup.nodeId, zBottom.id, midGrouped.nodeId]);

  // --- ungroup_nodes -----------------------------------------------------------------------
  const ungrouped = await f.execute('ungroup_nodes', {nodeIds: [grouped.nodeId]});
  assert.deepEqual(hostIds(ungrouped.affected).sort(), [badge.id, label.id].sort());
  assert.equal(ungrouped.skipped.length, 0);
  assert.equal(f.nodes.get(grouped.nodeId).removed, true);
  assert.equal(badge.parent, f.page);
  // Children are promoted back where the group sat, in their original order.
  assert.deepEqual(hostIds(f.page.children).slice(0, 2), [badge.id, label.id]);
  // A non-group is reported, not thrown, so a mixed list still tidies what it can.
  const skipped = await f.execute('ungroup_nodes', {nodeIds: [badge.id]});
  assert.deepEqual(hostIds(skipped.affected), []);
  assert.equal(skipped.skipped[0].reason, 'not a group');

  // --- reorder_nodes -----------------------------------------------------------------------
  const order = add('FRAME', 'order', null, 2000, 0);
  const a = add('RECTANGLE', 'a', order, 10, 20);
  const b = add('RECTANGLE', 'b', order, 30, 40);
  const c = add('RECTANGLE', 'c', order, 50, 60);
  const bottom = await f.execute('reorder_nodes', {nodeIds: [a.id], index: 0});
  assert.deepEqual(hostIds(order.children), [a.id, b.id, c.id]);
  assert.equal(bottom.moved[0].index, 0);
  // An index past the end appends: that is how a layer comes to the top without counting children.
  const top = await f.execute('reorder_nodes', {nodeIds: [a.id], index: 99});
  assert.equal(top.moved[0].index, order.children.length - 1);
  assert.deepEqual(hostIds(order.children), [b.id, c.id, a.id]);
  // Several ids keep their given order in one call.
  await f.execute('reorder_nodes', {nodeIds: [a.id, b.id], index: 0});
  assert.deepEqual(hostIds(order.children), [a.id, b.id, c.id]);
  await assert.rejects(f.execute('reorder_nodes', {nodeIds: [a.id]}), /index must be a number/);

  // --- reparent_nodes ----------------------------------------------------------------------
  const shelf = add('FRAME', 'shelf', null, 500, 300);
  const moved = await f.execute('reparent_nodes', {nodeIds: [a.id, b.id], newParentId: shelf.id});
  assert.equal(moved.moved.length, 2);
  assert.deepEqual(hostIds(shelf.children), [a.id, b.id]);
  // Absolute positions survive the move, so nothing jumps on canvas: a sat at 2000+10 on canvas and
  // lands at (1510, -280) inside a frame at (500, 300).
  assert.equal(a.absoluteTransform[0][2], 2010);
  assert.equal(a.x, 1510);
  assert.equal(a.y, -280);
  // Moving a node into its own subtree is refused per node instead of corrupting the tree.
  const inside = await f.execute('reparent_nodes', {nodeIds: [shelf.id], newParentId: a.id});
  assert.equal(inside.moved.length, 0);
  assert.match(inside.skipped[0].reason, /own subtree/);
  // keepPosition:false is plain Figma behaviour: the relative coordinates are kept as they are, so
  // the layer visually shifts with its new parent.
  await f.execute('reparent_nodes', {nodeIds: [c.id], newParentId: shelf.id, keepPosition: false});
  assert.equal(c.x, 50);

  // Full affine transform survives reparenting between rotated/mirrored frames without drift.
  const rotParent = new FakeNode('FRAME', '旋转父框', {relativeTransform: [[0, -1, 200], [1, 0, 80]]});
  f.page.appendChild(rotParent); f.nodes.set(rotParent.id, rotParent);
  const flippedChild = new FakeNode('RECTANGLE', '翻转子层', {relativeTransform: [[-1, 0, 15], [0, 1, 25]]});
  rotParent.appendChild(flippedChild); f.nodes.set(flippedChild.id, flippedChild);
  const targetParent = new FakeNode('FRAME', '目标父框', {relativeTransform: [[2, 0, 40], [0, 2, 10]]});
  f.page.appendChild(targetParent); f.nodes.set(targetParent.id, targetParent);
  const beforeAbs = flippedChild.absoluteTransform;
  await f.execute('reparent_nodes', {nodeIds: [flippedChild.id], newParentId: targetParent.id});
  const afterAbs = flippedChild.absoluteTransform;
  for (let r = 0; r < 2; r++) for (let col = 0; col < 3; col++) {
    assert.ok(Math.abs(afterAbs[r][col] - beforeAbs[r][col]) < 1e-6, JSON.stringify({beforeAbs, afterAbs}));
  }

  // --- batch_rename_nodes ------------------------------------------------------------------
  const renamed = await f.execute('batch_rename_nodes', {renames: [
    {nodeId: a.id, name: 'Frame 1321318046 · 已命名'},
    {nodeId: 'missing:1', name: 'never lands'}
  ]});
  assert.equal(renamed.affected.length, 1);
  assert.equal(renamed.affected[0].previousName, 'a');
  assert.match(f.nodes.get(a.id).name, /已命名/);
  assert.equal(renamed.skipped[0].reason, 'not found');
  await assert.rejects(f.execute('batch_rename_nodes', {renames: []}), /non-empty/);

  // --- set_visible / set_locked -------------------------------------------------------------
  const hid = await f.execute('set_visible', {nodeIds: [badge.id], visible: false});
  assert.deepEqual(hostIds(hid.affected), [badge.id]);
  assert.equal(badge.visible, false);
  const locked = await f.execute('set_locked', {nodeIds: [badge.id, label.id], locked: true});
  assert.equal(locked.affected.length, 2);
  assert.equal(label.locked, true);
  // A missing id is reported, never fatal: a tidy-up over stale ids must still finish.
  const partial = await f.execute('set_visible', {nodeIds: [badge.id, 'missing:2'], visible: true});
  assert.deepEqual(hostIds(partial.affected), [badge.id]);
  assert.equal(partial.skipped[0].id, 'missing:2');

  // --- set_clips_content -------------------------------------------------------------------
  const clipped = await f.execute('set_clips_content', {nodeId: shelf.id, clipsContent: false});
  assert.equal(clipped.clipsContent, false);
  assert.equal(shelf.clipsContent, false);
  // A shape has no such property: refuse with a sentence an agent can act on.
  await assert.rejects(f.execute('set_clips_content', {nodeId: c.id, clipsContent: true}), /does not support clip content/);

  // --- search_nodes ------------------------------------------------------------------------
  const autoNamed = add('FRAME', 'Frame 1321318053', null, 900, 0);
  add('TEXT', 'Frame label', autoNamed);
  add('FRAME', 'Named section', null, 1200, 0);
  const byName = await f.execute('search_nodes', {name: 'frame 1321318053'});
  assert.equal(byName.count, 1);
  assert.equal(byName.nodes[0].id, autoNamed.id);
  assert.equal(byName.nodes[0].parentId, f.page.id);
  const byType = await f.execute('search_nodes', {type: 'TEXT'});
  assert.ok(byType.nodes.every(node => node.type === 'TEXT'));
  assert.ok(byType.nodes.length >= 2);
  // root scopes the walk, and depth counts from that root.
  const scoped = await f.execute('search_nodes', {name: 'Frame', root: autoNamed.id});
  assert.equal(scoped.count, 1);
  assert.equal(scoped.nodes[0].depth, 1);
  const limited = await f.execute('search_nodes', {type: 'RECTANGLE', limit: 1});
  assert.equal(limited.count, 1);
  assert.equal(limited.truncated, true);
  await assert.rejects(f.execute('search_nodes', {}), /Pass name, type or both/);

  // --- detach_instances --------------------------------------------------------------------
  const shell = add('FRAME', 'shell', null, 3000, 0);
  const copy = add('INSTANCE', '按钮/实例', shell, 10, 10);
  const innerText = add('TEXT', '文案', copy, 2, 2);
  const nested = add('INSTANCE', '嵌套实例', copy, 4, 4);
  const single = add('INSTANCE', '单独实例', shell, 40, 40);
  const detached = await f.execute('detach_instances', {nodeIds: [shell.id]});
  // The walk descends through the whole subtree: the outer instance, the instance inside it, and
  // the sibling instance each become frames.
  assert.equal(detached.count, 3);
  assert.equal(detached.recursive, true);
  assert.equal(detached.detached[0].nodeId, copy.id);
  assert.equal(detached.detached[0].type, 'FRAME');
  assert.notEqual(detached.detached[0].newId, copy.id);
  const copyFrame = f.nodes.get(detached.detached[0].newId);
  assert.equal(copyFrame.type, 'FRAME');
  assert.equal(copyFrame.parent, shell);
  // Position and children survive the swap, so nothing moves on canvas.
  assert.equal(copyFrame.x, 10);
  assert.equal(innerText.parent, copyFrame);
  assert.equal(innerText.x, 2);
  // The detach is counted for the nested instance too, so a nested tree needs one call.
  assert.equal(detached.detached.filter(entry => entry.nodeId === nested.id).length, 1);
  assert.deepEqual(hostIds(detached.skipped), []);

  // recursive:false detaches only the ids that were passed.
  const solo = add('INSTANCE', '外层实例', shell, 60, 60);
  const soloInside = add('INSTANCE', '内层实例', solo, 1, 1);
  const once = await f.execute('detach_instances', {nodeIds: [solo.id], recursive: false});
  assert.equal(once.count, 1);
  assert.equal(f.nodes.get(once.detached[0].newId).type, 'FRAME');
  assert.equal(soloInside.type, 'INSTANCE');
  // An instance inside another instance needs the outer one detached first; that is reported.
  const outerA = add('INSTANCE', '外层 A', shell, 90, 90);
  const insideA = add('INSTANCE', '内层 A', outerA, 1, 1);
  const refusedDetach = await f.execute('detach_instances', {nodeIds: [insideA.id], recursive: false});
  assert.equal(refusedDetach.count, 0);
  assert.match(refusedDetach.skipped[0].reason, /inside an instance/);
  // A stale id is skipped while the rest of the list still detaches.
  const stray = add('INSTANCE', '散落实例', shell, 120, 120);
  const partialDetach = await f.execute('detach_instances', {nodeIds: [stray.id, 'missing:5']});
  assert.equal(partialDetach.count, 1);
  assert.equal(partialDetach.skipped[0].id, 'missing:5');

  // --- batch (default compact + verbose:true) ----------------------------------------------
  const built = await f.execute('batch', {ops: [
    {tool: 'create_frame', params: {x: 0, y: 0, width: 200, height: 200, name: '整理容器'}},
    {tool: 'create_rectangle', params: {x: 0, y: 0, width: 10, height: 10, parentId: '$0'}},
    {tool: 'batch_rename_nodes', params: {renames: [{nodeId: '$0', name: '容器/已整理'}]}}
  ]});
  assert.equal(built.ok, true);
  assert.equal(built.applied, 3);
  assert.equal(built.results[0].result, undefined, 'batch defaults to compact mode without bloated result object');
  const container = f.nodes.get(built.results[0].id);
  assert.equal(container.name, '容器/已整理');
  assert.equal(container.children.length, 1);
  assert.equal(f.nodes.get(built.results[1].id).parent, container);

  const builtVerbose = await f.execute('batch', {ops: [
    {tool: 'create_frame', params: {x: 0, y: 0, width: 120, height: 80, name: '详尽容器'}},
    {tool: 'create_rectangle', params: {x: 0, y: 0, width: 10, height: 10, parentId: '$0'}}
  ], verbose: true});
  assert.equal(builtVerbose.ok, true);
  assert.equal(builtVerbose.results[1].result.parentId, builtVerbose.results[0].result.id);

  // A failure stops the pass, keeps what already applied, and says so - no silent rollback claim.
  const broken = await f.execute('batch', {ops: [
    {tool: 'set_visible', params: {nodeIds: [label.id], visible: false}},
    {tool: 'delete_node', params: {nodeId: 'missing:3'}},
    {tool: 'set_visible', params: {nodeIds: [label.id], visible: true}}
  ]});
  assert.equal(broken.ok, false);
  assert.equal(broken.applied, 1);
  assert.equal(broken.failedIndex, 1);
  assert.equal(broken.rolledBack, false);
  assert.equal(broken.results.length, 2);
  assert.equal(label.visible, false);
  // stopOnError:false runs the rest and still reports the failure.
  const continued = await f.execute('batch', {ops: [
    {tool: 'delete_node', params: {nodeId: 'missing:4'}},
    {tool: 'set_visible', params: {nodeIds: [label.id], visible: true}}
  ], stopOnError: false});
  assert.equal(continued.ok, true);
  assert.equal(continued.applied, 1);
  assert.equal(continued.results[0].ok, false);
  assert.equal(label.visible, true);
  // Reads and batch itself are not batchable: the whitelist is what keeps a pass predictable.
  const refused = await f.execute('batch', {ops: [{tool: 'get_selection', params: {}}]});
  assert.equal(refused.ok, false);
  assert.match(refused.error, /not a batchable write command/);

  // --- expand_containers -------------------------------------------------------------------
  const expRoot = new FakeNode('FRAME', '展开根框', {clipsContent: true, relativeTransform: [[1, 0, 100], [0, 1, 50]]});
  f.page.appendChild(expRoot); f.nodes.set(expRoot.id, expRoot);
  const outerEmpty = new FakeNode('FRAME', '外空壳', {clipsContent: false, relativeTransform: [[0, -1, 30], [1, 0, 20]]});
  const innerEmpty = new FakeNode('GROUP', '内空组');
  const expLeaf = new FakeNode('RECTANGLE', '叶子图层', {relativeTransform: [[-1, 0, 12], [0, 1, 8]]});
  innerEmpty.appendChild(expLeaf); outerEmpty.appendChild(innerEmpty);
  const starredGroup = new FakeNode('GROUP', '*纹理合图');
  const starChild = new FakeNode('RECTANGLE', '纹理1');
  starredGroup.appendChild(starChild);
  const paintedFrame = new FakeNode('FRAME', '底框容器', {clipsContent: false, fills: [{type: 'SOLID', visible: true}]});
  const clipFrame = new FakeNode('FRAME', '裁剪容器', {clipsContent: true});
  const alFrame = new FakeNode('FRAME', '自动布局壳', {clipsContent: false, layoutMode: 'HORIZONTAL'});
  const alChild = new FakeNode('RECTANGLE', '流内子项');
  alFrame.appendChild(alChild);
  const maskGroup = new FakeNode('GROUP', '蒙版组');
  const maskNode = new FakeNode('RECTANGLE', '遮罩', {isMask: true});
  const maskedLeaf = new FakeNode('RECTANGLE', '被遮罩');
  maskGroup.appendChild(maskNode); maskGroup.appendChild(maskedLeaf);
  for (const n of [outerEmpty, innerEmpty, expLeaf, starredGroup, starChild, paintedFrame, clipFrame, alFrame, alChild, maskGroup, maskNode, maskedLeaf]) {
    f.nodes.set(n.id, n);
  }
  for (const topChild of [outerEmpty, starredGroup, paintedFrame, clipFrame, alFrame, maskGroup]) expRoot.appendChild(topChild);
  const expLeafBefore = expLeaf.absoluteTransform;
  const expanded = await f.execute('expand_containers', {nodeIds: [expRoot.id]});
  assert.equal(expanded.ok, true);
  assert.equal(expanded.count, 2);
  assert.equal(expRoot.removed, undefined, 'includeSelf defaults to false so the root frame stays');
  assert.equal(outerEmpty.removed, true);
  assert.equal(innerEmpty.removed, true);
  assert.deepEqual(hostIds(expRoot.children), [expLeaf.id, starredGroup.id, paintedFrame.id, clipFrame.id, alFrame.id, maskGroup.id]);
  for (let r = 0; r < 2; r++) for (let col = 0; col < 3; col++) {
    assert.ok(Math.abs(expLeaf.absoluteTransform[r][col] - expLeafBefore[r][col]) < 1e-6);
  }
  // Also usable inside batch.
  const batchWrap = new FakeNode('FRAME', '批展开根', {clipsContent: true});
  const batchInner = new FakeNode('FRAME', '批空壳', {clipsContent: false});
  const batchLeaf = new FakeNode('RECTANGLE', '批叶子');
  batchInner.appendChild(batchLeaf); batchWrap.appendChild(batchInner);
  for (const n of [batchWrap, batchInner, batchLeaf]) f.nodes.set(n.id, n);
  f.page.appendChild(batchWrap);
  const batchExp = await f.execute('batch', {ops: [{tool: 'expand_containers', params: {nodeIds: [batchWrap.id]}}]});
  assert.equal(batchExp.ok, true);
  assert.equal(batchExp.results[0].count, 1);
  assert.deepEqual(hostIds(batchWrap.children), [batchLeaf.id]);

  // --- mark_blend_modes & clear_blend_modes (including batch pipeline after batch_rename_nodes) ---
  const blendRoot = new FakeNode('FRAME', '[root] 主画框', {blendMode: 'SCREEN'});
  const bNode = new FakeNode('RECTANGLE', 'Rectangle 1', {blendMode: 'SCREEN'});
  const bFill = new FakeNode('RECTANGLE', 'Rectangle 2', {blendMode: 'NORMAL', fills: [{type: 'SOLID', blendMode: 'MULTIPLY'}]});
  const bStroke = new FakeNode('RECTANGLE', '旧名（滤色）', {blendMode: 'PASS_THROUGH', strokes: [{type: 'SOLID', blendMode: 'SOFT_LIGHT'}]});
  const bHidden = new FakeNode('RECTANGLE', '隐藏光效', {blendMode: 'OVERLAY', visible: false});
  const bInstChild = new FakeNode('RECTANGLE', '实例光效', {blendMode: 'SCREEN'});
  Object.defineProperty(bInstChild, 'name', {
    get() { return '实例光效'; },
    set() { throw new Error('Cannot rename node inside an instance'); },
    enumerable: true, configurable: true,
  });
  const bInst = new FakeNode('INSTANCE', '组件', {blendMode: 'HARD_LIGHT'});
  bInst.appendChild(bInstChild);
  for (const n of [blendRoot, bNode, bFill, bStroke, bHidden, bInst, bInstChild]) f.nodes.set(n.id, n);
  for (const c of [bNode, bFill, bStroke, bHidden, bInst]) blendRoot.appendChild(c);
  f.page.appendChild(blendRoot);

  // Typical skill Stage 4 batch: semantic batch_rename_nodes followed immediately by mark_blend_modes.
  const stage4 = await f.execute('batch', {
    ops: [
      {tool: 'batch_rename_nodes', params: {renames: [
        {nodeId: bNode.id, name: '前景_光斑_01'},
        {nodeId: bFill.id, name: '卡片_暗角'},
        {nodeId: bStroke.id, name: '卡片_高光边（滤色）'},
      ]}},
      {tool: 'mark_blend_modes', params: {nodeIds: [blendRoot.id], includeHidden: false}},
    ],
  });
  assert.equal(stage4.ok, true);
  const markRes = stage4.results[1];
  assert.equal(markRes.ok, true);
  assert.equal(blendRoot.name, '[root] 主画框');
  assert.equal(bNode.name, '前景_光斑_01（滤色）');
  assert.equal(bFill.name, '卡片_暗角（正片叠底）');
  assert.equal(bStroke.name, '卡片_高光边（柔光）');
  assert.equal(bHidden.name, '隐藏光效', 'includeHidden:false skips hidden layers');
  assert.equal(bInst.name, '组件（强光）');
  assert.equal(bInstChild.name, '实例光效');
  assert.equal(markRes.added, 3);
  assert.equal(markRes.updated, 1);
  assert.equal(markRes.removed, 0);
  assert.equal(markRes.skippedCount, 1);
  assert.equal(f.isWrite('mark_blend_modes'), true);
  assert.equal(f.isWrite('clear_blend_modes'), true);

  // includeSelf:true + includeHidden:true tags both root and hidden layer; clear_blend_modes strips them back.
  const markAll = await f.execute('mark_blend_modes', {nodeIds: [blendRoot.id], includeSelf: true, includeHidden: true});
  assert.equal(blendRoot.name, '[root] 主画框（滤色）');
  assert.equal(bHidden.name, '隐藏光效（叠加）');
  assert.equal(markAll.added, 2);

  const cleared = await f.execute('clear_blend_modes', {nodeIds: [blendRoot.id], includeSelf: true});
  assert.equal(cleared.ok, true);
  assert.equal(blendRoot.name, '[root] 主画框');
  assert.equal(bNode.name, '前景_光斑_01');
  assert.equal(bFill.name, '卡片_暗角');
  assert.equal(bStroke.name, '卡片_高光边');
  assert.equal(bHidden.name, '隐藏光效');
  assert.equal(bInst.name, '组件');
  assert.equal(cleared.removed, 6);

  // --- the upstream path still works through the new dispatcher ----------------------------
  const selection = await f.execute('get_selection');
  assert.equal(selection.selectionCount, 0);
  await assert.rejects(f.execute('not_a_command'), /Unknown command/);

  console.log('PASS: 14 layer commands; z-order preserving group/ungroup, affine-safe reparent, expand_containers, mark/clear_blend_modes, bulk rename, visibility, lock, clip content, name/type search, recursive instance detach and sequential batch');
}

check().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
