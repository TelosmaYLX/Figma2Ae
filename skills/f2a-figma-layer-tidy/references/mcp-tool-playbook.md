# F2A MCP 图层整理工具与提速手册

F2A 内置了上游 Talk-to-Figma 工具、F2A 自研批量图层整理工具（`mcp/src/layer-tools.ts` / `mcp/src/layer-commands.js`）以及 Figwright 完整设计读写工具（`mcp/src/figwright-catalog.ts`）。**编译产物（`scripts/build-mcp.cjs`）已将全部 Figwright 写命令动态加入 `batch` 白名单**，执行整理时请优先用批处理与原生批量工具将往返降至最低。

---

## 1. 会话连接与前置确认

1. `get_f2a_status`：查看当前打开并连接 MCP 中继的 Figma 文档。
2. `join_channel`：仅当同时打开多个文档时，按会话 ID、fileKey 或唯一文档名选定目标。
3. `get_selection`：获取当前选中的节点列表。已有选区就锁定它；**若用户未选中，先引导用户选中目标画框再继续**（等待期间只做只读准备并列出候选画框，不自行猜测目标动手改造）。

---

## 1.5 1 次 `batch` 完成整画框备份（动手前必做，Step 6 才删）

将复制、改名、隐藏、锁定打包为 **1 次 `batch` 往返 + 1 次 Figma Undo**：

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

- 从 `results[0].result` 读取新建节点 ID 记为 `backupId`，**全程保留至 Step 5 像素门禁通过后才在 Step 6 删除**。
- 备份名**不得以 `*` 开头**；备份存在期间所有扫描必须限定 `root: rootId`。
- 回退方式：`set_locked([backupId], false)` + `set_visible([backupId], true)` 即可一键还原原稿。

---

## 2. 基准采图、本地树诊断与像素对比

### 2.1 单次采图（避免重复渲染）
- 使用 `save_screenshots` 保存完整 `PNG`（`scale: 1`，高精细稿可按需另存 `scale: 2`）：
  ```json
  {
    "nodeIds": ["123:456"],
    "outDir": "artifacts/tidy-verify/123-456",
    "format": "PNG",
    "scale": 1
  }
  ```
- **以返回的 `saved[].path` 绝对路径为准**记为 `<dir>/before.png`（必要时重命名 `<nodeId>.png` → `before.png`），直接用本地读图能力查看 `before.png`，**不必再额外调用 `get_screenshot` 重复渲染整画框**。
- 降级方案（无 `save_screenshots` 时）：用 `export_node_as_image(format: "PNG", scale: 1)` 落盘保存。

### 2.2 确定性本地树诊断（`analyze_tree.py`）
在完成可见区实例分离后，执行**唯一一次** `get_design_context({ nodeId: rootId, detail: "full" })` 并落盘为 `<dir>/tree.json`，随后运行（仅依赖 Python 标准库，自动解析 Figwright `globalVars.styles` 的 `fill`/`stroke`/`effect` 去重引用与 `filtersApplied`）：

```powershell
python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" > "<dir>/diagnosis.json"
```

- **旋转/翻转屏外精准复核（`--abs-bounds`）**：若 `offscreen_blocks.caution` 非空，调用 1 次 `get_nodes_info({ nodeIds: [rootId, ...cautionIds] })` 落盘为 `<dir>/abs-bounds.json`，重跑：
  ```powershell
  python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" --abs-bounds "<dir>/abs-bounds.json" > "<dir>/diagnosis.json"
  ```
  脚本会合并精确 `absoluteBoundingBox`，把真正位于视口外的旋转/翻转节点确定性地移入 `safe_to_delete`，同时避免误删视口内旋转图层。
- **空间反查模式**：当 `compare_pixels.py` 返回非 0 差异和 `changed_bbox: [x1, y1, x2, y2]` 时，执行：
  ```powershell
  python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" --changed-bbox "x1,y1,x2,y2"
  ```
  1 秒列出渲染框与差异区域相交的全部节点，用于零贡献效果整批验证失败后的快速二分定位，以及像素漂移根因排查。
- **核心输出字段一览**：
  - `offscreen_blocks`（`safe_to_delete` / `needs_unlock_autolayout` / `caution`，自动跳过整块待删的隐藏子树内部碎片）与 `hidden_nodes`（`safe_to_delete` 含内部带局部蒙版但不影响可见画布的独立废弃隐藏容器，直接与屏外合入同一次 `delete_nodes`；`mask_source_protected` 与 `mask_scope_protected` 保护与可见画布存在蒙版关系的隐藏层）；
  - `aep_risks` 新增 `leaf_raster_effects`（`GLASS`/`LAYER_BLUR` 等叶子特效）与 `complex_blend_stacks`（无文本的多层混合/模糊/调色静态堆栈）；已标 `*` 强制合图组在预合成估算与风险/混合冒泡中均按 1 个静态栅格叶子截断统计，不重复上报其内部已被吞并的子层；
  - `clip_audit` 报告 `oversized_clips`（远超视口 1.25× 的遗留长页裁剪画框）与 `redundant_clips`（蒙版裁切后已无实际溢出的冗余裁剪 Frame）。
- **整理后确定性复检门禁（Step 4.5）**：在阶段 4 批量改名后、Step 5 像素终检前，再次调用 `get_design_context(detail: "full")` 落盘 `<dir>/after-tree.json` 并跑 `analyze_tree.py` 输出 `<dir>/after-diagnosis.json`，确认屏外/无蒙版隐藏/自动命名/重名/可见缺失混合模式后缀/容器模糊陷阱/纯排版 Auto Layout 与单子层空壳全部清零。

### 2.3 确定性像素校验（`compare_pixels.py`）
```powershell
python "<SKILL_DIR>/scripts/compare_pixels.py" "<dir>/before.png" "<dir>/after.png" --diff "<dir>/diff.png"
```
- 需要 Python 3 与 `numpy`、`Pillow`；只有 `passed == true` 且 `max_abs_diff == 0`、`changed_pixels == 0` 才算通过。

---

## 3. 只读扫描与属性诊断

| 目标 | 首选工具 | 降级工具（基础版） | 高速用法说明 |
| --- | --- | --- | --- |
| 分离前浅层摸排（查顶层/屏外实例） | `get_design_context(detail: "compact", depth: 3)` + `search_nodes(type: "INSTANCE", root: rootId)` | `scan_nodes_by_types` | 先删整块在屏外的实例，再分离可见区实例 |
| 分离后唯一 1 次全树读取 | `get_design_context(nodeId: rootId, detail: "full")` + `analyze_tree.py` | `get_node_info` / `get_nodes_info` | 实例分离后再读 `full`，一次拿全结构、坐标、裁剪、填充、效果、混合模式、样式绑定，不再多次 `search_nodes` |
| 精准核查旋转/翻转包围盒或单个节点原始 `effects` | `get_nodes_info`（供 `--abs-bounds`）/ `get_design_nodes` | `get_node_info` / `get_node` | 仅在 `offscreen_blocks.caution` 非空时调用 1 次 `get_nodes_info([rootId, ...cautionIds])` 传给 `analyze_tree.py --abs-bounds` |
| 查缺失字体 | `get_fonts` | `get_node_info` | 计划用「可编辑文字」导出时必查 |
| 查矢量网络 | `get_vector` | `get_node_info` | 排查多 region 矢量或镂空布尔 |

---

## 4. 安全编辑工具与批处理提速规范

### 4.1 F2A 核心图层整理工具（均支持放入 `batch`）

1. **`detach_instances`（自动全部分离实例）**：
   - 先删整块屏外实例；若 `rootId` 自身是 `INSTANCE` 先分离并更新 `rootId = newId`；再对可见区最外层实例传 `nodeIds` + `recursive: true`（默认由外向内递归分离）。
   - 分离后原实例及所有子孙 ID 均变更，必须用返回的新 ID 并在分离后再拉取全树 `get_design_context(detail: "full")`。
   - 降级方案：`detach_instance` 由外向内逐个分离。
2. **`expand_containers`（一键安全展开冗余套娃，首选提速利器）**：
   - 传 `{ nodeIds: [rootId], recursive: true, includeSelf: false }`，在 Figma 沙箱内一次自底向上展开所有满足 `_canExpand` 的冗余空 `FRAME`/`GROUP`（含单子层空壳），**精确保持 2×3 仿射变换（旋转/缩放/镜像 0 漂移）与原始 Z 序**。
   - 自动保护并跳过：`*` / `[root] *` 强制合图容器、实例、蒙版及含蒙版作用域、裁剪 Frame、Auto Layout 容器或父级、非 `PASS_THROUGH` 混合模式、`opacity !== 1`、含可见填充/描边/效果、隐藏或锁定节点。
   - **与 Auto Layout 联动**：对 `diagnosis.json` 中的 `autolayout_wrappers`（无视觉纯排版 Auto Layout 壳），先在 1 次 `batch` 中对它们调用 `set_layout_mode(NONE)`，再紧接 `expand_containers({ nodeIds: [rootId] })`，即可在 1 次往返内彻底拆平现代 Auto Layout 套娃！
3. **`group_nodes`（保 Z 序成组）**：
   - 仅限同一非 Auto Layout 父级下的兄弟节点；**现默认保持选中节点中原本最高成员的 Z 序位置**（不会再顶到父级最顶层破坏遮挡！），同时保持组内成员原有的底→顶相对次序；如需指定位置可传可选参数 `index`。
4. **`reparent_nodes`（仿射矩阵安全改父级）**：
   - 默认 `keepPosition: true`，现已升级为完整 2×3 仿射矩阵还原（含旋转、缩放、镜像翻转及 `GROUP` 父级坐标系，且移动前统一缓存所有节点变换避免源 `GROUP` 原点漂移）；支持 `index` 精确插入。
5. **`ungroup_nodes`（解散单个或多个指定 `GROUP`）**：
   - 仅用于安全可展开的指定 `GROUP`；多次嵌套展开时返回值 `affected` 需去重。全局批量拆空壳优先用 `expand_containers`。
6. **`reorder_nodes`（调整 Z 序）**：
   - `index` 为 0-based（`0` = 最底层）；**严禁改变任何有像素重叠区域的图层之间的前后关系**。
7. **`set_clips_content`（开关裁剪）**：
   - 无真实溢出且无裁剪意图的逻辑 Frame 可关掉 `clipsContent`；有真实溢出的 Frame 严禁关闭。
8. **`batch_rename_nodes`（全中文批量改名）**：
   - 传 `renames: [{ nodeId, name }]`，阶段 4 一次性完成全部中文规范命名、混合模式全角括号后缀追加与误标 `*` 清理。
9. **`set_visible` / `set_locked`**：批量显隐或锁定静态底图。

### 4.2 `batch` 顺序批处理（全量写命令均已入白名单）

- **能力事实**：`scripts/build-mcp.cjs` 编译时已将 `F2A_LAYER_COMMANDS`、Talk-to-Figma 写命令以及**全部 Figwright 写命令**（含 `delete_nodes`、`set_effects`、`set_fills`、`set_strokes`、`set_blend_mode`、`set_opacity`、`set_mask`、`set_layout_mode`、`set_auto_layout`、`set_layout_props`、`flatten_nodes`、`outline_stroke`、`resize_nodes`、`set_position` 等）全部注入 `F2A_BATCH_COMMANDS`！
- 支持 `"$N"` 引用第 `N` 条指令（0-based）创建的节点 ID；整次 `batch` 共享一次 `figma.commitUndo()`。
- **安全警告**：`batch` 中途出错时**无自动回滚（`rolledBack: false`）**，因此按阶段分批执行（结构清理批 / 编排批 / 效果拆分批 / 命名批），每完成一个高风险结构阶段即跑一次像素快检。

**常用提速 `batch` 模板 — 1 次调用抽离容器复杂背景（策略 B）**：
```json
{
  "ops": [
    { "tool": "create_rectangle", "params": { "x": 0, "y": 0, "width": 320, "height": 180, "name": "*卡片_底框", "parentId": "<containerId>" } },
    { "tool": "set_corner_radius", "params": { "nodeId": "$0", "radius": 16 } },
    { "tool": "set_fills", "params": { "nodeId": "$0", "fills": ["<原容器 fills>"] } },
    { "tool": "set_effects", "params": { "nodeId": "$0", "effects": ["<原容器 effects>"] } },
    { "tool": "reorder_nodes", "params": { "nodeIds": ["$0"], "index": 0 } },
    { "tool": "set_fills", "params": { "nodeId": "<containerId>", "fills": [] } },
    { "tool": "set_effects", "params": { "nodeId": "<containerId>", "effects": [] } }
  ]
}
```
*(若原容器是 Auto Layout，先对该容器 `set_layout_mode(NONE)` 或给 `$0` 设 `set_layout_props({ layoutPositioning: "ABSOLUTE" })`，确保不顶动前景子图层。)*

**常用提速 `batch` 模板 — Auto Layout 冻结拆壳 + 一键展开**：
```json
{
  "ops": [
    { "tool": "set_layout_mode", "params": { "nodeId": "<alWrapper1>", "layoutMode": "NONE" } },
    { "tool": "set_layout_mode", "params": { "nodeId": "<alWrapper2>", "layoutMode": "NONE" } },
    { "tool": "expand_containers", "params": { "nodeIds": ["<rootId>"], "recursive": true, "includeSelf": false } }
  ]
}
```

### 4.3 零贡献效果整批验证与移除协议（策略 D）

1. **快速路径**：`diagnosis.json → effect_candidates.hidden_effects_fast_remove` 中已 `visible: false` 的条目，直接 1 次 `batch` 用 `set_effects` 从数组移除（无需截图）。
2. **整批验证 + `changed_bbox` 反查**：
   ```text
   # 1) 批量读取候选图层完整 effects（get_design_nodes 或复用 tree.json）并备份原数组
   # 2) 1 次 batch 把所有 verify_candidates 的目标条目设为 visible:false 写回
   # 3) 仅导出 1 次整画框 PNG -> effect-batch-off.png，与 before.png 跑 compare_pixels.py
   # 4a) max_abs_diff == 0 → 全部零贡献！1 次 batch 从各图层 effects 数组彻底删除这些条目
   # 4b) 非 0 → 用 changed_bbox 运行 analyze_tree.py --changed-bbox "x1,y1,x2,y2"：
   #     - 不与 changed_bbox 相交的候选 → 直接判定零贡献，整批删除
   #     - 与 changed_bbox 相交的候选 → 仅对此小子集二分验证，有贡献的写回原数组恢复
   ```
3. **关键约束（必守）**：
   - `set_effects` 是**整组替换**，写回时必须携带完整数组及原 `boundVariables`（阴影含 `color`/`offset`/`spread`/`blendMode`/`showShadowBehindNode`，模糊含 `radius`）。
   - **三类严禁走 `set_effects` 切换验证的对象（`unsafe_skip`）**：
     1. 绑定了共享 `effect style` 的图层（写节点 `effects` 会解绑样式）；
     2. **`blurType === 'PROGRESSIVE'` 的渐进模糊**（Figwright `toFigmaEffect` 只写回 `{ type, visible, radius }`，**会永久丢失渐进起止半径与起止偏移！**）；
     3. `GLASS`、`NOISE`、`TEXTURE`、`SHADER` 等当前 `set_effects` schema 不支持写入的类型。
   - 只删效果条目，绝不顺手删承载图层。

---

## 5. 收尾清理（Step 6，门禁通过后才执行）

1. **删备份**：`delete_nodes({ nodeIds: [backupId] })`，再 `search_nodes({ name: "_备份_" })` 确认页面无残留备份。
2. **复查**：再导 `after-clean.png` 与 `after.png` 跑 `compare_pixels.py` 确认仍为 `max_abs_diff == 0`。
3. **清临时文件**：删除 `artifacts/tidy-verify/<nodeId-clean>/` 整个目录（含所有 PNG、`diff.png`、`tree.json`、`abs-bounds.json`、`diagnosis.json`、`after-tree.json`、`after-diagnosis.json`），用 `Test-Path` 确认已不存在。
4. **复原临时状态**：复原或删除任何临时测试节点/锁/显隐状态。
