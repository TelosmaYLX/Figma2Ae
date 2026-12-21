param(
    [switch]$Background,
    [switch]$Restart,
    [string]$NodePath = 'node',
    [string]$PythonPath = 'python'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
function Test-AepService([int]$Port = 7366) {
    try {
        $info = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $Port + '/health') -TimeoutSec 1
        return $info.service -eq 'f2a-aep' -and $info.version -eq 3
    } catch { return $false }
}

function Test-WritableDirectory([string]$Directory) {
    try {
        [void](New-Item -ItemType Directory -Path $Directory -Force)
        $probe = Join-Path $Directory ('.f2a-write-' + [guid]::NewGuid().ToString('N'))
        [IO.File]::WriteAllText($probe, '')
        [IO.File]::Delete($probe)
        return $true
    } catch { return $false }
}

function Resolve-AepLogRoot([string]$Root) {
    $candidates = @((Join-Path $Root 'artifacts\aep-service'))
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates += (Join-Path $env:LOCALAPPDATA 'F2A\logs')
    }
    $candidates += (Join-Path ([IO.Path]::GetTempPath()) 'F2A\logs')
    foreach ($candidate in $candidates) {
        if (Test-WritableDirectory $candidate) { return $candidate }
    }
    return [IO.Path]::GetTempPath()
}

function Remove-OldAepLogs([string]$LogRoot, [int]$Port, [int]$KeepRuns = 10) {
    if ($KeepRuns -lt 1) { return }
    $prefix = 'service-' + $Port + '-'
    $runs = @{}
    foreach ($file in (Get-ChildItem -LiteralPath $LogRoot -File -Filter ($prefix + '*.log') -ErrorAction SilentlyContinue)) {
        if ($file.Name -match '^(.+)\.(out|err)\.log$') {
            $runId = $Matches[1]
            if (-not $runs.ContainsKey($runId)) {
                $runs[$runId] = [pscustomobject]@{ Time = $file.LastWriteTimeUtc; Files = New-Object System.Collections.Generic.List[string] }
            }
            if ($file.LastWriteTimeUtc -gt $runs[$runId].Time) { $runs[$runId].Time = $file.LastWriteTimeUtc }
            $runs[$runId].Files.Add($file.FullName)
        }
    }
    $keepExisting = [Math]::Max(0, $KeepRuns - 1)
    $stale = @($runs.Values | Sort-Object -Property Time -Descending | Select-Object -Skip $keepExisting)
    foreach ($entry in $stale) {
        foreach ($path in $entry.Files) {
            try { [IO.File]::Delete($path) } catch {}
        }
    }
}

if (-not $Restart -and (Test-AepService)) { Write-Output 'AEP export service is running.'; return }
# Several plugin windows can request the same local service at once.
$aepStartLock = New-Object System.Threading.Mutex($false, 'Local\F2A-AEP-Start')
$aepHasLock = $false
try {
    $aepHasLock = $aepStartLock.WaitOne(60000)
    if (-not $aepHasLock) { throw 'AEP service startup timed out' }
    if (-not $Restart -and (Test-AepService)) { Write-Output 'AEP export service is running.'; return }
    $aepPython = Join-Path $projectRoot 'runtime\python\python.exe'
    if (Test-Path -LiteralPath $aepPython) {
        & $aepPython -c 'import py_aep, tkinter'
        if ($LASTEXITCODE -ne 0) { throw 'Bundled AEP runtime is incomplete. Reinstall the component.' }
    } else {
        $aepPython = Join-Path $projectRoot '.venv-aep\Scripts\python.exe'
        if (-not (Test-Path -LiteralPath $aepPython)) {
            & $PythonPath -m venv (Join-Path $projectRoot '.venv-aep')
            if ($LASTEXITCODE -ne 0) { throw '创建 Python 环境失败' }
        }
        & $aepPython -c "import importlib.util, importlib.metadata, sys; sys.exit(0 if importlib.util.find_spec('py_aep') and importlib.metadata.version('py-aep').lstrip('v') == '0.19.0' else 1)"
        if ($LASTEXITCODE -ne 0) {
            & $aepPython -m pip install --disable-pip-version-check -r (Join-Path $PSScriptRoot 'aep\requirements.txt')
            if ($LASTEXITCODE -ne 0) { throw '安装 AEP 依赖失败' }
        }
    }
    $aepServer = Join-Path $PSScriptRoot 'aep-server.cjs'
    $aepPorts = @(7366)
    if ($Restart) {
        if ((Test-Path -LiteralPath (Join-Path $projectRoot '.git')) -and (Test-AepService 17366)) {
            $aepPorts += 17366
        }
        $runningPorts = @($aepPorts | Where-Object { Test-AepService $_ })
        if ($runningPorts.Count) {
            $signal = Join-Path $projectRoot '.f2a-update-aep'
            $wroteSignal = $false
            $fallbackNeeded = $false
            foreach ($p in $runningPorts) {
                try {
                    Invoke-RestMethod -Method Post -Uri ('http://127.0.0.1:' + $p + '/shutdown') -TimeoutSec 2 | Out-Null
                } catch {
                    $fallbackNeeded = $true
                }
            }
            if ($fallbackNeeded) {
                [IO.File]::WriteAllText($signal, [guid]::NewGuid().ToString('N'))
                $wroteSignal = $true
            }
            try {
                $deadline = [DateTime]::UtcNow.AddSeconds(60)
                do {
                    $runningPorts = @($runningPorts | Where-Object { Test-AepService $_ })
                    if (-not $runningPorts.Count) { break }
                    if ([DateTime]::UtcNow -ge $deadline) { exit 3 }
                    Start-Sleep -Milliseconds 250
                } while ($true)
            } finally {
                if ($wroteSignal -and (Test-Path -LiteralPath $signal)) { [IO.File]::Delete($signal) }
            }
        }
    }
    if ($Background -or $Restart) {
        $aepLogRoot = Resolve-AepLogRoot $projectRoot
        foreach ($port in $aepPorts) {
            Remove-OldAepLogs $aepLogRoot $port 10
            $aepRunName = 'service-' + $port + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
            $aepArguments = '"' + $aepServer + '"'
            if ($port -eq 17366) { $aepArguments += ' --workspace' }
            $aepProcess = Start-Process -FilePath $NodePath -ArgumentList $aepArguments -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $aepLogRoot ($aepRunName + '.out.log')) -RedirectStandardError (Join-Path $aepLogRoot ($aepRunName + '.err.log')) -PassThru
            $ready = $false
            for ($aepAttempt = 0; $aepAttempt -lt 30; $aepAttempt++) {
                if ($aepProcess.HasExited) { throw ('AEP service exited. See ' + $aepLogRoot + ' for details.') }
                if (Test-AepService $port) { $ready = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $ready) { throw ('AEP service startup timed out. See ' + $aepLogRoot + ' for details.') }
        }
        Write-Output 'AEP export service started.'
        return
    }
} finally {
    if ($aepHasLock) { $aepStartLock.ReleaseMutex() }
    $aepStartLock.Dispose()
}
& $NodePath $aepServer
