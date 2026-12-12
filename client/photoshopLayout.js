'use strict';

// Read PSD layer records and locate compressed channels without loading the artwork.
const fs = require('./cepFiles.js');
const path = require('path');
const zlib = require('zlib');
const {promisify} = require('util');
const inflate = promisify(zlib.inflate), deflate = promisify(zlib.deflate);

const adjustmentTags = new Set('brit levl curv expA vibA hue2 blnc blwh phfl mixr clrL nvrt post thrs grdm selc CgEd'.split(' '));
const pixelTags = new Set('luni lyid lyvr lclr lspf lnsr fxrp iOpa clbl infx knko tsly lsct lsdk shmd'.split(' '));
const largeTags = new Set('LMsk Lr16 Lr32 Layr Mt16 Mt32 Mtrn Alph FMsk lnk2 FEid FXid PxSD cinf'.split(' '));
// Photoshop's mask feather is Gaussian sigma in px; AE's Mask Feather matches at ~2.6x sigma.
const AE_FEATHER_SCALE = 2.6;

function aeMaskFeather(psFeather) {
  if (!(typeof psFeather === 'number' && Number.isFinite(psFeather) && psFeather > 0)) return 0;
  return Math.round(psFeather * AE_FEATHER_SCALE * 100) / 100;
}

function readMaskParams(mask, channels) {
  if (!mask || mask.length < 19 || !(mask[17] & 16)) return null;
  function decodeAt(offset) {
    if (offset >= mask.length) return null;
    const params = mask[offset];
    if (!params || (params & ~0x0f)) return null;
    let pos = offset + 1;
    const out = {};
    if (params & 1) { if (pos + 1 > mask.length) return null; out.userMaskDensity = mask[pos] / 255; pos += 1; }
    if (params & 2) { if (pos + 8 > mask.length) return null; out.userMaskFeather = mask.readDoubleBE(pos); pos += 8; }
    if (params & 4) { if (pos + 1 > mask.length) return null; out.vectorMaskDensity = mask[pos] / 255; pos += 1; }
    if (params & 8) { if (pos + 8 > mask.length) return null; out.vectorMaskFeather = mask.readDoubleBE(pos); pos += 8; }
    const remaining = mask.length - pos;
    if (remaining < 0 || remaining > 4) return null;
    return out;
  }
  const hasReal = Array.isArray(channels) && channels.some(c => c.id === -3);
  if (hasReal && mask.length >= 36) return decodeAt(36);
  if (mask.length >= 36) {
    const withReal = decodeAt(36);
    if (withReal) return withReal;
  }
  return decodeAt(18);
}

async function readLayout(file, inspectSubset = false, nested = false) {
  const input = await fs.open(file, 'r');
  let cache = Buffer.alloc(0), start = 0;
  const stat = await input.stat(), size = stat.size;
  async function bytes(at, len) {
    if (at < 0 || len < 0 || at + len > size) throw Error('PSD 图层记录不完整。');
    if (at < start || at + len > start + cache.length) {
      cache = Buffer.allocUnsafe(Math.min(size - at, Math.max(65536, len)));
      const read = await input.read(cache, 0, cache.length, at);
      cache = cache.subarray(0, read.bytesRead);
      start = at;
      if (cache.length < len) throw Error('无法读取 PSD 图层记录。');
    }
    return cache.subarray(at - start, at - start + len);
  }
  const u32 = async at => (await bytes(at, 4)).readUInt32BE(0);
  try {
    if (size < 38) return null;
    const h = await bytes(0, 26);
    const height = h.readUInt32BE(14), width = h.readUInt32BE(18), depth = h.readUInt16BE(22);
    const psb = nested && h.readUInt16BE(4) === 2;
    if (h.toString('ascii', 0, 4) !== '8BPS' || (!psb && h.readUInt16BE(4) !== 1) || ![8, 16, 32].includes(depth)) return null;
    // PSB widens section sizes and channel lengths, but not mask or range sizes.
    const lengthSize = psb ? 8 : 4;
    const u64 = async pos => (await u32(pos)) * 4294967296 + await u32(pos + 4);
    const sectionSize = psb ? u64 : u32;
    async function tagAt(pos) {
      const tag = await bytes(pos, 12), key = tag.toString('ascii', 4, 8);
      const wide = tag.toString('ascii', 0, 4) === '8B64' || (psb && largeTags.has(key));
      return {key, nbytes: wide ? await u64(pos + 8) : tag.readUInt32BE(8), start: pos + (wide ? 16 : 12)};
    }
    let at = 30 + await u32(26);
    const resourcesEnd = at + 4 + await u32(at);
    let subset = inspectSubset && depth === 8 && h.readUInt16BE(24) === 3;
    const docChannels = h.readUInt16BE(12);
    subset = subset && (docChannels === 3 || docChannels === 4);
    // Layer comps and animation resources can override a layer's position or visibility.
    for (let pos = at + 4; subset && pos < resourcesEnd;) {
      if (pos + 7 > resourcesEnd) { subset = false; break; }
      const tag = await bytes(pos, 7);
      const id = tag.readUInt16BE(4);
      if (tag.toString('ascii', 0, 4) !== '8BIM' || id === 1065 || id === 1075 || id === 4000) { subset = false; break; }
      pos += 6 + Math.ceil((tag[6] + 1) / 2) * 2;
      if (pos + 4 > resourcesEnd) { subset = false; break; }
      const length = await u32(pos);
      pos += 4 + length + length % 2;
      if (pos > resourcesEnd) subset = false;
    }
    at = resourcesEnd;
    const end = at + lengthSize + await sectionSize(at);
    if (end <= at + lengthSize) return null;
    at += lengthSize;
    let len = await sectionSize(at), recordsAt = at + lengthSize;
    // 16/32-bit Photoshop files can keep their layer records in a tagged block.
    if (depth !== 8 || !len) {
      let pos = recordsAt + len;
      if (pos + 4 <= end) pos += 4 + await u32(pos);
      while (pos + 12 <= end) {
        const {key, nbytes: n, start} = await tagAt(pos);
        if (key === (depth === 16 ? 'Lr16' : depth === 32 ? 'Lr32' : 'Layr')) {
          recordsAt = start; len = n; break;
        }
        pos = start + Math.ceil(n / 4) * 4;
      }
    }
    if (!len) return null;
    at = recordsAt;
    const signedCount = (await bytes(at, 2)).readInt16BE(0), count = Math.abs(signedCount), records = [];
    const ids = new Map();
    at += 2;
    for (let i = 0; i < count; i++) {
      const recordAt = at, channels = [], n = (await bytes(at, 18)).readUInt16BE(16);
      at += 18;
      const stride = lengthSize + 2, header = stride * n, info = await bytes(at, header + 16);
      for (let j = 0; j < header; j += stride) {
        const high = psb ? info.readUInt32BE(j + 2) * 4294967296 : 0;
        channels.push({id: info.readInt16BE(j), len: high + info.readUInt32BE(j + stride - 4)});
      }
      at += header;
      const layer = {index: i, recordAt, simple: true, clipAt: at + 9, clipped: info[header + 9] === 1, channels,
        blend: info.toString('ascii', header + 4, header + 8), backdrop: false};
      const extraEnd = at + 16 + info.readUInt32BE(header + 12);
      layer.recordLength = extraEnd - recordAt;
      at += 16;
      const maskLen = await u32(at);
      if (maskLen >= 18) layer.mask = Buffer.from(await bytes(at + 4, maskLen));
      at += 4 + maskLen;
      const rangeLength = await u32(at);
      const ranges = await bytes(at + 4, rangeLength);
      for (let k = 0; k + 4 <= ranges.length; k += 4) {
        if (ranges.readUInt32BE(k) === 0x0000ffff) continue;
        layer.hasBlendRanges = layer.backdrop = true;
        if (k === 0) layer.sourceGray = Array.from(ranges.subarray(0, 4));
        else if (k === 4) layer.destinationGray = Array.from(ranges.subarray(4, 8));
        else layer.channelRanges = true;
      }
      at += 4 + rangeLength;
      const nameLen = (await bytes(at, 1))[0];
      layer.name = (await bytes(at + 1, nameLen)).toString('latin1');
      at += Math.ceil((nameLen + 1) / 4) * 4;
      while (at + 12 <= extraEnd) {
        const {key, nbytes, start} = await tagAt(at);
        at = start;
        if (subset && !pixelTags.has(key)) layer.simple = false;
        if (key === 'artb' || key === 'artd' || key === 'abdd') subset = false;
        if (key === 'shmd' && subset) {
          let pos = at + 4, remaining = nbytes >= 4 ? await u32(at) : 0;
          while (remaining-- && layer.simple) {
            if (pos + 16 > at + nbytes) { layer.simple = false; break; }
            const meta = await bytes(pos, 16);
            layer.simple = meta.toString('ascii', 0, 8) === '8BIMcust';
            pos += 16 + meta.readUInt32BE(12);
          }
        } else if (subset && key === 'lyid' && nbytes === 4) {
          const id = await u32(at);
          if (ids.has(id)) ids.get(id).id = 0;
          else { ids.set(id, layer); layer.id = id; }
        } else if (key === 'luni' && nbytes >= 4) {
          const textLength = Math.min(await u32(at) * 2, nbytes - 4);
          layer.name = Buffer.from(await bytes(at + 4, textLength)).swap16().toString('utf16le').replace(/\0+$/, '');
        } else if ((key === 'lsct' || key === 'lsdk') && nbytes >= 4) {
          layer.section = await u32(at);
          if (nbytes >= 12) layer.blend = (await bytes(at + 8, 4)).toString('ascii');
        } else if ((key === 'vmsk' || key === 'vsms') && nbytes >= 8) {
          layer.vectorMask = !(await u32(at + 4) & 4);
        } else if (key === 'SoLd' || key === 'SoLE' || key === 'PlLd') {
          layer.placed = true;
        } else if (key === 'clbl' && nbytes) {
          layer.separateClips = (await bytes(at, 1))[0] === 0;
        } else if (key === 'iOpa' && nbytes) {
          layer.fill = (await bytes(at, 1))[0];
        } else if (key === 'knko' && nbytes) {
          layer.knockout = (await bytes(at, 1))[0];
          if (layer.knockout) layer.backdrop = true;
        } else if (key === 'lrFX' || key === 'lfx2' || key === 'lmfx') {
          layer.styles = true;
        } else if (adjustmentTags.has(key) || key === 'hue ' || key === 'brst') {
          layer.adjusted = true;
          layer.backdrop = true;
        }
        at += nbytes + nbytes % 2;
      }
      at = extraEnd;
      if (layer.vectorMask && layer.mask && !((layer.mask[17] & 8) && (layer.mask[17] & 2))) {
        const params = readMaskParams(layer.mask, layer.channels);
        if (params && params.vectorMaskFeather > 0 && Number.isFinite(params.vectorMaskFeather)) {
          layer.vectorMaskFeather = params.vectorMaskFeather;
        }
      }
      records.push(layer);
    }
    for (const layer of records) for (const channel of layer.channels) {
      channel.at = at;
      at += channel.len;
    }
    if (at > recordsAt + len) throw Error('PSD 通道数据不完整。');
    const roots = [], stack = [{children: roots}];
    for (const layer of records.reverse()) {
      if (layer.section === 3) { stack.pop().endRecord = layer; continue; }
      stack[stack.length - 1].children.push(layer);
      if (layer.section === 1 || layer.section === 2) { layer.children = []; stack.push(layer); }
    }
    return {width, height, depth, roots, psb, subset: subset && recordsAt === resourcesEnd + 8,
      resourcesEnd, docChannels, signedCount, size, modified: Math.floor(stat.mtimeMs / 1000)};
  } finally { await input.close(); }
}

// Project both versions of the native tree before any AE layer is moved.
// A pixel clipping base becomes a precomp. AE omits the layers clipped to a
// group from its timeline, but creates their source footage in the project.
function planLayout(layout, selection, expandSmartObjects) {
  const stacks = [], masks = [], offsets = [], ranges = [], feathers = [];
  const smartObjects = [], knockouts = [];
  function recordFeather(node, path, donor) {
    const feather = aeMaskFeather(node && node.vectorMaskFeather);
    if (!feather || !path) return;
    feathers.push(donor ? {path, feather, donor: true} : {path, feather});
  }
  function independent(node, inspectStyles = false) {
    return !node.backdrop && (!node.styles || (inspectStyles && !node.children)) &&
      (node.blend === 'norm' || node.blend === 'pass') &&
      (!node.children || node.children.every(child => independent(child, inspectStyles)));
  }
  function selected(entry) {
    return entry && (entry.selected || entry.children || (entry.clipping && entry.clipping.some(selected)));
  }
  function complete(entry) {
    return entry.selected || (entry.clipping && entry.clipping.every(complete));
  }
  function recordKnockout(base, path, layers, folder, scope, members, throughRoot) {
    // A normal folder bounds both knockout modes. Deep knockout crosses
    // pass-through folders until it reaches an isolated group or the root.
    const deep = base.knockout === 2;
    if ((!deep && base.knockout !== 1) || !(base.fill < 255) || base.blend !== 'norm' || base.children ||
        base.adjusted || base.styles || base.placed || base.hasBlendRanges ||
        base.separateClips || (members && !members.every(selected))) return;
    const pass = folder && folder.blend === 'pass';
    const restore = pass && !deep && layers.some(n => n.knockout === 2);
    const isolate = !!pass && !deep && !restore;
    const cut = {path, isolate};
    if (folder) {
      if (scope || folder.clipped || folder.styles || folder.backdrop || (!pass && folder.blend !== 'norm')) return;
      if (isolate && (folder.mask || !layers.every(n => n === base || independent(n)))) return;
      if (deep && pass) cut.pass = true;
      if (restore) cut.restore = true;
    }
    if (!folder || (deep && throughRoot)) {
      const last = layout.roots[layout.roots.length - 1];
      // A real PSD Background must remain visible through the hole.
      if (!last.children && !last.channels.some(c => c.id === -1)) {
        if ((!folder && layout.roots.length < 3) || (selection && !selection.every(complete))) return;
        cut.background = true;
      }
    }
    knockouts.push(cut);
  }
  function indexed(entry, index, children) {
    return children ? {...entry, index, children} : {...entry, index};
  }
  function visit(layers, original, donor, scope, final, folder, throughRoot = true) {
    const retained = scope && [];
    let i = 0, originalIndex = 0, donorIndex = 0, finalIndex = 0, selectionIndex = 0;
    function step(parent, index, node) {
      const ref = [index, node.name];
      // AE localizes the full-canvas Photoshop Background when it imports it.
      if (!node.index && !node.children && !node.channels.some(c => c.id === -1)) ref.push(true);
      return parent.concat([ref]);
    }
    function smartPath(parent, index, node) {
      return expandSmartObjects && step(parent, index, node);
    }
    function child(node, a, b, scope, finalPath) {
      if (a) recordFeather(node, a, false);
      else if (b) recordFeather(node, b, true);
      if (expandSmartObjects && node.placed) {
        const instance = {index: node.index, path: finalPath};
        if (node.hasBlendRanges) instance.ranged = true;
        smartObjects.push(instance);
      }
      if (!node.children) return;
      if (node.mask && !(node.mask[17] & 2) && !(node.vectorMask && (node.mask[17] & 8)) &&
          node.channels.some(c => c.id === -2)) {
        // AE can inspect the actual enabled styles before isolating a masked group.
        masks.push({node, original: a, independent: independent(node, true)});
      }
      return visit(node.children, a, b, scope, finalPath, node, throughRoot && node.blend === 'pass');
    }
    while (i < layers.length) {
      const first = i;
      while (i + 1 < layers.length && layers[i].clipped) i++;
      const base = layers[i++];
      const clips = layers.slice(first, i - 1);
      const entry = scope && scope[selectionIndex++];
      const include = !scope || selected(entry);
      // The underlying range sees the complete composite below the group.
      // A partial selection or a pass-through parent may change that backdrop.
      let under;
      if (include && !folder && base.children && base.blend === 'norm' && base.destinationGray &&
          !base.channelRanges && !base.styles && i < layers.length &&
          (!scope || scope.slice(selectionIndex).every(complete)) &&
          layers.slice(i).every(n => !n.knockout)) under = base.destinationGray;
      if (!clips.length || (!base.children && !clips.some(node => node.children))) {
        const a = step(original, ++originalIndex, base), b = step(donor, ++donorIndex, base);
        finalIndex++;
        if (!include) continue;
        const target = smartPath(final, finalIndex, base);
        const members = entry && entry.clipping;
        if (clips.length) {
          clips.concat(base).forEach((node, j) => {
            if (!members || selected(members[j])) {
              recordFeather(node, step(a, j + 1, node), false);
              if (expandSmartObjects && node.placed) {
                const instance = {index: node.index, path: step(target, j + 1, node)};
                const baseOnly = members && !members.slice(0, -1).some(selected);
                if (node.hasBlendRanges && (node !== base || base.separateClips || baseOnly)) instance.ranged = true;
                smartObjects.push(instance);
              }
            }
          });
        }
        const children = !clips.length || base.children ? child(base, a, b, entry && entry.children, target) : undefined;
        if (base.knockout) recordKnockout(base, a, layers, folder, scope, members, throughRoot);
        const retainedEntry = retained && indexed(entry, finalIndex, children);
        if (base.children && base.blend === 'norm' && (base.sourceGray || under)) {
          ranges.push({path: a, gray: base.sourceGray, under});
        } else if (clips.length && (base.hasBlendRanges || (base.separateClips &&
            (base.blend !== 'norm' || base.fill < 255)))) {
          // AE puts the blending options on the clipping precomp, but the
          // actual gray/RGB and underlying ranges live on the PSD footage.
          const range = {path: a, gray: base.sourceGray, native: true};
          if (base.separateClips) {
            range.separate = true;
            // A destination-only range on a normal base filters the finished
            // stack. A source range filters the base before the clips blend.
            if (!base.sourceGray && !base.channelRanges && base.blend === 'norm' &&
                !(base.fill < 255)) range.destinationOnly = true;
            else if (!folder && !base.styles && !base.placed && !base.vectorMask &&
                (clips.length > 1 || !base.hasBlendRanges || base.destinationGray)) {
              range.composite = true;
            }
          }
          if (expandSmartObjects && base.placed) range.smart = true;
          // A selected base still needs the wrapper's blending options
          // until AE reconnects it to the original PSD layer.
          if (members && selected(members[clips.length])) retainedEntry.keepBaseOptions = true;
          ranges.push(range);
        } else if (clips.length && !base.adjusted && !base.placed && !base.vectorMask &&
            (!members || (selected(members[clips.length]) && members.slice(0, -1).some(selected)))) {
          ranges.push({path: a, coverage: true});
        }
        if (retained) retained.push(retainedEntry);
        continue;
      }
      // AE leaves clipped folders at the same level. Only the consecutive
      // pixel clips immediately above a pixel base survive inside a native comp.
      const present = clips.map(node => node.children ? step(original, ++originalIndex, node) : null);
      const a = step(original, ++originalIndex, base);
      const members = entry && entry.clipping;
      if (include && entry && (!members || members.length !== clips.length + 1)) {
        throw Error('PSD 剪贴结构与选区不一致。');
      }
      let bottom = clips.length;
      if (!base.children) while (bottom && !clips[bottom - 1].children) bottom--;
      // A base already exposed as its own layer keeps its native attributes.
      // A base inside a pixel clipping precomp can have its blending moved to the wrapper.
      const baseOnly = members && bottom === clips.length && !members.slice(0, -1).some(selected);
      if (!include || baseOnly) {
        // The original and the donor both keep this stack in its native layout.
        const span = 1 + clips.filter(node => node.children).length;
        donorIndex += span;
        finalIndex += span;
        if (include) {
          const last = members[clips.length];
          const children = child(base, a, step(donor, donorIndex, base), last.children, smartPath(final, finalIndex, base));
          retained.push(indexed(last, finalIndex, children));
        }
        continue;
      }
      for (let j = bottom; j < clips.length; j++) present[j] = step(a, j - bottom + 1, clips[j]);
      const top = clips.map(node => step(donor, ++donorIndex, node));
      const b = step(donor, ++donorIndex, base);
      const keepMembers = members && [];
      // Clipped groups already exist alongside the base in AE's original import.
      const needsDonor = clips.some(node => !node.children);
      const wrapper = smartPath(final, finalIndex + 1, base);
      for (let j = 0; j < clips.length; j++) {
        const clip = clips[j], member = members && members[j];
        if (needsDonor) offsets.push(clip.clipAt);
        if (!members || selected(member)) {
          const children = child(clip, present[j], top[j], member && member.children, smartPath(wrapper, j + 1, clip));
          if (keepMembers) keepMembers.push(indexed(member, j + 1, children));
        }
      }
      const last = members && members[clips.length];
      if (!members || selected(last)) {
        const children = child(base, a, b, last && last.children, smartPath(wrapper, clips.length + 1, base));
        if (clips.length - bottom > 0) recordFeather(base, b, true);
        if (keepMembers) keepMembers.push(indexed(last, clips.length + 1, children));
      }
      finalIndex++;
      if (retained) retained.push({...entry, index: finalIndex, clipping: keepMembers});
      // A source-only gray range on an otherwise independent pass-through
      // folder can be evaluated on the complete stack without its backdrop.
      const simpleFolder = base.children && base.blend === 'pass' && base.sourceGray && !base.styles && !base.mask &&
        !base.adjusted && !base.knockout && !base.destinationGray && !base.channelRanges &&
        base.children.every(n => independent(n));
      stacks.push({base: a, donorBase: b, top, present, unwrap: clips.length - bottom,
        independent: (independent(base) || !!simpleFolder) && clips.every(clip => independent(clip)), gray: base.sourceGray, under});
    }
    if (scope && selectionIndex !== scope.length) {
      throw Error('PSD 图层结构与选区不一致。');
    }
    return retained;
  }
  const retained = visit(layout.roots, [], [], selection, []);
  return {stacks, masks, ranges, knockouts, feathers, offsets, smartObjects, selection: retained};
}

function word(value) { const b = Buffer.alloc(2); b.writeUInt16BE(value & 65535); return b; }
function long(value) { const b = Buffer.alloc(4); b.writeUInt32BE(value >>> 0); return b; }
function pascal(name) {
  const b = Buffer.alloc(Math.ceil((name.length + 1) / 4) * 4);
  b[0] = name.length; b.write(name, 1, 'ascii'); return b;
}

function whiteChannel(width, height, depth) {
  const row = Buffer.alloc(width * depth / 8, 255);
  const stream = zlib.createDeflate(), chunks = [word(2)];
  return new Promise((resolve, reject) => {
    let rows = height;
    function writeRows() {
      while (rows > 0) {
        rows--;
        if (!stream.write(row)) return;
      }
      stream.end();
    }
    stream.on('data', chunk => chunks.push(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('drain', writeRows);
    writeRows();
  });
}

function unpackRows(data, width, height) {
  const rowSize = width * 4, raw = Buffer.alloc(rowSize * height);
  let offset = height * 2;
  for (let y = 0; y < height; y++) {
    let out = y * rowSize;
    const end = offset + data.readUInt16BE(y * 2);
    while (offset < end) {
      const token = data.readInt8(offset++);
      if (token === -128) continue;
      const n = token < 0 ? 1 - token : token + 1;
      if (out + n > (y + 1) * rowSize || offset + (token < 0 ? 1 : n) > end) throw Error('PSD 蒙版行数据无效。');
      if (token < 0) raw.fill(data[offset++], out, out + n);
      else { data.copy(raw, out, offset, offset + n); offset += n; }
      out += n;
    }
    if (out !== (y + 1) * rowSize) throw Error('PSD 蒙版行数据不完整。');
  }
  return raw;
}

// AE reads float PSD artwork, but its import of a float layer mask can give
// a solid alpha. Store just this auxiliary coverage in a 16-bit PSD.
async function floatMask(data, descriptor) {
  const width = descriptor.readInt32BE(12) - descriptor.readInt32BE(4);
  const height = descriptor.readInt32BE(8) - descriptor.readInt32BE(0);
  if (!width || !height || data.length === 2) return word(0);
  const mode = data.readUInt16BE(0), compressed = data.subarray(2);
  let raw;
  if (mode === 0) raw = compressed;
  else if (mode === 1) raw = unpackRows(compressed, width, height);
  else if (mode === 2 || mode === 3) raw = await inflate(compressed, {maxOutputLength: width * height * 4});
  else throw Error('PSD 蒙版压缩格式无效。');
  if (raw.length !== width * height * 4) throw Error('PSD 浮点蒙版数据不完整。');
  const result = Buffer.allocUnsafe(width * height * 2), unpacked = Buffer.allocUnsafe(width * 4);
  for (let y = 0; y < height; y++) {
    let row = raw.subarray(y * width * 4, (y + 1) * width * 4);
    if (mode === 3) {
      for (let i = 1; i < row.length; i++) row[i] += row[i - 1];
      for (let x = 0; x < width; x++) {
        for (let b = 0; b < 4; b++) unpacked[x * 4 + b] = row[b * width + x];
      }
      row = unpacked;
    }
    for (let x = 0; x < width; x++) {
      const value = Math.min(1, Math.max(0, row.readFloatBE(x * 4)));
      result.writeUInt16BE(Math.round(value * 65535), (y * width + x) * 2);
    }
  }
  return Buffer.concat([word(2), await deflate(result)]);
}

// AE's layered PSD reader accepts ZIP for individual channels, and requires
// raw or PackBits for the composite. Its RGB is unused by the track mattes.
function mergedImage(width, height, depth, channels = 3) {
  const runs = [];
  for (let left = width * depth / 8; left > 0; left -= 128) {
    const count = Math.min(128, left);
    runs.push(count === 1 ? 0 : 257 - count, 0);
  }
  const row = Buffer.from(runs), count = height * channels;
  const lengths = Buffer.alloc(count * 2, word(row.length));
  return Buffer.concat([word(1), lengths, Buffer.alloc(count * row.length, row)]);
}

function psbMaskRows(data, mask) {
  if (data.readUInt16BE(0) !== 1) return data;
  // The auxiliary document is a PSD. Its PackBits row lengths are 16-bit.
  const rows = mask.readInt32BE(8) - mask.readInt32BE(0);
  const lengths = Buffer.alloc(rows * 2);
  for (let r = 0; r < rows; r++) lengths.writeUInt16BE(data.readUInt32BE(2 + 4 * r), 2 * r);
  return Buffer.concat([word(1), lengths, data.subarray(2 + 4 * rows)]);
}

async function writeMasks(file, target, layout, masks) {
  const {width, height} = layout;
  const depth = Math.min(layout.depth, 16);
  const white = await whiteChannel(width, height, depth);
  const records = [], pixels = [];
  const input = await fs.open(file, 'r');
  try {
    for (const {node} of masks) {
      const channels = [-1, 0, 1, 2].map(id => ({id, data: white}));
      // -2 is the pixel mask. -3 can contain the combined pixel/vector
      // result; the native layer already has the vector path in AE.
      const item = node.channels.find(c => c.id === -2);
      const data = Buffer.alloc(item.len);
      if ((await input.read(data, 0, data.length, item.at)).bytesRead !== data.length) throw Error('PSD 蒙版通道不完整。');
      const maskData = layout.psb ? psbMaskRows(data, node.mask) : data;
      channels.push({id: -2, data: layout.depth === 32 ? await floatMask(maskData, node.mask) : maskData});
      const descriptor = node.channels.some(c => c.id === -3) && node.mask.length >= 36
        ? Buffer.concat([node.mask.subarray(0, 18), node.mask.subarray(36), node.mask.length === 36 ? word(0) : Buffer.alloc(0)])
        : node.mask;
      const extra = Buffer.concat([long(descriptor.length), descriptor, long(0), pascal('M' + node.index)]);
      const channelInfo = [];
      for (const c of channels) channelInfo.push(word(c.id), long(c.data.length));
      records.push(Buffer.concat([long(0), long(0), long(height), long(width), word(channels.length),
        ...channelInfo, Buffer.from('8BIMnorm'), Buffer.from([255, 0, 0, 0]),
        long(extra.length), extra]));
      for (const channel of channels) pixels.push(channel.data);
    }
  } finally { await input.close(); }
  const info = Buffer.concat([word(masks.length), ...records, ...pixels]);
  const even = info.length + info.length % 2;
  const merged = mergedImage(width, height, depth);
  await fs.writeFile(target, Buffer.concat([Buffer.from('8BPS'), word(1), Buffer.alloc(6), word(3), long(height), long(width),
    word(depth), word(3), long(0), long(0),
    long(8 + even), long(even), info, Buffer.alloc(even - info.length), long(0), merged]));
}

async function writeDonor(file, folder, offsets, name = 'layers.psd') {
  const target = path.join(folder, name);
  await fs.copyFile(file, target);
  const out = await fs.open(target, 'r+');
  try { for (const offset of offsets) await out.write(Buffer.from([0]), 0, 1, offset); }
  finally { await out.close(); }
  return target;
}

// Keep native records for the selected pixels and their ancestor folders. AE
// supplies the transforms and interpretation; large unrelated channels stay on disk.
function planSubset(layout, selection) {
  if (!layout.subset || Math.abs(layout.signedCount) < 32) return null;
  const records = [], layers = [];
  function chosen(entry) {
    return entry.selected || entry.children || (entry.clipping && entry.clipping.some(chosen));
  }
  function visit(nodes, entries) {
    const retained = [];
    let i = 0;
    for (const entry of entries) {
      i += entry.clipping ? entry.clipping.length : 1;
      const node = nodes[i - 1];
      if (!node) return null;
      if (!chosen(entry)) continue;
      if (entry.clipping || entry.background || node.clipped || !node.simple || node.mask || node.backdrop ||
          node.name !== entry.name || !!node.children !== !!entry.group) return null;
      if (node.children) {
        if (entry.selected || !entry.children || !node.endRecord) return null;
        const children = visit(node.children, entry.children);
        if (!children) return null;
        retained.push({name: node.name, group: true, children});
        records.push(node, node.endRecord);
      } else {
        if (!entry.selected || !node.id || node.id > 0x7fffffff || !node.channels.some(c => c.id === -1) ||
            layers.length >= 8) return null;
        retained.push({name: node.name, selected: true});
        layers.push({id: node.id, index: node.index});
        records.push(node);
      }
    }
    return i === nodes.length ? retained : null;
  }
  const retained = visit(layout.roots, selection);
  if (!retained || !layers.length || records.length * 4 > Math.abs(layout.signedCount)) return null;
  records.sort((a, b) => a.index - b.index);
  return {selection: retained, records, layers};
}

async function writeSubset(file, target, layout, plan) {
  const records = plan.records, channels = [];
  for (const record of records) channels.push(...record.channels);
  const length = 2 + records.reduce((n, r) => n + r.recordLength, 0) + channels.reduce((n, c) => n + c.len, 0);
  const even = length + length % 2;
  const input = await fs.open(file, 'r');
  try {
    const output = await fs.open(target, 'wx');
    try {
      const buffer = Buffer.allocUnsafe(256 * 1024);
      async function copy(at, size) {
        while (size > 0) {
          const n = (await input.read(buffer, 0, Math.min(buffer.length, size), at)).bytesRead;
          if (!n) throw Error('PSD 通道数据不完整。');
          await output.writeFile(buffer.subarray(0, n));
          size -= n; at += n;
        }
      }
      await copy(0, layout.resourcesEnd);
      await output.writeFile(Buffer.concat([long(8 + even), long(even), word(layout.signedCount < 0 ? -records.length : records.length)]));
      for (const node of records) await copy(node.recordAt, node.recordLength);
      for (const channel of channels) await copy(channel.at, channel.len);
      await output.writeFile(Buffer.alloc(4 + even - length)); // Padding and empty global mask.
      await output.writeFile(mergedImage(layout.width, layout.height, layout.depth, layout.docChannels));
    } finally { await output.close(); }
  } finally { await input.close(); }
}

module.exports = {readLayout, planLayout, writeMasks, writeDonor, planSubset, writeSubset, aeMaskFeather, readMaskParams};
