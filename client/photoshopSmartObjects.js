'use strict';

const fs = require('./cepFiles.js');
const path = require('path');
const crypto = require('crypto');
const {fromPhotoshopLayer} = require('../host/figma/aeFilename.js');
const {decodeImageRgba} = require('../openpencil/decode-image.cjs');
const {registrationPlan, calibrate} = require('./photoshopRegistration.js');
const {aeMaskFeather, readLayout, planLayout, maskBytes} = require('./photoshopLayout.js');

function documentData(bytes, deferSmartObjectPixels = false) {
  const psd = require('../scripts/psd/ag-psd.cjs').readPsd(bytes, {
    skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true, deferSmartObjectPixels,
  });
  const records = [];
  function add(layers) {
    for (const layer of layers || []) {
      if (layer.children) {
        records.push(null); // Photoshop stores an end marker before a group's children.
        add(layer.children);
      }
      records.push(layer);
    }
  }
  add(psd.children);
  return {psd, records, files: new Map((psd.linkedFiles || []).map(file => [file.id, file]))};
}

function flatWarp(warp, w, h) {
  if (!warp) return true;
  if (warp.value || warp.perspective || warp.perspectiveOther || warp.deformNumRows || warp.deformNumCols) return false;
  const mesh = warp.customEnvelopeWarp && warp.customEnvelopeWarp.meshPoints;
  if (warp.style === 'none' && !mesh) return true;
  if ((warp.style !== 'custom' && warp.style !== 'none') || warp.uOrder !== 4 || warp.vOrder !== 4) return false;
  // F2A and Photoshop both write an identity mesh for some unwarped images.
  return mesh && mesh.length === 16 && mesh.every((p, i) =>
    Math.abs(p.x - w * (i % 4) / 3) < 0.001 && Math.abs(p.y - h * Math.floor(i / 4) / 3) < 0.001);
}

function decomposeAffine(a, b, c, d) {
  const e = (a + d) / 2, f = (a - d) / 2, g = (b + c) / 2, h = (b - c) / 2;
  const q = Math.hypot(e, h), r = Math.hypot(f, g);
  const a1 = Math.atan2(h, e), a2 = Math.atan2(g, f);
  return {
    sx: q + r,
    sy: q - r,
    rotOuter: (a1 + a2) * 90 / Math.PI,
    rotInner: (a1 - a2) * 90 / Math.PI,
  };
}

function layerHasSkew(layer) {
  const p = layer && layer.placedLayer;
  const t = p && (p.nonAffineTransform || p.transform);
  if (!p || !(p.width > 0 && p.height > 0) || !t || t.length !== 8 || !t.every(Number.isFinite)) return false;
  const dx = t[2] - t[0], dy = t[3] - t[1], vx = t[6] - t[0], vy = t[7] - t[1];
  const u = Math.hypot(dx, dy), v = Math.hypot(vx, vy);
  return Boolean(u && v && Math.abs(dx * vx + dy * vy) > u * v * 0.000001);
}

function placement(layer, allowSkew, expandAll) {
  const p = layer && layer.placedLayer;
  if (!p || !(p.width > 0 && p.height > 0) || !flatWarp(p.warp, p.width, p.height) ||
      (p.filter && p.filter.enabled !== false) || p.comp >= 0 || p.frameCount > 1 ||
      (layer.mask && !layer.mask.disabled && !layer.mask.fromVectorData) ||
      (layer.realMask && !layer.realMask.disabled) || (layer.effects && !layer.effects.disabled)) return null;
  const t = p.nonAffineTransform || p.transform;
  if (!t || t.length !== 8 || !t.every(Number.isFinite)) return null;
  const dx = t[2] - t[0], dy = t[3] - t[1], vx = t[6] - t[0], vy = t[7] - t[1];
  const u = Math.hypot(dx, dy), v = Math.hypot(vx, vy), cross = dx * vy - dy * vx;
  if (!u || !v || Math.abs(cross) <= u * v * 0.000001 ||
      Math.abs(t[4] - t[2] - vx) > 0.001 || Math.abs(t[5] - t[3] - vy) > 0.001) return null;
  const isSkewed = Math.abs(dx * vx + dy * vy) > u * v * 0.000001;
  if (isSkewed && !allowSkew) return null;
  if (!isSkewed && !expandAll) return null;
  let spec;
  if (isSkewed) {
    const dec = decomposeAffine(dx / p.width, dy / p.width, vx / p.height, vy / p.height);
    spec = {
      width: p.width,
      height: p.height,
      position: [(t[0] + t[4]) / 2, (t[1] + t[5]) / 2],
      scale: [100, 100],
      rotation: dec.rotInner,
      skew: {scale: [dec.sx * 100, dec.sy * 100], rotation: dec.rotOuter},
    };
  } else {
    spec = {width: p.width, height: p.height, position: [(t[0] + t[4]) / 2, (t[1] + t[5]) / 2],
      scale: [100 * u / p.width, (cross < 0 ? -100 : 100) * v / p.height], rotation: Math.atan2(dy, dx) * 180 / Math.PI};
    // A single flip has two equivalent AE decompositions. Keep a horizontal
    // reflection horizontal when that avoids an extra half turn.
    if (cross < 0 && Math.abs(spec.rotation) > 90) {
      spec.scale = [-spec.scale[0], -spec.scale[1]];
      spec.rotation += spec.rotation < 0 ? 180 : -180;
    }
  }
  const mask = layer.vectorMask;
  if (mask && !mask.disable) {
    const shape = mask.paths[0];
    const featherPx = layer.mask && !(layer.mask.fromVectorData && layer.mask.disabled)
      ? aeMaskFeather(layer.mask.vectorMaskFeather) : 0;
    if (mask.paths.length !== 1 || shape.open || shape.knots.length < 2 || mask.fillStartsWithAllPixels ||
        (shape.operation && shape.operation !== 'combine' && shape.operation !== 'exclude') ||
        (layer.mask && layer.mask.vectorMaskDensity < 1) ||
        (featherPx > 0 && isSkewed)) return null;
    function point(x, y) {
      return [((x - t[0]) * vy - (y - t[1]) * vx) * p.width / cross,
        (dx * (y - t[1]) - dy * (x - t[0])) * p.height / cross];
    }
    spec.mask = {inverted: !!mask.invert, vertices: [], inTangents: [], outTangents: []};
    if (featherPx > 0) {
      const sx = Math.abs(spec.scale[0]) / 100 || 1;
      const sy = Math.abs(spec.scale[1]) / 100 || 1;
      spec.mask.feather = [
        Math.round((featherPx / sx) * 100) / 100,
        Math.round((featherPx / sy) * 100) / 100,
      ];
    }
    for (const knot of shape.knots) {
      const k = knot.points, a = point(k[2], k[3]), l = point(k[0], k[1]), r = point(k[4], k[5]);
      spec.mask.vertices.push(a);
      spec.mask.inTangents.push([l[0] - a[0], l[1] - a[1]]);
      spec.mask.outTangents.push([r[0] - a[0], r[1] - a[1]]);
    }
  }
  return spec;
}

function format(bytes) {
  if (bytes.length < 8) return '';
  if (bytes.toString('ascii', 0, 4) === '8BPS') return {1: 'psd', 2: 'psb'}[bytes.readUInt16BE(4)] || '';
  if (bytes.readUInt32BE(0) === 0x89504e47) return 'png';
  if (bytes.readUInt16BE(0) === 0xffd8) return 'jpg';
  if (bytes.readUInt32BE(0) === 0x49492a00 || bytes.readUInt32BE(0) === 0x4d4d002a) return 'tif';
  return '';
}

async function payload(file, original) {
  if (file.linkedFile) {
    const ref = file.linkedFile;
    const locations = [ref.relativePath && path.resolve(path.dirname(original), ref.relativePath), ref.fullPath];
    for (let loc of locations) {
      if (!loc) continue;
      if (/^file:\/\//i.test(loc)) loc = decodeURI(loc.replace(/^file:\/\/\/(?=[a-z]:)/i, '').replace(/^file:\/\//i, ''));
      if (!path.isAbsolute(loc) || /^[\\/]{2}/.test(loc)) continue;
      try { return {bytes: await fs.readFile(loc), external: loc}; }
      catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
    }
  }
  const b = file.data;
  return b && b.length ? {bytes: Buffer.from(b.buffer, b.byteOffset, b.byteLength)} : null;
}

function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
const manifest = 'f2a-smart-links.json';
const groupSuffix = '_智能对象组';
const supportName = '.f2a';
const artworkExtension = /\.(?:ps[db]|png|jpe?g|tiff?)[. ]*$/i;

async function writeArtwork(directory, title, ext, bytes, transfer, usedNames) {
  const stem = title.replace(artworkExtension, '') || title;
  const base = fromPhotoshopLayer(title, '智能对象', 220, artworkExtension);
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? '' : ' (' + number + ')';
    const name = stem + suffix + title.slice(stem.length);
    if (usedNames.has(name.toLowerCase())) continue;
    const file = path.join(directory, base + suffix + '.' + ext);
    let handle;
    try { handle = await fs.open(file, 'wx'); }
    catch (error) { if (error.code === 'EEXIST') continue; throw error; }
    transfer.files.push(file);
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
    usedNames.add(name.toLowerCase());
    return {file, name, layered: ext === 'psd' || ext === 'psb'};
  }
}

// Identically named placements of one object can share an AE source.
// Renamed placements get their own file and project item.
async function extract(psdFile, candidates, smartDirectory, transfer, documentPath = psdFile, options = {}) {
  const expandAll = options && options.expandAll !== undefined ? Boolean(options.expandAll) : true;
  const allowSkew = Boolean(options && options.preserveSkew);
  const resources = [], bindings = [], dependencies = {}, usedNames = new Set();
  async function inspect(data, paths, chain, source, ancestry) {
    const instances = [], shared = new Map();
    let skipped = 0;
    for (const candidate of paths) {
      const layer = data.records[candidate.index];
      if (!expandAll && !layerHasSkew(layer)) continue;
      const spec = placement(layer, allowSkew, expandAll);
      if (!spec || layer.name !== candidate.path[candidate.path.length - 1][1]) { skipped++; continue; }
      const file = data.files.get(layer.placedLayer.id);
      if (!file) { skipped++; continue; }
      const title = layer.name || path.parse(file.name || '').name || '智能对象';
      const key = file.id + '/' + title;
      let asset = shared.get(key);
      if (!asset) {
        const content = await payload(file, source);
        const ext = content && format(content.bytes);
        if (!ext || (content.external && ancestry.indexOf(content.external) !== -1)) { skipped++; continue; }
        if (content.external) dependencies[content.external] = stamp(await fs.stat(content.external));
        const next = chain.concat([{id: file.id, layer: layer.id}]);
        if (!transfer.directory) transfer.directory = await smartDirectory();
        const item = await writeArtwork(transfer.directory, title, ext, content.bytes, transfer, usedNames);
        asset = {resource: resources.length, placements: []};
        shared.set(key, asset);
        resources.push(item);
        bindings.push({name: path.basename(item.file), chain: next, hash: digest(content.bytes)});
        if (item.layered) {
          let inner;
          try { inner = documentData(content.bytes, true); } catch (e) { /* AE can still import the document natively. */ }
          if (inner) {
            asset.readPixels = inner.psd.readPixels;
            const layout = await readLayout(item.file, false, true);
            const nested = layout && planLayout(layout, null, true);
            const paths = nested ? nested.smartObjects : [];
            if (nested) {
              const spec = options.createLayout && await options.createLayout(item.file, layout, nested, asset.resource);
              if (spec) item.layout = spec;
              else if (nested.feathers.length) item.feathers = nested.feathers;
            }
            item.children = await inspect(inner, paths, next, content.external || source,
              content.external ? ancestry.concat(content.external) : ancestry);
            if (expandAll) item.children.skipped += inner.records.filter(l => l && l.placedLayer).length - paths.length;
          }
        } else asset.readPixels = () => decodeImageRgba(content.bytes, ext);
      }
      const instance = Object.assign({path: candidate.path, resource: asset.resource}, spec);
      if (candidate.ranged) instance.ranged = true;
      instances.push(instance);
      const plan = registrationPlan(layer, data.psd);
      if (plan && layer.readPixels) asset.placements.push({layer, instance, plan});
    }
    // Decode a shared source once and measure each placement against its own PSD pixels.
    for (const asset of shared.values()) {
      if (!asset.placements.length || !asset.readPixels) continue;
      let sourcePixels;
      try { sourcePixels = await asset.readPixels(); } catch (error) { continue; }
      for (const {layer, instance, plan} of asset.placements) {
        let cached;
        try { cached = layer.readPixels(); } catch (error) { continue; }
        calibrate(layer, instance, plan, cached, sourcePixels);
      }
    }
    return {instances, skipped};
  }
  const bytes = await fs.readFile(psdFile);
  let data;
  try { data = documentData(bytes, true); } catch (e) { /* Keep the native layer when its source cannot be decoded. */ }
  // Read the current selection from the PSD copy, but resolve relative image links beside the user's document.
  const tree = data ? await inspect(data, candidates, [], documentPath, [documentPath]) : {instances: [], skipped: candidates.length};
  return {job: Object.assign({resources}, tree), bindings, dependencies};
}

function stamp(stat) { return stat.size + ':' + stat.mtimeMs; }

async function atomicWrite(file, bytes, previous) {
  // AE can reuse a cached frame even across reload() and project reopen
  // if a footage file is replaced twice in the same second.
  if (previous) {
    const next = (Math.floor(previous.mtimeMs / 1000) + 1) * 1000;
    const wait = next - Date.now();
    if (wait > 0 && wait <= 1000) await new Promise(resolve => setTimeout(resolve, wait));
  }
  const tmp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  try { await fs.writeFile(tmp, bytes, {flag: 'wx'}); await fs.rename(tmp, file); }
  finally { await fs.unlink(tmp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
}

function structure(layout) {
  const tree = nodes => nodes.map(n => [n.index, n.id, n.name, n.clipped, n.children && tree(n.children)]);
  return digest(JSON.stringify([layout.width, layout.height, layout.depth, tree(layout.roots)]));
}

function sheetKeys(plan) {
  return plan.masks.map(m => 'M' + m.node.index).concat(plan.carriers.map(c => c.key)).join(',');
}

function maskBinding(file, layout, plan, bytes) {
  return {dir: path.basename(path.dirname(file)), name: path.basename(file),
    structure: structure(layout), keys: sheetKeys(plan), hash: digest(bytes)};
}

async function refreshSheet(file, directory, sheet, selection) {
  if (!/^PSD-[a-zA-Z0-9]{6}$/.test(sheet.dir) || !/^Masks-[0-9a-f]{8}\.psd$/.test(sheet.name)) return;
  const layout = await readLayout(file, false, true);
  // A structural edit needs a new import. Never attach an existing AE
  // layer to another group's mask just because its index was reused.
  if (!layout || structure(layout) !== sheet.structure) return;
  const plan = planLayout(layout, selection, false);
  if (sheetKeys(plan) !== sheet.keys) return;
  const folder = selection ? directory : path.join(directory, supportName, sheet.dir);
  const target = path.join(folder, sheet.name);
  let previous;
  try { previous = await fs.stat(target); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const content = await maskBytes(file, layout, plan.masks, plan.carriers), hash = digest(content);
  if (hash === sheet.hash) return;
  await atomicWrite(target, content, previous);
  return {file: target, asset: sheet, hash};
}

async function refreshSource(source, items, reload) {
  let now;
  try { now = stamp(await fs.stat(source)); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  const changed = [], stamps = {};
  for (const item of items) {
    let dirty = item.data.stamp !== now;
    for (const dep of Object.keys(item.data.dependencies || {})) {
      if (!stamps[dep]) {
        try { stamps[dep] = stamp(await fs.stat(dep)); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      if (stamps[dep] && stamps[dep] !== item.data.dependencies[dep]) dirty = true;
    }
    if (dirty) changed.push(item);
  }
  if (!changed.length) return;
  const cache = new Map(), updates = [];
  let root;
  async function resolve(doc, chain, parent) {
    const step = chain[0], current = step.layer && doc.records.find(l => l && l.id === step.layer && l.placedLayer);
    const file = (current && doc.files.get(current.placedLayer.id)) || doc.files.get(step.id);
    if (!file) return null;
    let data = cache.get(file);
    if (!data) { data = await payload(file, parent); if (!data) return null; cache.set(file, data); }
    if (data.external && !stamps[data.external]) stamps[data.external] = stamp(await fs.stat(data.external));
    if (chain.length === 1) return data;
    if (!data.doc) {
      if (!['psd', 'psb'].includes(format(data.bytes))) return null;
      data.doc = documentData(data.bytes);
    }
    return resolve(data.doc, chain.slice(1), data.external || parent);
  }
  for (const item of changed) {
    if (item.data.sheet) {
      const update = await refreshSheet(source, item.directory, item.data.sheet, item.data.selection);
      if (update) updates.push(update);
      continue;
    }
    if (!root) root = documentData(await fs.readFile(source));
    for (const asset of item.data.assets) {
      const data = await resolve(root, asset.chain, source);
      if (!data || path.extname(asset.name) !== '.' + format(data.bytes)) continue;
      if (!data.hash) data.hash = digest(data.bytes);
      if (data.hash === asset.hash) continue;
      const file = path.join(item.directory, path.basename(asset.name));
      // AE may have kept the native rendering and discarded this extraction.
      let previous;
      try { previous = await fs.stat(file); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      await atomicWrite(file, data.bytes, previous);
      const sheet = asset.sheet && await refreshSheet(file, item.directory, asset.sheet);
      updates.push({file, asset, hash: data.hash});
      if (sheet) updates.push(sheet);
    }
  }
  if (updates.length) await reload(updates.map(update => update.file));
  for (const update of updates) update.asset.hash = update.hash;
  for (const item of changed) {
    const updated = Object.assign({}, item.data, {stamp: now, dependencies: stamps});
    await atomicWrite(item.file, JSON.stringify(updated));
    item.data = updated;
  }
}

function linkedSources() {
  let lastProject, entries = [];
  const maskIndex = '.f2a-masks.json';
  async function register(supportDirectory, data) {
    const file = path.join(supportDirectory, data.sheet ? maskIndex : 'links-' + crypto.randomBytes(12).toString('hex') + '.json');
    await atomicWrite(file, JSON.stringify(data));
    lastProject = null;
    return file;
  }
  async function refresh(project, getDirectories, reload) {
    if (lastProject !== project) {
      const found = [];
      async function readIndex(file, directory) {
        try {
          const data = JSON.parse(await fs.readFile(file, 'utf8'));
          if (path.basename(file) === maskIndex &&
              (!data.sheet || data.sheet.dir !== path.basename(directory) || !Array.isArray(data.selection))) return;
          found.push({file, directory, data});
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      for (const dir of await getDirectories()) {
        if (/^PSD-[a-zA-Z0-9]{6}$/.test(path.basename(dir))) {
          await readIndex(path.join(dir, maskIndex), dir);
          continue;
        }
        if (path.basename(dir) === 'Smart Objects') {
          await readIndex(path.join(dir, manifest), dir); // Projects sent before the named group folder.
          continue;
        }
        const support = path.join(dir, supportName);
        let names;
        try { names = await fs.readdir(support); }
        catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        for (const name of names) {
          if (/^links-[a-f0-9]+\.json$/.test(name)) await readIndex(path.join(support, name), dir);
        }
      }
      entries = found;
      lastProject = project;
    }
    const groups = new Map();
    for (const entry of entries) {
      if (!groups.has(entry.data.source)) groups.set(entry.data.source, []);
      groups.get(entry.data.source).push(entry);
    }
    for (const [source, items] of groups) {
      // One PSD can be halfway through a Photoshop save while others are ready.
      try { await refreshSource(source, items, reload); }
      catch (error) { console.warn('[Photoshop smart object refresh]', source, error.message); }
    }
  }
  return {register, refresh};
}

module.exports = {extract, linkedSources, stamp, groupSuffix, supportName, maskBinding};
