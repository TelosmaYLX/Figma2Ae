"""Deterministic Figma design-tree analyzer for F2A layer tidying.

Consumes JSON exported by F2A MCP `get_design_context(detail="full")` (or `get_node_info`)
and reports:
  - Offscreen subtrees (respecting clip chains, shadows/blurs, OUTSIDE strokes,
    unclipped descendant overflow, and rotated/flipped bounding boxes)
  - Hidden layers (`visible: false`): auto-deletable whole blocks vs mask-related
    hidden nodes (`mask_protected`, never auto-deleted)
  - Expandable transparent containers (matching F2A `code.js` `_canExpand` + `*` guard)
    and Auto Layout pure-layout wrappers
  - Chinese naming audit (auto-generated names, `*`/`[root]` markers, illegal Windows/AE
    characters, reserved F2A suffixes, duplicate siblings, missing blend-mode suffixes)
  - AEP compatibility risks aligned with current F2A capabilities (multi-image fills,
    mixed-radius clips, container raster traps, editable BACKGROUND_BLUR & image grades,
    TILE fills, unisolated mask scopes)
  - Zero-contribution effect candidates (splitting fast-remove hidden effects,
    batch-verifiable candidates, and unsafe-to-toggle effects such as PROGRESSIVE blurs,
    effect styles, or GLASS/NOISE/TEXTURE/SHADER)
  - Optional spatial intersection lookup against `compare_pixels.py`'s `changed_bbox`

Standard library only (Python 3.9+).
"""
from __future__ import annotations

import argparse
import json
import math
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
CONTAINER_RASTER_EFFECTS = {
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


def visible_list(items: Any) -> list[dict[str, Any]]:
    if not isinstance(items, list):
        return []
    return [item for item in items if isinstance(item, dict) and item.get("visible", True) is not False]


def has_opaque_fill(node: dict[str, Any]) -> bool:
    fills = visible_list(node.get("fills"))
    for p in fills:
        if p.get("blendMode") not in (None, "NORMAL"):
            continue
        op = p.get("opacity", 1)
        if isinstance(op, (int, float)) and op < 0.999:
            continue
        ptype = p.get("type")
        if ptype == "SOLID":
            color = p.get("color")
            if isinstance(color, dict) and isinstance(color.get("a"), (int, float)) and color["a"] < 0.999:
                continue
            return True
        if isinstance(ptype, str) and ptype.startswith("GRADIENT_"):
            stops = p.get("gradientStops") or []
            if stops and all(
                not isinstance(s.get("color"), dict) or s["color"].get("a", 1) >= 0.999
                for s in stops
            ):
                return True
    return False


def has_image_adjustments(paint: dict[str, Any]) -> bool:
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


def stroke_outset(node: dict[str, Any]) -> float:
    if not visible_list(node.get("strokes")):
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


def effect_outset(node: dict[str, Any]) -> tuple[float, float, float, float]:
    left = top = right = bottom = 0.0
    for e in visible_list(node.get("effects")):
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
        elif etype in ("TEXTURE", "GLASS"):
            r = float(e.get("radius", 0) or 0)
            left = max(left, r)
            top = max(top, r)
            right = max(right, r)
            bottom = max(bottom, r)
    return (left, top, right, bottom)


def load_root(payload: Any) -> dict[str, Any]:
    if isinstance(payload, dict):
        if isinstance(payload.get("nodes"), list) and payload["nodes"]:
            return payload["nodes"][0]
        if isinstance(payload.get("node"), dict):
            return payload["node"]
        if "id" in payload and "type" in payload:
            return payload
    if isinstance(payload, list) and payload and isinstance(payload[0], dict):
        return payload[0]
    raise ValueError("Unsupported JSON structure: expected get_design_context or get_node_info root node.")


def own_geometry_rect(
    node: dict[str, Any],
    origin_x: float,
    origin_y: float,
    root_abs_origin: tuple[float, float] | None,
) -> Rect | None:
    # Direct absoluteBoundingBox (from get_node_info) is exact in canvas space.
    abs_bb = node.get("absoluteBoundingBox")
    if isinstance(abs_bb, dict) and all(isinstance(abs_bb.get(k), (int, float)) for k in ("x", "y", "width", "height")):
        ox, oy = root_abs_origin or (0.0, 0.0)
        x = float(abs_bb["x"]) - ox
        y = float(abs_bb["y"]) - oy
        return (x, y, x + float(abs_bb["width"]), y + float(abs_bb["height"]))

    x = node.get("x")
    y = node.get("y")
    w = node.get("width")
    h = node.get("height")
    if not all(isinstance(v, (int, float)) for v in (x, y, w, h)):
        return None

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
    return rect


def can_expand_node(node: dict[str, Any], parent: dict[str, Any] | None) -> bool:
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
    if visible_list(node.get("fills")) or visible_list(node.get("strokes")) or visible_list(node.get("effects")):
        return False
    if node.get("fills") == "mixed" or node.get("strokes") == "mixed":
        return False
    children = node.get("children") or []
    if any(c.get("isMask") is True for c in children):
        return False
    siblings = parent.get("children") or []
    if any(s.get("isMask") is True for s in siblings):
        return False
    return True


def is_autolayout_pure_wrapper(node: dict[str, Any], parent: dict[str, Any] | None) -> bool:
    if parent is None or node.get("type") != "FRAME":
        return False
    if not is_auto_layout(node) or node.get("clipsContent") is True or node.get("isMask") is True:
        return False
    if not is_visible(node) or node.get("locked") is True or is_forced_raster(node):
        return False
    if abs(node_opacity(node) - 1.0) > 1e-6 or node_blend(node) != "PASS_THROUGH":
        return False
    if visible_list(node.get("fills")) or visible_list(node.get("strokes")) or visible_list(node.get("effects")):
        return False
    children = node.get("children") or []
    if any(c.get("isMask") is True for c in children):
        return False
    return True


def is_pure_text_container(node: dict[str, Any]) -> bool:
    if node.get("type") not in CONTAINER_TYPES or node.get("clipsContent") is True:
        return False
    if abs(node_opacity(node) - 1.0) > 1e-6 or node_blend(node) not in ("PASS_THROUGH", "NORMAL"):
        return False
    if visible_list(node.get("fills")) or visible_list(node.get("strokes")) or visible_list(node.get("effects")):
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
            if visible_list(m.get("fills")) or visible_list(m.get("strokes")) or m.get("isMask") is True:
                has_other = True
        for c in m.get("children") or []:
            walk(c, False)

    walk(node, True)
    return has_text and not has_other


def analyze(root: dict[str, Any], changed_bbox: Rect | None = None, max_name_len: int = 24) -> dict[str, Any]:
    abs_root = root.get("absoluteBoundingBox")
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
        "maxDepth": 0,
        "containerCount": 0,
        "estimatedPrecompsWithSingleLayer": 0,
        "instanceCount": 0,
        "hiddenCount": 0,
        "autoLayoutCount": 0,
        "autoNamedCount": 0,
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
        "editable_background_blurs": [],
        "non_editable_background_blurs": [],
        "editable_image_grades": [],
        "tiled_fills": [],
        "mask_scopes": [],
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
        ancestor_al: bool,
        ancestor_non_identity: bool,
        ancestor_blocks_backdrop: bool,
        in_mask_scope: bool,
    ) -> Rect | None:
        nid = str(node.get("id", ""))
        ntype = str(node.get("type", ""))
        name = str(node.get("name") or "")
        vis = is_visible(node)
        eff_hidden = ancestor_hidden or not vis
        is_root = parent is None

        summary["totalNodes"] += 1
        summary["maxDepth"] = max(summary["maxDepth"], depth)
        if not vis:
            summary["hiddenCount"] += 1
        if ntype == "INSTANCE":
            summary["instanceCount"] += 1
        if ntype in CONTAINER_TYPES and not is_root:
            summary["containerCount"] += 1
            if not eff_hidden and not is_pure_text_container(node):
                summary["estimatedPrecompsWithSingleLayer"] += 1
        elif not is_root and not eff_hidden and not node.get("isMask"):
            summary["estimatedPrecompsWithSingleLayer"] += 1
        if is_auto_layout(node):
            summary["autoLayoutCount"] += 1

        # Own geometry in root-relative coordinates
        if is_root:
            geom: Rect | None = root_viewport
            child_ox, child_oy = 0.0, 0.0
        else:
            geom = own_geometry_rect(node, origin_x, origin_y, root_abs_origin)
            # GROUP shares nearest non-GROUP ancestor coordinate origin in Figma.
            if ntype == "GROUP":
                child_ox, child_oy = origin_x, origin_y
            else:
                nx = float(node.get("x") or 0)
                ny = float(node.get("y") or 0)
                child_ox, child_oy = origin_x + nx, origin_y + ny

        own_render = geom
        if own_render is not None:
            s_out = stroke_outset(node)
            el, et, er, eb = effect_outset(node)
            own_render = rect_expand(own_render, max(s_out, el), max(s_out, et), max(s_out, er), max(s_out, eb))

        # Child clip region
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
            for p in visible_list(node.get("fills")) + visible_list(node.get("strokes"))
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
                    "blendMode": effective_blend,
                    "expectedSuffix": expected_suffix,
                    "source": "node" if n_blend != default_blend else "paint",
                })

        # Duplicate siblings check inside this container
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

        # Mask scope check
        mask_indices = [idx for idx, c in enumerate(children) if c.get("isMask") is True and is_visible(c)]
        if mask_indices:
            aep_risks["mask_scopes"].append({
                "parentId": nid,
                "parentName": name,
                "maskNodeIds": [str(children[idx].get("id")) for idx in mask_indices],
                "childCount": len(children),
                "hasSiblingsBeforeFirstMask": mask_indices[0] > 0,
            })

        # Paints & fills audit
        v_fills = visible_list(node.get("fills"))
        v_strokes = visible_list(node.get("strokes"))
        img_fills = [p for p in v_fills if p.get("type") == "IMAGE"]
        if len(img_fills) >= 2:
            aep_risks["multi_image_fills"].append({"id": nid, "name": name, "type": ntype, "imageFillCount": len(img_fills)})
        for p in img_fills:
            if has_image_adjustments(p):
                aep_risks["editable_image_grades"].append({
                    "id": nid,
                    "name": name,
                    "type": ntype,
                    "filters": p.get("filters"),
                    "note": "AE 交付可开启 preserveImageFilters 原生保留，Web/Lottie 交付需栅格化",
                })
                break
        if any(p.get("scaleMode") == "TILE" for p in img_fills):
            aep_risks["tiled_fills"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "note": "F2A 已自动走 fillOnly 单独渲染平铺填充，无需拆分容器",
            })

        # Mixed-radius clip check
        if node.get("clipsContent") is True and has_mixed_radii(node):
            aep_risks["mixed_radius_clips"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "cornerRadii": node.get("cornerRadii"),
                "note": "F2A AEP 裁剪遮罩仅取 topLeftRadius，需改用独立圆角遮罩或局部处理",
            })

        # Effects audit (AEP compatibility + Strategy D candidates)
        raw_effects = node.get("effects") if isinstance(node.get("effects"), list) else []
        style_ids = node.get("styleIds") if isinstance(node.get("styleIds"), dict) else {}
        has_effect_style = bool(style_ids.get("effect"))
        opaque_self = has_opaque_fill(node)

        vis_effects = [e for e in raw_effects if isinstance(e, dict) and e.get("visible", True) is not False]
        unsupported_paints = [UNSUPPORTED_PAINTS[p["type"]] for p in v_fills + v_strokes if p.get("type") in UNSUPPORTED_PAINTS]
        container_trap_fx = [CONTAINER_RASTER_EFFECTS[e["type"]] for e in vis_effects if e.get("type") in CONTAINER_RASTER_EFFECTS]
        if ntype in CONTAINER_TYPES and children and (unsupported_paints or container_trap_fx) and not is_forced_raster(node):
            aep_risks["container_raster_traps"].append({
                "id": nid,
                "name": name,
                "type": ntype,
                "reasons": unsupported_paints + container_trap_fx,
                "childCount": len(children),
                "suggestion": "抽离容器背景为独立底层 *底框，释放前景子图层可动画能力",
            })

        bg_blurs = [e for e in vis_effects if e.get("type") == "BACKGROUND_BLUR"]
        if bg_blurs and not is_forced_raster(node):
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

        # Effect removal candidates (Strategy D)
        for idx, eff in enumerate(raw_effects):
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
                col = eff.get("color") or {}
                if isinstance(col, dict) and float(col.get("a", 1) or 0) <= 0:
                    reasons.append("阴影透明度为 0")
                off = eff.get("offset") or {}
                if radius <= 0 and float(eff.get("spread", 0) or 0) <= 0 and float(off.get("x", 0) or 0) == 0 and float(off.get("y", 0) or 0) == 0:
                    reasons.append("阴影半径/扩散/偏移全为 0")
            if eff_hidden or node_opacity(node) <= 0:
                reasons.append("所在图层隐藏或透明度为 0")
            if reasons:
                effect_candidates["verify_candidates"].append({
                    "id": nid, "name": name, "effectIndex": idx, "type": etype,
                    "radius": radius, "reasons": reasons,
                })

        # Recurse children (bottom-up for render bounds & expandable containers)
        this_blocks_backdrop = ancestor_blocks_backdrop or (
            not is_root
            and ntype in CONTAINER_TYPES
            and (
                n_blend != "PASS_THROUGH"
                or abs(node_opacity(node) - 1.0) > 1e-6
                or node.get("clipsContent") is True
                or bool(v_fills)
                or bool(v_strokes)
                or bool(vis_effects)
                or bool(mask_indices)
            )
        )

        subtree_render = own_render
        active_mask = in_mask_scope
        for c in children:
            if is_visible(c) and (c.get("isMask") is True or (c.get("type") in CONTAINER_TYPES and c.get("clipsContent") is True)):
                active_mask = c.get("isMask") is True
            c_render = first_pass(
                c,
                node,
                depth + 1,
                child_ox,
                child_oy,
                child_clip,
                eff_hidden,
                ancestor_al or is_auto_layout(node),
                non_identity,
                this_blocks_backdrop,
                active_mask,
            )
            if node.get("clipsContent") is not True:
                subtree_render = rect_union(subtree_render, c_render)

        # Effective render bounds of this node (clamped by own clip if clipsContent is true)
        final_render = own_render if node.get("clipsContent") is True else subtree_render
        if node.get("clipsContent") is True and own_render is not None and geom is not None:
            # Own drop shadow / outside stroke can still extend beyond own clip box
            final_render = rect_union(geom, own_render)

        # Bottom-up expandable container collection
        if can_expand_node(node, parent):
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
        elif is_autolayout_pure_wrapper(node, parent):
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
            "effClip": eff_clip,
            "geom": geom,
            "renderRect": final_render,
            "subtreeSize": 1 + sum(node_meta[str(c.get("id", ""))]["subtreeSize"] for c in children),
        }
        return final_render

    first_pass(root, None, 0, 0.0, 0.0, root_viewport, False, False, False, False, False)

    # Top-down offscreen whole-block detection (prefer removing outermost offscreen subtrees)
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
                    "parentId": meta["parentId"],
                    "subtreeNodeCount": meta["subtreeSize"],
                    "renderRect": [round(v, 2) for v in r],
                    "effectiveClip": [round(v, 2) for v in clip],
                }
                if meta["nonIdentity"]:
                    entry["reason"] = "祖先或自身含旋转/翻转变换，删除前请复核 absoluteBoundingBox"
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
                return  # Whole subtree is offscreen; do not descend further.
        for c in children_map.get(nid, []):
            find_offscreen(c)

    find_offscreen(root)

    # Exclude subtrees already slated for whole-block offscreen deletion from wrapper expansion lists.
    if offscreen_subtree_ids:
        expandable_containers = [x for x in expandable_containers if x["id"] not in offscreen_subtree_ids]
        single_child_wrappers = [x for x in single_child_wrappers if x["id"] not in offscreen_subtree_ids]
        autolayout_wrappers = [x for x in autolayout_wrappers if x["id"] not in offscreen_subtree_ids]

    # Top-down hidden layer classification (skipping subtrees already slated for offscreen deletion).
    # Any hidden layer involved in a mask relationship (isMask itself, subtree contains a mask, or
    # sits inside a mask scope / sibling mask chain) is protected from automatic deletion.
    hidden_nodes: dict[str, list[dict[str, Any]]] = {
        "safe_to_delete": [],
        "mask_protected": [],
    }

    def find_hidden(node: dict[str, Any]) -> None:
        nid = str(node.get("id", ""))
        if nid in offscreen_subtree_ids:
            return
        meta = node_meta[nid]
        if meta["parentId"] is not None and not meta["visible"]:
            reasons: list[str] = []
            if meta["isMask"]:
                reasons.append("自身为蒙版节点（isMask: true）")
            elif meta["subtreeHasMask"]:
                reasons.append("子树内包含蒙版节点")
            if meta["inMaskScope"] or meta["parentHasMask"]:
                reasons.append("所在同级存在蒙版作用域关系")
            entry = {
                "id": nid,
                "name": meta["name"],
                "type": meta["type"],
                "parentId": meta["parentId"],
                "subtreeNodeCount": meta["subtreeSize"],
            }
            if reasons:
                entry["reasons"] = reasons
                hidden_nodes["mask_protected"].append(entry)
            else:
                hidden_nodes["safe_to_delete"].append(entry)
            return  # Whole hidden subtree handled as one unit.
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
    root = load_root(payload)
    report = analyze(root, changed_bbox=args.changed_bbox, max_name_len=args.max_name_len)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
