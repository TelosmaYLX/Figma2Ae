'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writePsd } = require('./ag-psd.cjs');
const { detectImageExt } = require('../../openpencil/png.cjs');
const { decodeImageRgba } = require('../../openpencil/decode-image.cjs');
const safeFilename = require('../../host/figma/aeFilename.js');
const { redundantImageCrop } = require('../../host/figma/svgParser.js');

const PSD_BLEND_MAP = {
  PASS_THROUGH: 'pass through',
  NORMAL: 'normal',
  DARKEN: 'darken',
  MULTIPLY: 'multiply',
  LINEAR_BURN: 'linear burn',
  PLUS_DARKER: 'linear burn',
  COLOR_BURN: 'color burn',
  LIGHTEN: 'lighten',
  SCREEN: 'screen',
  LINEAR_DODGE: 'linear dodge',
  PLUS_LIGHTER: 'linear dodge',
  COLOR_DODGE: 'color dodge',
  OVERLAY: 'overlay',
  SOFT_LIGHT: 'soft light',
  HARD_LIGHT: 'hard light',
  DIFFERENCE: 'difference',
  EXCLUSION: 'exclusion',
  HUE: 'hue',
  SATURATION: 'saturation',
  COLOR: 'color',
  LUMINOSITY: 'luminosity',
};

function psdBlendMode(mode) {
  return PSD_BLEND_MAP[mode ? String(mode).toUpperCase() : ''] || 'normal';
}

// A one-texel footprint gives bilinear interpolation. Widen it on each
// shrinking axis so fine detail and translucent edges contribute by area.
function sampleRgba(src, cx, cy, spanX, spanY, out, offset) {
  const left = cx - spanX / 2, right = cx + spanX / 2;
  const top = cy - spanY / 2, bottom = cy + spanY / 2;
  const x0 = Math.max(0, Math.floor(left)), x1 = Math.min(src.width, Math.ceil(right));
  const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(src.height, Math.ceil(bottom));
  if (x0 >= x1 || y0 >= y1) return;
  let r = 0, g = 0, b = 0, alpha = 0;
  for (let y = y0; y < y1; y++) {
    const height = Math.min(y + 1, bottom) - Math.max(y, top);
    let i = (y * src.width + x0) * 4;
    for (let x = x0; x < x1; x++, i += 4) {
      const width = Math.min(x + 1, right) - Math.max(x, left);
      const weight = width * height * src.data[i + 3];
      r += weight * src.data[i];
      g += weight * src.data[i + 1];
      b += weight * src.data[i + 2];
      alpha += weight;
    }
  }
  if (alpha > 0) {
    out[offset] = Math.round(r / alpha);
    out[offset + 1] = Math.round(g / alpha);
    out[offset + 2] = Math.round(b / alpha);
    out[offset + 3] = Math.round(alpha / (spanX * spanY));
  }
}

function resizeRgba(src, targetW, targetH) {
  const tw = Math.max(1, Math.round(targetW));
  const th = Math.max(1, Math.round(targetH));
  if (tw === src.width && th === src.height) {
    return { width: tw, height: th, data: new Uint8ClampedArray(src.data) };
  }
  const out = new Uint8ClampedArray(tw * th * 4);
  const scaleX = src.width / tw, scaleY = src.height / th;
  const spanX = Math.max(1, scaleX), spanY = Math.max(1, scaleY);
  for (let y = 0; y < th; y++) {
    const sy = (y + 0.5) * scaleY;
    for (let x = 0; x < tw; x++) {
      sampleRgba(src, (x + 0.5) * scaleX, sy, spanX, spanY, out, (y * tw + x) * 4);
    }
  }
  return { width: tw, height: th, data: out };
}

// Warp source image through 2D affine matrix [a, b, c, d, e, f] mapping
// source pixels (sx, sy) -> output pixels (a*sx + c*sy + e, b*sx + d*sy + f).
function warpRgbaAffine(src, outW, outH, mat) {
  const tw = Math.max(1, Math.round(outW));
  const th = Math.max(1, Math.round(outH));
  const [a, b, c, d, e, f] = mat;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-10) {
    return resizeRgba(src, tw, th);
  }
  const invA = d / det, invB = -b / det, invC = -c / det, invD = a / det;
  const spanX = Math.max(1, Math.hypot(invA, invC)), spanY = Math.max(1, Math.hypot(invB, invD));
  const bilinear = spanX === 1 && spanY === 1;
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) {
    const dy = (y + 0.5) - f;
    for (let x = 0; x < tw; x++) {
      const dx = (x + 0.5) - e;
      const sx = invA * dx + invC * dy, sy = invB * dx + invD * dy;
      if (bilinear && (sx < 0 || sy < 0 || sx > src.width || sy > src.height)) continue;
      sampleRgba(src, sx, sy, spanX, spanY, out, (y * tw + x) * 4);
    }
  }
  return { width: tw, height: th, data: out };
}

function psdArcToCubics(x1, y1, rx, ry, phiDeg, largeArc, sweep, x2, y2) {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-6 || ry < 1e-6) return [[x1, y1, x2, y2, x2, y2]];
  const phi = phiDeg * Math.PI / 180, cosP = Math.cos(phi), sinP = Math.sin(phi);
  const dx2 = (x1 - x2) / 2, dy2 = (y1 - y2) / 2;
  const x1p = cosP * dx2 + sinP * dy2, y1p = -sinP * dx2 + cosP * dy2;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const rx2 = rx * rx, ry2 = ry * ry, x1p2 = x1p * x1p, y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(den > 0 ? num / den : 0);
  const cxp = coef * (rx * y1p) / ry, cyp = coef * -(ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy, len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const c = len > 0 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(c);
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / segs, alpha = (4 / 3) * Math.tan(step / 4), out = [];
  for (let i = 0; i < segs; i++) {
    const a1 = t1 + i * step, a2 = a1 + step;
    const c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(a2), s2 = Math.sin(a2);
    const p1x = c1 - alpha * s1, p1y = s1 + alpha * c1;
    const p2x = c2 + alpha * s2, p2y = s2 - alpha * c2;
    const map = (ux, uy) => [cx + cosP * rx * ux - sinP * ry * uy, cy + sinP * rx * ux + cosP * ry * uy];
    const q1 = map(p1x, p1y), q2 = map(p2x, p2y), q3 = map(c2, s2);
    out.push([q1[0], q1[1], q2[0], q2[1], q3[0], q3[1]]);
  }
  return out;
}

function svgPathsToPsdVectorMask(pathList, mat) {
  const m = mat && mat.length === 6 ? mat : [1, 0, 0, 1, 0, 0];
  const tx = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const psdPaths = [];

  for (let pi = 0; pi < pathList.length; pi++) {
    const entry = pathList[pi];
    const dStr = entry && (entry.d || entry.data);
    if (!dStr) continue;
    const evenOdd = entry.evenOdd === true || entry.windingRule === 'EVENODD';
    const fillRule = evenOdd ? 'even-odd' : 'non-zero';
    const firstOp = evenOdd ? 'exclude' : 'combine';
    const tokens = dStr.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
    if (!tokens || !tokens.length) continue;

    let ti = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, prevC2x = 0, prevC2y = 0, prevQ1x = 0, prevQ1y = 0, prevCmd = '';
    let curSub = null;
    let entrySubCount = 0;

    const isNum = () => ti < tokens.length && !/^[a-zA-Z]$/.test(tokens[ti]);
    const nextNum = () => parseFloat(tokens[ti++]) || 0;

    const finishSub = closed => {
      if (!curSub || !curSub.knots.length) { curSub = null; return; }
      curSub.open = !closed;
      if (closed && curSub.knots.length > 1) {
        const first = curSub.knots[0], last = curSub.knots[curSub.knots.length - 1];
        if (Math.hypot(last.points[2] - first.points[2], last.points[3] - first.points[3]) < 1e-2) {
          first.points[0] = last.points[0];
          first.points[1] = last.points[1];
          curSub.knots.pop();
        }
      }
      if (curSub.knots.length) psdPaths.push(curSub);
      curSub = null;
    };

    const startSub = (x, y) => {
      if (curSub) finishSub(false);
      const p = tx(x, y);
      curSub = {
        open: true,
        fillRule,
        knots: [{ linked: false, points: [p[0], p[1], p[0], p[1], p[0], p[1]] }],
      };
      if (entrySubCount === 0) curSub.operation = firstOp;
      entrySubCount++;
    };

    const addLine = (x, y) => {
      if (!curSub) startSub(cx, cy);
      const p = tx(x, y);
      const last = curSub.knots[curSub.knots.length - 1];
      if (Math.hypot(p[0] - last.points[2], p[1] - last.points[3]) < 1e-4) return;
      curSub.knots.push({ linked: false, points: [p[0], p[1], p[0], p[1], p[0], p[1]] });
    };

    const addCubic = (x1, y1, x2, y2, x, y) => {
      if (!curSub) startSub(cx, cy);
      const c1 = tx(x1, y1), c2 = tx(x2, y2), p = tx(x, y);
      const last = curSub.knots[curSub.knots.length - 1];
      last.points[4] = c1[0];
      last.points[5] = c1[1];
      curSub.knots.push({ linked: false, points: [c2[0], c2[1], p[0], p[1], p[0], p[1]] });
    };

    while (ti < tokens.length) {
      if (/^[a-zA-Z]$/.test(tokens[ti])) cmd = tokens[ti++];
      if (cmd === 'Z' || cmd === 'z') {
        finishSub(true);
        cx = sx; cy = sy; prevCmd = cmd; continue;
      }
      if (!isNum()) break;
      switch (cmd) {
        case 'M': case 'm': {
          const rel = cmd === 'm'; let firstPt = true;
          while (isNum()) {
            const mx = nextNum() + (rel ? cx : 0), my = nextNum() + (rel ? cy : 0);
            if (firstPt) { startSub(mx, my); sx = mx; sy = my; firstPt = false; }
            else addLine(mx, my);
            cx = mx; cy = my;
          }
          prevCmd = cmd; break;
        }
        case 'L': case 'l': {
          const rel = cmd === 'l';
          while (isNum()) {
            const lx = nextNum() + (rel ? cx : 0), ly = nextNum() + (rel ? cy : 0);
            addLine(lx, ly); cx = lx; cy = ly;
          }
          prevCmd = cmd; break;
        }
        case 'H': case 'h': {
          const rel = cmd === 'h';
          while (isNum()) {
            const hx = nextNum() + (rel ? cx : 0);
            addLine(hx, cy); cx = hx;
          }
          prevCmd = cmd; break;
        }
        case 'V': case 'v': {
          const rel = cmd === 'v';
          while (isNum()) {
            const vy = nextNum() + (rel ? cy : 0);
            addLine(cx, vy); cy = vy;
          }
          prevCmd = cmd; break;
        }
        case 'C': case 'c': {
          const rel = cmd === 'c';
          while (isNum()) {
            const x1 = nextNum() + (rel ? cx : 0), y1 = nextNum() + (rel ? cy : 0);
            const x2 = nextNum() + (rel ? cx : 0), y2 = nextNum() + (rel ? cy : 0);
            const ex = nextNum() + (rel ? cx : 0), ey = nextNum() + (rel ? cy : 0);
            addCubic(x1, y1, x2, y2, ex, ey);
            prevC2x = x2; prevC2y = y2; cx = ex; cy = ey; prevCmd = 'C';
          }
          break;
        }
        case 'S': case 's': {
          const rel = cmd === 's';
          while (isNum()) {
            const sx1 = (prevCmd === 'C' || prevCmd === 'S') ? 2 * cx - prevC2x : cx;
            const sy1 = (prevCmd === 'C' || prevCmd === 'S') ? 2 * cy - prevC2y : cy;
            const sx2 = nextNum() + (rel ? cx : 0), sy2 = nextNum() + (rel ? cy : 0);
            const sex = nextNum() + (rel ? cx : 0), sey = nextNum() + (rel ? cy : 0);
            addCubic(sx1, sy1, sx2, sy2, sex, sey);
            prevC2x = sx2; prevC2y = sy2; cx = sex; cy = sey; prevCmd = 'S';
          }
          break;
        }
        case 'Q': case 'q': {
          const rel = cmd === 'q';
          while (isNum()) {
            const qx = nextNum() + (rel ? cx : 0), qy = nextNum() + (rel ? cy : 0);
            const qex = nextNum() + (rel ? cx : 0), qey = nextNum() + (rel ? cy : 0);
            addCubic(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), qex + (2 / 3) * (qx - qex), qey + (2 / 3) * (qy - qey), qex, qey);
            prevQ1x = qx; prevQ1y = qy; cx = qex; cy = qey; prevCmd = 'Q';
          }
          break;
        }
        case 'T': case 't': {
          const rel = cmd === 't';
          while (isNum()) {
            const tqx = (prevCmd === 'Q' || prevCmd === 'T') ? 2 * cx - prevQ1x : cx;
            const tqy = (prevCmd === 'Q' || prevCmd === 'T') ? 2 * cy - prevQ1y : cy;
            const tex = nextNum() + (rel ? cx : 0), tey = nextNum() + (rel ? cy : 0);
            addCubic(cx + (2 / 3) * (tqx - cx), cy + (2 / 3) * (tqy - cy), tex + (2 / 3) * (tqx - tex), tey + (2 / 3) * (tqy - tey), tex, tey);
            prevQ1x = tqx; prevQ1y = tqy; cx = tex; cy = tey; prevCmd = 'T';
          }
          break;
        }
        case 'A': case 'a': {
          const rel = cmd === 'a';
          while (isNum()) {
            const arx = nextNum(), ary = nextNum(), arot = nextNum();
            const laf = nextNum() ? 1 : 0, swf = nextNum() ? 1 : 0;
            const aex = nextNum() + (rel ? cx : 0), aey = nextNum() + (rel ? cy : 0);
            const cubs = psdArcToCubics(cx, cy, arx, ary, arot, laf, swf, aex, aey);
            for (const c of cubs) addCubic(c[0], c[1], c[2], c[3], c[4], c[5]);
            cx = aex; cy = aey; prevCmd = 'A';
          }
          break;
        }
        default:
          ti++;
      }
    }
    if (curSub) finishSub(false);
  }

  return psdPaths.length ? { paths: psdPaths } : null;
}

function psdRoundedRectPath(w, h, r, radii) {
  if (!(w > 0 && h > 0)) return '';
  let tl = radii ? (radii[0] || 0) : (r || 0);
  let tr = radii ? (radii[1] || 0) : (r || 0);
  let br = radii ? (radii[2] || 0) : (r || 0);
  let bl = radii ? (radii[3] || 0) : (r || 0);
  if (!tl && !tr && !br && !bl) return 'M0 0L' + w + ' 0L' + w + ' ' + h + 'L0 ' + h + 'Z';
  const s = Math.min(1,
    tl + tr > 0 ? w / (tl + tr) : 1,
    bl + br > 0 ? w / (bl + br) : 1,
    tl + bl > 0 ? h / (tl + bl) : 1,
    tr + br > 0 ? h / (tr + br) : 1);
  tl *= s; tr *= s; br *= s; bl *= s;
  const k = 0.5522847498307936;
  let d = 'M' + tl + ' 0L' + (w - tr) + ' 0';
  if (tr > 0) d += 'C' + (w - tr + tr * k) + ' 0 ' + w + ' ' + (tr - tr * k) + ' ' + w + ' ' + tr;
  d += 'L' + w + ' ' + (h - br);
  if (br > 0) d += 'C' + w + ' ' + (h - br + br * k) + ' ' + (w - br + br * k) + ' ' + h + ' ' + (w - br) + ' ' + h;
  d += 'L' + bl + ' ' + h;
  if (bl > 0) d += 'C' + (bl - bl * k) + ' ' + h + ' 0 ' + (h - bl + bl * k) + ' 0 ' + (h - bl);
  d += 'L0 ' + tl;
  if (tl > 0) d += 'C0 ' + (tl - tl * k) + ' ' + (tl - tl * k) + ' 0 ' + tl + ' 0';
  return d + 'Z';
}

function psdEllipsePath(w, h) {
  if (!(w > 0 && h > 0)) return '';
  const rx = w / 2, ry = h / 2, kx = rx * 0.5522847498307936, ky = ry * 0.5522847498307936;
  return 'M' + rx + ' 0' +
    'C' + (rx + kx) + ' 0 ' + w + ' ' + (ry - ky) + ' ' + w + ' ' + ry +
    'C' + w + ' ' + (ry + ky) + ' ' + (rx + kx) + ' ' + h + ' ' + rx + ' ' + h +
    'C' + (rx - kx) + ' ' + h + ' 0 ' + (ry + ky) + ' 0 ' + ry +
    'C0 ' + (ry - ky) + ' ' + (rx - kx) + ' 0 ' + rx + ' 0Z';
}

function psdBoxMatrix(cx, cy, w, h, rotationDeg) {
  const rad = (rotationDeg || 0) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const lx = -w / 2, ly = -h / 2;
  return [cos, sin, -sin, cos, cx + cos * lx - sin * ly, cy + sin * lx + cos * ly];
}

function vectorMaskBounds(vm) {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const pathItem of (vm && vm.paths) || []) {
    const knots = pathItem.knots;
    for (let i = 0; i < knots.length; i++) {
      const from = knots[i].points, to = knots[(i + 1) % knots.length].points;
      for (let axis = 0; axis < 2; axis++) {
        const a = from[2 + axis], b = from[4 + axis], c = to[axis], d = to[2 + axis];
        min[axis] = Math.min(min[axis], a);
        max[axis] = Math.max(max[axis], a);
        if (pathItem.open && i + 1 === knots.length) continue;
        if (Math.min(b, c) >= Math.min(a, d) && Math.max(b, c) <= Math.max(a, d)) continue;
        // A tangent handle outside the outline is not part of Photoshop's gradient box.
        const u = d - 3 * c + 3 * b - a, v = a - 2 * b + c, w = b - a;
        const disc = v * v - u * w;
        if (disc < 0) continue;
        const roots = Math.abs(u) < 1e-10 ? [-w / (2 * v)] :
          [(-v + Math.sqrt(disc)) / u, (-v - Math.sqrt(disc)) / u];
        for (const t of roots) {
          if (!(t > 0 && t < 1)) continue;
          const s = 1 - t;
          const value = s * s * s * a + 3 * s * t * (s * b + t * c) + t * t * t * d;
          min[axis] = Math.min(min[axis], value);
          max[axis] = Math.max(max[axis], value);
        }
      }
    }
  }
  if (!isFinite(min[0])) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  return { minX: min[0], minY: min[1], maxX: max[0], maxY: max[1] };
}

function isRectangularClip(mask) {
  if (mask.paths.length !== 1) return false;
  const [path] = mask.paths;
  if (path.open || path.knots.length !== 4) return false;
  const points = path.knots.map(knot => knot.points);
  return points.every(([inX, inY, x, y, outX, outY], i) => {
    const prev = points[(i + 3) % 4], next = points[(i + 1) % 4];
    return inX === x && outX === x && inY === y && outY === y &&
      ((prev[2] === x && prev[3] !== y && next[2] !== x && next[3] === y) ||
       (prev[3] === y && prev[2] !== x && next[3] !== y && next[2] === x));
  });
}

function clipCoversLayers(mask, layers) {
  if (!isRectangularClip(mask)) return false;
  const clip = vectorMaskBounds(mask);
  // Fractional clip edges can still attenuate an antialiased edge pixel.
  const left = Math.ceil(clip.minX), right = Math.floor(clip.maxX);
  const top = Math.ceil(clip.minY), bottom = Math.floor(clip.maxY);
  const contains = (x0, y0, x1, y1) => left <= x0 && top <= y0 && right >= x1 && bottom >= y1;

  function covers(layer) {
    if (layer.vectorMask) {
      const box = vectorMaskBounds(layer.vectorMask);
      const stroke = layer.vectorStroke;
      let pad = 0;
      if (stroke && (stroke.lineAlignment !== 'inside' || layer.vectorMask.paths.some(path => path.open))) {
        pad = stroke.lineWidth.value * (stroke.lineJoinType === 'miter' ? Math.max(1, stroke.miterLimit) : 1);
      }
      if (contains(box.minX - pad, box.minY - pad, box.maxX + pad, box.maxY + pad)) return true;
    }
    if (layer.children) return layer.children.every(covers);
    if (!layer.imageData) return false;
    const {width, height, data} = layer.imageData;
    if (contains(layer.left, layer.top, layer.left + width, layer.top + height)) return true;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] &&
            !contains(layer.left + x, layer.top + y, layer.left + x + 1, layer.top + y + 1)) return false;
      }
    }
    return true;
  }
  return layers.every(covers);
}

function visibleShapePaint(paint) {
  return paint && paint.kind !== 'image' && paint.opacity !== 0 &&
    (!paint.stops || paint.stops.some(stop => stop.opacity !== 0));
}

function packetPaintToPsd(paint, bounds) {
  if (!paint || paint.kind === 'image') return null;
  const op = paint.opacity == null ? 1 : Math.max(0, Math.min(1, paint.opacity));
  if (paint.kind === 'solid' && paint.color) {
    return {
      fill: {
        type: 'color',
        color: {
          r: Math.round((paint.color[0] || 0) * 255),
          g: Math.round((paint.color[1] || 0) * 255),
          b: Math.round((paint.color[2] || 0) * 255),
        },
      },
      opacity: op,
    };
  }
  const gradKind = paint.kind === 'grad' ? (paint.type || 'linear') : paint.kind;
  if ((gradKind === 'linear' || gradKind === 'radial' || gradKind === 'angular' || gradKind === 'diamond') &&
      paint.stops && paint.stops.length >= 2 && paint.p0 && paint.p1) {
    const bw = Math.max(1, bounds.maxX - bounds.minX);
    const bh = Math.max(1, bounds.maxY - bounds.minY);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const colorStops = [], opacityStops = [];
    for (const st of paint.stops) {
      const col = st.color || [0, 0, 0];
      const loc = Math.max(0, Math.min(1, typeof st.offset === 'number' ? st.offset : 0));
      colorStops.push({
        color: { r: Math.round((col[0] || 0) * 255), g: Math.round((col[1] || 0) * 255), b: Math.round((col[2] || 0) * 255) },
        location: loc,
        midpoint: 0.5,
      });
      opacityStops.push({
        opacity: Math.max(0, Math.min(1, (st.opacity == null ? 1 : st.opacity) * op)),
        location: loc,
        midpoint: 0.5,
      });
    }
    const p0 = paint.p0, p1 = paint.p1;
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(-dy, dx) * 180 / Math.PI;
    if (gradKind === 'linear') {
      const rad = angle * Math.PI / 180;
      // Photoshop measures 100% along the line through the layer centre to its edges.
      const span = Math.min(bw / Math.abs(Math.cos(rad)), bh / Math.abs(Math.sin(rad)));
      const scale = len > 0 ? len / span : 1;
      return {
        fill: {
          type: 'solid',
          style: 'linear',
          interpolationMethod: 'classic',
          smoothness: 0,
          angle,
          scale,
          align: true,
          offset: { x: ((p0[0] + p1[0]) / 2 - cx) / bw, y: ((p0[1] + p1[1]) / 2 - cy) / bh },
          colorStops,
          opacityStops,
        },
        opacity: 1,
      };
    }
    const styleMap = { radial: 'radial', angular: 'angle', diamond: 'diamond' };
    const boxDim = Math.max(bw, bh);
    const rScale = boxDim > 0 ? Math.max(0.1, Math.min(1.5, (2 * len) / boxDim)) : 1;
    return {
      fill: {
        type: 'solid',
        style: styleMap[gradKind] || 'radial',
        angle,
        scale: rScale,
        align: true,
        offset: { x: (p0[0] - cx) / bw, y: (p0[1] - cy) / bh },
        colorStops,
        opacityStops,
      },
      opacity: 1,
    };
  }
  return null;
}

function packetStrokeToPsd(paint, nd, bounds, fillEnabled) {
  const converted = packetPaintToPsd(paint, bounds);
  if (!converted) return null;
  const capMap = { 1: 'butt', 2: 'round', 3: 'square' };
  const joinMap = { 1: 'miter', 2: 'round', 3: 'bevel' };
  const alignMap = { INSIDE: 'inside', CENTER: 'center', OUTSIDE: 'outside' };
  const dashes = Array.isArray(nd.dash) && nd.dash.length
    ? nd.dash.map(v => ({ value: Number(v) || 0, units: 'Pixels' }))
    : [];
  return {
    strokeEnabled: true,
    fillEnabled: !!fillEnabled,
    lineWidth: { value: nd.strokeWeight ?? 1, units: 'Pixels' },
    lineDashOffset: { value: 0, units: 'Pixels' },
    miterLimit: typeof nd.miter === 'number' ? nd.miter : 100,
    lineCapType: capMap[nd.cap] || 'butt',
    lineJoinType: joinMap[nd.join] || 'miter',
    lineAlignment: alignMap[nd.strokeAlign] || 'center',
    scaleLock: false,
    strokeAdjust: false,
    lineDashSet: dashes,
    blendMode: 'normal',
    opacity: converted.opacity,
    content: converted.fill,
    resolution: 72,
  };
}

function maskLuma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function solidMaskOpacity(node) {
  const opacity = node.opacity ?? 1;
  if (node.maskType === 'VECTOR') return opacity;
  const paint = node.fills?.[0];
  const luma = node.maskType === 'LUMINANCE' && paint?.color ? maskLuma(...paint.color) : 1;
  return opacity * (paint?.opacity ?? 1) * luma;
}

async function buildRasterMaskFromImage(im) {
  const decoded = await decodeImageRgba(Buffer.from(im.data, 'base64'), im.ext);
  const resized = resizeRgba(decoded, im.w || decoded.width, im.h || decoded.height);
  const isLuma = im.maskType === 'LUMINANCE';
  const opacity = im.opacity ?? 1;
  const buf = resized.data;
  for (let i = 0; i < buf.length; i += 4) {
    const luma = isLuma ? maskLuma(buf[i], buf[i + 1], buf[i + 2]) / 255 : 1;
    const v = Math.round(buf[i + 3] * opacity * luma);
    buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
  }
  const left = Math.round(im.x || 0), top = Math.round(im.y || 0);
  return {
    imageData: resized,
    top,
    left,
    right: left + resized.width,
    bottom: top + resized.height,
  };
}

async function applyPacketMask(layers, name, maskId, vectorMasksById, rasterMasksById) {
  if (!maskId || !layers.length) return layers;
  const vMaskNode = vectorMasksById[maskId];
  const rMaskImg = rasterMasksById[maskId];
  if (!vMaskNode && !rMaskImg) return layers;

  if (vMaskNode) {
    const vMask = svgPathsToPsdVectorMask(vMaskNode.paths || [], vMaskNode.matrix);
    if (!vMask) return layers;
    // A full-cover rectangle can drop its path, but its coverage still applies
    // once to the composited artwork, including overlapping fills and strokes.
    const opacity = solidMaskOpacity(vMaskNode);
    const covers = clipCoversLayers(vMask, layers);
    if (covers && opacity === 1) return layers;
    if (layers.length === 1 && (covers || !layers[0].vectorMask)) {
      if (!covers) layers[0].vectorMask = vMask;
      layers[0].opacity = (layers[0].opacity ?? 1) * opacity;
      return layers;
    }
    const group = { name: name || 'Mask Group', children: layers, blendMode: 'pass through', opacity };
    if (!covers) group.vectorMask = vMask;
    return [group];
  }

  const rMask = await buildRasterMaskFromImage(rMaskImg);
  if (layers.length === 1 && !layers[0].mask) {
    layers[0].mask = rMask;
    return layers;
  }
  return [{ name: name || 'Mask Group', children: layers, blendMode: 'pass through', opacity: 1, mask: rMask }];
}

async function buildPsdShapeLayers(nd, vectorMasksById, rasterMasksById) {
  const vm = svgPathsToPsdVectorMask(nd.paths || [], nd.matrix);
  const out = [];
  let blend = psdBlendMode(nd.blend);
  if (blend === 'pass through') blend = 'normal';
  const opacity = typeof nd.opacity === 'number' ? Math.max(0, Math.min(1, nd.opacity)) : 1;

  if (vm) {
    const bounds = vectorMaskBounds(vm);
    let rawFills = (nd.fills || []).filter(visibleShapePaint);
    let rawStrokes = nd.strokeWeight === 0 ? [] : (nd.strokes || []).filter(visibleShapePaint);

    if (nd.strokeAsFill && rawStrokes.length) {
      rawFills = rawStrokes;
      rawStrokes = [];
    }

    if (!rawFills.length && rawStrokes.length && vm.paths.every(subpath => subpath.open)) {
      // Photoshop closes open contours during Boolean operations. Write stroke-only
      // contours as subpaths of a single Add component so each contour stays open.
      vm.paths[0].operation = 'combine';
      for (const subpath of vm.paths.slice(1)) delete subpath.operation;
    }

    if (rawFills.length) {
      for (let fi = 0; fi < rawFills.length; fi++) {
        const fillInfo = packetPaintToPsd(rawFills[fi], bounds);
        if (!fillInfo) continue;
        const shapeLayer = {
          name: rawFills.length > 1 ? nd.name + ' #' + (fi + 1) : nd.name,
          blendMode: blend,
          opacity,
          vectorMask: vm,
          vectorFill: fillInfo.fill,
        };
        if (fillInfo.opacity < 1) shapeLayer.fillOpacity = fillInfo.opacity;
        if (fi === rawFills.length - 1 && rawStrokes.length) {
          const stObj = packetStrokeToPsd(rawStrokes[0], nd, bounds, true);
          if (stObj) shapeLayer.vectorStroke = stObj;
        }
        if (nd.hidden) shapeLayer.hidden = true;
        out.push(shapeLayer);
      }
      for (let si = 1; si < rawStrokes.length; si++) {
        const extraSt = packetStrokeToPsd(rawStrokes[si], nd, bounds, false);
        if (!extraSt) continue;
        const stLayer = {
          name: nd.name + ' 描边' + (si + 1),
          blendMode: blend,
          opacity,
          vectorMask: vm,
          vectorFill: { type: 'color', color: { r: 0, g: 0, b: 0 } },
          vectorStroke: extraSt,
        };
        if (nd.hidden) stLayer.hidden = true;
        out.push(stLayer);
      }
    } else if (rawStrokes.length) {
      for (let si0 = 0; si0 < rawStrokes.length; si0++) {
        const strokeOnly = packetStrokeToPsd(rawStrokes[si0], nd, bounds, false);
        if (!strokeOnly) continue;
        const sl = {
          name: rawStrokes.length > 1 ? nd.name + ' #' + (si0 + 1) : nd.name,
          blendMode: blend,
          opacity,
          vectorMask: vm,
          vectorFill: { type: 'color', color: { r: 0, g: 0, b: 0 } },
          vectorStroke: strokeOnly,
        };
        if (nd.hidden) sl.hidden = true;
        out.push(sl);
      }
    }
  }

  if (nd.outlinedStrokes && nd.outlinedStrokes.length) {
    for (const part of nd.outlinedStrokes) {
      const pvm = svgPathsToPsdVectorMask(part.paths || [], part.matrix);
      if (!pvm) continue;
      const pBounds = vectorMaskBounds(pvm);
      const pFills = (part.fills || []).filter(visibleShapePaint);
      for (const pf of pFills) {
        const pFillInfo = packetPaintToPsd(pf, pBounds);
        if (!pFillInfo) continue;
        const pl = {
          name: nd.name + (out.length ? ' #' + (out.length + 1) : ''),
          blendMode: blend,
          opacity,
          vectorMask: pvm,
          vectorFill: pFillInfo.fill,
        };
        if (pFillInfo.opacity < 1) pl.fillOpacity = pFillInfo.opacity;
        if (nd.hidden) pl.hidden = true;
        out.push(pl);
      }
    }
  }

  return applyPacketMask(out, nd.name, nd.maskId, vectorMasksById, rasterMasksById);
}

function packetTextStyleToPsd(src, fallbackStroke) {
  const fam = src.family || 'Arial', sty = src.style || '';
  const fontName = (sty ? fam + '-' + sty : fam).replace(/\s+/g, '');
  const col = src.color || [0, 0, 0];
  const alpha = src.fillOpacity != null ? src.fillOpacity : (src.opacity != null ? src.opacity : 1);
  const style = {
    font: { name: fontName },
    fontSize: src.fontSize || 12,
    fillColor: {
      r: Math.round((col[0] || 0) * 255),
      g: Math.round((col[1] || 0) * 255),
      b: Math.round((col[2] || 0) * 255),
      a: Math.round(Math.max(0, Math.min(1, alpha)) * 255),
    },
  };
  if (alpha <= 0) style.fillFlag = false;
  if (typeof src.tracking === 'number' && src.tracking) style.tracking = src.tracking;
  if (typeof src.leading === 'number' && src.leading > 0) {
    style.autoLeading = false;
    style.leading = src.leading;
  }
  if (src.decoration === 'UNDERLINE') style.underline = true;
  if (src.decoration === 'STRIKETHROUGH') style.strikethrough = true;
  const st = src.stroke || fallbackStroke;
  if (st && st.color && st.width > 0) {
    style.strokeColor = {
      r: Math.round((st.color[0] || 0) * 255),
      g: Math.round((st.color[1] || 0) * 255),
      b: Math.round((st.color[2] || 0) * 255),
      a: Math.round(Math.max(0, Math.min(1, st.opacity == null ? 1 : st.opacity)) * 255),
    };
    style.strokeFlag = true;
    style.outlineWidth = st.width;
  }
  return style;
}

async function buildPsdTextLayers(t, vectorMasksById, rasterMasksById, linkedFiles) {
  let blend = psdBlendMode(t.blend);
  if (blend === 'pass through') blend = 'normal';
  const opacity = typeof t.opacity === 'number' ? Math.max(0, Math.min(1, t.opacity)) : 1;
  let textStr = '', baseStyle = null, styleRuns = null;

  if (t.runs && t.segs && t.segs.length) {
    textStr = t.segs.map(s => s.characters || '').join('');
    baseStyle = packetTextStyleToPsd(t.segs[0], t.stroke);
    styleRuns = t.segs.map(s => ({ length: (s.characters || '').length, style: packetTextStyleToPsd(s, t.stroke) }));
  } else {
    textStr = t.characters || '';
    baseStyle = packetTextStyleToPsd({
      family: t.family, style: t.style, fontSize: t.fontSize, color: t.color,
      fillOpacity: t.fillOpacity, tracking: t.tracking, leading: t.leading,
      decoration: t.decoration, stroke: t.stroke,
    }, t.stroke);
  }

  const boxW = t.lw || t.w || 0, boxH = t.lh || t.h || 0;
  let skewMatrix = null;
  if (t.nodeMatrix && t.nodeMatrix.length === 6) {
    const [na, nb, nc, nd] = t.nodeMatrix;
    const len1 = Math.hypot(na, nb), len2 = Math.hypot(nc, nd);
    if (len1 > 1e-8 && len2 > 1e-8 && Math.abs(na * nc + nb * nd) > 1e-5 * len1 * len2) {
      skewMatrix = t.nodeMatrix.slice();
    }
  } else if (t.skewX) {
    const cx = t.cx != null ? t.cx : (t.x || 0) + boxW / 2;
    const cy = t.cy != null ? t.cy : (t.y || 0) + boxH / 2;
    const rad = (t.rotation || 0) * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const k = Math.tan(t.skewX * Math.PI / 180);
    const a = cos, b = sin, c = cos * k - sin, d = sin * k + cos;
    const lx = -boxW / 2, ly = -boxH / 2;
    skewMatrix = [a, b, c, d, cx + a * lx + c * ly, cy + b * lx + d * ly];
  }

  const alignMap = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify-all' };
  const paraStyle = {};
  if (t.align && alignMap[t.align]) paraStyle.justification = alignMap[t.align];
  if (typeof t.paragraphSpacing === 'number' && t.paragraphSpacing) paraStyle.spaceAfter = t.paragraphSpacing;
  if (typeof t.paragraphIndent === 'number' && t.paragraphIndent) paraStyle.firstLineIndent = t.paragraphIndent;

  // Skewed text: wrap the unskewed, upright editable Type Layer inside an embedded .psb Smart Object,
  // then apply the skew transform to the Smart Object itself — matching skewed images.
  if (skewMatrix && linkedFiles) {
    const [a, b, c, d, tx, ty] = skewMatrix;
    const len1 = Math.hypot(a, b), len2 = Math.hypot(c, d);
    if (!(len1 > 1e-8 && len2 > 1e-8) || Math.abs(a * d - b * c) <= 1e-8 * len1 * len2) {
      throw new Error('图层「' + (t.name || 'Text') + '」文字变形无效（零面积），无法导出');
    }
    const pad = (t.stroke && t.stroke.width > 0) ? Math.ceil(t.stroke.width) + 2 : 0;
    const innerW = Math.max(1, Math.ceil(boxW) + pad * 2);
    const innerH = Math.max(1, Math.ceil(boxH) + pad * 2);
    const innerPayload = {
      text: textStr,
      shapeType: 'box',
      boxBounds: [0, 0, boxW, boxH],
      transform: [1, 0, 0, 1, pad, pad],
      style: baseStyle,
    };
    if (styleRuns && styleRuns.length) innerPayload.styleRuns = styleRuns;
    if (Object.keys(paraStyle).length) innerPayload.paragraphStyle = paraStyle;
    const innerTextObj = {
      type: 'text',
      name: t.name || 'Text',
      blendMode: 'normal',
      opacity: 1,
      text: innerPayload,
    };
    const innerPsb = Buffer.from(writePsd({ width: innerW, height: innerH, children: [innerTextObj] }, { psb: true }));
    const id = randomUUID();
    const fileName = safeFilename(t.name, 'Text', 100) + '.psb';
    linkedFiles.push({ id, name: fileName, type: '8BPB', creator: '8BIM', data: innerPsb });

    const pt = (lx, ly) => [a * lx + c * ly + tx, b * lx + d * ly + ty];
    const p0 = pt(-pad, -pad);
    const p1 = pt(innerW - pad, -pad);
    const p2 = pt(innerW - pad, innerH - pad);
    const p3 = pt(-pad, innerH - pad);
    const corners = [p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]];

    let left = Math.floor(Math.min(p0[0], p1[0], p2[0], p3[0]) + 1e-6);
    let top = Math.floor(Math.min(p0[1], p1[1], p2[1], p3[1]) + 1e-6);
    const right = Math.ceil(Math.max(p0[0], p1[0], p2[0], p3[0]) - 1e-6);
    const bottom = Math.ceil(Math.max(p0[1], p1[1], p2[1], p3[1]) - 1e-6);
    let imageData = null;
    if (t.psdPreview && t.psdPreview.data) {
      try {
        const decoded = await decodeImageRgba(Buffer.from(t.psdPreview.data, 'base64'), 'png');
        if (decoded && decoded.width > 0 && decoded.height > 0) {
          const pvOp = typeof t.psdPreview.opacity === 'number' ? t.psdPreview.opacity : 1;
          if (pvOp > 0 && pvOp < 1) {
            const copy = new Uint8ClampedArray(decoded.data);
            for (let pi = 3; pi < copy.length; pi += 4) copy[pi] = Math.min(255, Math.round(copy[pi] / pvOp));
            imageData = { width: decoded.width, height: decoded.height, data: copy };
          } else {
            imageData = decoded;
          }
          left = Math.round(t.psdPreview.x);
          top = Math.round(t.psdPreview.y);
        }
      } catch {}
    }
    if (!imageData) {
      const pw = Math.max(1, right - left), ph = Math.max(1, bottom - top);
      imageData = { width: pw, height: ph, data: new Uint8ClampedArray(pw * ph * 4) };
    }
    const smartObj = {
      name: t.name || 'Text',
      imageData,
      top,
      left,
      blendMode: blend,
      opacity,
      placedLayer: {
        id,
        type: 'raster',
        width: innerW,
        height: innerH,
        transform: corners,
      },
    };
    if (t.hidden) smartObj.hidden = true;
    return applyPacketMask([smartObj], t.name, t.maskId, vectorMasksById, rasterMasksById);
  }

  const transform = t.rotation
    ? psdBoxMatrix(t.cx != null ? t.cx : (t.x || 0) + boxW / 2, t.cy != null ? t.cy : (t.y || 0) + boxH / 2, boxW, boxH, t.rotation)
    : [1, 0, 0, 1, Math.round(t.x || 0), Math.round(t.y || 0)];

  const textPayload = {
    text: textStr,
    shapeType: 'box',
    boxBounds: [0, 0, boxW, boxH],
    transform,
    style: baseStyle,
  };
  if (styleRuns && styleRuns.length) textPayload.styleRuns = styleRuns;
  if (Object.keys(paraStyle).length) textPayload.paragraphStyle = paraStyle;

  const textObj = {
    type: 'text',
    name: t.name || 'Text',
    blendMode: blend,
    opacity,
    text: textPayload,
  };
  if (t.hidden) textObj.hidden = true;
  return applyPacketMask([textObj], t.name, t.maskId, vectorMasksById, rasterMasksById);
}

async function buildPsdImageLayers(im, vectorMasksById, rasterMasksById, linkedFiles) {
  if (!im.data) return [];
  const encoded = Buffer.from(im.data, 'base64');
  const src = await decodeImageRgba(encoded, im.ext);
  const nw = src.width || im.natW || 1;
  const nh = src.height || im.natH || 1;
  let blend = psdBlendMode(im.blend);
  if (blend === 'pass through') blend = 'normal';
  const opacity = typeof im.opacity === 'number' ? Math.max(0, Math.min(1, im.opacity)) : 1;

  let left = Math.round(im.x || 0), top = Math.round(im.y || 0);
  let imageData = null;
  let matteVectorMask = null;

  if (im.matte && !redundantImageCrop(im, nw, nh)) {
    const mw = im.cw || im.w || 1, mh = im.ch || im.h || 1;
    const mcx = im.cx != null ? im.cx : (im.x || 0) + mw / 2;
    const mcy = im.cy != null ? im.cy : (im.y || 0) + mh / 2;
    const mPath = im.matte.kind === 'ellipse'
      ? psdEllipsePath(mw, mh)
      : psdRoundedRectPath(mw, mh, im.matte.r || 0, im.matte.radii || null);
    if (mPath) {
      const matteMatrix = (im.nodeMatrix && im.nodeMatrix.length === 6)
        ? im.nodeMatrix
        : psdBoxMatrix(mcx, mcy, mw, mh, im.rotation || 0);
      matteVectorMask = svgPathsToPsdVectorMask([{ d: mPath, evenOdd: false }], matteMatrix);
    }
  }

  let placement, placedLayer;
  if (im.imageMatrix && im.imageMatrix.length === 6) {
    const [a, b, c, d, x, y] = im.imageMatrix;
    placement = [a / nw, b / nw, c / nh, d / nh, x, y];
  } else if (im.rasterScale > 1) {
    const scale = 1 / im.rasterScale;
    placement = [scale, 0, 0, scale, im.x || 0, im.y || 0];
  } else if (!im.rasterScale && !im.reference) {
    const boxW = im.cw || im.w || 1, boxH = im.ch || im.h || 1;
    const sc = im.scaleMode === 'FIT' ? Math.min(boxW / nw, boxH / nh) : Math.max(boxW / nw, boxH / nh);
    if (im.nodeMatrix && im.nodeMatrix.length === 6) {
      const [na, nb, nc, nd, ntx, nty] = im.nodeMatrix;
      const ox = (boxW - nw * sc) / 2, oy = (boxH - nh * sc) / 2;
      placement = [na * sc, nb * sc, nc * sc, nd * sc, ntx + na * ox + nc * oy, nty + nb * ox + nd * oy];
    } else {
      const icx = im.cx != null ? im.cx : (im.x || 0) + boxW / 2;
      const icy = im.cy != null ? im.cy : (im.y || 0) + boxH / 2;
      const rad = (im.rotation || 0) * Math.PI / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const sy = im.flipY ? -sc : sc;
      const a = cos * sc, b = sin * sc, c = -sin * sy, d = cos * sy;
      placement = [a, b, c, d, icx - (a * nw + c * nh) / 2, icy - (b * nw + d * nh) / 2];
    }
  }

  if (placement) {
    // PSD layers have integer bounds. Round the pixel canvas around the exact image
    // transform without rescaling the image to the resulting width and height.
    const [a, b, c, d, x, y] = placement;
    const len1 = Math.hypot(a, b), len2 = Math.hypot(c, d);
    if (!(len1 > 1e-8 && len2 > 1e-8) || Math.abs(a * d - b * c) <= 1e-8 * len1 * len2) {
      throw new Error('图层「' + (im.name || 'Image') + '」图片变形无效（零面积），无法导出');
    }
    const xs = [x, x + a * nw, x + c * nh, x + a * nw + c * nh];
    const ys = [y, y + b * nw, y + d * nh, y + b * nw + d * nh];
    left = Math.floor(Math.min(...xs) + 1e-6);
    top = Math.floor(Math.min(...ys) + 1e-6);
    const right = Math.ceil(Math.max(...xs) - 1e-6);
    const bottom = Math.ceil(Math.max(...ys) - 1e-6);
    imageData = warpRgbaAffine(src, right - left, bottom - top, [a, b, c, d, x - left, y - top]);
    const isSkewed = Boolean(im.nodeMatrix) || Math.abs(a * c + b * d) > 1e-5 * len1 * len2;
    if (im.rasterScale > 1 || im.originalImage || isSkewed) {
      const id = randomUUID();
      const name = safeFilename(im.name, 'Image', 100) + '.' + detectImageExt(encoded);
      linkedFiles.push({ id, name, data: encoded });
      // Photoshop stores the four corners clockwise, independently of the integer pixel cache.
      placedLayer = {
        id, type: 'raster', width: nw, height: nh,
        transform: [xs[0], ys[0], xs[1], ys[1], xs[3], ys[3], xs[2], ys[2]],
      };
    }
  } else {
    imageData = resizeRgba(src, im.w || nw, im.h || nh);
  }

  const imgObj = {
    name: im.name || 'Image',
    imageData,
    top,
    left,
    blendMode: blend,
    opacity,
  };
  if (placedLayer) imgObj.placedLayer = placedLayer;
  if (im.hidden || im.reference) imgObj.hidden = true;
  if (matteVectorMask && !clipCoversLayers(matteVectorMask, [imgObj])) imgObj.vectorMask = matteVectorMask;
  if (im.reference) return [imgObj];
  return applyPacketMask([imgObj], im.name, im.maskId, vectorMasksById, rasterMasksById);
}

async function buildPsdBuffer(packet, { photoshopTransfer = false } = {}) {
  const started = performance.now();
  const docW = Math.max(1, Math.ceil((packet.frame && packet.frame.width) || 1));
  const docH = Math.max(1, Math.ceil((packet.frame && packet.frame.height) || 1));

  const vectorMasksById = {};
  const rasterMasksById = {};
  const linkedFiles = [];
  const nodes = packet.nodes || [];
  const texts = packet.texts || [];
  const images = packet.images || [];
  const containers = packet.containers || [];

  for (const nd of nodes) if (nd && nd.maskSource) vectorMasksById[nd.maskSource] = nd;
  for (const im of images) if (im && im.maskSource) rasterMasksById[im.maskSource] = im;

  const containerById = {};
  const rootEntries = [];
  for (let ci = 0; ci < containers.length; ci++) {
    containerById[containers[ci].id] = { kind: 'container', item: containers[ci], z: containers[ci].z || 0, seq: ci, children: [] };
  }
  let seqCounter = containers.length;
  const attach = (entry, p) => {
    const parentId = (p && p.length) ? p[p.length - 1] : null;
    if (parentId && containerById[parentId]) containerById[parentId].children.push(entry);
    else rootEntries.push(entry);
  };

  for (const c of containers) attach(containerById[c.id], c.path);
  for (const nd of nodes) {
    if (!nd || nd.maskSource) continue;
    attach({ kind: 'shape', item: nd, z: nd.z || 0, seq: seqCounter++ }, nd.path);
  }
  for (const t of texts) {
    if (!t) continue;
    attach({ kind: 'text', item: t, z: t.z || 0, seq: seqCounter++ }, t.path);
  }
  const refImages = [];
  for (const im of images) {
    if (!im || im.maskSource) continue;
    if (im.reference) { refImages.push(im); continue; }
    attach({ kind: 'image', item: im, z: im.z || 0, seq: seqCounter++ }, im.path);
  }

  const counts = { containers: 0, shapes: 0, texts: 0, images: 0, references: 0 };

  async function renderEntries(entries) {
    entries.sort((a, b) => (a.z - b.z) || (a.seq - b.seq));
    const out = [];
    for (const e of entries) {
      if (e.kind === 'container') {
        const c = e.item;
        const kids = await renderEntries(e.children);
        const blend = (c.passThrough || c.blend === 'PASS_THROUGH') ? 'pass through' : psdBlendMode(c.blend);
        const folder = {
          name: c.name || 'Group',
          children: kids,
          blendMode: blend,
          opacity: typeof c.opacity === 'number' ? Math.max(0, Math.min(1, c.opacity)) : 1,
        };
        if (c.hidden) folder.hidden = true;
        if (c.clip && c.w > 0 && c.h > 0) {
          const clipD = psdRoundedRectPath(c.w, c.h, c.r || 0, c.radii || null);
          if (clipD) {
            const clipVm = svgPathsToPsdVectorMask([{ d: clipD, evenOdd: false }], [1, 0, 0, 1, c.x || 0, c.y || 0]);
            if (clipVm && !clipCoversLayers(clipVm, kids)) folder.vectorMask = clipVm;
          }
        }
        const wrapped = await applyPacketMask([folder], c.name, c.maskId, vectorMasksById, rasterMasksById);
        counts.containers++;
        for (const w of wrapped) out.push(w);
      } else if (e.kind === 'shape') {
        const shapes = await buildPsdShapeLayers(e.item, vectorMasksById, rasterMasksById);
        counts.shapes += shapes.length;
        for (const s of shapes) out.push(s);
      } else if (e.kind === 'text') {
        const txts = await buildPsdTextLayers(e.item, vectorMasksById, rasterMasksById, linkedFiles);
        counts.texts += txts.length;
        for (const tx of txts) out.push(tx);
      } else if (e.kind === 'image') {
        const imgs = await buildPsdImageLayers(e.item, vectorMasksById, rasterMasksById, linkedFiles);
        counts.images += imgs.length;
        for (const im of imgs) out.push(im);
      }
    }
    return out;
  }

  const psdChildren = await renderEntries(rootEntries);
  if (photoshopTransfer && !psdChildren.length) throw new Error('所选内容没有可发送的图层。');
  for (const ref of refImages) {
    const builtRef = await buildPsdImageLayers(ref, vectorMasksById, rasterMasksById, linkedFiles);
    for (const r of builtRef) {
      r.hidden = true;
      psdChildren.push(r);
      counts.references++;
    }
  }

  const children = photoshopTransfer
    ? [{ name: packet.name || 'F2A', blendMode: 'pass through', children: psdChildren }]
    : psdChildren;
  const psd = { width: docW, height: docH, children, linkedFiles };
  const arrayBuffer = writePsd(psd);
  const buffer = Buffer.from(arrayBuffer);
  return {
    buffer,
    width: docW,
    height: docH,
    counts,
    warnings: [],
    totalMs: Math.round(performance.now() - started),
  };
}

async function writePsdFile(packet, outputFile, options) {
  const result = await buildPsdBuffer(packet, options);
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await fs.writeFile(outputFile, result.buffer);
  return {
    width: result.width,
    height: result.height,
    bytes: result.buffer.length,
    counts: result.counts,
    warnings: result.warnings,
    totalMs: result.totalMs,
    file: outputFile,
    directory: path.dirname(outputFile),
  };
}

module.exports = { buildPsdBuffer, writePsdFile, svgPathsToPsdVectorMask };
