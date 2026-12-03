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

function shapeData(layer) {
  const mask = layer.vectorMask;
  if (!mask || mask.disable || mask.invert || mask.fillStartsWithAllPixels || mask.paths.length !== 1 ||
      layer.mask || layer.realMask || layer.effects || layer.clipping || layer.placedLayer) return null;
  const path = mask.paths[0];
  if (path.knots.length < 2 || (path.operation && path.operation !== 'combine' && path.operation !== 'exclude')) return null;
  const vectorStroke = layer.vectorStroke;
  const fillEnabled = !vectorStroke || vectorStroke.fillEnabled !== false;
  const fill = fillEnabled ? solidColor(layer.vectorFill) : null;
  const strokeEnabled = vectorStroke && vectorStroke.strokeEnabled;
  const stroke = strokeEnabled ? strokeStyle(vectorStroke) : null;
  if ((fillEnabled && !fill) || (strokeEnabled && !stroke) || (!fill && !stroke)) return null;
  if (stroke && path.open) stroke.strokeAlign = 'CENTER';
  const subpath = {verts: [], inT: [], outT: [], closed: !path.open};
  for (const {points} of path.knots) {
    const [ix, iy, x, y, ox, oy] = points;
    if (!points.every(Number.isFinite)) return null;
    subpath.verts.push([x, y]);
    subpath.inT.push([ix - x, iy - y]);
    subpath.outT.push([ox - x, oy - y]);
  }
  const opacity = layer.fillOpacity == null ? 1 : layer.fillOpacity;
  if (stroke) stroke.strokeOpacity *= opacity;
  return {subpaths: [subpath], fill, fillOpacity: opacity, fillRule: path.fillRule === 'non-zero' ? 1 : 2, ...stroke};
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
          node.center = [(layer.left + layer.right) / 2, (layer.top + layer.bottom) / 2];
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
