#Requires -Version 5.1
param(
    [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Name = 'f2a',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$skill = Join-Path $root 'skills\f2a-figma-layer-tidy'
$entry = Join-Path $root 'mcp\server.cjs'
$manifest = Join-Path $root 'figma-plugin\manifest.json'

Write-Host 'F2A 图层整理 Skill + MCP 安装' -ForegroundColor Cyan

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw '需要 Node.js 20+，请先安装后重试。' }
$nodeMajor = & $node.Source -p "process.versions.node.split('.')[0]"
if ([int]$nodeMajor -lt 20) { throw "需要 Node.js 20+，当前是 $nodeMajor。" }
if (-not (Test-Path -LiteralPath $entry)) { throw '包内缺少 mcp\server.cjs，请重新解压本包。' }
if (-not (Test-Path -LiteralPath (Join-Path $skill 'SKILL.md'))) { throw '包内缺少 skills\f2a-figma-layer-tidy\SKILL.md，请重新解压本包。' }

$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$agentsHome = Join-Path $env:USERPROFILE '.agents'
$homes = @()
if (Test-Path -LiteralPath $codexHome) { $homes += $codexHome }
if ((Test-Path -LiteralPath $agentsHome) -and ($agentsHome -ne $codexHome)) { $homes += $agentsHome }
if (-not $homes.Count) { $homes += $agentsHome }
foreach ($agentHome in $homes) {
    $target = Join-Path $agentHome 'skills\f2a-figma-layer-tidy'
    [void](New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force)
    # /E updates the skill files and keeps everything else already in that folder.
    robocopy $skill $target /E /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "复制 skill 到 $target 失败（robocopy $LASTEXITCODE）。" }
    Write-Host "已安装 skill：$target"
}

$codex = Get-Command codex -ErrorAction SilentlyContinue
$config = Join-Path $codexHome 'config.toml'
if ($codex) {
    $registered = (Test-Path -LiteralPath $config) -and
        ((Get-Content -LiteralPath $config -Raw) -match ('(?m)^\[mcp_servers\.' + [regex]::Escape($Name) + '\]'))
    if ($registered -and -not $Force) {
        Write-Host "已存在 MCP 注册 $Name，保留现有配置；要改指向本包请加 -Force 重跑。"
    } else {
        if (Test-Path -LiteralPath $config) {
            $backupRoot = Join-Path $codexHome 'backups\f2a'
            [void](New-Item -ItemType Directory -Path $backupRoot -Force)
            Copy-Item -LiteralPath $config -Destination (Join-Path $backupRoot ('config-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.toml'))
        }
        if ($registered) { & $codex.Source mcp remove $Name | Out-Null }
        & $codex.Source mcp add $Name -- $node.Source $entry
        if ($LASTEXITCODE -ne 0) { throw '注册 MCP 失败。' }
        # Keep enough time for operations that report progress while Figma renders.
        $text = [IO.File]::ReadAllText($config)
        $header = '(?m)^\[mcp_servers\.' + [regex]::Escape($Name) + '\]\r?$'
        $text = [regex]::Replace($text, $header, ('$0' + "`nstartup_timeout_sec = 60`ntool_timeout_sec = 120"))
        [IO.File]::WriteAllText($config, $text, (New-Object System.Text.UTF8Encoding $false))
        Write-Host "已注册 MCP：$Name -> $entry"
    }
} else {
    Write-Host '未找到 codex 命令，请在你的 MCP 客户端手动添加 stdio 服务：'
    Write-Host ('  {"mcpServers":{"' + $Name + '":{"command":"node","args":["' + ($entry -replace '\\', '/') + '"]}}}')
}

$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
    Write-Warning '未找到 python：像素门禁脚本需要 Python 3 以及 numpy、Pillow。'
} else {
    & $python.Source -c 'import numpy, PIL' 2>$null
    if ($LASTEXITCODE -ne 0) { Write-Warning '像素门禁脚本需要 numpy 和 Pillow：pip install numpy pillow' }
}

Write-Host ''
Write-Host '安装完成' -ForegroundColor Green
Write-Host '1. 重启 agent 或重新连接 MCP。'
Write-Host '2. 在 Figma 打开目标文档并运行 F2A 插件，确认显示“MCP 已就绪”。'
Write-Host ('   插件导入路径（已安装 F2A 可跳过）：' + $manifest)
Write-Host '3. 让 agent 用 f2a-figma-layer-tidy 整理选中的画框。'
