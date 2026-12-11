'use strict';

const {readPsd} = require('../scripts/psd/ag-psd.cjs');

function solidColor(paint) {
  if (!paint || paint.type !== 'color') return null;
  const rgb = [paint.color.r, paint.color.g, paint.color.b];
  return rgb.every(value => Number.isFinite(value) && value >= -0.001 && value <= 255.001)
    ? rgb.map(value => Math.max(0, Math.min(value, 255)) / 255) : null;
}

function strokeStyle(stroke) {
  const color = solidColor(stroke.content);
  const unit = stroke.lineWidth;
  if (!color || !unit || (unit.units !== 'Pixels' && unit.units !== 'Points') ||
      (stroke.lineDashSet && stroke.lineDashSet.length) || stroke.blendMode !== 'normal') return null;
  const width = unit.value * (unit.units === 'Points' ? stroke.resolution / 72 : 1);
  if (!Number.isFinite(width) || width <= 0) return null;
  return {
    stroke: color, strokeWidth: width, strokeOpacity: stroke.opacity == null ? 1 : stroke.opacity,
    strokeAlign: stroke.lineAlignment && stroke.lineAlignment.toUpperCase(),
    strokeCap: {butt: 1, round: 2, square: 3}[stroke.lineCapType],
    strokeJoin: {miter: 1, round: 2, bevel: 3}[stroke.lineJoinType],
    strokeMiter: stroke.miterLimit,
  };
}

const MERGE_MODE = {combine: 2, subtract: 3, intersect: 4, exclude: 5};

function toSubpath(path) {
  if (!path || !path.knots || path.knots.length < 2) return null;
  const subpath = {verts: [], inT: [], outT: [], closed: !path.open};
  for (const {points} of path.knots) {
    if (!points || points.length < 6 || !points.every(Number.isFinite)) return null;
    const [ix, iy, x, y, ox, oy] = points;
    subpath.verts.push([x, y]);
    subpath.inT.push([ix - x, iy - y]);
    subpath.outT.push([ox - x, oy - y]);
  }
  return subpath;
}

function shapeCenter(layer, subpaths) {
  if (Number.isFinite(layer.left) && Number.isFinite(layer.right) && layer.right > layer.left &&
      Number.isFinite(layer.top) && Number.isFinite(layer.bottom) && layer.bottom > layer.top) {
    return [(layer.left + layer.right) / 2, (layer.top + layer.bottom) / 2];
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sub of subpaths) {
    for (const [x, y] of sub.verts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return Number.isFinite(minX) ? [(minX + maxX) / 2, (minY + maxY) / 2] : [0, 0];
}

function shapeData(layer) {
  const mask = layer.vectorMask;
  if (!mask || mask.disable || mask.invert || mask.fillStartsWithAllPixels || !mask.paths || !mask.paths.length ||
      layer.mask || layer.realMask || layer.effects || layer.clipping || layer.placedLayer) return null;
  const subpaths = [];
  const components = [];
  let hasOpen = false, hasClosed = false;
  for (let i = 0; i < mask.paths.length; i++) {
    const path = mask.paths[i];
    const subpath = toSubpath(path);
    if (!subpath) return null;
    const index = subpaths.length;
    subpaths.push(subpath);
    if (path.open) hasOpen = true;
    else hasClosed = true;
    if (i === 0 || path.operation !== undefined) {
      const op = path.operation;
      if (op !== undefined && !MERGE_MODE[op]) return null;
      if (i === 0 && op && op !== 'combine' && op !== 'exclude') return null;
      components.push({op: op || 'combine', fillRule: path.fillRule === 'non-zero' ? 1 : 2, indices: [index]});
    } else {
      components[components.length - 1].indices.push(index);
    }
  }
  const vectorStroke = layer.vectorStroke;
  const fillEnabled = !vectorStroke || vectorStroke.fillEnabled !== false;
  const fill = fillEnabled ? solidColor(layer.vectorFill) : null;
  const strokeEnabled = vectorStroke && vectorStroke.strokeEnabled;
  const stroke = strokeEnabled ? strokeStyle(vectorStroke) : null;
  if ((fillEnabled && !fill) || (strokeEnabled && !stroke) || (!fill && !stroke)) return null;
  if (hasOpen) {
    if (subpaths.length > 1) {
      if (fill || components.some(c => c.op !== 'combine')) return null;
      if (hasClosed && stroke && stroke.strokeAlign && stroke.strokeAlign !== 'CENTER') return null;
    }
    if (!hasClosed && stroke) stroke.strokeAlign = 'CENTER';
  }
  let pathOps;
  if (!hasOpen) {
    if (components.length === 1) {
      const only = components[0];
      const offsetStroke = stroke && stroke.strokeAlign && stroke.strokeAlign !== 'CENTER';
      if (only.indices.length > 1 && offsetStroke && only.fillRule === 2) {
        // Normalize even-odd multi-contour winding before AE Offset Paths runs for INSIDE/OUTSIDE strokes.
        pathOps = [{mode: MERGE_MODE.exclude, items: only.indices.map(index => [index])}];
      }
    } else {
      if (components.some(c => c.indices.length > 1 && c.fillRule !== 2)) return null;
      pathOps = [];
      let currentOp = components[1].op;
      let items = [components[0].indices, components[1].indices];
      for (let i = 2; i < components.length; i++) {
        if (components[i].op === currentOp) items.push(components[i].indices);
        else {
          pathOps.push({mode: MERGE_MODE[currentOp], items});
          currentOp = components[i].op;
          items = [components[i].indices];
        }
      }
      pathOps.push({mode: MERGE_MODE[currentOp], items});
    }
  }
  const opacity = layer.fillOpacity == null ? 1 : layer.fillOpacity;
  if (stroke) stroke.strokeOpacity *= opacity;
  const result = {subpaths, fill, fillOpacity: opacity, fillRule: components[0].fillRule, ...stroke};
  if (pathOps) result.pathOps = pathOps;
  return result;
}

function readShapes(bytes) {
  const psd = readPsd(bytes, {skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true, skipLinkedFilesData: true});
  if (psd.colorMode !== 3 || !psd.children) return null;
  let count = 0;
  function describe(layers) {
    return layers.map((layer, index) => {
      const node = {name: layer.name};
      if (layer.children) node.children = describe(layer.children);
      else if (!layers[index + 1] || !layers[index + 1].clipping) {
        const shape = shapeData(layer);
        if (shape) {
          node.shape = shape;
          node.center = shapeCenter(layer, shape.subpaths);
          count++;
        }
      }
      return node;
    }).reverse(); // PSD records run bottom to top. AE layer indices run top to bottom.
  }
  const layers = describe(psd.children);
  return count ? {width: psd.width, height: psd.height, layers} : null;
}

module.exports = {readShapes};
