'use strict';

function selectTree(layers, ids) {
  return Array.from(layers, layer => {
    const selected = ids.has(layer.id);
    const children = !selected && layer.kind === 'group' ? selectTree(layer.layers, ids) : [];
    return {selected, children, keep: selected || children.some(child => child.keep)};
  });
}

function selectionTree(document, ids) {
  const tree = selectTree(document.layers, new Set(ids));
  if (!tree.some(node => node.keep)) throw new Error('请选择要发送的 Photoshop 图层。');
  return tree;
}

async function isolateCopy(layers, tree, edits, ancestor = null) {
  const copy = Array.from(layers);
  if (copy.length !== tree.length) throw new Error('无法复制 Photoshop 图层结构。');
  // Move selected descendants above the outermost unselected group in stack order.
  for (let i = 0; i < copy.length; i++) {
    const node = tree[i];
    const layer = copy[i];
    if (node.selected) {
      if (ancestor) {
        const locked = layer.allLocked;
        if (locked) layer.allLocked = false;
        await edits.moveBefore(layer, ancestor);
        if (locked) layer.allLocked = true;
      }
      continue;
    }
    if (ancestor && !node.keep) continue;
    if (layer.allLocked) layer.allLocked = false;
    if (node.keep) await isolateCopy(layer.layers, node.children, edits, ancestor || layer);
    if (!ancestor) await edits.remove(layer);
  }
}

module.exports = {selectionTree, isolateCopy};
