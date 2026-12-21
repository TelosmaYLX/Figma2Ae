#Requires -Version 5.1
# Manage Windows per-user logon auto-start for the F2A local export service.
param(
    [ValidateSet('Status', 'Enable', 'Disable', 'Sync')][string]$Action = 'Status',
    [string]$InstallDirectory = (Split-Path -Parent $PSScriptRoot),
    [string]$NodePath,
    [switch]$AllowWorkspace,
    [switch]$Json
)

$ErrorActionPreference = 'Stop'
if ([Console]::IsOutputRedirected) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
}

$valueName = 'F2AExportService'
$prefName = 'AutoStart'

# Allow tests to isolate all registry reads/writes under a disposable HKCU root.
$regRootOverride = $env:F2A_AUTOSTART_REG_ROOT
if (-not [string]::IsNullOrWhiteSpace($regRootOverride)) {
    $trimmedRoot = $regRootOverride.TrimEnd('\')
    if ($trimmedRoot -notmatch '^HKCU:\\') {
        throw 'F2A_AUTOSTART_REG_ROOT must be under HKCU:\'
    }
    $runKeyPath = $trimmedRoot + '\Run'
    $approvedKeyPath = $trimmedRoot + '\StartupApproved\Run'
    $prefKeyPath = $trimmedRoot + '\Prefs'
} else {
    $runKeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $approvedKeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
    $prefKeyPath = 'HKCU:\Software\F2A'
}

$target = [IO.Path]::GetFullPath($InstallDirectory)
$isWorkspace = Test-Path -LiteralPath (Join-Path $target '.git')

function Get-RegistryValue([string]$KeyPath, [string]$Name) {
    if (-not (Test-Path -LiteralPath $KeyPath)) { return $null }
    try {
        $item = Get-ItemProperty -LiteralPath $KeyPath -Name $Name -ErrorAction Stop
        return $item.$Name
    } catch {
        return $null
    }
}

function Remove-RegistryValue([string]$KeyPath, [string]$Name) {
    if (-not (Test-Path -LiteralPath $KeyPath)) { return }
    try {
        Remove-ItemProperty -LiteralPath $KeyPath -Name $Name -ErrorAction Stop
    } catch {
        # Value already absent.
    }
}

function Test-TaskManagerDisabled() {
    $bytes = Get-RegistryValue $approvedKeyPath $valueName
    if ($null -eq $bytes) { return $false }
    $arr = @($bytes)
    if ($arr.Count -ge 1) {
        try {
            # Windows StartupApproved uses even low bits (0x02/0x06) for enabled and odd (0x03/0x07) for disabled.
            return (([int]$arr[0] -band 1) -eq 1)
        } catch {
            return $false
        }
    }
    return $false
}

function Resolve-PythonW([string]$Root) {
    $candidates = @(
        (Join-Path $Root 'runtime\python\pythonw.exe'),
        (Join-Path $Root '.venv-aep\Scripts\pythonw.exe')
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
    $cmd = Get-Command pythonw -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) { return $cmd.Source }
    throw '未找到 pythonw.exe，请先完成 F2A 依赖安装。'
}

function Resolve-NodeExe([string]$Root, [string]$ExplicitNode) {
    if (-not [string]::IsNullOrWhiteSpace($ExplicitNode) -and (Test-Path -LiteralPath $ExplicitNode -PathType Leaf)) {
        return [IO.Path]::GetFullPath($ExplicitNode)
    }
    $bundled = Join-Path $Root 'runtime\node\node.exe'
    if (Test-Path -LiteralPath $bundled -PathType Leaf) { return $bundled }
    $cmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) { return $cmd.Source }
    return $null
}

function Build-RunCommand([string]$Root, [string]$ExplicitNode) {
    $tray = Join-Path $Root 'F2A-Tray.exe'
    if (Test-Path -LiteralPath $tray -PathType Leaf) {
        return '"' + $tray + '" --autostart'
    }
    $launcher = Join-Path $Root 'scripts\autostart-aep.pyw'
    if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
        throw ('未找到开机自启脚本：' + $launcher)
    }
    $pythonw = Resolve-PythonW $Root
    $node = Resolve-NodeExe $Root $ExplicitNode
    $cmd = '"' + $pythonw + '" "' + $launcher + '"'
    if ($node) {
        $cmd += ' --node "' + $node + '"'
    }
    return $cmd
}

function Get-CurrentStatus() {
    $runCommand = Get-RegistryValue $runKeyPath $valueName
    $prefRaw = Get-RegistryValue $prefKeyPath $prefName
    $prefState = 'unset'
    if ($null -ne $prefRaw) {
        if ([int]$prefRaw -eq 0) { $prefState = 'disabled' } else { $prefState = 'enabled' }
    }
    $disabledByTm = Test-TaskManagerDisabled
    $registered = -not [string]::IsNullOrWhiteSpace([string]$runCommand)
    $enabled = $registered -and (-not $disabledByTm)
    return [ordered]@{
        enabled = $enabled
        registered = $registered
        disabledByTaskManager = $disabledByTm
        preference = $prefState
        isWorkspace = $isWorkspace
        command = if ($registered) { [string]$runCommand } else { $null }
    }
}

function Set-Preference([int]$Value) {
    [void](New-Item -Path $prefKeyPath -Force)
    New-ItemProperty -Path $prefKeyPath -Name $prefName -Value $Value -PropertyType DWord -Force | Out-Null
}

function Write-RunEntry([string]$Command, [switch]$ClearTaskManagerDisable) {
    [void](New-Item -Path $runKeyPath -Force)
    New-ItemProperty -Path $runKeyPath -Name $valueName -Value $Command -PropertyType String -Force | Out-Null
    if ($ClearTaskManagerDisable) {
        Remove-RegistryValue $approvedKeyPath $valueName
    }
}

function Clear-RunEntry() {
    Remove-RegistryValue $runKeyPath $valueName
    Remove-RegistryValue $approvedKeyPath $valueName
}

switch ($Action) {
    'Status' {
        $status = Get-CurrentStatus
    }
    'Enable' {
        if ($isWorkspace -and -not $AllowWorkspace) {
            throw '源码开发版不自动注册开机自启，请使用正式安装版。'
        }
        $command = Build-RunCommand $target $NodePath
        Set-Preference 1
        Write-RunEntry $command -ClearTaskManagerDisable
        $status = Get-CurrentStatus
    }
    'Disable' {
        if ($isWorkspace -and -not $AllowWorkspace) {
            throw '源码开发版不修改开机自启，请使用正式安装版。'
        }
        Set-Preference 0
        Clear-RunEntry
        $status = Get-CurrentStatus
    }
    'Sync' {
        $current = Get-CurrentStatus
        if ($isWorkspace -and -not $AllowWorkspace) {
            $status = $current
        } elseif ($current.preference -eq 'disabled') {
            # Respect explicit user opt-out across updates and panel reloads.
            if ($current.registered) { Clear-RunEntry }
            $status = Get-CurrentStatus
        } else {
            # Default enabled for fresh installs, upgrades from older versions, and active preference.
            $command = Build-RunCommand $target $NodePath
            if ($current.preference -eq 'unset') {
                Set-Preference 1
                Write-RunEntry $command -ClearTaskManagerDisable
            } else {
                # Keep Task Manager disable intact if the user disabled it there; only refresh the target path.
                Write-RunEntry $command
            }
            $status = Get-CurrentStatus
        }
    }
}

if ($Json) {
    $status | ConvertTo-Json -Compress
} else {
    if ($status.enabled) {
        Write-Output 'F2A export service auto-start: enabled'
    } elseif ($status.disabledByTaskManager) {
        Write-Output 'F2A export service auto-start: disabled in Task Manager'
    } else {
        Write-Output 'F2A export service auto-start: disabled'
    }
}
