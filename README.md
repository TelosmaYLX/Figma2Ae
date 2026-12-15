# F2A · Figma to After Effects

**把 Figma 设计变成可以继续做动效的 AE 图层。** 从一个画框生成独立的 `.aep`，也可以只发送选中的几个图层，直接接到正在制作的合成里。

[**下载 Windows 版**](https://github.com/TelosmaYLX/Figma2Ae/releases/latest) · [快速开始](#快速开始) · [在 OpenPencil 中使用](#在-openpencil-中使用) · [工作原理](#工作原理) · [图层转换](#图层转换) · [MCP](#用-mcp-操作-figma-和-ae)

| 你想做什么 | 在 Figma 中选择 | 得到的结果 |
| --- | --- | --- |
| 交付一个页面，或从设计稿开始做动效 | **导出为 AEP 工程** | 独立工程和配套素材，可指定 AE 2024、2025 或 2026 |
| 把按钮、标题或组件送到 AE | **发送到 After Effects** | 加入活动合成，或按选区自动新建合成 |
| 把选区放入 Photoshop 当前文档 | **发送到 Photoshop** | 在图层堆栈顶部插入一个分层组，可一次撤销 |
| 输出分层 HTML | **导出为 HTML 网页** | 可按画板分别导出，更新时保留手写动效和交互 |

## 快速开始

需要 **Windows x64**、Figma 桌面版和 After Effects。将 **Node.js 20+** 和 **Python 3.11+** 的 64 位版本加入 `PATH`，安装 Python 时保留 pip、venv 和 Tcl/Tk。首次安装需要联网下载 AEP 依赖。

1. 下载 `F2A-Windows-x64-v<版本号>.zip` 并完整解压。[下载最新版](https://github.com/TelosmaYLX/Figma2Ae/releases/latest)
2. 关闭 AE，双击 `install.cmd`。默认安装到 `%APPDATA%\Adobe\CEP\extensions\F2A`，并默认启用本地导出服务的登录开机自启（不开 AE 也能直接在 Figma 导出 AEP / PSD / HTML 或发送到 Photoshop；可在 AE 面板右上角齿轮「设置」中随时关闭，或安装时传 `-NoAutoStart`）。窗口会显示 Skill 同步目录，可以按提示配置 MCP 或回车跳过。
3. 在 Figma 桌面版打开「插件 → 开发」，从 manifest 导入安装程序显示的 `figma-plugin/manifest.json`，然后打开 F2A。
4. 在 AE 打开「窗口 → 扩展 → F2A」。Figma 面板显示「已连接到 After Effects」后即可使用。

已有系统级安装时，用管理员 PowerShell 将新版安装到原目录。其他安装选项见 [Windows 安装说明](scripts/distribution/INSTALL.md)。

运行 `install.cmd` 时可选装 Photoshop 扩展，回车跳过。之后也可双击 `F2A-Photoshop-Setup.exe` 补装。F2A 更新时，仅升级已安装且版本较旧的 PS 扩展。[Photoshop 扩展说明](photoshop/README.md)

开发时可直接从工作区导入 `figma-plugin/manifest.json`。Figma 中显示「F2A 工作区开发版」。在仓库目录运行 `node scripts/aep-server.cjs --workspace` 后，开发版的「导出为 AEP 工程」使用当前工作区的写入器。

```powershell
.\install.cmd -InstallDirectory "C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\F2A"
```

## AeTools

在 AE 的 F2A 面板打开 **AeTools**，即可使用内置 AETools 4.6.7 的动画导出、标记和图层工具。AETools 的裁切功能需要安装 Auto Crop。

**AeTools → 动画** 顶部的 QuickComp 提供预合成、解除和复制合成、合成修改、匹配时长、逐帧烘焙、快速放大和裁剪。按键组合和选项与独立面板一致。F2A 安装包附带 QuickComp 的脚本和裁剪插件，AE 已有独立安装时复用该插件。

两套工具的内置脚本随 F2A 更新，更新后重启 AE。

## 在 OpenPencil 中使用

F2A 现已原生适配开源设计工具 **OpenPencil** 桌面端（无需修改或重编 OpenPencil），复用 OpenPencil 内置的本地自动化 RPC（自动读取系统目录中的 `OpenPencil/mcp.json`）与 F2A 完整转换管线：

- **前提**：在 OpenPencil 桌面端打开设计稿，并确认 **Settings → MCP → Local server** 已开启，且**关闭**了“Share only the selection（仅共享选区）”选项。
- **文字模式提示**：OpenPencil 的文字转矢量依赖本机已安装对应字体；若导入的 `.fig` 包含未安装字体，可在面板中切换为 **可编辑文字** 或 **PNG 图片** 模式（或安装对应字体后再转矢量）。
- **方式一：直接在 AE 的 F2A 面板中使用（最省心，零手动跑脚本）**
  - 打开 After Effects 的「窗口 → 扩展 → F2A」后，面板会自动在后台拉起 OpenPencil 桥接服务。
  - 点击面板顶部的 **OpenPencil** 标签页，即可在 AE 面板内部直接使用完整 F2A 导出功能（支持切换文档、发送到当前合成、导出 AEP/HTML、图层工具、错误定位图层）；单屏场景下也可以直接点右侧 **弹出小窗**，分离出独立置顶浮窗贴在 OpenPencil 旁边操作。
- **方式二：独立小浮窗面板（不开 AE 时也能单独导出 AEP / HTML，不进入默认浏览器）**
  - 双击 `openpencil/start-panel.cmd`（无黑框后台启动，关闭小窗后自动退出），或运行 `node scripts/openpencil-panel.cjs`。
  - 会通过本机 Edge/Chrome 的 `--app=` 应用模式 + 独立 profile 弹出约 `360×840` 的**无地址栏独立小窗**，不打扰你日常使用的默认浏览器；Windows 下默认自动**置顶**（顶部可一键切换「置顶 / 已置顶」），方便贴在 OpenPencil 旁边并排选图层操作。
  - 可选参数：`--no-topmost`（默认不置顶）、`--browser`（改在默认浏览器标签页打开）、`--workspace`（优先连接 `17366` 端口开发导出服务）、`--headless`（无窗口后台接入 F2A MCP）。
- **方式三：命令行直接导出（适合批处理与脚本集成）**
  ```bash
  # 查看 OpenPencil 连接状态、已打开文档和当前选区
  node scripts/openpencil-export.cjs --list-documents

  # 将当前选区导出为独立 AEP 工程（默认）或 HTML 网页
  node scripts/openpencil-export.cjs --format aep --output ./out-aep
  node scripts/openpencil-export.cjs --format web --output ./out-web

  # 按图层 ID 指定导出目标，或直接发送到已打开的 After Effects
  node scripts/openpencil-export.cjs --format ae --node 1:1549
  node scripts/openpencil-export.cjs --format web --node 1:1549 --text-mode vector -o ./out-web
  ```

## 工作原理

F2A 读取选中的画框和图层，在临时副本上提取形状、文字、分组和图片。两条路径都在本机处理。导出结果带有默认隐藏的「原图对照」层，可在 AE 中打开它，对照 Figma 原稿检查位置和外观。

```mermaid
flowchart LR
    Selection["Figma 选区"] --> Layers["形状、文字、分组和图片"]
    Layers -->|导出为 AEP 工程| Writer["本地生成并检查工程"]
    Writer --> Project["AEP 工程与素材"]
    Layers -->|发送到 AE| Panel["AE 面板接收"]
    Panel --> Comp["当前合成或新建合成"]
```

### 导出独立 AEP

1. 在 Figma 选中要交付的画框或图层。
2. 在 **发送到 After Effects** 下方的合成参数面板中设置合成时长、帧率和目标 AE 版本。帧率默认 30 fps，时长默认 10 秒；AEP 版本支持 AE CC 2018（`15.0`）至 AE 2027（`27.0`），默认 2026（`26.0`）。
3. 点击面板底部的 **导出为 AEP 工程**。本地服务先生成并检查工程，再打开保存窗口，让你选择保存位置和工程名。

面板会记住上次使用的全部参数，下次打开 F2A 时沿用，不需要重新调整。

保存后会得到一个同名文件夹，包含 `.aep`、`Assets/` 素材和 `report.json` 导出报告。在 AE 中打开 `.aep` 即可开始制作。移动或交付时请带上整个文件夹。

AEP 和 HTML 请分别保存到不同文件夹。再次导出同一工程时，F2A 只清理上次报告登记的素材，保留自行添加的文件和 `Assets/Photoshop`。

### 导出分层 HTML

Figma 和 OpenPencil 面板都能独立导出。开发版使用本地服务 `node scripts/aep-server.cjs --workspace`，安装版使用随 F2A 启动的导出服务。

1. 选中画板，勾选 **按画板分别导出**，点击 **导出为 HTML 网页**。整批只选一次保存位置。取消勾选时，选区合并为一个页面。
2. 打开根目录的 `index.html` 查看画板列表，或直接打开 `pages/<画板目录>/index.html`。每个画板目录都可以单独复制、离线预览。按 `Shift+I` 显示原图对照、差值和图层框工具。
3. 更新时保持相同的导出模式，选择原工程的 `index.html`。只选一张画板就只更新这一张。画板改名后沿用原目录，未选中的页面继续保留。面板每完成一页就保存该页，中断后可单独补导。

每页的 **`motion.js`、`interaction.js`、`motion.css`** 只在缺失时创建。动效、点击事件和自定义样式写在这三个文件中。运行顺序为 `main.js` → `motion.js` → `interaction.js`。

F2A 维护每页的 `index.html`、`style.css`、`main.js`、`layers.json` 和已登记的素材。内容相同的文件保持原样。`report.json` 记录本次图层变化和素材清单，多画板根目录的 `pages.json` 记录画板与目录的对应关系。更新前请把旧工程里写在生成文件内的自定义代码移到上述三个文件。

#### 图层和动画

在 `layers.json` 找到源节点 `sourceId`。同一节点生成多个元素时，可用 `kind` 区分，或直接使用导出的 `id`。源节点改名、移动或插入其他图层后，按源 ID 的绑定仍有效。没有源 ID 的旧数据按路径和类型匹配。

```js
// motion.js
F2A.ready.then(() => {
  const cards = F2A.within('车辆列表').motions('卡片')
  cards.forEach((target, i) => {
    target.animate([
      { transform: 'translateY(24px)', opacity: 0 },
      { transform: 'translateY(0)', opacity: 1 }
    ], { duration: 400, delay: i * 45, easing: 'ease-out', fill: 'backwards' })
  })
})
```

| API | 用途 |
| --- | --- |
| `F2A.layer('标题')`、`F2A.layers('标题')` | 获取第一个或所有匹配元素。支持名称、完整路径、源 ID、导出 ID 和 CSS 选择器 |
| `F2A.layer({sourceId: '1:2', kind: 'text'})` | 精确匹配。可组合 `id`、`sourceId`、`name`、`path`、`kind` 等元数据 |
| `F2A.meta(element)`、`F2A.tree` | 查看图层信息和完整图层树 |
| `F2A.within('分组')` | 在分组内部使用同一套查询和动画方法 |
| `F2A.motion(query)`、`F2A.motions(query)` | 按需创建并复用独立外层，保留原图层的旋转、缩放、斜切和透明度 |
| `F2A.resetMotion(query)` | 取消外层动画并移除外层。省略参数时清除当前范围内的全部外层 |

浏览器直接打开即可运行。交互绑定在 `F2A.layer(...)` 返回的原元素上，变换和淡入写在 `F2A.motion(...)` 返回的外层上。

#### 命令行

```powershell
node scripts/openpencil-export.cjs --format web --batch -o ./out-web
node scripts/openpencil-export.cjs --format web --batch --update --node 1:1549 -o ./out-web
node scripts/export-web.cjs packet.json ./out-single
node scripts/export-web.cjs packets.json ./out-pages --batch --update
```

`packets.json` 可以是含 `sourceId` 的单个画板数据包或数组。命令行和 [MCP](mcp/README.md#从选区导出-html) 默认保护已有目录，增量更新需显式开启。

### 把图层送入当前合成

在 Figma 选中图层，点击 **发送到 After Effects**。F2A 优先导入 AE 的活动合成。首次导入时，按提示设置 **图片保存位置**，用于存放 AE 引用的图片素材。

AE 没有活动合成时，F2A 按选区包围框新建合成，多选会保留图层间的相对位置。单选 Frame 或选区有共同的 `[root]` 基准画框时，使用画框的名称和尺寸。新合成沿用合成参数面板中的时长和帧率。

### 用 `[root]` 保留局部图层的位置

比如你只想把页面里的按钮送入 AE，希望它仍位于离页面左上角 120 px、80 px 的位置。先选中页面 Frame，在 **图层工具** 中点 **标记基准画框**，然后选中按钮并点击 **发送到 After Effects**。F2A 使用 `[root]` 画框的左上角作为定位原点，发送的图层仍保持各自的相对位置。

- 标记嵌套时，单选使用最近的一层 `[root]`，多选使用最近的共同 `[root]`。
- 整个选区都没有基准标记时，使用选区左上角定位。有基准标记但找不到共同基准时，F2A 会提示重新选择。
- 选中画框并点击 **取消基准标记**，即可移除名称前的 `[root]`。基准标记用于 **发送到 After Effects**。

## 图层转换

| 设置 | 转换逻辑 |
| --- | --- |
| **保留分组层级** | 将 Figma 分组转换成 AE 预合成，组内元素可以继续单独做动效。 |
| **单图层嵌套预合成** | 默认开启。为每个单图层（文字、形状、图片、画框底色等）外层单独嵌套一个同名预合成，尺寸按该图层边界对齐，并以黄色图层标记最小合成。 |
| **保留画框裁剪** | 按 Figma 画框的裁剪范围限制内容显示。 |
| **矢量形状（无需字体）** | 默认文字模式。把字形转换成 AE 形状，可以编辑路径和填充。 |
| **可编辑文字** | 创建可修改内容的 AE 文字图层。请在本机安装对应字体和字重。 |
| **PNG 图片** | 把文字作为图片输出，用于保留 Figma 中的文字外观。 |
| **标记为图片** | 在图层名前加 `*`，将该图层或图层组输出为 PNG，适合需要保留外观的局部复杂效果。 |
| **矢量图形转图片** | 在「高级选项 → 强制转为图片」勾选「矢量图形」，按切图倍率将形状和路径输出为 PNG。文字和图片沿用各自的导出设置。 |
| **图片蒙版** | 默认保留原图和独立蒙版。选择 **合并成图片** 时，会输出应用蒙版后的图片。 |
| **切图倍率** | 可选 1× 到 4×，或「使用原图」。原图按素材的实际像素尺寸导出，放置大小沿用设计稿。需要合并渲染的内容按 1× 切图。 |
| **保留图片调色属性** | 用 **Figma 调色** AE 效果在图片外层预合成上复原曝光、对比度等七项数值，可在「效果控件」中调整或打关键帧。安装或更新时会自动装到 AE CC 2019+ 的插件目录；缺失时首次导出再试一次，仍不可用才退回内置 LUT 调色。 |

高级选项可按类别允许 F2A 将复杂效果转成图片，例如模糊、特殊填充和部分蒙版。其余能转换为 AE 原生图层的内容仍可继续编辑。

## 在 AE 中更新

打开 AE 的 F2A 面板时会自动检查一次更新，有新版时会显示提醒。也可手动点 **检查更新**。发现新版后，点击 `更新到 <版本号>` 安装，然后重新打开 AE 和 Figma 的 F2A 面板。

发现新版时，点击「有可用更新」可查看 GitHub Release 的发布说明。手动检查发现新版会自动展开，安装完成后该栏自动隐藏。

安装和更新按发布清单同步 CEP 扩展和 Skill。新增文件会补齐，上一版由 F2A 安装、这版已移除的文件会清理。安装或更新时还会尝试把 **Figma 调色** 插件复制到本机 AE CC 2019 及以上版本的 `Plug-ins\F2A`（没有写权限时只提示，首次导出前再试一次），复制后重启 AE 生效。

如果 v1.1.0 检查更新报 `listener` 错误，下载新版 ZIP 并按安装步骤覆盖原安装目录。该错误已在 v1.1.1 修复。[下载最新版](https://github.com/TelosmaYLX/Figma2Ae/releases/latest)

## 用 MCP 操作 Figma 和 AE

在 Figma 选中画框并打开 F2A，agent 可以通过 `f2a` 导出选区、应用 AE Motion 动效预设、保存可编辑的 AEP，再渲染 H.264 MP4。首次使用 AE 工具时，按提示重启 AE 以加载扩展。 [配置和使用 MCP](mcp/README.md)

也可以把 AE 里手调好的关键帧保存为动效配方，再套用到其他工程的图层。 [复用手调动效](mcp/README.md#复用手调动效)

F2A 面板的 **内置动效** 除模板抽取片段与参数化预设外，还包含从 [React Bits](https://reactbits.dev)、[Aceternity UI](https://ui.aceternity.com)、[Animate UI](https://animate-ui.com)、[Osmo](https://www.osmo.supply) 与 [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) 的入场/文字/转场动画提炼的 `RB`、`AC`、`AU`、`OS`、`SC` 预设与片段（power/expo/back/quint 曲线、逐字/逐词错峰、单段弹簧过冲；转场含渐隐、对擦、合幕与白闪）。文字预设走 AE 文字动画器＋单条表达式，仅适合 AE/视频输出；Web/Lottie 交付优先使用 `rb-content-*`、`ac-modal-pop`、`au-effect` 等无表达式片段。可移植性分析与映射见 `skills/f2a-motion-production/references/` 下的 `reactbits-motion-vocabulary.md`、`aceternity-motion-vocabulary.md`、`animate-ui-motion-vocabulary.md`、`osmo-motion-vocabulary.md` 与 `video-shotcraft-motion-vocabulary.md`。

## 常见问题

- **AEP 导出提示字体或字形缺失？** 可编辑文字依赖导出器识别实际字体和字重。若只是要保留外观和形状动画，选择 **矢量形状（无需字体）** 后重新导出。
- **导出失败后如何找到图层？** 提示旁出现 **定位图层** 时，点击即可在 Figma 中选中对应图层。导出成功后的转换信息可在工程文件夹里的 `report.json` 查看。
- **子图层怎样落在原来的页面位置？** 选中承载整张页面的 Frame，标记为 `[root]`，再选中子图层发送。若内部 Frame 也有标记，先取消内层标记，让子图层按页面定位。
