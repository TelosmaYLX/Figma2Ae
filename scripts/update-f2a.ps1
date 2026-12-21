#Requires -Version 5.1
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][string]$Sha256,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$InstallDirectory,
    [switch]$Elevated,
    [switch]$CleanupArchiveParent,
    [string]$StatusFile
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding -ArgumentList $false

function Write-UpdateStatus([string]$State, [string]$Message = $null) {
    if ([string]::IsNullOrWhiteSpace($StatusFile)) { return }
    $temp = $null
    try {
        $parent = Split-Path -Parent $StatusFile
        if ($parent) { [void](New-Item -ItemType Directory -Path $parent -Force) }
        $payload = [ordered]@{
            state = $State
            version = $Version
            error = $Message
            updatedAt = [DateTime]::UtcNow.ToString('o')
        }
        $json = $payload | ConvertTo-Json -Compress
        $temp = $StatusFile + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
        [IO.File]::WriteAllText($temp, $json, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
        for ($attempt = 0; $attempt -lt 8; $attempt++) {
            try {
                [IO.File]::Copy($temp, $StatusFile, $true)
                return
            } catch {
                if ($attempt -eq 7) { throw }
                Start-Sleep -Milliseconds 100
            }
        }
    } catch {
    } finally {
        if ($temp -and (Test-Path -LiteralPath $temp)) {
            try { [IO.File]::Delete($temp) } catch {}
        }
    }
}

function Get-InstallId([string]$Directory) {
    $canonical = [IO.Path]::GetFullPath($Directory).TrimEnd('\', '/').ToLowerInvariant()
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($canonical)
        return ([BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()).Substring(0, 16)
    } finally {
        $sha.Dispose()
    }
}

function Test-MatchesServerCommandLine([string]$CommandLine, [string]$CanonicalServerPath) {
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

function Get-MatchingTrayProcesses([string]$CanonicalTrayPath) {
    return @(Get-CimInstance Win32_Process -Filter "Name = 'F2A-Tray.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $exe = $_.ExecutablePath
        if ([string]::IsNullOrWhiteSpace($exe)) { return $false }
        try { [IO.Path]::GetFullPath($exe).Equals($CanonicalTrayPath, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
    } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
}

function Test-SameInstallServiceOnline([string]$ExpectedInstallId, [int]$Port = 7366) {
    try {
        $info = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $Port + '/health') -TimeoutSec 1
        return $info.service -eq 'f2a-aep' -and $info.installId -eq $ExpectedInstallId
    } catch { return $false }
}

$target = [IO.Path]::GetFullPath($InstallDirectory)
$stagingParent = [IO.Path]::GetFullPath((Split-Path -Parent $Archive))
$delegatedToElevated = $false

try {
    Write-UpdateStatus 'installing'
    $installedFile = Join-Path $target 'package-manifest.json'
    $installed = Get-Content -LiteralPath $installedFile -Raw | ConvertFrom-Json
    if ($installed.name -ne 'F2A-Windows-x64' -or [version]$installed.version -ge [version]$Version) {
        throw 'The installed F2A version has already changed. Reopen the panel.'
    }
    $algorithm = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Archive)
    try {
        $actualHash = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '')
        if ($actualHash -ne $Sha256) { throw 'F2A update archive checksum does not match.' }
    } finally {
        $stream.Dispose()
        $algorithm.Dispose()
    }

    $probe = Join-Path $target ('.f2a-write-' + [guid]::NewGuid().ToString('N'))
    try {
        [IO.File]::WriteAllText($probe, '')
        [IO.File]::Delete($probe)
    } catch [UnauthorizedAccessException] {
        if ($Elevated) { throw }
        $powershell = Join-Path $PSHOME 'powershell.exe'
        $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath +
            '" -Archive "' + $Archive + '" -Sha256 "' + $Sha256 + '" -Version "' + $Version +
            '" -InstallDirectory "' + $target + '" -Elevated'
        if ($CleanupArchiveParent) { $arguments += ' -CleanupArchiveParent' }
        if (-not [string]::IsNullOrWhiteSpace($StatusFile)) { $arguments += ' -StatusFile "' + $StatusFile + '"' }
        $child = Start-Process -FilePath $powershell -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
        $delegatedToElevated = $true
        if ($child.ExitCode -ne 0) {
            $childRecordedTerminal = $false
            if (-not [string]::IsNullOrWhiteSpace($StatusFile) -and (Test-Path -LiteralPath $StatusFile)) {
                try {
                    $recorded = Get-Content -LiteralPath $StatusFile -Raw | ConvertFrom-Json
                    if ($recorded.state -eq 'failed' -or $recorded.state -eq 'completed') { $childRecordedTerminal = $true }
                } catch {}
            }
            if (-not $childRecordedTerminal) {
                Write-UpdateStatus 'failed' 'F2A update failed in the administrator installer.'
            }
            throw 'F2A update failed in the administrator installer.'
        }
        return
    }

    $stage = Join-Path $stagingParent ('stage-' + [guid]::NewGuid().ToString('N'))
    $signal = Join-Path $target '.f2a-update-aep'
    $traySignal = Join-Path $target '.f2a-update-tray'
    $trayPath = [IO.Path]::GetFullPath((Join-Path $target 'F2A-Tray.exe'))
    $launcherLock = New-Object System.Threading.Mutex($false, 'Local\F2A-AEP-Start')
    $hasLock = $false
    $signalled = $false
    $traySignalled = $false
    $restart = $false
    $restartTray = $false
    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($Archive, $stage)
        $source = Join-Path $stage 'F2A-Windows-x64'
        $incoming = Get-Content -LiteralPath (Join-Path $source 'package-manifest.json') -Raw | ConvertFrom-Json
        if ($incoming.name -ne $installed.name -or $incoming.version -ne $Version) {
            throw 'F2A package version does not match the release.'
        }
        $hasLock = $launcherLock.WaitOne(60000)
        if (-not $hasLock) { throw 'F2A export service is starting. Try the update again.' }
        $current = Get-Content -LiteralPath $installedFile -Raw | ConvertFrom-Json
        if ([version]$current.version -ge [version]$Version) {
            Write-UpdateStatus 'completed'
            return
        }
        $serverPath = [IO.Path]::GetFullPath((Join-Path $target 'scripts\aep-server.cjs'))
        $targetInstallId = Get-InstallId $target
        $services = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
            Test-MatchesServerCommandLine $_.CommandLine $serverPath
        } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
        $matchedByHealth = (-not $services.Count) -and (Test-SameInstallServiceOnline $targetInstallId)
        if ($services.Count -or $matchedByHealth) {
            [IO.File]::WriteAllText($signal, [guid]::NewGuid().ToString('N'))
            $signalled = $true
            foreach ($service in $services) {
                if (-not $service.WaitForExit(60000)) { throw 'Finish the AEP export and retry the update.' }
            }
            if ($matchedByHealth) {
                $deadline = [DateTime]::UtcNow.AddSeconds(60)
                while (Test-SameInstallServiceOnline $targetInstallId) {
                    if ([DateTime]::UtcNow -ge $deadline) { throw 'Finish the AEP export and retry the update.' }
                    Start-Sleep -Milliseconds 250
                }
            }
            $restart = $true
        }
        $trays = Get-MatchingTrayProcesses $trayPath
        if ($trays.Count) {
            [IO.File]::WriteAllText($traySignal, [guid]::NewGuid().ToString('N'))
            $traySignalled = $true
            foreach ($trayProc in $trays) {
                if (-not $trayProc.WaitForExit(15000)) {
                    try { Stop-Process -Id $trayProc.Id -Force -ErrorAction SilentlyContinue } catch {}
                    try { [void]$trayProc.WaitForExit(5000) } catch {}
                }
            }
            $restartTray = $true
        }
        & (Join-Path $source 'scripts\install-f2a.ps1') -InstallDirectory $target -Update
        Write-UpdateStatus 'completed'
    } finally {
        if ($signalled -and (Test-Path -LiteralPath $signal)) { [IO.File]::Delete($signal) }
        if ($traySignalled -and (Test-Path -LiteralPath $traySignal)) { [IO.File]::Delete($traySignal) }
        if ($hasLock) { $launcherLock.ReleaseMutex() }
        $launcherLock.Dispose()
        if ((Split-Path -Parent $stage) -eq $stagingParent -and (Test-Path -LiteralPath $stage)) {
            Remove-Item -LiteralPath $stage -Recurse -Force
        }
        if ($restart) {
            try { & (Join-Path $target 'scripts\start-aep-export.ps1') -Background }
            catch { Write-Warning 'Reopen F2A to start the AEP export service.' }
        }
        if ($restartTray -and (Test-Path -LiteralPath $trayPath -PathType Leaf)) {
            try { Start-Process -FilePath $trayPath -ArgumentList '--updated' -WorkingDirectory $target }
            catch {}
        }
    }
} catch {
    if (-not $delegatedToElevated) {
        Write-UpdateStatus 'failed' $_.Exception.Message
    }
    throw
} finally {
    if ($CleanupArchiveParent -and (-not $delegatedToElevated) -and (Test-Path -LiteralPath $stagingParent)) {
        try {
            $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
            if ([IO.Path]::GetFullPath((Split-Path -Parent $stagingParent)).TrimEnd('\').Equals($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
                Remove-Item -LiteralPath $stagingParent -Recurse -Force -ErrorAction SilentlyContinue
            }
        } catch {}
    }
}
