"""Write a real binary AEP without loading AE. Input geometry comes from F2A's parser."""
from __future__ import annotations

import base64
import copy
import json
import math
import re
import sys
import time
from functools import lru_cache
from itertools import groupby
from pathlib import Path

import py_aep
from fontTools.ttLib import TTFont
from fontTools.misc.bezierTools import calcCubicBounds
from py_aep import ImportOptions
from py_aep.binary.chunk import Chunk
from py_aep.binary.misc_chunks import FipsChunk
from py_aep.binary.scalar_chunks import AsciiChunk, S2Chunk, U1Chunk, U4Chunk
from py_aep.binary.utils import find_by_type
from py_aep.models import TextLayer
from py_aep.cos import serializer as cos_serializer
from py_aep.models.properties.gradient import Gradient, GradientAlphaStop, GradientColorStop
from py_aep.models.properties.shape import Shape
from py_aep.enums import BlendingMode, Label, MaskMode, ParagraphJustification, TrackMatteType
from py_aep.svg.fonts import resolve_font, resolve_font_exact, resolve_postscript

AE_VERSIONS = {
    '15.0': '15.0x0',
    '16.0': '16.0x0',
    '17.0': '17.0x0',
    '18.0': '18.0x0',
    '22.0': '22.0x0',
    '23.0': '23.0x0',
    '24.0': '24.0x0',
    '25.0': '25.0x0',
    '26.0': '26.0x67',
    '27.0': '27.0x78',
}
# py-aep 0.19.0 stops FORMAT_VERSIONS at AE 26 (97.2). Stamp AE 27's native
# open-gate header (98.6) and matching svap version word captured from AE 27.0x78.
AE_FORMAT_OVERRIDES = {
    '27.0': (98, 6),
}
CJK_GLYPHS = re.compile(r'[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff60\uffe0-\uffe6]')
CJK_FONTS = {
    'regular': ('MicrosoftYaHei', 'NotoSansCJKsc-Regular'),
    'bold': ('MicrosoftYaHei-Bold', 'NotoSansCJKsc-Bold'),
    'light': ('MicrosoftYaHeiLight', 'NotoSansCJKsc-Light'),
}


@lru_cache(maxsize=32)
def font_cmap(postscript):
    face = resolve_postscript(postscript)
    if face is None:
        return {}
    with TTFont(face[0], fontNumber=face[1], lazy=True) as font:
        return font.getBestCmap() or {}


def open_main_composition(project, comp):
    """Save the main comp's open timeline, composition panel and active item."""
    # Folder-level viewer state is separate from the comp's viewer pseudo-layers.
    view = FipsChunk(
        preview_flags=96, view_flags=15, display_flags=63, guide_flags=5,
        pad_18=bytes.fromhex('ffff8001ffff800180ff0000ffff00ff'),
        pad_30=bytes.fromhex('000000000000000000050100ffffffff0100000000'),
        zoom_type=2, pad_46=b'\xff\xff', zoom=1.0, resolution_flags=1)
    view._trailing = bytes.fromhex('000024000000000000')
    block = [
        U4Chunk(chunk_type='fvdv', value=3), U1Chunk(chunk_type='fiop', value=1),
        U4Chunk(chunk_type='ftts', value=1), U1Chunk(chunk_type='foac', value=1),
        Chunk(chunk_type='fots', data=b'\x00\x0b'),
        Chunk(chunk_type='fott', data=b'AE Timeline'),
        Chunk(chunk_type='fovc', data=b'\x00\x01'), U4Chunk(chunk_type='fovi'),
        U1Chunk(chunk_type='fiac', value=1), Chunk(chunk_type='fits', data=b'\x00\x0e'),
        AsciiChunk(chunk_type='fitt', value='AE Composition'),
        S2Chunk(chunk_type='fivc', value=1), U4Chunk(chunk_type='fivi'),
        S2Chunk(chunk_type='fipc', value=1), Chunk(chunk_type='fidi', data=b'\x00' * 4),
        Chunk(chunk_type='fipl', data=b'\x00' * 2), Chunk(chunk_type='fmpl', data=b'\x00' * 2),
        Chunk(chunk_type='fimr', data=b'\x00' * 2),
        *[copy.deepcopy(view) for _ in range(4)], U4Chunk(chunk_type='fifl'),
    ]
    chunks = comp.parent_folder._children_container
    start, end = chunks.index(comp._view_data[1]), chunks.index(comp._view_data[-1]) + 1
    chunks[start:end] = block
    comp._view_data = [comp._view_data[0], *block]
    find_by_type(project._rifx.chunks, 'fcid').value = comp.id
    project._active_item = comp


def serialize_text_colors(document):
    """Keep text color tokens within AE's decimal parser limits."""
    colors = set()

    def collect(value):
        if isinstance(value, dict):
            if getattr(value.get('99'), 'value', None) == 'SimplePaint':
                colors.update(id(channel) for channel in value['0']['1'])
            for child in value.values():
                collect(child)
        elif isinstance(value, list):
            for child in value:
                collect(child)

    collect(document._cos_data)
    original = cos_serializer._format_float

    def color_float(value):
        if id(value) not in colors:
            return original(value)
        # Long fractions spill into the next channel; exponent notation can
        # make AE reject the text layer. Keep other document values unchanged.
        text = f'{value:.8f}'.rstrip('0').rstrip('.')
        if '.' not in text:
            text += '.0'
        if text.startswith('0.') and text != '0.0':
            text = text[1:]
        return text.encode('ascii')

    cos_serializer._format_float = color_float
    try:
        document._propagate_cos()
    finally:
        cos_serializer._format_float = original


class Writer:
    def __init__(self, packet: dict, output: Path):
        self.data, self.output = packet, output
        self.ae_version = packet.get('aeVersion', '26.0')
        self.ae_major = int(self.ae_version.split('.')[0])
        self.app = py_aep.new(AE_VERSIONS[self.ae_version])
        self.project = self.app.project
        fmt = AE_FORMAT_OVERRIDES.get(self.ae_version)
        if fmt is not None:
            head = self.project._head
            head.file_format_version, head._format_subversion = fmt
            svap = find_by_type(self.project._rifx.chunks, 'svap')
            if svap is not None:
                word = head._version_word.to_bytes(4, 'big')
                svap._prefix = word[:3]
                svap.build_number = word[3]
        self.folder = self.project.root_folder.add_folder(packet['name'])
        self.assets = self.folder.add_folder('Assets')
        self.precomps = self.folder.add_folder('Precomps')
        self.main = self.comp(packet['name'], packet['width'], packet['height'], self.folder)
        self.contexts = {None: {'comp': self.main, 'x': 0, 'y': 0}}
        self.warnings = []
        self.counts = {'shapes': 0, 'texts': 0, 'images': 0, 'precomps': 0, 'mattes': 0}
        self.mask_defs = {}
        self.image_mask_defs = {}
        # Native Figma 调色 effect (preferred) instead of the LUT grade graph.
        self.grade_effect = packet.get('imageGradeEffect') is True
        self.container_layers = {}
        self.grade_requests = []
        self.blur_requests = []
        self.current_layer = packet['name']
        self.current_item = {}

    def fail(self, code, item, detail=''):
        error = ValueError('图层「' + (item.get('name') or self.current_layer) + '」无法导出：' + str(detail or code))
        error.node_id = item.get('sourceId') or self.current_item.get('sourceId')
        raise error

    def comp(self, name, width, height, folder):
        return folder.add_comp(name, max(4, math.ceil(width)), max(4, math.ceil(height)),
                               1.0, self.data['duration'], self.data['frameRate'])

    @staticmethod
    def comp_bounds(item):
        x, y, right, bottom = item['x'], item['y'], item['x'] + item['w'], item['y'] + item['h']
        content = item.get('cb')
        if not item.get('clip') and content:
            x, y = min(x, content['x']), min(y, content['y'])
            right, bottom = max(right, content['x'] + content['w']), max(bottom, content['y'] + content['h'])
        # Every precomp uses the export pixel grid. Fractional artwork stays fractional,
        # but entering/leaving an uncollapsed comp must not filter that artwork again.
        left, top = math.floor(x + 1e-6), math.floor(y + 1e-6)
        return {'x': left, 'y': top, 'w': math.ceil(right - 1e-6) - left, 'h': math.ceil(bottom - 1e-6) - top}

    @staticmethod
    def rounded_rect(x, y, width, height, radius):
        r = max(0, min(radius, width / 2, height / 2))
        if not r:
            return Shape([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], closed=True)
        k = 0.5522847498 * r
        return Shape([[x+r,y],[x+width-r,y],[x+width,y+r],[x+width,y+height-r],
                      [x+width-r,y+height],[x+r,y+height],[x,y+height-r],[x,y+r]],
                     [[-k,0],[0,0],[0,-k],[0,0],[k,0],[0,0],[0,k],[0,0]],
                     [[0,0],[k,0],[0,0],[0,k],[0,0],[-k,0],[0,0],[0,-k]], closed=True)

    def set_matte(self, layer, matte, matte_type):
        """Attach a dedicated track matte compatible with both AE 23+ and legacy AE 15–22."""
        matte.move_before(layer)
        if self.ae_major >= 23:
            layer.set_track_matte(matte, matte_type)
        else:
            matte.enabled = False
            layer.track_matte_type = matte_type

    def parent(self, item):
        return next((self.contexts[key] for key in reversed(item.get('path') or [])
                     if key in self.contexts), self.contexts[None])

    def common(self, layer, item):
        layer.name = item.get('name') or 'Layer'
        layer.enabled = not item.get('hidden', False)
        layer.transform.opacity.value = item.get('opacity', 1) * 100
        blend = item.get('blend', 'NORMAL')
        if blend != 'PASS_THROUGH':
            aliases = {'LINEAR_DODGE': 'ADD'}
            mode = getattr(BlendingMode, aliases.get(blend, blend), None)
            if mode is None:
                self.fail('blend', item, '不支持的混合模式 ' + blend)
            else:
                layer.blending_mode = mode
        if item.get('blur') or item.get('fx'):
            self.fail('effects', item, '暂不支持该模糊或图层效果，请标记该层栅格化')

    @staticmethod
    def transform(layer, x=0, y=0):
        layer.transform.anchor_point.value = [0, 0, 0]
        layer.transform.position.value = [x, y, 0]

    @staticmethod
    def center_anchor(layer, rect):
        anchor = [rect['left'] + rect['width'] / 2, rect['top'] + rect['height'] / 2, 0]
        old, position, scale = layer.transform.anchor_point.value, layer.transform.position.value, layer.transform.scale.value
        dx, dy = (anchor[0] - old[0]) * scale[0] / 100, (anchor[1] - old[1]) * scale[1] / 100
        angle = math.radians(layer.transform.rotation.value)
        layer.transform.anchor_point.value = anchor
        layer.transform.position.value = [position[0] + dx * math.cos(angle) - dy * math.sin(angle),
                                          position[1] + dx * math.sin(angle) + dy * math.cos(angle), position[2]]

    @staticmethod
    def shape_rect(item):
        outlined = [paint for paint in item.get('extraPaints') or [] if paint.get('subpaths')]
        if outlined:
            boxes = [Writer.shape_rect(paint) for paint in outlined]
            if item.get('fill') is not None or item.get('gradient') or item.get('stroke') or item.get('strokeGradient'):
                boxes.append(Writer.shape_rect({**item, 'extraPaints': None}))
            left, top = min(b['left'] for b in boxes), min(b['top'] for b in boxes)
            return {'left': left, 'top': top, 'width': max(b['left'] + b['width'] for b in boxes) - left,
                    'height': max(b['top'] + b['height'] for b in boxes) - top}
        primitive = item.get('prim')
        if primitive:
            width = primitive['w'] if primitive['k'] == 'rect' else primitive['rx'] * 2
            height = primitive['h'] if primitive['k'] == 'rect' else primitive['ry'] * 2
            return {'left': primitive['cx'] - width / 2, 'top': primitive['cy'] - height / 2, 'width': width, 'height': height}
        boxes = []
        for sub in item.get('subpaths') or []:
            vertices = sub['verts']
            boxes.extend((x, y, x, y) for x, y in vertices)
            for i in range(len(vertices) if sub['closed'] else max(0, len(vertices) - 1)):
                j = (i + 1) % len(vertices)
                p0, p3 = vertices[i], vertices[j]
                p1 = tuple(p0[k] + sub['outT'][i][k] for k in (0, 1))
                p2 = tuple(p3[k] + sub['inT'][j][k] for k in (0, 1))
                boxes.append(calcCubicBounds(tuple(p0), p1, p2, tuple(p3)))
        left, top = min((b[0] for b in boxes), default=0), min((b[1] for b in boxes), default=0)
        return {'left': left, 'top': top, 'width': max((b[2] for b in boxes), default=0) - left,
                'height': max((b[3] for b in boxes), default=0) - top}

    def geom(self, contents, item):
        primitive = item.get('prim')
        if primitive:
            if primitive['k'] == 'rect':
                p = contents.add_property('ADBE Vector Shape - Rect')
                p['ADBE Vector Rect Size'].value = [primitive['w'], primitive['h']]
                p['ADBE Vector Rect Position'].value = [primitive['cx'], primitive['cy']]
                p['ADBE Vector Rect Roundness'].value = primitive.get('r', 0)
            else:
                p = contents.add_property('ADBE Vector Shape - Ellipse')
                p['ADBE Vector Ellipse Size'].value = [primitive['rx'] * 2, primitive['ry'] * 2]
                p['ADBE Vector Ellipse Position'].value = [primitive['cx'], primitive['cy']]
            return
        for sub in item['subpaths']:
            p = contents.add_property('ADBE Vector Shape - Group')
            p['ADBE Vector Shape'].value = Shape(sub['verts'], sub['inT'], sub['outT'], closed=bool(sub['closed']))

    def paint(self, root, item, kind, color, gradient, opacity=1, width=None, white=False, geometry=None):
        group = root.add_property('ADBE Vector Group')
        group.name = 'Stroke' if kind == 'stroke' else 'Fill'
        contents = group['ADBE Vectors Group']
        self.geom(contents, geometry if geometry is not None else item)
        stroke = kind == 'stroke'
        width = item.get('strokeWidth', 1) if width is None else width
        if stroke and item.get('strokeAlign', 'CENTER') != 'CENTER':
            offset = contents.add_property('ADBE Vector Filter - Offset')
            offset['ADBE Vector Offset Amount'].value = width / 2 * (-1 if item['strokeAlign'] == 'INSIDE' else 1)
        name = 'ADBE Vector Graphic - ' + ('G-' if gradient and not white else '') + ('Stroke' if stroke else 'Fill')
        p = contents.add_property(name)
        p['ADBE Vector Stroke Opacity' if stroke else 'ADBE Vector Fill Opacity'].value = opacity * 100
        if gradient and not white:
            stops = gradient['stops']
            p['ADBE Vector Grad Colors'].value = Gradient(
                [GradientColorStop(s['offset'], 0.5, tuple(s['color'])) for s in stops],
                [GradientAlphaStop(s['offset'], 0.5, s.get('opacity', 1)) for s in stops])
            p['ADBE Vector Grad Type'].value = 2 if gradient.get('type') == 'radial' else 1
            # Match pixel-centre sampling in the source renderer (see setGradAxis in JSX).
            offset = 0.5 if gradient.get('type') == 'linear' else 0
            p['ADBE Vector Grad Start Pt'].value = [coord - offset for coord in gradient['start']]
            p['ADBE Vector Grad End Pt'].value = [coord - offset for coord in gradient['end']]
        else:
            p['ADBE Vector Stroke Color' if stroke else 'ADBE Vector Fill Color'].value = [*(color or [1, 1, 1]), 1]
        if stroke:
            p['ADBE Vector Stroke Width'].value = width
            p['ADBE Vector Stroke Line Cap'].value = {1: 1, 2: 2, 3: 3, 'ROUND': 2, 'SQUARE': 3}.get(item.get('strokeCap'), 1)
            p['ADBE Vector Stroke Line Join'].value = {1: 1, 2: 2, 3: 3, 'ROUND': 2, 'BEVEL': 3}.get(item.get('strokeJoin'), 1)
            if item.get('strokeMiter') is not None:
                p['ADBE Vector Stroke Miter Limit'].value = item['strokeMiter']
            if item.get('strokeDash'):
                self.fail('stroke-dash', item, '暂不支持虚线描边')
        else:
            p['ADBE Vector Fill Rule'].value = (geometry if geometry is not None else item).get('fillRule', 1)

    @staticmethod
    def stroke_style(layer, stroke, fill_opacity=None):
        if not stroke or not stroke.get('width', 0) > 0:
            return 1
        scale = max(1, math.ceil(1 / stroke['width']))
        styles = layer['ADBE Layer Styles']
        style = styles['frameFX/enabled']
        style['frameFX/mode2'].value = 1
        style['frameFX/color'].value = [*stroke['color'], 1]
        style['frameFX/size'].value = stroke['width'] * scale
        style['frameFX/opacity'].value = stroke.get('opacity', 1) * 100
        style['frameFX/style'].value = {'OUTSIDE': 1, 'INSIDE': 2, 'CENTER': 3}.get(stroke.get('align'), 3)
        if fill_opacity is not None:
            styles['ADBE Blend Options Group']['ADBE Adv Blend Group']['ADBE Layer Fill Opacity2'].value = fill_opacity * 100
        # py-aep exposes inert style placeholders; materialize their enable flags
        # after writing leaves, matching an applied native AE Layer Style.
        for group in (style, styles):
            group._tdsb.enabled = True
            group._tdsb.hidden = False
            group._tdsb.synthetic = False
            group.__dict__['enabled'] = True
        return scale

    def scale_stroke_layer(self, layer, scale):
        if scale == 1:
            return layer
        # Native Layer Style Stroke starts at 1 px. Render the editable layer at
        # a larger local size, then scale its precomp down to retain a subpixel border.
        rect = layer.source_rect_at_time(0, False)
        pad = layer['ADBE Layer Styles']['frameFX/enabled']['frameFX/size'].value / scale + 1
        left, top = rect['left'] - pad, rect['top'] - pad
        anchor, position = list(layer.transform.anchor_point.value), list(layer.transform.position.value)
        size, rotation = list(layer.transform.scale.value), layer.transform.rotation.value
        opacity, blend, enabled, name = layer.transform.opacity.value, layer.blending_mode, layer.enabled, layer.name
        parent = layer.containing_comp
        source = self.comp(name + ' 细描边', (rect['width'] + 2 * pad) * scale,
                           (rect['height'] + 2 * pad) * scale, self.precomps)
        inner = layer.copy_to_comp(source)
        inner.transform.anchor_point.value = [left, top, 0]
        inner.transform.position.value = [0, 0, 0]
        inner.transform.scale.value = [100 * scale, 100 * scale, 100]
        inner.transform.rotation.value = 0
        inner.transform.opacity.value = 100
        inner.blending_mode = BlendingMode.NORMAL
        inner.enabled = True
        outer = parent.add(source)
        outer.name = name
        outer.transform.anchor_point.value = [(anchor[0] - left) * scale, (anchor[1] - top) * scale, anchor[2]]
        outer.transform.position.value = position
        outer.transform.scale.value = [size[0] / scale, size[1] / scale, size[2]]
        outer.transform.rotation.value = rotation
        outer.transform.opacity.value = opacity
        outer.blending_mode = blend
        outer.enabled = enabled
        outer.move_before(layer)
        layer.remove()
        self.counts['precomps'] += 1
        return outer

    def shape(self, context, item, white=False):
        # A Layer Style follows the already-matted alpha silhouette in AE. Figma
        # clips the original border instead; keep that border as a path paint.
        if item.get('layerStroke') and item.get('maskId'):
            stroke = item['layerStroke']
            opacity = item.get('layerFillOpacity', 1)
            item = {**item, 'fill': item.get('fill') if opacity else None, 'fillOpacity': opacity,
                    'stroke': stroke['color'], 'strokeWidth': stroke['width'],
                    'strokeOpacity': stroke.get('opacity', 1), 'strokeAlign': stroke.get('align', 'CENTER'),
                    'layerStroke': None}
        layer = context['comp'].add_shape()
        self.common(layer, item)
        # AE 26 ignores py-aep 0.19's nonzero parametric Rect/Ellipse Position.
        # A layer position reads correctly. Keep each primitive centered locally and
        # translate its gradient handles into that same space (verified in real AE).
        primitive = item.get('prim')
        cx, cy = (primitive['cx'], primitive['cy']) if primitive else (0, 0)
        if primitive:
            item = copy.deepcopy(item)
            item['prim']['cx'] = item['prim']['cy'] = 0
            paints = [item.get('gradient'), item.get('strokeGradient')]
            paints.extend(p.get('gradient') for p in item.get('extraPaints') or [])
            for gradient in paints:
                if gradient:
                    gradient['start'] = [gradient['start'][0] - cx, gradient['start'][1] - cy]
                    gradient['end'] = [gradient['end'][0] - cx, gradient['end'][1] - cy]
            for paint in item.get('extraPaints') or []:
                for sub in paint.get('subpaths') or []:
                    sub['verts'] = [[x - cx, y - cy] for x, y in sub['verts']]
        self.transform(layer, cx - context['x'], cy - context['y'])
        root = layer['ADBE Root Vectors Group']
        if white:
            self.paint(root, item, 'fill', [1, 1, 1], None)
            self.center_anchor(layer, self.shape_rect(item))
            return layer
        # AE draws the first Contents group on top. The shared model lists extra
        # paints bottom-first and tags the ones below the main fill.
        extra_paints = item.get('extraPaints') or []
        for paint in reversed(extra_paints):
            if not paint.get('under'):
                self.paint(root, item, paint['kind'], paint.get('color'), paint.get('gradient'),
                           paint.get('opacity', 1), paint.get('width'), geometry=paint if paint.get('subpaths') else None)
        if (item.get('stroke') is not None or item.get('strokeGradient')) and item.get('strokeWidth', 1) > 0:
            self.paint(root, item, 'stroke', item.get('stroke'), item.get('strokeGradient'), item.get('strokeOpacity', 1))
        if item.get('fill') is not None or item.get('gradient'):
            self.paint(root, item, 'fill', item.get('fill'), item.get('gradient'), item.get('fillOpacity', 1))
        for paint in reversed(extra_paints):
            if paint.get('under'):
                self.paint(root, item, paint['kind'], paint.get('color'), paint.get('gradient'),
                           paint.get('opacity', 1))
        stroke_scale = self.stroke_style(layer, item.get('layerStroke'), item.get('layerFillOpacity'))
        self.center_anchor(layer, self.shape_rect(item))
        layer = self.scale_stroke_layer(layer, stroke_scale)
        self.counts['shapes'] += 1
        return layer

    @lru_cache(maxsize=128)
    def font(self, family, style):
        requested = resolve_font_exact(family)
        if requested is None:
            self.fail('font-substitution', {}, '找不到字体 ' + family)
        bold = bool(re.search('bold|heavy|black', style, re.I))
        italic = bool(re.search('italic|oblique', style, re.I))
        face = resolve_postscript(family.replace(' ', '') + '-' + style.replace(' ', '')) or resolve_font_exact(family + ' ' + style) or resolve_font(
            family, bold=bold, italic=italic)
        if face is None:
            raise ValueError('找不到字体：' + family + ' ' + style)
        with TTFont(str(face[0]), fontNumber=face[1], lazy=True) as font:
            actual_style = font['name'].getDebugName(17) or font['name'].getDebugName(2)
            if actual_style and actual_style.lower().replace(' ', '') != style.lower().replace(' ', ''):
                self.fail('font-style', {}, '找不到字体 ' + family + ' 的样式 ' + style)
            return font['name'].getDebugName(6)

    def text_style(self, doc, style):
        family, variant = style.get('family', 'Arial'), style.get('style', 'Regular')
        if resolve_font_exact(family) is None:
            self.fail('font-substitution', style, '找不到字体 ' + family)
        font = self.font(family, variant)
        doc.font = font
        doc.font_size = style.get('fontSize', 16)
        doc.apply_fill = True
        doc.fill_color = style.get('color') or [0, 0, 0]
        doc.tracking = round(style.get('tracking', 0))
        if style.get('leading') is not None:
            doc.auto_leading = False
            doc.leading = style['leading']
        return font

    def apply_cjk_font(self, doc, text, start, font, style):
        cjk = set(CJK_GLYPHS.findall(text))
        if not cjk:
            return
        cmap = font_cmap(font)
        missing = {char for char in cjk if cmap.get(ord(char), '.notdef') == '.notdef'}
        if not missing:
            return
        weight = 'regular'
        if re.search('bold|heavy|black', style, re.I):
            weight = 'bold'
        elif re.search('light|thin', style, re.I):
            weight = 'light'
        for candidate in CJK_FONTS[weight]:
            cmap = font_cmap(candidate)
            if all(cmap.get(ord(char), '.notdef') != '.notdef' for char in missing):
                break
        else:
            self.fail('font-glyph', self.current_item, '字体 ' + font + ' 缺少中文字形，请换用支持中文的字体')

        # AE indexes text ranges in UTF-16 units. Keep the original style on both sides of each span.
        italic = bool(re.search('italic|oblique', style, re.I))
        for substitute, group in groupby(text, key=missing.__contains__):
            end = start + len(''.join(group).encode('utf-16-le')) // 2
            if substitute:
                span = doc.character_range(start, end)
                span.font = candidate
                if italic:
                    span.faux_italic = True
            start = end

    def text_fill_opacity(self, layer, segments):
        start = 0
        for segment in segments:
            selector_text = re.sub(r'[\r\n\u0003\u2028\u2029\u000b\u000c\u0085]', '', segment['characters'])
            end = start + len(selector_text.encode('utf-16-le')) // 2
            opacity = segment.get('opacity', 1)
            if end > start and opacity < 1:
                animator = layer['ADBE Text Properties']['ADBE Text Animators'].add_property('ADBE Text Animator')
                animator.name = 'Figma fill opacity'
                animator['ADBE Text Animator Properties'].add_property('ADBE Text Fill Opacity').value = opacity * 100
                selector = animator['ADBE Text Selectors'].add_property('ADBE Text Selector')
                advanced = selector['ADBE Text Range Advanced']
                advanced['ADBE Text Range Units'].value = 2
                advanced['ADBE Text Selector Smoothness'].value = 0
                selector['ADBE Text Index Start'].value = start
                selector['ADBE Text Index End'].value = end
            start = end

    def text(self, context, item):
        segments = item.get('segs') or []
        chars = ''.join(s['characters'] for s in segments) if segments else item.get('characters', '')
        if not chars:
            return None
        text_skew = self.text_skew_matrix(item)
        if text_skew:
            return self.skewed_text(context, item, segments, chars, text_skew)
        layer = context['comp'].add_box_text([item['w'], item['h']], chars) if item.get('box') else context['comp'].add_text(chars)
        # AE text always rasterizes continuously. py-aep 0.19's text factory omits this
        # read-only flag, making AE report the entire comp as the text's source rectangle.
        layer._ldta.collapse_transformation = True
        self.common(layer, item)
        prop = layer['ADBE Text Properties']['ADBE Text Document']
        doc = prop.value
        base_font = self.text_style(doc, segments[0] if segments else item)
        doc.justification = {'LEFT': ParagraphJustification.LEFT_JUSTIFY, 'CENTER': ParagraphJustification.CENTER_JUSTIFY,
                             'RIGHT': ParagraphJustification.RIGHT_JUSTIFY}.get(item.get('align'), ParagraphJustification.LEFT_JUSTIFY)
        if item.get('paragraphSpacing') is not None:
            doc.space_after = item['paragraphSpacing']
        if item.get('paragraphIndent') is not None:
            doc.first_line_indent = item['paragraphIndent']
        doc.apply_stroke = False
        start = 0
        for segment in segments or [item]:
            text = segment['characters']
            end = start + len(text.encode('utf-16-le')) // 2
            if end > start:
                font = self.text_style(doc.character_range(start, end), segment) if segments else base_font
                self.apply_cjk_font(doc, text, start, font, segment.get('style', 'Regular'))
            start = end
        prop.value = doc
        self.transform(layer)
        box = item.get('ink') or item
        try:
            rect = layer.source_rect_at_time(0, False)
            x = box['x'] - rect['left']
            if item.get('align') == 'CENTER':
                x += (box['w'] - rect['width']) / 2
            elif item.get('align') == 'RIGHT':
                x += box['w'] - rect['width']
            y = box['y'] + box['h'] / 2 - rect['top'] - rect['height'] / 2
            if item.get('rotation'):
                layer.transform.anchor_point.value = [rect['left'] + rect['width'] / 2, rect['top'] + rect['height'] / 2, 0]
                x, y = box['x'] + box['w'] / 2, box['y'] + box['h'] / 2
        except NotImplementedError as error:
            self.fail('text-metrics', item, '无法计算文字排版：' + str(error))
        layer.transform.position.value = [x - context['x'], y - context['y'], 0]
        layer.transform.rotation.value = item.get('rotation', 0)
        self.center_anchor(layer, rect)
        # Alpha does not change glyph geometry. Measure before adding text animators,
        # which the library's text-metrics implementation does not model.
        fills = segments or [{'characters': chars, 'opacity': item.get('fillOpacity', 1)}]
        fill_opacity = fills[0].get('opacity', 1)
        if item.get('stroke') and all(s.get('opacity', 1) == fill_opacity for s in fills):
            stroke_scale = self.stroke_style(layer, item['stroke'], fill_opacity)
        else:
            self.text_fill_opacity(layer, fills)
            stroke_scale = self.stroke_style(layer, item.get('stroke'))
        self.counts['texts'] += 1
        layer = self.scale_stroke_layer(layer, stroke_scale)
        if item.get('grad'):
            g = item['grad']
            p0 = g.get('p0') or [item['x'] + g['h0']['x'] * item['w'], item['y'] + g['h0']['y'] * item['h']]
            p1 = g.get('p1') or [item['x'] + g['h1']['x'] * item['w'], item['y'] + g['h1']['y'] * item['h']]
            gradient = {**g, 'start': p0, 'end': p1}
            fill = self.shape(context, {'name': layer.name + ' gradient', 'subpaths': [],
                'prim': {'k': 'rect', 'cx': item['x'] + item['w'] / 2, 'cy': item['y'] + item['h'] / 2,
                         'w': item['w'] + 16, 'h': item['h'] + 16}, 'gradient': gradient, 'fillOpacity': g.get('opacity', 1),
                'opacity': item.get('opacity', 1), 'blend': item.get('blend', 'NORMAL'), 'hidden': item.get('hidden', False)})
            layer.transform.opacity.value = 100
            self.set_matte(fill, layer, TrackMatteType.ALPHA)
            self.counts['mattes'] += 1
            return fill
        return layer

    def skewed_text(self, context, item, segments, chars, text_skew):
        # Put the unskewed, upright editable TextLayer inside its own tight precomp, then skew
        # the outer precomp layer via an outer Null parent — matching skewed images.
        lw = item.get('lw') or item['w']
        lh = item.get('lh') or item['h']
        inner_name = item['name'] if item.get('singleLayer') else item['name'] + ' 原文字'
        inner_comp = self.comp(inner_name, max(4, math.ceil(lw)), max(4, math.ceil(lh)), self.precomps)
        if item.get('singleLayer'):
            inner_comp.label = Label.YELLOW
        inner = inner_comp.add_box_text([lw, lh], chars) if item.get('box') else inner_comp.add_text(chars)
        inner._ldta.collapse_transformation = True
        inner.name = item.get('name') or 'Text'
        inner.enabled = True
        inner.transform.opacity.value = 100
        prop = inner['ADBE Text Properties']['ADBE Text Document']
        doc = prop.value
        base_font = self.text_style(doc, segments[0] if segments else item)
        doc.justification = {'LEFT': ParagraphJustification.LEFT_JUSTIFY, 'CENTER': ParagraphJustification.CENTER_JUSTIFY,
                             'RIGHT': ParagraphJustification.RIGHT_JUSTIFY}.get(item.get('align'), ParagraphJustification.LEFT_JUSTIFY)
        if item.get('paragraphSpacing') is not None:
            doc.space_after = item['paragraphSpacing']
        if item.get('paragraphIndent') is not None:
            doc.first_line_indent = item['paragraphIndent']
        doc.apply_stroke = False
        start = 0
        for segment in segments or [item]:
            text = segment['characters']
            end = start + len(text.encode('utf-16-le')) // 2
            if end > start:
                font = self.text_style(doc.character_range(start, end), segment) if segments else base_font
                self.apply_cjk_font(doc, text, start, font, segment.get('style', 'Regular'))
            start = end
        prop.value = doc
        self.transform(inner)
        try:
            rect = inner.source_rect_at_time(0, False)
        except NotImplementedError as error:
            self.fail('text-metrics', item, '无法计算文字排版：' + str(error))
        stroke = item.get('stroke')
        pad = (math.ceil(stroke.get('width', 0)) + 2) if (stroke and stroke.get('width', 0) > 0) else 0
        inner_w = max(4, math.ceil(max(lw, rect['width']) + pad * 2))
        inner_h = max(4, math.ceil(max(lh, rect['height']) + pad * 2))
        inner_comp.width = inner_w
        inner_comp.height = inner_h
        icx, icy = inner_w / 2, inner_h / 2
        inner.transform.anchor_point.value = [rect['left'] + rect['width'] / 2, rect['top'] + rect['height'] / 2, 0]
        inner.transform.position.value = [icx, icy, 0]
        inner.transform.scale.value = [100, 100, 100]
        inner.transform.rotation.value = 0
        fills = segments or [{'characters': chars, 'opacity': item.get('fillOpacity', 1)}]
        fill_opacity = fills[0].get('opacity', 1)
        if stroke and all(s.get('opacity', 1) == fill_opacity for s in fills):
            stroke_scale = self.stroke_style(inner, stroke, fill_opacity)
        else:
            self.text_fill_opacity(inner, fills)
            stroke_scale = self.stroke_style(inner, stroke)
        inner = self.scale_stroke_layer(inner, stroke_scale)
        if item.get('grad'):
            g = item['grad']
            bx, by = icx - lw / 2, icy - lh / 2
            p0 = [bx + g['h0']['x'] * lw, by + g['h0']['y'] * lh]
            p1 = [bx + g['h1']['x'] * lw, by + g['h1']['y'] * lh]
            gradient = {**g, 'start': p0, 'end': p1}
            fill = self.shape({'comp': inner_comp, 'x': 0, 'y': 0}, {'name': inner.name + ' gradient', 'subpaths': [],
                'prim': {'k': 'rect', 'cx': icx, 'cy': icy, 'w': inner_w + 16, 'h': inner_h + 16},
                'gradient': gradient, 'fillOpacity': g.get('opacity', 1),
                'opacity': 1, 'blend': 'NORMAL', 'hidden': False})
            self.set_matte(fill, inner, TrackMatteType.ALPHA)
            self.counts['mattes'] += 1
        outer = context['comp'].add(inner_comp)
        self.common(outer, item)
        if item.get('singleLayer'):
            outer.label = Label.YELLOW
        outer.collapse_transformation = not item.get('grad') and not stroke
        box = item.get('ink') or item
        outer.transform.anchor_point.value = [icx, icy, 0]
        self.attach_skew_null(context['comp'], outer,
                              box['x'] + box['w'] / 2 - context['x'],
                              box['y'] + box['h'] / 2 - context['y'],
                              text_skew[0], text_skew[1], text_skew[2], text_skew[3], item)
        self.counts['texts'] += 1
        self.counts['precomps'] += 1
        return outer

    def outer_grade_container(self, item):
        """The single-layer precomp wrapping this element, when the export made one."""
        path = item.get('path') or []
        if not path:
            return None
        last = path[-1]
        for container in self.data.get('containers') or []:
            if container.get('id') == last and container.get('singleLayer'):
                return last
        return None

    def queue_grade(self, layer, item):
        """Put Figma 调色 on the element's outer precomp layer (or on the layer itself).

        The precomp layer comes from the container table; z-order can create it after
        the picture, so the request is applied once every layer exists.
        """
        filters = item.get('imageFilters')
        if not filters:
            return
        container_id = self.outer_grade_container(item)
        if container_id is None:
            from figma_grade import add as add_figma_grade
            add_figma_grade(layer, filters)
            return
        self.grade_requests.append((container_id, filters, layer, item))

    def apply_grade_requests(self):
        from figma_grade import add as add_figma_grade
        for container_id, filters, fallback, item in self.grade_requests:
            layer = self.container_layers.get(container_id) or fallback
            try:
                add_figma_grade(layer, filters)
            except Exception as error:
                self.fail('image-grade', item, '图片调色效果写入失败：' + str(error))
        self.grade_requests = []

    @staticmethod
    def matrix_has_skew(matrix):
        if not matrix or len(matrix) < 4:
            return False
        a, b, c, d = matrix[0], matrix[1], matrix[2], matrix[3]
        len1, len2 = math.hypot(a, b), math.hypot(c, d)
        return not (len1 > 0 and len2 > 0) or abs(a * c + b * d) > 1e-5 * len1 * len2

    @classmethod
    def text_skew_matrix(cls, item):
        nm = item.get('nodeMatrix')
        if nm and len(nm) >= 4 and cls.matrix_has_skew(nm):
            return [nm[0], nm[1], nm[2], nm[3]]
        skew_x = item.get('skewX')
        if skew_x:
            rad = math.radians(item.get('rotation', 0))
            cs, sn = math.cos(rad), math.sin(rad)
            k = math.tan(math.radians(skew_x))
            return [cs, sn, cs * k - sn, sn * k + cs]
        return None

    @staticmethod
    def decompose_affine(a, b, c, d):
        e, f = (a + d) / 2, (a - d) / 2
        g, h = (b + c) / 2, (b - c) / 2
        q, r = math.hypot(e, h), math.hypot(f, g)
        sx, sy = q + r, q - r
        a1, a2 = math.atan2(h, e), math.atan2(g, f)
        return sx, sy, math.degrees((a1 + a2) / 2), math.degrees((a1 - a2) / 2)

    def attach_skew_null(self, comp, layer, pos_x, pos_y, a, b, c, d, item, scale_div=1.0):
        len1, len2 = math.hypot(a, b), math.hypot(c, d)
        det = a * d - b * c
        if not (len1 > 1e-8 and len2 > 1e-8) or abs(det) <= 1e-8 * len1 * len2:
            self.fail('image-transform', item, '变形无效（零面积），无法导出')
        sx, sy, rot_outer, rot_inner = self.decompose_affine(a, b, c, d)
        skew_null = comp.add_null()
        skew_null.name = layer.name + ' 倾斜'
        skew_null.enabled = False
        skew_null.transform.anchor_point.value = [0, 0, 0]
        skew_null.transform.position.value = [pos_x, pos_y, 0]
        skew_null.transform.scale.value = [(sx / scale_div) * 100, (sy / scale_div) * 100, 100]
        skew_null.transform.rotation.value = rot_outer
        skew_null.move_before(layer)
        layer.parent = skew_null
        layer.transform.position.value = [0, 0, 0]
        layer.transform.scale.value = [100, 100, 100]
        layer.transform.rotation.value = rot_inner
        return skew_null

    @staticmethod
    def is_redundant_matte(item, nw, nh):
        matte = item.get('matte')
        if not matte or matte.get('kind', 'rect') != 'rect' or matte.get('r') or item.get('rasterScale'):
            return False
        radii = matte.get('radii')
        if radii and any(v for v in radii):
            return False
        width, height = item.get('cw', item['w']), item.get('ch', item['h'])
        if not (nw > 0 and nh > 0 and width > 0 and height > 0):
            return False
        if item.get('nodeMatrix') and not item.get('imageMatrix'):
            if item.get('scaleMode') == 'FIT':
                return True
            if item.get('scaleMode') == 'FILL':
                sc = max(width / nw, height / nh)
                dx, dy = abs(nw * sc - width), abs(nh * sc - height)
                return dx <= 1.0 and dy <= 1.0 and dx / width <= 0.02 and dy / height <= 0.02
            return False
        if item.get('imageMatrix'):
            nm = item.get('nodeMatrix')
            if not nm:
                rad = math.radians(item.get('rotation', 0))
                cs, sn = math.cos(rad), math.sin(rad)
                sy = -1 if item.get('flipY') else 1
                cx, cy = item.get('cx', item['x'] + width / 2), item.get('cy', item['y'] + height / 2)
                nm = [cs, sn, -sn * sy, cs * sy, cx - (cs * width - sn * sy * height) / 2, cy - (sn * width + cs * sy * height) / 2]
            det = nm[0] * nm[3] - nm[1] * nm[2]
            if not det:
                return False
            tol = min(0.5, 0.01 * min(width, height))
            im_m = item['imageMatrix']
            for px, py in ((im_m[4], im_m[5]), (im_m[4] + im_m[0], im_m[5] + im_m[1]),
                           (im_m[4] + im_m[2], im_m[5] + im_m[3]), (im_m[4] + im_m[0] + im_m[2], im_m[5] + im_m[1] + im_m[3])):
                dx, dy = px - nm[4], py - nm[5]
                lx = (nm[3] * dx - nm[2] * dy) / det
                ly = (-nm[1] * dx + nm[0] * dy) / det
                if lx < -tol or ly < -tol or lx > width + tol or ly > height + tol:
                    return False
            return True
        return False

    @staticmethod
    def matte_subpath(matte, width, height, matrix):
        k = 0.5522847498307936
        if matte.get('kind') == 'ellipse':
            rx, ry = width / 2, height / 2
            kx, ky = rx * k, ry * k
            verts = [[rx, 0], [width, ry], [rx, height], [0, ry]]
            in_t = [[-kx, 0], [0, -ky], [kx, 0], [0, ky]]
            out_t = [[kx, 0], [0, ky], [-kx, 0], [0, -ky]]
        else:
            radii = matte.get('radii')
            if radii and len(radii) == 4:
                tl, tr, br, bl = [max(0.0, float(v or 0)) for v in radii]
            else:
                r = max(0.0, float(matte.get('r') or 0))
                tl = tr = br = bl = r
            scale = min(1.0,
                        width / (tl + tr) if tl + tr > 0 else 1.0,
                        width / (bl + br) if bl + br > 0 else 1.0,
                        height / (tl + bl) if tl + bl > 0 else 1.0,
                        height / (tr + br) if tr + br > 0 else 1.0)
            tl, tr, br, bl = tl * scale, tr * scale, br * scale, bl * scale
            if tl == tr == br == bl == 0:
                verts = [[0, 0], [width, 0], [width, height], [0, height]]
                in_t = [[0, 0]] * 4
                out_t = [[0, 0]] * 4
            else:
                verts, in_t, out_t = [], [], []
                def corner(p1, out1, p2, in2):
                    verts.append(p1); in_t.append([0, 0]); out_t.append(out1)
                    if p2 != p1:
                        verts.append(p2); in_t.append(in2); out_t.append([0, 0])
                corner([width - tr, 0], [tr * k, 0], [width, tr], [0, -tr * k])
                corner([width, height - br], [0, br * k], [width - br, height], [br * k, 0])
                corner([bl, height], [-bl * k, 0], [0, height - bl], [0, bl * k])
                corner([0, tl], [0, -tl * k], [tl, 0], [-tl * k, 0])
        na, nb, nc, nd, ntx, nty = matrix
        return {
            'verts': [[na * x + nc * y + ntx, nb * x + nd * y + nty] for x, y in verts],
            'inT': [[na * x + nc * y, nb * x + nd * y] for x, y in in_t],
            'outT': [[na * x + nc * y, nb * x + nd * y] for x, y in out_t],
            'closed': True,
        }

    def import_image_source(self, item, index):
        ext = item.get('ext', 'png').lower()
        if ext not in ('png', 'jpg', 'jpeg', 'gif', 'webp'):
            raise ValueError('不支持的图片格式：' + ext)
        asset = self.output / 'Assets' / f'{index:04d}.{ext}'
        asset.parent.mkdir(exist_ok=True)
        asset.write_bytes(base64.b64decode(item['data'], validate=True))
        footage = self.project.import_file(ImportOptions(str(asset)))
        footage.parent_folder = self.assets
        source = footage
        if item.get('imageFilters') and not self.grade_effect:
            from image_grade import build_grade
            source = build_grade(self.precomps, footage, item['imageFilters'], item['gradeId'],
                                 Path(self.data['gradeTables']), self.data['duration'], self.data['frameRate'])
        return footage, source

    def image(self, context, item, index):
        filters = item.get('imageFilters')
        # Skewed node without custom CROP: keep upright image (+ upright matte only if needed)
        # inside a precomp, and apply native Transform Skew + Scale + Rotation on the outer layer.
        if item.get('nodeMatrix') and len(item['nodeMatrix']) == 6 and not item.get('imageMatrix') and not item.get('rasterScale'):
            return self.skewed_node_image(context, item, index)
        wrap_crop = item.get('matte') and (filters or item.get('maskId') or item.get('maskSource'))
        if not wrap_crop:
            return self.image_layer(context, item, index)
        crop_comp = self.comp(item['name'] + ' crop', context['comp'].width, context['comp'].height, self.precomps)
        inner = self.image_layer({**context, 'comp': crop_comp}, {**item, 'blend': 'NORMAL', 'hidden': False}, index, grade=False)
        if filters and not self.grade_effect:
            from image_grade import bind_grade_controls, publish_inputs
            publish_inputs(crop_comp, inner)
        layer = context['comp'].add(crop_comp)
        if filters:
            if self.grade_effect:
                self.queue_grade(layer, item)
            else:
                from image_grade import bind_grade_controls
                bind_grade_controls(layer, filters)
        self.transform(layer)
        self.common(layer, {**item, 'opacity': 1})
        self.counts['precomps'] += 1
        return layer

    def skewed_node_image(self, context, item, index):
        footage, source = self.import_image_source(item, index)
        nw, nh = footage.width, footage.height
        width, height = item.get('cw', item['w']), item.get('ch', item['h'])
        nm = item['nodeMatrix']
        inner_w = max(4, math.ceil(width))
        inner_h = max(4, math.ceil(height))
        icx, icy = inner_w / 2, inner_h / 2
        inner_name = item['name'] if item.get('singleLayer') else item['name'] + ' 原图'
        inner_comp = self.comp(inner_name, inner_w, inner_h, self.precomps)
        if item.get('singleLayer'):
            inner_comp.label = Label.YELLOW
        inner = inner_comp.add(source)
        inner.name = item.get('name') or 'Image'
        filters = item.get('imageFilters')
        if filters and not self.grade_effect:
            from image_grade import bind_grade_controls, publish_inputs
            bind_grade_controls(inner, filters)
            publish_inputs(inner_comp, inner)
        scales = [width / nw, height / nh]
        sc = min(scales) if item.get('scaleMode') == 'FIT' else max(scales)
        inner.transform.anchor_point.value = [source.width / 2, source.height / 2, 0]
        inner.transform.position.value = [icx, icy, 0]
        inner.transform.scale.value = [sc * 100, sc * 100, 100]
        inner.transform.rotation.value = 0
        if item.get('matte') and not self.is_redundant_matte(item, nw, nh):
            matte = item['matte']
            primitive = {'k': matte.get('kind', 'rect'), 'cx': 0, 'cy': 0, 'w': width, 'h': height,
                         'r': matte.get('r', 0), 'rx': width / 2, 'ry': height / 2}
            mask = self.shape({'comp': inner_comp, 'x': 0, 'y': 0},
                              {'name': inner.name + ' matte', 'prim': primitive, 'subpaths': []}, white=True)
            mask.transform.position.value = [icx, icy, 0]
            mask.transform.rotation.value = 0
            self.set_matte(inner, mask, TrackMatteType.ALPHA)
            self.counts['mattes'] += 1
        layer = context['comp'].add(inner_comp)
        if item.get('singleLayer'):
            layer.label = Label.YELLOW
        self.common(layer, item)
        node_cx = nm[4] + (nm[0] * width + nm[2] * height) / 2
        node_cy = nm[5] + (nm[1] * width + nm[3] * height) / 2
        layer.transform.anchor_point.value = [icx, icy, 0]
        self.attach_skew_null(context['comp'], layer, node_cx - context['x'], node_cy - context['y'],
                              nm[0], nm[1], nm[2], nm[3], item)
        if filters:
            if self.grade_effect:
                self.queue_grade(layer, item)
            else:
                from image_grade import bind_grade_controls
                bind_grade_controls(layer, filters)
        self.counts['images'] += 1
        self.counts['precomps'] += 1
        return layer

    def image_layer(self, context, item, index, grade=True):
        footage, source = self.import_image_source(item, index)
        nw, nh = footage.width, footage.height
        width, height = item.get('cw', item['w']), item.get('ch', item['h'])
        scales = [width / nw, height / nh]
        scale = 1 / item['rasterScale'] if item.get('rasterScale') else min(scales) if item.get('scaleMode') == 'FIT' else max(scales)
        cx, cy = item.get('cx', item['x'] + item['w'] / 2), item.get('cy', item['y'] + item['h'] / 2)
        filters = item.get('imageFilters')
        if item.get('imageMatrix') and self.matrix_has_skew(item['imageMatrix']):
            m = item['imageMatrix']
            a, b, c, d, e, f = m[0] / nw, m[1] / nw, m[2] / nh, m[3] / nh, m[4], m[5]
            inner_scale = min(1.0, 4096.0 / max(nw, nh, 1.0))
            inner_w = max(4, math.ceil(nw * inner_scale))
            inner_h = max(4, math.ceil(nh * inner_scale))
            icx, icy = inner_w / 2, inner_h / 2
            inner_comp = self.comp(item['name'] + ' 原图', inner_w, inner_h, self.precomps)
            inner = inner_comp.add(source)
            inner.name = item.get('name') or 'Image'
            inner.transform.anchor_point.value = [source.width / 2, source.height / 2, 0]
            inner.transform.position.value = [icx, icy, 0]
            inner.transform.scale.value = [inner_scale * 100, inner_scale * 100, 100]
            inner.transform.rotation.value = 0
            if filters and not self.grade_effect:
                from image_grade import bind_grade_controls, publish_inputs
                bind_grade_controls(inner, filters)
                publish_inputs(inner_comp, inner)
            layer = context['comp'].add(inner_comp)
            if filters and not self.grade_effect:
                from image_grade import bind_grade_controls
                bind_grade_controls(layer, filters)
            self.common(layer, item)
            layer.transform.anchor_point.value = [icx, icy, 0]
            self.attach_skew_null(context['comp'], layer,
                                  e + (a * nw + c * nh) / 2 - context['x'],
                                  f + (b * nw + d * nh) / 2 - context['y'],
                                  a, b, c, d, item, scale_div=inner_scale)
            self.counts['precomps'] += 1
        else:
            layer = context['comp'].add(source)
            if filters and not self.grade_effect:
                from image_grade import bind_grade_controls
                bind_grade_controls(layer, filters)
            self.common(layer, item)
            layer.transform.anchor_point.value = [source.width / 2, source.height / 2, 0]
            layer.transform.position.value = [cx - context['x'], cy - context['y'], 0]
            layer.transform.scale.value = [scale * 100, (-scale if item.get('flipY') else scale) * 100, 100]
            layer.transform.rotation.value = item.get('rotation', 0)
            if item.get('imageMatrix'):
                m = item['imageMatrix']
                a, b, c, d = m[0] / nw, m[1] / nw, m[2] / nh, m[3] / nh
                len1, len2 = math.hypot(a, b), math.hypot(c, d)
                det = a * d - b * c
                if not (len1 > 1e-8 and len2 > 1e-8) or abs(det) <= 1e-8 * len1 * len2:
                    self.fail('image-transform', item, '图片变形无效（零面积），无法导出')
                sx = len1
                sy = det / sx
                layer.transform.scale.value = [sx * 100, sy * 100, 100]
                layer.transform.rotation.value = math.degrees(math.atan2(b, a))
                layer.transform.position.value = [m[4] + (m[0] + m[2]) / 2 - context['x'],
                                                   m[5] + (m[1] + m[3]) / 2 - context['y'], 0]
        if item.get('reference'):
            layer.enabled = False
            layer.guide_layer = True
        if item.get('shadowBase'):
            self.fail('shadow-image', item, '投影图片未完成处理')
        if item.get('matte') and not self.is_redundant_matte(item, nw, nh):
            matte = item['matte']
            if item.get('nodeMatrix') and len(item['nodeMatrix']) == 6:
                subpath = self.matte_subpath(matte, width, height, item['nodeMatrix'])
                mask = self.shape(context, {'name': layer.name + ' matte', 'prim': None, 'subpaths': [subpath]}, white=True)
            else:
                primitive = {'k': matte.get('kind', 'rect'), 'cx': 0, 'cy': 0, 'w': width, 'h': height,
                             'r': matte.get('r', 0), 'rx': width / 2, 'ry': height / 2}
                mask = self.shape(context, {'name': layer.name + ' matte', 'prim': primitive, 'subpaths': []}, white=True)
                mask.transform.position.value = [cx - context['x'], cy - context['y'], 0]
                mask.transform.rotation.value = item.get('rotation', 0)
                if item.get('flipY'):
                    mask.transform.scale.value = [100, -100, 100]
            self.set_matte(layer, mask, TrackMatteType.ALPHA)
            self.counts['mattes'] += 1
        if grade and self.grade_effect and not item.get('reference'):
            self.queue_grade(layer, item)
        self.counts['images'] += 1
        return layer

    def apply_mask(self, context, layer, item):
        if not layer or not item.get('maskId'):
            return
        if layer.track_matte_layer is not None:
            self.fail('combined-matte', item, '暂不支持该组合遮罩，请标记相关图层栅格化')
        image_mask = self.image_mask_defs.get(item['maskId'])
        if image_mask:
            mask_item, index = image_mask
            matte = self.image(context, mask_item, index)
            matte.name = mask_item['name']
            self.set_matte(layer, matte, TrackMatteType.LUMA if mask_item.get('maskType') == 'LUMINANCE' else TrackMatteType.ALPHA)
            self.counts['mattes'] += 1
            return
        definitions = self.mask_defs.get(item['maskId'], [])
        if not definitions:
            self.fail('missing-mask', item, '缺少 Figma 蒙版：' + item['maskId'])
        matte = context['comp'].add_shape()
        self.transform(matte, -context['x'], -context['y'])
        matte.name = layer.name + ' Figma matte'
        root = matte['ADBE Root Vectors Group']
        luma = definitions[0].get('maskType') == 'LUMINANCE'
        for definition in definitions:
            definition = {**definition, 'prim': None}  # Multiple mask regions share global paths.
            self.paint(root, definition, 'fill', definition.get('fill') if luma else [1, 1, 1],
                       definition.get('gradient') if luma else None, definition.get('fillOpacity', 1))
        matte.transform.opacity.value = definitions[0].get('opacity', 1) * 100
        self.center_anchor(matte, self.shape_rect({'subpaths': [sub for definition in definitions for sub in definition['subpaths']]}))
        self.set_matte(layer, matte, TrackMatteType.LUMA if luma else TrackMatteType.ALPHA)
        self.counts['mattes'] += 1

    def write(self):
        entries = []
        containers = sorted(self.data['containers'], key=lambda c: len(c.get('path') or []))
        for container in containers:
            bounds = self.comp_bounds(container)
            comp = self.comp(container['name'], bounds['w'], bounds['h'], self.precomps)
            if container.get('singleLayer'):
                comp.label = Label.YELLOW
            self.contexts[container['id']] = {'comp': comp, 'x': bounds['x'], 'y': bounds['y']}
            entries.append((container.get('z', 0), 'container', container, 0))
        for shape in self.data['shapes']:
            if shape.get('maskSource'):
                self.mask_defs.setdefault(shape['maskSource'], []).append(shape)
            else:
                entries.append((shape.get('z', 0), 'shape', shape, 0))
        entries.extend((t.get('z', 0), 'text', t, 0) for t in self.data['texts'])
        for i, image in enumerate(self.data['images']):
            if image.get('maskSource'):
                self.image_mask_defs[image['maskSource']] = (image, i)
            else:
                entries.append((image.get('z', 0), 'image', image, i))
        for _, kind, item, index in sorted(entries, key=lambda entry: entry[0]):
            self.current_layer = item.get('name', '')
            self.current_item = item
            context = self.contexts[None] if item.get('reference') else self.parent(item)
            if kind == 'container':
                child = self.contexts[item['id']]
                layer = context['comp'].add(child['comp'])
                self.common(layer, item)
                if item.get('singleLayer'):
                    layer.label = Label.YELLOW
                layer.collapse_transformation = item.get('collapseForBlends', False)
                self.transform(layer, child['x'] - context['x'], child['y'] - context['y'])
                self.center_anchor(layer, layer.source_rect_at_time(0, False))
                self.container_layers[item['id']] = layer
                comp_clips = (not layer.collapse_transformation and not item.get('r') and not any(item.get('radii') or [])
                              and item['x'] == child['x'] and item['y'] == child['y']
                              and item['w'] == child['comp'].width and item['h'] == child['comp'].height)
                if item.get('clip') and not comp_clips:
                    mask = layer['ADBE Mask Parade'].add_property('ADBE Mask Atom')
                    mask.name = 'Clip content'
                    mask.mask_mode = MaskMode.ADD
                    mask['ADBE Mask Shape'].value = self.rounded_rect(
                        item['x'] - child['x'], item['y'] - child['y'], item['w'], item['h'], item.get('r', 0))
                self.counts['precomps'] += 1
            elif kind == 'shape':
                layer = self.shape(context, item)
            elif kind == 'text':
                layer = self.text(context, item)
            else:
                layer = self.image(context, item, index)
            self.apply_mask(context, layer, item)
            if item.get('backgroundBlur'):
                self.blur_requests.append((layer, item['backgroundBlur']))
        if self.blur_requests:
            from figma_blur import add_adjustment
            for source, request in self.blur_requests:
                try:
                    add_adjustment(source, request)
                except Exception as error:
                    self.fail('background-blur', request, str(error))
        self.apply_grade_requests()
        for layer in self.main.layers:
            if getattr(layer, 'guide_layer', False):
                layer.move_to_beginning()
        self.current_item = {}
        for comp in self.project.compositions:
            for layer in comp.layers:
                # py-aep 0.19 omits this on static layer transforms. AE keeps the
                # zero when keys are added, making even linear motion nonuniform.
                for prop in (layer.transform.position, layer.transform.anchor_point):
                    prop._tdb4._pad2a = 3
                if isinstance(layer, TextLayer):
                    serialize_text_colors(layer['ADBE Text Properties']['ADBE Text Document'].value)
        open_main_composition(self.project, self.main)
        self.project.save(str(self.output / 'project.aep'))


def main():
    started = time.perf_counter()
    packet = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    output = Path(sys.argv[2]).resolve()
    writer = Writer(packet, output)
    try:
        writer.write()
    except Exception as error:
        print(json.dumps({'error': str(error), 'nodeId': getattr(error, 'node_id', None) or writer.current_item.get('sourceId')}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
    report = {'format': 'aep', 'writer': 'py-aep ' + py_aep.__version__, 'aeVersion': writer.ae_version,
              'composition': writer.main.name, 'compositionId': writer.main.id,
              'width': packet['width'], 'height': packet['height'], 'frameRate': packet['frameRate'],
              'duration': packet['duration'], 'counts': writer.counts, 'warnings': writer.warnings,
              'imageGrade': 'effect' if writer.grade_effect else None,
              'writeMs': round((time.perf_counter() - started) * 1000)}
    (output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    # The bundled Python's ._pth omits the script directory and its grade module.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    main()
