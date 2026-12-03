#Requires -Version 5.1
param([switch]$Update, [switch]$Prompt)

$ErrorActionPreference = 'Stop'
$commonFiles = if ($env:CommonProgramW6432) { $env:CommonProgramW6432 } else { $env:CommonProgramFiles }
$installedManifest = Join-Path $commonFiles 'Adobe\UXP\Extensions\com.f2a.photoshop-to-ae\manifest.json'
$classicManifest = Join-Path $commonFiles 'Adobe\CEP\extensions\com.f2a.photoshop-classic\CSXS\manifest.xml'
$packageRoot = Split-Path -Parent $PSScriptRoot
$mode = '--update-only'
if ((Test-Path -LiteralPath $installedManifest -PathType Leaf) -or (Test-Path -LiteralPath $classicManifest -PathType Leaf)) {
    $bundled = Get-Content -LiteralPath (Join-Path $packageRoot 'photoshop\uxp\manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $upgrade = $false
    if (Test-Path -LiteralPath $installedManifest -PathType Leaf) {
        $installed = Get-Content -LiteralPath $installedManifest -Raw -Encoding UTF8 | ConvertFrom-Json
        $upgrade = $installed.id -eq $bundled.id -and [version]$installed.version -lt [version]$bundled.version
    }
    if (Test-Path -LiteralPath $classicManifest -PathType Leaf) {
        $classic = ([xml](Get-Content -LiteralPath $classicManifest -Raw -Encoding UTF8)).ExtensionManifest
        if ($classic.ExtensionBundleId -eq 'com.f2a.photoshop-classic' -and [version]$classic.ExtensionBundleVersion -lt [version]$bundled.version) { $upgrade = $true }
    }
    if (-not $upgrade) { return }
} else {
    if ($Update -or -not $Prompt) { return }
    Write-Host '安装 Photoshop 扩展？[y/N] ' -NoNewline
    if ([Console]::ReadLine() -notin @('y', 'yes')) { return }
    $mode = '--quiet'
}

$setup = Join-Path $packageRoot 'F2A-Photoshop-Setup.exe'
$process = Start-Process -FilePath $setup -ArgumentList $mode -Verb RunAs -WindowStyle Hidden -Wait -PassThru
if ($process.ExitCode -ne 0) { throw 'Photoshop 扩展安装失败，请关闭 Photoshop 后重试。' }
Write-Host 'Photoshop 扩展已就绪。重新打开 Photoshop 后生效。'
