'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');
const preview = require('../client/motionPreview.js');
const scanner = require('../client/templateScanner.js');
const { files: distFiles, privacyIssues } = require('../scripts/package-dist.cjs');
const { start: startRelay } = require('../mcp/relay.cjs');
const catalog = require('../mcp/vendor/surehand/catalog.json');
const mcpDirectory = path.join(root, 'mcp');
const mcpRequire = createRequire(path.join(mcpDirectory, 'package.json'));
const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');

// Minimal ZIP builder (method 8 deflate) for self-contained MOGRT fixture tests
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, dataBuf] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const comp = zlib.deflateRawSync(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, comp);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + comp.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function checkExportDialog(tmp, saved, userLib) {
  const stem = path.join(tmp, '片头.v2');
  const target = stem + '.json';
  let picked = stem;
  let replace = false;
  const prompts = [];
  const window = {
    cep: { fs: { showSaveDialogEx: () => ({ err: 0, data: picked }) } },
    confirm(message) { prompts.push(message); return replace; },
    MKReport(message) { assert.fail(message); },
  };
  const panel = fs.readFileSync(path.join(root, 'client/motionPanel.js'), 'utf8');
  vm.runInNewContext(panel.replace('window.F2AMotionPanel = {', 'window.F2AMotionPanel = { exportUserClipDialog,'), {
    window, document: { readyState: 'loading', addEventListener() {} },
    require(name) {
      if (name === './templateScanner.js') return { exportUserClip: (id, file) => scanner.exportUserClip(id, file, userLib) };
      return require(name);
    },
  });
  const save = () => window.F2AMotionPanel.exportUserClipDialog(saved);
  save();
  assert.equal(JSON.parse(fs.readFileSync(target)).id, saved.id);
  fs.writeFileSync(target, 'keep');
  picked = '';
  save();
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  assert.deepEqual(prompts, []);

  picked = stem;
  save();
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  replace = true;
  save();
  assert.equal(JSON.parse(fs.readFileSync(target)).id, saved.id);
  assert.equal(fs.existsSync(stem), false);
  assert.equal(prompts.length, 2);
  assert.ok(prompts.every(message => message.includes(target)));

  picked = path.join(tmp, '直接选择.JSON');
  fs.writeFileSync(picked, 'keep');
  replace = false;
  save();
  assert.equal(JSON.parse(fs.readFileSync(picked)).id, saved.id);
  assert.equal(prompts.length, 2, 'the OS save dialog already checked the exact filename');
}

async function check() {
  const identifiers = [path.basename(os.homedir()), os.hostname()];

  // 1. Built-in motion library schema, hash, preview & privacy validation
  const builtinPath = path.join(root, 'motion-library/builtin.json');
  const builtinRaw = fs.readFileSync(builtinPath);
  assert.deepEqual(privacyIssues(builtinRaw, identifiers), [], 'builtin.json has no privacy leaks');
  const builtin = JSON.parse(builtinRaw.toString('utf8'));
  assert.equal(builtin.schemaVersion, 1);
  assert.ok(Array.isArray(builtin.presets) && builtin.presets.length >= 18, 'expected >= 18 procedural presets');
  assert.ok(Array.isArray(builtin.clips) && builtin.clips.length >= 40, 'expected >= 40 curated clips');

  // Display names are source-agnostic: the pack prefixes (RB/AC/AU/OS/SC/UI) were stripped.
  for (const item of [...builtin.clips, ...builtin.presets]) {
    assert.notEqual(item.category, '组合');
    assert.ok(!item.name.includes('组合') && !item.tags.includes('组合'));
    assert.doesNotMatch(item.name, /^(?:RB|AC|AU|OS|SC|UI|PB)\s/, 'brand prefix leaked into display name: ' + item.name);
  }
  // The four overshoot entrances share one tuned template: 320px travel, ~8% overshoot, 0.9s.
  const overshoots = builtin.clips.filter(item => item.slug.startsWith('curated-overshoot'));
  assert.equal(overshoots.length, 4, 'expected the four unified overshoot clips');
  const overshootRef = overshoots[0].clip.layers[0].tracks[0];
  for (const clip of overshoots) {
    const tr = clip.clip.layers[0].tracks[0];
    assert.ok(Math.abs(clip.clip.duration - 0.9) < 1e-6, 'overshoot duration must be 0.9s: ' + clip.slug);
    assert.deepEqual(tr.keys.map(k => Math.round(k.time * 1000) / 1000), [0, 0.52, 0.9], 'overshoot key timing: ' + clip.slug);
    const start = tr.keys[0].value, mid = tr.keys[1].value, end = tr.keys[2].value;
    const travel = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const overshoot = Math.hypot(mid[0] - end[0], mid[1] - end[1]);
    assert.ok(Math.abs(travel - 320) < 0.5, clip.slug + ' travel is not 320px: ' + travel);
    assert.ok(Math.abs(overshoot - 26) < 0.5, clip.slug + ' overshoot is not 26px: ' + overshoot);
    assert.ok(Math.abs(overshoot / travel - 26 / 320) < 0.002, clip.slug + ' overshoot ratio differs');
    assert.deepEqual(tr.keys.map(k => [k.inEase && k.inEase[0] && k.inEase[0].influence, k.outEase && k.outEase[0] && k.outEase[0].influence]),
      overshootRef.keys.map(k => [k.inEase && k.inEase[0] && k.inEase[0].influence, k.outEase && k.outEase[0] && k.outEase[0].influence]),
      'overshoot easing differs across directions: ' + clip.slug);
  }

  const seenIds = new Set();
  for (const item of builtin.clips) {
    assert.equal(item.schemaVersion, 1);
    assert.match(item.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.ok(!seenIds.has(item.id), 'duplicate clip ID: ' + item.id);
    seenIds.add(item.id);
    const computed = createHash('sha256').update(JSON.stringify(item.clip), 'utf8').digest('hex');
    assert.equal(item.contentHash, computed, 'contentHash mismatch on ' + item.slug);
    assert.ok(item.clip.duration > 0);
    for (const layer of item.clip.layers) {
      for (const tr of layer.tracks) {
        for (let i = 0; i < tr.keys.length; i++) {
          const k = tr.keys[i];
          assert.ok(k.time >= 0 && k.time <= item.clip.duration + 1e-6);
          if (i > 0) assert.ok(k.time > tr.keys[i - 1].time, 'keys strictly ordered in ' + item.slug);
        }
        // House keyframe economy (motion-adaptation-rules §1.2): a single-direction move is 2 keys,
        // an overshoot or two-speed move 3. Only the intentional electronic flicker keeps more.
        const maxKeys = item.slug === 'curated-opacity-glitch-in' ? 8 : 3;
        assert.ok(tr.keys.length <= maxKeys, `${item.slug} ${tr.path[1][0]} has extra keyframes`);
        assert.equal(tr.keys[0].time, 0, `${item.slug} ${tr.path[1][0]} must start at 0s`);
        // A non-linear track is eased at both ends: no linear first key (it starts at full speed in
        // AE) and no linear landing key on an entrance/emphasis settle.
        const eased = tr.keys.some(k => k.inInterp === 'bezier' || k.outInterp === 'bezier');
        if (eased) {
          const first = tr.keys[0];
          assert.equal(first.inInterp, 'bezier', `${item.slug} ${tr.path[1][0]} first key in is not eased`);
          assert.equal(first.outInterp, 'bezier', `${item.slug} ${tr.path[1][0]} first key out is not eased`);
          assert.ok(first.inEase && first.inEase.length && first.outEase && first.outEase.length,
            `${item.slug} ${tr.path[1][0]} first key lacks temporal ease`);
        }
        if (item.phase === 'in' || item.phase === 'emphasis') {
          const last = tr.keys[tr.keys.length - 1];
          assert.equal(last.inInterp, 'bezier', `${item.slug} ${tr.path[1][0]} settle key in is not eased`);
          assert.ok(last.inEase && last.inEase.length, `${item.slug} ${tr.path[1][0]} settle key lacks inEase`);
        }
        for (const k of tr.keys) {
          for (const side of ['in', 'out']) {
            if (k[side + 'Interp'] !== 'bezier') continue;
            // The AE applier writes temporal ease only when both sides carry one.
            assert.ok(k.inEase && k.inEase.length && k.outEase && k.outEase.length,
              `${item.slug} ${tr.path[1][0]} bezier key needs inEase and outEase`);
          }
        }
        if (item.phase === 'out' && tr.path[1][0] === 'ADBE Position') {
          // Slide exits accelerate into the cut: their landing key keeps a linear incoming side.
          assert.equal(tr.keys[tr.keys.length - 1].inInterp, 'linear', `${item.slug} slide exit landing is not linear`);
        }
        if (item.slug.startsWith('curated-overshoot')) {
          // The overshoot key must pass the resting value along the travel direction.
          const start = tr.keys[0].value, last = tr.keys[tr.keys.length - 1].value;
          const travel = [last[0] - start[0], last[1] - start[1]];
          const length = Math.hypot(travel[0], travel[1]);
          const middle = tr.keys[1].value;
          const past = ((middle[0] - last[0]) * travel[0] + (middle[1] - last[1]) * travel[1]) / length;
          assert.ok(past > 0.01 * length, `${item.slug} overshoot never crosses its resting value`);
        }
      }
    }
    // Exercise preview evaluator across start / mid / end and curve sparkline
    const meta = preview.analyzeClip(item.clip, item.defaultAnchor);
    for (const frac of [0, 0.35, 0.7, 1]) {
      const st = preview.evaluateClipAt(item.clip, item.clip.duration * frac, item.defaultAnchor, meta);
      for (const field of ['dx', 'dy', 'scaleX', 'scaleY', 'rotate', 'opacity']) {
        assert.ok(Number.isFinite(st[field]), `${item.slug} ${field} is finite at ${frac}`);
      }
    }
    const svgPath = preview.buildCurveSvg(item);
    assert.match(svgPath, /^M[\d.-]+,[\d.-]+/, 'valid curve sparkline for ' + item.slug);
  }

  // Preview interpolation must mirror AE exactly for segments with one linear side: AE shapes the
  // segment with one cubic bezier whose linear-side handle sits at 1/6 (out) or 5/6 (in) with slope
  // 1. The expected samples below were measured in After Effects 26.0 (opacity 0 -> 100, 1 s).
  const mixedClip = (k0, k1) => ({ origin: 0, duration: 1, layers: [{ name: 'mixed', tracks: [{
    path: [['ADBE Transform Group', 1], ['ADBE Opacity', 1]], type: 'OneD', keys: [k0, k1] }] }] });
  const linearOut = mixedClip(
    { time: 0, value: 0, inInterp: 'linear', outInterp: 'linear' },
    { time: 1, value: 100, inInterp: 'bezier', outInterp: 'bezier', inEase: [{ speed: 0, influence: 85 }], outEase: [{ speed: 0, influence: 33.33 }] });
  const linearIn = mixedClip(
    { time: 0, value: 0, inInterp: 'bezier', outInterp: 'bezier', inEase: [{ speed: 0, influence: 33.33 }], outEase: [{ speed: 0, influence: 85 }] },
    { time: 1, value: 100, inInterp: 'linear', outInterp: 'linear' });
  const samples = [[0.1, 20.63], [0.25, 57.4], [0.5, 86.13], [0.75, 97.19], [0.9, 99.59]];
  for (const [clip, expected, label] of [[linearOut, samples, 'linear-out'], [linearIn, [[0.1, 0.41], [0.25, 2.81], [0.5, 13.87], [0.75, 42.6], [0.9, 79.37]], 'linear-in']]) {
    const meta = preview.analyzeClip(clip, 'end');
    for (const [u, want] of expected) {
      const got = preview.evaluateClipAt(clip, u, 'end', meta).opacity * 100;
      assert.ok(Math.abs(got - want) < 0.6, `${label} preview/AE parity at ${u}: got ${got}, want ${want}`);
    }
  }

  for (const preset of builtin.presets) {
    for (const u of [0, 0.5, 1]) {
      const res = preview.evaluatePresetAt(preset, { direction: 'left', style: 'spring' }, u);
      assert.ok(res && res.kind);
    }
    assert.match(preview.buildCurveSvg(preset), /^M[\d.-]+,[\d.-]+/);
  }

  // React Bits pack: text effects distilled from reactbits.dev plus synthesized content clips.
  const rbPresets = builtin.presets.filter(item => item.id.startsWith('preset-rb-'));
  assert.ok(rbPresets.length >= 11, 'expected the React Bits text preset pack');
  const rbTextStyles = new Set(['rise', 'fade', 'pop', 'blur', 'skewIn', 'riseBlur', 'focus', 'zoomIn', 'wave', 'float']);
  const rbTextEases = new Set(['power2Out', 'power3Out', 'power2InOut', 'expoOut', 'backOut', 'backInOut', 'wave']);
  for (const preset of rbPresets) {
    assert.equal(preset.command, 'text_reveal', preset.id + ' must be a text reveal');
    assert.ok(rbTextStyles.has(preset.defaults.style), preset.id + ' has an unknown text style');
    assert.ok(rbTextEases.has(preset.defaults.ease), preset.id + ' has an unknown text ease');
    assert.ok(!(preset.supports && preset.supports.style), preset.id + ' must lock its React Bits curve');
    assert.ok(preset.tags.includes('ReactBits'), preset.id + ' must be tagged ReactBits');
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const res = preview.evaluatePresetAt(preset, {}, u);
      assert.equal(res.kind, 'text', preset.id + ' previews as text');
      for (const ch of res.chars) {
        for (const field of ['dx', 'dy', 'scale', 'opacity']) {
          assert.ok(Number.isFinite(ch[field]), `${preset.id} ${field} is finite at ${u}`);
        }
      }
    }
  }
  // back.out overshoot: the pop preset starts collapsed and finishes at full scale.
  const rbPop = rbPresets.find(item => item.id === 'preset-rb-split-pop');
  for (const ch of preview.evaluatePresetAt(rbPop, {}, 0).chars) assert.ok(ch.scale < 0.05, 'pop starts at zero scale');
  for (const ch of preview.evaluatePresetAt(rbPop, {}, 1).chars) assert.ok(ch.opacity > 0.95, 'pop finishes opaque');
  const rbClips = ['rb-content-rise', 'rb-content-glide', 'rb-content-fade', 'rb-content-zoom', 'rb-back-pop', 'rb-exit-sink'];
  for (const slug of rbClips) {
    const clip = builtin.clips.find(item => item.slug === slug);
    assert.ok(clip, 'missing React Bits clip ' + slug);
    assert.equal(clip.sourceStyle, 'ReactBits');
  }

  // Aceternity pack: Framer Motion entrances distilled into text presets and two-key clips.
  const acPresets = builtin.presets.filter(item => item.id.startsWith('preset-ac-'));
  assert.ok(acPresets.length >= 3, 'expected the Aceternity text preset pack');
  const acTextStyles = new Set(['blur', 'riseBlur']);
  const acTextEases = new Set(['power2Out', 'power2InOut']);
  for (const preset of acPresets) {
    assert.equal(preset.command, 'text_reveal', preset.id + ' must be a text reveal');
    assert.ok(acTextStyles.has(preset.defaults.style), preset.id + ' has an unknown text style');
    assert.ok(acTextEases.has(preset.defaults.ease), preset.id + ' has an unknown text ease');
    assert.ok(!(preset.supports && preset.supports.style), preset.id + ' must lock its Aceternity curve');
    assert.ok(preset.tags.includes('Aceternity'), preset.id + ' must be tagged Aceternity');
    for (const u of [0, 0.5, 1]) {
      const res = preview.evaluatePresetAt(preset, {}, u);
      assert.equal(res.kind, 'text', preset.id + ' previews as text');
      for (const ch of res.chars) {
        for (const field of ['dx', 'dy', 'scale', 'opacity']) {
          assert.ok(Number.isFinite(ch[field]), `${preset.id} ${field} is finite at ${u}`);
        }
      }
    }
  }
  const acClips = ['ac-modal-pop', 'ac-tooltip-pop', 'ac-testimonial-turn', 'ac-flip-line'];
  for (const slug of acClips) {
    const clip = builtin.clips.find(item => item.slug === slug);
    assert.ok(clip, 'missing Aceternity clip ' + slug);
    assert.equal(clip.sourceStyle, 'Aceternity');
  }
  // The modal entrance starts at half scale / no opacity and overshoots once through 100% before resting.
  const acModal = builtin.clips.find(item => item.slug === 'ac-modal-pop');
  const acMeta = preview.analyzeClip(acModal.clip, acModal.defaultAnchor);
  const acStart = preview.evaluateClipAt(acModal.clip, 0, acModal.defaultAnchor, acMeta);
  assert.ok(acStart.scaleX < 0.55 && acStart.opacity < 0.01, 'modal starts small and transparent');
  let acPeak = 0;
  for (let i = 1; i < 40; i++) {
    acPeak = Math.max(acPeak, preview.evaluateClipAt(acModal.clip, (acModal.clip.duration * i) / 40, acModal.defaultAnchor, acMeta).scaleX);
  }
  assert.ok(acPeak > 1.02 && acPeak < 1.35, 'modal entrance has a single bounded spring overshoot');
  const acEnd = preview.evaluateClipAt(acModal.clip, acModal.clip.duration, acModal.defaultAnchor, acMeta);
  assert.ok(Math.abs(acEnd.scaleX - 1) < 1e-3 && acEnd.opacity > 0.99, 'modal rests at full scale and opacity');
  const acTurn = builtin.clips.find(item => item.slug === 'ac-testimonial-turn');
  const acTurnMeta = preview.analyzeClip(acTurn.clip, acTurn.defaultAnchor);
  assert.ok(preview.evaluateClipAt(acTurn.clip, 0, acTurn.defaultAnchor, acTurnMeta).rotate < -6, 'testimonial card starts rotated');
  assert.ok(Math.abs(preview.evaluateClipAt(acTurn.clip, acTurn.clip.duration, acTurn.defaultAnchor, acTurnMeta).rotate) < 1e-3, 'testimonial card settles straight');

  // Animate UI pack: its shared entrance spring (200/20) distilled into presets and clips.
  const auPresets = builtin.presets.filter(item => item.id.startsWith('preset-au-'));
  assert.ok(auPresets.length >= 2, 'expected the Animate UI text preset pack');
  const auTextStyles = new Set(['rise']);
  const auTextEases = new Set(['expoOut']);
  for (const preset of auPresets) {
    assert.equal(preset.command, 'text_reveal', preset.id + ' must be a text reveal');
    assert.ok(auTextStyles.has(preset.defaults.style), preset.id + ' has an unknown text style');
    assert.ok(auTextEases.has(preset.defaults.ease), preset.id + ' has an unknown text ease');
    assert.ok(!(preset.supports && preset.supports.style), preset.id + ' must lock its Animate UI curve');
    assert.ok(preset.tags.includes('AnimateUI'), preset.id + ' must be tagged AnimateUI');
    for (const u of [0, 0.5, 1]) {
      const res = preview.evaluatePresetAt(preset, {}, u);
      assert.equal(res.kind, 'text', preset.id + ' previews as text');
      for (const ch of res.chars) for (const field of ['dx', 'dy', 'scale', 'opacity']) {
        assert.ok(Number.isFinite(ch[field]), `${preset.id} ${field} is finite at ${u}`);
      }
    }
  }
  const auClips = ['au-slide-up', 'au-zoom-in', 'au-effect', 'au-dialog-in'];
  for (const slug of auClips) {
    const clip = builtin.clips.find(item => item.slug === slug);
    assert.ok(clip, 'missing Animate UI clip ' + slug);
    assert.equal(clip.sourceStyle, 'AnimateUI');
  }
  // The shared entrance spring overshoots once by ~5%, then rests exactly on the design value.
  const auZoom = builtin.clips.find(item => item.slug === 'au-zoom-in');
  const auZoomMeta = preview.analyzeClip(auZoom.clip, auZoom.defaultAnchor);
  let auZoomPeak = 0;
  for (let i = 1; i < 60; i++) {
    auZoomPeak = Math.max(auZoomPeak, preview.evaluateClipAt(auZoom.clip, (auZoom.clip.duration * i) / 60, auZoom.defaultAnchor, auZoomMeta).scaleX);
  }
  assert.ok(auZoomPeak > 1.02 && auZoomPeak < 1.12, 'Animate UI entrance spring has a mild single overshoot');
  assert.ok(Math.abs(preview.evaluateClipAt(auZoom.clip, auZoom.clip.duration, auZoom.defaultAnchor, auZoomMeta).scaleX - 1) < 1e-3, 'zoom lands at 100%');
  // Slide has no opacity track.
  const auSlide = builtin.clips.find(item => item.slug === 'au-slide-up');
  assert.ok(!auSlide.clip.layers[0].tracks.some(tr => tr.path[1][0] === 'ADBE Opacity'), 'Slide keeps its own opacity');
  for (const clip of [auSlide, builtin.clips.find(item => item.slug === 'au-effect')]) {
    const position = clip.clip.layers[0].tracks.find(tr => tr.path[1][0] === 'ADBE Position');
    assert.equal(position.keys.length, 3);
    assert.ok(position.keys[1].value[1] < -5 && position.keys[1].value[1] > -5.5);
    assert.equal(position.keys[2].value[1], 0);
  }

  // Osmo pack: width-sweep clips plus the transition families distilled from the public collection.
  const osClips = ['os-highlight-sweep'];
  for (const slug of osClips) {
    const clip = builtin.clips.find(item => item.slug === slug);
    assert.ok(clip, 'missing Osmo clip ' + slug);
    assert.equal(clip.sourceStyle, 'Osmo');
    assert.ok(clip.clip.layers[0].tracks.every(tr => tr.path[1][0] === 'ADBE Scale'), slug + ' is a width sweep on Scale');
  }
  const osSweep = builtin.clips.find(item => item.slug === 'os-highlight-sweep');
  const osMeta = preview.analyzeClip(osSweep.clip, osSweep.defaultAnchor);
  assert.ok(preview.evaluateClipAt(osSweep.clip, 0, osSweep.defaultAnchor, osMeta).scaleX < 0.01, 'highlight sweep starts collapsed');
  assert.ok(Math.abs(preview.evaluateClipAt(osSweep.clip, osSweep.clip.duration, osSweep.defaultAnchor, osMeta).scaleX - 1) < 1e-3, 'highlight sweep ends at full width');
  const osTransitions = ['preset-trans-fade', 'preset-trans-split', 'preset-trans-shutter'];
  for (const id of osTransitions) {
    const preset = builtin.presets.find(item => item.id === id);
    assert.ok(preset, 'missing Osmo transition preset ' + id);
    assert.equal(preset.command, 'transition');
    assert.ok(preset.tags.includes('Osmo'), id + ' must be tagged Osmo');
    for (const u of [0, 0.5, 1]) {
      const res = preview.evaluatePresetAt(preset, {}, u);
      assert.equal(res.kind, 'transition', id + ' previews as a transition');
      assert.equal(res.transType, preset.defaults.type);
    }
    assert.match(preview.buildCurveSvg(preset), /^M[\d.-]+,[\d.-]+/);
  }

  // video-shotcraft pack: quint-out typography, crash zoom and the white-flash transition.
  const scText = builtin.presets.find(item => item.id === 'preset-sc-blur-slide');
  assert.ok(scText, 'missing video-shotcraft text preset');
  assert.equal(scText.command, 'text_reveal');
  assert.equal(scText.defaults.style, 'riseBlur');
  assert.equal(scText.defaults.ease, 'power5Out');
  assert.equal(scText.defaults.direction, 'up');
  assert.ok(scText.tags.includes('VideoShotcraft'));
  assert.ok(!(scText.supports && scText.supports.style), 'blur-slide must lock its quint-out curve');
  for (const u of [0, 0.5, 1]) {
    const res = preview.evaluatePresetAt(scText, {}, u);
    assert.equal(res.kind, 'text');
    for (const ch of res.chars) for (const field of ['dx', 'dy', 'scale', 'opacity']) {
      assert.ok(Number.isFinite(ch[field]), `blur-slide ${field} is finite at ${u}`);
    }
  }
  const scZoom = builtin.clips.find(item => item.slug === 'sc-crash-zoom');
  assert.ok(scZoom, 'missing sc-crash-zoom clip');
  assert.equal(scZoom.sourceStyle, 'VideoShotcraft');
  assert.equal(scZoom.defaultAnchor, 'start');
  const scMeta = preview.analyzeClip(scZoom.clip, scZoom.defaultAnchor);
  assert.ok(Math.abs(preview.evaluateClipAt(scZoom.clip, 0, scZoom.defaultAnchor, scMeta).scaleX - 1) < 1e-3, 'crash zoom starts at the layer scale');
  assert.ok(preview.evaluateClipAt(scZoom.clip, 0.2, scZoom.defaultAnchor, scMeta).scaleX > 2.15, 'crash zoom punches to the preview clamp (~2.4x)');
  assert.ok(preview.evaluateClipAt(scZoom.clip, scZoom.clip.duration, scZoom.defaultAnchor, scMeta).scaleX > 2.15, 'crash zoom rests at the rebounded 2.28x (preview clamps at 2.2)');
  const scFlash = builtin.presets.find(item => item.id === 'preset-trans-flash');
  assert.ok(scFlash, 'missing white-flash transition preset');
  assert.equal(scFlash.defaults.type, 'flash');
  assert.ok(scFlash.tags.includes('VideoShotcraft'));
  for (const u of [0, 0.5, 1]) {
    const res = preview.evaluatePresetAt(scFlash, {}, u);
    assert.equal(res.kind, 'transition');
    assert.equal(res.transType, 'flash');
  }
  // Verify Adobe CEP --mixed-context (both window AND module.exports exist in <script> tags)
  const cepWindow = {};
  const cepModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'client/motionPreview.js'), 'utf8'), {
    window: cepWindow, globalThis: cepWindow, module: cepModule, exports: cepModule.exports, Math, Array, Object, Number, String,
  });
  assert.equal(typeof cepWindow.F2AMotionPreview?.evaluateClipAt, 'function', 'CEP mixed-context must expose window.F2AMotionPreview');
  assert.equal(typeof cepModule.exports?.evaluateClipAt, 'function', 'CommonJS module.exports must also stay populated');
  console.log(`PASS: ${builtin.clips.length} curated clips + ${builtin.presets.length} procedural presets validated (hashes, preview, CEP mixed-context, privacy)`);

  // 2. ExtendScript ES3 safety & JSON polyfill check
  const engineSrc = fs.readFileSync(path.join(root, 'host/motion/motionEngine.jsx'), 'utf8');
  assert.doesNotMatch(engineSrc, /\b(?:const|let)\s+\w|=>/, 'motionEngine.jsx stays pure ES3 for AE ExtendScript');
  // Cross-realm arrays from this test must satisfy ExtendScript's `instanceof Array` checks.
  const vmArray = function RealmArray() {};
  Object.defineProperty(vmArray, Symbol.hasInstance, { value: Array.isArray });
  const sandbox = {
    JSON: undefined, Array: vmArray, Object, String, Number, Math, RegExp, isFinite, Error,
    KeyframeInterpolationType: { LINEAR: 1, BEZIER: 2, HOLD: 3 },
    KeyframeEase: function (speed, influence) { this.speed = speed; this.influence = influence; },
    PropertyType: { PROPERTY: 1 },
  };
  vm.runInNewContext(engineSrc, sandbox);
  assert.equal(typeof sandbox.JSON.stringify, 'function');
  assert.equal(typeof sandbox.JSON.parse, 'function');
  const sampleObj = { ok: true, name: '急停上滑 "测试"\n换行', nums: [0, 1.5, -20], empty: null };
  const serialized = sandbox.JSON.stringify(sampleObj);
  assert.deepEqual(JSON.parse(serialized), sampleObj);
  assert.deepEqual(JSON.parse(sandbox.JSON.stringify(sandbox.JSON.parse(serialized))), sampleObj);

  function makeMotionProp(initial) {
    const state = { numKeys: 0, values: [] };
    return {
      get numKeys() { return state.numKeys; },
      values: state.values,
      valueAtTime() { return Array.isArray(initial) ? initial.slice() : initial; },
      setValueAtTime(time, value) {
        state.values.push([time, Array.isArray(value) ? value.slice() : value]);
        state.numKeys = state.values.length;
      },
      nearestKeyIndex() { return state.numKeys; },
      setInterpolationTypeAtKey() {},
      removeKey() { state.numKeys -= 1; },
    };
  }
  const linear = { inInterp: 'linear', outInterp: 'linear' };
  const savedScale = { path: [['ADBE Transform Group', 1], ['ADBE Scale', 1]], type: 'TwoD', keys: [
    Object.assign({ time: 0, value: [100, 100, 100] }, linear),
    Object.assign({ time: 1.1, value: [132, 132, 100] }, linear),
  ] };
  const savedScaleProp = makeMotionProp([100, 100, 100]);
  const savedScaleEdit = sandbox._mkMotionPlacement(savedScaleProp, savedScale, 'TwoD',
    { position_anchor: 'end', time_scale: 1, scale_relative: false, rotation_relative: false }, 0);
  sandbox._mkMotionApplyTrack(savedScaleEdit, { time_scale: 1, replaceTracks: false }, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(savedScaleProp.values.map(item => item[1]))),
    [[100, 100, 100], [132, 132, 100]], 'saved clips keep their authored scale key values');

  const savedRotate = { path: [['ADBE Transform Group', 1], ['ADBE Rotate Z', 1]], type: 'OneD', keys: [
    Object.assign({ time: 0, value: 0 }, linear),
    Object.assign({ time: 0.5, value: 45 }, linear),
  ] };
  const savedRotateProp = makeMotionProp(0);
  const savedRotateEdit = sandbox._mkMotionPlacement(savedRotateProp, savedRotate, 'OneD',
    { position_anchor: 'end', time_scale: 1, scale_relative: false, rotation_relative: false }, 0);
  sandbox._mkMotionApplyTrack(savedRotateEdit, { time_scale: 1, replaceTracks: false }, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(savedRotateProp.values.map(item => item[1]))), [0, 45],
    'saved clips keep their authored rotation key values');

  const builtinScale = { path: [['ADBE Transform Group', 1], ['ADBE Scale', 1]], type: 'TwoD', keys: [
    Object.assign({ time: 0, value: [0, 0, 100] }, linear),
    Object.assign({ time: 0.5, value: [100, 100, 100] }, linear),
  ] };
  const builtinScaleProp = makeMotionProp([50, 50, 100]);
  const builtinScaleEdit = sandbox._mkMotionPlacement(builtinScaleProp, builtinScale, 'TwoD',
    { position_anchor: 'end', time_scale: 1, scale_relative: true, rotation_relative: true }, 0);
  sandbox._mkMotionApplyTrack(builtinScaleEdit, { time_scale: 1, replaceTracks: false }, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(builtinScaleProp.values.map(item => item[1]))),
    [[0, 0, 100], [50, 50, 100]], 'built-in clips still scale relative to the target layer');
  const easedScale = { ...builtinScale, keys: builtinScale.keys.map((key, i) => ({
    ...key, value: i ? [5, -10, 100] : [0, 0, 100], inInterp: 'bezier', outInterp: 'bezier',
    inEase: [{ speed: 12, influence: 50 }], outEase: [{ speed: -8, influence: 75 }],
  })) };
  const scaledProp = makeMotionProp([25, 20, 0]);
  const scaleOpts = { position_anchor: 'end', time_scale: 2 };
  const speeds = [];
  scaledProp.keyInTemporalEase = () => Array(3);
  scaledProp.setTemporalEaseAtKey = (index, incoming, outgoing) =>
    speeds.push(Array.from(incoming, e => e.speed), Array.from(outgoing, e => e.speed));
  sandbox._mkMotionApplyTrack(sandbox._mkMotionPlacement(scaledProp, easedScale, 'ThreeD', scaleOpts, 0), scaleOpts, 0);
  assert.deepEqual(Array.from(scaledProp.values[1][1]), [25, 20, 0]);
  assert.deepEqual(speeds[0], [30, -12, 0]);
  assert.deepEqual(speeds[1], [-20, 8, -0]);
  const positionKeys = [[0, 0, 0], [0, -3, 4], [0, 0, 0]].map(value => ({
    value, inEase: [{ speed: 50, influence: 70 }], outEase: [{ speed: 50, influence: 80 }],
  }));
  assert.equal(sandbox._mkMotionAxisEase(positionKeys, 1, 1, 3, true)[0].speed, -30);
  assert.equal(sandbox._mkMotionAxisEase(positionKeys, 1, 1, 3, false)[0].speed, 30);
  assert.equal(sandbox._mkMotionAxisEase(positionKeys, 1, 2, 3, true)[0].speed, 40);
  const vanish = require('../motion-library/builtin.json').clips.find(c => c.slug === 'curated-exit-scale-vanish');
  for (const key of vanish.clip.layers[0].tracks[0].keys) {
    assert.equal(key.inEase[2].speed, 0);
    assert.equal(key.outEase[2].speed, 0);
  }
  console.log('PASS: host/motion/motionEngine.jsx is ES3-clean and its JSON polyfill round-trips Unicode');

  // 3. Template pack scanner + MOGRT nested ZIP extractor + User clip CRUD
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-motion-test-'));
  try {
    // Build synthetic Titles Factory pack
    const tfProj = path.join(tmp, 'DemoPack', 'project');
    await fsp.mkdir(path.join(tfProj, 'Package', 'Bigtypo'), { recursive: true });
    await fsp.mkdir(path.join(tfProj, 'Images', 'Bigtypo'), { recursive: true });
    await fsp.mkdir(path.join(tfProj, 'Videos', 'Bigtypo'), { recursive: true });
    await fsp.mkdir(path.join(tfProj, 'ffx'), { recursive: true });
    await fsp.writeFile(path.join(tfProj, 'Package', 'Bigtypo', 'Demo-01.aep'), 'RIFXmock');
    await fsp.writeFile(path.join(tfProj, 'Images', 'Bigtypo', 'Demo-01.png'), 'PNGmock');
    await fsp.writeFile(path.join(tfProj, 'Videos', 'Bigtypo', 'Demo-01-A1-in.mp4'), 'MP4A1');
    await fsp.writeFile(path.join(tfProj, 'Videos', 'Bigtypo', 'Demo-01-A2-in.mp4'), 'MP4A2');
    await fsp.writeFile(path.join(tfProj, 'ffx', 'Glow.ffx'), 'RIFXffx');

    // Build synthetic MOGRT (nested ZIP: project.aegraphic -> inner .aep + thumb.png + thumb.mp4)
    const mogrtDir = path.join(tmp, 'UIPack', 'Elements');
    await fsp.mkdir(mogrtDir, { recursive: true });
    const innerAegraphic = makeZip([['Element 01.aep', Buffer.from('RIFXinnerAepData')]]);
    const mogrtZip = makeZip([
      ['thumb.png', Buffer.from('PNG_THUMB_DATA')],
      ['thumb.mp4', Buffer.from('MP4_VIDEO_DATA')],
      ['project.aegraphic', innerAegraphic],
    ]);
    const mogrtFile = path.join(mogrtDir, 'Element 01.mogrt');
    await fsp.writeFile(mogrtFile, mogrtZip);

    // Build synthetic standalone AEP with duplicate legacy copy
    const stDir = path.join(tmp, 'SpecialPack');
    await fsp.mkdir(stDir, { recursive: true });
    await fsp.writeFile(path.join(stDir, 'Special Titles.aep'), 'RIFXmain');
    await fsp.writeFile(path.join(stDir, 'Special Titles copy 17.x.aep'), 'RIFXdup');
    await fsp.writeFile(path.join(stDir, 'preview.mp4'), 'MP4prev');
    await fsp.writeFile(path.join(stDir, 'cover.png'), 'PNGcover');

    const scanned = scanner.scanTemplateDirectory(tmp);
    assert.equal(scanned.length, 4, 'Titles Factory aep + ffx + mogrt + main standalone aep (legacy copy skipped, companion previews deduped)');
    const tfItem = scanned.find(x => x.name === 'Demo-01');
    assert.ok(tfItem && tfItem.thumb && tfItem.variants.length === 2);
    const ffxItem = scanned.find(x => x.kind === 'ffx');
    assert.equal(ffxItem.name, 'Glow');
    const stItem = scanned.find(x => x.name === 'Special Titles');
    assert.ok(stItem && stItem.video && stItem.video.endsWith('preview.mp4'));
    assert.ok(stItem.thumb && stItem.thumb.endsWith('cover.png'), 'generic cover.png is used as the AEP thumbnail');

    // Scan a dedicated local media folder with nested subfolders (videos, images, design files, audio)
    const mediaDir = path.join(tmp, 'MediaPack');
    await fsp.mkdir(path.join(mediaDir, '视频素材', '转场'), { recursive: true });
    await fsp.mkdir(path.join(mediaDir, '音效'), { recursive: true });
    await fsp.writeFile(path.join(mediaDir, '视频素材', 'intro.mp4'), 'MP4');
    await fsp.writeFile(path.join(mediaDir, '视频素材', '转场', 'clip.mkv'), 'MKV');
    await fsp.writeFile(path.join(mediaDir, 'logo.png'), 'PNG');
    await fsp.writeFile(path.join(mediaDir, 'photo.jpg'), 'JPG');
    await fsp.writeFile(path.join(mediaDir, 'render.exr'), 'EXR');
    await fsp.writeFile(path.join(mediaDir, 'hero.psd'), 'PSD');
    await fsp.writeFile(path.join(mediaDir, '音效', 'sfx.wav'), 'WAV');
    const mediaItems = scanner.scanTemplateDirectory(mediaDir);
    assert.equal(mediaItems.length, 7, 'video, image, design and audio files are all scanned');
    const mp4 = mediaItems.find(x => x.name === 'intro');
    assert.equal(mp4.kind, 'video'); assert.equal(mp4.category, '视频'); assert.equal(mp4.ext, 'MP4'); assert.equal(mp4.playable, true); assert.ok(mp4.video); assert.equal(mp4.relDir, '视频素材');
    const mkv = mediaItems.find(x => x.name === 'clip');
    assert.equal(mkv.kind, 'video'); assert.equal(mkv.playable, false); assert.equal(mkv.video, null); assert.equal(mkv.relDir, '视频素材/转场');
    const png = mediaItems.find(x => x.name === 'logo');
    assert.equal(png.kind, 'image'); assert.equal(png.category, '图片'); assert.equal(png.transparent, true); assert.ok(png.thumb); assert.equal(png.relDir, '');
    const jpg = mediaItems.find(x => x.name === 'photo');
    assert.equal(jpg.kind, 'image'); assert.equal(jpg.transparent, false); assert.ok(jpg.thumb);
    const exr = mediaItems.find(x => x.name === 'render');
    assert.equal(exr.kind, 'image'); assert.equal(exr.playable, false); assert.equal(exr.thumb, null);
    const psd = mediaItems.find(x => x.name === 'hero');
    assert.equal(psd.kind, 'design'); assert.equal(psd.category, '设计稿'); assert.equal(psd.ext, 'PSD');
    const wav = mediaItems.find(x => x.name === 'sfx');
    assert.equal(wav.kind, 'audio'); assert.equal(wav.category, '音频'); assert.equal(wav.playable, true); assert.ok(wav.audio); assert.equal(wav.relDir, '音效');

    // Verify hierarchical subfolder grouping at each level
    const rootLevel = scanner.listFolderLevel(mediaItems, '');
    assert.deepEqual(rootLevel.folders.map(f => [f.name, f.count]), [['视频素材', 2], ['音效', 1]]);
    assert.equal(rootLevel.files.length, 4, 'only root-level direct files appear alongside top-level subfolders');
    const videoLevel = scanner.listFolderLevel(mediaItems, '视频素材');
    assert.deepEqual(videoLevel.folders.map(f => [f.name, f.relDir, f.count]), [['转场', '视频素材/转场', 1]]);
    assert.deepEqual(videoLevel.files.map(f => f.name), ['intro']);
    const nestedLevel = scanner.listFolderLevel(mediaItems, '视频素材/转场');
    assert.equal(nestedLevel.folders.length, 0);
    assert.deepEqual(nestedLevel.files.map(f => f.name), ['clip']);

    // Verify motionEngine.jsx imports local media assets cleanly (reuse footage, fit oversized down, keep small at 100%, PSD layered comp)
    {
      class FolderItem { constructor(name, parent) { this.name = name; this.parentFolder = parent; } }
      class FootageItem { constructor(file, w, h) { this.name = path.basename(file.fsName); this.mainSource = { file }; this.width = w; this.height = h; this.parentFolder = null; } }
      class CompItem {
        constructor(name, w, h) {
          this.name = name; this.width = w; this.height = h; this.time = 1.25; this.added = [];
          this.layers = { add: item => { const l = { name: item.name, index: 1, startTime: 0, scale: [100, 100, 100], property: () => ({ property: () => ({ setValue(v) { l.scale = v; } }) }) }; this.added.push(l); return l; } };
        }
      }
      const rootFolder = new FolderItem('Root', null);
      const projItems = [];
      let imports = 0, undoDepth = 0;
      const activeComp = new CompItem('Main', 1920, 1080);
      const mockApp = {
        beginUndoGroup() { undoDepth++; },
        endUndoGroup() { undoDepth--; },
        project: {
          rootFolder, activeItem: activeComp,
          get numItems() { return projItems.length; },
          item: i => projItems[i - 1],
          items: { addFolder(name) { const f = new FolderItem(name, rootFolder); projItems.push(f); return f; } },
          importFile(io) {
            assert.equal(undoDepth, 0, 'importFile must run outside beginUndoGroup');
            imports++;
            const item = io.importAs === 'COMP_CROPPED_LAYERS'
              ? new CompItem(path.basename(io.file.fsName), 800, 600)
              : new FootageItem(io.file, /big/i.test(io.file.fsName) ? 3840 : 200, /big/i.test(io.file.fsName) ? 2160 : 200);
            projItems.push(item);
            return item;
          }
        }
      };
      const jobFiles = {
        bigJob: JSON.stringify({ kind: 'video', name: 'big', file: '/media/big.mp4', fitToComp: true }),
        smallJob: JSON.stringify({ kind: 'image', name: 'icon', file: '/media/icon.png', fitToComp: true }),
        psdJob: JSON.stringify({ kind: 'design', name: 'hero', file: '/media/hero.psd', fitToComp: true }),
      };
      function MockFile(p) { this.fsName = p; this.name = path.basename(p); this.exists = true; this.open = () => true; this.close = () => {}; this.read = () => jobFiles[p] || '{}'; }
      MockFile.encode = s => s;
      function ImportOptions(file) { this.file = file; this.canImportAs = () => true; }
      const ImportAsType = { FOOTAGE: 'FOOTAGE', PROJECT: 'PROJECT', COMP_CROPPED_LAYERS: 'COMP_CROPPED_LAYERS' };
      const ctx = vm.createContext({ app: mockApp, File: MockFile, FolderItem, FootageItem, CompItem, ImportOptions, ImportAsType, Array, Object, String, Number, Math, RegExp, isFinite, Error });
      vm.runInContext(engineSrc, ctx);

      const rBig = JSON.parse(ctx.mkMotionImportTemplate('bigJob'));
      assert.equal(rBig.ok, true); assert.equal(rBig.addedToTimeline, true);
      assert.deepEqual(Array.from(activeComp.added[0].scale), [50, 50, 100], '4K video fits down to 1080p comp');
      // Importing the exact same file again reuses existing FootageItem instead of duplicating it
      const rBig2 = JSON.parse(ctx.mkMotionImportTemplate('bigJob'));
      assert.equal(rBig2.ok, true); assert.equal(imports, 1, 'duplicate footage import is reused');

      const rSmall = JSON.parse(ctx.mkMotionImportTemplate('smallJob'));
      assert.equal(rSmall.ok, true);
      assert.deepEqual(Array.from(activeComp.added[2].scale), [100, 100, 100], 'small images stay at 100% instead of upscaling');

      const rPsd = JSON.parse(ctx.mkMotionImportTemplate('psdJob'));
      assert.equal(rPsd.ok, true); assert.equal(rPsd.asComp, true, 'PSD imports as layered cropped comp when supported');

      // Without an active comp, media still imports cleanly into the Project panel
      mockApp.project.activeItem = null;
      const rProjOnly = JSON.parse(ctx.mkMotionImportTemplate('smallJob'));
      assert.equal(rProjOnly.ok, true); assert.equal(rProjOnly.addedToTimeline, false);
    }

    const cacheDir = path.join(tmp, 'cache');
    const mPrev = scanner.ensureMogrtPreview(mogrtFile, cacheDir);
    assert.equal(fs.readFileSync(mPrev.thumb, 'utf8'), 'PNG_THUMB_DATA');
    assert.equal(fs.readFileSync(mPrev.video, 'utf8'), 'MP4_VIDEO_DATA');
    const extractedAep = scanner.extractMogrtAep(mogrtFile, cacheDir);
    assert.equal(fs.readFileSync(extractedAep, 'utf8'), 'RIFXinnerAepData');

    // Test user clip save, list, import, delete, and snapshot diffing
    const userLib = path.join(tmp, 'user-lib');
    const beforeSnap = {
      comp: 1, name: 'Main',
      layers: [{ id: 10, name: 'Card', omitted: [], tracks: [
        { path: [['ADBE Transform Group', 1], ['ADBE Opacity', 1]], type: 'OneD', keys: [], value: 100 },
      ] }],
    };
    const afterSnap = {
      comp: 1, name: 'Main',
      layers: [{ id: 10, name: 'Card', omitted: [], tracks: [
        {
          path: [['ADBE Transform Group', 1], ['ADBE Opacity', 1]], type: 'OneD',
          keys: [
            { time: 1.0, value: 0, inInterp: 'bezier', outInterp: 'bezier', inEase: [{ speed: 0, influence: 33.3 }], outEase: [{ speed: 0, influence: 33.3 }] },
            { time: 1.5, value: 100, inInterp: 'bezier', outInterp: 'bezier', inEase: [{ speed: 0, influence: 75 }], outEase: [{ speed: 0, influence: 33.3 }] },
          ],
        },
      ] }],
    };
    const built = scanner.makeClipFromSnapshots(afterSnap, beforeSnap);
    assert.equal(built.clip.duration, 0.5);
    const saved = scanner.saveUserClip('自定义卡片淡入', ['UI', '卡片'], built.clip, userLib);
    assert.equal(scanner.listUserClips(userLib).length, 1);

    // Renaming only rewrites the display name: the id, file and contentHash stay intact.
    const renamed = scanner.renameUserClip(saved.id, '  重命名卡片淡入  ', userLib);
    assert.equal(renamed.name, '重命名卡片淡入', 'the new name is trimmed and stored');
    assert.equal(renamed.id, saved.id);
    assert.equal(renamed.file, saved.file, 'renaming never moves the record file');
    const reread = scanner.listUserClips(userLib);
    assert.equal(reread.length, 1);
    assert.equal(reread[0].name, '重命名卡片淡入');
    assert.equal(reread[0].contentHash, saved.contentHash, 'the clip payload hash is untouched');
    assert.throws(() => scanner.renameUserClip(saved.id, '   ', userLib), /请输入动效名称/, 'a blank new name is rejected');
    assert.throws(() => scanner.renameUserClip('00000000-0000-0000-0000-000000000000', 'x', userLib), /未找到/, 'a missing clip is reported');
    assert.throws(() => scanner.renameUserClip('../escape', 'x', userLib), /ID 无效/, 'path traversal ids are rejected');

    // Export writes the same schema the importer accepts, so it round-trips across machines.
    const exportFile = path.join(tmp, 'exported-clip.json');
    checkExportDialog(tmp, saved, userLib);
    assert.equal(scanner.exportUserClip(saved.id, exportFile, userLib), exportFile);
    const exported = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
    assert.equal(exported.schemaVersion, 1);
    assert.equal(exported.id, saved.id);
    assert.equal(exported.name, '重命名卡片淡入');
    assert.equal(exported.contentHash, saved.contentHash);
    assert.equal(exported.clip.layers.length, saved.clip.layers.length);
    const importedLib = path.join(tmp, 'imported-lib');
    const reimported = scanner.importUserClipFile(exportFile, '导入的卡片淡入', importedLib);
    assert.equal(reimported.name, '导入的卡片淡入');
    assert.equal(scanner.listUserClips(importedLib).length, 1);
    assert.throws(() => scanner.exportUserClip(saved.id, '', userLib), /请选择导出位置/, 'a blank destination is rejected');
    assert.throws(() => scanner.exportUserClip('00000000-0000-0000-0000-000000000000', exportFile, userLib), /未找到/, 'exporting a missing clip is reported');

    // 4. Verify live MCP server sees BOTH user clip AND built-in curated clips
    const relay = startRelay({ port: 0, idleTimeout: 60000 });
    let capturedApplyJsx = '';
    const bridge = http.createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/health') {
        res.end(JSON.stringify({ name: 'aemcp-bridge', version: catalog.version, host: { appVersion: '26.0' } }));
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      capturedApplyJsx = JSON.parse(Buffer.concat(chunks).toString('utf8')).script;
      res.end(JSON.stringify({ ok: true, result: JSON.stringify({ ok: true, result: { steps: [{ ok: true, result: { tracks: 1 } }], failed: -1 }, logs: [] }) }));
    }).listen(0, '127.0.0.1');
    const client = new Client({ name: 'F2A Motion Lib Test', version: '1' });
    const firstText = r => r.content.find(v => v.type === 'text')?.text || '';

    try {
      await Promise.all([once(relay.server, 'listening'), once(bridge, 'listening')]);
      const cfg = path.join(tmp, 'surehand-cfg.json');
      await fsp.writeFile(cfg, JSON.stringify({ bridgePort: bridge.address().port, token: 'test' }));
      await client.connect(new StdioClientTransport({
        command: process.execPath,
        args: [path.join(mcpDirectory, 'server.cjs')],
        cwd: root,
        env: {
          F2A_MCP_PORT: String(relay.server.address().port),
          SUREHAND_AE_CONFIG: cfg,
          SUREHAND_AE_NO_AUTOSETUP: '1',
          SUREHAND_AE_NO_ACTIVITY_LOG: '1',
          F2A_MOTION_LIBRARY: userLib,
          NODE_PATH: '',
        },
      }));

      const listed = JSON.parse(firstText(await client.callTool({ name: 'ae_motion_list', arguments: {} })));
      assert.equal(listed.clips[0].id, saved.id, 'user clip listed first');
      assert.equal(listed.clips[0].name, '重命名卡片淡入', 'the panel rename is visible to MCP');
      assert.equal(listed.clips[0].source, 'user');
      const builtinListed = listed.clips.filter(c => c.source === 'builtin');
      assert.equal(builtinListed.length, builtin.clips.length, 'all built-in clips exposed via MCP ae_motion_list');

      const filtered = JSON.parse(firstText(await client.callTool({ name: 'ae_motion_list', arguments: { query: '过冲' } })));
      assert.ok(filtered.clips.length >= 4, 'query filters curated overshoot clips');

      // Apply an exit clip without passing position_anchor -> should auto-default to "start"
      const exitClip = builtin.clips.find(c => c.defaultAnchor === 'start');
      assert.ok(exitClip);
      const applyRes = await client.callTool({ name: 'ae_motion_apply', arguments: { clip_id: exitClip.id, comp_id: 1, layer_ids: [10] } });
      assert.equal(!!applyRes.isError, false, firstText(applyRes));
      assert.ok(capturedApplyJsx.includes('"position_anchor":"start"'), 'exit clip defaults anchor to start');
    } finally {
      await client.close();
      relay.server.closeAllConnections();
      bridge.closeAllConnections();
      await Promise.all([new Promise(r => relay.server.close(r)), new Promise(r => bridge.close(r))]);
    }

    scanner.deleteUserClip(saved.id, userLib);
    assert.equal(scanner.listUserClips(userLib).length, 0);
    console.log('PASS: template scanner, MOGRT ZIP extraction, user CRUD, and MCP builtin library sync');
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }

  // 5. Verify package-dist ships all new motion runtime files cleanly without privacy issues
  for (const required of [
    'client/motionPanel.js',
    'client/motionPreview.js',
    'client/templateScanner.js',
    'host/motion/motionEngine.jsx',
    'host/motion/aeMotionPresets.jsx',
    'motion-library/builtin.json',
  ]) {
    assert.ok(distFiles.includes(required), 'package-dist missing ' + required);
    const buf = fs.readFileSync(path.join(root, required));
    assert.deepEqual(privacyIssues(buf, identifiers), [], 'privacy leak in ' + required);
  }

  // 6. Panel UX regressions: recording gone, rename wired, template tab deduped, primary chips
  // neutral, favourites (star + 收藏 filter) wired.
  const panelSrc = fs.readFileSync(path.join(root, 'client/motionPanel.js'), 'utf8');
  const panelCss = fs.readFileSync(path.join(root, 'client/style.css'), 'utf8');
  assert.doesNotMatch(panelSrc, /startRecording|state\.recording|开始录制|取消录制|停止并保存|录制动效/, 'the panel no longer records manual AE edits');
  assert.doesNotMatch(panelSrc, /name === "record"|name === "stop"/, 'the record/stop glyphs went with the button');
  assert.match(panelSrc, /scanner\.renameUserClip\(item\.id, name\)/, 'saved clips are renamed through the storage module');
  assert.match(panelSrc, /state\.renameId === item\.id/, 'the card switches its title into the rename form');
  assert.match(panelCss, /\.f2m-rename-input\{/, 'the inline rename field has its own style');
  assert.match(panelSrc, /f2m-title is-editable/, 'a saved clip name is the rename affordance');
  assert.match(panelSrc, /titleEl\.onclick = beginRename/, 'clicking the saved clip name starts renaming');
  assert.doesNotMatch(panelSrc, /is-rename/, 'the pencil rename icon is gone');
  assert.match(panelCss, /\.f2m-title\.is-editable:hover\{[^}]*color:var\(--accent-hi\)/, 'the editable name highlights on hover');
  assert.match(panelCss, /\.f2m-actions\{[^}]*flex-direction:column/, 'saved-clip actions stack vertically');
  assert.match(panelSrc, /function exportUserClipDialog\(item\)/, 'saved clips can be exported from the panel');
  assert.match(panelSrc, /scanner\.exportUserClip\(item\.id, target\)/, 'export writes through the storage module');
  assert.match(panelSrc, /scale_relative:\s*item\.source !== "user"/, 'saved clips apply authored scale values');
  assert.match(panelSrc, /rotation_relative:\s*item\.source !== "user"/, 'saved clips apply authored rotation values');
  assert.doesNotMatch(panelSrc, /f2m-del is-confirm/, 'delete confirmation is not squeezed into the icon column');
  assert.match(panelSrc, /f2m-confirm-label/, 'delete confirmation replaces the footer content');
  assert.match(panelCss, /\.f2m-foot\.is-confirming\{/, 'delete confirmation gets a full-width footer');
  assert.match(panelCss, /\.f2m-confirm-btn\{[^}]*height:24px/, 'delete confirmation buttons meet the target size');
  assert.match(panelSrc, /name === "download"/, 'the export action has a download glyph');
  assert.ok(panelSrc.indexOf('var exportBtn') < panelSrc.indexOf('var delBtn'), 'export sits above delete in the stacked pair');
  assert.match(panelCss, /\.f2m-actions \.f2m-del\{[^}]*height:16px/, 'the stacked icons keep a compact row');
  assert.match(panelCss, /\.f2m-card:hover\{[^}]*border-color:#6e6e6e/, 'the card hover border is brighter');
  assert.doesNotMatch(panelSrc, /选择本地模板目录/, 'the empty local-files tab keeps only the top add-directory action');
  const panelHtml = fs.readFileSync(path.join(root, 'client/index.html'), 'utf8');
  assert.match(panelHtml, /data-tab="templates"[^>]*>本地文件</, 'tab is labeled 本地文件');
  assert.match(panelSrc, /templates:\s*"本地文件 \(/, 'runtime tab counter uses 本地文件');
  assert.match(panelCss, /\.f2m-chip-act\.primary\{[^}]*background:var\(--surface-hi\)[^}]*color:var\(--text\)/, 'primary chips use a raised graphite fill instead of a blue one');
  assert.doesNotMatch(panelCss, /\.f2m-chip-act\.primary\{[^}]*background:var\(--accent\)/, 'primary chips paint no solid accent fill');
  assert.doesNotMatch(panelCss, /\.f2m-chip-act\.primary\{[^}]*background:var\(--accent-dim\)/, 'primary chips paint no accent tint');
  // Favourites: a hollow star on every motion card turns solid when saved, and the 收藏 pill
  // in the category strip filters the current tab down to those keys.
  assert.match(panelSrc, /f2a\.motionFavorites/, 'favourites persist under their own storage key');
  assert.match(panelSrc, /function favoriteButton\(item\)/, 'motion cards render a favourite star');
  assert.match(panelSrc, /function toggleFavorite\(item\)/, 'one helper toggles a favourite');
  assert.match(panelSrc, /name === "star" \|\| name === "star-filled"/, 'the star has hollow and filled glyphs');
  assert.match(panelSrc, /categories: \["全部", "收藏"\]/, 'the category strip includes the 收藏 filter');
  assert.match(panelSrc, /favoritesOnly/, 'the 收藏 filter checks the saved keys');
  assert.equal((panelSrc.match(/stage\.appendChild\(favoriteButton\(item\)\)/g) || []).length, 2, 'the star floats on both motion and template previews');
  assert.match(panelCss, /\.f2m-fav\{[^}]*position:absolute;[^}]*top:5px;[^}]*right:5px/, 'the star sits in the preview top-right corner');
  assert.match(panelCss, /\.f2m-fav\{[^}]*width:24px;[^}]*height:24px/, 'the star is larger than the footer icons');
  assert.match(panelCss, /\.f2m-fav \.f2m-svg-ico\{width:16px; height:16px;?\}/, 'the star glyph scales with the button');
  assert.doesNotMatch(panelCss, /\.f2m-fav\{[^}]*border-radius:50%/, 'the star has no circular disc');
  assert.doesNotMatch(panelCss, /\.f2m-fav\{[^}]*background:rgba\(/, 'the star paints no backing plate');
  assert.match(panelCss, /\.f2m-varbar\{[^}]*right:34px/, 'template variant pills make room for the star');
  assert.match(panelCss, /\.f2m-fav\.is-on\{[^}]*color:var\(--star\)/, 'a saved star paints in the star colour');
  console.log('PASS: all new motion library files included in package-dist and privacy-clean; recording removed, rename wired, template tab deduped, primary chips neutral, favourites wired');
}

check().catch(err => { console.error(err); process.exitCode = 1; });
