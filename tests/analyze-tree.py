"""Unit tests for skills/f2a-figma-layer-tidy/scripts/analyze_tree.py."""
from __future__ import annotations

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "skills" / "f2a-figma-layer-tidy" / "scripts" / "analyze_tree.py"
spec = importlib.util.spec_from_file_location("analyze_tree", SCRIPT)
mod = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(mod)


def sample_tree() -> dict:
    return {
        "nodes": [
            {
                "id": "1:0",
                "name": "[root] 活动弹窗",
                "type": "FRAME",
                "x": 0,
                "y": 0,
                "width": 750,
                "height": 1000,
                "clipsContent": True,
                "children": [
                    # 1) Whole offscreen block (safe to delete)
                    {
                        "id": "1:10",
                        "name": "屏外旧区块",
                        "type": "FRAME",
                        "x": 0,
                        "y": 1200,
                        "width": 750,
                        "height": 300,
                        "clipsContent": False,
                        "children": [
                            {"id": "1:11", "name": "Frame 123", "type": "RECTANGLE", "x": 10, "y": 10, "width": 50, "height": 50}
                        ],
                    },
                    # 2) Node placed outside viewport, but DROP_SHADOW bleeds into viewport -> MUST NOT be offscreen
                    {
                        "id": "1:20",
                        "name": "边缘投影光晕",
                        "type": "RECTANGLE",
                        "x": 0,
                        "y": 1020,
                        "width": 200,
                        "height": 40,
                        "effects": [
                            {"type": "DROP_SHADOW", "visible": True, "radius": 40, "spread": 0, "offset": {"x": 0, "y": -10}, "color": {"r": 0, "g": 0, "b": 0, "a": 0.5}}
                        ],
                    },
                    # 3) Offscreen child inside an Auto Layout container -> needs_unlock_autolayout
                    {
                        "id": "1:30",
                        "name": "滚动列表",
                        "type": "FRAME",
                        "x": 20,
                        "y": 100,
                        "width": 710,
                        "height": 600,
                        "clipsContent": True,
                        "layout": {"mode": "VERTICAL"},
                        "children": [
                            {"id": "1:31", "name": "列表项", "type": "RECTANGLE", "x": 0, "y": 0, "width": 700, "height": 120},
                            {"id": "1:32", "name": "列表项", "type": "RECTANGLE", "x": 0, "y": 750, "width": 700, "height": 120},
                            # Auto Layout child inside a styled/clipping Auto Layout parent cannot expand via expand_containers
                            {
                                "id": "1:33",
                                "name": "嵌套流容器",
                                "type": "FRAME",
                                "x": 0,
                                "y": 140,
                                "width": 700,
                                "height": 100,
                                "clipsContent": False,
                                "layout": {"mode": "HORIZONTAL"},
                                "children": [
                                    {"id": "1:34", "name": "流内项", "type": "RECTANGLE", "x": 0, "y": 0, "width": 100, "height": 50}
                                ],
                            },
                        ],
                    },
                    # 4) Expandable single-child transparent wrapper + nested starred group (starred must NOT expand, interior naming skipped)
                    {
                        "id": "1:40",
                        "name": "Frame 999",
                        "type": "FRAME",
                        "x": 50,
                        "y": 50,
                        "width": 200,
                        "height": 100,
                        "clipsContent": False,
                        "children": [
                            {
                                "id": "1:41",
                                "name": "*氛围纹理",
                                "type": "GROUP",
                                "x": 0,
                                "y": 0,
                                "width": 200,
                                "height": 100,
                                "children": [
                                    {"id": "1:42", "name": "Frame 888", "type": "RECTANGLE", "x": 0, "y": 0, "width": 100, "height": 50, "blendMode": "SOFT_LIGHT"}
                                ],
                            }
                        ],
                    },
                    # 5) Pure Auto Layout wrapper; visible layer with reserved suffix `_投影`, `%` and `/` illegal chars
                    {
                        "id": "1:50",
                        "name": "纯排版壳",
                        "type": "FRAME",
                        "x": 100,
                        "y": 200,
                        "width": 300,
                        "height": 80,
                        "clipsContent": False,
                        "layout": {"mode": "HORIZONTAL"},
                        "children": [
                            {"id": "1:51", "name": "标题_投影", "type": "TEXT", "x": 0, "y": 0, "width": 120, "height": 30},
                            {"id": "1:52", "name": "50%折扣", "type": "TEXT", "x": 130, "y": 0, "width": 80, "height": 30},
                            {"id": "1:53", "name": "装饰/高光", "type": "RECTANGLE", "x": 220, "y": 0, "width": 40, "height": 40, "blendMode": "SOFT_LIGHT"},
                        ],
                    },
                    # 6) Effects & AEP risks: container BACKGROUND_BLUR (trap + background_blurs), progressive blur (unsafe_skip), opaque blur (verify_candidate), hidden shadow (fast_remove), style-bound (unsafe_skip)
                    {
                        "id": "1:60",
                        "name": "玻璃卡片",
                        "type": "FRAME",
                        "x": 100,
                        "y": 320,
                        "width": 400,
                        "height": 200,
                        "clipsContent": True,
                        "cornerRadius": "mixed",
                        "cornerRadii": {"topLeft": 16, "topRight": 16, "bottomRight": 0, "bottomLeft": 0},
                        "fills": [
                            {"type": "SOLID", "visible": True, "opacity": 1, "color": {"r": 1, "g": 1, "b": 1, "a": 1}},
                        ],
                        "effects": [
                            {"type": "BACKGROUND_BLUR", "visible": True, "radius": 20},
                            {"type": "BACKGROUND_BLUR", "visible": True, "radius": 30, "blurType": "PROGRESSIVE", "startRadius": 0},
                            {"type": "DROP_SHADOW", "visible": False, "radius": 8, "offset": {"x": 0, "y": 4}, "color": {"r": 0, "g": 0, "b": 0, "a": 0.4}},
                        ],
                        "children": [
                            {
                                "id": "1:61",
                                "name": "双图叠层",
                                "type": "RECTANGLE",
                                "x": 10,
                                "y": 10,
                                "width": 100,
                                "height": 100,
                                "fills": [
                                    {"type": "IMAGE", "visible": True, "scaleMode": "FILL", "filters": {"exposure": 0.25}},
                                    {"type": "IMAGE", "visible": True, "scaleMode": "TILE"},
                                ],
                                "styleIds": {"effect": "S:abc,"},
                                "effects": [{"type": "DROP_SHADOW", "visible": True, "radius": 6, "offset": {"x": 0, "y": 2}, "color": {"r": 0, "g": 0, "b": 0, "a": 0.3}}],
                            }
                        ],
                    },
                    # 7) Container raster trap (INNER_SHADOW on parent with visible children)
                    {
                        "id": "1:70",
                        "name": "内阴影按钮",
                        "type": "FRAME",
                        "x": 200,
                        "y": 700,
                        "width": 240,
                        "height": 64,
                        "fills": [{"type": "SOLID", "visible": True, "color": {"r": 0.2, "g": 0.4, "b": 1, "a": 1}}],
                        "effects": [{"type": "INNER_SHADOW", "visible": True, "radius": 6, "offset": {"x": 0, "y": 2}, "color": {"r": 1, "g": 1, "b": 1, "a": 0.4}}],
                        "children": [
                            {"id": "1:71", "name": "按钮文案", "type": "TEXT", "x": 40, "y": 18, "width": 160, "height": 28}
                        ],
                    },
                    # 8) Visible-area ordinary hidden block -> hidden_nodes.safe_to_delete (naming skipped)
                    {
                        "id": "1:80",
                        "name": "Frame 777",
                        "type": "GROUP",
                        "visible": False,
                        "x": 100,
                        "y": 100,
                        "width": 120,
                        "height": 40,
                        "children": [
                            {"id": "1:81", "name": "Rectangle 1", "type": "RECTANGLE", "x": 0, "y": 0, "width": 120, "height": 40, "blendMode": "SCREEN"}
                        ],
                    },
                    # 9) Self-contained hidden container whose internal mask only masks its own hidden descendants -> safe_to_delete
                    {
                        "id": "1:82",
                        "name": "废弃旧版隐藏蒙版组",
                        "type": "GROUP",
                        "visible": False,
                        "x": 100,
                        "y": 160,
                        "width": 120,
                        "height": 60,
                        "children": [
                            {"id": "1:83", "name": "内部遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 0, "width": 120, "height": 60},
                            {"id": "1:84", "name": "被罩图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 120, "height": 60},
                            {"id": "1:85", "name": "内部屏外遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 2000, "width": 120, "height": 60},
                            {"id": "1:86", "name": "内部屏外子图", "type": "RECTANGLE", "x": 0, "y": 2000, "width": 120, "height": 60},
                            {"id": "1:87", "name": "内部空壳", "type": "GROUP", "x": 0, "y": 0, "width": 50, "height": 50, "children": [
                                {"id": "1:88", "name": "子图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 50, "height": 50},
                            ]},
                        ],
                    },
                    # 10) Mask group: hidden sibling BEFORE mask -> safe_to_delete; hidden mask -> mask_source_protected; hidden siblings AFTER mask -> mask_scope_protected
                    {
                        "id": "1:90",
                        "name": "主视觉_遮罩组",
                        "type": "GROUP",
                        "x": 300,
                        "y": 100,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {"id": "1:90b", "name": "蒙版前隐藏草稿", "type": "RECTANGLE", "visible": False, "x": 0, "y": 0, "width": 50, "height": 50},
                            {"id": "1:91", "name": "主遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 0, "width": 200, "height": 200},
                            {"id": "1:92", "name": "主遮罩", "type": "RECTANGLE", "visible": False, "x": 10, "y": 10, "width": 100, "height": 100},
                            {"id": "1:93", "name": "Rectangle 93", "type": "RECTANGLE", "isMask": True, "visible": False, "x": 0, "y": 0, "width": 200, "height": 200},
                            {
                                "id": "1:94",
                                "name": "蒙版内隐藏备选组",
                                "type": "GROUP",
                                "visible": False,
                                "x": 10,
                                "y": 10,
                                "width": 100,
                                "height": 100,
                                "children": [
                                    {"id": "1:95", "name": "内部小遮罩", "type": "RECTANGLE", "isMask": True, "x": 10, "y": 10, "width": 100, "height": 100},
                                    {"id": "1:96", "name": "内部小图", "type": "RECTANGLE", "x": 10, "y": 10, "width": 100, "height": 100},
                                ],
                            },
                        ],
                    },
                ],
            }
        ]
    }


def main() -> None:
    root = mod.load_root(sample_tree())
    report = mod.analyze(root, changed_bbox=(105, 325, 490, 515))

    # Offscreen detection
    safe_ids = [x["id"] for x in report["offscreen_blocks"]["safe_to_delete"]]
    al_ids = [x["id"] for x in report["offscreen_blocks"]["needs_unlock_autolayout"]]
    assert safe_ids == ["1:10"], f"Expected only 1:10 safe offscreen, got {safe_ids}"
    assert al_ids == ["1:32"], f"Expected 1:32 Auto Layout offscreen, got {al_ids}"
    all_offscreen = safe_ids + al_ids + [x["id"] for x in report["offscreen_blocks"]["caution"]]
    assert "1:20" not in all_offscreen, "Shadow-bleeding node was falsely marked offscreen"

    # Expandable containers: 1:40 expands; 1:41 (*氛围纹理) must NOT expand; 1:33 inside clipping AL parent must NOT be in autolayout_wrappers
    exp_ids = [x["id"] for x in report["expandable_containers"]]
    assert exp_ids == ["1:40"], f"Expected only 1:40 expandable, got {exp_ids}"
    assert [x["id"] for x in report["single_child_wrappers"]] == ["1:40"]
    assert [x["id"] for x in report["autolayout_wrappers"]] == ["1:50"]

    # Naming audit: hidden layers (1:80, 1:81, 1:92, 1:93) and `*` interior (1:42) MUST be skipped; `%`, `/`, and reserved suffixes caught on visible layers
    na = report["naming_audit"]
    assert {x["id"] for x in na["auto_named"]} == {"1:11", "1:40"}, f"Unexpected auto_named: {na['auto_named']}"
    assert [x["id"] for x in na["starred"]] == ["1:41"]
    assert [x["id"] for x in na["root_marked"]] == ["1:0"]
    assert {x["id"] for x in na["illegal_chars"]} == {"1:52", "1:53"}, f"Unexpected illegal_chars: {na['illegal_chars']}"
    assert [x["id"] for x in na["reserved_suffixes"]] == ["1:51"], f"Unexpected reserved_suffixes: {na['reserved_suffixes']}"
    assert any(d["duplicateName"] == "列表项" for d in na["duplicate_siblings"])
    # Hidden sibling 1:92 shares name "主遮罩" with visible 1:91 -> must NOT be reported as duplicate visible sibling
    assert not any(d["duplicateName"] == "主遮罩" for d in na["duplicate_siblings"])
    assert [x["id"] for x in na["missing_blend_suffix"]] == ["1:53"]
    assert na["missing_blend_suffix"][0]["expectedSuffix"] == "（柔光）"

    # AEP risks
    ar = report["aep_risks"]
    assert [x["id"] for x in ar["multi_image_fills"]] == ["1:61"]
    assert [x["id"] for x in ar["mixed_radius_clips"]] == ["1:60"]
    # Both 1:60 (container BACKGROUND_BLUR) and 1:70 (container INNER_SHADOW) are container_raster_traps (neither throws on container)
    assert {x["id"] for x in ar["container_raster_traps"]} == {"1:60", "1:70"}
    assert all(x["throwsOnContainer"] is False and x["throwsInDirectAep"] is False for x in ar["container_raster_traps"])
    assert [x["id"] for x in ar["starred_backdrop_blends"]] == ["1:41"]
    assert ar["starred_backdrop_blends"][0]["blendModes"] == ["SOFT_LIGHT"]
    assert ar["unnecessary_stars"] == []
    assert [x["id"] for x in ar["background_blurs"]] == ["1:60"]
    assert ar["background_blurs"][0]["progressive"] is True
    assert ar["background_blurs"][0]["isContainerWithChildren"] is True
    assert [x["id"] for x in ar["editable_image_grades"]] == ["1:61"]

    # Effect candidates
    ec = report["effect_candidates"]
    assert [x["id"] for x in ec["hidden_effects_fast_remove"]] == ["1:60"]
    assert [x["id"] for x in ec["verify_candidates"]] == ["1:60"]
    skip_reasons = {(x["id"], x["type"]): x["reason"] for x in ec["unsafe_skip"]}
    assert ("1:60", "BACKGROUND_BLUR") in skip_reasons and "PROGRESSIVE" in skip_reasons[("1:60", "BACKGROUND_BLUR")]
    assert ("1:61", "DROP_SHADOW") in skip_reasons and "style" in skip_reasons[("1:61", "DROP_SHADOW")]

    # Hidden layer detection
    hn = report["hidden_nodes"]
    assert {x["id"] for x in hn["safe_to_delete"]} == {"1:80", "1:82", "1:90b"}, f"Unexpected safe_to_delete: {hn['safe_to_delete']}"
    entry_82 = next(x for x in hn["safe_to_delete"] if x["id"] == "1:82")
    assert entry_82.get("containsInternalMask") is True
    assert {x["id"] for x in hn["mask_source_protected"]} == {"1:93"}, f"Unexpected mask_source_protected: {hn['mask_source_protected']}"
    assert {x["id"] for x in hn["mask_scope_protected"]} == {"1:92", "1:94"}, f"Unexpected mask_scope_protected: {hn['mask_scope_protected']}"
    # Dead children inside 1:82 did NOT leak into offscreen/expandable
    assert "1:85" not in all_offscreen and "1:86" not in all_offscreen
    assert "1:87" not in exp_ids

    # changed_bbox spatial lookup
    hit_ids = {x["id"] for x in report["changed_bbox_hits"]}
    assert "1:60" in hit_ids and "1:61" in hit_ids and "1:70" not in hit_ids

    test_figwright_styles_clips_and_abs_bounds()
    test_forced_raster_subtree_truncation()
    test_starred_backdrop_blends()
    test_unnecessary_stars_and_container_throw_flags()

    print("PASS: analyze_tree.py offscreen/abs-bounds, hidden/mask-scope, starred truncation, backdrop blends, unnecessary stars, globalVars.styles, container raster traps, redundant clips, naming audit, and changed_bbox lookup")


def test_figwright_styles_clips_and_abs_bounds() -> None:
    """Verify Figwright globalVars.styles refs, redundant_clips, hidden filtering, and --abs-bounds."""
    payload = {
        "globalVars": {
            "styles": {
                "fill_opaque_hex": [{"type": "SOLID", "color": "#FFFFFF"}],
                "fill_transparent_hex": [{"type": "SOLID", "color": "#D9D9D900"}],
                "fill_graded_img": [{"type": "IMAGE", "scaleMode": "FILL", "filtersApplied": True}],
                "effect_glass": [{"type": "GLASS", "visible": True, "radius": 4}],
                "effect_blur_75": [{"type": "LAYER_BLUR", "visible": True, "radius": 75}],
                "effect_bg_blur": [{"type": "BACKGROUND_BLUR", "visible": True, "radius": 16}],
                "effect_hidden_blur": [{"type": "LAYER_BLUR", "visible": False, "radius": 20}],
            }
        },
        "nodes": [
            {
                "id": "2:0",
                "name": "测试页",
                "type": "FRAME",
                "x": 0,
                "y": 0,
                "width": 1000,
                "height": 800,
                "clipsContent": True,
                "children": [
                    # 1) Redundant clip frame with GLASS leaf + masked oversized texture
                    {
                        "id": "2:20",
                        "name": "卡片框",
                        "type": "FRAME",
                        "x": 100,
                        "y": 100,
                        "width": 80,
                        "height": 80,
                        "clipsContent": True,
                        "children": [
                            {"id": "2:21", "name": "卡片_玻璃底", "type": "VECTOR", "x": 0, "y": 0, "width": 80, "height": 80, "fill": "fill_transparent_hex", "effect": "effect_glass"},
                            {
                                "id": "2:22",
                                "name": "卡片_纹理组",
                                "type": "GROUP",
                                "x": 0,
                                "y": 0,
                                "width": 80,
                                "height": 80,
                                "children": [
                                    {"id": "2:23", "name": "纹理_遮罩", "type": "VECTOR", "isMask": True, "x": 0, "y": 0, "width": 80, "height": 80},
                                    {"id": "2:24", "name": "纹理_底图", "type": "RECTANGLE", "x": -40, "y": -40, "width": 200, "height": 200, "fill": "fill_graded_img"},
                                ],
                            },
                            {"id": "2:25", "name": "卡片_数值", "type": "TEXT", "x": 10, "y": 10, "width": 60, "height": 60},
                        ],
                    },
                    # 2) Container with LAYER_BLUR via globalVars.styles -> container_raster_traps
                    {
                        "id": "2:30",
                        "name": "主标题_模糊组",
                        "type": "GROUP",
                        "x": 200,
                        "y": 200,
                        "width": 300,
                        "height": 100,
                        "effect": "effect_blur_75",
                        "children": [
                            {"id": "2:31", "name": "底图", "type": "RECTANGLE", "x": 200, "y": 200, "width": 300, "height": 100},
                        ],
                    },
                    # 3) Opaque hex fill + BACKGROUND_BLUR leaf via globalVars.styles -> verify_candidate (not container trap)
                    {
                        "id": "2:40",
                        "name": "不透明模糊板",
                        "type": "RECTANGLE",
                        "x": 200,
                        "y": 350,
                        "width": 100,
                        "height": 50,
                        "fill": "fill_opaque_hex",
                        "effect": "effect_bg_blur",
                    },
                    # 4) Hidden group with child having blend mode + hidden effect -> skipped by naming_audit and effect_candidates
                    {
                        "id": "2:50",
                        "name": "隐藏杂项组",
                        "type": "GROUP",
                        "visible": False,
                        "x": 10,
                        "y": 10,
                        "width": 50,
                        "height": 50,
                        "children": [
                            {"id": "2:51", "name": "Frame 51", "type": "RECTANGLE", "x": 10, "y": 10, "width": 50, "height": 50, "blendMode": "LIGHTEN", "effect": "effect_hidden_blur"},
                        ],
                    },
                    # 5) Rotated truly-offscreen node (moves from caution -> safe_to_delete with --abs-bounds)
                    {
                        "id": "2:60",
                        "name": "旋转屏外图",
                        "type": "RECTANGLE",
                        "x": 100,
                        "y": 1200,
                        "width": 200,
                        "height": 200,
                        "rotation": -180,
                        "flipped": True,
                    },
                    # 6) Rotated node whose raw x/y looks offscreen, but abs-bounds proves it sits inside viewport
                    {
                        "id": "2:70",
                        "name": "旋转视口内图",
                        "type": "RECTANGLE",
                        "x": 1100,
                        "y": 200,
                        "width": 300,
                        "height": 200,
                        "rotation": -180,
                    },
                ],
            }
        ],
    }

    r_no_abs = mod.analyze(payload)
    assert r_no_abs["summary"]["resolvedStyleTableSize"] == 7
    assert r_no_abs["offscreen_blocks"]["safe_to_delete"] == []
    assert {x["id"] for x in r_no_abs["offscreen_blocks"]["caution"]} == {"2:60", "2:70"}

    ar = r_no_abs["aep_risks"]
    assert [x["id"] for x in ar["container_raster_traps"]] == ["2:30"]
    assert [x["id"] for x in ar["editable_image_grades"]] == ["2:24"]
    assert ar["editable_image_grades"][0]["filtersApplied"] is True
    assert [x["id"] for x in ar["background_blurs"]] == ["2:40"]
    assert ar["background_blurs"][0]["isContainerWithChildren"] is False
    assert [x["id"] for x in r_no_abs["redundant_clips"]] == ["2:20"]

    ec = r_no_abs["effect_candidates"]
    assert [x["id"] for x in ec["verify_candidates"]] == ["2:40"]
    assert [x["id"] for x in ec["unsafe_skip"]] == ["2:21"]
    assert ec["hidden_effects_fast_remove"] == []

    # Hidden group children must NOT pollute naming_audit
    assert r_no_abs["naming_audit"]["missing_blend_suffix"] == []
    assert r_no_abs["naming_audit"]["auto_named"] == []

    abs_payload = [
        {"id": "2:0", "absoluteBoundingBox": {"x": 500, "y": 1000, "width": 1000, "height": 800}},
        {"id": "2:60", "absoluteBoundingBox": {"x": 600, "y": 2100, "width": 200, "height": 200}},
        {"id": "2:70", "absoluteBoundingBox": {"x": 1300, "y": 1200, "width": 300, "height": 200}},
    ]
    abs_map = mod.load_abs_bounds_map(abs_payload)
    r_with_abs = mod.analyze(payload, abs_bounds_map=abs_map)
    assert [x["id"] for x in r_with_abs["offscreen_blocks"]["safe_to_delete"]] == ["2:60"]
    assert r_with_abs["offscreen_blocks"]["caution"] == []


def test_forced_raster_subtree_truncation() -> None:
    """Verify `*` forced-raster groups truncate internal risks, naming checks, effects, and expandable containers."""
    payload = {
        "globalVars": {
            "styles": {
                "fill_graded": [{"type": "IMAGE", "scaleMode": "FILL", "filtersApplied": True}],
                "fx_blur": [{"type": "LAYER_BLUR", "visible": True, "radius": 30}],
                "fx_glass": [{"type": "GLASS", "visible": True, "radius": 4}],
            }
        },
        "nodes": [
            {
                "id": "3:0",
                "name": "测试页",
                "type": "FRAME",
                "x": 0,
                "y": 0,
                "width": 1000,
                "height": 800,
                "clipsContent": True,
                "children": [
                    {
                        "id": "3:10",
                        "name": "背景区",
                        "type": "FRAME",
                        "x": 0,
                        "y": 0,
                        "width": 1000,
                        "height": 800,
                        "clipsContent": True,
                        "children": [
                            {
                                "id": "3:20",
                                "name": "*背景_底纹",
                                "type": "FRAME",
                                "x": 0,
                                "y": 0,
                                "width": 1000,
                                "height": 800,
                                "clipsContent": True,
                                "children": [
                                    # Deliberately auto-named / duplicate / reserved-suffix / missing blend suffix inside `*` -> MUST be skipped
                                    {"id": "3:21", "name": "Rectangle 1", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "MULTIPLY", "fill": "fill_graded"},
                                    {"id": "3:22", "name": "Rectangle 1", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "OVERLAY", "effect": "fx_blur"},
                                    {"id": "3:23", "name": "bad/50%_投影", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "SOFT_LIGHT", "effect": "fx_glass"},
                                    {
                                        "id": "3:24",
                                        "name": "Group 1",
                                        "type": "GROUP",
                                        "x": 0,
                                        "y": 0,
                                        "width": 500,
                                        "height": 500,
                                        "children": [
                                            {"id": "3:25", "name": "内部遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 0, "width": 500, "height": 500},
                                            {"id": "3:26", "name": "内部被罩图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 500, "height": 500, "blendMode": "HARD_LIGHT"},
                                        ],
                                    },
                                    {
                                        "id": "3:27",
                                        "name": "内部空壳",
                                        "type": "GROUP",
                                        "x": 0,
                                        "y": 0,
                                        "width": 100,
                                        "height": 100,
                                        "children": [
                                            {"id": "3:28", "name": "内部碎片", "type": "RECTANGLE", "x": 0, "y": 0, "width": 100, "height": 100},
                                        ],
                                    },
                                ],
                            },
                            {"id": "3:30", "name": "背景_暗纹（正片叠底）", "type": "RECTANGLE", "x": -50, "y": 0, "width": 1100, "height": 800, "blendMode": "MULTIPLY"},
                            {"id": "3:31", "name": "背景_装饰图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 200, "height": 200},
                        ],
                    },
                ],
            }
        ],
    }

    r = mod.analyze(payload)
    # Effective visible nodes: 3:0 + 3:10 + 3:20 (*背景_底纹 as 1) + 3:30 + 3:31 = 5
    assert r["summary"]["effectiveVisibleNodes"] == 5, f"Expected 5 effective visible nodes, got {r['summary']}"
    ar = r["aep_risks"]
    assert ar["editable_image_grades"] == []
    assert ar["mask_scopes"] == []
    assert r["effect_candidates"]["unsafe_skip"] == []
    assert r["expandable_containers"] == []
    assert r["redundant_clips"] == []
    # Interior of `*` must NOT trigger naming_audit failures, while the starred container itself
    # is still audited for backdrop-dependent blends (3:20 starts with MULTIPLY without a NORMAL base)
    assert [x["id"] for x in ar["starred_backdrop_blends"]] == ["3:20"]
    na = r["naming_audit"]
    assert na["auto_named"] == []
    assert na["illegal_chars"] == []
    assert na["reserved_suffixes"] == []
    assert na["duplicate_siblings"] == []
    assert na["missing_blend_suffix"] == []
    assert [x["id"] for x in na["starred"]] == ["3:20"]


def test_starred_backdrop_blends() -> None:
    """Verify starred PASS_THROUGH groups without leading NORMAL backing are flagged, while self-contained or isolated ones are not."""
    payload = {
        "nodes": [
            {
                "id": "4:0",
                "name": "home-2",
                "type": "FRAME",
                "x": 0,
                "y": 0,
                "width": 750,
                "height": 1624,
                "clipsContent": True,
                "children": [
                    # 1) Single-blend masked atmosphere group (like *装饰_灯笼) -> FLAGGED
                    {
                        "id": "4:10",
                        "name": "*装饰_灯笼",
                        "type": "GROUP",
                        "x": 0,
                        "y": 0,
                        "width": 750,
                        "height": 713,
                        "children": [
                            {"id": "4:11", "name": "图层 9 1", "type": "RECTANGLE", "isMask": True, "maskType": "ALPHA", "x": 0, "y": 0, "width": 750, "height": 713},
                            {"id": "4:12", "name": "图层 9 2", "type": "RECTANGLE", "blendMode": "SOFT_LIGHT", "x": 0, "y": 0, "width": 750, "height": 713},
                        ],
                    },
                    # 2) Multi-blend masked atmosphere group (like *装饰_猪猪侠) -> FLAGGED with hasMultipleBlendModes=True
                    {
                        "id": "4:20",
                        "name": "*装饰_猪猪侠",
                        "type": "GROUP",
                        "x": 0,
                        "y": 0,
                        "width": 750,
                        "height": 1624,
                        "children": [
                            {"id": "4:21", "name": "image 279", "type": "RECTANGLE", "isMask": True, "maskType": "ALPHA", "x": 0, "y": 0, "width": 750, "height": 1624},
                            {"id": "4:22", "name": "隐形占位", "type": "RECTANGLE", "fills": [{"type": "SOLID", "visible": False, "color": "#FFFFFF"}], "x": 0, "y": 0, "width": 100, "height": 100},
                            {"id": "4:23", "name": "猪头1", "type": "RECTANGLE", "blendMode": "OVERLAY", "x": 0, "y": 200, "width": 300, "height": 300},
                            {"id": "4:24", "name": "圆点", "type": "BOOLEAN_OPERATION", "blendMode": "SOFT_LIGHT", "x": 400, "y": 220, "width": 100, "height": 60},
                        ],
                    },
                    # 3) Self-contained starred group with leading NORMAL image base (like 06dc4b3 *Finish) -> NOT flagged
                    {
                        "id": "4:30",
                        "name": "*卡面插画",
                        "type": "GROUP",
                        "x": 0,
                        "y": 400,
                        "width": 420,
                        "height": 544,
                        "children": [
                            {
                                "id": "4:31",
                                "name": "遮罩组",
                                "type": "GROUP",
                                "x": 0,
                                "y": 400,
                                "width": 420,
                                "height": 544,
                                "children": [
                                    {"id": "4:32", "name": "蒙版", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 400, "width": 420, "height": 544},
                                    {"id": "4:33", "name": "插画底图", "type": "RECTANGLE", "fills": [{"type": "IMAGE", "scaleMode": "FILL"}], "x": 0, "y": 400, "width": 420, "height": 544},
                                    {"id": "4:34", "name": "高光", "type": "RECTANGLE", "blendMode": "SOFT_LIGHT", "x": 0, "y": 400, "width": 420, "height": 544},
                                ],
                            }
                        ],
                    },
                    # 4) Isolated starred group (blendMode NORMAL) -> NOT flagged
                    {
                        "id": "4:40",
                        "name": "*隔离组",
                        "type": "GROUP",
                        "blendMode": "NORMAL",
                        "x": 0,
                        "y": 0,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {"id": "4:41", "name": "光效", "type": "RECTANGLE", "blendMode": "SCREEN", "x": 0, "y": 0, "width": 200, "height": 200},
                        ],
                    },
                    # 5) Semi-transparent starred group (opacity < 1 isolates in Figma) -> NOT flagged
                    {
                        "id": "4:50",
                        "name": "*半透明组",
                        "type": "GROUP",
                        "opacity": 0.5,
                        "x": 0,
                        "y": 0,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {"id": "4:51", "name": "光效", "type": "RECTANGLE", "blendMode": "OVERLAY", "x": 0, "y": 0, "width": 200, "height": 200},
                        ],
                    },
                    # 6) Starred frame with own visible fill (acts as backdrop) -> NOT flagged
                    {
                        "id": "4:60",
                        "name": "*带底色卡片",
                        "type": "FRAME",
                        "fills": [{"type": "SOLID", "color": "#222244"}],
                        "x": 0,
                        "y": 0,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {"id": "4:61", "name": "高光", "type": "RECTANGLE", "blendMode": "SOFT_LIGHT", "x": 0, "y": 0, "width": 200, "height": 200},
                        ],
                    },
                    # 7) Nested pass-through wrapper inside starred group -> FLAGGED
                    {
                        "id": "4:70",
                        "name": "*嵌套氛围",
                        "type": "GROUP",
                        "x": 0,
                        "y": 0,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {
                                "id": "4:71",
                                "name": "内层壳",
                                "type": "GROUP",
                                "x": 0,
                                "y": 0,
                                "width": 200,
                                "height": 200,
                                "children": [
                                    {"id": "4:72", "name": "光晕", "type": "RECTANGLE", "blendMode": "SCREEN", "x": 0, "y": 0, "width": 200, "height": 200},
                                ],
                            }
                        ],
                    },
                    # 8) Hidden starred backdrop group -> NOT flagged
                    {
                        "id": "4:80",
                        "name": "*隐藏氛围",
                        "type": "GROUP",
                        "visible": False,
                        "x": 0,
                        "y": 0,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {"id": "4:81", "name": "光晕", "type": "RECTANGLE", "blendMode": "SOFT_LIGHT", "x": 0, "y": 0, "width": 200, "height": 200},
                        ],
                    },
                ],
            }
        ]
    }

    r = mod.analyze(payload)
    sb = r["aep_risks"]["starred_backdrop_blends"]
    assert [x["id"] for x in sb] == ["4:10", "4:20", "4:70"], f"Unexpected starred_backdrop_blends: {sb}"
    by_id = {x["id"]: x for x in sb}
    assert by_id["4:10"]["blendModes"] == ["SOFT_LIGHT"]
    assert by_id["4:10"]["hasMultipleBlendModes"] is False
    assert by_id["4:20"]["blendModes"] == ["OVERLAY", "SOFT_LIGHT"]
    assert by_id["4:20"]["blendLayerCount"] == 2
    assert by_id["4:20"]["hasMultipleBlendModes"] is True
    assert by_id["4:70"]["blendModes"] == ["SCREEN"]
    # Self-contained/isolated starred groups with no exporter blockers are flagged in unnecessary_stars (without duplicating starred_backdrop_blends)
    assert {x["id"] for x in r["aep_risks"]["unnecessary_stars"]} == {"4:30", "4:40", "4:50", "4:60"}


def test_unnecessary_stars_and_container_throw_flags() -> None:
    """Verify unnecessary_stars catches anything F2A exporter already handles, and container_raster_traps distinguishes throwing containers."""
    payload = {
        "nodes": [
            {
                "id": "5:0",
                "name": "测试画框",
                "type": "FRAME",
                "x": 0,
                "y": 0,
                "width": 800,
                "height": 800,
                "clipsContent": True,
                "children": [
                    # 1) Unnecessary leaf stars (F2A auto-handles all of these without *)
                    {
                        "id": "5:10",
                        "name": "*卡片_底框",
                        "type": "RECTANGLE",
                        "x": 10,
                        "y": 10,
                        "width": 200,
                        "height": 100,
                        "fills": [{"type": "SOLID", "color": "#FFFFFF"}],
                        "effects": [{"type": "INNER_SHADOW", "visible": True, "radius": 6}],
                    },
                    {
                        "id": "5:11",
                        "name": "*卡片_磨砂底框",
                        "type": "RECTANGLE",
                        "x": 10,
                        "y": 120,
                        "width": 200,
                        "height": 100,
                        "fills": [{"type": "SOLID", "color": "#FFFFFF80"}],
                        "effects": [{"type": "BACKGROUND_BLUR", "visible": True, "radius": 16}],
                    },
                    {
                        "id": "5:12",
                        "name": "*角度渐变块",
                        "type": "RECTANGLE",
                        "x": 10,
                        "y": 230,
                        "width": 100,
                        "height": 100,
                        "fills": [{"type": "GRADIENT_ANGULAR", "visible": True}],
                    },
                    {
                        "id": "5:13",
                        "name": "*主标题",
                        "type": "TEXT",
                        "x": 10,
                        "y": 340,
                        "width": 160,
                        "height": 32,
                    },
                    # 2) Starred leaf with 2 visible IMAGE fills -> genuine exporter limitation, NOT unnecessary
                    {
                        "id": "5:14",
                        "name": "*双图叠层",
                        "type": "RECTANGLE",
                        "x": 220,
                        "y": 10,
                        "width": 100,
                        "height": 100,
                        "fills": [
                            {"type": "IMAGE", "visible": True, "scaleMode": "FILL"},
                            {"type": "IMAGE", "visible": True, "scaleMode": "FIT"},
                        ],
                    },
                    # 3) Unnecessary starred containers (F2A handles static LAYER_BLUR container and vector groups without *)
                    {
                        "id": "5:20",
                        "name": "*纯静态模糊组",
                        "type": "GROUP",
                        "x": 220,
                        "y": 120,
                        "width": 120,
                        "height": 80,
                        "effects": [{"type": "LAYER_BLUR", "visible": True, "radius": 12}],
                        "children": [
                            {"id": "5:21", "name": "底图", "type": "RECTANGLE", "x": 220, "y": 120, "width": 120, "height": 80},
                        ],
                    },
                    {
                        "id": "5:22",
                        "name": "*矢量装饰群",
                        "type": "GROUP",
                        "x": 220,
                        "y": 220,
                        "width": 120,
                        "height": 80,
                        "children": [
                            {"id": "5:23", "name": "碎片_01", "type": "VECTOR", "x": 220, "y": 220, "width": 40, "height": 40},
                            {"id": "5:24", "name": "碎片_02", "type": "VECTOR", "x": 270, "y": 220, "width": 40, "height": 40},
                        ],
                    },
                    # 4) Starred containers with genuine exporter blockers -> NOT flagged as unnecessary
                    {
                        "id": "5:30",
                        "name": "*角度渐变异形框",
                        "type": "FRAME",
                        "x": 400,
                        "y": 10,
                        "width": 120,
                        "height": 80,
                        "fills": [{"type": "GRADIENT_ANGULAR", "visible": True}],
                        "children": [
                            {"id": "5:31", "name": "内部线", "type": "VECTOR", "x": 10, "y": 10, "width": 40, "height": 40},
                        ],
                    },
                    {
                        "id": "5:32",
                        "name": "*噪点合成组",
                        "type": "GROUP",
                        "x": 400,
                        "y": 110,
                        "width": 120,
                        "height": 80,
                        "effects": [{"type": "NOISE", "visible": True}],
                        "children": [
                            {"id": "5:33", "name": "底图", "type": "RECTANGLE", "x": 400, "y": 110, "width": 120, "height": 80},
                        ],
                    },
                    {
                        "id": "5:34",
                        "name": "*混合圆角裁切框",
                        "type": "FRAME",
                        "x": 400,
                        "y": 210,
                        "width": 120,
                        "height": 80,
                        "clipsContent": True,
                        "cornerRadii": {"topLeft": 16, "topRight": 16, "bottomRight": 0, "bottomLeft": 0},
                        "children": [
                            {"id": "5:35", "name": "底图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 120, "height": 80},
                        ],
                    },
                    {
                        "id": "5:36",
                        "name": "*特殊混合组",
                        "type": "GROUP",
                        "x": 400,
                        "y": 310,
                        "width": 120,
                        "height": 80,
                        "children": [
                            {"id": "5:37", "name": "底板", "type": "RECTANGLE", "x": 400, "y": 310, "width": 120, "height": 80},
                            {"id": "5:38", "name": "加亮层", "type": "RECTANGLE", "blendMode": "PLUS_LIGHTER", "x": 400, "y": 310, "width": 120, "height": 80},
                        ],
                    },
                    # 5) Hidden starred leaf -> skipped
                    {
                        "id": "5:39",
                        "name": "*隐藏叶",
                        "type": "RECTANGLE",
                        "visible": False,
                        "x": 10,
                        "y": 400,
                        "width": 50,
                        "height": 50,
                    },
                    # 6) Unstarred containers to verify throwsOnContainer / throwsInDirectAep flags (including empty throwing FRAME)
                    {
                        "id": "5:40",
                        "name": "空角度渐变框",
                        "type": "FRAME",
                        "x": 550,
                        "y": 10,
                        "width": 100,
                        "height": 80,
                        "fills": [{"type": "GRADIENT_ANGULAR", "visible": True}],
                        "children": [],
                    },
                    {
                        "id": "5:41",
                        "name": "玻璃效果容器",
                        "type": "FRAME",
                        "x": 550,
                        "y": 110,
                        "width": 100,
                        "height": 80,
                        "effects": [{"type": "GLASS", "visible": True, "radius": 4}],
                        "children": [
                            {"id": "5:42", "name": "文案", "type": "TEXT", "x": 10, "y": 10, "width": 60, "height": 20},
                        ],
                    },
                    {
                        "id": "5:43",
                        "name": "纯模糊静态容器",
                        "type": "GROUP",
                        "x": 550,
                        "y": 210,
                        "width": 100,
                        "height": 80,
                        "effects": [{"type": "LAYER_BLUR", "visible": True, "radius": 8}],
                        "children": [
                            {"id": "5:44", "name": "底图", "type": "RECTANGLE", "x": 550, "y": 210, "width": 100, "height": 80},
                        ],
                    },
                ],
            }
        ]
    }

    r = mod.analyze(payload)
    ar = r["aep_risks"]
    us_by_id = {x["id"]: x for x in ar["unnecessary_stars"]}
    assert set(us_by_id.keys()) == {"5:10", "5:11", "5:12", "5:13", "5:20", "5:22"}, f"Unexpected unnecessary_stars: {ar['unnecessary_stars']}"
    for lid in ("5:10", "5:11", "5:12", "5:13"):
        assert us_by_id[lid]["kind"] == "leaf"
    assert "preserveBackgroundBlur" in us_by_id["5:11"]["reason"]
    assert us_by_id["5:20"]["kind"] == "container"
    assert us_by_id["5:20"]["hasContainerAutoRasterEffect"] is True
    assert us_by_id["5:20"]["subtreeNodeCount"] == 2
    assert us_by_id["5:22"]["kind"] == "container"
    assert us_by_id["5:22"]["hasContainerAutoRasterEffect"] is False
    assert us_by_id["5:22"]["subtreeNodeCount"] == 3

    traps_by_id = {x["id"]: x for x in ar["container_raster_traps"]}
    assert set(traps_by_id.keys()) == {"5:40", "5:41", "5:43"}, f"Unexpected container_raster_traps: {ar['container_raster_traps']}"
    assert traps_by_id["5:40"]["throwsOnContainer"] is True and traps_by_id["5:40"]["throwsInDirectAep"] is True
    assert traps_by_id["5:41"]["throwsOnContainer"] is True and traps_by_id["5:41"]["throwsInDirectAep"] is False
    assert traps_by_id["5:43"]["throwsOnContainer"] is False and traps_by_id["5:43"]["throwsInDirectAep"] is False


if __name__ == "__main__":
    main()
