# Photoshop → After Effects

1. 在 AE 打开 **窗口 → 扩展 → F2A**。开发期间更新 AE 侧代码后，用右上角的刷新重新加载面板。
2. 在 Adobe UXP Developer Tool 中添加 `uxp/manifest.json` 并加载插件。Photoshop 的 **增效工具 → F2A** 会显示目标合成和选区。
3. 在 Photoshop 中选择图层或组，选好 **导入方式** 后点 **发送到 After Effects**。

F2A 将选区存为 PSD，交给 AE 原生导入。

- **添加到当前合成** 是默认选项。在 AE 激活目标合成后，F2A 将选中的图层或组补到合成顶部，并保留在 PSD 画布里的坐标。
- **素材** 将选区作为一个素材导入 AE 项目。
- **合成** 保留分层，以 PSD 画布大小导入各图层，并打开新合成。
- **合成－保留图层大小** 按各图层的边界导入并打开新合成。

直接选中组即可发送全部子层。独立导入为素材或合成时，剪贴堆栈和调整图层的底层依赖随选区导入。PSD 副本保存到 AE 工程旁的 `Assets/Photoshop`。未保存工程时使用 F2A 配置的素材目录，未配置时使用本机 F2A 素材目录。

## 开发目录

| 路径 | 内容 |
| --- | --- |
| `uxp/` | Photoshop 面板、选区处理和 PSD 副本生成 |
| `../client/photoshopBridge.js` | AE 面板的本地接收和素材保存 |
| `../host/photoshop/import.jsx` | 调用 AE 原生 PSD 导入 |
| `sdk/adobe-photoshop-2027-win/` | 本地 Plug-In SDK 和 Connection SDK |
| `sdk/uxp-hybrid/` | 本地 UXP Hybrid SDK |

两套 SDK 放在 Git 忽略的目录内。本功能使用 Photoshop 的 UXP JavaScript API，运行插件只需要 `uxp/` 内的文件。

`node tests/photoshop-to-ae.cjs` 检查选区、剪贴依赖、双端请求和 PSD 素材保存。
