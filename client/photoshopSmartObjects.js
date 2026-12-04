'use strict';

const fs = require('./cepFiles.js');
const path = require('path');
const crypto = require('crypto');
const safeName = require('../host/figma/aeFilename.js');

function documentData(bytes) {
  const psd = require('../scripts/psd/ag-psd.cjs').readPsd(bytes, {
    skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true,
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

function placement(layer) {
  const p = layer && layer.placedLayer;
  if (!p || !(p.width > 0 && p.height > 0) || !flatWarp(p.warp, p.width, p.height) ||
      (p.filter && p.filter.enabled !== false) || p.comp >= 0 || p.frameCount > 1 ||
      (layer.mask && !layer.mask.disabled && !layer.mask.fromVectorData) ||
      (layer.realMask && !layer.realMask.disabled) || (layer.effects && !layer.effects.disabled)) return null;
  const t = p.nonAffineTransform || p.transform;
  if (!t || t.length !== 8 || !t.every(Number.isFinite)) return null;
  const dx = t[2] - t[0], dy = t[3] - t[1], vx = t[6] - t[0], vy = t[7] - t[1];
  const u = Math.hypot(dx, dy), v = Math.hypot(vx, vy), cross = dx * vy - dy * vx;
  if (!u || !v || Math.abs(dx * vx + dy * vy) > u * v * 0.000001 ||
      Math.abs(t[4] - t[2] - vx) > 0.001 || Math.abs(t[5] - t[3] - vy) > 0.001) return null;
  const spec = {width: p.width, height: p.height, position: [(t[0] + t[4]) / 2, (t[1] + t[5]) / 2],
    scale: [100 * u / p.width, (cross < 0 ? -100 : 100) * v / p.height], rotation: Math.atan2(dy, dx) * 180 / Math.PI};
  // A single flip has two equivalent AE decompositions. Keep a horizontal
  // reflection horizontal when that avoids an extra half turn.
  if (cross < 0 && Math.abs(spec.rotation) > 90) {
    spec.scale = [-spec.scale[0], -spec.scale[1]];
    spec.rotation += spec.rotation < 0 ? 180 : -180;
  }
  const mask = layer.vectorMask;
  if (mask && !mask.disable) {
    const shape = mask.paths[0];
    if (mask.paths.length !== 1 || shape.open || shape.knots.length < 2 || mask.fillStartsWithAllPixels ||
        (shape.operation && shape.operation !== 'combine' && shape.operation !== 'exclude') ||
        (layer.mask && (layer.mask.vectorMaskFeather || layer.mask.vectorMaskDensity < 1))) return null;
    function point(x, y) {
      return [((x - t[0]) * vy - (y - t[1]) * vx) * p.width / cross,
        (dx * (y - t[1]) - dy * (x - t[0])) * p.height / cross];
    }
    spec.mask = {inverted: !!mask.invert, vertices: [], inTangents: [], outTangents: []};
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

// A nested document is imported directly by AE. Its pixel clipping stacks
// have their own comp. Only match paths which the native importer exposes.
function nestedPaths(doc) {
  const candidates = [], indices = new Map(doc.records.map((layer, i) => [layer, i]));
  function walk(layers, parent) {
    let row = 0;
    for (let i = layers.length - 1; i >= 0;) {
      const clips = [];
      while (i > 0 && layers[i].clipping) clips.push(layers[i--]);
      const base = layers[i--];
      if (clips.length && (base.children || clips.some(l => l.children))) {
        row += 1 + clips.filter(l => l.children).length;
        continue;
      }
      const outer = parent.concat([[++row, base.name]]);
      clips.concat(base).forEach((layer, j) => {
        const target = clips.length ? outer.concat([[j + 1, layer.name]]) : outer;
        if (layer.placedLayer) candidates.push({path: target, index: indices.get(layer)});
        if (layer.children) walk(layer.children, target);
      });
    }
  }
  walk(doc.psd.children || [], []);
  return candidates;
}

function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
const manifest = 'f2a-smart-links.json';
const directoryName = 'Smart Objects';

// Keep source documents and artwork out of the JSX argument. Instances in the
// same document share an AE source but retain independent placement records.
async function extract(psdFile, candidates, assetDirectory, transfer, documentPath = psdFile) {
  const resources = [], bindings = [], dependencies = {};
  async function inspect(data, paths, chain, source, ancestry) {
    const instances = [], shared = new Map();
    let skipped = 0;
    for (const candidate of paths) {
      const layer = data.records[candidate.index], spec = placement(layer);
      if (!spec || layer.name !== candidate.path[candidate.path.length - 1][1]) { skipped++; continue; }
      const file = data.files.get(layer.placedLayer.id);
      if (!file) { skipped++; continue; }
      let resource = shared.get(file.id);
      if (resource === undefined) {
        const content = await payload(file, source);
        const ext = content && format(content.bytes);
        if (!ext || (content.external && ancestry.indexOf(content.external) !== -1)) { skipped++; continue; }
        if (content.external) dependencies[content.external] = stamp(await fs.stat(content.external));
        const next = chain.concat([{id: file.id, layer: layer.id}]);
        const filename = 'SO-' + (resources.length + 1) + '-' + safeName(path.parse(file.name || layer.name).name, 'Image', 64) + '.' + ext;
        if (!transfer.directory) {
          transfer.directory = path.join(await assetDirectory(), directoryName);
          await fs.mkdir(transfer.directory);
        }
        const item = {file: path.join(transfer.directory, filename), name: file.name || layer.name,
          layered: ext === 'psd' || ext === 'psb'};
        transfer.files.push(item.file);
        await fs.writeFile(item.file, content.bytes, {flag: 'wx'});
        resource = resources.length;
        shared.set(file.id, resource);
        resources.push(item);
        bindings.push({name: filename, chain: next, hash: digest(content.bytes)});
        if (item.layered) {
          let inner;
          try { inner = documentData(content.bytes); } catch (e) { /* AE can still import the document natively. */ }
          if (inner) {
            const paths = nestedPaths(inner);
            item.children = await inspect(inner, paths, next, content.external || source,
              content.external ? ancestry.concat(content.external) : ancestry);
            item.children.skipped += inner.records.filter(l => l && l.placedLayer).length - paths.length;
          }
        }
      }
      instances.push(Object.assign({path: candidate.path, resource}, spec));
    }
    return {instances, skipped};
  }
  const bytes = await fs.readFile(psdFile);
  let data;
  try { data = documentData(bytes); } catch (e) { /* Keep the native layer when its source cannot be decoded. */ }
  // Read the current selection from the PSD copy, but resolve relative image links beside the user's document.
  const tree = data ? await inspect(data, candidates, [], documentPath, [documentPath]) : {instances: [], skipped: candidates.length};
  return {job: Object.assign({resources}, tree), bindings, dependencies};
}

function stamp(stat) { return stat.size + ':' + stat.mtimeMs; }

async function atomicWrite(file, bytes) {
  const tmp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  try { await fs.writeFile(tmp, bytes, {flag: 'wx'}); await fs.rename(tmp, file); }
  finally { await fs.unlink(tmp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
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
  const root = documentData(await fs.readFile(source)), cache = new Map(), updates = [];
  async function resolve(doc, chain, parent) {
    const step = chain[0], fallback = step.layer && doc.records.find(l => l && l.id === step.layer && l.placedLayer);
    const file = doc.files.get(step.id) || (fallback && doc.files.get(fallback.placedLayer.id));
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
    for (const asset of item.data.assets) {
      const data = await resolve(root, asset.chain, source);
      if (!data || path.extname(asset.name) !== '.' + format(data.bytes)) continue;
      if (!data.hash) data.hash = digest(data.bytes);
      if (data.hash === asset.hash) continue;
      const file = path.join(path.dirname(item.file), path.basename(asset.name));
      // AE may have kept the native rendering and discarded this extraction.
      try { await fs.stat(file); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      await atomicWrite(file, data.bytes);
      updates.push({file, asset, hash: data.hash});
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

// The project keeps a small index alongside each linked transfer. Reopening
// the panels can therefore refresh an existing AEP, including after a restart.
function linkedSources() {
  let lastProject, entries = [];
  async function register(directory, data) {
    const file = path.join(directory, manifest);
    await atomicWrite(file, JSON.stringify(data));
    lastProject = null;
    return file;
  }
  async function refresh(project, getDirectories, reload) {
    if (lastProject !== project) {
      const found = [];
      for (const dir of await getDirectories()) {
        const file = path.join(dir, manifest);
        try { found.push({file, data: JSON.parse(await fs.readFile(file, 'utf8'))}); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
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

module.exports = {extract, linkedSources, stamp};
