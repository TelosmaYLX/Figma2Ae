#Requires -Version 5.1
param(
    [string]$InstallDirectory = (Join-Path $env:APPDATA 'Adobe\CEP\extensions\F2A'),
    [string]$SkillDirectory,
    [switch]$Update,
    [switch]$PromptForMcp,
    [switch]$PromptForPhotoshop,
    [switch]$NoAutoStart
)

$ErrorActionPreference = 'Stop'
$f2aTarget = [IO.Path]::GetFullPath($InstallDirectory)
if (-not $Update) { Write-Host '正在安装 F2A…' }
if (-not [Environment]::Is64BitOperatingSystem) { throw 'Windows x64 is required.' }
$f2aNode = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$f2aPython = (Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
& $f2aNode -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 && process.arch === 'x64' ? 0 : 1)"
if ($LASTEXITCODE -ne 0) { throw 'Install Node.js 20+ (x64), then run install.cmd again.' }
& $f2aPython -c "import sys,struct,tkinter,venv; sys.exit(0 if sys.version_info >= (3,11) and struct.calcsize('P') == 8 else 1)"
if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.11+ (x64) with pip and Tcl/Tk, then run install.cmd again.' }

function Get-F2AInstallId([string]$Directory) {
    $canonical = [IO.Path]::GetFullPath($Directory).TrimEnd('\', '/').ToLowerInvariant()
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($canonical)
        return ([BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()).Substring(0, 16)
    } finally {
        $sha.Dispose()
    }
}

function Test-F2AServerCommandLine([string]$CommandLine, [string]$CanonicalServerPath) {
    if ([string]::IsNullOrWhiteSpace($CommandLine)) { return $false }
    foreach ($match in [regex]::Matches($CommandLine, '"([^"]+)"|(\S+)')) {
        $token = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
        if ($token -notmatch '(?:^|[\\/])aep-server\.cjs$') { continue }
        try {
            if ([IO.Path]::GetFullPath($token).Equals($CanonicalServerPath, [StringComparison]::OrdinalIgnoreCase)) {
                return $true
            }
        } catch {}
    }
    return $false
}

function Get-F2AMatchingTrayProcesses([string]$CanonicalTrayPath) {
    return @(Get-CimInstance Win32_Process -Filter "Name = 'F2A.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $exe = $_.ExecutablePath
        if ([string]::IsNullOrWhiteSpace($exe)) { return $false }
        try { [IO.Path]::GetFullPath($exe).Equals($CanonicalTrayPath, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
    } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
}

function Test-F2ASameInstallServiceOnline([string]$ExpectedInstallId, [int]$Port = 7366) {
    try {
        $info = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $Port + '/health') -TimeoutSec 1
        return $info.service -eq 'f2a-aep' -and $info.installId -eq $ExpectedInstallId
    } catch { return $false }
}

$f2aLock = New-Object System.Threading.Mutex($false, 'Local\F2A-AEP-Start')
$f2aHasLock = $false
$f2aSignal = Join-Path $f2aTarget '.f2a-update-aep'
$f2aSignalled = $false
$f2aRestartService = $false
$f2aTrayPath = [IO.Path]::GetFullPath((Join-Path $f2aTarget 'F2A.exe'))
$f2aTraySignal = Join-Path $f2aTarget '.f2a-update-tray'
$f2aTraySignalled = $false
$f2aRestartTray = $false
$f2aInstallSucceeded = $false
try {
    try { $f2aHasLock = $f2aLock.WaitOne(60000) }
    catch [System.Threading.AbandonedMutexException] { $f2aHasLock = $true }
    if (-not $f2aHasLock) { throw 'F2A is already installing or starting. Try again.' }
    if (Test-Path -LiteralPath (Join-Path $f2aTarget '.git')) { throw 'Choose a CEP install directory for the F2A package.' }

    # Fallback for upgrades launched by older update-f2a.ps1 (whose literal regex missed 8.3 short paths
    # or forward slashes) and manual overwrite installs via install.cmd: drain and stop any lingering
    # aep-server.cjs for this install before synchronizing files, then restart it in finally.
    $f2aServerPath = [IO.Path]::GetFullPath((Join-Path $f2aTarget 'scripts\aep-server.cjs'))
    $f2aInstallId = Get-F2AInstallId $f2aTarget
    $f2aRunningServices = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object {
        Test-F2AServerCommandLine $_.CommandLine $f2aServerPath
    } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
    $f2aMatchedByHealth = (-not $f2aRunningServices.Count) -and (Test-F2ASameInstallServiceOnline $f2aInstallId)
    if ($f2aRunningServices.Count -or $f2aMatchedByHealth) {
        [void](New-Item -ItemType Directory -Path $f2aTarget -Force)
        [IO.File]::WriteAllText($f2aSignal, [guid]::NewGuid().ToString('N'))
        $f2aSignalled = $true
        foreach ($f2aService in $f2aRunningServices) {
            if (-not $f2aService.WaitForExit(60000)) { throw 'Finish the AEP export and retry the update.' }
        }
        if ($f2aMatchedByHealth) {
            $f2aDeadline = [DateTime]::UtcNow.AddSeconds(60)
            while (Test-F2ASameInstallServiceOnline $f2aInstallId) {
                if ([DateTime]::UtcNow -ge $f2aDeadline) { throw 'Finish the AEP export and retry the update.' }
                Start-Sleep -Milliseconds 250
            }
        }
        if (Test-Path -LiteralPath $f2aSignal) {
            [IO.File]::Delete($f2aSignal)
            $f2aSignalled = $false
        }
        $f2aRestartService = $true
    }

    $f2aRunningTrays = Get-F2AMatchingTrayProcesses $f2aTrayPath
    if ($f2aRunningTrays.Count) {
        [void](New-Item -ItemType Directory -Path $f2aTarget -Force)
        [IO.File]::WriteAllText($f2aTraySignal, [guid]::NewGuid().ToString('N'))
        $f2aTraySignalled = $true
        foreach ($f2aTrayProc in $f2aRunningTrays) {
            if (-not $f2aTrayProc.WaitForExit(15000)) {
                try { Stop-Process -Id $f2aTrayProc.Id -Force -ErrorAction SilentlyContinue } catch {}
                try { [void]$f2aTrayProc.WaitForExit(5000) } catch {}
            }
        }
        if (Test-Path -LiteralPath $f2aTraySignal) {
            [IO.File]::Delete($f2aTraySignal)
            $f2aTraySignalled = $false
        }
        $f2aRestartTray = $true
    }

    $f2aVenv = Join-Path $f2aTarget '.venv-aep\Scripts\python.exe'
    [void](New-Item -ItemType Directory -Path $f2aTarget -Force)
    if (-not (Test-Path -LiteralPath $f2aVenv)) {
        & $f2aPython -m venv (Join-Path $f2aTarget '.venv-aep')
        if ($LASTEXITCODE -ne 0) { throw 'Cannot create the F2A Python environment.' }
    }

    $f2aRequirements = Join-Path $PSScriptRoot 'aep\requirements.txt'
    $f2aOldRequirements = Join-Path $f2aTarget 'scripts\aep\requirements.txt'
    $f2aInstalledDeps = $false
    $f2aUnchangedDeps = $Update -and (Test-Path -LiteralPath $f2aOldRequirements) -and
        ([IO.File]::ReadAllText($f2aRequirements) -ceq [IO.File]::ReadAllText($f2aOldRequirements))
    if ($f2aUnchangedDeps) {
        & $f2aVenv -c 'import py_aep,tkinter,uharfbuzz'
        $f2aInstalledDeps = $LASTEXITCODE -eq 0
    }
    try {
        if (-not $f2aInstalledDeps) {
            & $f2aVenv -m pip install --disable-pip-version-check -r $f2aRequirements
            if ($LASTEXITCODE -ne 0) { throw 'Cannot install AEP dependencies. Check the network and try again.' }
            & $f2aVenv -c 'import py_aep,tkinter,uharfbuzz'
            if ($LASTEXITCODE -ne 0) { throw 'The AEP Python dependencies are incomplete.' }
        }
        # Finish optional component updates before recording the new main package version.
        & (Join-Path $PSScriptRoot 'install-photoshop.ps1') -Update:$Update -Prompt:$PromptForPhotoshop
        $f2aArgs = @((Join-Path $PSScriptRoot 'install-files.cjs'), $f2aTarget)
        if ($SkillDirectory) { $f2aArgs += $SkillDirectory }
        & $f2aNode @f2aArgs
        if ($LASTEXITCODE -ne 0) { throw 'Cannot synchronize F2A files.' }
    } catch {
        if ($Update -and -not $f2aUnchangedDeps -and (Test-Path -LiteralPath $f2aOldRequirements)) {
            & $f2aVenv -m pip install --disable-pip-version-check -r $f2aOldRequirements
        }
        throw
    }

    # Pulling an update already installs the native Figma 调色 effect into every AE CC 2019+
    # install. The panel retries later if this copy had no permission.
    $f2aGradePlugin = Join-Path (Split-Path -Parent $PSScriptRoot) 'ae-plugins\FigmaImageGrade.aex'
    if (Test-Path -LiteralPath $f2aGradePlugin) {
        try { & (Join-Path $PSScriptRoot 'install-ae-plugins.ps1') -AexPath $f2aGradePlugin }
        catch { Write-Warning ('Figma 调色插件安装失败：' + $_.Exception.Message) }
    }
    $f2aBlurPlugin = Join-Path (Split-Path -Parent $PSScriptRoot) 'ae-plugins\FigmaBackgroundBlur.aex'
    if (Test-Path -LiteralPath $f2aBlurPlugin) {
        & (Join-Path $PSScriptRoot 'install-ae-plugins.ps1') -AexPath $f2aBlurPlugin -MinVersion 24
    }
    $f2aQuickCompPlugin = Join-Path (Split-Path -Parent $PSScriptRoot) 'ae-plugins\QuickComp.aex'
    if (Test-Path -LiteralPath $f2aQuickCompPlugin) {
        & (Join-Path $PSScriptRoot 'install-ae-plugins.ps1') -AexPath $f2aQuickCompPlugin -MinVersion 24 -KeepStandalone
    }
    $f2aPhotoshopLayerPlugin = Join-Path (Split-Path -Parent $PSScriptRoot) 'ae-plugins\F2APhotoshopLayer.aex'
    if (Test-Path -LiteralPath $f2aPhotoshopLayerPlugin) {
        & (Join-Path $PSScriptRoot 'install-ae-plugins.ps1') -AexPath $f2aPhotoshopLayerPlugin
    }

    $f2aAutoStartScript = Join-Path $f2aTarget 'scripts\set-autostart.ps1'
    $f2aAutoStartEnabled = $false
    if (Test-Path -LiteralPath $f2aAutoStartScript -PathType Leaf) {
        try {
            $f2aAutoStartAction = if ($NoAutoStart) { 'Disable' } else { 'Sync' }
            $f2aAutoStartJson = & $f2aAutoStartScript -Action $f2aAutoStartAction -InstallDirectory $f2aTarget -NodePath $f2aNode -Json
            if ($f2aAutoStartJson) {
                $f2aAutoStartEnabled = [bool](($f2aAutoStartJson | ConvertFrom-Json).enabled)
            }
        } catch {
            Write-Warning ('开机自启配置失败：' + $_.Exception.Message)
        }
    }

    if (-not $Update) {
        foreach ($f2aVersion in 9..12) {
            $f2aKey = 'HKCU:\Software\Adobe\CSXS.' + $f2aVersion
            [void](New-Item -Path $f2aKey -Force)
            New-ItemProperty -Path $f2aKey -Name PlayerDebugMode -Value '1' -PropertyType String -Force | Out-Null
        }
        & (Join-Path $f2aTarget 'scripts\install-aep-launcher.ps1') | Out-Null
    }
    $f2aInstallSucceeded = $true
} finally {
    if ($f2aSignalled -and (Test-Path -LiteralPath $f2aSignal)) {
        try { [IO.File]::Delete($f2aSignal) } catch {}
    }
    if ($f2aTraySignalled -and (Test-Path -LiteralPath $f2aTraySignal)) {
        try { [IO.File]::Delete($f2aTraySignal) } catch {}
    }
    if ($f2aHasLock) { $f2aLock.ReleaseMutex() }
    $f2aLock.Dispose()
    if ($f2aRestartService -and (Test-Path -LiteralPath (Join-Path $f2aTarget 'scripts\start-aep-export.ps1') -PathType Leaf)) {
        try { & (Join-Path $f2aTarget 'scripts\start-aep-export.ps1') -Background -NodePath $f2aNode -PythonPath $f2aPython | Out-Null }
        catch { Write-Warning 'Reopen F2A to start the AEP export service.' }
    }
    $f2aSkipResidentTray = ($env:F2A_NO_TRAY_LAUNCH -eq '1') -or (-not [string]::IsNullOrWhiteSpace($env:F2A_AUTOSTART_REG_ROOT))
    $f2aOuterTrayManaged = Test-Path -LiteralPath $f2aTraySignal
    $f2aShouldLaunchTray = $f2aRestartTray -or ($f2aInstallSucceeded -and (-not $f2aSkipResidentTray) -and (-not $f2aOuterTrayManaged) -and ((-not $Update -and -not $NoAutoStart) -or ($Update -and $f2aAutoStartEnabled)))
    if ($f2aShouldLaunchTray -and (Test-Path -LiteralPath $f2aTrayPath -PathType Leaf)) {
        try {
            $f2aTrayArg = if ($Update) { '--updated' } else { '--autostart' }
            Start-Process -FilePath $f2aTrayPath -ArgumentList $f2aTrayArg -WorkingDirectory $f2aTarget
        } catch {}
    }
}

if ($Update) { return }

$f2aManifest = Get-Content -LiteralPath (Join-Path $f2aTarget 'package-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host ''
Write-Host ("F2A v$($f2aManifest.version) 安装成功")
Write-Host 'AE 扩展已安装'
Write-Host "  $f2aTarget"
Write-Host 'AEP 导出已就绪'
if ($f2aAutoStartEnabled) {
    Write-Host '导出服务已设为开机自启（可在右下角 F2A 图标或 AE 面板右上角设置中关闭）'
} else {
    Write-Host '导出服务未设为开机自启（可在右下角 F2A 图标或 AE 面板右上角设置中开启）'
}
if ($f2aManifest.skillDirectories.Count) {
    Write-Host ("Skill 已同步到 $($f2aManifest.skillDirectories.Count) 个目录")
    foreach ($directory in $f2aManifest.skillDirectories) { Write-Host "  $directory" }
} else {
    Write-Host 'Skill 同步目录 0 个，可用 -SkillDirectory 指定目录。'
}
Write-Host ''
Write-Host '重启 AE，从「窗口 → 扩展 → F2A」打开面板。'
Write-Host '首次使用时，在 Figma 中导入以下 manifest。'
Write-Host ('  ' + (Join-Path $f2aTarget 'figma-plugin\manifest.json'))

if (-not $PromptForMcp) { return }

$f2aClients = [ordered]@{}
if (Get-Command codex -ErrorAction SilentlyContinue) { $f2aClients['Codex'] = 'Codex' }
$f2aDshHome = if ($env:DSH_HOME) { $env:DSH_HOME -replace '^~(?=$|[\\/])', $env:USERPROFILE } else { Join-Path $env:USERPROFILE '.dsh' }
$f2aDshProfile = Join-Path $f2aDshHome 'profiles\desktop'
$f2aDshEditor = Join-Path $f2aDshProfile 'node_modules\dsh-skill-mcp-panel\lib\patch-editor.js'
if ((Test-Path -LiteralPath $f2aDshEditor -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $f2aDshProfile 'cordis.patch.yml') -PathType Leaf)) {
    $f2aClients['DshDesktop'] = 'DSH Desktop'
}

Write-Host ''
Write-Host 'MCP 配置（可选）'
$f2aMcpClient = 'Manual'
if ($f2aClients.Count) {
    $f2aClients['Manual'] = '手动配置'
    $f2aOptions = @($f2aClients.Keys)
    for ($index = 0; $index -lt $f2aOptions.Count; $index++) {
        Write-Host ('  [{0}] {1}' -f ($index + 1), $f2aClients[$f2aOptions[$index]])
    }
    do {
        Write-Host '输入编号，回车跳过 ' -NoNewline
        $answer = [Console]::ReadLine()
        if ([string]::IsNullOrWhiteSpace($answer)) {
            Write-Host 'MCP 已跳过，可稍后按 INSTALL.md 配置。'
            return
        }
        $number = 0
        $valid = [int]::TryParse($answer, [ref]$number) -and $number -ge 1 -and $number -le $f2aOptions.Count
        if (-not $valid) { Write-Host '请输入列表中的编号。' }
    } until ($valid)
    $f2aMcpClient = $f2aOptions[$number - 1]
}

if ($f2aMcpClient -ne 'Manual') {
    try {
        & (Join-Path $f2aTarget 'scripts\install-mcp.ps1') -Client $f2aMcpClient | Out-Null
        Write-Host ("MCP 已配置到 $($f2aClients[$f2aMcpClient])。重启客户端后使用 f2a。")
        return
    } catch {
        Write-Warning ('MCP 配置失败。' + $_.Exception.Message)
    }
}

Write-Host '在客户端添加 stdio 服务'
Write-Host '  名称      f2a'
Write-Host "  command   $f2aNode"
Write-Host ('  args      ' + (Join-Path $f2aTarget 'mcp\server.cjs'))
