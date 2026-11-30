'use strict';

const ADJUSTMENTS = new Set([
  'blackAndWhite', 'brightnessContrast', 'channelMixer', 'colorBalance', 'colorLookup',
  'curves', 'exposure', 'gradientMap', 'hueSaturation', 'inversion', 'levels', 'photoFilter',
  'posterize', 'selectiveColor', 'threshold', 'vibrance',
]);

function selectTree(layers, ids, withinSelection, includeDependencies) {
  const tree = Array.from(layers, layer => {
    const all = withinSelection || ids.has(layer.id);
    const children = layer.kind === 'group' ? selectTree(layer.layers, ids, all, includeDependencies) : [];
    return {layer, all, children, keep: all || children.some(child => child.keep)};
  });
  if (includeDependencies) includeClippingStacks(tree);
  return tree;
}

function includeClippingStacks(tree) {
  // A Photoshop clipping stack is one visual unit. Keep the base and the consecutive clips.
  for (let first = 0; first < tree.length; first++) {
    if (!tree[first].layer.isClippingMask) continue;
    let base = first;
    while (base < tree.length && tree[base].layer.isClippingMask) base++;
    if (base < tree.length && tree.slice(first, base + 1).some(node => node.keep)) {
      for (let i = first; i <= base; i++) tree[i].all = tree[i].keep = true;
    }
    first = base;
  }
}

function includeAdjustmentBackdrops(tree, wholeGroup = false) {
  let needsBackdrop = false;
  for (const node of tree) {
    const {layer} = node;
    if (!layer.visible) continue;
    if (needsBackdrop) node.all = node.keep = true;
    if (!wholeGroup && !node.keep) continue;

    const childNeedsBackdrop = node.children.length &&
      includeAdjustmentBackdrops(node.children, wholeGroup || node.all);
    if (!layer.isClippingMask && (ADJUSTMENTS.has(layer.kind) ||
        (layer.blendMode === 'passThrough' && childNeedsBackdrop))) needsBackdrop = true;
  }
  includeClippingStacks(tree);
  return needsBackdrop;
}

function selectionTree(document, ids, includeDependencies = true) {
  const tree = selectTree(document.layers, new Set(ids), false, includeDependencies);
  if (!tree.some(node => node.keep)) throw new Error('请选择要发送的 Photoshop 图层。');
  if (includeDependencies) includeAdjustmentBackdrops(tree);
  return tree;
}

async function pruneCopy(layers, tree) {
  const copy = Array.from(layers);
  if (copy.length !== tree.length) throw new Error('无法复制 Photoshop 图层结构。');
  for (let i = copy.length - 1; i >= 0; i--) {
    const node = tree[i];
    if (node.all) continue;
    const layer = copy[i];
    if (layer.allLocked) layer.allLocked = false;
    if (!node.keep) await layer.delete();
    else await pruneCopy(layer.layers, node.children);
  }
}

module.exports = {selectionTree, pruneCopy};
