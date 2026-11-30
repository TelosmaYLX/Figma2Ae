# Photoshop → After Effects

1. 在 AE 打开 **窗口 → 扩展 → F2A**。开发期间更新 AE 侧代码后，用右上角的刷新重新加载面板。
2. 在 Adobe UXP Developer Tool 中添加 `uxp/manifest.json` 并加载插件。Photoshop 的 **增效工具 → F2A** 会显示目标合成和选区。
3. 在 Photoshop 中选择图层或组，选好 **导入到** 和 **图层尺寸**，再点 **发送到 After Effects**。

F2A 将选区存为 PSD，交给 AE 原生导入。

- **导入到** 可以选 **当前合成**、**新建合成** 或 **项目面板（素材）**。当前合成是默认目标，选中的图层或组会按 PSD 坐标加到合成顶部。
- **图层尺寸** 可以选 **保留图层大小** 或 **PSD 画布大小**，两种合成目标都支持这两个选项。
- **矢量转为形状图层** 可选。RGB PSD 的单路径实色形状和纯色实线描边会转为可编辑的 AE 形状图层。渐变、复合布尔路径、智能对象和其他复杂样式走原生 PSD 导入。

选中组会发送全部子层。选中组内的图层会单独发送这些图层，使用图层自身的属性。PSD 副本保存到 AE 工程旁的 `Assets/Photoshop`。未保存工程时使用 F2A 配置的素材目录，未配置时使用本机 F2A 素材目录。

## 开发目录

| 路径 | 内容 |
| --- | --- |
| `uxp/` | Photoshop 面板、选区处理和 PSD 副本生成 |
| `../client/photoshopBridge.js` | AE 面板的本地接收和素材保存 |
| `../host/photoshop/import.jsx` | 调用 AE 原生 PSD 导入 |
| `sdk/adobe-photoshop-2027-win/` | 本地 Plug-In SDK 和 Connection SDK |
| `sdk/uxp-hybrid/` | 本地 UXP Hybrid SDK |

两套 SDK 放在 Git 忽略的目录内。本功能使用 Photoshop 的 UXP JavaScript API，运行插件只需要 `uxp/` 内的文件。

`node tests/photoshop-to-ae.cjs` 检查选区、双端请求和 PSD 素材保存。
