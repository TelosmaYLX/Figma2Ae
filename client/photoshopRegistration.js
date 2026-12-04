'use strict';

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

function patchShift(ref, src, w, h) {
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
  const det = xx * yy - xy * xy;
  if (!(det > 0.01 * (xx + yy) * (xx + yy))) return null;
  return [(yy * xe - xy * ye) / det, (xx * ye - xy * xe) / det];
}

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function samplingArea(layer, canvas) {
  const left = Math.max(0, layer.left), top = Math.max(0, layer.top);
  const width = Math.min(canvas.width, layer.right) - left;
  const height = Math.min(canvas.height, layer.bottom) - top;
  // Smoothing and differentiation need four pixels on each side of the samples.
  return width >= 13 && height >= 13 ? {left, top, width, height} : null;
}

function calibrate(layer, spec, area, cached, source) {
  if (!cached || !source || source.width !== spec.width || source.height !== spec.height) return;
  const {left, top, width, height} = area;
  const w = Math.min(27, width), h = Math.min(27, height);
  const angle = spec.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const axes = {ux: 100 * c / spec.scale[0], uy: 100 * s / spec.scale[0],
    vx: -100 * s / spec.scale[1], vy: 100 * c / spec.scale[1]};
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
      const shift = patchShift(ref, src, w, h);
      if (shift) measurements.push(shift);
    }
  }
  if (measurements.length < Math.min(3, rows * cols)) return;
  function correction(axis) {
    const values = measurements.map(p => p[axis]), shift = median(values);
    if (Math.abs(shift) < 0.03 || Math.abs(shift) >= 1) return 0;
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

module.exports = {samplingArea, calibrate};
