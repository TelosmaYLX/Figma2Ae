'use strict';

const positionTolerance = 0.03; // Parent-document pixels.

// Align the source texture to the rendered pixels stored on this placement.
// Work in parent-document pixels so the same measurement handles flips and rotation.
function intensity(image) {
  const data = image.data;
  const unit = data.BYTES_PER_ELEMENT === 2 ? 1 / 257 : data.BYTES_PER_ELEMENT === 4 ? 255 : 1;
  return function (x, y) {
    if (x < 0 || x >= image.width || y < 0 || y >= image.height) return 0;
    const i = 4 * (y * image.width + x);
    const luma = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * unit;
    // Both dark and light art retain a measurable edge against transparency.
    return (48 + 0.8 * luma) * (data[i + 3] * unit / 255);
  };
}

function projectedSource(source, spec, axes) {
  const pixel = intensity(source);
  const nx = Math.min(6, Math.ceil(Math.hypot(axes.ux, axes.vx)));
  const ny = Math.min(6, Math.ceil(Math.hypot(axes.uy, axes.vy)));
  const taps = [];
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const dx = (x + 0.5) / nx - 0.5, dy = (y + 0.5) / ny - 0.5;
      taps.push([dx * axes.ux + dy * axes.uy, dx * axes.vx + dy * axes.vy]);
    }
  }
  return function (x, y) {
    const dx = x - spec.position[0], dy = y - spec.position[1];
    const u = dx * axes.ux + dy * axes.uy + (source.width - 1) / 2;
    const v = dx * axes.vx + dy * axes.vy + (source.height - 1) / 2;
    let sum = 0;
    for (const tap of taps) {
      const px = u + tap[0], py = v + tap[1];
      const ix = Math.floor(px), iy = Math.floor(py);
      const fx = px - ix, fy = py - iy;
      sum += (1 - fy) * ((1 - fx) * pixel(ix, iy) + fx * pixel(ix + 1, iy)) +
        fy * ((1 - fx) * pixel(ix, iy + 1) + fx * pixel(ix + 1, iy + 1));
    }
    return sum / taps.length;
  };
}

// Compare the same spatial frequencies even when PS and AE sharpen edges differently.
function blur(pixels, width, height) {
  const temp = new Float32Array(pixels.length);
  for (let y = 0; y < height; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      temp[i] = (pixels[i - 2] + 4 * pixels[i - 1] + 6 * pixels[i] + 4 * pixels[i + 1] + pixels[i + 2]) / 16;
    }
  }
  for (let i = 2 * width; i < (height - 2) * width; i++) {
    pixels[i] = (temp[i - 2 * width] + 4 * temp[i - width] + 6 * temp[i] +
      4 * temp[i + width] + temp[i + 2 * width]) / 16;
  }
}

function patchShift(ref, src, w, h, limits) {
  blur(ref, w, h);
  blur(src, w, h);
  const n = (w - 8) * (h - 8);
  let sumRef = 0, sumSrc = 0, refSquares = 0, srcSquares = 0, product = 0;
  for (let y = 4; y < h - 4; y++) {
    for (let x = 4; x < w - 4; x++) {
      const i = y * w + x, a = ref[i], b = src[i];
      sumRef += a;
      sumSrc += b;
      refSquares += a * a;
      srcSquares += b * b;
      product += a * b;
    }
  }
  const refMean = sumRef / n, srcMean = sumSrc / n;
  const refDev = Math.sqrt(refSquares / n - refMean * refMean);
  const srcDev = Math.sqrt(srcSquares / n - srcMean * srcMean);
  const correlation = (product / n - refMean * srcMean) / (refDev * srcDev);
  if (!(refDev > 2 && srcDev > 2 && correlation > 0.85)) return null;
  // Fit a subpixel translation to the normalized pair. Taking derivatives of
  // both patches gives zero displacement for an identical pair in either order.
  function gradient(p, i, step) {
    return (8 * (p[i + step] - p[i - step]) - (p[i + 2 * step] - p[i - 2 * step])) / 12;
  }
  let xx = 0, xy = 0, yy = 0, xe = 0, ye = 0;
  let sumX = 0, sumY = 0, xContrast = 0, yContrast = 0;
  for (let y = 4; y < h - 4; y++) {
    for (let x = 4; x < w - 4; x++) {
      const i = y * w + x;
      const gx = (gradient(ref, i, 1) / refDev + gradient(src, i, 1) / srcDev) / 2;
      const gy = (gradient(ref, i, w) / refDev + gradient(src, i, w) / srcDev) / 2;
      const a = (ref[i] - refMean) / refDev, b = (src[i] - srcMean) / srcDev;
      const error = b - a, mean = (a + b) / 2;
      xx += gx * gx;
      xy += gx * gy;
      yy += gy * gy;
      xe += gx * error;
      ye += gy * error;
      sumX += gx;
      sumY += gy;
      xContrast += gx * mean;
      yContrast += gy * mean;
    }
  }
  // Local brightness and contrast were fitted above. Project their two
  // directions out of the gradient fit as well, especially on small patches.
  const contrastEnergy = n * (1 + correlation) / 2;
  xx -= sumX * sumX / n + xContrast * xContrast / contrastEnergy;
  xy -= sumX * sumY / n + xContrast * yContrast / contrastEnergy;
  yy -= sumY * sumY / n + yContrast * yContrast / contrastEnergy;
  // An upright Photoshop placement can have a sampling offset on just one
  // axis. A vertical edge is enough to locate X even if it tells us nothing about Y.
  if (!limits[1]) return xx > 0.01 * (xx + yy) ? [xe / xx, 0] : null;
  if (!limits[0]) return yy > 0.01 * (xx + yy) ? [0, ye / yy] : null;
  const det = xx * yy - xy * xy;
  if (!(det > 0.01 * (xx + yy) * (xx + yy))) return null;
  return [(yy * xe - xy * ye) / det, (xx * ye - xy * xe) / det];
}

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function axisNeedsReference(origin, scale, first, length) {
  // Strong minification can introduce an offset even on an exact rectangle.
  if (scale < 0.5) return true;
  if (scale === 1) return Math.abs(origin - Math.round(origin)) >= positionTolerance;
  // Filtered sampling uses pixel centers. Nearest-neighbor sampling can have
  // a systematic offset when those centers repeatedly land on source pixel
  // boundaries (e.g. 50% at an integer origin). The PSD quad omits the sampler.
  let sum = 0;
  for (let i = 0; i < length; i++) {
    let edge = (first + i + 0.5 - origin) / scale;
    const integer = Math.round(edge);
    if (Math.abs(edge - integer) <= 8 * Number.EPSILON * Math.max(1, Math.abs(edge))) edge = integer;
    sum += edge - Math.floor(edge) - 0.5;
  }
  return Math.abs(scale * sum / length) >= positionTolerance;
}

function registrationPlan(layer, canvas) {
  const left = Math.max(0, layer.left), top = Math.max(0, layer.top);
  const width = Math.min(canvas.width, layer.right) - left;
  const height = Math.min(canvas.height, layer.bottom) - top;
  // Smoothing and differentiation need four pixels on each side of the samples.
  if (width < 13 || height < 13) return null;
  const plan = {left, top, width, height, limits: [1, 1]};
  const info = canvas.imageResources && canvas.imageResources.versionInfo;
  if (!info || info.writerName !== 'Adobe Photoshop') return plan;

  const placed = layer.placedLayer, t = placed.nonAffineTransform || placed.transform;
  const sx = (t[2] - t[0]) / placed.width, sy = (t[7] - t[1]) / placed.height;
  const offAxis = Math.max(Math.abs(t[0] - t[6]), Math.abs(t[2] - t[4]),
    Math.abs(t[1] - t[3]), Math.abs(t[5] - t[7]));
  const roundoff = 8 * Number.EPSILON * Math.max(1, ...t.map(Math.abs));
  if (sx <= 0 || sy <= 0 || offAxis > roundoff) return plan;

  // Photoshop changes its horizontal raster sampling even for a one-ULP
  // deviation on a single corner. Test the saved doubles before AE reduces
  // them to a position, scale and rotation. Preserve fractional translations.
  const checkX = offAxis !== 0 || axisNeedsReference(t[0], sx, left, width);
  const checkY = axisNeedsReference(t[1], sy, top, height);
  if (!checkX && !checkY) return null;
  // Keep the original search range under minification. At higher zoom a
  // half-pixel change in both sampling grids can exceed one document pixel.
  plan.limits = [checkX ? Math.max(1, (1 + sx) / 2) : 0, checkY ? Math.max(1, (1 + sy) / 2) : 0];
  return plan;
}

function calibrate(layer, spec, plan, cached, source) {
  if (!cached || !source || source.width !== spec.width || source.height !== spec.height) return;
  const {left, top, width, height, limits} = plan;
  // A magnified edge needs a wider patch to span enough source texels.
  const w = Math.min(width, limits[0] > 1 ? 81 : 27);
  const h = Math.min(height, limits[1] > 1 ? 81 : 27);
  let axes;
  if (spec.skew) {
    const ro = spec.skew.rotation * Math.PI / 180, ri = spec.rotation * Math.PI / 180;
    const co = Math.cos(ro), so = Math.sin(ro), ci = Math.cos(ri), si = Math.sin(ri);
    const sx = spec.skew.scale[0] / 100, sy = spec.skew.scale[1] / 100;
    const a = co * sx * ci - so * sy * si, b = so * sx * ci + co * sy * si;
    const c = co * (-sx * si) - so * sy * ci, d = so * (-sx * si) + co * sy * ci;
    const det = a * d - b * c;
    if (!det) return;
    axes = {ux: d / det, uy: -c / det, vx: -b / det, vy: a / det};
  } else {
    const angle = spec.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    axes = {ux: 100 * c / spec.scale[0], uy: 100 * s / spec.scale[0],
      vx: -100 * s / spec.scale[1], vy: 100 * c / spec.scale[1]};
  }
  const original = projectedSource(source, spec, axes), reference = intensity(cached);
  const cols = Math.min(8, Math.floor(width / w)), rows = Math.min(8, Math.floor(height / h));
  const measurements = [], ref = new Float32Array(w * h), src = new Float32Array(w * h);
  for (let row = 0; row < rows; row++) {
    const y0 = top + Math.round((height - h) * (rows === 1 ? 0.5 : row / (rows - 1)));
    for (let col = 0; col < cols; col++) {
      const x0 = left + Math.round((width - w) * (cols === 1 ? 0.5 : col / (cols - 1)));
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          ref[i] = reference(x0 + x - layer.left, y0 + y - layer.top);
          src[i] = original(x0 + x + 0.5, y0 + y + 0.5);
        }
      }
      const shift = patchShift(ref, src, w, h, limits);
      if (shift) measurements.push(shift);
    }
  }
  if (measurements.length < Math.min(3, rows * cols)) return;
  function correction(axis) {
    if (!limits[axis]) return 0;
    const values = measurements.map(p => p[axis]), shift = median(values);
    if (Math.abs(shift) < positionTolerance || Math.abs(shift) >= limits[axis]) return 0;
    const agreed = values.filter(value => Math.abs(value - shift) < 0.18);
    return agreed.length >= values.length * 2 / 3 ? Math.round(shift * 100) / 100 : 0;
  }
  const x = correction(0), y = correction(1);
  spec.position[0] += x;
  spec.position[1] += y;
  // The PSD vector path is fixed in document space when correcting just the texture.
  if (spec.mask) {
    for (const p of spec.mask.vertices) {
      p[0] -= axes.ux * x + axes.uy * y;
      p[1] -= axes.vx * x + axes.vy * y;
    }
  }
}

module.exports = {registrationPlan, calibrate};
