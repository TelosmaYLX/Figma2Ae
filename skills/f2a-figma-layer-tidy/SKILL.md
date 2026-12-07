---
name: f2a-figma-layer-tidy
description: "基于 F2A `.aep` 导出规则与动效师工作流的 Figma 图层整理技能。使用 F2A MCP 批处理与本地树诊断脚本，对选中画框执行非破坏性梳理：分离实例、删除屏外与无蒙版隐藏图层、展开冗余套娃与纯排版 Auto Layout 壳、板块化层级编排、最小化隔离不可导复杂效果（`*` 标记）、移除零贡献效果并统一全中文规范命名；动手前备份整画框，结构性决策自主执行，通过像素级零差异门禁（`max_abs_diff == 0`）后清理备份与临时文件。触发场景：整理 Figma 图层准备导出 AE/AEP、优化 F2A 导出结构、规范中文图层命名、清理冗余分组/屏外/隐藏图层与零贡献效果、排查特效/混合模式/蒙版合并范围、整理前后像素一致性校验。"
---

# F2A Figma 图层整理（面向 AEP 导出与动效师工作流）

> **核心原则**：最大化保留可动画图层与可编辑属性，仅对目标交付环境无法原生还原的复杂效果做**最小范围隔离或合并**；**整理前后渲染画面必须像素级完全一致**；全部整理命名**统一采用清晰简洁的中文规范**。

---

## 硬约束（不可违反）

1. **视觉零偏差硬门禁**：整理前导出基准图 `before.png`，整理后以对应根节点 ID 与相同倍率导出 `after.png`，经 [`scripts/compare_pixels.py`](scripts/compare_pixels.py) 校验尺寸一致且 `max_abs_diff == 0`。任何差异必须立即回退修复，未通过禁止宣布完成。
2. **保留可动画层优先，最小化合并**：凡 F2A 可原生导出或需独立做关键帧动画的元素（分层前景 UI、独立卡片/按钮/图标/文字/角色部件、独立 `DROP_SHADOW`、常规遮罩与图片）禁止合并；不可原生导出的复杂效果仅做最小局部隔离（`*` 前缀），绝不连带吞噬上方可动文字或前景元素。
3. **不凭猜测改视觉参数，结构性决策自主执行**：不擅自修改颜色、透明度、混合模式、效果参数、字体字号、绝对视觉坐标或有效 `clipsContent`。分离实例、删屏外整块、删无蒙版隐藏层、Auto Layout 冻结拆壳、抽离 `*底框`、局部标 `*`、移除零贡献效果均自行判断并直接执行，不逐项询问用户。
4. **备份先行、门禁后清理**：动手前用 1 次 `batch` 复制整画框为隐藏锁定备份（`_备份_<原名>_<时间戳>`）；仅在 Step 5 像素门禁通过后才在 Step 6 删除备份与 `artifacts/tidy-verify/` 下全部临时文件。
5. **全中文统一规范命名**：整理后的有效可见图层与容器名称统一使用简洁规范的中文命名（`[控制前缀][模块]_[元素][_两位序号][（混合模式）]`），清零自动命名，同级可见兄弟严禁重名，严禁非法文件名字符（含 `%`）与 F2A 系统自动后缀冲突，保留 `[root] ` 前缀，非默认混合模式强制加中文全角括号后缀，无误标 `*`。

---

## 开始前：参考资料与第 0 步

`<SKILL_DIR>` 一律指本 `SKILL.md` 所在目录（执行命令前替换为实际路径）：
- **兼容性矩阵与命名词表**：[`references/f2a-aep-compatibility.md`](references/f2a-aep-compatibility.md)
- **MCP 批处理与工具手册**：[`references/mcp-tool-playbook.md`](references/mcp-tool-playbook.md)
- **确定性树诊断脚本**：[`scripts/analyze_tree.py`](scripts/analyze_tree.py)（标准库，支持 `--abs-bounds` 与 `--changed-bbox`）
- **像素零差异门禁脚本**：[`scripts/compare_pixels.py`](scripts/compare_pixels.py)

### 第 0 步：确认连接、选区与交付目标

1. 调用 `get_f2a_status`（多文档同时打开时用 `join_channel` 选定目标）。
2. 调用 `get_selection` 确认目标根节点（多选取共同顶层祖先）；**未选中时先引导用户选中目标画框再继续**，等待期间只做只读准备并列出候选画框，不自行猜测动手。
3. 确认交付目标：默认按 **AE 通用/视频工程（F2A 默认导出配置）**；仅在用户明确要求 Web/Lottie，或明确要求在导出时开启 `preserveBackgroundBlur` 插件模式时，按对应分支处理背景模糊与图片调色。

---

## 标准六步高速工作流

### Step 1：1 次 `batch` 备份 + 基准采图

1. **1 次 `batch` 完成整画框隐藏备份**：记录 `rootId`、名称、尺寸（`width × height`）与位置（`x, y`），用单次 `batch` 执行 `clone_node`（偏移 `root.x + root.width + 200, root.y`）→ `batch_rename_nodes("$0", "_备份_<原名>_<yyyyMMdd-HHmmss>")` → `set_visible(["$0"], false)` → `set_locked(["$0"], true)`，记录 `backupId` 至 Step 6。备份名不得以 `*` 开头，后续扫描一律限定 `root: rootId`。
2. **单次基准采图 `before.png`**：调用 `save_screenshots({ nodeIds: [rootId], format: "PNG", scale: 1, outDir: "artifacts/tidy-verify/<nodeId-clean>" })`（高精细稿按需加存 `scale: 2`）。**一律以返回的 `saved[].path` 为准**记为 `<dir>/before.png`，直接本地读图理解画面结构，无需重复调用 `get_screenshot`。

---

### Step 2：屏外实例先删后拆 + 全树读取与确定性诊断

> 分离实例会改变内部全部节点 ID，务必先删整体在屏外的实例并完成可见实例分离，再拉全树交脚本诊断。

1. **浅层摸排与屏外实例直删**：并行调用 `get_design_context({ nodeId: rootId, detail: "compact", depth: 3 })` 与 `search_nodes({ type: "INSTANCE", root: rootId, limit: 1000 })`。对明显整体在屏外且不在 Auto Layout 流内的浅层实例直接 `delete_nodes`。
2. **递归分离可见区实例**：若 `rootId` 自身是 `INSTANCE`，先单独 `detach_instances({ nodeIds: [rootId], recursive: true })` 并用 `newId` 更新 `rootId`；其余最外层可见实例一次 `detach_instances({ nodeIds: outerInstanceIds, recursive: true })`。
3. **全树读取 + `analyze_tree.py` 诊断**：
   - 调用 `get_design_context({ nodeId: rootId, detail: "full" })`（触发 `sectionPlan` 时逐段合并），写入 `<dir>/tree.json` 并运行：
     ```powershell
     python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" > "<dir>/diagnosis.json"
     ```
   - 若 `offscreen_blocks.caution` 含旋转/翻转节点，调用 1 次 `get_nodes_info({ nodeIds: [rootId, ...cautionIds] })` 存为 `<dir>/abs-bounds.json`，加 `--abs-bounds "<dir>/abs-bounds.json"` 重跑复核，将确认屏外的旋转节点并入 `safe_to_delete`。
   - 脚本输出覆盖：`offscreen_blocks`、`hidden_nodes`、`expandable_containers` / `single_child_wrappers` / `autolayout_wrappers`、`redundant_clips`、`naming_audit`、`aep_risks`、`effect_candidates`。

---

### Step 3：自主决策树（策略 0 与 A–D）

拿到 `diagnosis.json` 后直接按以下策略规划并进入 Step 4，取舍理由统一汇总到最终报告。

#### 策略 0：屏外整块与无蒙版关系的隐藏图层——直接删除（最优先）
- **屏外整块删**：`offscreen_blocks.safe_to_delete` 整棵子树一次 `delete_nodes` 删除；位于 Auto Layout 流内的 `needs_unlock_autolayout` 先对父容器 `set_layout_mode(NONE)` 冻结视口内兄弟坐标后再整批删。
- **无蒙版关系的隐藏图层直接删**：本画框导出固定帧画面，`hidden_nodes.safe_to_delete` 中的所有 `visible: false` 图层与整棵隐藏子树（含可见区内隐藏层，以及内部虽有局部蒙版但整体已关闭、对可见画布零影响的独立废弃隐藏容器）默认直接整批删除，不为“以后可能滚动/切换状态”保留。
- **两级蒙版保护与兜底**：
  - `hidden_nodes.mask_source_protected`（可见父级内自身为 `isMask: true`）与 `hidden_nodes.mask_scope_protected`（位于可见蒙版作用域内的隐藏兄弟）**不自动删除**，保持原样并写入报告；
  - 不删仍在裁切视口内兄弟的屏外 `isMask`；用户明确要求保留的状态层不删；
  - 任一批删除若触发像素门禁非 0（阴影/模糊外溢、蒙版或混合依赖），立即撤回并保留，在报告中说明原因。

#### 策略 A：保留原生可编辑层（不合并）
以下内容 F2A 可原生导出或安全处理，**保持分层不标 `*`**：
- 基础形状（`RECTANGLE`、`ELLIPSE`、`VECTOR`、`STAR`、`POLYGON`、`LINE`）与有 `fillGeometry` 的静态 `BOOLEAN_OPERATION`
- 纯色、线性/径向渐变、常规描边（虚线或 `< 1px` 细描边 F2A 导出时自动轮廓化）
- 普通 `TEXT`（计划用「可编辑文字」导出时用 `get_fonts` 查缺字）
- 单张 `IMAGE` 填充（`FIT`/`FILL`/`TILE` 均原生保留，`TILE` 自动走 `fillOnly` 不吞子层）；AE 交付下的图片调色层同样保留不标 `*`（默认关闭 `preserveImageFilters` 时容器也走 `fillOnly` 安全固化填充；Web/Lottie 按需单独处理）
- 普通带底色/描边的 `FRAME` 容器（F2A 默认开启「单图层嵌套预合成」时会自动将 Frame 底框封为独立黄色单层预合成，无需强拆普通 Frame）
- 仅含 `DROP_SHADOW` 的图层/文字（F2A 自动分离纯投影）与常规纯色 Alpha/Luma 矢量蒙版
- **背景模糊（`BACKGROUND_BLUR`）边界**：F2A 面板默认**关闭** `preserveBackgroundBlur`，此时挂在**容器**上的 `BACKGROUND_BLUR` 会把整个容器与前景子层一起压平！因此**容器级 `BACKGROUND_BLUR` 默认走策略 B 抽离 `*磨砂底框`**（仅当用户明确要求开启 `preserveBackgroundBlur` 插件模式且满足条件时才保留并保护祖先 `PASS_THROUGH` 穿透链）；叶子级 `BACKGROUND_BLUR` 保持单层独立即可。

#### 策略 B：1 次 `batch` 抽离容器 `*底框`（保前合后）
当**容器本身**挂了会导致整组被栅格化的属性（`INNER_SHADOW`、`LAYER_BLUR`、`GLASS`、`NOISE`、`TEXTURE`、`SHADER`、默认导出或 Web/Lottie 下的 `BACKGROUND_BLUR`，或容器填充了 `GRADIENT_ANGULAR`/`GRADIENT_DIAMOND`/`PATTERN`/`VIDEO`），且内部包含**需要动画的前景子层**时：
- 用 **1 次 `batch`** 在容器 `index: 0` 新建同等坐标、尺寸、圆角、填充与效果的底层矩形并加 `*` 前缀（如 `*卡片_底框`），清空原容器 `fills` 与 `effects` 保留为纯分组容器，完整释放前景文字与图标。
- `BACKGROUND_BLUR`/`GLASS` 抽离后必须保持原 Z 序紧贴下方背景，并过像素门禁验证。

#### 策略 C：最小静态闭环局部标 `*`
仅在不阻碍动效需求时做最小范围合图：
1. **无可动前景的不可导效果容器**：如纯静态模糊投影/纹理组，直接对该静态组标 `*` 收口。
2. **叶子不可导质感 + 相邻静态装饰底板**：普通单层叶子（`INNER_SHADOW`/`LAYER_BLUR`/`GLASS`/`NOISE`/`TEXTURE`/`SHADER`/`TEXT_PATH`/特殊渐变/倾斜 `CROP`）F2A 会自动单层转 PNG，保持独立即可；仅当它与相邻纯静态纹理/边框共同构成复合卡片底板时，可将静态底板归组标 `*xxx_底框`，前景 `TEXT`/图标保持独立。
3. **单节点 ≥2 个可见 `IMAGE` 填充**（F2A 只读第一张）：按堆叠顺序拆为多个单图节点，或纯静态直接标 `*`。
4. **自闭环的纯静态多层混合堆栈 / 复杂共享蒙版重叠纹理**：仅对**内部自闭环（有不透明或 `NORMAL` 底图、无需透底混合）**且无位移动效需求的静态纹理组归组标 `*`；依赖外部背景做滤色/柔光/叠加混合、内部无前置 `NORMAL` 底图的透明氛围组**勿随空容器标 `*`**（会触发 `aep_risks.starred_backdrop_blends`，且多混合模式组会在导出时被迫拆 pass）。
5. **无动画价值的超碎静态矢量群**（数十上百个装饰碎路径只需整体运动）：归组标 `*`（仅纯同色无效果/渐变时考虑 `flatten_nodes`）。

> **决策优先级**：① 策略 B 保前合后 → ② 策略 C 最小静态闭环标 `*` → ③ 不确定时选更保守侧（保留分层）并写明理由；屏外与无蒙版隐藏层按策略 0 直接清理。

#### 策略 D：零贡献效果整批验证与移除
1. **快速路径**：`effect_candidates.hidden_effects_fast_remove` 中已 `visible: false` 的条目，直接 1 次 `batch` 从 `effects` 数组移除。
2. **整批验证 + 空间反查**：备份 `verify_candidates` 图层的完整 `effects`（含 `boundVariables`）→ 1 次 `batch` 全部设为 `visible: false` → 导 1 次整画框 PNG 与 `before.png` 比对：
   - `max_abs_diff == 0` → 整批零贡献，1 次 `batch` 从数组彻底移除；
   - 非 0 → 用 `changed_bbox` 跑 `analyze_tree.py --changed-bbox "x1,y1,x2,y2"`：不相交候选直接移除，相交小子集二分复核，有贡献的写回原数组恢复。
3. **三条禁区（对应 `unsafe_skip`）**：只删效果不删图层；不解绑共享 `effect style`；**`blurType === 'PROGRESSIVE'` 渐进模糊**与 `GLASS`/`NOISE`/`TEXTURE`/`SHADER` **严禁走 `set_effects` 验证**（`set_effects` 写回会丢失渐进模糊参数或报错），保守保留并在报告注明。

---

### Step 4：分阶段高速执行

每个高风险结构阶段完成后立即 `save_screenshots` + `compare_pixels.py` 快检（`batch` 失败不自动回滚 `rolledBack: false`）：

#### 阶段 1：屏外与隐藏清理 + Auto Layout 冻结拆壳 + 冗余裁剪清理 + `expand_containers`
1. 按策略 0 对 `needs_unlock_autolayout` 父容器 `set_layout_mode(NONE)` 后，将 `offscreen_blocks.safe_to_delete`、`needs_unlock_autolayout` 与 `hidden_nodes.safe_to_delete` 整批 `delete_nodes` 删除（跳过 `mask_source_protected` 与 `mask_scope_protected`）→ 像素快检。
2. 用 1 次 `batch` 将 `autolayout_wrappers` 设为 `set_layout_mode(NONE)`，并将 `redundant_clips` 设为 `set_clips_content(false)`。
3. 调用 `expand_containers({ nodeIds: [rootId], recursive: true, includeSelf: false })` 一键自底向上展开全部冗余空壳 → 跑阶段 1 像素快检。

#### 阶段 2：动效层级编排（2–3 层骨架 + 单图层预合成协同）
1. **2–3 层板块化骨架**：顶层画框 → 功能板块组（底→顶如 `背景区` → `顶栏`/`主视觉`/`标题区`/`内容区`/`按钮区` → `前景氛围`）→ 动效原子元素；Z 序与裁剪等价时，将深埋在背景内的核心板块用 `reparent_nodes` 提至顶层。严禁压平原本分层的前景交互 UI（原稿本就压平的保持原状并在报告注明）。
2. **原子收敛与错帧排序**：整体运动的碎矢量图标用 `group_nodes` 归为单个原子组（防单图层预合成爆炸），避免新建无意义单子层透明空壳；需瀑布错帧的同类卡片/列表项在不改变像素重叠遮挡的前提下用 `reorder_nodes` 按视觉流排序。
3. **蒙版封闭与安全边界**：`group_nodes` 仅限同非 Auto Layout 父级兄弟；纯逻辑分组优先 `GROUP`，真实溢出 `FRAME` 保留 `clipsContent: true`；`isMask: true` 蒙版与被罩内容收拢进独立封闭 `xxx_遮罩组`（蒙版置 `index: 0`）→ 跑阶段 2 像素快检。

#### 阶段 3：零贡献效果清理 + 复杂效果隔离 + `*` 标记
1. 先按策略 D 清理零贡献效果（先除无效模糊/内阴影再判合图）；
2. 按策略 B 用 1 次 `batch` 抽离容器 `*底框`；
3. 处理单节点多 `IMAGE` 填充与混合圆角裁剪风险；
4. 按策略 C 为最小静态闭环加 `*` 前缀 → 跑阶段 3 像素快检。

#### 阶段 4：全中文规范批量命名（1 次 `batch_rename_nodes`）
命名词表与混合模式对照见 [`references/f2a-aep-compatibility.md`](references/f2a-aep-compatibility.md)：
1. **统一全中文语义格式**：`[控制前缀][模块]_[元素][_两位序号][（混合模式）]`（建议 ≤ 24 字、模块前置，如 `背景_底图`、`卡片01_底框`、`*卡片01_质感纹理`、`前景_光斑_01（滤色）`），彻底清零所有自动生成名称。
2. **防重名与顺序编号**：同级可见兄弟严禁重名，容器/预合成名尽量带模块前缀可区分；同类错帧序列按视觉流用 `01`、`02`、`03` 编号。
3. **前缀、字符安全与系统后缀避让**：
   - 保留 `[root] ` 前缀（与 `*` 共存写作 `[root] *名称`），核查无非合并意图图层以 `*` 开头；
   - 严禁使用 `/ \ : ? " < > | %` 及尾部空格或 `.`（如 `Icon / Star`、`50%遮罩` 清洗为 `图标_星标`、`半透明遮罩`）；
   - 严禁以 F2A 自动追加后缀结尾：`_投影`、` 背景模糊`、`_叠加合并`、`_填充`、`_原图对照`、` 内容`、` 蒙版`、` matte`、` crop`、` stroke`；
   - 节点或填充/描边使用非默认混合模式（叶层非 `NORMAL`、容器非 `PASS_THROUGH`）时，必须在名称末尾追加中文全角括号后缀（如 `（柔光）`），避免重复追加。
- 可选：对纯静态参考底图用 `set_locked` 锁定防误触（不影响 F2A 导出）。

---

### Step 4.5：整理后轻量结构复检（分硬阻断与软复核）

重新调用 `get_design_context({ nodeId: rootId, detail: "full" })` 存为 `<dir>/after-tree.json` 并运行 `analyze_tree.py`（有旋转 `caution` 时补 1 次 `get_nodes_info` 传 `--abs-bounds`）：
- **硬阻断项（须清零后再进 Step 5）**：
  - 未经像素门禁撤回保留的 `offscreen_blocks.safe_to_delete == 0`、`hidden_nodes.safe_to_delete == 0`
  - `aep_risks.container_raster_traps == 0`（除非用户明确指定 `preserveBackgroundBlur` 插件模式而保留容器背景模糊）
  - `aep_risks.starred_backdrop_blends == 0`（严禁对内部无 `NORMAL` 底图、依赖外部背景混合的透明穿透组标 `*`）
  - `effect_candidates.hidden_effects_fast_remove == 0`
  - 有效可见层（已自动跳过隐藏层与 `*` 组内部）的 `naming_audit.auto_named == 0`、`illegal_chars == 0`、`reserved_suffixes == 0`、`duplicate_siblings == 0`、`missing_blend_suffix == 0`
- **软复核项（按需收口或写明保留理由，不硬卡死流程）**：
  - `autolayout_wrappers`、`single_child_wrappers`（合理语义单子层板块或已锁定容器允许保留）、`redundant_clips`、`offscreen_blocks.caution`（如屏外有效蒙版）、`naming_audit.too_long`。

---

### Step 5：像素级一致性最终门禁

1. 以与 Step 1 对应的 `rootId`、`format: "PNG"`、`scale` 与目录调用 `save_screenshots` 存为 `<dir>/after.png`。
2. 运行硬门禁：
   ```powershell
   python "<SKILL_DIR>/scripts/compare_pixels.py" "<dir>/before.png" "<dir>/after.png" --diff "<dir>/diff.png"
   ```
   - **唯一通过标准**：`same_size == true` 且 `max_abs_diff == 0`、`changed_pixels == 0`。
   - 若失败：结合 `diff.png` 与 `analyze_tree.py --changed-bbox` 定位排查并修复，重跑至 `max_abs_diff == 0` 方可进入 Step 6。

---

### Step 6：收尾清理与最终报告（仅在像素门禁通过后执行）

> 校验未通过时严禁执行本步，必须保留隐藏备份继续排查。

1. **删除备份并复检**：`delete_nodes({ nodeIds: [backupId] })`，用 `search_nodes({ name: "_备份_" })` 确认页面无残留；再导 `after-clean.png` 与 `after.png` 跑 `compare_pixels.py` 确认仍为 `max_abs_diff == 0`。
2. **清理全部临时文件**：删除整个目录 `artifacts/tidy-verify/<nodeId-clean>/`（含所有 PNG、`diff.png` 与 JSON），用 `Test-Path` 确认已不存在（若用户要求保留证据图，移至指定路径并说明）。
3. **输出精炼最终报告**：
   - **视觉一致性校验**：尺寸、`max_abs_diff = 0`、`changed_pixels = 0`、备份与临时目录已清理确认。
   - **结构前后对比**：总节点数、有效可见节点数、最大深度、容器数、展开空壳/Auto Layout 壳数、分离实例数、删除屏外/隐藏节点数、重命名数。
   - **保留的可动画/可编辑资产**：矢量、文字、独立图片、原生遮罩、图片调色清单（原稿本就压平的板块在此注明）。
   - **已合并的 `*` 项清单**：名称、节点 ID、合并原因与前景解耦方式。
   - **已删除与受保护的屏外/隐藏图层**：分别列出已删除项及因 `mask_source_protected`、`mask_scope_protected` 或门禁非 0 而保留的项及原因。
   - **已移除与跳过的零贡献效果**：图层名、节点 ID、效果类型与判定方式，以及因共享样式/`PROGRESSIVE`/不支持类型/门禁非 0 而保留的候选说明。
