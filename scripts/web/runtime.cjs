'use strict';

// Embedded in main.js. Keep this function self-contained for offline file:// previews.
function layerApi(stage, tree) {
  const byId = new Map();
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
        return root.contains(query) ? [query] : [];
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
    return {
      layer, layers, meta,
      minimalLayers: () => layers({singleLayer: true}),
      within: query => scope(layer(query)),
    };
  }
  return scope(stage);
}

module.exports = {layerApi};
