---
name: f2a-general-design
description: "面向日常设计工作的 F2A 通用设计技能。通过 F2A MCP 在 Figma 中读稿、改稿、排版与批量调整，维护样式、变量与组件，整理图层命名，导出截图、PDF 与离线静态 HTML，并在改动前后做结构与视觉校验。触发场景：用 F2A 改 Figma 设计稿、批量替换文案、批量改配色/圆角/间距、整理图层与命名、替换组件实例、导出切图/截图/PDF、导出离线 HTML 预览页面、设计交付前检查。"
---

# F2A 通用设计工作流（日常改稿 · 批量调整 · 导出交付）

> **核心原则**：先读后改；只动用户要求动的范围；改前留基线/备份；批量操作走 `batch`；改完必须回读并截图校验；交付物落盘到用户指定目录，过程文件不留在交付目录。

## 适用与边界

- **适用**：Figma 桌面版 + F2A 插件（面板显示「MCP 已就绪」）下的一般界面 / 平面设计：读稿、改稿、批量调整、样式与变量、组件与实例、图层整理命名、截图 / 切图 / PDF / 离线 HTML 交付。
- **不适用**：After Effects 动效制作（使用 `f2a-motion-production`）；面向 AEP 导出的深度图层整理（如已安装 `f2a-figma-layer-tidy`，转交该技能跑完整门禁）。
- **网关版（带完整 F2A）**：若技能包内带有 `F2A-Windows-x64/` 文件夹，那是可直接安装的**完整功能** F2A 运行时（AE 面板、AEP / PSD / HTML 导出、Photoshop、OpenPencil、完整 MCP 与内置技能）。按 [`references/gateway-runtime.md`](references/gateway-runtime.md) 安装或注册 MCP 后，上文所有 Figma / 导出 / AE 能力均可用。
- **独立 Skill + MCP 版**：技能包不含 `F2A-Windows-x64/` 时，仅保证 Figma 侧读写、图层工具、截图 / PDF 与 `export_html`；面板中依赖 AE 面板或本地导出服务的按钮，只在已安装完整版 F2A 时可用。

## 硬约束（不可违反）

1. **先读后改，不猜节点**：动手前用 `get_selection`、`get_design_context`、`get_node`、`get_metadata` 确认节点 ID、名称、类型和当前值；不凭印象或过期读取结果修改。节点 ID 支持直接粘贴 Figma 复制链接里的 `node-id`。
2. **只改用户点名的范围**：不顺手改字体、颜色、坐标、裁剪、显隐、层级或命名，除非用户要求或属于完成该需求所必需；连带的必要改动要在汇报中列出。
3. **改动可回退**：批量或结构性改动前先备份（`clone_node` 克隆原节点并 `set_visible(false)` 隐藏，或先对原节点截图留基线）。单次写调用 / 单次 `batch` 对应一个 Figma 撤销步骤；`batch` 没有回滚，失败会保留已执行部分并返回 `rolledBack:false`、`failedIndex`，必须逐条检查结果。
4. **批量修改走批量工具**：`batch`、`batch_rename_nodes`、`find_replace_text`、`set_multiple_text_contents`、`search_nodes` 等一次处理多个对象，不逐个节点循环调用。
5. **改完必须验证**：回读（`get_node` / `get_design_context`）+ 截图（`get_screenshot` 或 `save_screenshots`）与改前基线对照；出现非预期差异（位置、颜色、字号、溢出、错位）先修复，未验证不得宣布完成。
6. **交付落到用户目录**：路径一律用绝对路径；`export_html` 必须写到新目录；临时校验图放 QA 子目录并在交付前清理；汇报真实路径与文件清单，不编造链接。
7. **范围限于当前连接的文档**：多个 F2A 文档同时打开时，先用 `get_f2a_status` 确认，再用 `join_channel` 选定目标；只读分析不打开不相关页面，不改其他文档。

## 开始前：参考资料

`<SKILL_DIR>` 指本 `SKILL.md` 所在目录：
- **工具速查与参数要点**：[`references/mcp-tools-cheatsheet.md`](references/mcp-tools-cheatsheet.md)
- **场景检查清单**：[`references/delivery-checklists.md`](references/delivery-checklists.md)
- **HTML 导出校验脚本**：[`scripts/check_html_export.cjs`](scripts/check_html_export.cjs)（Node.js，零依赖）
- **网关版随包完整 F2A 运行时**：[`references/gateway-runtime.md`](references/gateway-runtime.md)（仅当技能包内带有 `F2A-Windows-x64/` 文件夹时适用；安装、注册 MCP 与目录说明）

## 第 0 步：确认连接、选区与目标

1. `get_f2a_status` — 列出已打开 F2A 的文档；只有一个时其余工具自动连接；多个时用 `join_channel` 选择（文档 ID、文件 key 或唯一文档名）。
2. `get_selection` + `get_viewport` — 确认当前选区与视口；用户没说目标时以选区为范围，并复述自己的理解。
3. `get_document_info` / `get_pages` — 文档名与当前页；需要整体概览时用 `get_metadata`。
4. 明确交付：改什么（节点 / 范围）、验收标准（文案 / 颜色 / 尺寸 / 导出文件）、输出目录（绝对路径）。

## 第 1 步：读稿（Read）

| 需要 | 工具 |
| --- | --- |
| 选区或节点的设计上下文（布局、文字、填充、效果、变量、组件覆盖） | `get_design_context`（`nodeId` 省略即选区；`detail`: minimal / compact / full；`depth` 限制层级） |
| 单个节点完整 / 轻量字段、多节点 | `get_node`（支持 `compact:true`、`depth`、`fields`）/ `get_design_nodes`（或 `get_node_info` / `get_nodes_info`） |
| 快速结构概览（id、名称、类型、尺寸、子节点） | `get_metadata`（无参数；大文档首选，便宜） |
| 搜索图层 | `search_nodes`（按名称片段 / 类型，整页或 `root` 子树，返回 id、深度、父级） |
| 全部文字节点 | `scan_text_nodes` |
| 样式 / 变量 / 字体 / 组件 | `get_design_styles`、`get_variable_defs`、`get_fonts`、`get_design_components`、`get_component_api` |
| 视觉基线 | `get_screenshot`（直接看图）或 `save_screenshots`（存 PNG / JPG / SVG 到 `outDir`） |
| 矢量几何 / 图片原始素材 | `get_vector` / `save_image_fills` |
| 文档级信息 | `get_document`、`get_document_info`、`get_pages`、`get_design_annotations`、`get_prototype_reactions` |

- 改前先把目标节点截图存到 QA 目录作基线（`save_screenshots` 的 `nodeIds` 必填、`outDir` 用绝对路径），以返回的 `path` 为准。
- `get_document` 会返回整页完整树，大文档 token 很贵——能 `get_metadata` + `get_design_context` 就不整页拉取。

## 第 2 步：改稿（Edit）

**原则**：小改用对应单工具；多项改动（≥3 个节点或 ≥2 个不同属性）打包成一次 `batch`，返回逐条检查。

| 目标 | 常用工具 |
| --- | --- |
| 改文案 | `set_text`、`set_text_content`、`set_multiple_text_contents`、`find_replace_text`（范围内替换，保留其他 run 的样式；默认忽略大小写，可 `caseSensitive`）、`set_text_properties`、`set_text_range` |
| 改外观 | `set_fills`、`set_strokes`、`set_effects`、`set_opacity`、`set_corner_radius`、`set_blend_mode`、`set_complex_stroke`、`set_arc` |
| 改图片 | `set_image_fill` / `set_design_image_fill`（本地文件 `path` 或 URL，可带 `filters` 调色）、`import_image`、`save_image_fills` |
| 布局与位置 | `set_auto_layout`、`set_layout_props`、`set_padding`、`set_item_spacing`、`set_axis_align`、`set_layout_mode`、`align_nodes`、`set_constraints`、`move_nodes`、`move_node`、`set_position`、`resize_nodes`、`resize_node`、`set_layout_grids` |
| 新建 | `create_tree`（声明式建整棵子树，优先）、`create_frame`、`create_rectangle`、`create_ellipse`、`create_text`、`create_shape`、`create_vector`、`import_svg`、`create_component`、`create_instance` |
| 层级与结构 | `group_nodes`、`ungroup_nodes`、`reparent_nodes`、`reorder_nodes`、`clone_node`（支持 `overrides` 与 `includeChildren`）、`rename_node`、`batch_rename_nodes`、`delete_node`、`delete_nodes`、`delete_multiple_nodes`、`set_visible`、`set_locked`、`set_clips_content` |
| 样式 / 变量 / 组件 | `apply_style_to_node`、`create_paint_style` / `create_text_style` / `create_effect_style` / `create_grid_style`、`update_paint_style` / `update_text_style` / `update_effect_style`、`bind_variable_to_node`、`bind_variable_to_paint`、`set_variable_value`、`swap_component`、`set_instance_properties`、`combine_as_variants`、`detach_instance` / `detach_instances`、`get_instance_overrides` / `set_instance_overrides` |
| 批量 | `batch`（顺序执行写命令；`"$N"` 引用第 N 条创建的 ID；默认精简回包，`verbose:true` 展开；前置校验显式字体；可选 `cleanupOnError:true` 清理新建节点） |

**改稿纪律**：
- `set_fills` / `set_strokes` / `set_effects` 会整体替换该属性列表；先 `get_node` 读原值，保留未提及的属性（不透明度、渐变 stops、可见性等）。
- 组件实例内部图层不能直接改名、移动或删除；需要时先 `detach_instance`（批量用 `detach_instances`）再改。分离后实例 id 与整棵子树 id 都会变，后续用返回的 `newId`。
- Auto Layout 子节点位置由布局决定：改间距 / 内边距 / 对齐用 `set_item_spacing`、`set_padding`、`set_axis_align` 等布局属性，不硬挪坐标。
- 找不到节点时用 `search_nodes`；仍找不到再向用户确认，不创建同名「看起来像」的替代品。
- 所有写入走 MCP 图元工具，不依赖脚本执行；需要回退时由用户在 Figma 里撤销（或事先备份）。

## 第 3 步：整理与规范化（仅按需）

只在用户要求整理图层 / 命名 / 组件时执行；未要求不主动大改：

1. 用 `search_nodes` 收集目标范围内的节点（名称片段 / 类型），`get_design_context` 记录原结构，必要时克隆一份隐藏备份。
2. 批量改名用 `batch_rename_nodes`。尊重用户既有命名习惯；无约定时用「模块_元素_序号」语义名，同级不重名，避开非法文件名与 F2A 保留后缀（`%` 会被替换；`[root] ` 前缀保留）。
3. 结构只做用户要求或明显冗余的：同类分层 `group_nodes`；透明冗余包装 `ungroup_nodes` 或 `expand_containers`（可安全展开，默认保留根）；调整先后 `reparent_nodes` / `reorder_nodes`；调整显隐 `set_visible`、锁定 `set_locked`。
4. 删除前确认该节点不是蒙版、不被实例或原型引用；用户未授权时不要删除任何内容。
5. 整理后回读树并截图校验。若任务是「导出 AEP 前的图层整理」且已安装 `f2a-figma-layer-tidy`，转交该技能执行完整门禁。

## 第 4 步：导出与交付

| 交付 | 工具与要点 |
| --- | --- |
| 截图 / 预览图 | `get_screenshot`（看图）或 `save_screenshots`（`nodeIds` 必填、`outDir` 绝对路径、`format`: PNG / JPG / SVG、`scale` 仅栅格）；`export_node_as_image` 返回图片内容 |
| 原始图片素材 | `save_image_fills`（按原始字节导出，不合成蒙版 / 裁剪 / 效果） |
| PDF | `export_pdf`（`outPath` 绝对路径；`nodeId` 指定节点，省略为当前页；矢量单页） |
| 离线静态 HTML | `export_html`：`directory` 必须是新的绝对目录；`batch:true` 时每个画板独立页面并生成 `pages.json`；`nodeIds` 指定画板（省略用当前选区）；`textMode`: editable / vector / png；`fit`: width / fit。返回 `entry`、`manifest`、`pages`、`layers` |
| AEP 工程 | `export_aep` 依赖完整版 F2A 的导出组件与 Python 依赖，本独立包未包含；需要时先安装完整版 F2A |

**HTML 导出要点**：
- 确认要导出的画板均已选中（或在 `nodeIds` 里传 ID）。单页导出目录含 `index.html`、`style.css`、`main.js`、`layers.json`、`report.json` 与按需生成的 `assets/`；批量导出根目录只生成 `pages.json`，各画板在独立文件夹，清单的 `entry` 是相对根目录的入口。
- 导出后运行：`node <SKILL_DIR>/scripts/check_html_export.cjs <导出目录>`，确认入口与清单完整。
- 在浏览器离线打开返回的 `entry`；`layers.json` 可按源节点 ID 查询图层，页面内可用 `F2A.layer(query)` / `F2A.layers(query)`。
- 每次导出用新目录；导入目录只放交付物。

## 第 5 步：校验门禁（必做）

1. **回读结构**：对每个被改节点调用 `get_node` / `get_design_nodes`，确认文案、填充、尺寸、位置、可见性与目标一致；批量改动用 `search_nodes` 确认没有遗漏或误改。
2. **截图对照**：改后截图与基线图逐项检查（元素是否被遮挡、文字是否溢出、Auto Layout 是否重排、圆角 / 描边 / 效果是否保留）。
3. **交付文件校验**：`check_html_export.cjs` 或文件清单核对（存在、大小非零、`entry` 可离线打开）。
4. **门禁未过**：定位原因并修复后重验；无法确定时如实说明差异与原因，不隐藏失败。
5. **收尾**：清理 QA 临时截图与备份（仅在确认用户不需要回退备份时），交付目录只留交付物。

## 第 6 步：汇报

用简洁中文列出：

- 做了什么（范围、工具 / 批次数）
- 改了哪些节点（名称 / ID、关键属性，改前 → 改后）
- 校验结果（结构回读 + 截图对照 + HTML 校验）
- 交付物绝对路径与文件清单；未完成或受限项及原因
