# Photoshop → After Effects

1. 在 Windows 上运行主包的 `install.cmd`，在 Photoshop 扩展提示处输入 `y` 选装，回车跳过。稍后也可双击 `F2A-Photoshop-Setup.exe` 离线补装。安装或升级时允许管理员授权。
2. 重新打开 Photoshop 24.2 或更新版本，在 **增效工具** 中打开带版本号的 F2A 面板。
3. 在 AE 打开 **窗口 → 扩展 → F2A**。回到 Photoshop，选择图层或组，设置 **导入到** 和 **图层尺寸** 后点 **发送到 After Effects**。

安装器将插件安装到 Adobe 的系统级 UXP 扩展目录。AE 端需另行安装支持 Photoshop 接收的 F2A。

AE 面板更新 F2A 时会比较这个目录里的扩展版本。只升级已安装的旧版；跳过安装或卸载后，后续更新也会跳过。

F2A 使用 AE 原生 PSD 导入。

- **导入到** 可以选 **当前合成**、**新建合成** 或 **项目面板（素材）**。当前合成是默认目标，选中的图层或组会按 PSD 坐标加到合成顶部。
- **图层尺寸** 可以选 **保留图层大小** 或 **PSD 画布大小**，两种合成目标都支持这两个选项。
- **链接原 PSD** 在本地 PSD 发送到合成时默认勾选。保存 PSD 后发送，AE 会从原文件导入选中的图层或组。之后在 Photoshop 修改并保存原稿，可在 AE 中重新载入素材来更新已有图层的画面。新增图层需再次发送。
- 取消 **链接原 PSD** 可发送未保存的改动。副本方式会为组的像素蒙版生成 Alpha 轨道遮罩，并处理部分复杂矢量外观。勾选 **矢量转为形状图层** 后，符合条件的 RGB PSD 单路径实色形状或纯色实线描边会转为可编辑的 AE 形状图层。

选中组会发送全部子层。单选组内图层会把该层放入目标合成。项目面板素材、云文档和无本地 PSD 的文档使用副本方式。PSD 副本保存到 AE 工程旁的 `Assets/Photoshop`。未保存工程时使用 F2A 配置的素材目录，未配置时使用本机 F2A 素材目录。

## 开发目录

在 Windows 上运行 `node scripts/package-dist.cjs --photoshop`，生成 `dist/F2A-Photoshop-Setup.exe`。开发时也可在 Adobe UXP Developer Tool 中加载 `uxp/manifest.json`。

| 路径 | 内容 |
| --- | --- |
| `uxp/` | Photoshop 面板、选区处理和 PSD 副本生成 |
| `../client/photoshopBridge.js` | AE 面板的本地接收和素材保存 |
| `../host/photoshop/` | 调用 AE 原生 PSD 导入、匹配图层及处理蒙版 |
| `sdk/adobe-photoshop-2027-win/` | 本地 Plug-In SDK 和 Connection SDK |
| `sdk/uxp-hybrid/` | 本地 UXP Hybrid SDK |

两套 SDK 放在 Git 忽略的目录内。本功能使用 Photoshop 的 UXP JavaScript API，运行插件只需要 `uxp/` 内的文件。

`node tests/photoshop-to-ae.cjs` 检查选区、双端请求和 PSD 素材保存。
