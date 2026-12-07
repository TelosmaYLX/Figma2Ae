---
name: f2a-figma-layer-tidy
description: "基于 F2A 最新 `.aep` 导出规则与动效师工作流的 Figma 图层整理技能。使用 F2A MCP 批处理（`batch`、`expand_containers`、`detach_instances`）与本地树诊断脚本（`analyze_tree.py`，自动解析 `globalVars.styles` 并支持 `--abs-bounds` 复核旋转/翻转屏外节点），对选中画框执行高速非破坏性梳理：统一全中文语义规范命名（含混合模式全角括号后缀、同级防重名、非法字符与保留后缀避让）、2–3 层动效板块化层级编排（不将主视觉/前景深埋背景区）、Auto Layout 冻结拆壳、超长/冗余裁剪画框治理、单图层嵌套预合成协同、可编辑背景模糊/图片调色按交付目标精准保留、容器模糊/GLASS 底框/静态多层混合堆栈最小化局部隔离（`*` 标记）、屏外整块与无蒙版关系的隐藏图层直接自动删除、零贡献效果批量验证清理；动手前 1 次 `batch` 复制整画框为隐藏备份，结构性决策自主判断，整理后强制执行结构/命名复检门禁（Step 4.5）与像素级零差异门禁（Step 5 `max_abs_diff == 0`），通过后再删除备份并清理全部临时文件。触发场景：整理 Figma 图层准备导出 AE/AEP、优化 F2A 导出结构、规范中文图层命名与预合成层级、批量展开冗余套娃与 Auto Layout 壳、排查特效/混合模式/蒙版/裁剪合并范围、清理屏外冗余/隐藏图层与零贡献效果、整理前后像素一致性校验。"
---

# F2A Figma 图层整理（面向 AEP 导出与动效师工作流）

> **核心原则**：最大化保留可动画图层与可编辑属性，仅对目标交付环境无法原生还原的复杂效果做**最小范围合并**；**整理前后设计稿的渲染画面必须像素级完全一致**，绝不允许改变视觉表现；全部整理命名**统一采用清晰简洁的中文规范**。

---

## 硬约束（不可违反）

1. **视觉零偏差硬门禁**：整理前必须导出基准 PNG（`before.png`），整理后必须以对应根节点 ID 和相同倍率导出结果 PNG（`after.png`），并用 [`scripts/compare_pixels.py`](scripts/compare_pixels.py) 校验尺寸完全一致且 RGBA 逐像素最大差 `max_abs_diff == 0`。任何尺寸变化或像素差异都必须立即回退/修复，未通过校验禁止宣布完成。
2. **保留图层优先，最小化合并**：凡是 F2A `.aep` 可原生导出或动效师需要独立做关键帧动画的元素（独立卡片、按钮、图标、文字、角色部件、背景元素、独立 `DROP_SHADOW` 层，以及 AE 交付下满足原生条件的 `BACKGROUND_BLUR` 与图片调色层），**禁止合并**；**严禁将原本分层的前景交互/内容 UI 板块整块压平为单张图**（若设计原稿本身已是单张合图，须在最终报告中明确注明「原稿已压平，无法拆层」）。
3. **仅在最小必要范围内合并复杂效果**：对于无法在目标交付模式下原生还原的复杂效果（如 `GLASS`、`INNER_SHADOW`、`LAYER_BLUR`、`NOISE`、`TEXTURE`、`SHADER`、Web/Lottie 交付下的 `BACKGROUND_BLUR`/图片调色、特殊渐变/图案、多层静态混合叠加纹理等），优先将其隔离在**最小叶子或最小静态局部组**并添加 `*` 前缀（F2A 栅格化标记），避免连带吞噬上方的可动文字或前景元素。
4. **绝不凭猜测改动视觉参数，但结构性决策自行判断**：不擅自修改颜色、透明度、混合模式、效果参数、字体字号、绝对视觉坐标或实际起裁剪作用的 `clipsContent`。合并（`*`）、`flatten_nodes`、拆出背景、Auto Layout 冻结解绑、删除隐藏层、**删除屏外元素**、**移除对画面无贡献的效果（不限于模糊）**等**结构性决策由你自行判断并直接执行，不要逐项询问用户**。
   - **屏外元素与无蒙版关系的隐藏图层默认直接删除**：本画框导出的是固定帧画面，对当前画面无影响的屏外元素与 `visible: false` 隐藏图层（含可见区内的隐藏层、以及内部虽含局部蒙版但整体已关闭且对可见画布零影响的独立废弃隐藏容器）均默认直接整批删除，不要求用户确认，也不为“以后可能滚动/切换状态”保留或改标 `*`；位于 Auto Layout 内的屏外子项先冻结父容器 `layoutMode: NONE` 再删。**唯一例外**：① **与可见画布存在蒙版关系的隐藏图层不自动删除**（自身在可见父级内为 `isMask: true`，或所在可见同级存在蒙版作用域关系的隐藏层）；② 删除后像素门禁非 0（阴影/模糊外溢、蒙版或混合依赖）时立即撤回并保留；③ 用户明确点名要求保留的特定状态层。
   - **零贡献效果默认直接移除**：任何普通可写效果（`DROP_SHADOW`、`INNER_SHADOW`、`LAYER_BLUR`、非渐进 `BACKGROUND_BLUR`）经隐藏验证 `max_abs_diff == 0`（已 `visible:false` 直接走快速路径）即移除该效果条目（只删效果、不删图层）。**红线**：绑了共享 `effect style`、`blurType === 'PROGRESSIVE'` 渐进模糊、或 `GLASS`/`NOISE`/`TEXTURE`/`SHADER` 等 `set_effects` 不支持写入的类型**严禁走 `set_effects` 切换验证**，必须保守保留并在报告注明。
   - **组件实例默认自动全部分离**：先删整体在屏外的实例，再对可见区内的实例由外向内递归分离为普通 Frame。
5. **备份先行、收尾清理**：动手前必须用 1 次 `batch` 复制**整个目标画框**，改名为 `_备份_<原名>_<时间戳>` 并隐藏锁定；**只有 Step 5 像素门禁通过后**才允许在 Step 6 删除该备份，并同步清理 `artifacts/tidy-verify/` 下本次产出的全部临时 PNG、JSON 与 diff 文件。
6. **全中文统一规范命名**：整理后的图层与容器名称统一使用简洁规范的中文命名（格式 `[控制前缀][模块]_[元素][_两位序号][（混合模式）]`），同级严禁重名，严禁非法文件名字符与 F2A 系统自动后缀冲突，保留 `[root] ` 基准标记。

---

## 开始前：参考资料、脚本与连接确认

开始整理前按需查阅随附资料（`<SKILL_DIR>` 一律指本 `SKILL.md` 所在目录，执行前替换为实际路径）：
- **F2A AEP 兼容性、中文命名词表与合并矩阵**：[`references/f2a-aep-compatibility.md`](references/f2a-aep-compatibility.md) —— 详述 F2A 最新默认行为（单图层嵌套预合成、可编辑背景模糊、可编辑图片调色、`TILE` 自动隔离、`*` 组边界、`[root] ` 前缀）、失真陷阱、中文词表与混合模式后缀对照表。
- **F2A MCP 工具调用与提速手册**：[`references/mcp-tool-playbook.md`](references/mcp-tool-playbook.md) —— 详述 `batch` 全写命令白名单、`expand_containers`、`group_nodes` Z 序保持、`reparent_nodes` 矩阵还原、批量效果验证与工具降级映射。
- **确定性树诊断脚本**：[`scripts/analyze_tree.py`](scripts/analyze_tree.py) —— 仅依赖 Python 标准库，自动解析 Figwright `globalVars.styles` 去重引用并支持 `--abs-bounds` 精准包围盒合并，一键算出屏外整块、两级蒙版保护隐藏层、可展开空壳、Auto Layout 纯排版壳、中文命名/混合模式缺项、AEP 风险（容器模糊陷阱、叶子 `GLASS`/`LAYER_BLUR`、静态多层混合堆栈等）、超长/冗余裁剪画框、零贡献效果候选及 `--changed-bbox` 空间反查。
- **像素零差异门禁脚本**：[`scripts/compare_pixels.py`](scripts/compare_pixels.py) —— 校验尺寸与逐像素 RGBA 最大差 `max_abs_diff == 0`。

### 第 0 步：确认文档连接、选区与交付目标

1. 调用 `get_f2a_status`（若多个 Figma 文档打开，用 `join_channel` 选中目标文档）。
2. 调用 `get_selection` 确认目标根节点：已有选区就用选区（多选时取其共同顶层祖先）；**若用户未选中，先引导用户选中目标画框再继续**（说明需要选中要导出 AEP 的顶层画框或弹窗 Frame，等待期间只做只读准备并列出候选画框，**不要自行猜测目标就动手改造**）。
3. 明确交付倾向（若用户未明说，默认按 **AE 通用/视频工程优先**，仅在用户说明需导出 Web/Lottie 或由 `f2a-motion-production` 在 Web/Lottie 模式下调用时，将 `BACKGROUND_BLUR` 与图片调色视为需抽离标 `*`）。
4. 确认当前会话可用的 `f2a` MCP 工具集（完整版具备 `get_design_context`、`search_nodes`、`save_screenshots`、`batch_rename_nodes`、`group_nodes`、`ungroup_nodes`、`expand_containers`、`reorder_nodes`、`reparent_nodes`、`set_clips_content`、`set_visible`、`set_locked`、`detach_instances`、`set_layout_mode`、`batch` 等；缺失时按 [`references/mcp-tool-playbook.md`](references/mcp-tool-playbook.md) 降级）。

---

## 标准六步高速工作流

### Step 1：1 次 `batch` 备份 + 单次基准采图（硬门禁起点）

在执行任何改造前，只用 **2 次 MCP 调用**完成备份与采图：

1. **1 次 `batch` 完成整画框隐藏备份**
   - 记录目标根节点的 `rootId`、名称、精确尺寸（`width × height`）与画布位置（`x, y`）。
   - 用单次 `batch` 顺序执行 `clone_node`（偏移至 `root.x + root.width + 200, root.y`）→ `batch_rename_nodes("$0", "_备份_" + 原名 + "_" + yyyyMMdd-HHmmss)` → `set_visible(["$0"], false)` → `set_locked(["$0"], true)`，从 `results[0]` 记录 `backupId`（全程保留至 Step 6 才删）。
   - 备份名**绝不得以 `*` 开头**，且后续所有扫描必须限定 `root: rootId`，禁止整页扫描。

2. **单次基准采图 `before.png`（不重复调 `get_screenshot`）**
   - 调用 `save_screenshots({ nodeIds: [rootId], format: "PNG", scale: 1, outDir: "artifacts/tidy-verify/<nodeId-clean>" })`（高精细稿可按需加存 `scale: 2`）。
   - **一律以返回的 `saved[].path`（绝对路径）为准**记录为 `<dir>/before.png`，直接用本地看图工具阅读 `before.png` 直观理解画面主体与背景，无需再额外调一次 `get_screenshot` 重复渲染。

---

### Step 2：屏外实例先删后拆 + 唯一 1 次全树诊断（提速核心）

> **核心提速思路**：分离实例会让内部全部节点 ID 变更，因此**不要在分离实例之前拉取全树 `detail: "full"`**！先轻量清掉整体在屏外的实例并完成分离，再只做**唯一一次**全树读取并交给 `analyze_tree.py` 秒出诊断清单。

1. **浅层实例摸排与屏外实例直删**
   - 并行调用 `get_design_context({ nodeId: rootId, detail: "compact", depth: 3 })` 与 `search_nodes({ type: "INSTANCE", root: rootId, limit: 1000 })`。
   - 若某些顶层/浅层 `INSTANCE`（如弹窗稿背后整页长组件中完全位于有效视口外的区块）整体在屏外且不在 Auto Layout 流内，直接先 `delete_nodes` 删掉并快检，避免分离出数百个废节点撑爆后续上下文。
2. **自动全部分离可见区内的实例**
   - 若 `rootId` 自身即为 `INSTANCE`，先单独 `detach_instances({ nodeIds: [rootId], recursive: true })` 并用返回的 `newId` 更新 `rootId`。
   - 对其余最外层可见区 `INSTANCE` 一次调用 `detach_instances({ nodeIds: outerInstanceIds, recursive: true })`。
3. **唯一 1 次全树读取 + 本地脚本确定性诊断（含 `--abs-bounds` 旋转复核）**
   - 实例已全部分离后，调用 `get_design_context({ nodeId: rootId, detail: "full" })`（若超节点预算触发 `sectionPlan`，逐段拉取合并）。
   - 将返回的 JSON 写入 `<dir>/tree.json` 并执行（脚本会自动解析 `globalVars.styles` 中的 `fill`/`stroke`/`effect` 去重引用与 `filtersApplied`）：
     ```powershell
     python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" > "<dir>/diagnosis.json"
     ```
   - **旋转/翻转屏外强制复核**：若 `diagnosis.json → offscreen_blocks.caution` 非空，立即用 **1 次** `get_nodes_info({ nodeIds: [rootId, ...cautionIds] })` 拉取精确 `absoluteBoundingBox`，保存为 `<dir>/abs-bounds.json` 并重跑：
     ```powershell
     python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" --abs-bounds "<dir>/abs-bounds.json" > "<dir>/diagnosis.json"
     ```
     确认真正位于视口外的旋转/翻转节点自动转入 `safe_to_delete`，视口内旋转节点不被误删。
   - 直接从 `diagnosis.json` 获取 7 大确定性结果，无需人工肉眼翻 JSON 算坐标：
     1. **`offscreen_blocks`**：整块屏外删除清单（已覆盖阴影/模糊外扩、`OUTSIDE` 描边、`clipsContent: false` 子树并集、蒙版裁切与 `--abs-bounds` 旋转/翻转精确校验，分为 `safe_to_delete`、`needs_unlock_autolayout`、`caution`）；
     2. **`hidden_nodes`**：隐藏图层三分类清单——`safe_to_delete`（无外部蒙版关系的整块 `visible: false` 图层，含内部自带局部蒙版但不影响可见画布的独立废弃隐藏容器，直接整批自动删除）、`mask_source_protected`（自身位于可见父级内且 `isMask: true` 的蒙版源，严格保护不删）与 `mask_scope_protected`（非蒙版源本身但位于可见蒙版同级作用域内的隐藏层，默认保护不自动删除并在报告中单独列出）；
     3. **`expandable_containers` / `single_child_wrappers` / `autolayout_wrappers`**：严格等价 `code.js` `_canExpand` 的可展开空壳（自动保护 `*` 标记，并自动跳过已隐藏或已标 `*` 的子树内部）、单子层空壳、以及解除 Auto Layout 后可展开的纯排版套娃；
     4. **`naming_audit`**：所有自动命名、`*` 标记（严格 `startsWith`）、`[root] ` 标记、非法字符、超长命名、系统保留后缀冲突、同级重名、以及缺失混合模式中文后缀清单（含有效可见标记 `visible`）；
     5. **`aep_risks`**：单节点多 `IMAGE` 填充、混合圆角裁剪 Frame、容器级不可导效果陷阱（`container_raster_traps`）、叶子级不可导特效（`leaf_raster_effects`，如 `GLASS`/`LAYER_BLUR`）、无文本的多层混合/模糊/调色静态堆栈（`complex_blend_stacks`）、可编辑/不可编辑 `BACKGROUND_BLUR`（含祖先穿透链检查）、可编辑图片调色、`TILE` 平铺填充、未独立封组的蒙版作用域（已标 `*` 强制合图组按 1 个静态栅格叶子计入预合成估算并截断其内部风险与混合冒泡）；
     6. **`clip_audit`**：`oversized_clips`（尺寸远超有效可见区 1.25× 的遗留长页裁剪画框）与 `redundant_clips`（所有可见子层均未溢出且无底色/圆角的冗余裁剪 Frame）；
     7. **`effect_candidates`**：仅针对可见图层统计 `hidden_effects_fast_remove`（已隐藏效果直接移除）、`verify_candidates`（疑似零贡献可见效果）与 `unsafe_skip`（共享样式、`PROGRESSIVE` 渐进模糊、`GLASS`/`NOISE`/`TEXTURE`/`SHADER` 禁动项）。

---

### Step 3：自主决策树（保留 / 拆底板 / 标 `*` / 删除）

拿到 `diagnosis.json` 后**直接按以下策略规划并进入 Step 4 执行，不要停下来逐项询问用户**；取舍理由统一汇总到最终报告。

#### 策略 0：屏外元素与无蒙版关系的隐藏图层——确认零影响后整块直接删除（最优先）
- **屏外元素整块删**：对 `offscreen_blocks.safe_to_delete` 整棵子树一次 `delete_nodes` 删除，不逐层拆解。
- **Auto Layout 冻结后删屏外**：对 `offscreen_blocks.needs_unlock_autolayout`（如被裁剪滚动列表里的几十条屏外列表项），先对对应 Auto Layout 父容器调用 `set_layout_mode({ nodeId: parentId, layoutMode: "NONE" })`（冻结视口内子项当前坐标），再整块删除屏外子项。
- **无蒙版关系的隐藏图层直接删**：对 `hidden_nodes.safe_to_delete` 中所有 `visible: false` 的图层与整棵隐藏子树（含可见区内的隐藏层，不再为“以后可能切换状态”保留），直接整批 `delete_nodes` 删除。
- **存在蒙版关系的隐藏图层除外（保护不删）**：对 `hidden_nodes.mask_source_protected`（自身在可见父级内为 `isMask: true`）与 `hidden_nodes.mask_scope_protected`（所在可见同级存在蒙版作用域关系的隐藏兄弟），一律**不自动删除**，保持原样并在最终报告中分项注明（方便用户后续决定是否清理备选层）；独立关闭且对可见画布无蒙版关系的废弃隐藏容器即使内部含局部蒙版也会直接归入 `safe_to_delete` 整棵清理。
- **其余红线与兜底**：含旋转/翻转不确定变换（`caution`）必须先用 1 次 `get_nodes_info([rootId, ...cautionIds])` 传 `--abs-bounds` 精准判定，不可跳过导致屏外漏删；不删仍在裁剪视口内兄弟的 `isMask` 蒙版；删完后若像素门禁非 0（如阴影/模糊外溢或意外蒙版依赖），立即撤回该块、保持原样并在报告说明原因。

#### 策略 A：坚决保留原生可编辑层（不合并）
以下内容 F2A 可高保真原生导出，**保留原样**（仅做中文命名与清晰编排）：
- 基础形状（`RECTANGLE`、`ELLIPSE`、`VECTOR`、`STAR`、`POLYGON`、`LINE`）与有 `fillGeometry` 的静态 `BOOLEAN_OPERATION`
- 纯色、线性渐变（`GRADIENT_LINEAR`）、径向渐变（`GRADIENT_RADIAL`）与常规描边（虚线或 `< 1px` 细描边 F2A 导出时自动轮廓化，不破坏原稿）
- 普通 `TEXT`（含富文本、段落属性、渐变文字；计划选「可编辑文字」导出时用 `get_fonts` 查缺字）
- 普通单张 `IMAGE` 填充（`FIT`/`FILL`/`TILE`：`TILE` 平铺填充 F2A 已走 `fillOnly` 自动隔离，容器有子层也无需拆底板）
- 普通带底色/描边的 `FRAME` 容器（F2A 默认开启「单图层嵌套预合成」时，会自动将该 Frame 自身底框包成独立黄色预合成，无需为让底框可动而强拆普通 Frame）
- 仅含 `DROP_SHADOW` 的图层/文字（F2A 自动分离纯投影 `*_投影`，前景保持可编辑）
- 常规纯色 Alpha/Luma 简单矢量蒙版（F2A 原生转 AE Track Matte）
- **AE 工程/视频交付下满足原生条件的背景模糊与图片调色**：
  - `BACKGROUND_BLUR`（含渐进模糊）：位于 `editable_background_blurs` 且无穿透阻断时可保留不标 `*`（导出开启 `preserveBackgroundBlur`）；
  - 图片调色滤镜（曝光/对比度/饱和度等）：位于 `editable_image_grades` 且无混合模式多填充冲突时可保留不标 `*`（导出开启 `preserveImageFilters`）。
  - *注意*：若目标为 **Web / Lottie 无插件交付**，上述两类仍走策略 B/C 抽离或标 `*`。

#### 策略 B：1 次 `batch` 拆分隔离（保前合后）
当**容器本身**挂了会导致整组被栅格化的属性（`INNER_SHADOW`、`LAYER_BLUR`、`GLASS`、`NOISE`、`TEXTURE`、`SHADER`、Web 交付或不可原生导出的 `BACKGROUND_BLUR`、或容器填充了 `GRADIENT_ANGULAR`/`GRADIENT_DIAMOND`/`PATTERN`/`VIDEO`），且内部包含**需要动画的前景子图层**时：
- 用 **1 次 `batch`** 将容器的背景绘制抽离成底层独立矩形节点（完全相同的坐标、尺寸、圆角、填充与效果），放在容器 `index: 0`（紧贴原先子节点之下）并加 `*` 前缀（如 `*卡片_底框`），原容器清空自身 `fills` 与 `effects` 保留为纯分组容器，100% 释放前景文字与图标！
- 注意：`BACKGROUND_BLUR`/`GLASS` 抽离后必须保持原 Z 序紧贴下方背景，并过像素门禁验证 `max_abs_diff == 0`。

#### 策略 C：局部合并 / 标记 `*`（最小静态闭环）
仅在满足以下条件且不阻碍动效师动画需求时，收敛为最小局部组并加 `*` 前缀（或单层标 `*`）：
1. **容器级不可导效果的纯静态投影/纹理组（`container_raster_traps`）**：若容器挂了 `LAYER_BLUR` / `INNER_SHADOW` 且内部**不含可动前景**（例如多层矢量蒙版 + 填充组成的纯静态标题投影组），直接对该静态组标 `*` 收口，避免导出一堆空转预合成；若内部含可动文字/图标则按策略 B 抽离 `*底框`。
2. **叶子 `GLASS` 等复杂质感 + 静态纹理/边框组合底框（`leaf_raster_effects`）**：对倒计时数字框、玻璃卡片等由「`GLASS` 底 + 静态纹理遮罩组 + 边框 + 可动文字」组成的复合卡片，将底层静态质感/纹理/边框归组标 `*xxx_底框`，前景 `TEXT` 保持独立可改文案/可动画；其余无法原生导出的单层叶子（`INNER_SHADOW`、`LAYER_BLUR`、`NOISE`、`TEXTURE`、`SHADER`、`GRADIENT_ANGULAR`、`GRADIENT_DIAMOND`、`PATTERN`、`VIDEO`、`TEXT_PATH`、倾斜 `CROP` 图片）保持最小单层隔离。
3. **单节点 ≥2 个可见 `IMAGE` 填充**（F2A 只读第一张）：按堆叠顺序拆成多个单图节点，或作为纯静态图直接标 `*`。
4. **纯静态多层混合/模糊/调色纹理堆栈（`complex_blend_stacks`）** 或 **复杂共享渐变/效果蒙版下的静态重叠纹理**：对无文本、含 ≥3 层混合模式/模糊/调色且无需逐层位移动画的静态背景/装饰纹理堆栈，收拢到最小闭环组并标 `*`（如 `*背景_质感底纹`）。**重要提醒**：F2A 对显式标 `*` 的组会锁定为单张完整合图（不再拆出内部混合 pass），因此**仅对内部自闭环（有不透明底或无需透底混合）的静态组标 `*`**；依赖下方外部背景做柔光/滤色叠加的透明光效层，如仍需与外部背景混合，不要随透明空容器整体标 `*`！
5. **无动画价值的超碎静态矢量群**（数十上百个纯装饰碎路径且只需整体运动）：归组标 `*`（纯同色无效果/无渐变时才考虑 `flatten_nodes`）。

> **自主决策优先级**：① 能拆就拆（策略 B 保前合后） → ② 拆了会变色或属静态闭环则局部标 `*`（策略 C） → ③ 不确定时选更保守侧（保留分层不合并）并写入报告；屏外元素按策略 0 处理，不走保守保留。

#### 策略 D：零贡献效果——整批验证与 `changed_bbox` 反查移除
1. **快速路径**：`effect_candidates.hidden_effects_fast_remove` 中已 `visible: false` 的效果（无样式绑定且类型受支持），无需截图验证，直接用 1 次 `batch` 从对应图层 `effects` 数组移除。
2. **整批验证 + 空间反查提速**：
   - 备份 `effect_candidates.verify_candidates` 涉及图层的完整 `effects` 数组（须保留所有字段与 `boundVariables`）；
   - 用 **1 次 `batch`**（`set_effects` 已在 `batch` 白名单内）把所有候选效果同时设为 `visible: false`；
   - 导出 **1 次**整画框 PNG 并跑 `compare_pixels.py` 与 `before.png` 比对：
     - 若 `max_abs_diff == 0` → 整批全为零贡献！直接用 **1 次 `batch`** 将这些条目从数组彻底移除；
     - 若非 0 → 把 `compare_pixels.py` 返回的 `changed_bbox` 传给 `python "<SKILL_DIR>/scripts/analyze_tree.py" "<dir>/tree.json" --changed-bbox "x1,y1,x2,y2"`：所有渲染框与 `changed_bbox` **不相交**的候选直接确认零贡献并移除，仅对**相交子集**做恢复/二分复核，有贡献的立即写回原 `visible: true` 数组。
3. **严守 3 条禁区（对应 `unsafe_skip`）**：
   - 只删效果条目，绝不顺手删承载图层；
   - 绑定了共享 `effect style` 的图层不自行解绑；
   - **`blurType === 'PROGRESSIVE'` 渐进模糊**以及 `GLASS`/`NOISE`/`TEXTURE`/`SHADER` 严禁走 `set_effects` 切换验证（`set_effects` 写回会丢失渐进模糊参数或报错），一律保守保留并在报告说明。

---

### Step 4：分阶段高速执行（`batch` + 原生工具 + 板块化编排 + 中文命名）

严格按以下 4 个阶段推进，充分使用 `batch`（注意 `batch` 中途失败不自动回滚 `rolledBack: false`，每个结构改造阶段完成后立刻做 1 次 `save_screenshots` + `compare_pixels.py` 快检）：

#### 阶段 1：屏外整块与无蒙版隐藏图层清理 + Auto Layout 冻结拆壳 + 裁剪清理 + 一键 `expand_containers`
1. **整批删除屏外块与无蒙版隐藏层**：若存在 `needs_unlock_autolayout`，先在 1 次 `batch` 中对对应父容器 `set_layout_mode(NONE)`，再将 `offscreen_blocks.safe_to_delete`（含经 `--abs-bounds` 确认的旋转/翻转屏外节点）、`needs_unlock_autolayout` 与 `hidden_nodes.safe_to_delete`（全部无蒙版关系的 `visible: false` 图层/整块隐藏子树）整批 `delete_nodes` 删除；**严格跳过 `hidden_nodes.mask_source_protected` 与 `mask_scope_protected`** → 立即跑 1 次像素快检（`max_abs_diff == 0`；非 0 则撤回并二分排查）。
2. **冻结纯排版 Auto Layout 套娃与清理冗余/超长裁剪**：
   - 对 `autolayout_wrappers`（无填充/描边/裁剪/效果、仅用于排版套娃的 Auto Layout 壳），先用 1 次 `batch` 全部 `set_layout_mode(NONE)` 冻结子节点精确坐标；
   - 对 `clip_audit.redundant_clips`（所有可见子层均未溢出且无圆角/底色的冗余裁剪 Frame），一并 `set_clips_content(false)`；
   - 对 `clip_audit.oversized_clips`（如在 2000px 视口内套着 5000px+ 遗留长页高度的画框），在保持可见区像素 0 差异的前提下收缩画框至有效视口或通过 `*` 合图收口，避免导出巨型预合成与锚点偏移。
3. **一键展开冗余空壳（包括解除 Auto Layout 后新露出的单子层透明空壳）**：
   - 调用 **`expand_containers({ nodeIds: [rootId], recursive: true, includeSelf: false })`**，一步自底向上展开全树全部满足 `_canExpand` 的冗余空 `FRAME` 与 `GROUP`（精确仿射矩阵零漂移，且自动跳过 `*` 强制合图容器、裁剪、透明度、混合模式、蒙版及 Auto Layout）。
   - **跑阶段 1 像素快检**，确认 `max_abs_diff == 0`。

#### 阶段 2：动效层级编排（2–3 层黄金骨架 + 顶层板块提升 + 单图层预合成协同）
> F2A 现已**默认开启「单图层嵌套预合成」**（每个独立叶子与带底色 Frame 自身背景都会生成黄色最小预合成）。层级编排必须以此为前提，做到「主合成一眼读懂、原子不炸裂、错帧有序、蒙版封闭」：

1. **顶层 2–3 层板块化骨架与防深埋提升**：
   - 主画框下尽量收束到 **2–3 层有效预合成深度**（顶层画框 → 功能板块组 → 动效原子元素），避免 4 层以上无意义深嵌套。
   - 按动效师视觉直觉将顶层子级组织为清晰板块（底 → 顶）：如 `背景区` → `顶栏` / `主视觉` / `标题区` / `内容区` / `交互按钮区` → `前景氛围`。
   - **避免把核心动效板块深埋在 `背景区` 内部**：若 `主视觉`（人物/主体）或 `前景氛围`（前景落叶/花瓣/粒子）原本深埋在 `背景区` 第 3+ 层内，且其上方/下方的 Z 序与裁剪等价，优先用 `reparent_nodes` 提升为顶层独立板块并验证 `max_abs_diff == 0`。
   - **不压平分层交互 UI**：严禁将原本分层的活动卡片、表单、按钮等前景 UI 板块合并成一张静态图；若原稿本身已是单张合图，保持原状并在报告中明确标注。
2. **动效原子单元收敛（防单图层预合成爆炸）**：
   - 多个细碎矢量路径若构成同一个整体运动的图标/徽章/装饰，用 `group_nodes` 收口为单个原子组（如 `卡片01_图标`）；
   - 杜绝无意义的“单子层透明空壳”（已在阶段 1 展开，阶段 2 成组时避免为单个叶子额外包透明外壳）。
3. **同类错帧元素按视觉流排序**：
   - 对需要瀑布错帧（Stagger）入场的同类卡片/列表项/时间轴节点，在**绝不改变有像素交集图层相对遮挡顺序**的前提下，用 `reorder_nodes` 按视觉阅读流（上→下 或 左→右）整理树序，方便导出后直接按序错帧。
4. **成组、裁剪与蒙版/背景模糊安全边界**：
   - `group_nodes` 现已默认保留选中节点原最高 Z 序位置（也可显式传 `index`），成组仅限同父级非 Auto Layout 兄弟；纯逻辑分组优先用 `GROUP`（不裁阴影），有真实溢出的裁剪 `FRAME` 严禁关闭 `clipsContent`；
   - **蒙版独立封闭成组**：所有 `isMask: true` 蒙版与其被遮罩内容尽量收拢进独立封闭组（如 `主视觉_遮罩组`，蒙版在 `index: 0`），防止蒙版向无关兄弟泄漏；
   - **保护可编辑背景模糊穿透链**：不要给 `editable_background_blurs` 的祖先容器改成 `NORMAL` 混合模式或加无谓裁剪/透明度。
   - **跑阶段 2 像素快检**，确认 `max_abs_diff == 0`。

#### 阶段 3：零贡献效果批量清理 + 复杂效果拆分隔离 + `*` 标记
1. 先按策略 D 清理 `hidden_effects_fast_remove` 与整批验证通过的零贡献效果（优先删掉无效模糊/内阴影，减少不必要合图）；
2. 按策略 B 用 **1 次 `batch`** 抽离带不可导容器效果的 `*底框`；
3. 处理单节点多 `IMAGE` 填充与混合圆角裁剪风险；
4. 对符合策略 C 的静态闭环局部组/节点加上 `*` 前缀；
5. **跑阶段 3 像素快检**，确认 `max_abs_diff == 0`。

#### 阶段 4：全中文规范批量命名（1 次 `batch_rename_nodes`）
> 纯改名不改变 Figma 画布渲染像素，全部汇总为 1 次 `batch_rename_nodes` 完成（含需移除的误标 `*`）。

严格遵守以下 **6 条中文命名铁律**（词表与混合模式对照见 [`references/f2a-aep-compatibility.md`](references/f2a-aep-compatibility.md)）：
1. **统一全中文语义格式**：`[控制前缀][模块]_[元素][_两位序号][（混合模式）]`，例如：`背景_底图`、`主视觉_角色立绘`、`标题区_主标题`、`卡片_01`、`卡片01_底框`、`卡片01_图标`、`*卡片01_质感纹理`、`按钮_立即领取`、`前景_光斑_01（滤色）`。单层名称建议 **≤ 24 字**，核心模块前置避免 AE 时间轴截断。
2. **彻底清零自动命名**：清除所有 `Frame xxx`、`Group xxx`、`Rectangle xxx`、`Ellipse xxx`、`Vector xxx`、`image xxx`、`矩形 xxx`、`编组 xxx` 等自动名称。
3. **同级严禁重名 + 错帧顺序编号**：同一父级下兄弟节点**不得重名**；容器/预合成名尽量带模块前缀全局可区分（如 `卡片01_图标`、`卡片02_图标`）；序列元素按视觉流统一用两位序号 `01`、`02`、`03` 编号。
4. **控制前缀精确守护**：
   - 若画框带有 F2A 基准标记 `[root] `，**严禁误删**；与 `*` 共存时必须写作 `[root] *名称`；
   - 改名后全局复核，确保没有任何**非合并意图**的图层以 `*` 开头！
5. **字符安全与系统后缀避让**：
   - 严禁使用 Windows/AE 非法字符 `/ \ : ? " < > | %` 及尾部 `.` 或空格（设计稿常见的 `Icon / Star`、`06 / 开服时间` 统一改为 `图标_星标`、`06_开服时间`）；
   - 严禁以 F2A 自动追加后缀结尾：`_投影`、` 背景模糊`、`_叠加合并`、`_填充`、`_原图对照`、` 内容`、` 蒙版`、` matte`、` crop`、` stroke`。
6. **非默认混合模式强制全角括号后缀**：凡节点本身使用非默认混合模式（叶层非 `NORMAL`、容器非 `PASS_THROUGH`），或填充/描边带非 `NORMAL` 混合模式的图层，**必须在名称末尾加上对应中文全角括号后缀**（如 `装饰_01（柔光）`、`纹理_底纹（正片叠底）`）；已有后缀不重复追加，普通默认模式不加括号。
- 可选：对纯静态参考背景层用 `set_locked` 锁定防误触（锁定不影响 F2A 导出）。

---

### Step 4.5：整理后结构与命名确定性复检门禁（进入 Step 5 前必跑）

> **目的**：杜绝整理漏网（遗留可见屏外层、漏删无蒙版隐藏层、漏加混合模式中文后缀、未解除的 Auto Layout / 单子层空壳、未处理的容器模糊陷阱等），用脚本 100% 确定性把关后再进像素终审。

1. 再次调用 `get_design_context({ nodeId: rootId, detail: "full" })` 写入 `<dir>/after-tree.json`，并运行 `analyze_tree.py`（若仍有 `caution`，配 1 次 `get_nodes_info` 传 `--abs-bounds`）生成 `<dir>/after-diagnosis.json`。
2. **硬性清零门禁**（全部为 0 才允许进入 Step 5，否则立即补修并重跑）：
   - `offscreen_blocks.safe_to_delete == 0` 且 `offscreen_blocks.caution == 0`
   - `hidden_nodes.safe_to_delete == 0`
   - `autolayout_wrappers == 0` 且 `single_child_wrappers == 0`
   - `naming_audit.auto_named == 0`、`illegal_chars == 0`、`reserved_suffixes == 0`、`duplicate_siblings == 0`
   - `naming_audit.missing_blend_suffix` 中所有 `visible == true` 条目为 `0`
   - `effect_candidates.hidden_effects_fast_remove == 0`
   - `aep_risks.container_raster_traps == 0`
3. **重点优化项复核**：确认 `clip_audit.oversized_clips`、`clip_audit.redundant_clips`、`aep_risks.complex_blend_stacks` 与 `leaf_raster_effects`（如 `GLASS` 复合卡片底框）均已合理收口，或具备明确保留理由写入报告。

---

### Step 5：强制像素级一致性最终门禁

1. **导出整理后图像**：
   - 使用与 Step 1 对应的根节点 ID（若根实例被分离则用更新后的 `rootId`）、相同的 `format: "PNG"`、`scale` 和目录，调用 `save_screenshots` 保存为 `<dir>/after.png`。
2. **运行像素对比硬门禁**：
   ```powershell
   python "<SKILL_DIR>/scripts/compare_pixels.py" "<dir>/before.png" "<dir>/after.png" --diff "<dir>/diff.png"
   ```
   - **唯一通过标准**：`same_size == true` 且 `max_abs_diff == 0`、`changed_pixels == 0`。
   - 若失败：立即查看 `changed_bbox` 与 `diff.png`（并可用 `analyze_tree.py --changed-bbox` 秒定位相交图层），排查并修复（撤销错改的裁剪/透明组/Z 序/Auto Layout/效果），**必须重新跑通 `max_abs_diff == 0` 才能进入 Step 6**。
3. **最终报告要素（Step 6 清理完成后一并输出）**：
   - **3.1 视觉一致性校验**：尺寸、`max_abs_diff = 0`、`changed_pixels = 0`、已清理备份与临时文件确认。
   - **3.2 图层与预合成结构对比**：整理前 vs 整理后（总节点数、最大层级深度、容器/预期预合成数、展开的空壳与 Auto Layout 壳数、分离的实例数、删除的屏外节点数、删除的隐藏节点数、重命名数）。
   - **3.3 保留的可动画/可编辑资产**：矢量形状、文字层、独立图片层、原生遮罩、可编辑背景模糊与图片调色清单（若某前景 UI 板块在设计原稿中本就是单张合图，在此明确注明）。
   - **3.4 已合并的 `*` 项清单**：每个标 `*` 图层的中文名、节点 ID、合并原因与前景解耦方式。
   - **3.5 推荐 F2A AEP 导出面板参数**（对齐最新 F2A 面板）：
     - 「保留分组层级」：开启
     - 「单图层嵌套预合成」：开启（默认，F2A 自动为单元素与带底色 Frame 背景生成黄色最小预合成）
     - 「保留画框裁剪」：开启
     - 「忽略隐藏图层」：开启
     - 「栅格化矢量图形」：关闭（除非目标明确要求全栅格化）
     - 「文字导出方式」：默认「矢量形状（无需字体）」；若需在 AE 内改文案或做文字动画器且已核验字体齐全，选「可编辑文字」
     - 「图片蒙版」：「原图 + 独立蒙版」；「切图倍率」：按需选 `1×`/`2×` 或「使用原图」
     - 「效果（折叠区）」：若本次保留了可编辑图片调色或可编辑背景模糊，**明确提示开启对应开关**（`preserveImageFilters` / `preserveBackgroundBlur`）；纯 Web/Lottie 交付保持关闭
     - 「高级选项 → 允许自动转为图片」5 项及「合并混合模式与底图」：默认全部开启
   - **3.6 已删除的屏外元素与隐藏图层清单**：分别列出屏外整块（含经 `--abs-bounds` 复核的旋转/翻转节点）与无蒙版隐藏层的名称、节点 ID、节点数、是否经 Auto Layout 冻结与门禁结果；同时分项列出因**蒙版源保护（`mask_source_protected`）**、**蒙版作用域保护（`mask_scope_protected`，方便用户确认是否进一步精简备选层）**或门禁非 0 而保留的隐藏层/块及原因。
   - **3.7 已移除的零贡献效果清单**：图层名、节点 ID、效果 `type` 与关键参数、判定方式（快速路径/整批验证/二分定位）；因共享样式、`PROGRESSIVE` 渐进模糊、`set_effects` 不支持类型或门禁非 0 而保留的候选写明原因。

---

### Step 6：收尾清理（仅在像素校验通过后执行）

> **唯一前置条件：Step 5 `compare_pixels.py` 返回 `passed: true` 且 `max_abs_diff == 0`。校验未通过时严禁执行本步，必须保留隐藏备份继续排查。**

1. **删除隐藏备份画框**：
   - `delete_nodes({ nodeIds: [backupId] })`，再用 `search_nodes({ name: "_备份_" })`（页面级）确认无残留备份节点。
2. **复查主画框完整无损**：
   - 再导一次 `after-clean.png` 与 `after.png` 跑 `compare_pixels.py` 确认仍为 `max_abs_diff == 0`（防止备份删除意外牵连）。
3. **清理全部临时文件**：
   - 删除整个临时目录 `artifacts/tidy-verify/<nodeId-clean>/`（含 `before.png`、`after.png`、`after-clean.png`、阶段快照、`diff.png`、`tree.json`、`abs-bounds.json`、`diagnosis.json`、`after-tree.json`、`after-diagnosis.json`），并用 `Test-Path` 确认已不存在。
   - 若用户明确要求保留证据图，改为移至用户指定路径并汇报。
4. **输出精炼最终报告**（涵盖 3.1–3.7 全部数据与决策理由）。

---

## 提交前自检清单

- [ ] 动手前是否已用 1 次 `batch` 完成整画框备份（`_备份_` + 隐藏 + 锁定）并全程保留 `backupId`？
- [ ] 是否先清理屏外实例、分离可见实例后，再做全树读取与 `analyze_tree.py` 诊断，且对所有旋转/翻转 `caution` 节点补跑了 `get_nodes_info` + `--abs-bounds` 复核？
- [ ] 是否已直接整批删除屏外整块与无蒙版关系的隐藏图层（含可见区 `visible: false`），并准确保护了 `mask_source_protected` 与 `mask_scope_protected`？
- [ ] 是否已用 `expand_containers` 清理冗余空壳与单子层空壳、对无视觉纯排版 Auto Layout 壳做冻结解绑，并处理了 `oversized_clips` 与 `redundant_clips`？
- [ ] 是否形成了清晰的 2–3 层板块化骨架（未将主视觉/前景深埋背景区）、原子图标已归组、同类错帧元素按视觉流排序、蒙版已独立封组，且未压平原本分层的前景 UI？
- [ ] 是否已收口 `container_raster_traps`（抽离 `*底框` 或纯静态投影组标 `*`）、静态多层混合堆栈（`complex_blend_stacks`）以及复合 `GLASS` 卡片底框（保持前景文字独立）？
- [ ] Step 4.5 整理后复检门禁是否已全部清零（零遗留屏外/无蒙版隐藏层、零缺失可见混合模式后缀、零自动命名/同级重名/非法字符/保留后缀、零未解 Auto Layout/单子层壳、零容器模糊陷阱）？
- [ ] 策略 D 移除零贡献效果时是否避开了共享 `effect style`、`PROGRESSIVE` 渐进模糊及 `GLASS`/`NOISE`/`TEXTURE`/`SHADER`，且只删效果不删图层？
- [ ] 单节点多 `IMAGE` 填充与混合圆角裁剪 Frame 是否均已妥善处理或标注？
- [ ] 是否根据交付目标正确处理了 `BACKGROUND_BLUR` 与图片调色，并在报告 3.5 给出了准确的最新 F2A 面板推荐参数？
- [ ] Step 5 与 Step 6 像素门禁是否均明确返回 `passed: true` 且 `max_abs_diff == 0`，且备份画框与临时目录均已清理干净？
