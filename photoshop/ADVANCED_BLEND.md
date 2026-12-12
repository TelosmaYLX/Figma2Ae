# Photoshop 高级混合导入 AE 开发记录

2026-12-12 止于 `codex/ps-advanced-blend` 的 `db64cb6`。分支从 `2bfd7da` 分出，尚未合并、安装或发布。AE 扩展仍为 1.4.2，Photoshop 面板为 1.0.21。早期试打的 1.4.3 包早于本次修复，不能用于交付。

## 已完成

- `7f5ef22`、`8f926de` 处理剪贴颜色带、挖空和嵌套 PSB。
- `ec29a23` 保留 Photoshop 副本选区的父组蒙版。
- `f1b9b4f` 处理组混合、穿透、剪贴、原文件和嵌套蒙版刷新。
- `979ad2e` 补齐 Windows 独立 AEP 组件的 PSD 依赖。
- `db64cb6` 处理关闭“透明形状图层”后的样式和独立剪贴。关闭“将剪贴图层混合成组”时，先将本图层颜色带应用到基底，再按每个剪贴层的模式混合，最后应用下一图层颜色带、用户蒙版和整体不透明度。添加到已有合成时，相关剪贴保留在可编辑的 PSD 预合成中，避免读取目标合成的底色。

## 本轮检查

Photoshop 27.0.0 导出分层 PSD 和 PNG，AE 27.0x78 独立实例通过 F2A 导入并渲染首帧。比较 8 位预乘 RGBA，PS 的 RGB 先乘 Alpha 并四舍五入。下表为所有像素、所有通道的最大绝对差，范围 0–255。“修复前”指本次拆分两段颜色带前的中间版本，见本地 examples 中的 before 图。

| 样本 | 修复前 | 本次 | 保存重开前后 |
| --- | ---: | ---: | ---: |
| chain_split_ranged | 40 | 1 | 0 |
| chain2_split_ranged | 37 | 4 | 0 |
| chain_split_full | 25 | 2 | 0 |
| chain2_split_full | 23 | 3 | 0 |
| clip_warp | 98 | 2 | 0 |

- 以上五例另测了链接原 PSD、裁切导入和已有合成。AEP 重开无缺失素材，检查的不透明度表达式无报错。
- 新合成 78 例中，52 例画面变化且均值误差下降，26 例画面不变。相对 `8f926de` 没有最大误差或均值误差上升。独立剪贴的 42 例最大差 4，全部 78 例最大差 33。
- 已有合成 78 例，检查了原层顺序、选择、不透明度、父级和轨道遮罩。将原底色从透明切换到不透明后，与整张导入图正常叠色比较，76 例最大差不超过 3。两个旧例见下文。
- 本次提交在工作树中通过了 `node tests/photoshop-to-ae.cjs`、`node tests/photoshop-legacy.cjs`、`node tests/photoshop-smart-objects.cjs`。此前的全套、安装包和独立 AEP 验证均早于本次提交。
- 此前的三张嵌套 PSB 大图最大差从 204、204、216 降至 10。4K 样本的导入耗时约从 10.3 秒增至 13.8 秒。旧数据仅供复测对照。

## 接续入口

同一工作树下的 `artifacts/ps-blend-checkpoint/` 为本地证据，未纳入 Git。只有合成样本。移动工程时保留 examples 和其 data 子目录的相对位置。

- `fixtures/` 含 192 对同名 PSD 和 PS 参考 PNG。先用 `chain2_all_blend` 和 `chain2_all_selected` 复现剩余问题。
- `examples/` 含上表五个可编辑 AEP、PSD 素材、图层结构、PS 参考图、修复前图、AE 首帧和重开帧。
- `metrics/` 中 endClip、endCase 为 72+6 例新合成，bgFix1、bgFix2 为对应已有合成，backdrop.csv 单独记录加底色后的最大差和平均差。finalTSe、finalTSf 与表内中间版本比较。finalTSb 是扩大样式检查，含上述 6 例。confirmRange 是原有剪贴回归。big1、bigBase 是此前的大图记录。

## 后续顺序

1. 处理“将剪贴图层混合成组”开启时的目标底色影响。用 241×129、8 位目标合成，底层纯色 RGB 为 64、179、102。选中底层并设不透明度 0，按保留图层大小导入，渲染后将原底层设为 100 再渲染。比较第二帧和首帧按预乘 Alpha 正常叠在该底色上的结果。`chain2_all_blend` 最大差 99，`chain2_all_selected` 最大差 154，与旧版相同。检查 `client/photoshopLayout.js` 中的 planLayout 和 `host/photoshop/layerLayout.jsx` 中的 apply、flatStyles 及 `state.isolate`，保留普通图层展开导入的行为。
2. 对照 `g_outer_mask`、`g_shadow_mask`、`single_warp`，优先处理组软蒙版与外发光、投影、单层混合通道。当前最大差分别为 29、29、30。检查 groupStyles、styleCutout、finishClips 和 rangeGate。反向遮罩要读取原始下方输入的 Alpha，读取筛选后的结果会抵消颜色带。
3. 复测透明背景下的组不透明度动画、隐藏后恢复、旧版 AE 轨道遮罩、大图刷新和辅助合成数量。此前大图测试器曾因对未写完的 PNG 执行深比较而超额占用内存，复测需等 IEND 并按字节比较。仅使用隔离实例，避免关闭用户工程。
4. 用最终版本重跑完整回归、Windows 包和独立 AEP 组件。实测 Photoshop UXP、CEP 和 AE 面板的安装、导入及刷新。现有实机验证通过脚本调用导入流程，尚未验收最终安装环境。
