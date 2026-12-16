'use strict';

// Build a standalone general-design package: the general-design skill, the MCP runtime,
// the Figma plug-in with its full panel, and the static HTML export runtime its MCP tools need.
const fs = require('node:fs/promises');
const {readdirSync} = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {createHash} = require('node:crypto');
const {privacyIssues, releaseFigmaManifest} = require('./package-dist.cjs');
const {version} = require('../version.json');
const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const name = 'F2A-GeneralDesign-Skill-MCP-v' + version;
const output = path.join(root, 'dist', name + '.zip');
const skill = 'skills/f2a-general-design';

function skillFiles(directory) {
  return readdirSync(path.join(root, directory), {withFileTypes: true}).flatMap(entry => {
    if (entry.name.startsWith('.') || /^(?:__pycache__|node_modules|artifacts)$/i.test(entry.name)) return [];
    const file = directory + '/' + entry.name;
    if (entry.isDirectory()) return skillFiles(file);
    return entry.isFile() && !/\.(?:pyc|pyo|log|map)$/i.test(entry.name) ? [file] : [];
  });
}

const entries = [
  ...skillFiles(skill).map(file => [file, file]),
  ...['server.cjs', 'relay.cjs', 'launcher.cjs', 'THIRD_PARTY_LICENSES.txt'].map(file => ['mcp/' + file, 'mcp/' + file]),
  ...['code.js', 'ui.html', 'manifest.json'].map(file => ['figma-plugin/' + file, 'figma-plugin/' + file]),
  ...['install.cmd', 'install.ps1'].map(file => ['scripts/distribution/general-design/' + file, file]),
  ['scripts/install-mcp-dsh.cjs', 'scripts/install-mcp-dsh.cjs'],
  // Static HTML export runtime used by the MCP `export_html` tool (see mcp/src/aep-tools.ts).
  ['scripts/export-web.cjs', 'scripts/export-web.cjs'],
  ...['project.cjs', 'runtime.cjs', 'writer.cjs', 'choose-web-destination.ps1'].map(file => ['scripts/web/' + file, 'scripts/web/' + file]),
  ...['publish.cjs', 'packet.cjs'].map(file => ['scripts/aep/' + file, 'scripts/aep/' + file]),
  ...['aeFilename.js', 'svgParser.js'].map(file => ['host/figma/' + file, 'host/figma/' + file]),
  ['client/figmaImageGrade.js', 'client/figmaImageGrade.js'],
  ...['cursor-talk-to-figma-mcp', 'figwright'].map(vendor => ['mcp/vendor/' + vendor + '/LICENSE', 'licenses/' + vendor + '.txt']),
];

const readme = `# F2A 通用设计 Skill + MCP（独立包 v${version}）

面向日常设计工作的 F2A 独立包：在 Figma 中读稿、改稿、批量调整、整理图层，以及导出截图 / PDF / 离线静态 HTML。包含 \`f2a-general-design\` 技能、F2A MCP 和完整面板的 Figma 插件。不是 F2A 更新包，也不会改动已安装的 F2A。

## 内容

| 路径 | 作用 |
| --- | --- |
| \`install.cmd\`、\`install.ps1\` | 一键安装：选择 agent（Codex / DSH Desktop / 其他，可多选），复制 skill 并注册 \`f2a\` MCP |
| \`scripts/install-mcp-dsh.cjs\` | DSH Desktop 的 MCP 注册，由安装脚本调用 |
| \`skills/f2a-general-design/\` | 通用设计 skill：\`SKILL.md\`、\`references/\`（工具速查、场景检查清单、网关版运行时说明）、\`scripts/check_html_export.cjs\` |
| \`mcp/\` | F2A MCP 服务：\`server.cjs\`、\`relay.cjs\`、\`launcher.cjs\` |
| \`figma-plugin/\` | F2A Figma 插件（完整面板与 MCP 支持）；本机已安装 F2A 时可忽略 |
| \`scripts/\`、\`host/\`、\`client/\` | MCP \`export_html\` 所需的静态 HTML 导出运行时（\`export-web.cjs\`、\`web/*\`、\`aep/publish.cjs\`、\`aep/packet.cjs\`、\`svgParser.js\`、\`figmaImageGrade.js\` 等） |
| \`licenses/\`、\`mcp/THIRD_PARTY_LICENSES.txt\` | 随包第三方代码的许可 |

## 使用

1. 双击 \`install.cmd\`（需要 Node.js 20+），按提示输入编号选择要安装到哪些 agent：多选用逗号分隔，直接回车=全部已检测到的。
   - 非交互：\`powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -Agents Codex,DshDesktop\`
   - 已存在 \`f2a\` 注册时默认保留现有配置；加 \`-Force\` 改指向本包。
   - 选「其他 agent」只打印手动步骤：把 \`skills/f2a-general-design\` 复制到该 agent 的 skills 目录，再添加 stdio MCP：\`{"mcpServers":{"f2a":{"command":"node","args":["<包目录>/mcp/server.cjs"]}}}\`
2. 在 Figma 导入 \`figma-plugin/manifest.json\`（已安装 F2A 可跳过），打开插件并确认显示“MCP 已就绪”。
3. 对 agent 说：「用 f2a-general-design 帮我改这个画框的文案 / 导出 HTML 预览」。

## 可以做什么

- **Figma 读写**：读取设计上下文、节点、样式、变量、组件与渐变；改文案、填充描边、圆角、效果、布局与 Auto Layout、组件实例，支持 \`batch\` 批量写入。
- **图层工具**：批量改名、成组 / 解散、重排层级、显隐锁定、搜索图层、分离实例、展开冗余容器。
- **导出**：\`save_screenshots\`（PNG / JPG / SVG）、\`save_image_fills\`（原始图片素材）、\`export_pdf\`、\`export_html\`（单页或各画板独立的离线静态 HTML，本包已带运行时）。
- **校验脚本**：\`node skills/f2a-general-design/scripts/check_html_export.cjs <导出目录>\` 校验 HTML 导出完整性。

## 不包含

AE 面板、AEP 导出组件、PSD 导出组件、AE 动效工具与 Python 运行时。\`export_aep\` 需要完整版 F2A（\`F2A-Windows-x64-v<版本>.zip\`）及其 Python 依赖；本包中调用会提示缺少 AEP 导出组件。Figma 面板中依赖 AE 面板或本地导出服务的按钮同理，仅在已安装完整版 F2A 时可用。面向 AEP 的深度图层整理与动效制作分别使用独立包 \`f2a-figma-layer-tidy\`、\`f2a-motion-production\`。
`;

// Windows PowerShell 5.1 reads a BOM-less script as the ANSI code page, so ship the installer with
// a UTF-8 BOM even when Git checked the repository copy out without one. .cmd files need CRLF.
function installerBytes(file, data) {
  if (file === 'install.ps1') {
    const hasBom = data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
    return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), hasBom ? data.subarray(3) : data]);
  }
  if (file === 'install.cmd') return Buffer.from(data.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
  return data;
}

async function stage(target) {
  const identifiers = [path.basename(os.homedir()), os.hostname()];
  const staged = [];
  const check = (file, data) => {
    const issues = privacyIssues(data, identifiers);
    if (issues.length) throw new Error('Privacy check failed in ' + file + ': ' + issues.join(', '));
  };
  for (const [source, file] of entries) {
    const input = await fs.readFile(path.join(root, source));
    const data = installerBytes(file, file === 'figma-plugin/manifest.json' ? releaseFigmaManifest(input) : input);
    check(file, data);
    const destination = path.join(target, file);
    await fs.mkdir(path.dirname(destination), {recursive: true});
    await fs.writeFile(destination, data);
    staged.push([destination, name + '/' + file]);
  }
  const guide = Buffer.from(readme, 'utf8');
  check('README.md', guide);
  const guidePath = path.join(target, 'README.md');
  await fs.writeFile(guidePath, guide);
  staged.push([guidePath, name + '/README.md']);
  return staged;
}

async function build() {
  if (process.platform !== 'win32') throw new Error('Build this ZIP on Windows.');
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-general-design-'));
  try {
    const target = path.join(staging, name);
    const staged = await stage(target);
    const archive = path.join(staging, name + '.zip');
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
      '$zip = [IO.Compression.ZipFile]::Open($env:F2A_ZIP_TARGET, "Create"); ' +
      'foreach ($item in (ConvertFrom-Json $env:F2A_ZIP_ENTRIES)) { ' +
      '[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $item[0], $item[1], [IO.Compression.CompressionLevel]::Optimal) }; ' +
      '$zip.Dispose()'],
    {windowsHide: true, env: {...process.env, F2A_ZIP_TARGET: archive, F2A_ZIP_ENTRIES: JSON.stringify(staged)}});
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.copyFile(archive, output);
    const bytes = await fs.readFile(output);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await fs.writeFile(output + '.sha256', sha256 + '  ' + path.basename(output) + '\n');
    console.log(JSON.stringify({file: output, files: staged.length, bytes: bytes.length, sha256}));
  } finally {
    await fs.rm(staging, {recursive: true, force: true});
  }
}

if (require.main === module) build().catch(error => {console.error(error.message); process.exitCode = 1;});
module.exports = {name, entries, readme, stage, build, output, installerBytes};
