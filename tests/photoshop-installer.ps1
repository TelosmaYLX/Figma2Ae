#Requires -Version 5.1
param([string]$PackageRoot, [string]$Scratch)
$ErrorActionPreference = 'Stop'
$env:CommonProgramW6432 = $Scratch
$uxpRoot = [IO.Path]::Combine($Scratch, 'Adobe\UXP')
$plugin = Join-Path $uxpRoot 'Extensions\com.f2a.photoshop-to-ae'
$manifest = Join-Path $plugin 'manifest.json'
$bundled = Get-Content -Raw -Encoding UTF8 (Join-Path $PackageRoot 'photoshop\uxp\manifest.json') | ConvertFrom-Json
$setup = Join-Path $PackageRoot 'F2A-Photoshop-Setup.exe'
$type = [Reflection.Assembly]::LoadFile($setup).GetType('Setup')
$install = $type.GetMethod('Install', [Reflection.BindingFlags]'NonPublic,Static')
$installer = Join-Path $PackageRoot 'scripts\install-photoshop.ps1'
$launches = [Collections.Generic.List[string]]::new()

# Run the packaged executable's install routine with a disposable UXP directory instead of UAC.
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
if (Test-Path $manifest) { throw 'Skipped install created a plugin' }

[Console]::SetIn([IO.StringReader]::new("y`n"))
& $installer -Prompt
ExpectLaunches 1
if ($launches[0] -ne '--quiet' -or !(Test-Path $manifest)) { throw 'Opt-in failed' }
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
Write-Output 'PASS: optional Photoshop install, skipped, older, same, newer, removed'
