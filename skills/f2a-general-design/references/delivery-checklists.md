# 通用设计场景检查清单

每个场景都按「读 → 备份 → 改 → 回读 + 截图 → 交付 / 汇报」推进。未列出的改动不要顺手做。

## 1. 批量替换文案

1. `scan_text_nodes` 或 `search_nodes` 收集目标范围；`get_node` 抽读确认字段。
2. 用 `find_replace_text`（`root` 限定范围；注意默认忽略大小写，用 `caseSensitive:true` 控制）或 `set_multiple_text_contents`（逐个 `nodeId` 精确替换）。
3. 保留 run 样式：优先 `find_replace_text` / `set_text`；只改整段字体字号时用 `set_text_properties`，只改局部用 `set_text_range`。
4. 回读：重新 `scan_text_nodes`，确认无旧词残留、无误伤（检查 `find` 词是否为其他词的一部分）。
5. 截图检查换行 / 溢出（替换后字数变化可能撑破 Auto Layout）。

## 2. 换色 / 换主题 / 改圆角

1. `get_node` 读原 `fills` / `strokes` / `effects` 完整值（渐变 stops、opacity、image 填充都要保留）。
2. 批量用 `set_fills` / `set_strokes` / `set_corner_radius` 包进 `batch`；渐变节点不要被纯色覆盖。
3. 如果改的是设计系统颜色：优先改样式 `update_paint_style` 或变量 `set_variable_value`，让引用方一起更新；否则逐节点改。
4. 回读：颜色数值 / 圆角值逐个核对；截图检查描边、阴影、混合模式未被连带重置。

## 3. 批量间距 / 内边距 / 排版

1. `get_design_context` 或 `get_node` 确认父级是否为 Auto Layout（`layoutMode`）及其 `itemSpacing` / `padding*` / 对齐。
2. 改布局属性（`set_item_spacing`、`set_padding`、`set_axis_align`、`set_auto_layout`、`set_layout_props`）而不是硬改子节点坐标。
3. 非 Auto Layout 的自由排版才用 `align_nodes`、`move_nodes`、`set_position`；旋转 / 翻转节点以画布视觉为准。
4. 回读：`get_node` 确认属性；截图对照各块相对位置，检查溢出与裁剪。

## 4. 整理图层与命名

1. 明确范围（选中 Frame / 指定子树），先 `get_design_context` 记录结构，克隆隐藏备份（可选）。
2. `search_nodes` 收集默认命名（如 `Frame 123`、`Group 45`）；`batch_rename_nodes` 批量改名，同级不重名、保留 `[root] ` 前缀、不含非法字符与保留后缀。
3. 结构：`group_nodes` / `ungroup_nodes` / `reparent_nodes` / `reorder_nodes` / `expand_containers`（默认保留根）；只动用户要求的范围。
4. 是否删除一定要有用户授权；蒙版、实例引用的节点不要动。实例内部图层先 `detach_instances` 再改，注意 id 变化。
5. 回读树结构并截图对照；若目标是 AEP 导出前整理，改用 `f2a-figma-layer-tidy`。

## 5. 组件与变体

1. `get_design_components` 找本地组件，`get_component_api` 读属性契约（VARIANT / BOOLEAN / TEXT / INSTANCE_SWAP 键名要原样传）。
2. 批量更新实例用 `set_instance_properties`（属性键原样，如 `Size`、`Label#2:0`、`Icon#1:2`）；整体替换用 `swap_component`；批量可包 `batch`。
3. 修改主组件内部结构时注意实例同步；分离前确认确实要断开实例链接（`detach_instance` / `detach_instances` 不可逆，Figma 撤销可回退）。
4. 回读：`get_instance_overrides`、`get_node` 验证属性；截图检查每个实例外观一致。

## 6. 样式与变量

1. `get_design_styles` / `get_variable_defs` 读取现有 token 与模式；不要新建重名样式。
2. 修改用 `update_paint_style` / `update_text_style` / `update_effect_style` / `set_variable_value`；绑定用 `bind_variable_to_node` / `bind_variable_to_paint` / `apply_style_to_node`。
3. 绑定 paint 变量会以变量 alpha 覆盖 paint opacity——注意透明值。
4. 回读 `get_variable_defs` / `get_node`；截图检查依赖该 token 的页面。

## 7. 导出截图 / 切图 / PDF

1. 明确导出节点（`nodeIds`）与输出目录（绝对路径）；一次性新建目录。
2. 截图 / 切图：`save_screenshots`（`format` PNG / JPG / SVG，`scale`）；需要原始图片字节用 `save_image_fills`。
3. PDF：`export_pdf`（一节点一页；`nodeId` 省略为当前页）。
4. 回读返回的 `saved[].path` / `path`：确认存在、非空、`empty` 不为 true；`path:null` 视为失败。
5. 汇报文件清单。

## 8. 导出离线 HTML

1. 选中画板（或在 `nodeIds` 指定）；确认输出目录为**新的绝对目录**。
2. 单页 `batch:false`；多画板独立页面 `batch:true`。`textMode`：`editable`（默认）/ `vector` / `png`；`fit`：`width`（默认）/ `fit`。
3. 导出后运行 `node <SKILL_DIR>/scripts/check_html_export.cjs <目录>`；失败按 `errors` 排查（重新选新目录导出）。
4. 打开 `entry`（浏览器离线）目视检查；批量时看 `pages.json` 的 `pages[].entry`。
5. 汇报 `entry` / `manifest` / `pages` 真实路径与统计。

## 9. 交付前最终检查

- [ ] 改动范围与用户要求一致；连带改动已列出。
- [ ] `batch` 返回逐条 `ok`，无 `failedIndex` / `rolledBack:false` 未处理。
- [ ] 每个被改节点已回读；批量替换无残留旧内容。
- [ ] 前后截图已对照，无意外溢出 / 遮挡 / 样式丢失。
- [ ] 导出文件存在、非空、可打开；`check_html_export.cjs` 通过（HTML 场景）。
- [ ] QA 临时目录已清理（用户不需要回退备份时）；交付目录只有交付物。
- [ ] 汇报包含绝对路径、改前→改后、校验结果与未完成项。
