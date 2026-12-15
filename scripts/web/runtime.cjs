'use strict';

// Embedded in main.js. Keep this function self-contained for offline file:// previews.
function layerApi(stage, tree) {
  const byId = new Map();
  const wrappers = new WeakMap();
  const originals = new WeakMap();
  function index(items) {
    for (const item of items) {
      byId.set(item.id, item);
      if (item.children) index(item.children);
    }
  }
  index(tree.layers);

  function scope(root) {
    function layers(query) {
      if (!root) return [];
      if (query instanceof Element) {
        const el = originals.get(query) || query;
        return root.contains(el) ? [el] : [];
      }
      if (Array.isArray(query) || query instanceof NodeList) {
        return [...new Set(Array.from(query).flatMap(layers))];
      }
      const all = () => Array.from(root.querySelectorAll('[data-layer-name]'));
      if (query === undefined) return all();
      if (!query) return [];
      if (typeof query === 'object') {
        const keys = Object.keys(query);
        return all().filter(el => {
          const item = byId.get(el.id);
          return item && keys.every(k => Object.hasOwn(item, k) && item[k] === query[k]);
        });
      }
      const key = String(query);
      const byDomId = document.getElementById(key);
      if (byDomId && root.contains(byDomId)) return [byDomId];
      const elements = all();
      for (const test of [
        el => el.dataset.layerPath === key,
        el => el.dataset.layerName === key && el.dataset.minimal === 'true',
        el => el.dataset.layerName === key,
        el => el.dataset.sourceId === key,
      ]) {
        const matches = elements.filter(test);
        if (matches.length) return matches;
      }
      try { return Array.from(root.querySelectorAll(key)); } catch { return []; }
    }

    function layer(query) { return layers(query)[0] || null; }
    function meta(query) { return byId.get(layer(query)?.id) || null; }
    function wrap(elements) {
      const pending = [];
      const targets = [];
      for (const el of elements) {
        if (!el || !byId.has(el.id)) continue;
        if (!wrappers.has(el)) {
          // Read all untransformed local boxes before changing layout. Viewport
          // rects would bake in the stage scale, rotation and moving ancestors.
          const box = getComputedStyle(el);
          const node = document.createElement('div');
          node.className = 'f2a-motion';
          node.dataset.motionFor = el.id;
          for (const key of ['left', 'top', 'width', 'height']) node.style[key] = box[key];
          wrappers.set(el, node);
          originals.set(node, el);
          pending.push([el, node]);
        }
        targets.push(wrappers.get(el));
      }
      for (const [el, node] of pending) {
        el.before(node);
        node.appendChild(el);
      }
      return targets;
    }
    function resetMotion(query) {
      for (const el of layers(query)) {
        const node = wrappers.get(el);
        if (!node) continue;
        for (const animation of node.getAnimations()) animation.cancel();
        node.replaceWith(el);
        originals.delete(node);
        wrappers.delete(el);
      }
    }
    return {
      layer, layers, meta, resetMotion,
      minimalLayers: () => layers({singleLayer: true}),
      within: query => scope(layer(query)),
      motion: query => wrap([layer(query)])[0] || null,
      motions: query => wrap(layers(query)),
    };
  }
  return scope(stage);
}

module.exports = {layerApi};
