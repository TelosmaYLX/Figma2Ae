'use strict';

// Build a standalone layer-tidy package: the skill, the MCP runtime it needs and the Figma plug-in.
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
const name = 'F2A-LayerTidy-Skill-MCP-v' + version;
const output = path.join(root, 'dist', name + '.zip');
const skill = 'skills/f2a-figma-layer-tidy';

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
  ...['cursor-talk-to-figma-mcp', 'figwright'].map(vendor => ['mcp/vendor/' + vendor + '/LICENSE', 'licenses/' + vendor + '.txt']),
];

const readme = `# F2A 图层整理 Skill + MCP（独立包 v${version}）

只包含运行 \`f2a-figma-layer-tidy\` 所需的文件，不是 F2A 更新包，也不会改动已安装的 F2A。

## 内容

| 路径 | 作用 |
| --- | --- |
| \`skills/f2a-figma-layer-tidy/\` | 图层整理 skill：\`SKILL.md\`、\`references/\`、树诊断 \`scripts/analyze_tree.py\`、像素门禁 \`scripts/compare_pixels.py\` |
| \`mcp/\` | F2A MCP 服务：\`server.cjs\`、\`relay.cjs\`、\`launcher.cjs\` |
| \`figma-plugin/\` | F2A Figma 插件；本机已安装 F2A 时可忽略 |
| \`licenses/\`、\`mcp/THIRD_PARTY_LICENSES.txt\` | 随包第三方代码的许可 |

## 使用

1. 把 \`skills/f2a-figma-layer-tidy\` 整个文件夹复制到 agent 的 skills 目录。
2. 注册 MCP（需要 Node.js 20+），把 \`<包目录>\` 换成本包的解压路径：
   - 通用 stdio 配置：\`{"mcpServers":{"f2a":{"command":"node","args":["<包目录>/mcp/server.cjs"]}}}\`
   - Codex：\`codex mcp add f2a -- node "<包目录>\\mcp\\server.cjs"\`
3. 在 Figma 导入 \`figma-plugin/manifest.json\`（已安装 F2A 可跳过），打开插件并确认显示“MCP 已就绪”。
4. 像素门禁脚本需要 Python 3 与 \`numpy\`、\`Pillow\`：\`pip install numpy pillow\`。

## 不包含

AE 面板、AEP / PSD / HTML 导出组件和 AE 动效工具；本包只保证 Figma 侧的图层整理流程。
`;

async function stage(target) {
  const identifiers = [path.basename(os.homedir()), os.hostname()];
  const staged = [];
  const check = (file, data) => {
    const issues = privacyIssues(data, identifiers);
    if (issues.length) throw new Error('Privacy check failed in ' + file + ': ' + issues.join(', '));
  };
  for (const [source, file] of entries) {
    const input = await fs.readFile(path.join(root, source));
    const data = file === 'figma-plugin/manifest.json' ? releaseFigmaManifest(input) : input;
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
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-layer-tidy-'));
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
module.exports = {name, entries};
