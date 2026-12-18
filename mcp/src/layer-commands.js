// F2A layer-organisation commands.
//
// Embedded into the generated F2AMCP block by scripts/build-mcp.cjs. Upstream (vendor/) stays
// unmodified: these are F2A's own commands, dispatched ahead of handleCommand. They exist because
// the upstream command set cannot tidy a real design file: it has no group / ungroup, no z-order
// change, no visibility or lock control, no clip-content switch and no way to rename more than one
// node per round trip.
//
// Every command returns a plain JSON-serialisable object. Missing or unsupported nodes are skipped
// and reported instead of failing a whole batch, because a tidy-up runs over dozens of ids at a
// time and one stale id must not throw away the rest of the work.
//
// The command shapes follow the MIT-licensed Figwright (github.com/awdr74100/figwright): one tool
// per layer operation, "$N" self-references inside a batch, and skipping instead of aborting.

var F2A_LAYER_COMMANDS = {
  group_nodes: groupNodes,
  ungroup_nodes: ungroupNodes,
  reorder_nodes: reorderNodes,
  reparent_nodes: reparentNodes,
  batch_rename_nodes: batchRenameNodes,
  set_visible: setVisible,
  set_locked: setLocked,
  set_clips_content: setClipsContent,
  search_nodes: searchNodes,
  detach_instances: detachInstances,
  expand_containers: expandContainers,
  mark_blend_modes: markBlendModes,
  clear_blend_modes: clearBlendModes,
  batch: batchCommand
};

// Write commands a batch op may run. Reads are excluded (a batch is one edit pass, and a read would
// only cost relay time); `batch` excludes itself; deletes stay available so one pass can drop empty
// leftovers, and they are the reason a batch is documented as sequential without rollback.
var F2A_BATCH_COMMANDS = {
  create_frame: true, create_rectangle: true, create_text: true, create_section: true,
  create_component_instance: true, create_tree: true, clone_node: true, delete_node: true, delete_multiple_nodes: true,
  move_node: true, resize_node: true, set_parent: true, rename_node: true,
  set_fill_color: true, set_stroke_color: true, set_corner_radius: true, set_image_fill: true,
  set_text_content: true, set_multiple_text_contents: true,
  set_layout_mode: true, set_padding: true, set_axis_align: true, set_layout_sizing: true,
  set_item_spacing: true, set_annotation: true, set_multiple_annotations: true,
  set_instance_overrides: true, create_connections: true, set_default_connector: true,
  set_focus: true, set_selections: true,
  group_nodes: true, ungroup_nodes: true, reorder_nodes: true, reparent_nodes: true,
  batch_rename_nodes: true, set_visible: true, set_locked: true, set_clips_content: true,
  detach_instances: true, expand_containers: true,
  mark_blend_modes: true, clear_blend_modes: true
};

var F2A_SCENE_CREATE_COMMANDS = {
  create_frame: true, create_rectangle: true, create_text: true, create_section: true,
  create_component_instance: true, create_tree: true, clone_node: true,
  create_ellipse: true, create_shape: true, create_vector: true, create_component: true,
  create_instance: true, create_text_path: true, import_image: true, import_svg: true
};

function f2aIds(params, field) {
  var key = field || 'nodeIds';
  var value = params && params[key];
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(key + ' must be a non-empty array of node ids');
  }
  for (var i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'string' || !value[i]) {
      throw new Error(key + ' must contain node ids only');
    }
  }
  return value;
}

async function f2aResolve(ids) {
  var nodes = [], missing = [];
  for (var i = 0; i < ids.length; i++) {
    var node = await figma.getNodeByIdAsync(ids[i]);
    if (node) nodes.push(node); else missing.push(ids[i]);
  }
  return { nodes: nodes, missing: missing };
}

function f2aDescribe(node) {
  return '"' + (node.name || '') + '" (' + node.type + ')';
}

// Full 2x3 affine matrix helpers so moves/expansions preserve rotated, scaled and flipped artwork.
function f2aCloneTransform(m) {
  if (!m || !m[0] || !m[1]) return null;
  return [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]]
  ];
}

function f2aMatrixProduct(a, b) {
  return [
    [a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1], a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2]],
    [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1], a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2]]
  ];
}

function f2aInverseMatrix(m) {
  var a = m[0][0], b = m[0][1], x = m[0][2], c = m[1][0], d = m[1][1], y = m[1][2];
  var det = a * d - b * c;
  if (!det) return null;
  return [[d / det, -b / det, (b * y - d * x) / det], [-c / det, a / det, (c * x - a * y) / det]];
}

function f2aIsPureTranslation(m) {
  return Math.abs(m[0][0] - 1) < 1e-6 && Math.abs(m[0][1]) < 1e-6 &&
         Math.abs(m[1][0]) < 1e-6 && Math.abs(m[1][1] - 1) < 1e-6;
}

// In Figma, GROUP / BOOLEAN_OPERATION nodes share their nearest non-group ancestor's coordinate space.
function f2aRelativeTransformForParent(parent, absTransform) {
  var origin = parent;
  while (origin && (origin.type === 'GROUP' || origin.type === 'BOOLEAN_OPERATION')) origin = origin.parent;
  if (!origin || origin.type === 'PAGE' || !origin.absoluteTransform) return absTransform;
  var inv = f2aInverseMatrix(origin.absoluteTransform);
  if (!inv) return absTransform;
  return f2aMatrixProduct(inv, absTransform);
}

function f2aRestoreTransform(node, absTransform, parent) {
  if (!absTransform) return;
  var rel = f2aRelativeTransformForParent(parent, absTransform);
  if ('relativeTransform' in node) {
    try { node.relativeTransform = rel; } catch (e) {}
  }
  // Keep plain x/y in sync for non-rotated pure translations (and lightweight test doubles).
  if (f2aIsPureTranslation(rel) && 'x' in node && 'y' in node) {
    if (Math.abs(node.x - rel[0][2]) > 1e-6) node.x = rel[0][2];
    if (Math.abs(node.y - rel[1][2]) > 1e-6) node.y = rel[1][2];
  }
}

// figma.group() requires every node to be a sibling. Keep the natural z-order position (matching
// the highest selected member in the original stack) unless an explicit index is passed.
async function groupNodes(params) {
  var ids = f2aIds(params);
  var resolved = await f2aResolve(ids);
  if (resolved.nodes.length === 0) {
    throw new Error('No node found for: ' + resolved.missing.join(', '));
  }
  var parent = resolved.nodes[0].parent;
  if (!parent) throw new Error('The first node has no parent');
  if (!('appendChild' in parent)) {
    throw new Error('The parent of ' + f2aDescribe(resolved.nodes[0]) + ' cannot contain children');
  }
  var seen = {};
  var unique = [];
  for (var i = 0; i < resolved.nodes.length; i++) {
    var candidate = resolved.nodes[i];
    if (candidate.parent !== parent) {
      throw new Error(f2aDescribe(candidate) + ' has a different parent; move the layers into one parent with reparent_nodes first');
    }
    if (!seen[candidate.id]) {
      seen[candidate.id] = true;
      unique.push(candidate);
    }
  }
  // Preserve each member's original bottom-to-top stacking order inside the new group.
  var ordered = [];
  var maxOriginalIndex = -1;
  var remainingCount = 0;
  for (var ci = 0; ci < parent.children.length; ci++) {
    var child = parent.children[ci];
    if (seen[child.id]) {
      ordered.push(child);
      maxOriginalIndex = ci;
    } else {
      remainingCount++;
    }
  }
  var targetIndex;
  if (typeof params.index === 'number' && isFinite(params.index)) {
    targetIndex = Math.max(0, Math.min(Math.floor(params.index), remainingCount));
  } else {
    var beforeCount = 0;
    for (var bi = 0; bi < maxOriginalIndex; bi++) {
      if (!seen[parent.children[bi].id]) beforeCount++;
    }
    targetIndex = beforeCount;
  }
  var group = figma.group(ordered, parent, targetIndex);
  var actual = parent.children.indexOf(group);
  if (actual !== targetIndex && 'insertChild' in parent) {
    if (targetIndex >= parent.children.length - 1) parent.appendChild(group);
    else {
      parent.insertChild(targetIndex, group);
      if (parent.children.indexOf(group) < targetIndex && targetIndex + 1 <= parent.children.length) {
        parent.insertChild(targetIndex + 1, group);
      }
    }
  }
  if (typeof params.name === 'string' && params.name) group.name = params.name;
  var label = group.name;
  return {
    ok: true,
    nodeId: group.id,
    name: label,
    type: group.type,
    parentId: parent.id,
    index: parent.children.indexOf(group),
    grouped: ordered.map(function (node) { return node.id; }),
    skipped: resolved.missing
  };
}

// figma.ungroup() only knows GROUP and Figma Draw's TRANSFORM_GROUP; everything else is reported
// back rather than silently ignored.
async function ungroupNodes(params) {
  var ids = f2aIds(params);
  var resolved = await f2aResolve(ids);
  var affected = [], skipped = [];
  for (var i = 0; i < resolved.nodes.length; i++) {
    var node = resolved.nodes[i];
    if (node.type !== 'GROUP' && node.type !== 'TRANSFORM_GROUP') {
      skipped.push({ id: node.id, name: node.name, type: node.type, reason: 'not a group' });
      continue;
    }
    var children = figma.ungroup(node);
    for (var c = 0; c < children.length; c++) affected.push(children[c].id);
  }
  for (var m = 0; m < resolved.missing.length; m++) {
    skipped.push({ id: resolved.missing[m], reason: 'not found' });
  }
  return { ok: true, affected: affected, skipped: skipped };
}

// Z-order within the current parent. `index` is a child index (0 = bottom of the stack) and each id
// lands one step further up, so the given order is preserved; an index at or past the last child
// appends, which is how a layer is brought to the top without knowing the child count.
async function reorderNodes(params) {
  var ids = f2aIds(params);
  if (typeof params.index !== 'number' || !isFinite(params.index)) {
    throw new Error('index must be a number (0 = bottom of the stack)');
  }
  var resolved = await f2aResolve(ids);
  var moved = [], skipped = [];
  for (var i = 0; i < resolved.nodes.length; i++) {
    var node = resolved.nodes[i];
    var parent = node.parent;
    if (!parent || !('insertChild' in parent)) {
      skipped.push({ id: node.id, name: node.name, reason: 'has no reorderable parent' });
      continue;
    }
    var target = params.index + i;
    if (target >= parent.children.length) parent.appendChild(node);
    else parent.insertChild(target, node);
    moved.push({ id: node.id, name: node.name, index: parent.children.indexOf(node) });
  }
  for (var m = 0; m < resolved.missing.length; m++) {
    skipped.push({ id: resolved.missing[m], reason: 'not found' });
  }
  return { ok: true, moved: moved, skipped: skipped };
}

// Move layers into another parent, keeping their on-canvas position unless keepPosition is false.
// Unlike set_parent this takes many ids in one call and refuses a move into the node's own subtree.
async function reparentNodes(params) {
  var ids = f2aIds(params);
  if (typeof params.newParentId !== 'string' || !params.newParentId) {
    throw new Error('newParentId must be a node id');
  }
  var parent = await figma.getNodeByIdAsync(params.newParentId);
  if (!parent) throw new Error('Parent not found: ' + params.newParentId);
  if (!('appendChild' in parent)) throw new Error('Node ' + params.newParentId + ' cannot contain children');
  var keepPosition = params.keepPosition !== false;
  var index = typeof params.index === 'number' && isFinite(params.index) ? params.index : null;
  var resolved = await f2aResolve(ids);
  var savedTransforms = keepPosition
    ? resolved.nodes.map(function (node) { return f2aCloneTransform(node.absoluteTransform); })
    : null;
  var moved = [], skipped = [];
  for (var i = 0; i < resolved.nodes.length; i++) {
    var node = resolved.nodes[i];
    var ancestor = parent;
    var cycles = false;
    while (ancestor) {
      if (ancestor.id === node.id) { cycles = true; break; }
      ancestor = ancestor.parent;
    }
    if (cycles) {
      skipped.push({ id: node.id, name: node.name, reason: 'cannot move a node into its own subtree' });
      continue;
    }
    if (index === null) parent.appendChild(node);
    else parent.insertChild(index + i, node);
    if (keepPosition) f2aRestoreTransform(node, savedTransforms[i], parent);
    moved.push({ id: node.id, name: node.name, parentId: parent.id, index: parent.children.indexOf(node), x: 'x' in node ? node.x : null, y: 'y' in node ? node.y : null });
  }
  for (var m = 0; m < resolved.missing.length; m++) {
    skipped.push({ id: resolved.missing[m], reason: 'not found' });
  }
  return { ok: true, parentId: parent.id, parentName: parent.name, moved: moved, skipped: skipped };
}

async function batchRenameNodes(params) {
  var renames = params && params.renames;
  if (!Array.isArray(renames) || renames.length === 0) {
    throw new Error('renames must be a non-empty array of {nodeId, name}');
  }
  var affected = [], skipped = [];
  for (var i = 0; i < renames.length; i++) {
    var entry = renames[i] || {};
    if (typeof entry.nodeId !== 'string' || !entry.nodeId || typeof entry.name !== 'string') {
      skipped.push({ id: entry.nodeId || null, reason: 'malformed rename entry' });
      continue;
    }
    var node = await figma.getNodeByIdAsync(entry.nodeId);
    if (!node) { skipped.push({ id: entry.nodeId, reason: 'not found' }); continue; }
    var previous = node.name;
    node.name = entry.name;
    affected.push({ id: node.id, previousName: previous, name: node.name });
  }
  return { ok: true, affected: affected, skipped: skipped };
}

async function setVisible(params) {
  var ids = f2aIds(params);
  if (typeof params.visible !== 'boolean') throw new Error('visible must be a boolean');
  var resolved = await f2aResolve(ids);
  var affected = [], skipped = [];
  for (var i = 0; i < resolved.nodes.length; i++) {
    var node = resolved.nodes[i];
    if (!('visible' in node)) { skipped.push({ id: node.id, name: node.name, reason: 'has no visible flag' }); continue; }
    node.visible = params.visible;
    affected.push(node.id);
  }
  for (var m = 0; m < resolved.missing.length; m++) skipped.push({ id: resolved.missing[m], reason: 'not found' });
  return { ok: true, visible: params.visible, affected: affected, skipped: skipped };
}

async function setLocked(params) {
  var ids = f2aIds(params);
  if (typeof params.locked !== 'boolean') throw new Error('locked must be a boolean');
  var resolved = await f2aResolve(ids);
  var affected = [], skipped = [];
  for (var i = 0; i < resolved.nodes.length; i++) {
    var node = resolved.nodes[i];
    if (!('locked' in node)) { skipped.push({ id: node.id, name: node.name, reason: 'has no locked flag' }); continue; }
    node.locked = params.locked;
    affected.push(node.id);
  }
  for (var m = 0; m < resolved.missing.length; m++) skipped.push({ id: resolved.missing[m], reason: 'not found' });
  return { ok: true, locked: params.locked, affected: affected, skipped: skipped };
}

// Wrapping layers in a frame clips them by default; this is the switch that makes the frame behave
// like a group instead. Only containers that expose clipsContent accept it.
async function setClipsContent(params) {
  if (typeof params.nodeId !== 'string' || !params.nodeId) throw new Error('nodeId must be a node id');
  if (typeof params.clipsContent !== 'boolean') throw new Error('clipsContent must be a boolean');
  var node = await figma.getNodeByIdAsync(params.nodeId);
  if (!node) throw new Error('Node not found: ' + params.nodeId);
  if (!('clipsContent' in node)) {
    throw new Error(f2aDescribe(node) + ' does not support clip content; only frames, components and instances do');
  }
  node.clipsContent = params.clipsContent;
  return { ok: true, nodeId: node.id, name: node.name, clipsContent: node.clipsContent };
}

// Name / type search inside a subtree. This is how a tidy-up finds its targets: auto-named layers
// ("Frame 1321318046") and every stray text layer are found by pattern, not by walking one
// get_node_info payload at a time.
async function searchNodes(params) {
  var hasName = typeof params.name === 'string' && params.name.length > 0;
  var hasType = typeof params.type === 'string' && params.type.length > 0;
  if (!hasName && !hasType) throw new Error('Pass name, type or both');
  var limit = typeof params.limit === 'number' && params.limit > 0 ? Math.min(Math.floor(params.limit), 1000) : 200;
  var root = null;
  if (typeof params.root === 'string' && params.root) {
    root = await figma.getNodeByIdAsync(params.root);
    if (!root) throw new Error('Root not found: ' + params.root);
  }
  root = root || figma.currentPage;
  var needle = hasName ? params.name.toLowerCase() : null;
  var matches = [], visited = 0, truncated = false;
  var stack = [{ node: root, depth: 0 }];
  while (stack.length) {
    var entry = stack.pop();
    var current = entry.node;
    visited++;
    var isRoot = current.id === root.id;
    if (!isRoot) {
      var nameOk = needle === null || String(current.name || '').toLowerCase().indexOf(needle) !== -1;
      var typeOk = !hasType || current.type === params.type;
      if (nameOk && typeOk) {
        if (matches.length >= limit) { truncated = true; break; }
        matches.push({
          id: current.id,
          name: current.name,
          type: current.type,
          depth: entry.depth,
          parentId: current.parent ? current.parent.id : null,
          parentName: current.parent ? current.parent.name : null,
          visible: 'visible' in current ? current.visible : null,
          locked: 'locked' in current ? current.locked : null
        });
      }
    }
    if (!('children' in current) || !current.children) continue;
    for (var c = current.children.length - 1; c >= 0; c--) {
      stack.push({ node: current.children[c], depth: entry.depth + 1 });
    }
  }
  return { ok: true, rootId: root.id, rootName: root.name, count: matches.length, visited: visited, truncated: truncated, limit: limit, nodes: matches };
}

// Detach instances: the panel already offers this as 分离实例, and the MCP needs it for the same
// reason. An instance's interior cannot be renamed, locked, reparented or ungrouped, so a tidy-up
// that has to touch the inside of a component copy starts here. detachInstance() swaps the instance
// for a frame in place, so every id in the subtree changes - the result returns both ids.
async function detachInstances(params) {
  var ids = f2aIds(params);
  var recursive = params.recursive !== false;
  var resolved = await f2aResolve(ids);
  var detached = [], skipped = [], count = 0;
  function walk(node, depth) {
    if (depth > 64) {
      skipped.push({ id: node.id, name: node.name, reason: 'nesting deeper than 64 levels' });
      return;
    }
    var current = node;
    if (current.type === 'INSTANCE') {
      var oldId = current.id;
      var oldName = current.name;
      try {
        current = current.detachInstance();
      } catch (error) {
        skipped.push({ id: oldId, name: oldName, reason: error && error.message ? error.message : String(error) });
        return;
      }
      count++;
      detached.push({ nodeId: oldId, newId: current.id, name: current.name, type: current.type });
    }
    if (!recursive) return;
    var children = current.children ? current.children.slice() : [];
    for (var i = 0; i < children.length; i++) walk(children[i], depth + 1);
  }
  for (var n = 0; n < resolved.nodes.length; n++) walk(resolved.nodes[n], 0);
  for (var m = 0; m < resolved.missing.length; m++) skipped.push({ id: resolved.missing[m], reason: 'not found' });
  return { ok: true, recursive: recursive, count: count, detached: detached, skipped: skipped };
}

function f2aHasForcedRasterPrefix(node) {
  if (!node || typeof node.name !== 'string') return false;
  var match = node.type === 'FRAME' ? /^\[root\] ?/.exec(node.name) : null;
  var offset = match ? match[0].length : 0;
  return node.name.charAt(offset) === '*';
}

function f2aCanExpandContainer(node) {
  if (!node || !node.parent || !('insertChild' in node.parent)) return false;
  if (node.type !== 'FRAME' && node.type !== 'GROUP') return false;
  if (node.isMask || node.clipsContent || node.visible === false || node.locked) return false;
  if (typeof node.opacity === 'number' && node.opacity !== 1) return false;
  if (node.blendMode && node.blendMode !== 'PASS_THROUGH') return false;
  if (f2aHasForcedRasterPrefix(node)) return false;
  if ((node.layoutMode && node.layoutMode !== 'NONE') || (node.parent.layoutMode && node.parent.layoutMode !== 'NONE')) return false;
  var lists = [node.fills || [], node.strokes || [], node.effects || []];
  for (var i = 0; i < lists.length; i++) {
    if (typeof figma !== 'undefined' && lists[i] === figma.mixed) return false;
    if (!Array.isArray(lists[i])) continue;
    for (var j = 0; j < lists[i].length; j++) {
      if (lists[i][j] && lists[i][j].visible !== false) return false;
    }
  }
  var children = node.children || [];
  for (i = 0; i < children.length; i++) if (children[i].isMask) return false;
  var siblings = node.parent.children || [];
  for (i = 0; i < siblings.length; i++) if (siblings[i].isMask) return false;
  return true;
}

// Expand visually transparent, non-clipping, non-auto-layout wrapper FRAME/GROUP containers inside
// the given roots (bottom-up), preserving exact stacking order and full affine transforms.
async function expandContainers(params) {
  var ids = f2aIds(params);
  var recursive = params.recursive !== false;
  var includeSelf = params.includeSelf === true;
  var resolved = await f2aResolve(ids);
  var expanded = [], skipped = [], count = 0;

  function expandOne(node) {
    var parent = node.parent;
    if (!parent || !('insertChild' in parent)) return false;
    var items = node.children ? node.children.slice() : [];
    var saved = [];
    for (var i = 0; i < items.length; i++) saved.push(f2aCloneTransform(items[i].absoluteTransform));
    var id = node.id, name = node.name, type = node.type, parentId = parent.id;
    var at = parent.children.indexOf(node);
    for (i = 0; i < items.length; i++) {
      parent.insertChild(at + i, items[i]);
    }
    if (!node.removed) node.remove();
    // Re-apply transforms after the wrapper is gone so dynamic parent GROUP origins are already final.
    for (i = 0; i < items.length; i++) f2aRestoreTransform(items[i], saved[i], parent);
    count++;
    expanded.push({ id: id, name: name, type: type, parentId: parentId, promotedCount: items.length });
    return true;
  }

  function walk(node, depth, canExpandThis) {
    if (depth > 64) {
      skipped.push({ id: node.id, name: node.name, reason: 'nesting deeper than 64 levels' });
      return;
    }
    if (node.type === 'INSTANCE') {
      skipped.push({ id: node.id, name: node.name, reason: 'instance must be detached before expanding' });
      return;
    }
    if (recursive && node.children) {
      var children = node.children.slice();
      for (var i = 0; i < children.length; i++) walk(children[i], depth + 1, true);
    }
    if (canExpandThis && f2aCanExpandContainer(node)) expandOne(node);
  }

  for (var r = 0; r < resolved.nodes.length; r++) walk(resolved.nodes[r], 0, includeSelf);
  for (var m = 0; m < resolved.missing.length; m++) skipped.push({ id: resolved.missing[m], reason: 'not found' });
  return { ok: true, recursive: recursive, includeSelf: includeSelf, count: count, expanded: expanded, skipped: skipped };
}

function f2aHasInstanceAncestor(node) {
  var p = node && node.parent;
  while (p && p.type !== 'PAGE' && p.type !== 'DOCUMENT') {
    if (p.type === 'INSTANCE') return true;
    p = p.parent;
  }
  return false;
}

async function f2aResolveBlendRoots(params) {
  var explicit = Array.isArray(params && params.nodeIds) && params.nodeIds.length > 0;
  if (explicit) {
    var ids = f2aIds(params);
    var resolved = await f2aResolve(ids);
    return { explicit: true, nodes: resolved.nodes, missing: resolved.missing };
  }
  var sel = figma.currentPage && Array.isArray(figma.currentPage.selection) ? figma.currentPage.selection.slice() : [];
  if (sel.length) return { explicit: false, nodes: sel, missing: [] };
  var pageKids = figma.currentPage && Array.isArray(figma.currentPage.children) ? figma.currentPage.children.slice() : [];
  return { explicit: false, nodes: pageKids, missing: [] };
}

// Synchronise Chinese full-width blend mode suffixes across node + visible fill/stroke blendModes.
// Shares _effectiveBlendInfo / _syncBlendName with the panel tool so UI and Agent stay identical.
async function markBlendModes(params) {
  var opts = params || {};
  var recursive = opts.recursive !== false;
  var includeHidden = opts.includeHidden !== false;
  var resolved = await f2aResolveBlendRoots(opts);
  var includeSelf = typeof opts.includeSelf === 'boolean' ? opts.includeSelf : !resolved.explicit;
  var renamed = [], skipped = [], visited = {};
  var stats = { added: 0, updated: 0, removed: 0, matched: 0 };

  function walk(node, depth, applySelf, insideInstance) {
    if (!node || visited[node.id]) return;
    if (!includeHidden && node.visible === false) return;
    visited[node.id] = true;
    if (depth > 64) {
      skipped.push({ id: node.id, name: node.name, reason: 'nesting deeper than 64 levels' });
      return;
    }
    if (applySelf && node.type !== 'PAGE' && node.type !== 'DOCUMENT' && typeof node.name === 'string') {
      var eff = _effectiveBlendInfo(node);
      var res = _syncBlendName(node.name, eff.blend);
      if (res.hasBlend) stats.matched++;
      if (res.action !== 'none') {
        var oldName = node.name;
        var ok = false;
        var errMsg = '';
        try {
          node.name = res.name;
          ok = node.name === res.name;
        } catch (error) {
          errMsg = error && error.message ? error.message : String(error);
          if (!insideInstance) {
            skipped.push({ id: node.id, name: oldName, reason: errMsg });
            ok = false;
          }
        }
        if (ok) {
          stats[res.action]++;
          renamed.push({
            id: node.id,
            oldName: oldName,
            newName: res.name,
            blendMode: eff.blend || null,
            source: eff.source || null,
            action: res.action
          });
        } else if (insideInstance) {
          skipped.push({ id: node.id, name: oldName, reason: 'inside instance (detach first)' });
        }
      }
    }
    if (!recursive || !node.children || !node.children.length) return;
    var childInside = insideInstance || node.type === 'INSTANCE';
    for (var i = 0; i < node.children.length; i++) walk(node.children[i], depth + 1, true, childInside);
  }

  for (var r = 0; r < resolved.nodes.length; r++) {
    walk(resolved.nodes[r], 0, includeSelf, f2aHasInstanceAncestor(resolved.nodes[r]));
  }
  for (var m = 0; m < resolved.missing.length; m++) skipped.push({ id: resolved.missing[m], reason: 'not found' });
  return {
    ok: true,
    recursive: recursive,
    includeSelf: includeSelf,
    includeHidden: includeHidden,
    added: stats.added,
    updated: stats.updated,
    removed: stats.removed,
    matched: stats.matched,
    count: renamed.length,
    renamed: renamed,
    skipped: skipped
  };
}

async function clearBlendModes(params) {
  var opts = params || {};
  var recursive = opts.recursive !== false;
  var includeHidden = opts.includeHidden !== false;
  var resolved = await f2aResolveBlendRoots(opts);
  var includeSelf = typeof opts.includeSelf === 'boolean' ? opts.includeSelf : !resolved.explicit;
  var renamed = [], skipped = [], visited = {};

  function walk(node, depth, applySelf, insideInstance) {
    if (!node || visited[node.id]) return;
    if (!includeHidden && node.visible === false) return;
    visited[node.id] = true;
    if (depth > 64) {
      skipped.push({ id: node.id, name: node.name, reason: 'nesting deeper than 64 levels' });
      return;
    }
    if (applySelf && node.type !== 'PAGE' && node.type !== 'DOCUMENT' && typeof node.name === 'string' && node.name) {
      var oldName = node.name;
      var stripped = _stripBlendSuffixes(oldName);
      if (stripped !== oldName) {
        var ok = false;
        try {
          node.name = stripped;
          ok = node.name === stripped;
        } catch (error) {
          if (!insideInstance) {
            skipped.push({ id: node.id, name: oldName, reason: error && error.message ? error.message : String(error) });
            ok = false;
          }
        }
        if (ok) {
          renamed.push({ id: node.id, oldName: oldName, newName: stripped });
        } else if (insideInstance) {
          skipped.push({ id: node.id, name: oldName, reason: 'inside instance (detach first)' });
        }
      }
    }
    if (!recursive || !node.children || !node.children.length) return;
    var childInside = insideInstance || node.type === 'INSTANCE';
    for (var i = 0; i < node.children.length; i++) walk(node.children[i], depth + 1, true, childInside);
  }

  for (var r = 0; r < resolved.nodes.length; r++) {
    walk(resolved.nodes[r], 0, includeSelf, f2aHasInstanceAncestor(resolved.nodes[r]));
  }
  for (var m = 0; m < resolved.missing.length; m++) skipped.push({ id: resolved.missing[m], reason: 'not found' });
  return {
    ok: true,
    recursive: recursive,
    includeSelf: includeSelf,
    includeHidden: includeHidden,
    removed: renamed.length,
    count: renamed.length,
    renamed: renamed,
    skipped: skipped
  };
}

// "$0" in any argument means "the node id op 0 created". Without it a batch cannot build a
// container and then fill it, which is the whole point of running one pass.
function f2aSubstitute(value, created) {
  if (typeof value === 'string') {
    var match = /^\$(\d+)$/.exec(value);
    if (!match) return value;
    var id = created[Number(match[1])];
    if (!id) throw new Error('$' + match[1] + ' refers to an op that did not create a node');
    return id;
  }
  if (Array.isArray(value)) {
    return value.map(function (item) { return f2aSubstitute(item, created); });
  }
  if (value && typeof value === 'object') {
    var out = {};
    Object.keys(value).forEach(function (key) { out[key] = f2aSubstitute(value[key], created); });
    return out;
  }
  return value;
}

function f2aCreatedId(result) {
  if (!result || typeof result !== 'object') return null;
  if (typeof result.nodeId === 'string') return result.nodeId;
  if (typeof result.id === 'string') return result.id;
  for (var key of ['collectionId', 'variableId', 'styleId', 'modeId']) {
    if (typeof result[key] === 'string') return result[key];
  }
  if (result.created && typeof result.created.id === 'string') return result.created.id;
  return null;
}

function f2aCompactBatchResult(result, createdId) {
  var entry = {};
  if (createdId) entry.id = createdId;
  if (result && typeof result === 'object') {
    if (typeof result.name === 'string') entry.name = result.name;
    if (typeof result.newId === 'string') entry.newId = result.newId;
    if (typeof result.count === 'number') entry.count = result.count;
    if (typeof result.added === 'number') entry.added = result.added;
    if (typeof result.updated === 'number') entry.updated = result.updated;
    if (typeof result.removed === 'number') entry.removed = result.removed;
    if (typeof result.appliedOverrides === 'number') entry.appliedOverrides = result.appliedOverrides;
    if (typeof result.adjusted === 'string') entry.adjusted = result.adjusted;
    if (result.refs && typeof result.refs === 'object' && Object.keys(result.refs).length) entry.refs = result.refs;
    if (result.children && typeof result.children === 'object' && !Array.isArray(result.children)) entry.children = result.children;
    if (Array.isArray(result.skipped) && result.skipped.length) entry.skippedCount = result.skipped.length;
    if (Array.isArray(result.unmatchedOverrides) && result.unmatchedOverrides.length) entry.unmatchedOverrides = result.unmatchedOverrides;
  }
  return entry;
}

function f2aCollectBatchFonts(ops) {
  var seen = Object.create(null);
  var items = [];
  function add(font, opIndex) {
    if (!font || !font.family || !font.style) return;
    var key = font.family + '\0' + font.style;
    if (seen[key]) return;
    seen[key] = true;
    items.push({ font: font, opIndex: opIndex });
  }
  function walkTree(spec, opIndex, depth) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec) || depth > 64) return;
    var type = typeof spec.type === 'string' ? spec.type.toUpperCase() : 'FRAME';
    if (type === 'TEXT' && typeof f2aResolveFont === 'function') {
      var font = f2aResolveFont(spec);
      if (font.explicit) add(font, opIndex);
    }
    if (Array.isArray(spec.children)) {
      for (var c = 0; c < spec.children.length; c++) walkTree(spec.children[c], opIndex, depth + 1);
    }
  }
  for (var i = 0; i < ops.length; i++) {
    var op = ops[i];
    if (!op || typeof op.tool !== 'string' || !op.params || typeof op.params !== 'object') continue;
    var p = op.params;
    if (op.tool === 'create_text' && typeof f2aResolveFont === 'function') {
      var textFont = f2aResolveFont(p);
      if (textFont.explicit) add(textFont, i);
    } else if (op.tool === 'create_tree' && p.tree) {
      walkTree(p.tree, i, 0);
    } else if ((op.tool === 'set_text_properties' || op.tool === 'set_text_range') && p.fontName && typeof p.fontName === 'object') {
      if (typeof p.fontName.family === 'string' && p.fontName.family && typeof p.fontName.style === 'string' && p.fontName.style) {
        add({ family: p.fontName.family, style: p.fontName.style, explicit: true }, i);
      }
    }
  }
  return items;
}

async function f2aPreflightBatchFonts(ops) {
  if (typeof figma === 'undefined' || typeof figma.loadFontAsync !== 'function' || typeof f2aLoadFont !== 'function') {
    return null;
  }
  var items = f2aCollectBatchFonts(ops);
  if (!items.length) return null;
  var outcomes = await Promise.all(items.map(async function (item) {
    try {
      await f2aLoadFont(item.font);
      return null;
    } catch (err) {
      return {
        opIndex: item.opIndex,
        error: err && err.message ? err.message : String(err)
      };
    }
  }));
  var first = null;
  for (var i = 0; i < outcomes.length; i++) {
    if (outcomes[i] && (!first || outcomes[i].opIndex < first.opIndex)) first = outcomes[i];
  }
  return first;
}

async function f2aCleanupCreatedNodes(ids) {
  var removed = [];
  for (var i = ids.length - 1; i >= 0; i--) {
    try {
      var node = await figma.getNodeByIdAsync(ids[i]);
      if (node && !node.removed && typeof node.remove === 'function') {
        node.remove();
        removed.push(ids[i]);
      }
    } catch (_) {}
  }
  return removed;
}

// Sequential edit pass. Ops run in order and an op can use what an earlier op created ("$N").
// Defaults to compact results (pass verbose:true for full per-op payloads), emits progress
// keepalives on long batches, pre-validates explicit fonts upfront when stopOnError is true,
// and optionally removes newly created nodes on failure when cleanupOnError:true is passed.
async function batchCommand(params) {
  var ops = params && params.ops;
  if (!Array.isArray(ops) || ops.length === 0) throw new Error('ops must be a non-empty array of {tool, params}');
  var stopOnError = params.stopOnError !== false;
  var verbose = params.verbose === true;
  var cleanupOnError = params.cleanupOnError === true;
  var preflightFonts = params.preflightFonts !== false;
  var commandId = params.commandId;

  if (stopOnError && preflightFonts) {
    var fontFail = await f2aPreflightBatchFonts(ops);
    if (fontFail) {
      var failTool = (ops[fontFail.opIndex] && ops[fontFail.opIndex].tool) || null;
      return {
        ok: false,
        applied: 0,
        total: ops.length,
        results: [{ index: fontFail.opIndex, tool: failTool, ok: false, error: fontFail.error }],
        failedIndex: fontFail.opIndex,
        error: fontFail.error,
        rolledBack: true,
        preflightFailed: true
      };
    }
  }

  var created = [], createdSceneIds = [], results = [], applied = 0;
  var allAppliedWereCreations = true;
  var lastProgressAt = Date.now();

  for (var i = 0; i < ops.length; i++) {
    if (commandId && typeof _f2aIsCancelled === 'function' && _f2aIsCancelled(commandId)) {
      throw new Error('Batch cancelled after timeout');
    }
    if (commandId && i > 0 && (i % 10 === 0 || Date.now() - lastProgressAt >= 2000) && typeof figma !== 'undefined' && figma.ui) {
      figma.ui.postMessage({ type: 'command_progress', commandId: commandId });
      lastProgressAt = Date.now();
    }

    var op = ops[i] || {};
    var tool = op.tool;
    if (typeof tool !== 'string' || !F2A_BATCH_COMMANDS[tool]) {
      var rejection = { index: i, tool: tool || null, ok: false, error: 'not a batchable write command' };
      results.push(rejection);
      if (stopOnError) {
        var rejectedOut = { ok: false, applied: applied, total: ops.length, results: results, failedIndex: i, error: rejection.error, rolledBack: false };
        if (cleanupOnError && createdSceneIds.length) {
          rejectedOut.cleanedUp = await f2aCleanupCreatedNodes(createdSceneIds);
          if (allAppliedWereCreations && rejectedOut.cleanedUp.length === createdSceneIds.length) rejectedOut.rolledBack = true;
        }
        return rejectedOut;
      }
      created.push(null);
      continue;
    }
    try {
      var args = f2aSubstitute(op.params || {}, created);
      if (commandId && tool === 'create_tree' && !args.commandId) args.commandId = commandId;
      var result = await f2aExecute(tool, args);
      var createdId = f2aCreatedId(result);
      created.push(createdId);
      if (F2A_SCENE_CREATE_COMMANDS[tool] && createdId) {
        createdSceneIds.push(createdId);
      } else {
        allAppliedWereCreations = false;
      }
      applied++;
      if (verbose) {
        results.push({ index: i, tool: tool, ok: true, result: result });
      } else {
        results.push(Object.assign({ index: i, tool: tool, ok: true }, f2aCompactBatchResult(result, createdId)));
      }
    } catch (error) {
      var message = error && error.message ? error.message : String(error);
      results.push({ index: i, tool: tool, ok: false, error: message });
      if (stopOnError) {
        var failedOut = { ok: false, applied: applied, total: ops.length, results: results, failedIndex: i, error: message, rolledBack: false };
        if (cleanupOnError && createdSceneIds.length) {
          failedOut.cleanedUp = await f2aCleanupCreatedNodes(createdSceneIds);
          if (allAppliedWereCreations && failedOut.cleanedUp.length === createdSceneIds.length) failedOut.rolledBack = true;
        }
        return failedOut;
      }
      created.push(null);
    }
  }
  return { ok: true, applied: applied, total: ops.length, results: results, rolledBack: false };
}

// Dispatch: F2A's own layer & design commands first, Figwright second, upstream handleCommand last.
// batchCommand re-enters here so an op may itself be one of these commands.
async function f2aExecute(command, params) {
  var own = F2A_LAYER_COMMANDS[command];
  if (own) return await own(params || {});
  if (typeof F2A_DESIGN_COMMANDS !== 'undefined' && Object.prototype.hasOwnProperty.call(F2A_DESIGN_COMMANDS, command)) {
    return await F2A_DESIGN_COMMANDS[command](params || {});
  }
  if (Object.prototype.hasOwnProperty.call(figwrightCommands, command)) return await figwrightCommands[command](params || {});
  return await handleCommand(command, params || {});
}
