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
                    # 9) Hidden container whose subtree contains a mask -> hidden_nodes.mask_protected
                    {
                        "id": "1:82",
                        "name": "隐藏蒙版组",
                        "type": "GROUP",
                        "visible": False,
                        "x": 100,
                        "y": 160,
                        "width": 120,
                        "height": 60,
                        "children": [
                            {"id": "1:83", "name": "内部遮罩", "type": "RECTANGLE", "isMask": True, "x": 0, "y": 0, "width": 120, "height": 60},
                            {"id": "1:84", "name": "被罩图", "type": "RECTANGLE", "x": 0, "y": 0, "width": 120, "height": 60},
                        ],
                    },
                    # 10) Mask group with a hidden mask sibling and a hidden masked child -> both mask_protected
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

    # Hidden layer detection: ordinary hidden layers delete, mask-related hidden layers protected
    hn = report["hidden_nodes"]
    assert [x["id"] for x in hn["safe_to_delete"]] == ["1:80"], f"Expected only 1:80 auto-deletable hidden, got {hn['safe_to_delete']}"
    assert {x["id"] for x in hn["mask_protected"]} == {"1:82", "1:92", "1:93"}, f"Unexpected mask_protected: {hn['mask_protected']}"

    # changed_bbox spatial lookup
    hit_ids = {x["id"] for x in report["changed_bbox_hits"]}
    assert "1:60" in hit_ids and "1:61" in hit_ids and "1:70" not in hit_ids

    print("PASS: analyze_tree.py offscreen/shadow-bleed, hidden/mask-protected, _canExpand/* guard, Auto Layout wrappers, Chinese naming audit, AEP risks, progressive-blur/style effect safety, and changed_bbox lookup")


if __name__ == "__main__":
    main()
