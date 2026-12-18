// F2A enhanced Figma creation, styling, cloning and declarative tree commands.
//
// Embedded into the generated F2AMCP block ahead of upstream vendor/plugin.js so upstream stays
// unmodified while fixing known bugs (figma.mixed postMessage crash, a:0 opacity fallback,
// layoutSizing before appendChild, unawaited create_text setCharacters) and adding high-frequency
// inline attributes, clone_node overrides, and declarative create_tree.

var F2A_FONT_WEIGHT_STYLES = {
  100: 'Thin',
  200: 'Extra Light',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semi Bold',
  700: 'Bold',
  800: 'Extra Bold',
  900: 'Black'
};

var F2A_STYLE_ALIASES = {
  'SemiBold': 'Semi Bold',
  'Semi Bold': 'SemiBold',
  'ExtraLight': 'Extra Light',
  'Extra Light': 'ExtraLight',
  'ExtraBold': 'Extra Bold',
  'Extra Bold': 'ExtraBold',
  'UltraLight': 'Ultra Light',
  'Ultra Light': 'UltraLight',
  'DemiBold': 'Demi Bold',
  'Demi Bold': 'DemiBold'
};

function f2aParseNumber(val, fallback) {
  if (val === undefined || val === null) return fallback;
  var n = typeof val === 'number' ? val : parseFloat(val);
  return isFinite(n) ? n : fallback;
}

function f2aParseAlpha(val, fallback) {
  var n = f2aParseNumber(val, fallback);
  if (n === undefined) return undefined;
  return Math.max(0, Math.min(1, n));
}

function f2aParseHexColor(hex) {
  var raw = hex.slice(1).trim();
  if (!/^[0-9a-fA-F]+$/.test(raw)) {
    throw new Error('Invalid hex color: ' + hex);
  }
  var r, g, b, a = 1;
  if (raw.length === 3 || raw.length === 4) {
    r = parseInt(raw[0] + raw[0], 16) / 255;
    g = parseInt(raw[1] + raw[1], 16) / 255;
    b = parseInt(raw[2] + raw[2], 16) / 255;
    if (raw.length === 4) a = parseInt(raw[3] + raw[3], 16) / 255;
  } else if (raw.length === 6 || raw.length === 8) {
    r = parseInt(raw.slice(0, 2), 16) / 255;
    g = parseInt(raw.slice(2, 4), 16) / 255;
    b = parseInt(raw.slice(4, 6), 16) / 255;
    if (raw.length === 8) a = parseInt(raw.slice(6, 8), 16) / 255;
  } else {
    throw new Error('Invalid hex color length: ' + hex);
  }
  return { color: { r: r, g: g, b: b }, opacity: a };
}

function f2aParseColor(input) {
  if (input === null) return null;
  if (typeof input === 'string') {
    var trimmed = input.trim();
    if (trimmed.charAt(0) === '#') return f2aParseHexColor(trimmed);
    throw new Error('Color string must be hex (#RGB, #RRGGBB, or #RRGGBBAA): ' + input);
  }
  if (input && typeof input === 'object') {
    var r = f2aParseNumber(input.r, 0);
    var g = f2aParseNumber(input.g, 0);
    var b = f2aParseNumber(input.b, 0);
    var a = input.a !== undefined ? f2aParseAlpha(input.a, 1) : f2aParseAlpha(input.opacity, 1);
    return {
      color: { r: Math.max(0, Math.min(1, r)), g: Math.max(0, Math.min(1, g)), b: Math.max(0, Math.min(1, b)) },
      opacity: a
    };
  }
  throw new Error('Invalid color value');
}

function f2aToSolidPaint(colorInput) {
  var parsed = f2aParseColor(colorInput);
  if (!parsed) return null;
  return { type: 'SOLID', color: parsed.color, opacity: parsed.opacity };
}

function f2aNormalizePaint(paint) {
  if (!paint || typeof paint !== 'object') throw new Error('Paint entry must be an object');
  var type = paint.type || 'SOLID';
  if (type === 'SOLID') {
    var parsed = f2aParseColor(paint.color || { r: 0, g: 0, b: 0 });
    var out = {
      type: 'SOLID',
      color: parsed.color,
      opacity: paint.opacity !== undefined ? f2aParseAlpha(paint.opacity, 1) : parsed.opacity
    };
    if (paint.visible !== undefined) out.visible = !!paint.visible;
    if (typeof paint.blendMode === 'string') out.blendMode = paint.blendMode;
    return out;
  }
  if (type === 'GRADIENT_LINEAR' || type === 'GRADIENT_RADIAL' || type === 'GRADIENT_ANGULAR' || type === 'GRADIENT_DIAMOND') {
    if (!Array.isArray(paint.gradientStops) || !paint.gradientStops.length) {
      throw new Error(type + ' requires non-empty gradientStops');
    }
    var stops = paint.gradientStops.map(function (stop) {
      var parsedStop = f2aParseColor(stop.color);
      return {
        position: f2aParseNumber(stop.position, 0),
        color: { r: parsedStop.color.r, g: parsedStop.color.g, b: parsedStop.color.b, a: parsedStop.opacity }
      };
    });
    var grad = {
      type: type,
      gradientStops: stops,
      gradientTransform: paint.gradientTransform || [[1, 0, 0], [0, 1, 0]]
    };
    if (paint.opacity !== undefined) grad.opacity = f2aParseAlpha(paint.opacity, 1);
    if (paint.visible !== undefined) grad.visible = !!paint.visible;
    if (typeof paint.blendMode === 'string') grad.blendMode = paint.blendMode;
    return grad;
  }
  return Object.assign({}, paint);
}

function f2aNormalizePaints(paints) {
  if (!Array.isArray(paints)) throw new Error('paints must be an array');
  return paints.map(f2aNormalizePaint);
}

function f2aNormalizeEffects(effects) {
  if (!Array.isArray(effects)) throw new Error('effects must be an array');
  return effects.map(function (effect) {
    if (!effect || typeof effect !== 'object') throw new Error('Effect entry must be an object');
    var type = effect.type;
    if (type === 'DROP_SHADOW' || type === 'INNER_SHADOW') {
      var parsed = f2aParseColor(effect.color || { r: 0, g: 0, b: 0, a: 0.25 });
      var shadow = {
        type: type,
        visible: effect.visible !== false,
        radius: f2aParseNumber(effect.radius, 4),
        color: { r: parsed.color.r, g: parsed.color.g, b: parsed.color.b, a: parsed.opacity },
        offset: {
          x: f2aParseNumber(effect.offset && effect.offset.x, 0),
          y: f2aParseNumber(effect.offset && effect.offset.y, 2)
        },
        spread: f2aParseNumber(effect.spread, 0),
        blendMode: typeof effect.blendMode === 'string' ? effect.blendMode : 'NORMAL'
      };
      if (type === 'DROP_SHADOW' && effect.showShadowBehindNode !== undefined) {
        shadow.showShadowBehindNode = !!effect.showShadowBehindNode;
      }
      return shadow;
    }
    if (type === 'LAYER_BLUR' || type === 'BACKGROUND_BLUR') {
      return {
        type: type,
        visible: effect.visible !== false,
        radius: f2aParseNumber(effect.radius, 4)
      };
    }
    return Object.assign({}, effect);
  });
}

function f2aApplyCornerRadius(node, radius) {
  if (radius === undefined || !('cornerRadius' in node)) return;
  if (typeof radius === 'number') {
    node.cornerRadius = radius;
    return;
  }
  if (Array.isArray(radius) && radius.length === 4) {
    if ('topLeftRadius' in node) {
      node.topLeftRadius = f2aParseNumber(radius[0], 0);
      node.topRightRadius = f2aParseNumber(radius[1], 0);
      node.bottomRightRadius = f2aParseNumber(radius[2], 0);
      node.bottomLeftRadius = f2aParseNumber(radius[3], 0);
    } else {
      node.cornerRadius = f2aParseNumber(radius[0], 0);
    }
    return;
  }
  if (radius && typeof radius === 'object') {
    if ('topLeftRadius' in node) {
      var tl = radius.topLeft !== undefined ? radius.topLeft : radius.topLeftRadius;
      var tr = radius.topRight !== undefined ? radius.topRight : radius.topRightRadius;
      var br = radius.bottomRight !== undefined ? radius.bottomRight : radius.bottomRightRadius;
      var bl = radius.bottomLeft !== undefined ? radius.bottomLeft : radius.bottomLeftRadius;
      if (tl !== undefined) node.topLeftRadius = f2aParseNumber(tl, 0);
      if (tr !== undefined) node.topRightRadius = f2aParseNumber(tr, 0);
      if (br !== undefined) node.bottomRightRadius = f2aParseNumber(br, 0);
      if (bl !== undefined) node.bottomLeftRadius = f2aParseNumber(bl, 0);
    }
  }
}

function f2aResolvePadding(params) {
  var top = 0, right = 0, bottom = 0, left = 0;
  var pad = params.padding;
  if (typeof pad === 'number' && isFinite(pad)) {
    top = right = bottom = left = pad;
  } else if (Array.isArray(pad)) {
    if (pad.length === 1) {
      top = right = bottom = left = f2aParseNumber(pad[0], 0);
    } else if (pad.length === 2) {
      top = bottom = f2aParseNumber(pad[0], 0);
      right = left = f2aParseNumber(pad[1], 0);
    } else if (pad.length === 4) {
      top = f2aParseNumber(pad[0], 0);
      right = f2aParseNumber(pad[1], 0);
      bottom = f2aParseNumber(pad[2], 0);
      left = f2aParseNumber(pad[3], 0);
    }
  } else if (pad && typeof pad === 'object') {
    top = f2aParseNumber(pad.top, 0);
    right = f2aParseNumber(pad.right, 0);
    bottom = f2aParseNumber(pad.bottom, 0);
    left = f2aParseNumber(pad.left, 0);
  }
  if (params.paddingTop !== undefined) top = f2aParseNumber(params.paddingTop, top);
  if (params.paddingRight !== undefined) right = f2aParseNumber(params.paddingRight, right);
  if (params.paddingBottom !== undefined) bottom = f2aParseNumber(params.paddingBottom, bottom);
  if (params.paddingLeft !== undefined) left = f2aParseNumber(params.paddingLeft, left);
  return { top: top, right: right, bottom: bottom, left: left };
}

function f2aResolveFont(params) {
  var p = params || {};
  var explicit = false;
  var family = 'Inter';
  var style = null;
  if (p.fontName && typeof p.fontName === 'object') {
    explicit = true;
    if (typeof p.fontName.family === 'string' && p.fontName.family) family = p.fontName.family;
    if (typeof p.fontName.style === 'string' && p.fontName.style) style = p.fontName.style;
  }
  if (typeof p.fontFamily === 'string' && p.fontFamily) {
    family = p.fontFamily;
    explicit = true;
  }
  if (typeof p.fontStyle === 'string' && p.fontStyle) {
    style = p.fontStyle;
    explicit = true;
  }
  if (!style) {
    var weight = typeof p.fontWeight === 'number' ? p.fontWeight : 400;
    style = F2A_FONT_WEIGHT_STYLES[weight] || 'Regular';
  }
  return { family: family, style: style, explicit: explicit };
}

async function f2aLoadFont(font) {
  if (typeof figma === 'undefined' || typeof figma.loadFontAsync !== 'function') {
    return { family: font.family, style: font.style };
  }
  var target = { family: font.family, style: font.style };
  try {
    await figma.loadFontAsync(target);
    return target;
  } catch (primaryErr) {
    var alias = F2A_STYLE_ALIASES[font.style];
    if (alias) {
      var alt = { family: font.family, style: alias };
      try {
        await figma.loadFontAsync(alt);
        return alt;
      } catch (_) {}
    }
    if (!font.explicit && (font.family !== 'Inter' || font.style !== 'Regular')) {
      var fallback = { family: 'Inter', style: 'Regular' };
      try {
        await figma.loadFontAsync(fallback);
        return fallback;
      } catch (_) {}
    }
    var detail = primaryErr && primaryErr.message ? primaryErr.message : String(primaryErr);
    throw new Error('Font "' + font.family + ' ' + font.style + '" could not be loaded (' + detail + ') — check available styles with get_fonts');
  }
}

async function f2aLoadNodeFonts(textNode) {
  if (typeof figma === 'undefined' || typeof figma.loadFontAsync !== 'function') return;
  if (textNode.fontName === figma.mixed) {
    if (typeof textNode.getRangeAllFontNames === 'function' && textNode.characters && textNode.characters.length > 0) {
      var fonts = textNode.getRangeAllFontNames(0, textNode.characters.length);
      var seen = Object.create(null);
      var unique = [];
      for (var i = 0; i < fonts.length; i++) {
        var key = fonts[i].family + '\0' + fonts[i].style;
        if (!seen[key]) { seen[key] = true; unique.push(fonts[i]); }
      }
      await Promise.all(unique.map(function (f) { return figma.loadFontAsync(f); }));
      return;
    }
    if (typeof textNode.getRangeFontName === 'function' && textNode.characters && textNode.characters.length > 0) {
      var first = textNode.getRangeFontName(0, 1);
      if (first && first.family) await figma.loadFontAsync(first);
      return;
    }
    return;
  }
  if (textNode.fontName && typeof textNode.fontName === 'object' && textNode.fontName.family) {
    await figma.loadFontAsync({ family: textNode.fontName.family, style: textNode.fontName.style });
  }
}

async function f2aResolveParent(parentId, tool) {
  if (!parentId) return figma.currentPage;
  var parentNode = await figma.getNodeByIdAsync(parentId);
  if (!parentNode) throw new Error(tool + ': parent node not found with ID: ' + parentId);
  if (!('appendChild' in parentNode)) throw new Error(tool + ': parent node does not support children: ' + parentId);
  return parentNode;
}

function f2aAttachChild(parentNode, node, index) {
  if (typeof index === 'number' && isFinite(index) && 'insertChild' in parentNode) {
    var at = Math.max(0, Math.min(Math.floor(index), parentNode.children ? parentNode.children.length : 0));
    parentNode.insertChild(at, node);
  } else {
    parentNode.appendChild(node);
  }
}

function f2aApplySizingAfterAttach(node, params, defaultAutoLayoutSizing) {
  var p = params || {};
  if (typeof p.layoutAlign === 'string' && 'layoutAlign' in node) node.layoutAlign = p.layoutAlign;
  if (typeof p.layoutGrow === 'number' && 'layoutGrow' in node) node.layoutGrow = p.layoutGrow;
  if (typeof p.layoutPositioning === 'string' && 'layoutPositioning' in node) node.layoutPositioning = p.layoutPositioning;

  var hSizing = p.layoutSizingHorizontal !== undefined ? p.layoutSizingHorizontal : defaultAutoLayoutSizing;
  var vSizing = p.layoutSizingVertical !== undefined ? p.layoutSizingVertical : defaultAutoLayoutSizing;
  if (typeof hSizing === 'string' && 'layoutSizingHorizontal' in node) {
    node.layoutSizingHorizontal = hSizing;
  }
  if (typeof vSizing === 'string' && 'layoutSizingVertical' in node) {
    node.layoutSizingVertical = vSizing;
  }

  var bounds = ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'];
  for (var i = 0; i < bounds.length; i++) {
    var b = bounds[i];
    if (p[b] !== undefined && b in node) node[b] = p[b];
  }
}

function f2aApplyFills(node, params, emptyByDefault) {
  if (!('fills' in node)) return;
  if (params.fills !== undefined) {
    node.fills = f2aNormalizePaints(params.fills);
    return;
  }
  if (params.fillColor === null) {
    node.fills = [];
    return;
  }
  if (params.fillColor !== undefined) {
    var paint = f2aToSolidPaint(params.fillColor);
    // In frame/shape creation, fillColor with a: 0 means transparent/no fill instead of an invisible black layer.
    node.fills = (!paint || paint.opacity === 0) ? [] : [paint];
    return;
  }
  if (emptyByDefault) node.fills = [];
}

function f2aApplyStrokes(node, params) {
  if ('strokes' in node) {
    if (params.strokes !== undefined) {
      node.strokes = f2aNormalizePaints(params.strokes);
    } else if (params.strokeColor === null) {
      node.strokes = [];
    } else if (params.strokeColor !== undefined) {
      var strokePaint = f2aToSolidPaint(params.strokeColor);
      node.strokes = strokePaint ? [strokePaint] : [];
    }
  }
  if (params.strokeWeight !== undefined && 'strokeWeight' in node) {
    node.strokeWeight = f2aParseNumber(params.strokeWeight, 1);
  }
  if (typeof params.strokeAlign === 'string' && 'strokeAlign' in node) {
    node.strokeAlign = params.strokeAlign;
  }
}

function f2aApplyCommonVisuals(node, params) {
  if (params.opacity !== undefined && 'opacity' in node) {
    node.opacity = f2aParseAlpha(params.opacity, 1);
  }
  if (typeof params.blendMode === 'string' && 'blendMode' in node) {
    node.blendMode = params.blendMode;
  }
  if (typeof params.visible === 'boolean' && 'visible' in node) {
    node.visible = params.visible;
  }
  if (params.rotation !== undefined && 'rotation' in node) {
    node.rotation = f2aParseNumber(params.rotation, 0);
  }
  if (params.effects !== undefined && 'effects' in node) {
    node.effects = f2aNormalizeEffects(params.effects);
  }
  if (params.cornerRadius !== undefined) {
    f2aApplyCornerRadius(node, params.cornerRadius);
  }
}

function f2aSafeCornerRadiusValue(node) {
  if (!('cornerRadius' in node)) return undefined;
  return (typeof figma !== 'undefined' && node.cornerRadius === figma.mixed) ? 'mixed' : node.cornerRadius;
}

function f2aApplyTextTypography(textNode, params) {
  if (params.lineHeight !== undefined) {
    if (typeof params.lineHeight === 'number') {
      textNode.lineHeight = { unit: 'PIXELS', value: params.lineHeight };
    } else if (params.lineHeight === 'AUTO') {
      textNode.lineHeight = { unit: 'AUTO' };
    } else if (params.lineHeight && typeof params.lineHeight === 'object') {
      textNode.lineHeight = params.lineHeight;
    }
  }
  if (params.letterSpacing !== undefined) {
    if (typeof params.letterSpacing === 'number') {
      textNode.letterSpacing = { unit: 'PIXELS', value: params.letterSpacing };
    } else if (params.letterSpacing && typeof params.letterSpacing === 'object') {
      textNode.letterSpacing = params.letterSpacing;
    }
  }
  if (typeof params.textAlignHorizontal === 'string') textNode.textAlignHorizontal = params.textAlignHorizontal;
  if (typeof params.textAlignVertical === 'string') textNode.textAlignVertical = params.textAlignVertical;
  if (typeof params.textCase === 'string') textNode.textCase = params.textCase;
  if (typeof params.textDecoration === 'string') textNode.textDecoration = params.textDecoration;

  var hasW = typeof params.width === 'number' && isFinite(params.width);
  var hasH = typeof params.height === 'number' && isFinite(params.height);
  if (typeof params.textAutoResize === 'string') {
    textNode.textAutoResize = params.textAutoResize;
  } else if (hasW && hasH) {
    textNode.textAutoResize = 'NONE';
  } else if (hasW) {
    textNode.textAutoResize = 'HEIGHT';
  }
  if ((hasW || hasH) && typeof textNode.resize === 'function') {
    textNode.resize(hasW ? params.width : (textNode.width || 1), hasH ? params.height : (textNode.height || 1));
  }
  if (typeof params.textTruncation === 'string' && 'textTruncation' in textNode) {
    textNode.textTruncation = params.textTruncation;
  }
  if ((typeof params.maxLines === 'number' || params.maxLines === null) && 'maxLines' in textNode) {
    textNode.maxLines = params.maxLines;
  }
}

// --- Fixed & enhanced individual commands ----------------------------------------------------

async function setCornerRadiusCommand(params) {
  var p = params || {};
  var nodeId = p.nodeId;
  if (!nodeId) throw new Error('Missing nodeId parameter');
  var hasPerCorner = p.topLeftRadius !== undefined || p.topRightRadius !== undefined ||
    p.bottomRightRadius !== undefined || p.bottomLeftRadius !== undefined;
  if (p.radius === undefined && !hasPerCorner) throw new Error('Missing radius parameter');

  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node not found with ID: ' + nodeId);
  if (!('cornerRadius' in node)) throw new Error('Node does not support corner radius: ' + nodeId);

  if (hasPerCorner && 'topLeftRadius' in node) {
    if (p.topLeftRadius !== undefined) node.topLeftRadius = p.topLeftRadius;
    if (p.topRightRadius !== undefined) node.topRightRadius = p.topRightRadius;
    if (p.bottomRightRadius !== undefined) node.bottomRightRadius = p.bottomRightRadius;
    if (p.bottomLeftRadius !== undefined) node.bottomLeftRadius = p.bottomLeftRadius;
  } else if (Array.isArray(p.radius) && p.radius.length === 4) {
    f2aApplyCornerRadius(node, p.radius);
  } else if (Array.isArray(p.corners) && p.corners.length === 4) {
    if ('topLeftRadius' in node) {
      if (p.corners[0]) node.topLeftRadius = p.radius;
      if (p.corners[1]) node.topRightRadius = p.radius;
      if (p.corners[2]) node.bottomRightRadius = p.radius;
      if (p.corners[3]) node.bottomLeftRadius = p.radius;
    } else {
      node.cornerRadius = p.radius;
    }
  } else if (p.radius && typeof p.radius === 'object') {
    f2aApplyCornerRadius(node, p.radius);
  } else {
    node.cornerRadius = p.radius;
  }

  return {
    id: node.id,
    name: node.name,
    cornerRadius: f2aSafeCornerRadiusValue(node),
    topLeftRadius: 'topLeftRadius' in node ? node.topLeftRadius : undefined,
    topRightRadius: 'topRightRadius' in node ? node.topRightRadius : undefined,
    bottomRightRadius: 'bottomRightRadius' in node ? node.bottomRightRadius : undefined,
    bottomLeftRadius: 'bottomLeftRadius' in node ? node.bottomLeftRadius : undefined
  };
}

async function setFillColorCommand(params) {
  var p = params || {};
  if (!p.nodeId) throw new Error('Missing nodeId parameter');
  var node = await figma.getNodeByIdAsync(p.nodeId);
  if (!node) throw new Error('Node not found with ID: ' + p.nodeId);
  if (!('fills' in node)) throw new Error('Node does not support fills: ' + p.nodeId);

  var colorInput = p.color !== undefined ? p.color : { r: p.r, g: p.g, b: p.b, a: p.a };
  if (colorInput === null) {
    node.fills = [];
    return { id: node.id, name: node.name, fills: [] };
  }
  var paint = f2aToSolidPaint(colorInput);
  node.fills = [paint];
  return { id: node.id, name: node.name, fills: [paint] };
}

async function setStrokeColorCommand(params) {
  var p = params || {};
  if (!p.nodeId) throw new Error('Missing nodeId parameter');
  var node = await figma.getNodeByIdAsync(p.nodeId);
  if (!node) throw new Error('Node not found with ID: ' + p.nodeId);
  if (!('strokes' in node)) throw new Error('Node does not support strokes: ' + p.nodeId);

  var colorInput = p.color !== undefined ? p.color : { r: p.r, g: p.g, b: p.b, a: p.a };
  var paint = colorInput === null ? null : f2aToSolidPaint(colorInput);
  node.strokes = paint ? [paint] : [];
  var weight = p.weight !== undefined ? f2aParseNumber(p.weight, 1) : (p.strokeWeight !== undefined ? f2aParseNumber(p.strokeWeight, 1) : 1);
  if ('strokeWeight' in node) node.strokeWeight = weight;
  return {
    id: node.id,
    name: node.name,
    strokes: node.strokes,
    strokeWeight: 'strokeWeight' in node ? node.strokeWeight : undefined
  };
}

async function createFrameCommand(params) {
  var p = params || {};
  var parentNode = await f2aResolveParent(p.parentId, 'create_frame');
  var frame = figma.createFrame();
  try {
    frame.x = f2aParseNumber(p.x, 0);
    frame.y = f2aParseNumber(p.y, 0);
    frame.resize(f2aParseNumber(p.width, 100), f2aParseNumber(p.height, 100));
    frame.name = typeof p.name === 'string' && p.name ? p.name : 'Frame';

    var layoutMode = p.layoutMode || 'NONE';
    if (layoutMode !== 'NONE') {
      frame.layoutMode = layoutMode;
      if (p.layoutWrap !== undefined) frame.layoutWrap = p.layoutWrap;
      else if ('layoutWrap' in frame) frame.layoutWrap = 'NO_WRAP';
      var pad = f2aResolvePadding(p);
      frame.paddingTop = pad.top;
      frame.paddingRight = pad.right;
      frame.paddingBottom = pad.bottom;
      frame.paddingLeft = pad.left;
      frame.primaryAxisAlignItems = p.primaryAxisAlignItems || 'MIN';
      frame.counterAxisAlignItems = p.counterAxisAlignItems || 'MIN';
      frame.itemSpacing = f2aParseNumber(p.itemSpacing, 0);
      if (p.counterAxisSpacing !== undefined && 'counterAxisSpacing' in frame) {
        frame.counterAxisSpacing = f2aParseNumber(p.counterAxisSpacing, 0);
      }
    }

    if (typeof p.clipsContent === 'boolean' && 'clipsContent' in frame) {
      frame.clipsContent = p.clipsContent;
    }
    f2aApplyFills(frame, p, false);
    f2aApplyStrokes(frame, p);
    f2aApplyCommonVisuals(frame, p);

    // Attach to parent BEFORE setting layoutSizingHorizontal/Vertical (FILL requires an auto-layout parent).
    f2aAttachChild(parentNode, frame, p.index);
    f2aApplySizingAfterAttach(frame, p, layoutMode !== 'NONE' ? 'FIXED' : undefined);
    if (typeof p.locked === 'boolean' && 'locked' in frame) frame.locked = p.locked;

    return {
      id: frame.id,
      name: frame.name,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      fills: frame.fills,
      strokes: frame.strokes,
      strokeWeight: frame.strokeWeight,
      cornerRadius: f2aSafeCornerRadiusValue(frame),
      layoutMode: frame.layoutMode,
      layoutWrap: frame.layoutWrap,
      parentId: frame.parent ? frame.parent.id : undefined
    };
  } catch (err) {
    if (!frame.removed && typeof frame.remove === 'function') {
      try { frame.remove(); } catch (_) {}
    }
    throw err;
  }
}

async function createRectangleCommand(params) {
  var p = params || {};
  var parentNode = await f2aResolveParent(p.parentId, 'create_rectangle');
  var rect = figma.createRectangle();
  try {
    rect.x = f2aParseNumber(p.x, 0);
    rect.y = f2aParseNumber(p.y, 0);
    rect.resize(f2aParseNumber(p.width, 100), f2aParseNumber(p.height, 100));
    rect.name = typeof p.name === 'string' && p.name ? p.name : 'Rectangle';

    f2aApplyFills(rect, p, false);
    f2aApplyStrokes(rect, p);
    f2aApplyCommonVisuals(rect, p);
    f2aAttachChild(parentNode, rect, p.index);
    f2aApplySizingAfterAttach(rect, p, undefined);
    if (typeof p.locked === 'boolean' && 'locked' in rect) rect.locked = p.locked;

    return {
      id: rect.id,
      name: rect.name,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      parentId: rect.parent ? rect.parent.id : undefined
    };
  } catch (err) {
    if (!rect.removed && typeof rect.remove === 'function') {
      try { rect.remove(); } catch (_) {}
    }
    throw err;
  }
}

async function createTextCommand(params) {
  var p = params || {};
  var parentNode = await f2aResolveParent(p.parentId, 'create_text');
  var fontSpec = f2aResolveFont(p);
  var loadedFont = await f2aLoadFont(fontSpec);
  var textValue = p.text !== undefined ? String(p.text) : (p.characters !== undefined ? String(p.characters) : 'Text');

  var textNode = figma.createText();
  try {
    textNode.x = f2aParseNumber(p.x, 0);
    textNode.y = f2aParseNumber(p.y, 0);
    textNode.name = (typeof p.name === 'string' && p.name) ? p.name : (textValue || 'Text');
    textNode.fontName = loadedFont;
    textNode.fontSize = f2aParseNumber(p.fontSize, 14);
    textNode.characters = textValue;

    if (p.fills !== undefined) {
      textNode.fills = f2aNormalizePaints(p.fills);
    } else {
      var colorInput = p.fontColor !== undefined ? p.fontColor : (p.color !== undefined ? p.color : { r: 0, g: 0, b: 0, a: 1 });
      if (colorInput === null) {
        textNode.fills = [];
      } else {
        textNode.fills = [f2aToSolidPaint(colorInput)];
      }
    }

    f2aApplyTextTypography(textNode, p);
    f2aApplyCommonVisuals(textNode, p);
    f2aAttachChild(parentNode, textNode, p.index);
    f2aApplySizingAfterAttach(textNode, p, undefined);
    if (typeof p.locked === 'boolean' && 'locked' in textNode) textNode.locked = p.locked;

    return {
      id: textNode.id,
      name: textNode.name,
      x: textNode.x,
      y: textNode.y,
      width: textNode.width,
      height: textNode.height,
      characters: textNode.characters,
      fontSize: textNode.fontSize,
      fontWeight: p.fontWeight !== undefined ? p.fontWeight : 400,
      fontName: textNode.fontName,
      fills: textNode.fills,
      parentId: textNode.parent ? textNode.parent.id : undefined
    };
  } catch (err) {
    if (!textNode.removed && typeof textNode.remove === 'function') {
      try { textNode.remove(); } catch (_) {}
    }
    throw err;
  }
}

async function cloneNodeCommand(params) {
  var p = params || {};
  if (!p.nodeId) throw new Error('Missing nodeId parameter');
  var node = await figma.getNodeByIdAsync(p.nodeId);
  if (!node) throw new Error('Node not found with ID: ' + p.nodeId);

  var targetParent = p.parentId
    ? await f2aResolveParent(p.parentId, 'clone_node')
    : (node.parent && 'appendChild' in node.parent ? node.parent : figma.currentPage);

  var clone = node.clone();
  try {
    if (p.x !== undefined || p.y !== undefined) {
      if (!('x' in clone) || !('y' in clone)) throw new Error('Cloned node does not support position: ' + p.nodeId);
      if (p.x !== undefined) clone.x = p.x;
      if (p.y !== undefined) clone.y = p.y;
    }
    f2aAttachChild(targetParent, clone, p.index);
    if (typeof p.name === 'string' && p.name) clone.name = p.name;

    var appliedOverrides = 0;
    var unmatchedOverrides = [];
    var skippedOverrides = [];
    var hasOverrides = p.overrides && typeof p.overrides === 'object' && !Array.isArray(p.overrides);
    var includeChildren = p.includeChildren === true;

    if (hasOverrides || includeChildren) {
      var byPath = Object.create(null);
      var byName = Object.create(null);
      var descendants = [];

      function indexSubtree(current, prefix, depth) {
        if (depth > 64 || !current || !current.children) return;
        for (var i = 0; i < current.children.length; i++) {
          var child = current.children[i];
          var relPath = prefix ? (prefix + '/' + child.name) : child.name;
          if (!byPath[relPath]) byPath[relPath] = [];
          byPath[relPath].push(child);
          if (!byName[child.name]) byName[child.name] = [];
          byName[child.name].push(child);
          if (includeChildren && descendants.length < 500) {
            descendants.push({ id: child.id, name: child.name, path: relPath, type: child.type });
          }
          indexSubtree(child, relPath, depth + 1);
        }
      }
      indexSubtree(clone, '', 0);

      if (hasOverrides) {
        var keys = Object.keys(p.overrides);
        var pendingOps = [];
        var textNodesToLoad = [];
        var seenTextIds = Object.create(null);

        for (var ki = 0; ki < keys.length; ki++) {
          var key = keys[ki];
          var spec = p.overrides[key];
          var targets = key === '.' ? [clone] : (byPath[key] || byName[key]);
          if (!targets || !targets.length) {
            unmatchedOverrides.push(key);
            continue;
          }
          for (var ti = 0; ti < targets.length; ti++) {
            var target = targets[ti];
            var wantsText = typeof spec === 'string' ||
              (spec && typeof spec === 'object' && (spec.text !== undefined || spec.characters !== undefined || spec.fontSize !== undefined));
            if (wantsText && target.type === 'TEXT' && !seenTextIds[target.id]) {
              seenTextIds[target.id] = true;
              textNodesToLoad.push(target);
            }
            pendingOps.push({ key: key, target: target, spec: spec });
          }
        }

        if (textNodesToLoad.length) {
          await Promise.all(textNodesToLoad.map(f2aLoadNodeFonts));
        }

        for (var oi = 0; oi < pendingOps.length; oi++) {
          var entry = pendingOps[oi];
          var t = entry.target;
          var s = entry.spec;
          if (typeof s === 'string') {
            if (t.type !== 'TEXT') {
              skippedOverrides.push({ key: entry.key, id: t.id, reason: 'not a TEXT node' });
              continue;
            }
            t.characters = s;
            appliedOverrides++;
            continue;
          }
          if (!s || typeof s !== 'object') {
            skippedOverrides.push({ key: entry.key, id: t.id, reason: 'override must be a string or object' });
            continue;
          }
          var textContent = s.text !== undefined ? s.text : s.characters;
          if (textContent !== undefined) {
            if (t.type !== 'TEXT') {
              skippedOverrides.push({ key: entry.key, id: t.id, reason: 'not a TEXT node' });
              continue;
            }
            t.characters = String(textContent);
          }
          if (s.fontSize !== undefined && t.type === 'TEXT') {
            t.fontSize = f2aParseNumber(s.fontSize, t.fontSize);
          }
          if (s.fills !== undefined && 'fills' in t) {
            t.fills = f2aNormalizePaints(s.fills);
          } else {
            var fillVal = s.fillColor !== undefined ? s.fillColor : (s.fontColor !== undefined ? s.fontColor : s.color);
            if (fillVal !== undefined && 'fills' in t) {
              if (fillVal === null) t.fills = [];
              else t.fills = [f2aToSolidPaint(fillVal)];
            }
          }
          if (s.strokes !== undefined || s.strokeColor !== undefined || s.strokeWeight !== undefined) {
            f2aApplyStrokes(t, s);
          }
          if (typeof s.visible === 'boolean' && 'visible' in t) t.visible = s.visible;
          if (s.opacity !== undefined && 'opacity' in t) t.opacity = f2aParseAlpha(s.opacity, 1);
          if (typeof s.name === 'string' && s.name) t.name = s.name;
          appliedOverrides++;
        }
      }
    }

    var out = {
      id: clone.id,
      nodeId: clone.id,
      name: clone.name,
      x: 'x' in clone ? clone.x : undefined,
      y: 'y' in clone ? clone.y : undefined,
      width: 'width' in clone ? clone.width : undefined,
      height: 'height' in clone ? clone.height : undefined,
      parentId: clone.parent ? clone.parent.id : undefined
    };
    if (hasOverrides) {
      out.appliedOverrides = appliedOverrides;
      if (unmatchedOverrides.length) out.unmatchedOverrides = unmatchedOverrides;
      if (skippedOverrides.length) out.skippedOverrides = skippedOverrides;
    }
    if (includeChildren) {
      var childrenMap = {};
      for (var d = 0; d < descendants.length; d++) {
        if (!(descendants[d].name in childrenMap)) childrenMap[descendants[d].name] = descendants[d].id;
      }
      out.children = childrenMap;
      out.descendants = descendants;
    }
    return out;
  } catch (err) {
    if (!clone.removed && typeof clone.remove === 'function') {
      try { clone.remove(); } catch (_) {}
    }
    throw err;
  }
}

// --- Declarative tree creation (create_tree) -------------------------------------------------

var F2A_TREE_TYPES = {
  FRAME: true,
  RECTANGLE: true,
  ELLIPSE: true,
  LINE: true,
  POLYGON: true,
  STAR: true,
  VECTOR: true,
  TEXT: true,
  SVG: true,
  INSTANCE: true,
  GROUP: true
};

function f2aCollectTreeFonts(spec, out, seen, state, depth) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error('create_tree: every node spec must be an object');
  }
  if (depth > 64) throw new Error('create_tree: nesting exceeds 64 levels');
  state.count++;
  if (state.count > 1000) throw new Error('create_tree: tree exceeds 1000 nodes');

  var type = typeof spec.type === 'string' ? spec.type.toUpperCase() : 'FRAME';
  if (!F2A_TREE_TYPES[type]) {
    throw new Error('create_tree: unsupported node type "' + spec.type + '"');
  }
  if (type === 'GROUP' && (!Array.isArray(spec.children) || spec.children.length === 0)) {
    throw new Error('create_tree: GROUP node requires non-empty children');
  }
  if (type === 'SVG' && (typeof spec.svg !== 'string' || !spec.svg.trim())) {
    throw new Error('create_tree: SVG node requires non-empty svg string');
  }
  if (type === 'INSTANCE' && !spec.componentId && !spec.componentKey) {
    throw new Error('create_tree: INSTANCE node requires componentId or componentKey');
  }
  if (type === 'TEXT') {
    var font = f2aResolveFont(spec);
    var key = font.family + '\0' + font.style + '\0' + (font.explicit ? '1' : '0');
    if (!seen[key]) {
      seen[key] = true;
      out.push(font);
    }
  }
  if (spec.children !== undefined) {
    if (!Array.isArray(spec.children)) throw new Error('create_tree: children must be an array');
    for (var i = 0; i < spec.children.length; i++) {
      f2aCollectTreeFonts(spec.children[i], out, seen, state, depth + 1);
    }
  }
}

async function createTreeCommand(params) {
  var p = params || {};
  var tree = p.tree;
  if (!tree || typeof tree !== 'object' || Array.isArray(tree)) {
    throw new Error('create_tree: tree must be a node specification object');
  }

  // Upfront validation and parallel font preloading before touching the canvas.
  var parentNode = await f2aResolveParent(p.parentId, 'create_tree');
  var fontsToLoad = [];
  var fontSeen = Object.create(null);
  var scanState = { count: 0 };
  f2aCollectTreeFonts(tree, fontsToLoad, fontSeen, scanState, 0);

  var loadedFontMap = Object.create(null);
  if (fontsToLoad.length) {
    var loadedList = await Promise.all(fontsToLoad.map(f2aLoadFont));
    for (var fi = 0; fi < fontsToLoad.length; fi++) {
      var orig = fontsToLoad[fi];
      loadedFontMap[orig.family + '\0' + orig.style + '\0' + (orig.explicit ? '1' : '0')] = loadedList[fi];
    }
  }

  var refs = {};
  var hasRefs = false;
  var nodeList = [];
  var includeMap = p.includeMap === true;
  var createdCount = 0;
  var topLevelCreated = [];
  var commandId = p.commandId;

  async function buildNode(spec, parent, insertIndex, pathPrefix, isTopLevel) {
    if (commandId && typeof _f2aIsCancelled === 'function' && _f2aIsCancelled(commandId)) {
      throw new Error('create_tree cancelled after timeout');
    }
    var type = typeof spec.type === 'string' ? spec.type.toUpperCase() : 'FRAME';
    var node;

    if (type === 'GROUP') {
      var groupKids = [];
      for (var gi = 0; gi < spec.children.length; gi++) {
        groupKids.push(await buildNode(spec.children[gi], parent, undefined, pathPrefix ? (pathPrefix + '/' + (spec.name || 'Group')) : (spec.name || 'Group'), isTopLevel));
      }
      node = figma.group(groupKids, parent);
      if (isTopLevel) topLevelCreated = [node];
      if (typeof insertIndex === 'number' && isFinite(insertIndex) && 'insertChild' in parent) {
        parent.insertChild(Math.max(0, Math.min(Math.floor(insertIndex), parent.children.length - 1)), node);
      }
      if (typeof spec.name === 'string' && spec.name) node.name = spec.name;
      if (spec.x !== undefined) node.x = f2aParseNumber(spec.x, node.x);
      if (spec.y !== undefined) node.y = f2aParseNumber(spec.y, node.y);
      f2aApplyCommonVisuals(node, spec);
      if (typeof spec.locked === 'boolean' && 'locked' in node) node.locked = spec.locked;
      createdCount++;
      var groupPath = pathPrefix ? (pathPrefix + '/' + node.name) : node.name;
      if (typeof spec.ref === 'string' && spec.ref) { refs[spec.ref] = node.id; hasRefs = true; }
      if (includeMap) nodeList.push({ id: node.id, name: node.name, path: groupPath, type: node.type });
      return node;
    }

    if (type === 'FRAME') {
      node = figma.createFrame();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      node.resize(f2aParseNumber(spec.width, 100), f2aParseNumber(spec.height, 100));
      node.name = typeof spec.name === 'string' && spec.name ? spec.name : 'Frame';
      var layoutMode = spec.layoutMode || 'NONE';
      if (layoutMode !== 'NONE') {
        node.layoutMode = layoutMode;
        if (spec.layoutWrap !== undefined) node.layoutWrap = spec.layoutWrap;
        else if ('layoutWrap' in node) node.layoutWrap = 'NO_WRAP';
        var pad = f2aResolvePadding(spec);
        node.paddingTop = pad.top;
        node.paddingRight = pad.right;
        node.paddingBottom = pad.bottom;
        node.paddingLeft = pad.left;
        node.primaryAxisAlignItems = spec.primaryAxisAlignItems || 'MIN';
        node.counterAxisAlignItems = spec.counterAxisAlignItems || 'MIN';
        node.itemSpacing = f2aParseNumber(spec.itemSpacing, 0);
        if (spec.counterAxisSpacing !== undefined && 'counterAxisSpacing' in node) {
          node.counterAxisSpacing = f2aParseNumber(spec.counterAxisSpacing, 0);
        }
      }
      if (typeof spec.clipsContent === 'boolean' && 'clipsContent' in node) {
        node.clipsContent = spec.clipsContent;
      }
      // Inside create_tree, FRAME defaults to transparent (fills: []) unless fills/fillColor is given.
      f2aApplyFills(node, spec, true);
      f2aApplyStrokes(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'RECTANGLE') {
      node = figma.createRectangle();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      node.resize(f2aParseNumber(spec.width, 100), f2aParseNumber(spec.height, 100));
      node.name = typeof spec.name === 'string' && spec.name ? spec.name : 'Rectangle';
      f2aApplyFills(node, spec, false);
      f2aApplyStrokes(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'ELLIPSE') {
      node = figma.createEllipse();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      node.resize(f2aParseNumber(spec.width, 100), f2aParseNumber(spec.height, 100));
      node.name = typeof spec.name === 'string' && spec.name ? spec.name : 'Ellipse';
      if (spec.arcData && typeof spec.arcData === 'object' && 'arcData' in node) node.arcData = spec.arcData;
      f2aApplyFills(node, spec, false);
      f2aApplyStrokes(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'LINE') {
      node = figma.createLine();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      if (typeof node.resize === 'function' && spec.width !== undefined) {
        node.resize(f2aParseNumber(spec.width, 100), 0);
      }
      node.name = typeof spec.name === 'string' && spec.name ? spec.name : 'Line';
      f2aApplyStrokes(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'POLYGON' || type === 'STAR') {
      node = type === 'STAR' ? figma.createStar() : figma.createPolygon();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      node.resize(f2aParseNumber(spec.width, 100), f2aParseNumber(spec.height, 100));
      node.name = typeof spec.name === 'string' && spec.name ? spec.name : (type === 'STAR' ? 'Star' : 'Polygon');
      if (typeof spec.pointCount === 'number' && 'pointCount' in node) node.pointCount = spec.pointCount;
      if (typeof spec.innerRadius === 'number' && 'innerRadius' in node) node.innerRadius = spec.innerRadius;
      f2aApplyFills(node, spec, false);
      f2aApplyStrokes(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'VECTOR') {
      node = figma.createVector();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      node.name = typeof spec.name === 'string' && spec.name ? spec.name : 'Vector';
      if (Array.isArray(spec.vectorPaths)) node.vectorPaths = spec.vectorPaths;
      if (spec.width !== undefined || spec.height !== undefined) {
        node.resize(f2aParseNumber(spec.width, node.width || 100), f2aParseNumber(spec.height, node.height || 100));
      }
      f2aApplyFills(node, spec, false);
      f2aApplyStrokes(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'TEXT') {
      var font = f2aResolveFont(spec);
      var fontKey = font.family + '\0' + font.style + '\0' + (font.explicit ? '1' : '0');
      var loaded = loadedFontMap[fontKey] || { family: font.family, style: font.style };
      var textVal = spec.text !== undefined ? String(spec.text) : (spec.characters !== undefined ? String(spec.characters) : '');
      node = figma.createText();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      node.name = (typeof spec.name === 'string' && spec.name) ? spec.name : (textVal || 'Text');
      node.fontName = loaded;
      node.fontSize = f2aParseNumber(spec.fontSize, 14);
      node.characters = textVal;
      if (spec.fills !== undefined) {
        node.fills = f2aNormalizePaints(spec.fills);
      } else {
        var cIn = spec.fontColor !== undefined ? spec.fontColor : (spec.color !== undefined ? spec.color : { r: 0, g: 0, b: 0, a: 1 });
        node.fills = cIn === null ? [] : [f2aToSolidPaint(cIn)];
      }
      f2aApplyTextTypography(node, spec);
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'SVG') {
      node = figma.createNodeFromSvg(spec.svg);
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      if (spec.width !== undefined || spec.height !== undefined) {
        node.resize(f2aParseNumber(spec.width, node.width || 24), f2aParseNumber(spec.height, node.height || 24));
      }
      if (typeof spec.name === 'string' && spec.name) node.name = spec.name;
      f2aApplyCommonVisuals(node, spec);
    } else if (type === 'INSTANCE') {
      var component = null;
      if (spec.componentId) {
        component = await figma.getNodeByIdAsync(spec.componentId);
      } else if (spec.componentKey && typeof figma.importComponentByKeyAsync === 'function') {
        component = await figma.importComponentByKeyAsync(spec.componentKey);
      }
      if (!component || typeof component.createInstance !== 'function') {
        throw new Error('create_tree: component not found for INSTANCE');
      }
      node = component.createInstance();
      node.x = f2aParseNumber(spec.x, 0);
      node.y = f2aParseNumber(spec.y, 0);
      if (spec.width !== undefined || spec.height !== undefined) {
        node.resize(f2aParseNumber(spec.width, node.width), f2aParseNumber(spec.height, node.height));
      }
      if (typeof spec.name === 'string' && spec.name) node.name = spec.name;
      f2aApplyCommonVisuals(node, spec);
    }

    if (isTopLevel) topLevelCreated.push(node);
    f2aAttachChild(parent, node, insertIndex);
    var defaultSizing = (type === 'FRAME' && spec.layoutMode && spec.layoutMode !== 'NONE') ? 'FIXED' : undefined;
    f2aApplySizingAfterAttach(node, spec, defaultSizing);

    createdCount++;
    if (commandId && createdCount % 20 === 0 && typeof figma !== 'undefined' && figma.ui) {
      figma.ui.postMessage({ type: 'command_progress', commandId: commandId });
    }

    var currentPath = pathPrefix ? (pathPrefix + '/' + node.name) : node.name;
    if (typeof spec.ref === 'string' && spec.ref) {
      refs[spec.ref] = node.id;
      hasRefs = true;
    }
    if (includeMap) {
      nodeList.push({ id: node.id, name: node.name, path: currentPath, type: node.type });
    }

    if (Array.isArray(spec.children) && spec.children.length && 'appendChild' in node) {
      for (var ci = 0; ci < spec.children.length; ci++) {
        await buildNode(spec.children[ci], node, undefined, currentPath, false);
      }
    }

    if (typeof spec.locked === 'boolean' && 'locked' in node) node.locked = spec.locked;
    return node;
  }

  try {
    var root = await buildNode(tree, parentNode, p.index, '', true);
    var out = {
      ok: true,
      id: root.id,
      nodeId: root.id,
      name: root.name,
      type: root.type,
      count: createdCount
    };
    if (hasRefs) out.refs = refs;
    if (includeMap) out.nodes = nodeList;
    return out;
  } catch (err) {
    for (var ri = topLevelCreated.length - 1; ri >= 0; ri--) {
      var orphan = topLevelCreated[ri];
      if (orphan && !orphan.removed && typeof orphan.remove === 'function') {
        try { orphan.remove(); } catch (_) {}
      }
    }
    throw err;
  }
}

var F2A_DESIGN_COMMANDS = {
  set_corner_radius: setCornerRadiusCommand,
  set_fill_color: setFillColorCommand,
  set_stroke_color: setStrokeColorCommand,
  create_frame: createFrameCommand,
  create_rectangle: createRectangleCommand,
  create_text: createTextCommand,
  clone_node: cloneNodeCommand,
  create_tree: createTreeCommand
};
