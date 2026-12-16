#Requires -Version 5.1
param(
    [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Name = 'f2a',
    [string]$Agents = '',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$skill = Join-Path $root 'skills\f2a-figma-layer-tidy'
$entry = Join-Path $root 'mcp\server.cjs'
$manifest = Join-Path $root 'figma-plugin\manifest.json'
$dshInstaller = Join-Path $root 'scripts\install-mcp-dsh.cjs'

Write-Host 'F2A 图层整理 Skill + MCP 安装' -ForegroundColor Cyan

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw '需要 Node.js 20+，请先安装后重试。' }
$nodeMajor = & $node.Source -p "process.versions.node.split('.')[0]"
if ([int]$nodeMajor -lt 20) { throw "需要 Node.js 20+，当前是 $nodeMajor。" }
if (-not (Test-Path -LiteralPath $entry)) { throw '包内缺少 mcp\server.cjs，请重新解压本包。' }
if (-not (Test-Path -LiteralPath (Join-Path $skill 'SKILL.md'))) { throw '包内缺少 skills\f2a-figma-layer-tidy\SKILL.md，请重新解压本包。' }

$profile = $env:USERPROFILE
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $profile '.codex' }
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $profile '.dsh' }
$codex = Get-Command codex -ErrorAction SilentlyContinue
$codexPatch = Join-Path $codexHome 'config.toml'
$dshPatch = Join-Path $dshHome 'profiles\desktop\cordis.patch.yml'
$dshEditor = Join-Path $dshHome 'profiles\desktop\node_modules\dsh-skill-mcp-panel\lib\patch-editor.js'
$targets = @(
    [pscustomobject]@{ Id = 'Codex'; Label = 'Codex'; Home = $codexHome; Ready = ((Test-Path -LiteralPath $codexHome) -or [bool]$codex) },
    [pscustomobject]@{ Id = 'DshDesktop'; Label = 'DSH Desktop'; Home = $dshHome; Ready = (Test-Path -LiteralPath $dshEditor) }
)

function Install-Skill([string]$agentHome) {
    $target = Join-Path $agentHome 'skills\f2a-figma-layer-tidy'
    [void](New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force)
    # /E updates the skill files and keeps everything else already in that folder.
    robocopy $skill $target /E /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "复制 skill 到 $target 失败（robocopy $LASTEXITCODE）。" }
    Write-Host "  已安装 skill：$target"
}

function Register-Codex {
    if (-not $codex) {
        Write-Host '  未找到 codex 命令，请手动在 Codex 中添加 stdio MCP：'
        Write-Host ('    {"mcpServers":{"' + $Name + '":{"command":"node","args":["' + ($entry -replace '\\', '/') + '"]}}}')
        return
    }
    $registered = (Test-Path -LiteralPath $codexPatch) -and
        ((Get-Content -LiteralPath $codexPatch -Raw) -match ('(?m)^\[mcp_servers\.' + [regex]::Escape($Name) + '\]'))
    if ($registered -and -not $Force) {
        Write-Host "  已存在 MCP 注册 $Name，保留现有配置；要改指向本包请加 -Force 重跑。"
        return
    }
    if (Test-Path -LiteralPath $codexPatch) {
        $backupRoot = Join-Path $codexHome 'backups\f2a'
        [void](New-Item -ItemType Directory -Path $backupRoot -Force)
        Copy-Item -LiteralPath $codexPatch -Destination (Join-Path $backupRoot ('config-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.toml'))
    }
    if ($registered) { & $codex.Source mcp remove $Name | Out-Null }
    & $codex.Source mcp add $Name -- $node.Source $entry
    if ($LASTEXITCODE -ne 0) { throw '注册 Codex MCP 失败。' }
    # Keep enough time for operations that report progress while Figma renders.
    $text = [IO.File]::ReadAllText($codexPatch)
    $header = '(?m)^\[mcp_servers\.' + [regex]::Escape($Name) + '\]\r?$'
    $text = [regex]::Replace($text, $header, ('$0' + "`nstartup_timeout_sec = 60`ntool_timeout_sec = 1800"))
    [IO.File]::WriteAllText($codexPatch, $text, (New-Object System.Text.UTF8Encoding $false))
    Write-Host "  已注册 MCP：$Name -> $entry"
}

function Register-Dsh {
    if (-not (Test-Path -LiteralPath $dshInstaller)) { throw '包内缺少 scripts\install-mcp-dsh.cjs，请重新解压本包。' }
    if (-not (Test-Path -LiteralPath $dshEditor)) { throw 'DSH Desktop 的 dsh-skill-mcp-panel 未安装。' }
    $registered = (Test-Path -LiteralPath $dshPatch) -and
        ((Get-Content -LiteralPath $dshPatch -Raw) -match ('(?m)^\s*serverName:\s*["'']?' + [regex]::Escape($Name) + '["'']?\s*$'))
    if ($registered -and -not $Force) {
        Write-Host "  已存在 MCP 注册 $Name，保留现有配置；要改指向本包请加 -Force 重跑。"
        return
    }
    & $node.Source $dshInstaller $Name $node.Source
    if ($LASTEXITCODE -ne 0) { throw '注册 DSH Desktop MCP 失败。' }
    Write-Host "  已注册 MCP：$Name -> $entry"
}

function Select-Agents {
    Write-Host ''
    Write-Host '选择要安装到哪些 agent（多选，用逗号分隔；直接回车=全部已检测到的）：'
    for ($index = 0; $index -lt $targets.Count; $index++) {
        $state = if ($targets[$index].Ready) { '已检测' } else { '未检测' }
        Write-Host ("  [{0}] {1}（{2}，{3}）" -f ($index + 1), $targets[$index].Label, $state, $targets[$index].Home)
    }
    Write-Host ("  [{0}] 其他 agent（只打印手动配置）" -f ($targets.Count + 1))
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
        $answer = (Read-Host '请输入编号').Trim()
        if (-not $answer) {
            $picked = @($targets | Where-Object { $_.Ready } | ForEach-Object { $_.Id })
            if (-not $picked.Count) { throw '没有检测到可安装的 agent，请用编号选择。' }
            return $picked
        }
        $numbers = @($answer -split '[\s,，、]+' | Where-Object { $_ })
        $invalid = @($numbers | Where-Object { $_ -notmatch '^\d+$' -or [int]$_ -lt 1 -or [int]$_ -gt ($targets.Count + 1) })
        if ($numbers.Count -and -not $invalid.Count) {
            $ids = [System.Collections.Generic.List[string]]::new()
            foreach ($number in $numbers) {
                $id = if ([int]$number -eq ($targets.Count + 1)) { 'Manual' } else { $targets[[int]$number - 1].Id }
                if (-not $ids.Contains($id)) { $ids.Add($id) }
            }
            return $ids.ToArray()
        }
        Write-Host ("输入无效，请输入 1-{0}，多选用逗号分隔。" -f ($targets.Count + 1)) -ForegroundColor Yellow
    }
    throw '输入无效次数过多，已取消。'
}

$selected = if ($Agents) {
    $known = @($targets | ForEach-Object { $_.Id }) + 'Manual'
    $picked = @()
    foreach ($token in @($Agents -split '[\s,，、]+' | Where-Object { $_ })) {
        $id = $known | Where-Object { $_.ToLower() -eq $token.ToLower() } | Select-Object -First 1
        if (-not $id) { throw ("未知的 agent：{0}。可选：{1}" -f $token, ($known -join '、')) }
        if ($picked -notcontains $id) { $picked += $id }
    }
    if (-not $picked.Count) { throw '未指定任何 agent。' }
    $picked
} else { Select-Agents }

foreach ($id in $selected) {
    Write-Host ''
    switch ($id) {
        'Codex' {
            Write-Host 'Codex'
            Install-Skill $codexHome
            Register-Codex
        }
        'DshDesktop' {
            Write-Host 'DSH Desktop'
            Install-Skill $dshHome
            Register-Dsh
        }
        'Manual' {
            Write-Host '其他 agent（手动）'
            Write-Host ('  1) 把 ' + $skill + ' 整个文件夹复制到该 agent 的 skills 目录')
            Write-Host ('  2) 添加 stdio MCP：{"mcpServers":{"' + $Name + '":{"command":"node","args":["' + ($entry -replace '\\', '/') + '"]}}}')
        }
    }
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
