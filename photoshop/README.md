# Photoshop → After Effects

1. 在 AE 打开 **窗口 → 扩展 → F2A**。开发期间更新 AE 侧代码后，用右上角的刷新重新加载面板。
2. 在 Adobe UXP Developer Tool 中添加 `uxp/manifest.json` 并加载插件。Photoshop 的 **增效工具 → F2A** 会显示目标合成和已选图层数。
3. 在 Photoshop 中选择图层或组，点 **发送到 After Effects**。

F2A 将选区存为 PSD，调用 AE 的 **合成－保留图层大小** 导入，并打开导入的合成。图层、位置、效果和撤销由 AE 原生导入管理。

直接选中组即可发送全部子层。组名用作导入合成名。剪贴图层、底层以及组外受调整图层影响的下方图层一并复制。PSD 副本保存到 AE 工程旁的 `Assets/Photoshop`。未保存工程时使用 F2A 配置的素材目录，未配置时使用本机 F2A 素材目录。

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
