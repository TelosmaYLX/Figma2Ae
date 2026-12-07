"""Deterministic Figma design-tree analyzer for F2A layer tidying.

Consumes JSON exported by F2A MCP `get_design_context(detail="full")` (resolving
`globalVars.styles` deduped `fill`/`stroke`/`effect` references) or `get_node_info`,
with optional `--abs-bounds <get_nodes_info.json>` for exact rotated/flipped bounds.

Reports:
  - Offscreen subtrees (respecting clip chains, shadows/blurs, OUTSIDE strokes,
    unclipped descendant overflow, rotated/flipped bounding boxes, and optional
    exact `absoluteBoundingBox` merge)
  - Hidden layers (`visible: false`): `safe_to_delete` (including self-contained
    discarded hidden containers whose internal masks cannot affect visible layers)
    vs `mask_source_protected` (self `isMask: true` in visible parent) vs
    `mask_scope_protected` (hidden sibling in visible masked parent)
  - Expandable transparent containers (matching F2A `code.js` `_canExpand` + `*` guard),
    single-child wrappers, and Auto Layout pure-layout wrappers
  - Chinese naming audit (auto-generated names, `*`/`[root]` markers, illegal Windows/AE
    characters, reserved F2A suffixes, duplicate siblings, missing blend-mode suffixes)
  - AEP compatibility risks aligned with current F2A capabilities (multi-image fills,
    mixed-radius clips, container raster traps, leaf raster effects like GLASS/LAYER_BLUR,
    complex static blend stacks, editable BACKGROUND_BLUR & image grades, TILE fills,
    unisolated mask scopes)
  - Clip audit (`oversized_clips` vs viewport/parent clip, `redundant_clips` with no overflow)
  - Zero-contribution effect candidates (fast-remove hidden effects, batch-verifiable
    candidates, and `unsafe_skip` for PROGRESSIVE blurs, effect styles, GLASS/NOISE/etc.)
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
RASTER_EFFECTS = {
    "INNER_SHADOW": "内阴影",
    "LAYER_BLUR": "图层模糊",
    "GLASS": "玻璃",
    "NOISE": "噪点",
    "TEXTURE": "纹理",
    "SHADER": "着色器",
}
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


def resolve_field(
    node: dict[str, Any],
    singular: str,
    plural: str,
    styles: dict[str, Any],
) -> Any:
    """Resolve `fills`/`strokes`/`effects` from either inline arrays or Figwright `globalVars.styles` refs."""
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
    v_fills: list[dict[str, Any]],
    v_strokes: list[dict[str, Any]],
    v_effects: list[dict[str, Any]],
) -> bool:
    if parent is None or node.get("type") != "FRAME":
        return False
    if not is_auto_layout(node) or node.get("clipsContent") is True or node.get("isMask") is True:
        return False
    if not is_visible(node) or node.get("locked") is True or is_forced_raster(node):
        return False
    if abs(node_opacity(node) - 1.0) > 1e-6 or node_blend(node) != "PASS_THROUGH":
        return False
    if v_fills or v_strokes or v_effects:
        return False
    children = node.get("children") or []
    if any(c.get("isMask") is True for c in children):
        return False
    return True


def is_pure_text_container(node: dict[str, Any], styles: dict[str, Any]) -> bool:
    if node.get("type") not in CONTAINER_TYPES or node.get("clipsContent") is True:
        return False
    if abs(node_opacity(node) - 1.0) > 1e-6 or node_blend(node) not in ("PASS_THROUGH", "NORMAL"):
        return False
    if (
        visible_list(resolve_field(node, "fill", "fills", styles))
        or visible_list(resolve_field(node, "stroke", "strokes", styles))
        or visible_list(resolve_field(node, "effect", "effects", styles))
    ):
        return False
    has_text = False
    has_other = False

    def walk(m: dict[str, Any], is_self: bool) -> None:
        nonlocal has_text, has_other
        if not is_visible(m):
            return
        if not is_self and node_blend(node) == "NORMAL" and node_blend(m) not in ("NORMAL", "PASS_THROUGH"):
            has_other = True
        if m.get("type") == "TEXT":
            has_text = True
        elif not is_self:
            if (
                visible_list(resolve_field(m, "fill", "fills", styles))
                or visible_list(resolve_field(m, "stroke", "strokes", styles))
                or m.get("isMask") is True
            ):
                has_other = True
        for c in m.get("children") or []:
            walk(c, False)

    walk(node, True)
    return has_text and not has_other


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
        "estimatedPrecompsWithSingleLayer": 0,
        "instanceCount": 0,
        "hiddenCount": 0,
        "autoLayoutCount": 0,
        "autoNamedCount": 0,
        "resolvedStyleTableSize": len(styles),
    }

    expandable_containers: list[dict[str, Any]] = []
    single_child_wrappers: list[dict[str, Any]] = []
    autolayout_wrappers: list[dict[str, Any]] = []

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
        "leaf_raster_effects": [],
        "complex_blend_stacks": [],
        "editable_background_blurs": [],
        "non_editable_background_blurs": [],
        "editable_image_grades": [],
        "tiled_fills": [],
        "mask_scopes": [],
    }
    clip_audit: dict[str, list[dict[str, Any]]] = {
        "oversized_clips": [],
        "redundant_clips": [],
    }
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
    ) -> dict[str, Any]:
        nid = str(node.get("id", ""))
        ntype = str(node.get("type", ""))
        name = str(node.get("name") or "")
        vis = is_visible(node)
        eff_hidden = ancestor_hidden or not vis
        is_root = parent is None
        is_star = is_forced_raster(node)
        child_under_star = under_forced_raster or is_star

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
        if not eff_hidden and not under_forced_raster:
            summary["effectiveVisibleNodes"] += 1
        if ntype in CONTAINER_TYPES and not is_root:
            summary["containerCount"] += 1
            if not eff_hidden and not under_forced_raster:
                if is_star or not is_pure_text_container(node, styles):
                    summary["estimatedPrecompsWithSingleLayer"] += 1
        elif not is_root and not eff_hidden and not under_forced_raster and not node.get("isMask"):
            summary["estimatedPrecompsWithSingleLayer"] += 1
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

        # Naming checks
        if not is_root and AUTO_NAME_RE.match(name.strip()):
            summary["autoNamedCount"] += 1
            naming_audit["auto_named"].append({"id": nid, "name": name, "type": ntype, "depth": depth})
        if is_forced_raster(node):
            naming_audit["starred"].append({"id": nid, "name": name, "type": ntype, "depth": depth})
        if root_prefix(node):
            naming_audit["root_marked"].append({"id": nid, "name": name, "type": ntype})
        if ILLEGAL_CHAR_RE.search(name) or name.endswith((" ", ".")):
            naming_audit["illegal_chars"].append({"id": nid, "name": name, "type": ntype})
        clean_len = len(name[len(root_prefix(node)):].lstrip("*"))
        if clean_len > max_name_len:
            naming_audit["too_long"].append({"id": nid, "name": name, "length": clean_len, "type": ntype})
        if any(name.endswith(suf) for suf in RESERVED_SUFFIXES):
            naming_audit["reserved_suffixes"].append({"id": nid, "name": name, "type": ntype})

        # Blend mode suffix audit
        n_blend = node_blend(node)
        default_blend = "PASS_THROUGH" if ntype in CONTAINER_TYPES else "NORMAL"
        paint_blends = [
            p["blendMode"]
            for p in v_fills + v_strokes
            if isinstance(p.get("blendMode"), str) and p["blendMode"] not in ("NORMAL", "PASS_THROUGH")
        ]
        effective_blend = n_blend if n_blend != default_blend else (paint_blends[0] if paint_blends else None)
        if effective_blend and effective_blend in BLEND_CN and not is_root:
            cn = BLEND_CN[effective_blend]
            expected_suffix = f"（{cn}）"
            if not name.endswith(expected_suffix):
                naming_audit["missing_blend_suffix"].append({
                    "id": nid,
                    "name": name,
                    "type": ntype,
                    "visible": not eff_hidden,
                    "blendMode": effective_blend,
                    "expectedSuffix": expected_suffix,
                    "source": "node" if n_blend != default_blend else "paint",
                })

        children = node.get("children") or []
        children_map[nid] = children
        if children:
            by_name: dict[str, list[str]] = {}
            for c in children:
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

        # Paints & fills audit (descendants of `*` forced-raster groups are already baked into 1 PNG)
        img_fills = [p for p in v_fills if p.get("type") == "IMAGE"]
        if len(img_fills) >= 2 and not eff_hidden and not child_under_star:
            aep_risks["multi_image_fills"].append({"id": nid, "name": name, "type": ntype, "imageFillCount": len(img_fills)})
        has_grade = False
        for p in img_fills:
            if has_image_adjustments(p):
                has_grade = True
                if not eff_hidden and not child_under_star:
                    aep_risks["editable_image_grades"].append({
                        "id": nid,
                        "name": name,
                        "type": ntype,
                        "filters": p.get("filters"),
                        "filtersApplied": p.get("filtersApplied") is True,
                        "note": "AE 交付可开启 preserveImageFilters 原生保留，Web/Lottie 交付需栅格化",
                    })
                break
        if any(p.get("scaleMode") == "TILE" for p in img_fills) and not eff_hidden and not child_under_star:
            aep_risks["tiled_fills"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "note": "F2A 已自动走 fillOnly 单独渲染平铺填充，无需拆分容器",
            })

        if node.get("clipsContent") is True and has_mixed_radii(node) and not eff_hidden and not child_under_star:
            aep_risks["mixed_radius_clips"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "cornerRadii": node.get("cornerRadii"),
                "note": "F2A AEP 裁剪遮罩仅取 topLeftRadius，需改用独立圆角遮罩或局部处理",
            })

        # Effects audit
        style_ids = node.get("styleIds") if isinstance(node.get("styleIds"), dict) else {}
        has_effect_style = bool(style_ids.get("effect"))
        opaque_self = has_opaque_fill(v_fills)

        unsupported_paints = [UNSUPPORTED_PAINTS[p["type"]] for p in v_fills + v_strokes if p.get("type") in UNSUPPORTED_PAINTS]
        raster_fx_names = [RASTER_EFFECTS[e["type"]] for e in v_effects if e.get("type") in RASTER_EFFECTS]
        if ntype in CONTAINER_TYPES and children and (unsupported_paints or raster_fx_names) and not child_under_star and not eff_hidden:
            aep_risks["container_raster_traps"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "reasons": unsupported_paints + raster_fx_names,
                "childCount": len(children),
                "suggestion": "容器级不可导效果会连带栅格化全部子层：含可动前景则抽离 *底框，纯静态投影/纹理组则直接标 * 收敛",
            })
        elif ntype not in CONTAINER_TYPES and raster_fx_names and not child_under_star and not eff_hidden:
            aep_risks["leaf_raster_effects"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "effects": [
                    {"type": e.get("type"), "radius": e.get("radius")}
                    for e in v_effects
                    if e.get("type") in RASTER_EFFECTS
                ],
                "note": "叶子级不可原生写入 AEP 的特效（导出时自动转 PNG；若属静态组合底框如 GLASS+纹理+边框，建议局部归组标 *）",
            })

        bg_blurs = [e for e in v_effects if e.get("type") == "BACKGROUND_BLUR"]
        if bg_blurs and not child_under_star and not eff_hidden:
            has_visible_nonzero_fill = any(
                (p.get("opacity", 1) if isinstance(p.get("opacity", 1), (int, float)) else 1) > 0
                for p in v_fills
            )
            editable_ok = (
                ntype != "TEXT"
                and not node.get("isMask")
                and not in_mask_scope
                and has_visible_nonzero_fill
            )
            entry = {
                "id": nid,
                "name": name,
                "type": ntype,
                "progressive": any(is_progressive_blur(e) for e in bg_blurs),
                "ancestorBlocksBackdrop": ancestor_blocks_backdrop,
            }
            if editable_ok:
                entry["note"] = "AE 交付开启 preserveBackgroundBlur 可原生保留；Web/Lottie 交付需抽离底板标 *"
                aep_risks["editable_background_blurs"].append(entry)
            else:
                entry["note"] = "不满足原生背景模糊导出条件，需抽离底板或局部标 *"
                aep_risks["non_editable_background_blurs"].append(entry)

        # Effect removal candidates (Strategy D, visible non-starred-interior layers only)
        if not eff_hidden and not under_forced_raster:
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
                        "id": nid, "name": name, "effectIndex": idx, "type": etype, "layerVisible": True,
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
        blend_descendants = 0
        blur_descendants = 0
        grade_descendants = 0
        has_text_descendant = ntype == "TEXT"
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
                blend_descendants += c_info["blendCount"]
                blur_descendants += c_info["blurCount"]
                grade_descendants += c_info["gradeCount"]
                has_text_descendant = has_text_descendant or c_info["hasText"]

        # Complex static blend/blur stack detection (for non-root, non-starred containers without TEXT).
        # A `*` forced-raster node exports as 1 flattened PNG, so its interior blends/blurs/grades do NOT bubble up.
        own_is_blend = 1 if (not eff_hidden and effective_blend and effective_blend in BLEND_CN) else 0
        own_is_blur = 1 if (not eff_hidden and any(e.get("type") in ("LAYER_BLUR", "GLASS") for e in v_effects)) else 0
        own_is_grade = 1 if (not eff_hidden and has_grade) else 0
        if is_star or under_forced_raster:
            total_blends = own_is_blend if (is_star and not under_forced_raster) else 0
            total_blurs = 0
            total_grades = 0
            has_text_descendant = False
        else:
            total_blends = own_is_blend + blend_descendants
            total_blurs = own_is_blur + blur_descendants
            total_grades = own_is_grade + grade_descendants

        if (
            not is_root
            and not eff_hidden
            and not child_under_star
            and ntype in CONTAINER_TYPES
            and len(children) >= 3
            and total_blends >= 3
            and not has_text_descendant
        ):
            aep_risks["complex_blend_stacks"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "depth": depth,
                "childCount": len(children),
                "blendLayerCount": total_blends,
                "blurLayerCount": total_blurs,
                "gradedImageCount": total_grades,
                "suggestion": "无文本的多层混合/模糊/调色堆叠：若属纯静态底纹/纹理，建议收拢局部闭环组标 *，避免 AEP 预合成爆炸与跨遮罩色偏",
            })

        # Clip audit: oversized clips & redundant clips (skip interiors of `*` groups, but still check `*` node itself)
        if not is_root and not eff_hidden and not under_forced_raster and node.get("clipsContent") is True and geom is not None:
            gw = geom[2] - geom[0]
            gh = geom[3] - geom[1]
            ref_clip = eff_clip or root_viewport
            rw = max(1.0, ref_clip[2] - ref_clip[0])
            rh = max(1.0, ref_clip[3] - ref_clip[1])
            if gw > rw * 1.25 + 20 or gh > rh * 1.25 + 20:
                clip_audit["oversized_clips"].append({
                    "id": nid,
                    "name": name,
                    "type": ntype,
                    "size": [round(gw, 1), round(gh, 1)],
                    "effectiveClipSize": [round(rw, 1), round(rh, 1)],
                    "note": "裁剪画框远超有效可见区，导出 AEP 会生成巨型预合成并偏移锚点，建议收缩画框或合图收口",
                })
            elif (
                not is_star
                and visible_children_union is not None
                and rect_contains(geom, visible_children_union, eps=0.5)
                and not v_fills
                and not v_strokes
                and not node.get("cornerRadius")
                and not has_mixed_radii(node)
            ):
                clip_audit["redundant_clips"].append({
                    "id": nid,
                    "name": name,
                    "type": ntype,
                    "size": [round(gw, 1), round(gh, 1)],
                    "note": "所有可见子层均未超出该画框边界且无圆角/底色，可关闭 clipsContent 避免多余裁剪遮罩",
                })

        final_render = own_render if node.get("clipsContent") is True else subtree_render
        if node.get("clipsContent") is True and own_render is not None and geom is not None:
            final_render = rect_union(geom, own_render)

        if not eff_hidden and not under_forced_raster:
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
            elif is_autolayout_pure_wrapper(node, parent, v_fills, v_strokes, v_effects):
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
            "parentHasMask": bool(parent and any(s.get("isMask") is True for s in (parent.get("children") or []))),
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
            "blendCount": total_blends,
            "blurCount": total_blurs,
            "gradeCount": total_grades,
            "hasText": has_text_descendant,
        }

    first_pass(root, None, 0, 0.0, 0.0, root_viewport, False, False, False, False)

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

    # Top-down hidden layer classification (skipping subtrees already slated for safe offscreen deletion).
    # Only hidden nodes with an external mask relationship to the visible canvas are protected:
    #   - `mask_source_protected`: hidden node itself is `isMask: true` inside a visible parent
    #   - `mask_scope_protected`: hidden sibling inside a visible parent that has a mask
    # A self-contained hidden container (e.g. a discarded legacy folder) whose internal mask only
    # masks hidden descendants inside itself has ZERO effect on visible layers -> `safe_to_delete`.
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
            elif meta["inMaskScope"] or meta["parentHasMask"]:
                entry["reasons"] = ["所在可见同级存在蒙版作用域关系（非蒙版源本身，默认保护不自动删除）"]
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
        "naming_audit": naming_audit,
        "aep_risks": aep_risks,
        "clip_audit": clip_audit,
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
