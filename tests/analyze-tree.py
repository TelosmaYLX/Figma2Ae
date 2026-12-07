"""Unit tests for skills/f2a-figma-layer-tidy/scripts/analyze_tree.py."""
from __future__ import annotations

import importlib.util
import sys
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
                        ],
                    },
                    # 4) Expandable single-child transparent wrapper + nested starred group (starred must NOT expand)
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
                                    {"id": "1:42", "name": "装饰/高光", "type": "RECTANGLE", "x": 0, "y": 0, "width": 100, "height": 50, "blendMode": "SOFT_LIGHT"}
                                ],
                            }
                        ],
                    },
                    # 5) Pure Auto Layout wrapper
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
                            {"id": "1:51", "name": "标题_投影", "type": "TEXT", "x": 0, "y": 0, "width": 120, "height": 30}
                        ],
                    },
                    # 6) Effects & AEP risks: progressive blur (unsafe_skip), opaque background blur (verify_candidate), hidden shadow (fast_remove), style-bound (unsafe_skip)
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
                    # 8) Visible-area ordinary hidden block -> hidden_nodes.safe_to_delete
                    {
                        "id": "1:80",
                        "name": "可见区隐藏状态层",
                        "type": "GROUP",
                        "visible": False,
                        "x": 100,
                        "y": 100,
                        "width": 120,
                        "height": 40,
                        "children": [
                            {"id": "1:81", "name": "禁用态底框", "type": "RECTANGLE", "x": 0, "y": 0, "width": 120, "height": 40}
                        ],
                    },
                    # 9) Self-contained hidden container whose internal mask only masks its own hidden descendants -> safe_to_delete (containsInternalMask=True)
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
                    # 10) Mask group with a hidden mask sibling, a hidden masked child, and a hidden sub-mask-group -> all protected
                    {
                        "id": "1:90",
                        "name": "主视觉_遮罩组",
                        "type": "GROUP",
                        "x": 300,
                        "y": 100,
                        "width": 200,
                        "height": 200,
                        "children": [
                            {"id": "1:91", "name": "主遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 0, "width": 200, "height": 200},
                            {"id": "1:92", "name": "隐藏被罩图层", "type": "RECTANGLE", "visible": False, "x": 10, "y": 10, "width": 100, "height": 100},
                            {"id": "1:93", "name": "隐藏蒙版节点", "type": "RECTANGLE", "isMask": True, "visible": False, "x": 0, "y": 0, "width": 200, "height": 200},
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
    # 1:20 must NOT be flagged offscreen because its shadow bleeds into y <= 1000
    all_offscreen = safe_ids + al_ids + [x["id"] for x in report["offscreen_blocks"]["caution"]]
    assert "1:20" not in all_offscreen, "Shadow-bleeding node was falsely marked offscreen"

    # Expandable containers: 1:40 expands, 1:41 (*氛围纹理) must NOT expand
    exp_ids = [x["id"] for x in report["expandable_containers"]]
    assert exp_ids == ["1:40"], f"Expected only 1:40 expandable, got {exp_ids}"
    assert [x["id"] for x in report["single_child_wrappers"]] == ["1:40"]
    assert [x["id"] for x in report["autolayout_wrappers"]] == ["1:50"]

    # Naming audit
    na = report["naming_audit"]
    assert {x["id"] for x in na["auto_named"]} == {"1:11", "1:40"}
    assert [x["id"] for x in na["starred"]] == ["1:41"]
    assert [x["id"] for x in na["root_marked"]] == ["1:0"]
    assert [x["id"] for x in na["illegal_chars"]] == ["1:42"]
    assert [x["id"] for x in na["reserved_suffixes"]] == ["1:51"]
    assert any(d["duplicateName"] == "列表项" for d in na["duplicate_siblings"])
    assert len(na["missing_blend_suffix"]) == 1 and na["missing_blend_suffix"][0]["expectedSuffix"] == "（柔光）"

    # AEP risks
    ar = report["aep_risks"]
    assert [x["id"] for x in ar["multi_image_fills"]] == ["1:61"]
    assert [x["id"] for x in ar["mixed_radius_clips"]] == ["1:60"]
    assert [x["id"] for x in ar["container_raster_traps"]] == ["1:70"]
    assert [x["id"] for x in ar["editable_background_blurs"]] == ["1:60"]
    assert ar["editable_background_blurs"][0]["progressive"] is True
    assert [x["id"] for x in ar["editable_image_grades"]] == ["1:61"]
    assert [x["id"] for x in ar["tiled_fills"]] == ["1:61"]

    # Effect candidates
    ec = report["effect_candidates"]
    assert [x["id"] for x in ec["hidden_effects_fast_remove"]] == ["1:60"]
    assert [x["id"] for x in ec["verify_candidates"]] == ["1:60"]
    skip_reasons = {(x["id"], x["type"]): x["reason"] for x in ec["unsafe_skip"]}
    assert ("1:60", "BACKGROUND_BLUR") in skip_reasons and "PROGRESSIVE" in skip_reasons[("1:60", "BACKGROUND_BLUR")]
    assert ("1:61", "DROP_SHADOW") in skip_reasons and "style" in skip_reasons[("1:61", "DROP_SHADOW")]

    # Hidden layer detection: self-contained discarded hidden containers (even with internal masks) go to safe_to_delete,
    # and do NOT leak offscreen fragments / false caution / expandable wrappers from inside them;
    # only hidden nodes with an external mask relationship to the visible canvas are protected.
    hn = report["hidden_nodes"]
    assert {x["id"] for x in hn["safe_to_delete"]} == {"1:80", "1:82"}, f"Expected 1:80 and 1:82 safe_to_delete, got {hn['safe_to_delete']}"
    entry_82 = next(x for x in hn["safe_to_delete"] if x["id"] == "1:82")
    assert entry_82.get("containsInternalMask") is True
    assert {x["id"] for x in hn["mask_source_protected"]} == {"1:93"}, f"Unexpected mask_source_protected: {hn['mask_source_protected']}"
    assert {x["id"] for x in hn["mask_scope_protected"]} == {"1:92", "1:94"}, f"Unexpected mask_scope_protected: {hn['mask_scope_protected']}"
    # Ensure dead children inside 1:82 (1:85, 1:86, 1:87) did NOT leak into offscreen/caution/expandable
    assert "1:85" not in all_offscreen and "1:86" not in all_offscreen
    assert "1:87" not in exp_ids

    # changed_bbox spatial lookup
    hit_ids = {x["id"] for x in report["changed_bbox_hits"]}
    assert "1:60" in hit_ids and "1:61" in hit_ids and "1:70" not in hit_ids

    test_figwright_styles_clips_and_abs_bounds()
    test_forced_raster_subtree_truncation()

    print("PASS: analyze_tree.py offscreen/shadow-bleed, hidden/mask-protected, self-contained hidden cleanup, starred subtree truncation, globalVars.styles, leaf/stack AEP risks, clip_audit, --abs-bounds, _canExpand/* guard, Chinese naming audit, and changed_bbox lookup")


def test_figwright_styles_clips_and_abs_bounds() -> None:
    """Verify Figwright globalVars.styles refs, clip_audit, leaf/stack risks, hidden filtering, and --abs-bounds."""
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
                    # 1) Oversized clip frame containing a complex static blend stack + graded image
                    {
                        "id": "2:10",
                        "name": "背景_超长底纹",
                        "type": "FRAME",
                        "x": 0,
                        "y": 0,
                        "width": 1000,
                        "height": 2400,
                        "clipsContent": True,
                        "children": [
                            {"id": "2:11", "name": "底纹_01（正片叠底）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "MULTIPLY", "fill": "fill_graded_img"},
                            {"id": "2:12", "name": "底纹_02（叠加）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "OVERLAY"},
                            {"id": "2:13", "name": "底纹_03（柔光）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "SOFT_LIGHT"},
                        ],
                    },
                    # 2) Redundant clip frame with GLASS leaf + masked oversized texture
                    {
                        "id": "2:20",
                        "name": "倒计时_数字框",
                        "type": "FRAME",
                        "x": 100,
                        "y": 100,
                        "width": 80,
                        "height": 80,
                        "clipsContent": True,
                        "children": [
                            {"id": "2:21", "name": "数字框_玻璃底", "type": "VECTOR", "x": 0, "y": 0, "width": 80, "height": 80, "fill": "fill_transparent_hex", "effect": "effect_glass"},
                            {
                                "id": "2:22",
                                "name": "数字框_纹理组",
                                "type": "GROUP",
                                "x": 0,
                                "y": 0,
                                "width": 80,
                                "height": 80,
                                "children": [
                                    {"id": "2:23", "name": "纹理_蒙版", "type": "VECTOR", "isMask": True, "x": 0, "y": 0, "width": 80, "height": 80},
                                    {"id": "2:24", "name": "纹理_溢出图", "type": "RECTANGLE", "x": -40, "y": -40, "width": 200, "height": 200},
                                ],
                            },
                            {"id": "2:25", "name": "数字框_数值", "type": "TEXT", "x": 10, "y": 10, "width": 60, "height": 60},
                        ],
                    },
                    # 3) Container with LAYER_BLUR referenced via globalVars.styles -> container_raster_traps
                    {
                        "id": "2:30",
                        "name": "主标题_模糊投影组",
                        "type": "GROUP",
                        "x": 200,
                        "y": 200,
                        "width": 300,
                        "height": 100,
                        "effect": "effect_blur_75",
                        "children": [
                            {"id": "2:31", "name": "投影_底图", "type": "RECTANGLE", "x": 200, "y": 200, "width": 300, "height": 100},
                        ],
                    },
                    # 4) Opaque hex fill + BACKGROUND_BLUR via globalVars.styles -> verify_candidate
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
                    # 5) Hidden group with child having blend mode + hidden effect -> hidden ancestor reflected in visible=False and excluded from effect_candidates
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
                            {"id": "2:51", "name": "子层_未标混合", "type": "RECTANGLE", "x": 10, "y": 10, "width": 50, "height": 50, "blendMode": "LIGHTEN", "effect": "effect_hidden_blur"},
                        ],
                    },
                    # 6) Rotated truly-offscreen node (moves from caution -> safe_to_delete with --abs-bounds)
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
                    # 7) Rotated node whose raw x/y looks offscreen, but abs-bounds proves it sits inside viewport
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

    # Without abs-bounds: both 2:60 and 2:70 sit in caution (neither deleted blindly)
    r_no_abs = mod.analyze(payload)
    assert r_no_abs["summary"]["resolvedStyleTableSize"] == 7
    assert r_no_abs["offscreen_blocks"]["safe_to_delete"] == []
    assert {x["id"] for x in r_no_abs["offscreen_blocks"]["caution"]} == {"2:60", "2:70"}

    # Style resolution checks
    ar = r_no_abs["aep_risks"]
    assert [x["id"] for x in ar["container_raster_traps"]] == ["2:30"]
    assert [x["id"] for x in ar["leaf_raster_effects"]] == ["2:21"]
    assert [x["id"] for x in ar["complex_blend_stacks"]] == ["2:10"]
    assert [x["id"] for x in ar["editable_image_grades"]] == ["2:11"]
    assert ar["editable_image_grades"][0]["filtersApplied"] is True

    # Clip audit: oversized + mask-clamped redundant clip
    ca = r_no_abs["clip_audit"]
    assert [x["id"] for x in ca["oversized_clips"]] == ["2:10"]
    assert [x["id"] for x in ca["redundant_clips"]] == ["2:20"]

    # Effect candidates: opaque #FFFFFF + BACKGROUND_BLUR caught; GLASS in unsafe_skip; hidden group child 2:51 excluded
    ec = r_no_abs["effect_candidates"]
    assert [x["id"] for x in ec["verify_candidates"]] == ["2:40"]
    assert [x["id"] for x in ec["unsafe_skip"]] == ["2:21"]
    assert ec["hidden_effects_fast_remove"] == []

    # Missing blend suffix marks child of hidden group as visible=False
    mbs = r_no_abs["naming_audit"]["missing_blend_suffix"]
    assert len(mbs) == 1 and mbs[0]["id"] == "2:51" and mbs[0]["visible"] is False

    # With abs-bounds (simulating get_nodes_info response): 2:60 moves to safe_to_delete, 2:70 is confirmed in-viewport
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
    """Verify `*` forced-raster groups count as 1 precomp and truncate internal risks/blend bubbling."""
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
                            # Starred static stack with 4 blends, 1 blur, 1 glass, 1 graded image, 1 mask, 1 inner expandable group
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
                                    {"id": "3:21", "name": "底纹_01（正片叠底）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "MULTIPLY", "fill": "fill_graded"},
                                    {"id": "3:22", "name": "底纹_02（叠加）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "OVERLAY", "effect": "fx_blur"},
                                    {"id": "3:23", "name": "底纹_03（柔光）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 800, "blendMode": "SOFT_LIGHT", "effect": "fx_glass"},
                                    {
                                        "id": "3:24",
                                        "name": "底纹_内部遮罩组",
                                        "type": "GROUP",
                                        "x": 0,
                                        "y": 0,
                                        "width": 500,
                                        "height": 500,
                                        "children": [
                                            {"id": "3:25", "name": "内部遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 0, "width": 500, "height": 500},
                                            {"id": "3:26", "name": "内部被罩图（强光）", "type": "RECTANGLE", "x": 0, "y": 0, "width": 500, "height": 500, "blendMode": "HARD_LIGHT"},
                                        ],
                                    },
                                    {
                                        "id": "3:27",
                                        "name": "底纹_内部空壳",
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
                            # Only 1 unstarred blend sibling (overflowing 3:10 so 3:10 clip is real) + 1 normal sibling -> parent 背景区 must NOT be flagged complex_blend_stacks!
                            {"id": "3:30", "name": "背景_暗纹（正片叠底）", "type": "RECTANGLE", "x": -50, "y": 0, "width": 1100, "height": 800, "blendMode": "MULTIPLY"},
                            {"id": "3:31", "name": "背景_装饰图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 200, "height": 200},
                        ],
                    },
                    # Starred oversized clip itself is STILL caught by clip_audit.oversized_clips
                    {
                        "id": "3:40",
                        "name": "*超长静态合图",
                        "type": "FRAME",
                        "x": 0,
                        "y": 0,
                        "width": 1000,
                        "height": 2200,
                        "clipsContent": True,
                        "children": [
                            {"id": "3:41", "name": "超长底图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 1000, "height": 2200},
                        ],
                    },
                ],
            }
        ],
    }

    r = mod.analyze(payload)
    # Effective precomps: 3:10 (背景区) + 3:20 (*背景_底纹 as 1) + 3:30 + 3:31 + 3:40 (*超长静态合图 as 1) = 5
    assert r["summary"]["estimatedPrecompsWithSingleLayer"] == 5, f"Expected 5 effective precomps, got {r['summary']}"
    assert r["summary"]["effectiveVisibleNodes"] == 6, f"Expected 6 effective visible nodes (incl root), got {r['summary']}"
    # Interior of `*` must not leak into risks, blend bubbling, effect_candidates, or expandable_containers
    ar = r["aep_risks"]
    assert ar["complex_blend_stacks"] == [], f"Starred interior leaked into complex_blend_stacks: {ar['complex_blend_stacks']}"
    assert ar["leaf_raster_effects"] == [], f"Starred interior leaked into leaf_raster_effects: {ar['leaf_raster_effects']}"
    assert ar["editable_image_grades"] == [], f"Starred interior leaked into editable_image_grades: {ar['editable_image_grades']}"
    assert ar["mask_scopes"] == [], f"Starred interior leaked into mask_scopes: {ar['mask_scopes']}"
    assert r["effect_candidates"]["unsafe_skip"] == [], f"Starred interior leaked into unsafe_skip: {r['effect_candidates']}"
    assert r["expandable_containers"] == [], f"Starred interior leaked into expandable_containers: {r['expandable_containers']}"
    # Oversized clip on `*` root itself is still caught!
    assert [x["id"] for x in r["clip_audit"]["oversized_clips"]] == ["3:40"]
    assert r["clip_audit"]["redundant_clips"] == []


if __name__ == "__main__":
    main()
