#Requires -Version 5.1
param([string]$PackageRoot, [string]$Scratch)
$ErrorActionPreference = 'Stop'
$env:CommonProgramW6432 = $Scratch
$uxpRoot = [IO.Path]::Combine($Scratch, 'Adobe\UXP')
$plugin = Join-Path $uxpRoot 'Extensions\com.f2a.photoshop-to-ae'
$manifest = Join-Path $plugin 'manifest.json'
$classic = Join-Path $Scratch 'Adobe\CEP\extensions\com.f2a.photoshop-classic'
$classicManifest = Join-Path $classic 'CSXS\manifest.xml'
$bundled = Get-Content -Raw -Encoding UTF8 (Join-Path $PackageRoot 'photoshop\uxp\manifest.json') | ConvertFrom-Json
$setup = Join-Path $PackageRoot 'F2A-Photoshop-Setup.exe'
$type = [Reflection.Assembly]::LoadFile($setup).GetType('Setup')
$install = $type.GetMethod('Install', [Reflection.BindingFlags]'NonPublic,Static')
$installer = Join-Path $PackageRoot 'scripts\install-photoshop.ps1'
$launches = [Collections.Generic.List[string]]::new()

# Run the packaged installer with disposable UXP and CEP directories.
function Start-Process($FilePath, $ArgumentList, $Verb, $WindowStyle, [switch]$Wait, [switch]$PassThru) {
    if ($FilePath -ne $setup -or $Verb -ne 'RunAs') { throw 'Unexpected setup launch' }
    $launches.Add($ArgumentList)
    $install.Invoke($null, @($uxpRoot, ($ArgumentList -eq '--update-only')))
    return @{ ExitCode = 0 }
}
function ExpectLaunches($count) {
    if ($launches.Count -ne $count) { throw "Expected $count setup launches, got $($launches.Count)" }
}

[Console]::SetIn([IO.StringReader]::new("`n"))
& $installer -Prompt
& $installer -Update -Prompt
ExpectLaunches 0
if ((Test-Path $manifest) -or (Test-Path $classicManifest)) { throw 'Skipped install created a plugin' }

[Console]::SetIn([IO.StringReader]::new("y`n"))
& $installer -Prompt
ExpectLaunches 1
if ($launches[0] -ne '--quiet' -or !(Test-Path $manifest)) { throw 'Opt-in failed' }
$classicXml = ([xml](Get-Content -LiteralPath $classicManifest -Raw -Encoding UTF8)).ExtensionManifest
if ($classicXml.ExtensionBundleVersion -ne $bundled.version) { throw 'Classic version mismatch' }
foreach ($name in 'main.js','selection.js','blendNames.js') {
    if ((Get-FileHash (Join-Path $plugin $name)).Hash -ne (Get-FileHash (Join-Path $classic "shared\$name")).Hash) {
        throw "Classic shared script differs: $name"
    }
}
& $installer -Update
ExpectLaunches 1

foreach ($version in @('99.0.0', '1.0.0')) {
    @{id=$bundled.id; version=$version} | ConvertTo-Json | Set-Content -Encoding UTF8 $manifest
    & $installer -Update
    $actual = (Get-Content -Raw -Encoding UTF8 $manifest | ConvertFrom-Json).version
    if ($version -eq '99.0.0') {
        ExpectLaunches 1
        if ($actual -ne $version) { throw 'Downgraded plugin' }
    } else {
        ExpectLaunches 2
        if ($launches[1] -ne '--update-only' -or $actual -ne $bundled.version) { throw 'Upgrade failed' }
    }
}
Remove-Item -LiteralPath $manifest
$install.Invoke($null, @($uxpRoot, $true))
if (Test-Path $manifest) { throw 'Update reinstalled a missing plugin' }

$oldClassic = [xml](Get-Content -LiteralPath $classicManifest -Raw -Encoding UTF8)
$oldClassic.ExtensionManifest.ExtensionBundleVersion = '1.0.0'
$oldClassic.Save($classicManifest)
& $installer -Update
ExpectLaunches 3
if ((Test-Path $manifest) -or ([xml](Get-Content -LiteralPath $classicManifest -Raw)).ExtensionManifest.ExtensionBundleVersion -ne $bundled.version) {
    throw 'Classic-only update failed'
}
Remove-Item -LiteralPath $classicManifest
& $installer -Update
ExpectLaunches 3
if ((Test-Path $manifest) -or (Test-Path $classicManifest)) { throw 'Reinstalled an opted-out plugin' }

@{id=$bundled.id; version='1.0.13'} | ConvertTo-Json | Set-Content -Encoding UTF8 $manifest
& $installer -Update
ExpectLaunches 4
if (!(Test-Path $classicManifest)) { throw 'Existing UXP opt-in did not receive the first CEP panel' }
Remove-Item -LiteralPath $classicManifest
& $installer -Update
$install.Invoke($null, @($uxpRoot, $true))
ExpectLaunches 4
if (Test-Path $classicManifest) { throw 'Update reinstalled a removed classic panel' }
Write-Output 'PASS: optional Photoshop install, UXP/CEP migration, separate updates, no downgrade or reinstall'
