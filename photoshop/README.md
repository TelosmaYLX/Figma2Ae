# Photoshop → After Effects

1. 在 AE 打开 **窗口 → 扩展 → F2A**。开发期间更新 AE 侧代码后，用右上角的刷新重新加载面板。
2. 在 Adobe UXP Developer Tool 中添加 `uxp/manifest.json` 并加载插件。Photoshop 的 **增效工具 → F2A** 会显示目标合成和已选图层数。
3. 在 Photoshop 中选择图层或组，点 **发送到 After Effects**。

现有合成优先。画布尺寸相同时按 Photoshop 像素坐标落位，尺寸不同时按原尺寸居中，奇数像素差向左上取整。没有活动合成时按 Photoshop 画布创建 30 fps、10 秒的合成。发送结果可在 AE 中一次撤销。

直接选中组即可发送全部子层。单独发送一个组时，在 AE 中以组名作为入口。若组内调整图层会作用到组外，发送时自动包含受影响的下方图层。剪贴图层和底层一并复制。PSD 副本保存到 AE 工程旁的 `Assets/Photoshop`。未保存工程时使用 F2A 配置的素材目录，未配置时使用本机 F2A 素材目录。

AE 用当前工程的色彩设置对比分层结果和 Photoshop 存入 PSD 的合成画面。画面一致时保留分层。需要保留组间混合、蒙版或画布裁切时，分层放在预合成内。分层结果有像素差异，或 AE 无法生成校验帧时，预合成使用 Photoshop 合成画面，并提供默认关闭的 **PSD 图层**，可进入编辑。画面以 Photoshop 选区副本的合成为准。

## 开发目录

| 路径 | 内容 |
| --- | --- |
| `uxp/` | Photoshop 面板、选区处理和 PSD 副本生成 |
| `../client/photoshopBridge.js` | AE 面板的本地接收和素材保存 |
| `../host/photoshop/import.jsx` | AE 导入、画面对比和落位 |
| `sdk/adobe-photoshop-2027-win/` | 本地 Plug-In SDK 和 Connection SDK |
| `sdk/uxp-hybrid/` | 本地 UXP Hybrid SDK |

两套 SDK 放在 Git 忽略的目录内。本功能使用 Photoshop 的 UXP JavaScript API，运行插件只需要 `uxp/` 内的文件。

`node tests/photoshop-to-ae.cjs` 检查选区、剪贴依赖、双端请求和 PSD 素材保存。实机验收时将 Photoshop 选区合成与 AE 零帧对比，并核对透明度、图层坐标、不同画布尺寸的偏移以及保存后重新打开工程的素材链接。
