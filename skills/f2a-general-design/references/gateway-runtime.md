# 网关版：随包完整 F2A 运行时

本技能包有两种形态：

- **网关版**：技能文件在包外层（`SKILL.md`、`references/`、`scripts/`），完整 F2A 运行时放在同级的 `F2A-Windows-x64/` 文件夹。解压 / 同步后 `<SKILL_DIR>/F2A-Windows-x64/` 就是完整功能目录，可整体复制到本机任意位置（路径中不要含半角 `%`）。
- **独立 Skill + MCP 版**：没有 `F2A-Windows-x64/` 文件夹，只有 MCP、Figma 插件与 `export_html` 运行时。

## `F2A-Windows-x64/` 里有什么

当前版本完整 F2A（与 `F2A-Windows-x64-v<版本>.zip` 内容一致，仅按网关版布局移除了外层已单列的 `f2a-general-design` 技能副本）：

| 路径 | 作用 |
| --- | --- |
| `install.cmd`、`INSTALL.md`、`README.txt` | 完整安装入口与说明 |
| `client/`、`CSXS/` | After Effects 的 F2A 面板 |
| `host/figma/`、`host/motion/`、`host/photoshop/`、`host/aetools/`、`host/quickcomp/`、`motion-library/` | AE 端导入、动效、AeTools、QuickComp 与动效库 |
| `figma-plugin/` | 完整面板的 F2A Figma 插件 |
| `mcp/` | 完整 F2A MCP 服务（`server.cjs`、`relay.cjs`、`launcher.cjs`、Surehand） |
| `scripts/aep/`、`scripts/web/`、`scripts/psd/`、`scripts/export-*.cjs`、`scripts/aep-server.cjs` | 导出服务：AEP / PSD / 静态 HTML 生成 |
| `ae-plugins/*.aex`、`photoshop/uxp/`、`photoshop/cep/`、`F2A-Photoshop-Setup.exe`、`openpencil/` | AE 原生效果插件、Photoshop 扩展与 OpenPencil 支持 |
| `skills/` | 完整包自带的 `f2a-figma-layer-tidy`、`f2a-motion-production` 技能（外层的 `f2a-general-design` 不在其中） |
| `package-manifest.json`、`licenses/` | 文件清单（SHA-256）与第三方许可 |

## 首次使用

1. **完整安装（推荐）**：退出 After Effects，双击 `F2A-Windows-x64/install.cmd`。需要 Windows x64、Node.js 20+（x64）、Python 3.11+（x64，含 pip、venv、Tcl/Tk）；首次安装会联网下载 AEP 依赖。安装完成后按窗口提示配置 MCP，并记住它打印的 Figma 插件 manifest 路径（位于已安装目录的 `figma-plugin/manifest.json`），在 Figma 里从 manifest 导入；之后在 AE「窗口 → 扩展 → F2A」打开面板。
2. **只让 agent 用 Figma 侧（不装 AE 扩展）**：把 stdio MCP 指向 `node <SKILL_DIR>/F2A-Windows-x64/mcp/server.cjs`，或在 Figma 导入 `F2A-Windows-x64/figma-plugin/manifest.json` 并打开 F2A（面板显示「MCP 已就绪」）。Figma 读写、图层工具、截图 / PDF 与 `export_html` 都能用。
3. **用 `export_aep` / PSD / AE 动效等需要导出服务的工具**：请用 `install.cmd` 安装后的 F2A（安装器注册的 MCP 指向已安装目录，那里有 `.venv-aep` Python 环境和后台导出服务）；直接拿 `F2A-Windows-x64/mcp/server.cjs` 当 MCP 时，`export_aep` 会缺少同级的 `.venv-aep`，除非设置 `F2A_PYTHON` 或把 `.venv-aep` 放到 `F2A-Windows-x64/` 旁边。
4. 本机**已经安装完整版 F2A**：直接使用已安装的版本即可，不必重复安装 `F2A-Windows-x64/`；不要同时运行两个 F2A Figma 插件（导入其中一份 manifest 即可）。

## 说明

- `F2A-Windows-x64/` 内的脚本按自身位置定位资源，整体复制到别处仍可使用；不要把里面的文件单独拆散。
- 该运行时的 `package-manifest.json` 已剔除外层 `f2a-general-design` 技能条目（并移除了对应文件），`install-f2a.ps1` / `install-files.cjs` 的文件校验与安装仍一致；完整细节见 `F2A-Windows-x64/INSTALL.md`。
- 已有的 `f2a-figma-layer-tidy`、`f2a-motion-production` 技能仍随完整版 F2A 安装同步；本网关版外层只提供 `f2a-general-design`。
