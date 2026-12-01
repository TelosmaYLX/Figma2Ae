# Photoshop → After Effects

1. 在 Windows 上运行主包的 `install.cmd`，在 Photoshop 扩展提示处输入 `y` 选装，回车跳过。稍后也可双击 `F2A-Photoshop-Setup.exe` 离线补装。安装或升级时允许管理员授权。
2. 重新打开 Photoshop 24.2 或更新版本，在 **增效工具** 中打开带版本号的 F2A 面板。
3. 在 AE 打开 **窗口 → 扩展 → F2A**。回到 Photoshop，选择图层或组，设置 **导入到** 和 **图层尺寸** 后点 **发送到 After Effects**。

安装器将插件安装到 Adobe 的系统级 UXP 扩展目录。AE 端需另行安装支持 Photoshop 接收的 F2A。

AE 面板更新 F2A 时会比较这个目录里的扩展版本。只升级已安装的旧版；跳过安装或卸载后，后续更新也会跳过。

F2A 将选区存为 PSD，交给 AE 原生导入。

- **导入到** 可以选 **当前合成**、**新建合成** 或 **项目面板（素材）**。当前合成是默认目标，选中的图层或组会按 PSD 坐标加到合成顶部。
- **图层尺寸** 可以选 **保留图层大小** 或 **PSD 画布大小**，两种合成目标都支持这两个选项。
- 发送到合成时，组的像素蒙版会成为对应预合成的 Alpha 轨道遮罩，保留原有位置、羽化和密度。组的矢量蒙版由 AE 导入为可编辑路径，可确认完全覆盖内容的矩形裁切会省略。
- 需保留复合轮廓或填充透明度外观的形状，会由 Photoshop 渲染成独立像素图层，再导入 AE。填充透明度参与混合模式运算的形状由 AE 原生导入。
- **矢量转为形状图层** 可选。RGB PSD 的单路径实色形状和纯色实线描边会转为可编辑的 AE 形状图层。其他图层走原生 PSD 导入。

选中组会发送全部子层。选中组内的图层会单独发送这些图层，使用图层自身的属性。PSD 副本保存到 AE 工程旁的 `Assets/Photoshop`。未保存工程时使用 F2A 配置的素材目录，未配置时使用本机 F2A 素材目录。

## 开发目录

在 Windows 上运行 `node scripts/package-dist.cjs --photoshop`，生成 `dist/F2A-Photoshop-Setup.exe`。开发时也可在 Adobe UXP Developer Tool 中加载 `uxp/manifest.json`。

| 路径 | 内容 |
| --- | --- |
| `uxp/` | Photoshop 面板、选区处理和 PSD 副本生成 |
| `../client/photoshopBridge.js` | AE 面板的本地接收和素材保存 |
| `../host/photoshop/import.jsx` | 调用 AE 原生 PSD 导入 |
| `sdk/adobe-photoshop-2027-win/` | 本地 Plug-In SDK 和 Connection SDK |
| `sdk/uxp-hybrid/` | 本地 UXP Hybrid SDK |

两套 SDK 放在 Git 忽略的目录内。本功能使用 Photoshop 的 UXP JavaScript API，运行插件只需要 `uxp/` 内的文件。

`node tests/photoshop-to-ae.cjs` 检查选区、双端请求和 PSD 素材保存。
