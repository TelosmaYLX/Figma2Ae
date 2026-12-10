# F2A MCP 图层整理工具与提速手册

F2A MCP 聚合了图层整理工具（`mcp/src/layer-tools.ts` / `mcp/src/layer-commands.js`）与 Figwright 完整设计读写工具（`mcp/src/figwright-catalog.ts`），并在编译时（`scripts/build-mcp.cjs`）将**全部写命令注入 `batch` 白名单**。执行整理时优先用批处理与原生批量工具降低往返次数。

---

## 1. 会话连接与整画框备份

1. `get_f2a_status` 查看已连接文档，多文档时用 `join_channel` 选定；`get_selection` 锁定目标选区（未选中时先引导用户选中目标画框）。
2. 动手前用 **1 次 `batch`** 完成复制、改名、隐藏、锁定（1 次往返 + 1 次 Undo）：

```json
{
  "ops": [
    { "tool": "clone_node", "params": { "nodeId": "<rootId>", "x": "<root.x + root.width + 200>", "y": "<root.y>" } },
    { "tool": "batch_rename_nodes", "params": { "renames": [{ "nodeId": "$0", "name": "_备份_<原名>_<yyyyMMdd-HHmmss>" }] } },
    { "tool": "set_visible", "params": { "nodeIds": ["$0"], "visible": false } },
    { "tool": "set_locked", "params": { "nodeIds": ["$0"], "locked": true } }
  ]
}
```

- 从 `results[0].result` 读取新建 ID 记为 `backupId`，保留至 Step 5 门禁通过后于 Step 6 删除；备份名不得以 `*` 开头，期间扫描限定 `root: rootId`。
- 回退方式：`set_locked([backupId], false)` + `set_visible([backupId], true)`。

---

## 2. 采图、树诊断与像素对比

### 2.1 单次基准采图
调用 `save_screenshots` 保存完整 `PNG`（`scale: 1`，高精细稿按需加存 `scale: 2`）：
```json
{
  "nodeIds": ["123:456"],
  "outDir": "artifacts/tidy-verify/123-456",
  "format": "PNG",
  "scale": 1
}
```
以返回的 `saved[].path` 绝对路径记为 `<dir>/before.png`，直接本地读图理解画面结构，无需重复调用 `get_screenshot`。

### 2.2 本地树诊断（`analyze_tree.py`）
完成可见区实例分离后，调用 `get_design_context({ nodeId: rootId, detail: "full" })` 写入 `<dir>/tree.json`（脚本自动解析 `globalVars.styles` 的 `fill`/`stroke`/`effect` 引用与 `filtersApplied`）：

```powershell
python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" > "<dir>/diagnosis.json"
```

- **旋转/翻转屏外复核（`--abs-bounds`）**：若 `offscreen_blocks.caution` 含旋转/翻转节点，调用 1 次 `get_nodes_info({ nodeIds: [rootId, ...cautionIds] })` 落盘 `<dir>/abs-bounds.json` 并重跑：
  ```powershell
  python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" --abs-bounds "<dir>/abs-bounds.json" > "<dir>/diagnosis.json"
  ```
- **像素差异空间反查（`--changed-bbox`）**：当 `compare_pixels.py` 返回非 0 差异时，传入 `changed_bbox` 快速定位相交节点：
  ```powershell
  python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" --changed-bbox "x1,y1,x2,y2"
  ```
- **主要输出段**：`summary`、`offscreen_blocks`、`hidden_nodes`（`safe_to_delete` / `mask_source_protected` / `mask_scope_protected`）、`expandable_containers` / `single_child_wrappers` / `autolayout_wrappers`、`redundant_clips`、`naming_audit`（仅检查有效可见层，自动跳过隐藏层与 `*` 组内部）、`aep_risks`（`container_raster_traps` 含 `throwsOnContainer`/`throwsInDirectAep`、`starred_backdrop_blends`、`unnecessary_stars`、`background_blurs`、`editable_image_grades`、`multi_image_fills`、`mixed_radius_clips`、`mask_scopes`）、`effect_candidates`。
- **注意**：`get_design_context` 不返回 `locked` 字段；若某透明容器已锁定，`expand_containers` 运行时会自动跳过。

### 2.3 像素零差异对比（`compare_pixels.py`）
```powershell
python "<SKILL_DIR>/scripts/compare_pixels.py" "<dir>/before.png" "<dir>/after.png" --diff "<dir>/diff.png"
```
需要 Python 3 与 `numpy`、`Pillow`；`passed == true` 且 `max_abs_diff == 0`、`changed_pixels == 0` 为唯一通过标准。

---

## 3. 只读扫描速查

| 目标 | 工具与用法 |
| --- | --- |
| 分离前浅层摸排（查顶层/屏外实例） | `get_design_context(detail: "compact", depth: 3)` + `search_nodes(type: "INSTANCE", root: rootId, limit: 1000)` |
| 全树结构与属性诊断 | `get_design_context(nodeId: rootId, detail: "full")` + `analyze_tree.py` |
| 旋转/翻转精确包围盒或单节点原始 `effects` | `get_nodes_info([rootId, ...cautionIds])`（供 `--abs-bounds`）/ `get_design_nodes` |
| 查缺失字体 | `get_fonts`（计划「可编辑文字」导出时核查） |
| 查矢量网络 | `get_vector` |

---

## 4. 写操作工具与 `batch` 模板

### 4.1 核心图层整理工具（均支持放入 `batch`）

1. **`detach_instances`**：对最外层可见实例传 `nodeIds` + `recursive: true` 由外向内递归分离；若 `rootId` 自身为实例需先分离并更新 `rootId = newId`。分离后内部 ID 全变更，之后再拉 `detail: "full"`。
2. **`expand_containers`**：传 `{ nodeIds: [rootId], recursive: true, includeSelf: false }`，在 Figma 沙箱内一次自底向上展开所有满足 `_canExpand` 的冗余空 `FRAME`/`GROUP`，精确保持 2×3 仿射矩阵与 Z 序，并自动跳过 `*` 标记、实例、蒙版及蒙版作用域、裁剪、Auto Layout、非 `PASS_THROUGH`、`opacity !== 1`、可见填充/描边/效果、隐藏或锁定节点。
3. **`group_nodes`**：仅限同非 Auto Layout 父级兄弟，默认保持最高成员原 Z 序与内部相对次序（可选传 `index`）。
4. **`reparent_nodes`**：默认 `keepPosition: true`，以完整 2×3 仿射矩阵还原位置/旋转/缩放/镜像（支持 `index`）。
5. **`ungroup_nodes`**：解散指定 `GROUP`（全局拆空壳优先用 `expand_containers`）。
6. **`reorder_nodes`**：调整同父级 Z 序（`0` = 最底层），严禁改变有像素交集图层的相对遮挡。
7. **`set_clips_content`**：仅对 `redundant_clips` 关闭裁剪，有真实溢出的 Frame 严禁关闭。
8. **`batch_rename_nodes`**：阶段 4 一次性完成全中文语义改名与冗余/误标 `*` 清理（无需手动拼接混合模式后缀）。
9. **`mark_blend_modes` / `clear_blend_modes`**：阶段 4 紧跟 `batch_rename_nodes`（可放进同一个 `batch` 的最后一步），传 `{ nodeIds: [rootId] }`（默认 `recursive: true`、`includeSelf: false`）自动扫描图层自身及可见填充/描边的非默认混合模式并确定性同步全角中文后缀（新增、替换旧后缀、移除失效后缀）；如需整体清除后缀可调 `clear_blend_modes`。
10. **`set_visible` / `set_locked`**：批量显隐或锁定静态参考底图。

### 4.2 `batch` 批处理规范与常用模板

- `F2A_BATCH_COMMANDS` 已包含全部图层整理写命令、上游写命令与全部 Figwright 写命令（`delete_nodes`、`set_effects`、`set_fills`、`set_strokes`、`set_layout_mode`、`set_layout_props`、`flatten_nodes`、`outline_stroke` 等），支持 `"$N"` 引用前序新建节点 ID。
- **无自动回滚（`rolledBack: false`）**：按阶段分批执行，每个高风险结构阶段后立刻跑一次像素快检。

**模板 1 — 1 次 `batch` 抽离容器复杂背景为普通叶子底框（策略 B，不标 `*`）**：
```json
{
  "ops": [
    { "tool": "create_rectangle", "params": { "x": 0, "y": 0, "width": 320, "height": 180, "name": "卡片_底框", "parentId": "<containerId>" } },
    { "tool": "set_corner_radius", "params": { "nodeId": "$0", "radius": 16 } },
    { "tool": "set_fills", "params": { "nodeId": "$0", "fills": ["<原容器 fills>"] } },
    { "tool": "set_effects", "params": { "nodeId": "$0", "effects": ["<原容器 effects>"] } },
    { "tool": "reorder_nodes", "params": { "nodeIds": ["$0"], "index": 0 } },
    { "tool": "set_fills", "params": { "nodeId": "<containerId>", "fills": [] } },
    { "tool": "set_effects", "params": { "nodeId": "<containerId>", "effects": [] } }
  ]
}
```
*(抽离出的底层矩形为单层叶子，F2A 导出器自动处理，**严禁加 `*` 前缀**——不加 `*` 还能在开启 `preserveBackgroundBlur` 时保留原生背景模糊。若原容器是 Auto Layout，先 `set_layout_mode(NONE)` 或给 `$0` 设 `set_layout_props({ layoutPositioning: "ABSOLUTE" })`。)*

**模板 2 — Auto Layout 冻结拆壳 + 清理冗余裁剪 + 一键展开**：
```json
{
  "ops": [
    { "tool": "set_layout_mode", "params": { "nodeId": "<alWrapper1>", "layoutMode": "NONE" } },
    { "tool": "set_clips_content", "params": { "nodeId": "<redundantClip1>", "clipsContent": false } },
    { "tool": "expand_containers", "params": { "nodeIds": ["<rootId>"], "recursive": true, "includeSelf": false } }
  ]
}
```

### 4.3 零贡献效果整批验证协议（策略 D）

1. `hidden_effects_fast_remove` 直接 1 次 `batch` 用 `set_effects` 从数组移除（无需截图）。
2. `verify_candidates` 整批验证：
   ```text
   1) 读取完整 effects（含 boundVariables）并备份
   2) 1 次 batch 将所有候选条目设为 visible:false 写回
   3) 导出 1 次整画框 PNG 与 before.png 跑 compare_pixels.py
   4a) max_abs_diff == 0 → 1 次 batch 彻底移除这些条目
   4b) 非 0 → 用 changed_bbox 跑 analyze_tree.py --changed-bbox：
       不相交的直接移除；相交子集二分复核，有贡献的写回原数组恢复
   ```
3. **写回约束**：`set_effects` 为整组替换，必须回传完整数组及 `boundVariables`；共享 `effect style`、`blurType === 'PROGRESSIVE'`（Figwright `toFigmaEffect` 仅写 `{ type, visible, radius }` 会丢渐进参数）及 `GLASS`/`NOISE`/`TEXTURE`/`SHADER` 严禁走 `set_effects` 验证。

---

## 5. 收尾清理（Step 6，门禁通过后执行）

1. `delete_nodes({ nodeIds: [backupId] })`，再 `search_nodes({ name: "_备份_" })` 确认页面无残留。
2. 再导 `after-clean.png` 与 `after.png` 跑 `compare_pixels.py` 确认仍为 `max_abs_diff == 0`。
3. 删除整个 `artifacts/tidy-verify/<nodeId-clean>/` 目录并用 `Test-Path` 确认已不存在，复原所有临时状态。
