'use strict';

const PS_BLEND_MODE_CN = {
  dissolve: '溶解',
  dslv: '溶解',
  darken: '变暗',
  drkn: '变暗',
  multiply: '正片叠底',
  mltp: '正片叠底',
  colorburn: '颜色加深',
  cbrn: '颜色加深',
  linearburn: '线性加深',
  plusdarker: '线性加深',
  darkercolor: '深色',
  lighten: '变亮',
  lghn: '变亮',
  screen: '滤色',
  scrn: '滤色',
  colordodge: '颜色减淡',
  cddg: '颜色减淡',
  lineardodge: '线性减淡',
  pluslighter: '线性减淡',
  lightercolor: '浅色',
  overlay: '叠加',
  ovrl: '叠加',
  softlight: '柔光',
  sftl: '柔光',
  hardlight: '强光',
  hrdl: '强光',
  vividlight: '亮光',
  linearlight: '线性光',
  pinlight: '点光',
  hardmix: '实色混合',
  difference: '差值',
  dfrn: '差值',
  exclusion: '排除',
  xclu: '排除',
  blendsubtraction: '减去',
  subtract: '减去',
  blenddivide: '划分',
  divide: '划分',
  hue: '色相',
  h: '色相',
  saturation: '饱和度',
  strt: '饱和度',
  color: '颜色',
  clr: '颜色',
  luminosity: '明度',
  lmns: '明度',
};

const KNOWN_BLEND_SUFFIXES = [
  '线性减淡（添加）', '线性减淡(添加)',
  '正片叠底', '颜色加深', '线性加深', '颜色减淡', '线性减淡', '实色混合',
  '饱和度',
  '溶解', '变暗', '深色', '变亮', '滤色', '浅色', '叠加', '柔光', '强光',
  '亮光', '线性光', '点光', '差值', '排除', '减去', '划分', '色相', '颜色', '明度',
];

function blendModeToCn(mode) {
  let raw = mode;
  if (raw && typeof raw === 'object' && typeof raw._value === 'string') raw = raw._value;
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.replace(/^BlendMode\./i, '').replace(/[^A-Za-z]/g, '').toLowerCase();
  if (!cleaned || cleaned === 'normal' || cleaned === 'nrml' || cleaned === 'passthrough' || cleaned === 'pass') return '';
  return PS_BLEND_MODE_CN[cleaned] || '';
}

function stripBlendSuffixes(name) {
  let current = name == null ? '' : String(name);
  for (;;) {
    let matched = '';
    for (let i = 0; i < KNOWN_BLEND_SUFFIXES.length; i++) {
      const token = KNOWN_BLEND_SUFFIXES[i];
      const full = '（' + token + '）';
      const half = '(' + token + ')';
      if (current.length >= full.length && current.slice(-full.length) === full) { matched = full; break; }
      if (current.length >= half.length && current.slice(-half.length) === half) { matched = half; break; }
    }
    if (!matched) break;
    const candidate = current.slice(0, current.length - matched.length).replace(/[ \t]+$/, '');
    const core = candidate.replace(/^\[root\] ?/, '').replace(/^\*+/, '').replace(/^\s+|\s+$/g, '');
    if (!core) break;
    current = candidate;
  }
  return current;
}

function syncBlendName(name, mode) {
  const original = name == null ? '' : String(name);
  const cn = blendModeToCn(mode);
  if (!original) return {name: original, hasBlend: !!cn, action: 'none'};
  const base = stripBlendSuffixes(original);
  const hadSuffix = base !== original;
  let next;
  if (cn) {
    if (!hadSuffix && (original === '（' + cn + '）' || original === '(' + cn + ')')) {
      next = '（' + cn + '）';
    } else {
      next = base + '（' + cn + '）';
    }
  } else {
    next = base;
  }
  let action = 'none';
  if (next !== original) {
    if (!cn) action = 'removed';
    else if (hadSuffix) action = 'updated';
    else action = 'added';
  }
  return {name: next, hasBlend: !!cn, action};
}

function planBlendRenames(tree) {
  const renames = [];
  const unlockIds = [];
  const unlockSeen = new Set();
  const summary = {added: 0, updated: 0, removed: 0, matched: 0};

  function rememberUnlock(id) {
    if (id != null && !unlockSeen.has(id)) {
      unlockSeen.add(id);
      unlockIds.push(id);
    }
  }

  function walk(layers, lockedAncestors) {
    if (!Array.isArray(layers)) return;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer || layer.isBackgroundLayer) continue;
      const result = syncBlendName(layer.name, layer.blendMode);
      if (result.hasBlend) summary.matched++;
      if (result.action !== 'none') {
        renames.push({id: layer.id, name: result.name});
        summary[result.action]++;
        for (let a = 0; a < lockedAncestors.length; a++) rememberUnlock(lockedAncestors[a]);
        if (layer.allLocked) rememberUnlock(layer.id);
      }
      if (layer.kind === 'group' && Array.isArray(layer.layers) && layer.layers.length) {
        const nextLocked = layer.allLocked ? lockedAncestors.concat([layer.id]) : lockedAncestors;
        walk(layer.layers, nextLocked);
      }
    }
  }

  walk(tree && tree.layers, []);
  return {renames, unlockIds, summary};
}

function formatBlendResult(summary) {
  const added = (summary && summary.added) || 0;
  const updated = (summary && summary.updated) || 0;
  const removed = (summary && summary.removed) || 0;
  const matched = (summary && summary.matched) || 0;
  const total = added + updated + removed;
  if (total > 0) {
    if (added === total) return '已标注 ' + added + ' 个叠加图层';
    if (updated === total) return '已更新 ' + updated + ' 个叠加标注';
    if (removed === total) return '已移除 ' + removed + ' 个失效叠加标注';
    const parts = [];
    if (added) parts.push('标注 ' + added);
    if (updated) parts.push('更新 ' + updated);
    if (removed) parts.push('移除 ' + removed);
    return '已更新 ' + total + ' 个图层名称（' + parts.join('、') + '）';
  }
  if (matched > 0) return '叠加模式标注已是最新（共 ' + matched + ' 个）';
  return '当前文档没有叠加模式图层';
}

function planClearBlendRenames(tree) {
  const renames = [];
  const unlockIds = [];
  const unlockSeen = new Set();
  const summary = {removed: 0};

  function rememberUnlock(id) {
    if (id != null && !unlockSeen.has(id)) {
      unlockSeen.add(id);
      unlockIds.push(id);
    }
  }

  function walk(layers, lockedAncestors) {
    if (!Array.isArray(layers)) return;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer || layer.isBackgroundLayer) continue;
      const original = layer.name == null ? '' : String(layer.name);
      const stripped = stripBlendSuffixes(original);
      if (stripped !== original) {
        renames.push({id: layer.id, name: stripped});
        summary.removed++;
        for (let a = 0; a < lockedAncestors.length; a++) rememberUnlock(lockedAncestors[a]);
        if (layer.allLocked) rememberUnlock(layer.id);
      }
      if (layer.kind === 'group' && Array.isArray(layer.layers) && layer.layers.length) {
        const nextLocked = layer.allLocked ? lockedAncestors.concat([layer.id]) : lockedAncestors;
        walk(layer.layers, nextLocked);
      }
    }
  }

  walk(tree && tree.layers, []);
  return {renames, unlockIds, summary};
}

function formatClearBlendResult(summary) {
  const removed = (summary && summary.removed) || 0;
  return removed > 0 ? '已清除 ' + removed + ' 个叠加标注' : '当前文档没有可清除的叠加标注';
}

module.exports = {
  PS_BLEND_MODE_CN,
  KNOWN_BLEND_SUFFIXES,
  blendModeToCn,
  stripBlendSuffixes,
  syncBlendName,
  planBlendRenames,
  planClearBlendRenames,
  formatBlendResult,
  formatClearBlendResult,
};
