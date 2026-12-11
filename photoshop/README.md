# Photoshop → After Effects

1. 在 Windows 上运行主包的 `install.cmd`，在 Photoshop 扩展提示处输入 `y` 选装，回车跳过。稍后也可双击 `F2A-Photoshop-Setup.exe` 离线补装。安装或升级时允许管理员授权。
2. 重新打开 Photoshop。CC 2019（20.0）至 23.2.x 从 **窗口 → 扩展** 或 **窗口 → 扩展（旧版）** 打开 F2A。23.3 及以上从 **增效工具** 打开。
3. 在 AE 打开 **窗口 → 扩展 → F2A**。回到 Photoshop，选择图层或组，设置 **导入到** 和 **图层尺寸** 后点 **发送到 After Effects**。

安装器同时提供 CEP 和 UXP 面板，Photoshop 按版本加载对应入口。AE CC 2019（16.0）及以上使用主包中的接收端。通过 AE 更新时，只升级已选装的 Photoshop 扩展。以前装过 UXP 的用户首次升级到 1.0.14 时会一并获得旧版入口。

F2A 使用 AE 原生 PSD 导入。

- **导入到** 默认选择 **新建合成**。选择 **当前合成** 会将选中的图层或组按 PSD 坐标加到合成顶部，选择 **项目面板** 会将选区作为素材导入。
- **图层尺寸** 默认使用 **画布大小**，也可选择 **保留图层大小**。
- 本地 PSD 发送到合成时会自动链接原文件。有改动时先保存再发送。之后在 Photoshop 修改并保存原稿，可在 AE 中重新载入素材来更新已有图层的画面。新增图层需再次发送。
- **展开智能对象** 可用于当前合成和新建合成。PNG、JPEG、TIFF 以原尺寸素材放置，多层 PSD／PSB 导入为预合成。AE 按 PSD 四角还原位置、旋转和缩放，遇到采样偏移时再按该层的已存像素校准。
- **保留斜切变换** 为独立可选项（无需勾选展开智能对象）。勾选后，带仿射斜切的智能对象会自动解包：图片放入正置预合成、PSD／PSB 直接复用预合成，并在原始图层上方挂载关闭显示的空对象父级还原斜切；普通未斜切智能对象仍保持原生导入。带透视、智能滤镜、网格变形或像素蒙版等复杂外观的对象按 PS 渲染结果栅格化导入。
- 展开已链接的智能对象后，PS 和 AE 的 F2A 面板连接时，保存的素材内容会刷新到已有 AE 工程。要同步 PS 里的图层增删、画布尺寸或放置变换，请重新发送。
- 使用副本时，F2A 会为组的像素蒙版生成 Alpha 轨道遮罩，并处理部分复杂矢量外观。勾选 **矢量转为形状图层** 后，支持的实色形状和纯色实线描边会转为可编辑的 AE 形状图层。启用的投影、内阴影、颜色叠加和纯色图层样式描边会自动还原为 AE 图层样式。关闭的样式不影响转换，暂不支持的样式沿用 PSD 导入。

选中组会发送全部子层。单选组内图层会把该层放入目标合成。项目面板素材、云文档和无本地 PSD 的文档使用副本方式。

勾选 **展开智能对象** 后，`海报.psd` 的素材直接放在同级的 `海报_智能对象组` 文件夹。AE 项目面板和时间线使用 PS 图层名。保存文件时会去掉 Windows 禁用字符，例如 `人物/卡片` 保存为 `人物卡片.psb`。删完为空时使用 `智能对象`，遇到重名时加 ` (2)`、` (3)` 区分。AE 工程可以稍后保存。

其他发送方式，以及 Photoshop 文档还没有本地路径时，生成的文件放在 AE 工程旁的 `Assets/Photoshop`。AE 工程尚未保存时，使用 F2A 配置的素材目录或本机默认素材目录。

## 开发目录

在 Windows 上运行 `node scripts/package-dist.cjs --photoshop`，生成 `dist/F2A-Photoshop-Setup.exe`。开发时也可在 Adobe UXP Developer Tool 中加载 `uxp/manifest.json`。

| 路径 | 内容 |
| --- | --- |
| `uxp/` | Photoshop 面板、选区处理和 PSD 副本生成 |
| `cep/` | 旧版 Photoshop 面板及 ExtendScript 文档操作，复用 UXP 的面板逻辑和选区规则 |
| `../client/photoshopBridge.js` | AE 面板的本地接收和素材保存 |
| `../host/photoshop/` | 调用 AE 原生 PSD 导入、匹配图层及处理蒙版 |
| `sdk/adobe-photoshop-2027-win/` | 本地 Plug-In SDK 和 Connection SDK |
| `sdk/uxp-hybrid/` | 本地 UXP Hybrid SDK |

本地 SDK 目录由 Git 忽略。CEP 和 UXP 的版本分界依据 Adobe 的 [CEP 宿主版本表](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md) 与 [UXP Manifest v5 要求](https://developer.adobe.com/photoshop/uxp/2022/guides/uxp-guide/uxp-misc/manifest-v5/)。

`node tests/photoshop-to-ae.cjs` 检查选区、双端请求和 PSD 素材保存。`node tests/photoshop-legacy.cjs` 可在 CEP 9、10 对应的 Node 8.6 和 12.3.1 上运行。
