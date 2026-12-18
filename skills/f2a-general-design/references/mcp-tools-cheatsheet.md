# F2A MCP 工具速查（通用设计）

所有工具由同一个 `f2a` MCP 服务提供（`mcp/server.cjs`），经本机中继 `127.0.0.1:7367` 与 Figma 中打开的 F2A 插件通信。Figma 未打开或插件未运行时，Figma 类工具会报连接错误；先让用户打开 Figma 中的 F2A 并确认「MCP 已就绪」。

## 0. 连接与状态

| 工具 | 说明 |
| --- | --- |
| `get_f2a_status` | 列出已打开 F2A 的 Figma 文档（session id、文件、名称）。只有一个文档时其余工具自动连接 |
| `join_channel` | 多文档时选择目标：`channel` 可传文档 ID、文件 key 或唯一文档名称 |
| `get_document_info` | 当前文档名、页面、选区概览 |
| `get_selection` / `get_viewport` | 当前选区 / 当前视口 |
| `read_my_design` / `get_node_info` | 选中内容的详细字段（旧接口；优先 `get_design_context` / `get_node`） |

## 1. 读取（只读）

| 工具 | 说明 |
| --- | --- |
| `get_metadata` | 无参数。当前页结构概览（节点 id、名称、类型、尺寸、子节点），大文档首选 |
| `get_design_context` | 选区或 `nodeId` 的设计上下文（布局 / 文字 / 填充 / 效果 / 变量 / 组件覆盖）。`nodeId` 省略即选区；`detail`: minimal / compact / full（默认 full）；`depth` 限制层级；`dedupeComponents` 默认 true |
| `get_node` / `get_design_nodes` | 单节点完整字段（可选 `compact:true` 轻量布局/文案视图、`depth` 限深、`fields` 指定字段）/ 多节点（`nodeIds`） |
| `get_nodes_info` / `get_node_info` | 旧接口的批量 / 单节点信息 |
| `get_document` / `get_pages` | 整页完整树（很重，慎用）/ 页面列表 |
| `get_design_styles` / `get_variable_defs` / `get_fonts` | 本地样式（填充 / 文字 / 效果 / 网格）/ 变量集合与模式 / 当前页字体 |
| `get_design_components` / `get_component_api` | 本地组件与变体清单 / 单个组件或实例的属性契约 |
| `get_design_annotations` / `get_prototype_reactions` | 标注 / 原型交互（返回可原样回填给 `set_reactions`） |
| `get_vector` / `get_design_nodes` | 矢量路径与几何 / 多节点字段 |
| `get_screenshot` | `nodeIds` 必填；`format` PNG / JPG / SVG；`scale` 省略自动适配。返回图片，用于目视检查 |
| `save_screenshots` | `nodeIds` 必填、`outDir` 绝对路径；`format`、`scale`。把节点渲染图写到磁盘，返回 `saved[].path`（屏幕外 / 被裁剪节点会 `recovered:true` 自动恢复） |
| `save_image_fills` | `nodeIds`、`outDir`。导出 IMAGE 填充的原始字节（不合成裁剪 / 效果），按 SHA-1 命名 |
| `search_nodes` | 在整页或 `root` 子树中按 `name` 片段和 / 或 `type` 搜索，返回 id、名称、类型、深度、父级 |
| `scan_text_nodes` | 列出子树内全部 TEXT 节点 |

## 2. 写入门禁与批处理

- 写工具各自对应一次 Figma 撤销步骤；参数里的节点 ID 可粘贴 Figma 链接。
- **`batch`**：`{"ops":[{"tool":"rename_node","params":{"nodeId":"1:2","name":"标题"}}, ...],"stopOnError":true}`。按顺序执行；`"$N"` 引用第 N 条（0 基）创建的节点 / 样式 / 变量 ID。默认精简回包（`{index, tool, ok, id?, name?, count?, refs?, children?}`），需完整返回体时传 `verbose:true`。`stopOnError:true` 时默认前置并发校验显式字体（`preflightFonts:false` 可关），字重不存在直接 `applied:0` 失败不留残片；可选 `cleanupOnError:true` 在失败时自动删除本批新建节点（对已有节点的修改仍无事务回滚）。Figma 中整次批处理是一个撤销步骤。
- **`create_tree`**：声明式一次创建整棵嵌套子树（`FRAME`/`TEXT`/`RECTANGLE`/`ELLIPSE`/`VECTOR`/`SVG`/`INSTANCE`/`GROUP` 等），支持内联布局、`padding`、`fills`/`fillColor`（支持 `#hex` 与 RGBA）、`cornerRadius`、`fontFamily`/`fontStyle`、`ref` 标记与递归 `children`；前置校验字体并在出错时自动移除根节点不留残片。
- **`clone_node`**：支持 `name`、`parentId`、`index`、`includeChildren:true`（返回子节点名→ID 映射）与 `overrides`（按子图层名或 `"父/子"` 路径直接覆写文案、显隐、颜色、透明度等）。
- 更新插件或 MCP 后，在 Figma 里重新运行 F2A 才会加载新命令。

## 3. Figma 基础读写（上游工具）

- 文档 / 选区：`get_document_info`、`get_selection`、`get_pages`、`set_selections`、`set_focus`（选中并聚焦节点）、`get_viewport`。
- 创建：`create_frame`、`create_rectangle`、`create_ellipse`、`create_text`、`create_section`、`create_component`、`create_instance`（或 `create_component_instance`）、`create_vector`、`create_shape`、`create_text_path`、`create_connections`。
- 修改：`set_fills` / `set_fill_color`、`set_strokes` / `set_stroke_color`、`set_effects`、`set_opacity`、`set_corner_radius`、`set_blend_mode`、`set_complex_stroke`、`set_arc`、`set_mask`、`set_clips_content`、`set_vector`、`set_constraints`、`set_layout_grids`。
- 文字：`set_text`、`set_text_content`、`set_text_properties`、`set_text_range`、`set_multiple_text_contents`、`find_replace_text`、`set_text_path`。
- 颜色 / 样式：`get_styles` / `get_design_styles`、`set_corner_radius`、`set_fill_color`。
- 变换：`move_node`、`move_nodes`、`set_position`、`resize_node`、`resize_nodes`、`rotate_nodes`、`flip_nodes`、`align_nodes`、`set_auto_layout`、`set_layout_props`、`set_padding`、`set_item_spacing`、`set_axis_align`、`set_layout_sizing`、`set_layout_mode`。
- 结构：`rename_node`、`set_parent`、`group_nodes`、`ungroup_nodes`、`reparent_nodes`、`reorder_nodes`、`clone_node`、`delete_node`、`delete_nodes`、`delete_multiple_nodes`、`set_visible`、`set_locked`、`lock_nodes`、`unlock_nodes`、`detach_instance`、`detach_instances`、`expand_containers`、`swap_component`。
- 内容：`find_replace_text`、`scan_text_nodes`、`search_nodes`、`set_annotation`、`set_multiple_annotations`、`get_annotations` / `get_design_annotations`。
- 图片：`set_image_fill` / `set_design_image_fill`（`nodeId`、本地 `imagePath` / `imageUrl` / `imageBase64` 或 `path`；`scaleMode`）、`import_image`、`import_svg`。
- 向量：`get_vector`、`set_vector`、`flatten_nodes`、`outline_stroke`、`boolean_nodes`。

## 4. Figwright 增强工具（109 个，F2A 内改名 / 合并）

- 数据：`get_design_context`、`get_node`、`get_document`、`get_design_nodes`、`get_metadata`、`get_design_styles`、`get_variable_defs`、`get_design_components`、`get_component_api`、`get_design_annotations`、`get_prototype_reactions`、`get_pages`、`get_fonts`、`get_viewport`、`get_vector`、`get_motion_context`、`get_node_motion`、`get_motion_styles`。
- 创建 / 编辑：`create_frame` 同类的 `create_vector`、`create_text_path`、`create_paint_style`、`create_text_style`、`create_effect_style`、`create_grid_style`、`create_variable_collection`、`create_variable`、`add_page`、`add_component_property`、`add_variable_mode`。
- 外观 / 布局：`set_fills`、`set_strokes`、`set_effects`、`set_blend_mode`、`set_complex_stroke`、`set_opacity`、`set_arc`、`set_layout_props`、`set_auto_layout`、`set_layout_grids`、`set_padding`、`set_item_spacing`、`set_axis_align`、`set_layout_mode`、`align_nodes`、`set_constraints`、`move_nodes`、`resize_nodes`、`rotate_nodes`、`flip_nodes`、`set_position`。
- 文本 / 图片 / 矢量：`set_text`、`set_text_path`、`set_text_properties`、`set_text_range`、`find_replace_text`、`set_vector`、`get_vector`、`boolean_nodes`、`outline_stroke`、`flatten_nodes`、`import_image`、`import_svg`、`import_style`、`import_variable`、`set_design_image_fill`。
- 组件 / 样式 / 变量：`create_component`、`create_instance`、`create_component_instance`、`combine_as_variants`、`create_variable`、`create_variable_collection`、`edit_component_property`、`delete_component_property`、`set_instance_properties`、`get_instance_overrides`、`set_instance_overrides`、`apply_style_to_node`、`update_paint_style`、`update_text_style`、`update_effect_style`、`update_variable_collection`、`delete_style`、`rename_variable`、`bind_variable_to_node`、`bind_variable_to_paint`、`set_variable_value`、`set_node_variable_mode`、`set_variable_code_syntax`。
- 图层与建树工具（F2A 自研）：`create_tree`、`group_nodes`、`ungroup_nodes`、`reorder_nodes`、`reparent_nodes`、`batch_rename_nodes`、`set_visible`、`set_locked`、`set_clips_content`、`search_nodes`、`detach_instances`、`expand_containers`、`mark_blend_modes`、`clear_blend_modes`、`batch`。
- 页面 / 流：`add_page`、`delete_page`、`rename_page`、`navigate_to_page`、`update_flows`。
- 导出类：`get_screenshot`、`save_screenshots`、`save_image_fills`、`export_pdf`、`export_video`（取决于当前 Figma 是否提供动画 API）；F2A 另有 `export_html`、`export_aep`。
- 原型 / 动效（Figma Motion）：`set_reactions`、`remove_reactions`、`get_prototype_reactions`、`apply_animation_style`、`remove_animation_style`、`apply_manual_keyframe_track`、`remove_manual_keyframe_track`、`set_timeline_duration`、`get_node_motion`、`get_motion_context`、`get_motion_styles`。

> 完整参数以工具自身 schema / description 为准；这里只做选型速查。

## 5. 导出

| 工具 | 关键参数 | 返回 / 备注 |
| --- | --- | --- |
| `export_html` | `directory`（绝对、必须新目录）、`batch`、`nodeIds`、`textMode`（editable / vector / png，默认 editable）、`fit`（width / fit，默认 width） | 单页：`{directory, entry, ...}`；批量：`{directory, entry(第一页), manifest(pages.json), pages:[{entry, layers, name, folder, ...}]}`。失败时返回 `{error, nodeId?}` |
| `export_aep` | `destination`（绝对 `.aep` 路径）、`textMode`、`aeVersion`、`duration`、`frameRate`、`preserveImageFilters`、`preserveBackgroundBlur`、`preserveSkew` | 需完整版 F2A 的导出组件与 `.venv-aep` Python 依赖；独立包内会报「缺少 AEP 导出组件，请重新安装 F2A」 |
| `export_pdf` | `outPath`（绝对路径）、`nodeId`（省略 = 当前页） | `{nodeId, path, empty?}`；单页矢量 PDF，每节点一页 |
| `export_video` | 取决于 Figma 动画能力 | 验证环境后再用 |
| `save_screenshots` | `nodeIds`、`outDir`、`format`、`scale` | `{saved:[{nodeId, format, path, recovered?, empty?}]}`；`path` 为 null 表示节点缺失或不可导出 |
| `save_image_fills` | `nodeIds`、`outDir` | `{nodes:[{nodeId, images:[{index, imageHash, format, path, width, height, scaleMode}]}]}` |
| `export_node_as_image` | `nodeId`、`format` PNG / JPG / SVG / PDF、`scale` | 图片块 / base64 |

### HTML 导出目录结构

单页（`batch:false`）：

```
<directory>/
  index.html  style.css  main.js  layers.json  report.json
  assets/                    # 需要的图片素材（按需生成）
```

批量（`batch:true`）：

```
<directory>/
  pages.json                 # {format:"f2a-web", pages:[{sourceId,fileKey,name,folder,width,height,entry}]}
  <画板名-哈希>/
    index.html  style.css  main.js  layers.json  report.json  assets/
```

- 每次导出都用**新的空目录**；目录中已有 `index.html`、`report.json`、`layers.json`、`pages.json` 或 `.aep` 时会报错。
- `layers.json`：按源节点 ID、名称、路径或 CSS 选择器查询；页面内 `F2A.layer(query)` / `F2A.layers(query)` / `F2A.within(name)` / `F2A.meta(el)` / `F2A.tree`。
- 导出后用 `node <SKILL_DIR>/scripts/check_html_export.cjs <directory>` 复核。

## 6. 不在本包范围

- After Effects 工具（`ae_*`）：连接本机 After Effects 与 Surehand 扩展后可用，但本包不保证其运行环境，也不含 AE 面板、AEP 导出运行时、PSD 导出。
- 动效制作规则见 `f2a-motion-production`；AEP 前深度图层整理见 `f2a-figma-layer-tidy`。
