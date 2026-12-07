"""Deterministic Figma design-tree analyzer for F2A layer tidying.

Consumes JSON exported by F2A MCP `get_design_context(detail="full")` (resolving
`globalVars.styles` deduped `fill`/`stroke`/`effect` references) or `get_node_info`,
with optional `--abs-bounds <get_nodes_info.json>` for exact rotated/flipped bounds.

Reports:
  - Offscreen subtrees (clip chains, shadow/blur/stroke outset, unclipped overflow,
    rotated/flipped caution, and `--abs-bounds` merge)
  - Hidden layers (`visible: false`): `safe_to_delete` (including self-contained
    discarded hidden containers whose internal masks cannot affect visible layers)
    vs `mask_source_protected` (hidden `isMask: true` in visible parent) vs
    `mask_scope_protected` (hidden sibling inside an active visible mask scope)
  - Expandable transparent containers (matching F2A `_canExpand` + `*` guard),
    single-child wrappers, and Auto Layout pure-layout wrappers (note: Figma
    `get_design_context` omits `locked`, so locked wrappers are skipped at runtime
    by `expand_containers`)
  - Naming audit on effective visible layers (skips hidden subtrees and `*` forced-raster
    interiors): auto-generated names, `*`/`[root]` markers, illegal Windows/AE characters
    (including `%`), reserved F2A suffixes, overlong names, duplicate visible siblings,
    and missing blend-mode Chinese suffixes
  - Actionable AEP compatibility risks: multi-image fills, mixed-radius clips,
    container raster traps (distinguishing `throwsOnContainer` / `throwsInDirectAep`
    from auto-rasterized container effects so static containers don't get unnecessary `*`),
    starred pass-through groups with backdrop-dependent blends (`starred_backdrop_blends`),
    unnecessary `*` markings that F2A exporter already handles (`unnecessary_stars`),
    background blur details, editable image grades, unisolated mask scopes, and redundant clips
  - Zero-contribution effect candidates (hidden fast-remove, batch-verifiable
    candidates, and `unsafe_skip` for shared effect styles, PROGRESSIVE blurs, and
    unsupported `set_effects` types)
  - Optional spatial intersection lookup against `compare_pixels.py`'s `changed_bbox`

Standard library only (Python 3.9+).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

CONTAINER_TYPES = {"FRAME", "GROUP", "COMPONENT", "COMPONENT_SET", "INSTANCE"}
AUTO_NAME_RE = re.compile(
    r"^(?:Frame|Group|Rectangle|Ellipse|Vector|Line|Polygon|Star|Component|Instance|Section|Slice|image|Image|矩形|椭圆|直线|星形|多边形|编组|画框|分组|容器|图层|图片|矢量)\s*[\d_-]*$",
    re.IGNORECASE,
)
ROOT_PREFIX_RE = re.compile(r"^\[root\] ?")
ILLEGAL_CHAR_RE = re.compile(r'[<>:"/\\|?%\x00-\x1f]')
RESERVED_SUFFIXES = (
    "_投影",
    " 背景模糊",
    "_叠加合并",
    "_填充",
    "_原图对照",
    " 内容",
    " 蒙版",
    " matte",
    " crop",
    " stroke",
)
IMAGE_ADJUSTMENT_KEYS = (
    "exposure",
    "contrast",
    "saturation",
    "temperature",
    "tint",
    "highlights",
    "shadows",
)
UNSUPPORTED_PAINTS = {
    "GRADIENT_ANGULAR": "角度渐变",
    "GRADIENT_DIAMOND": "菱形渐变",
    "PATTERN": "图案",
    "VIDEO": "视频",
    "SHADER": "着色器",
}
CONTAINER_THROWING_EFFECTS = {
    "GLASS": "玻璃",
    "NOISE": "噪点",
    "TEXTURE": "纹理",
    "SHADER": "着色器",
}
RASTER_EFFECTS = {
    "INNER_SHADOW": "内阴影",
    "LAYER_BLUR": "图层模糊",
    **CONTAINER_THROWING_EFFECTS,
}
AEP_UNSUPPORTED_BLENDS = {"PLUS_DARKER", "PLUS_LIGHTER"}
SET_EFFECTS_SUPPORTED = {"DROP_SHADOW", "INNER_SHADOW", "LAYER_BLUR", "BACKGROUND_BLUR"}
BLEND_CN = {
    "DARKEN": "变暗",
    "MULTIPLY": "正片叠底",
    "COLOR_BURN": "颜色加深",
    "LINEAR_BURN": "线性加深",
    "LIGHTEN": "变亮",
    "SCREEN": "滤色",
    "COLOR_DODGE": "颜色减淡",
    "LINEAR_DODGE": "线性减淡",
    "OVERLAY": "叠加",
    "SOFT_LIGHT": "柔光",
    "HARD_LIGHT": "强光",
    "DIFFERENCE": "差值",
    "EXCLUSION": "排除",
    "HUE": "色相",
    "SATURATION": "饱和度",
    "COLOR": "颜色",
    "LUMINOSITY": "明度",
}


Rect = tuple[float, float, float, float]  # (x1, y1, x2, y2)


def rect_intersect(a: Rect | None, b: Rect | None) -> Rect | None:
    if a is None or b is None:
        return None
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[2], b[2])
    y2 = min(a[3], b[3])
    if x2 <= x1 or y2 <= y1:
        return None
    return (x1, y1, x2, y2)


def rect_intersects(a: Rect | None, b: Rect | None, eps: float = 0.0) -> bool:
    if a is None or b is None:
        return True
    return not (
        a[2] <= b[0] - eps
        or a[0] >= b[2] + eps
        or a[3] <= b[1] - eps
        or a[1] >= b[3] + eps
    )


def rect_contains(outer: Rect | None, inner: Rect | None, eps: float = 0.5) -> bool:
    if outer is None or inner is None:
        return False
    return (
        inner[0] >= outer[0] - eps
        and inner[1] >= outer[1] - eps
        and inner[2] <= outer[2] + eps
        and inner[3] <= outer[3] + eps
    )


def rect_union(a: Rect | None, b: Rect | None) -> Rect | None:
    if a is None:
        return b
    if b is None:
        return a
    return (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))


def rect_expand(r: Rect, left: float, top: float, right: float, bottom: float) -> Rect:
    return (r[0] - left, r[1] - top, r[2] + right, r[3] + bottom)


def root_prefix(node: dict[str, Any]) -> str:
    if node.get("type") != "FRAME":
        return ""
    m = ROOT_PREFIX_RE.match(str(node.get("name") or ""))
    return m.group(0) if m else ""


def is_forced_raster(node: dict[str, Any]) -> bool:
    name = str(node.get("name") or "")
    prefix = root_prefix(node)
    return len(name) > len(prefix) and name[len(prefix)] == "*"


def is_auto_layout(node: dict[str, Any]) -> bool:
    layout = node.get("layout")
    if isinstance(layout, dict):
        mode = layout.get("mode")
        if mode and mode != "NONE":
            return True
    mode = node.get("layoutMode")
    return bool(mode and mode != "NONE")


def is_visible(node: dict[str, Any]) -> bool:
    return node.get("visible", True) is not False


def node_opacity(node: dict[str, Any]) -> float:
    op = node.get("opacity", 1)
    return float(op) if isinstance(op, (int, float)) else 1.0


def node_blend(node: dict[str, Any]) -> str:
    b = node.get("blendMode")
    if isinstance(b, str) and b:
        return b
    return "PASS_THROUGH" if node.get("type") in CONTAINER_TYPES else "NORMAL"


def starred_backdrop_blend_info(
    node: dict[str, Any],
    styles: dict[str, Any],
) -> dict[str, Any] | None:
    """Detect a `*`-marked PASS_THROUGH container with no leading NORMAL backing before a blend child."""
    if node.get("type") not in CONTAINER_TYPES:
        return None
    if node_blend(node) != "PASS_THROUGH":
        return None
    if abs(node_opacity(node) - 1.0) > 1e-6:
        return None
    if (
        visible_list(resolve_field(node, "fill", "fills", styles))
        or visible_list(resolve_field(node, "stroke", "strokes", styles))
        or visible_list(resolve_field(node, "effect", "effects", styles))
    ):
        return None

    atoms: list[tuple[str, dict[str, Any], str]] = []

    def has_paint_or_effect(m: dict[str, Any]) -> bool:
        return bool(
            visible_list(resolve_field(m, "fill", "fills", styles))
            or visible_list(resolve_field(m, "stroke", "strokes", styles))
            or visible_list(resolve_field(m, "effect", "effects", styles))
            or abs(node_opacity(m) - 1.0) > 1e-6
        )

    def has_only_hidden_fills(m: dict[str, Any]) -> bool:
        if m.get("type") in CONTAINER_TYPES:
            return False
        raw_f = resolve_field(m, "fill", "fills", styles)
        raw_s = resolve_field(m, "stroke", "strokes", styles)
        raw_e = resolve_field(m, "effect", "effects", styles)
        if not isinstance(raw_f, list) or len(raw_f) == 0:
            return False
        return not visible_list(raw_f) and not visible_list(raw_s) and not visible_list(raw_e)

    def walk(m: dict[str, Any]) -> None:
        if not is_visible(m) or node_opacity(m) <= 0 or m.get("isMask") is True:
            return
        m_blend = node_blend(m)
        if m_blend not in ("NORMAL", "PASS_THROUGH"):
            if not has_only_hidden_fills(m):
                atoms.append(("BLEND", m, m_blend))
            return
        if m.get("type") in CONTAINER_TYPES and m_blend == "PASS_THROUGH" and not has_paint_or_effect(m):
            if not is_forced_raster(m) or starred_backdrop_blend_info(m, styles) is not None:
                for c in m.get("children") or []:
                    walk(c)
                return
        if not has_only_hidden_fills(m):
            atoms.append(("NORMAL", m, "NORMAL"))

    for c in node.get("children") or []:
        walk(c)

    if not atoms or atoms[0][0] != "BLEND":
        return None

    blend_atoms = [a for a in atoms if a[0] == "BLEND"]
    unique_modes: list[str] = []
    for _, _, bm in blend_atoms:
        if bm not in unique_modes:
            unique_modes.append(bm)
    return {
        "blendModes": unique_modes,
        "blendLayerCount": len(blend_atoms),
        "hasMultipleBlendModes": len(unique_modes) > 1,
        "blendLayers": [
            {"id": str(m.get("id", "")), "name": str(m.get("name") or ""), "blendMode": bm}
            for _, m, bm in blend_atoms[:8]
        ],
    }


def starred_exporter_blockers(
    node: dict[str, Any],
    styles: dict[str, Any],
) -> list[str]:
    """Return genuine F2A exporter blockers inside a `*`-marked node/subtree.

    Anything NOT in this list (single-leaf effects/paints/crops/TEXT_PATH, normal vectors,
    single images/TILE/grading, blends/mergeBlends, native/independent masks, and static
    containers with INNER_SHADOW/LAYER_BLUR/BACKGROUND_BLUR) is already handled by F2A's
    exporter without requiring a `*` prefix.
    """
    blockers: list[str] = []

    def record(msg: str) -> None:
        if msg not in blockers:
            blockers.append(msg)

    def walk(n: dict[str, Any]) -> None:
        if not is_visible(n):
            return
        ntype = str(n.get("type", ""))
        v_fills = visible_list(resolve_field(n, "fill", "fills", styles))
        v_strokes = visible_list(resolve_field(n, "stroke", "strokes", styles))
        v_effects = visible_list(resolve_field(n, "effect", "effects", styles))

        img_fills = [p for p in v_fills if p.get("type") == "IMAGE"]
        if len(img_fills) >= 2:
            record("单节点含多张可见图片填充（collectImages 仅读取首张，优先拆为多节点）")

        if node_blend(n) in AEP_UNSUPPORTED_BLENDS or any(
            p.get("blendMode") in AEP_UNSUPPORTED_BLENDS for p in v_fills + v_strokes
        ):
            record("含 AEP 不支持的 PLUS_DARKER/PLUS_LIGHTER 混合模式")

        if ntype in CONTAINER_TYPES:
            for p in v_fills + v_strokes:
                pt = p.get("type")
                if pt in UNSUPPORTED_PAINTS:
                    record(f"容器自身含不支持的{UNSUPPORTED_PAINTS[pt]}填充/描边（优先抽离为普通叶子底框）")
            for e in v_effects:
                et = e.get("type")
                if et in CONTAINER_THROWING_EFFECTS:
                    record(f"容器含 {CONTAINER_THROWING_EFFECTS[et]} 效果（实时 AE/Web 会对容器报错；能抽离背景则抽离为普通叶子底框）")
            if n.get("clipsContent") is True and has_mixed_radii(n):
                record("容器含混合圆角裁剪（AEP 仅取 topLeftRadius，优先改用独立圆角遮罩）")

        if ntype != "BOOLEAN_OPERATION":
            for c in n.get("children") or []:
                walk(c)

    walk(node)
    return blockers


def resolve_field(
    node: dict[str, Any],
    singular: str,
    plural: str,
    styles: dict[str, Any],
) -> Any:
    """Resolve `fills`/`strokes`/`effects` from inline arrays or Figwright `globalVars.styles` refs."""
    val = node.get(plural)
    if val is not None:
        return val
    ref = node.get(singular)
    if isinstance(ref, str) and ref in styles:
        return styles[ref]
    return ref


def visible_list(items: Any) -> list[dict[str, Any]]:
    if not isinstance(items, list):
        return []
    return [item for item in items if isinstance(item, dict) and item.get("visible", True) is not False]


def color_alpha(color: Any) -> float:
    if isinstance(color, dict):
        a = color.get("a", 1.0)
        return float(a) if isinstance(a, (int, float)) else 1.0
    if isinstance(color, str):
        s = color.strip()
        if s.startswith("#"):
            hex_part = s[1:]
            if len(hex_part) == 8:
                try:
                    return int(hex_part[6:8], 16) / 255.0
                except ValueError:
                    return 1.0
            if len(hex_part) == 4:
                try:
                    return int(hex_part[3] * 2, 16) / 255.0
                except ValueError:
                    return 1.0
            return 1.0
        m = re.match(r"rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)", s, re.I)
        if m:
            try:
                return float(m.group(1))
            except ValueError:
                return 1.0
    return 1.0


def has_opaque_fill(fills: list[dict[str, Any]]) -> bool:
    for p in fills:
        if p.get("blendMode") not in (None, "NORMAL"):
            continue
        op = p.get("opacity", 1)
        if isinstance(op, (int, float)) and op < 0.999:
            continue
        ptype = p.get("type")
        if ptype == "SOLID":
            if color_alpha(p.get("color")) < 0.999:
                continue
            return True
        if isinstance(ptype, str) and ptype.startswith("GRADIENT_"):
            stops = p.get("gradientStops") or []
            if stops and all(color_alpha(s.get("color")) >= 0.999 for s in stops):
                return True
    return False


def has_image_adjustments(paint: dict[str, Any]) -> bool:
    if paint.get("filtersApplied") is True:
        return True
    filters = paint.get("filters")
    if not isinstance(filters, dict):
        return False
    return any(isinstance(filters.get(k), (int, float)) and filters[k] != 0 for k in IMAGE_ADJUSTMENT_KEYS)


def is_progressive_blur(effect: dict[str, Any]) -> bool:
    return effect.get("blurType") == "PROGRESSIVE"


def has_mixed_radii(node: dict[str, Any]) -> bool:
    radii = node.get("cornerRadii")
    if isinstance(radii, dict):
        vals = [radii.get(k, 0) or 0 for k in ("topLeft", "topRight", "bottomRight", "bottomLeft")]
        return len({round(float(v), 3) for v in vals}) > 1
    if node.get("cornerRadius") == "mixed":
        return True
    vals = [node.get(k) for k in ("topLeftRadius", "topRightRadius", "bottomRightRadius", "bottomLeftRadius")]
    nums = [float(v) for v in vals if isinstance(v, (int, float))]
    return len(nums) == 4 and len({round(v, 3) for v in nums}) > 1


def has_non_identity_transform(node: dict[str, Any]) -> bool:
    if node.get("flipped") is True:
        return True
    rot = node.get("rotation", 0)
    if isinstance(rot, (int, float)) and abs(rot) > 1e-4:
        return True
    if node.get("cssTransform"):
        return True
    return False


def stroke_outset(node: dict[str, Any], v_strokes: list[dict[str, Any]]) -> float:
    if not v_strokes:
        return 0.0
    align = node.get("strokeAlign", "CENTER")
    if align == "INSIDE":
        return 0.0
    weight = node.get("strokeWeight")
    if isinstance(weight, (int, float)):
        w = float(weight)
    elif isinstance(node.get("strokeWeights"), dict):
        w = max((float(v) for v in node["strokeWeights"].values() if isinstance(v, (int, float))), default=0.0)
    else:
        w = max(
            (float(node.get(k, 0) or 0) for k in ("strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight")),
            default=0.0,
        )
    if w <= 0:
        return 0.0
    eff_w = max(1.0, w)
    return eff_w if align == "OUTSIDE" else eff_w * 0.5


def effect_outset(v_effects: list[dict[str, Any]]) -> tuple[float, float, float, float]:
    left = top = right = bottom = 0.0
    for e in v_effects:
        etype = e.get("type")
        if etype == "DROP_SHADOW":
            radius = float(e.get("radius", 0) or 0)
            spread = float(e.get("spread", 0) or 0)
            off = e.get("offset") or {}
            dx = float(off.get("x", 0) or 0)
            dy = float(off.get("y", 0) or 0)
            pad = max(0.0, radius) + max(0.0, spread)
            left = max(left, pad - dx)
            right = max(right, pad + dx)
            top = max(top, pad - dy)
            bottom = max(bottom, pad + dy)
        elif etype == "LAYER_BLUR":
            r = max(float(e.get("radius", 0) or 0), float(e.get("startRadius", 0) or 0))
            left = max(left, r)
            top = max(top, r)
            right = max(right, r)
            bottom = max(bottom, r)
        elif etype == "TEXTURE":
            r = float(e.get("radius", 0) or 0)
            left = max(left, r)
            top = max(top, r)
            right = max(right, r)
            bottom = max(bottom, r)
    return (left, top, right, bottom)


def load_payload(payload: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    styles: dict[str, Any] = {}
    if isinstance(payload, dict):
        gv = payload.get("globalVars")
        if isinstance(gv, dict) and isinstance(gv.get("styles"), dict):
            styles = gv["styles"]
        if isinstance(payload.get("nodes"), list) and payload["nodes"]:
            return payload["nodes"][0], styles
        if isinstance(payload.get("node"), dict):
            return payload["node"], styles
        if "id" in payload and "type" in payload:
            return payload, styles
    if isinstance(payload, list) and payload and isinstance(payload[0], dict):
        return payload[0], styles
    raise ValueError("Unsupported JSON structure: expected get_design_context or get_node_info root node.")


def load_root(payload: Any) -> dict[str, Any]:
    """Backwards-compatible helper returning only the root node."""
    root, _ = load_payload(payload)
    return root


def load_abs_bounds_map(payload: Any) -> dict[str, dict[str, float]]:
    """Collect `{nodeId: absoluteBoundingBox}` recursively from a `get_nodes_info` payload."""
    out: dict[str, dict[str, float]] = {}

    def walk(obj: Any) -> None:
        if isinstance(obj, list):
            for item in obj:
                walk(item)
        elif isinstance(obj, dict):
            nid = obj.get("id")
            bb = obj.get("absoluteBoundingBox")
            if isinstance(nid, str) and isinstance(bb, dict) and all(
                isinstance(bb.get(k), (int, float)) for k in ("x", "y", "width", "height")
            ):
                out[nid] = {
                    "x": float(bb["x"]),
                    "y": float(bb["y"]),
                    "width": float(bb["width"]),
                    "height": float(bb["height"]),
                }
            for child in obj.get("children") or []:
                walk(child)
            if isinstance(obj.get("nodes"), list):
                walk(obj["nodes"])
            if isinstance(obj.get("node"), dict):
                walk(obj["node"])

    walk(payload)
    return out


def own_geometry_rect(
    node: dict[str, Any],
    origin_x: float,
    origin_y: float,
    root_abs_origin: tuple[float, float] | None,
    abs_bounds_map: dict[str, dict[str, float]],
) -> tuple[Rect | None, bool]:
    """Returns `(rect_in_root_coords, has_exact_abs_bounds)`."""
    nid = str(node.get("id", ""))
    abs_bb = abs_bounds_map.get(nid) or node.get("absoluteBoundingBox")
    if (
        root_abs_origin is not None
        and isinstance(abs_bb, dict)
        and all(isinstance(abs_bb.get(k), (int, float)) for k in ("x", "y", "width", "height"))
    ):
        ox, oy = root_abs_origin
        x = float(abs_bb["x"]) - ox
        y = float(abs_bb["y"]) - oy
        return (x, y, x + float(abs_bb["width"]), y + float(abs_bb["height"])), True

    x = node.get("x")
    y = node.get("y")
    w = node.get("width")
    h = node.get("height")
    if not all(isinstance(v, (int, float)) for v in (x, y, w, h)):
        return None, False

    bb = node.get("boundingBox")
    if isinstance(bb, dict) and all(isinstance(bb.get(k), (int, float)) for k in ("x", "y", "width", "height")):
        rx = origin_x + float(x) + float(bb["x"])
        ry = origin_y + float(y) + float(bb["y"])
        rect: Rect = (rx, ry, rx + float(bb["width"]), ry + float(bb["height"]))
    else:
        rx = origin_x + float(x)
        ry = origin_y + float(y)
        rect = (rx, ry, rx + float(w), ry + float(h))

    rb = node.get("renderBounds")
    if isinstance(rb, dict) and all(isinstance(rb.get(k), (int, float)) for k in ("x", "y", "width", "height")):
        rbx = origin_x + float(x) + float(rb["x"])
        rby = origin_y + float(y) + float(rb["y"])
        rect = rect_union(rect, (rbx, rby, rbx + float(rb["width"]), rby + float(rb["height"]))) or rect
    return rect, False


def can_expand_node(
    node: dict[str, Any],
    parent: dict[str, Any] | None,
    raw_fills: Any,
    raw_strokes: Any,
    v_fills: list[dict[str, Any]],
    v_strokes: list[dict[str, Any]],
    v_effects: list[dict[str, Any]],
) -> bool:
    if parent is None:
        return False
    if node.get("type") not in ("FRAME", "GROUP"):
        return False
    if node.get("isMask") is True or node.get("clipsContent") is True:
        return False
    if not is_visible(node) or node.get("locked") is True:
        return False
    if abs(node_opacity(node) - 1.0) > 1e-6:
        return False
    if node_blend(node) != "PASS_THROUGH":
        return False
    if is_forced_raster(node):
        return False
    if is_auto_layout(node) or is_auto_layout(parent):
        return False
    if v_fills or v_strokes or v_effects:
        return False
    if raw_fills == "mixed" or raw_strokes == "mixed":
        return False
    children = node.get("children") or []
    if any(c.get("isMask") is True for c in children):
        return False
    siblings = parent.get("children") or []
    if any(s.get("isMask") is True for s in siblings):
        return False
    return True


def is_autolayout_pure_wrapper(
    node: dict[str, Any],
    parent: dict[str, Any] | None,
    raw_fills: Any,
    raw_strokes: Any,
    v_fills: list[dict[str, Any]],
    v_strokes: list[dict[str, Any]],
    v_effects: list[dict[str, Any]],
    parent_stays_autolayout: bool,
) -> bool:
    if parent is None or node.get("type") != "FRAME":
        return False
    if parent_stays_autolayout:
        return False
    if not is_auto_layout(node) or node.get("clipsContent") is True or node.get("isMask") is True:
        return False
    if not is_visible(node) or node.get("locked") is True or is_forced_raster(node):
        return False
    if abs(node_opacity(node) - 1.0) > 1e-6 or node_blend(node) != "PASS_THROUGH":
        return False
    if v_fills or v_strokes or v_effects:
        return False
    if raw_fills == "mixed" or raw_strokes == "mixed":
        return False
    children = node.get("children") or []
    if any(c.get("isMask") is True for c in children):
        return False
    siblings = parent.get("children") or []
    if any(s.get("isMask") is True for s in siblings):
        return False
    return True


def analyze(
    payload_or_root: dict[str, Any],
    changed_bbox: Rect | None = None,
    max_name_len: int = 24,
    styles: dict[str, Any] | None = None,
    abs_bounds_map: dict[str, dict[str, float]] | None = None,
) -> dict[str, Any]:
    if styles is None and isinstance(payload_or_root, dict) and ("nodes" in payload_or_root or "globalVars" in payload_or_root):
        root, styles = load_payload(payload_or_root)
    else:
        root = payload_or_root
        styles = styles or {}
    abs_bounds = abs_bounds_map or {}

    root_id = str(root.get("id", ""))
    abs_root = abs_bounds.get(root_id) or root.get("absoluteBoundingBox")
    root_abs_origin: tuple[float, float] | None = None
    if isinstance(abs_root, dict) and isinstance(abs_root.get("x"), (int, float)) and isinstance(abs_root.get("y"), (int, float)):
        root_abs_origin = (float(abs_root["x"]), float(abs_root["y"]))

    root_w = float(root.get("width") or (abs_root.get("width") if isinstance(abs_root, dict) else 0) or 0)
    root_h = float(root.get("height") or (abs_root.get("height") if isinstance(abs_root, dict) else 0) or 0)
    root_viewport: Rect = (0.0, 0.0, root_w, root_h)

    node_meta: dict[str, dict[str, Any]] = {}
    children_map: dict[str, list[dict[str, Any]]] = {}

    summary = {
        "rootId": root.get("id"),
        "rootName": root.get("name"),
        "rootSize": [round(root_w, 2), round(root_h, 2)],
        "totalNodes": 0,
        "effectiveVisibleNodes": 0,
        "maxDepth": 0,
        "containerCount": 0,
        "instanceCount": 0,
        "hiddenCount": 0,
        "autoLayoutCount": 0,
        "autoNamedCount": 0,
        "resolvedStyleTableSize": len(styles),
    }

    expandable_containers: list[dict[str, Any]] = []
    single_child_wrappers: list[dict[str, Any]] = []
    autolayout_wrappers: list[dict[str, Any]] = []
    redundant_clips: list[dict[str, Any]] = []

    naming_audit: dict[str, list[dict[str, Any]]] = {
        "auto_named": [],
        "starred": [],
        "root_marked": [],
        "illegal_chars": [],
        "too_long": [],
        "reserved_suffixes": [],
        "duplicate_siblings": [],
        "missing_blend_suffix": [],
    }
    aep_risks: dict[str, list[dict[str, Any]]] = {
        "multi_image_fills": [],
        "mixed_radius_clips": [],
        "container_raster_traps": [],
        "starred_backdrop_blends": [],
        "unnecessary_stars": [],
        "background_blurs": [],
        "editable_image_grades": [],
        "mask_scopes": [],
    }
    pending_unnecessary_stars: list[dict[str, Any]] = []
    effect_candidates: dict[str, list[dict[str, Any]]] = {
        "hidden_effects_fast_remove": [],
        "verify_candidates": [],
        "unsafe_skip": [],
    }

    def first_pass(
        node: dict[str, Any],
        parent: dict[str, Any] | None,
        depth: int,
        origin_x: float,
        origin_y: float,
        eff_clip: Rect | None,
        ancestor_hidden: bool,
        ancestor_non_identity: bool,
        ancestor_blocks_backdrop: bool,
        in_mask_scope: bool,
        under_forced_raster: bool = False,
        parent_stays_autolayout: bool = False,
    ) -> dict[str, Any]:
        nid = str(node.get("id", ""))
        ntype = str(node.get("type", ""))
        name = str(node.get("name") or "")
        vis = is_visible(node)
        eff_hidden = ancestor_hidden or not vis
        is_root = parent is None
        is_star = is_forced_raster(node)
        child_under_star = under_forced_raster or is_star
        effective_node = not eff_hidden and not under_forced_raster

        raw_fills = resolve_field(node, "fill", "fills", styles)
        raw_strokes = resolve_field(node, "stroke", "strokes", styles)
        raw_effects = resolve_field(node, "effect", "effects", styles)
        v_fills = visible_list(raw_fills)
        v_strokes = visible_list(raw_strokes)
        effects_list = raw_effects if isinstance(raw_effects, list) else []
        v_effects = [e for e in effects_list if isinstance(e, dict) and e.get("visible", True) is not False]

        summary["totalNodes"] += 1
        summary["maxDepth"] = max(summary["maxDepth"], depth)
        if not vis:
            summary["hiddenCount"] += 1
        if ntype == "INSTANCE":
            summary["instanceCount"] += 1
        if effective_node:
            summary["effectiveVisibleNodes"] += 1
        if ntype in CONTAINER_TYPES and not is_root:
            summary["containerCount"] += 1
        if is_auto_layout(node):
            summary["autoLayoutCount"] += 1

        if is_root:
            geom: Rect | None = root_viewport
            has_exact_abs = root_abs_origin is not None
            child_ox, child_oy = 0.0, 0.0
        else:
            geom, has_exact_abs = own_geometry_rect(node, origin_x, origin_y, root_abs_origin, abs_bounds)
            if ntype == "GROUP":
                child_ox, child_oy = origin_x, origin_y
            else:
                nx = float(node.get("x") or 0)
                ny = float(node.get("y") or 0)
                child_ox, child_oy = origin_x + nx, origin_y + ny

        own_render = geom
        if own_render is not None:
            s_out = stroke_outset(node, v_strokes)
            el, et, er, eb = effect_outset(v_effects)
            own_render = rect_expand(own_render, max(s_out, el), max(s_out, et), max(s_out, er), max(s_out, eb))

        child_clip = eff_clip
        if node.get("clipsContent") is True and geom is not None:
            child_clip = rect_intersect(eff_clip, geom)

        non_identity = ancestor_non_identity or (not is_root and has_non_identity_transform(node))
        n_blend = node_blend(node)
        default_blend = "PASS_THROUGH" if ntype in CONTAINER_TYPES else "NORMAL"
        paint_blends = [
            p["blendMode"]
            for p in v_fills + v_strokes
            if isinstance(p.get("blendMode"), str) and p["blendMode"] not in ("NORMAL", "PASS_THROUGH")
        ]
        effective_blend = n_blend if n_blend != default_blend else (paint_blends[0] if paint_blends else None)

        # Naming checks apply ONLY to effective visible layers (skip hidden nodes and `*` interiors)
        if effective_node:
            if not is_root and AUTO_NAME_RE.match(name.strip()):
                summary["autoNamedCount"] += 1
                naming_audit["auto_named"].append({"id": nid, "name": name, "type": ntype, "depth": depth})
            if is_star:
                naming_audit["starred"].append({"id": nid, "name": name, "type": ntype, "depth": depth})
                sb_info = starred_backdrop_blend_info(node, styles)
                if sb_info is not None:
                    aep_risks["starred_backdrop_blends"].append({
                        "id": nid,
                        "name": name,
                        "type": ntype,
                        "depth": depth,
                        **sb_info,
                        "suggestion": (
                            "带 * 的透明穿透组内部无前置 NORMAL 底图，首层绘制即为外部混合模式："
                            "建议去掉 * 改为常规穿透组（F2A 导出器原生支持穿透混合与遮罩），"
                            "避免多混合模式拆出多余 pass 或误锁混合边界"
                        ),
                    })
                else:
                    blockers = starred_exporter_blockers(node, styles)
                    if not blockers:
                        is_container_node = ntype in CONTAINER_TYPES
                        has_bg_blur = any(e.get("type") == "BACKGROUND_BLUR" for e in v_effects)
                        has_auto_fx = any(
                            e.get("type") in ("INNER_SHADOW", "LAYER_BLUR", "BACKGROUND_BLUR")
                            for e in v_effects
                        )
                        if not is_container_node:
                            reason = "单层叶子由 F2A 导出器原生导出或自动转图处理（含复杂效果、特殊渐变、倾斜裁剪与路径文字），无需标 *"
                            if has_bg_blur:
                                reason += "；标 * 还会阻断 preserveBackgroundBlur 原生背景模糊"
                            suggestion = "去掉 * 前缀，保留普通叶子名称"
                        else:
                            reason = (
                                "该容器仅含 F2A 导出器可自动处理的容器模糊/内阴影且无导出报错项，无需标 *"
                                if has_auto_fx
                                else "F2A 导出器可直接原生导出或自动处理该容器（含矢量、混合模式、遮罩与叶子效果），无导出报错项，无需标 *"
                            )
                            suggestion = "去掉 * 前缀，交由 F2A 导出器原生/自动处理（仅在用户明确要求整组合图时保留）"
                        entry: dict[str, Any] = {
                            "id": nid,
                            "name": name,
                            "type": ntype,
                            "depth": depth,
                            "kind": "container" if is_container_node else "leaf",
                            "reason": reason,
                            "suggestion": suggestion,
                        }
                        if is_container_node:
                            entry["hasContainerAutoRasterEffect"] = has_auto_fx
                        pending_unnecessary_stars.append(entry)
            if root_prefix(node):
                naming_audit["root_marked"].append({"id": nid, "name": name, "type": ntype})
            if ILLEGAL_CHAR_RE.search(name) or name.endswith((" ", ".")):
                naming_audit["illegal_chars"].append({"id": nid, "name": name, "type": ntype})
            clean_len = len(name[len(root_prefix(node)):].lstrip("*"))
            if clean_len > max_name_len:
                naming_audit["too_long"].append({"id": nid, "name": name, "length": clean_len, "type": ntype})
            if any(name.endswith(suf) for suf in RESERVED_SUFFIXES):
                naming_audit["reserved_suffixes"].append({"id": nid, "name": name, "type": ntype})
            if effective_blend and effective_blend in BLEND_CN and not is_root:
                cn = BLEND_CN[effective_blend]
                expected_suffix = f"（{cn}）"
                if not name.endswith(expected_suffix):
                    naming_audit["missing_blend_suffix"].append({
                        "id": nid,
                        "name": name,
                        "type": ntype,
                        "blendMode": effective_blend,
                        "expectedSuffix": expected_suffix,
                        "source": "node" if n_blend != default_blend else "paint",
                    })

        children = node.get("children") or []
        children_map[nid] = children
        visible_children = [c for c in children if is_visible(c)]
        if visible_children and not eff_hidden and not child_under_star:
            by_name: dict[str, list[str]] = {}
            for c in visible_children:
                cname = str(c.get("name") or "")
                by_name.setdefault(cname, []).append(str(c.get("id", "")))
            for cname, ids in by_name.items():
                if len(ids) > 1:
                    naming_audit["duplicate_siblings"].append({
                        "parentId": nid,
                        "parentName": name,
                        "duplicateName": cname,
                        "nodeIds": ids,
                    })

        mask_indices = [idx for idx, c in enumerate(children) if c.get("isMask") is True and is_visible(c)]
        if mask_indices and not eff_hidden and not child_under_star:
            aep_risks["mask_scopes"].append({
                "parentId": nid,
                "parentName": name,
                "maskNodeIds": [str(children[idx].get("id")) for idx in mask_indices],
                "childCount": len(children),
                "hasSiblingsBeforeFirstMask": mask_indices[0] > 0,
            })

        # Paints & fills audit (skip hidden nodes and `*` forced-raster groups/interiors)
        img_fills = [p for p in v_fills if p.get("type") == "IMAGE"]
        if len(img_fills) >= 2 and not eff_hidden and not child_under_star:
            aep_risks["multi_image_fills"].append({"id": nid, "name": name, "type": ntype, "imageFillCount": len(img_fills)})
        for p in img_fills:
            if has_image_adjustments(p):
                if not eff_hidden and not child_under_star:
                    aep_risks["editable_image_grades"].append({
                        "id": nid,
                        "name": name,
                        "type": ntype,
                        "filters": p.get("filters"),
                        "filtersApplied": p.get("filtersApplied") is True,
                    })
                break

        if node.get("clipsContent") is True and has_mixed_radii(node) and not eff_hidden and not child_under_star:
            aep_risks["mixed_radius_clips"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "cornerRadii": node.get("cornerRadii"),
                "note": "F2A 裁剪遮罩仅取 topLeftRadius，需改用独立圆角遮罩或局部处理",
            })

        # Effects audit
        style_ids = node.get("styleIds") if isinstance(node.get("styleIds"), dict) else {}
        has_effect_style = bool(style_ids.get("effect"))
        opaque_self = has_opaque_fill(v_fills)

        unsupported_paints = [UNSUPPORTED_PAINTS[p["type"]] for p in v_fills + v_strokes if p.get("type") in UNSUPPORTED_PAINTS]
        container_throwing_fx = [CONTAINER_THROWING_EFFECTS[e["type"]] for e in v_effects if e.get("type") in CONTAINER_THROWING_EFFECTS]
        raster_fx_names = [RASTER_EFFECTS[e["type"]] for e in v_effects if e.get("type") in RASTER_EFFECTS]
        bg_blurs = [e for e in v_effects if e.get("type") == "BACKGROUND_BLUR"]

        # Under F2A's default export (preserveBackgroundBlur: false), container BACKGROUND_BLUR also swallows all children.
        trap_reasons = unsupported_paints + raster_fx_names
        if bg_blurs:
            trap_reasons = trap_reasons + ["背景模糊（默认导出会吞并子层）"]
        throws_in_direct_aep = bool(unsupported_paints)
        throws_on_container = bool(unsupported_paints or container_throwing_fx)
        if (
            ntype in CONTAINER_TYPES
            and ((visible_children and trap_reasons) or throws_on_container)
            and not child_under_star
            and not eff_hidden
        ):
            suggestion = (
                "容器级不支持属性（F2A 容器分支可能报错）：优先抽离容器自身背景为底层普通叶子底框（不标 *，F2A 自动处理）；"
                "仅当效果/填充无法抽离且该容器纯静态时才标 * 兜底"
                if throws_on_container
                else "默认 AEP 导出会自动将该容器整组转图并吞并子层：若含可动前景请抽离底层普通叶子底框（不标 *，F2A 自动处理且兼容 preserveBackgroundBlur）；"
                "若为纯静态无前景容器，F2A 导出器已能自动处理，无需标 *"
            )
            aep_risks["container_raster_traps"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "reasons": trap_reasons,
                "childCount": len(visible_children),
                "throwsOnContainer": throws_on_container,
                "throwsInDirectAep": throws_in_direct_aep,
                "suggestion": suggestion,
            })

        if bg_blurs and not child_under_star and not eff_hidden:
            has_visible_nonzero_fill = any(
                (p.get("opacity", 1) if isinstance(p.get("opacity", 1), (int, float)) else 1) > 0
                for p in v_fills
            )
            aep_risks["background_blurs"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "isContainerWithChildren": ntype in CONTAINER_TYPES and bool(visible_children),
                "progressive": any(is_progressive_blur(e) for e in bg_blurs),
                "hasVisibleFill": has_visible_nonzero_fill,
                "inMaskScope": in_mask_scope or bool(node.get("isMask")),
                "ancestorBlocksBackdrop": ancestor_blocks_backdrop,
            })

        # Effect removal candidates (Strategy D, effective visible non-starred-interior layers only)
        if effective_node:
            for idx, eff in enumerate(effects_list):
                if not isinstance(eff, dict):
                    continue
                etype = str(eff.get("type") or "")
                e_vis = eff.get("visible", True) is not False
                if has_effect_style:
                    effect_candidates["unsafe_skip"].append({
                        "id": nid, "name": name, "effectIndex": idx, "type": etype,
                        "reason": "绑定了共享 effect style，写回会解绑样式",
                    })
                    continue
                if etype not in SET_EFFECTS_SUPPORTED:
                    effect_candidates["unsafe_skip"].append({
                        "id": nid, "name": name, "effectIndex": idx, "type": etype,
                        "reason": "MCP set_effects schema 不支持该效果类型",
                    })
                    continue
                if is_progressive_blur(eff):
                    effect_candidates["unsafe_skip"].append({
                        "id": nid, "name": name, "effectIndex": idx, "type": etype,
                        "reason": "PROGRESSIVE 渐进模糊经 set_effects 写回会丢失渐变参数，禁止切换验证",
                    })
                    continue
                if not e_vis:
                    effect_candidates["hidden_effects_fast_remove"].append({
                        "id": nid, "name": name, "effectIndex": idx, "type": etype,
                    })
                    continue

                reasons: list[str] = []
                radius = float(eff.get("radius", 0) or 0)
                if etype in ("LAYER_BLUR", "BACKGROUND_BLUR") and radius <= 0:
                    reasons.append("模糊半径为 0")
                if etype == "BACKGROUND_BLUR" and opaque_self and node_opacity(node) >= 0.999:
                    reasons.append("节点自身含不透明填充，可能完全遮盖背景模糊")
                if etype in ("DROP_SHADOW", "INNER_SHADOW"):
                    if color_alpha(eff.get("color")) <= 0:
                        reasons.append("阴影透明度为 0")
                    off = eff.get("offset") or {}
                    if radius <= 0 and float(eff.get("spread", 0) or 0) <= 0 and float(off.get("x", 0) or 0) == 0 and float(off.get("y", 0) or 0) == 0:
                        reasons.append("阴影半径/扩散/偏移全为 0")
                if node_opacity(node) <= 0:
                    reasons.append("所在图层透明度为 0")
                if reasons:
                    effect_candidates["verify_candidates"].append({
                        "id": nid, "name": name, "effectIndex": idx, "type": etype,
                        "radius": radius, "reasons": reasons,
                    })

        # Determine wrapper eligibility before recursing so children know if an Auto Layout parent will stay Auto Layout
        this_is_al_wrapper = effective_node and is_autolayout_pure_wrapper(
            node, parent, raw_fills, raw_strokes, v_fills, v_strokes, v_effects, parent_stays_autolayout
        )
        child_parent_stays_al = is_auto_layout(node) and not this_is_al_wrapper

        # Recurse children
        this_blocks_backdrop = ancestor_blocks_backdrop or (
            not is_root
            and ntype in CONTAINER_TYPES
            and (
                n_blend != "PASS_THROUGH"
                or abs(node_opacity(node) - 1.0) > 1e-6
                or node.get("clipsContent") is True
                or bool(v_fills)
                or bool(v_strokes)
                or bool(v_effects)
                or bool(mask_indices)
            )
        )

        subtree_render = own_render
        visible_children_union: Rect | None = None
        active_mask = in_mask_scope
        active_mask_rect: Rect | None = None
        subtree_approx = non_identity and not has_exact_abs
        for c in children:
            c_is_mask = is_visible(c) and c.get("isMask") is True
            if c_is_mask:
                active_mask = True
            c_info = first_pass(
                c,
                node,
                depth + 1,
                child_ox,
                child_oy,
                child_clip,
                eff_hidden,
                non_identity,
                this_blocks_backdrop,
                active_mask,
                child_under_star,
                child_parent_stays_al,
            )
            c_render = c_info["renderRect"]
            if c_is_mask:
                active_mask_rect = c_render
            elif active_mask_rect is not None and c_render is not None:
                c_render = rect_intersect(c_render, active_mask_rect)
            if node.get("clipsContent") is not True:
                subtree_render = rect_union(subtree_render, c_render)
                if c_info["subtreeApprox"]:
                    subtree_approx = True
            if is_visible(c):
                visible_children_union = rect_union(visible_children_union, c_render)

        # Redundant clip check: clipping frame with no visual style/radius whose visible children do not overflow
        if (
            not is_root
            and effective_node
            and not is_star
            and node.get("clipsContent") is True
            and geom is not None
            and visible_children_union is not None
            and rect_contains(geom, visible_children_union, eps=0.5)
            and not v_fills
            and not v_strokes
            and not node.get("cornerRadius")
            and not has_mixed_radii(node)
        ):
            redundant_clips.append({
                "id": nid,
                "name": name,
                "type": ntype,
                "size": [round(geom[2] - geom[0], 1), round(geom[3] - geom[1], 1)],
                "note": "所有可见子层均未超出该画框边界且无圆角/底色，可关闭 clipsContent 避免多余裁剪遮罩",
            })

        final_render = own_render if node.get("clipsContent") is True else subtree_render
        if node.get("clipsContent") is True and own_render is not None and geom is not None:
            final_render = rect_union(geom, own_render)

        if effective_node:
            if can_expand_node(node, parent, raw_fills, raw_strokes, v_fills, v_strokes, v_effects):
                item = {
                    "id": nid,
                    "name": name,
                    "type": ntype,
                    "depth": depth,
                    "parentId": str(parent.get("id", "")),
                    "childCount": len(children),
                }
                expandable_containers.append(item)
                if len(children) == 1:
                    single_child_wrappers.append(item)
            elif this_is_al_wrapper:
                autolayout_wrappers.append({
                    "id": nid,
                    "name": name,
                    "type": ntype,
                    "depth": depth,
                    "parentId": str(parent.get("id", "")),
                    "childCount": len(children),
                    "note": "纯排版 Auto Layout 壳：先 set_layout_mode(NONE) 冻结坐标后再展开",
                })

        node_meta[nid] = {
            "id": nid,
            "name": name,
            "type": ntype,
            "depth": depth,
            "parentId": str(parent.get("id", "")) if parent else None,
            "parentAutoLayout": bool(parent and is_auto_layout(parent)),
            "inMaskScope": in_mask_scope,
            "isMask": node.get("isMask") is True,
            "subtreeHasMask": (node.get("isMask") is True) or any(
                node_meta[str(c.get("id", ""))]["subtreeHasMask"] for c in children
            ),
            "visible": vis,
            "nonIdentity": non_identity,
            "hasExactAbs": has_exact_abs,
            "subtreeApprox": subtree_approx,
            "effClip": eff_clip,
            "geom": geom,
            "renderRect": final_render,
            "subtreeSize": 1 + sum(node_meta[str(c.get("id", ""))]["subtreeSize"] for c in children),
        }
        return {
            "renderRect": final_render,
            "subtreeApprox": subtree_approx,
        }

    first_pass(root, None, 0, 0.0, 0.0, root_viewport, False, False, False, False)

    for entry in pending_unnecessary_stars:
        meta = node_meta.get(entry["id"])
        if meta and entry["kind"] == "container":
            entry["subtreeNodeCount"] = meta["subtreeSize"]
        aep_risks["unnecessary_stars"].append(entry)

    # Top-down offscreen whole-block detection
    offscreen_blocks: dict[str, list[dict[str, Any]]] = {
        "safe_to_delete": [],
        "needs_unlock_autolayout": [],
        "caution": [],
    }
    offscreen_subtree_ids: set[str] = set()

    def collect_subtree_ids(node: dict[str, Any]) -> None:
        nid = str(node.get("id", ""))
        offscreen_subtree_ids.add(nid)
        for c in children_map.get(nid, []):
            collect_subtree_ids(c)

    def find_offscreen(node: dict[str, Any]) -> None:
        nid = str(node.get("id", ""))
        meta = node_meta[nid]
        if meta["parentId"] is not None:
            r = meta["renderRect"]
            clip = meta["effClip"]
            if r is not None and clip is not None and not rect_intersects(r, clip, eps=0.5):
                entry = {
                    "id": nid,
                    "name": meta["name"],
                    "type": meta["type"],
                    "visible": meta["visible"],
                    "parentId": meta["parentId"],
                    "subtreeNodeCount": meta["subtreeSize"],
                    "renderRect": [round(v, 2) for v in r],
                    "effectiveClip": [round(v, 2) for v in clip],
                }
                if meta["subtreeApprox"]:
                    entry["reason"] = "祖先、自身或未裁剪子层含旋转/翻转变换，请用 get_nodes_info 复核 absoluteBoundingBox（或传入 --abs-bounds）"
                    offscreen_blocks["caution"].append(entry)
                elif meta["isMask"]:
                    entry["reason"] = "自身为蒙版节点，需确认其未作用在视口内兄弟层"
                    offscreen_blocks["caution"].append(entry)
                elif meta["parentAutoLayout"]:
                    entry["reason"] = "位于 Auto Layout 流内，请先对父容器 set_layout_mode(NONE) 冻结坐标再删除"
                    offscreen_blocks["needs_unlock_autolayout"].append(entry)
                else:
                    offscreen_blocks["safe_to_delete"].append(entry)
                    collect_subtree_ids(node)
                return
            # Do not descend into an already-hidden subtree to cherry-pick offscreen fragments;
            # the whole hidden container is classified atomically by find_hidden below.
            if not meta["visible"]:
                return
        for c in children_map.get(nid, []):
            find_offscreen(c)

    find_offscreen(root)

    if offscreen_subtree_ids:
        expandable_containers = [x for x in expandable_containers if x["id"] not in offscreen_subtree_ids]
        single_child_wrappers = [x for x in single_child_wrappers if x["id"] not in offscreen_subtree_ids]
        autolayout_wrappers = [x for x in autolayout_wrappers if x["id"] not in offscreen_subtree_ids]
        redundant_clips = [x for x in redundant_clips if x["id"] not in offscreen_subtree_ids]

    # Top-down hidden layer classification (skipping subtrees already slated for safe offscreen deletion).
    # Only hidden nodes with an external mask relationship to the visible canvas are protected:
    #   - `mask_source_protected`: hidden node itself is `isMask: true` inside a visible parent
    #   - `mask_scope_protected`: hidden sibling placed inside an active visible mask scope
    # Hidden siblings BEFORE the first visible mask, or self-contained hidden containers whose internal
    # masks only mask hidden descendants inside themselves, have ZERO effect on visible layers -> `safe_to_delete`.
    hidden_nodes: dict[str, list[dict[str, Any]]] = {
        "safe_to_delete": [],
        "mask_source_protected": [],
        "mask_scope_protected": [],
    }

    def find_hidden(node: dict[str, Any]) -> None:
        nid = str(node.get("id", ""))
        if nid in offscreen_subtree_ids:
            return
        meta = node_meta[nid]
        if meta["parentId"] is not None and not meta["visible"]:
            entry = {
                "id": nid,
                "name": meta["name"],
                "type": meta["type"],
                "parentId": meta["parentId"],
                "subtreeNodeCount": meta["subtreeSize"],
            }
            if meta["isMask"]:
                entry["reasons"] = ["自身为可见容器内的蒙版节点（isMask: true）"]
                hidden_nodes["mask_source_protected"].append(entry)
            elif meta["inMaskScope"]:
                entry["reasons"] = ["位于可见蒙版作用域内（默认保护不自动删除）"]
                if meta["subtreeHasMask"]:
                    entry["containsInternalMask"] = True
                hidden_nodes["mask_scope_protected"].append(entry)
            else:
                if meta["subtreeHasMask"]:
                    entry["containsInternalMask"] = True
                    entry["note"] = "自身为独立隐藏容器，内部蒙版仅作用于已隐藏子树，对可见画布无影响"
                hidden_nodes["safe_to_delete"].append(entry)
            return
        for c in children_map.get(nid, []):
            find_hidden(c)

    find_hidden(root)

    changed_bbox_hits: list[dict[str, Any]] = []
    if changed_bbox is not None:
        for nid, meta in node_meta.items():
            if meta["parentId"] is None:
                continue
            r = meta["renderRect"]
            if r is not None and rect_intersects(r, changed_bbox, eps=1.0):
                changed_bbox_hits.append({
                    "id": nid,
                    "name": meta["name"],
                    "type": meta["type"],
                    "depth": meta["depth"],
                    "renderRect": [round(v, 2) for v in r],
                })

    return {
        "summary": summary,
        "offscreen_blocks": offscreen_blocks,
        "hidden_nodes": hidden_nodes,
        "expandable_containers": expandable_containers,
        "single_child_wrappers": single_child_wrappers,
        "autolayout_wrappers": autolayout_wrappers,
        "redundant_clips": redundant_clips,
        "naming_audit": naming_audit,
        "aep_risks": aep_risks,
        "effect_candidates": effect_candidates,
        "changed_bbox_hits": changed_bbox_hits if changed_bbox is not None else None,
    }


def parse_bbox(raw: str) -> Rect:
    parts = [float(p.strip()) for p in raw.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("changed-bbox must be 'x1,y1,x2,y2'")
    return (parts[0], parts[1], parts[2], parts[3])


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Analyze a Figma design-context JSON tree for F2A layer tidying."
    )
    parser.add_argument("input", help="Path to get_design_context JSON file, or '-' for stdin")
    parser.add_argument(
        "--abs-bounds",
        type=Path,
        default=None,
        help="Optional get_nodes_info JSON path supplying exact absoluteBoundingBox for rotated/flipped nodes",
    )
    parser.add_argument(
        "--changed-bbox",
        type=parse_bbox,
        default=None,
        help="Optional changed_bbox 'x1,y1,x2,y2' from compare_pixels.py to locate intersecting nodes",
    )
    parser.add_argument(
        "--max-name-len",
        type=int,
        default=24,
        help="Recommended max layer name length excluding control prefixes (default 24)",
    )
    args = parser.parse_args()

    raw_text = sys.stdin.read() if args.input == "-" else Path(args.input).read_text(encoding="utf-8")
    payload = json.loads(raw_text)
    abs_map = (
        load_abs_bounds_map(json.loads(args.abs_bounds.read_text(encoding="utf-8")))
        if args.abs_bounds
        else None
    )
    report = analyze(
        payload,
        changed_bbox=args.changed_bbox,
        max_name_len=args.max_name_len,
        abs_bounds_map=abs_map,
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
