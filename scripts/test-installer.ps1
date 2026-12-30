# Installs Leve silently, checks signatures and startup, then uninstalls it.
# For CI runners only: it deletes Leve's recovery data.
param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$ExpectedSigner,
    [switch]$RequireTrusted
)
$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:LOCALAPPDATA 'Leve'
$app = Join-Path $directory 'leve-editor.exe'
$uninstaller = Join-Path $directory 'uninstall.exe'
if (-not $env:CI) { throw 'This script deletes Leve recovery data. Run it on a CI runner.' }
if (Test-Path $directory) { throw "Leve is already installed in $directory." }

function Assert-Signature([string]$Path) {
    if (-not $ExpectedSigner) { return }
    $signature = Get-AuthenticodeSignature $Path
    $subject = $signature.SignerCertificate.Subject
    Write-Host "$Path : $($signature.Status), $subject"
    if ($subject -notlike "*$ExpectedSigner*") { throw "$Path is not signed by $ExpectedSigner." }
    if ($signature.Status -eq 'HashMismatch') { throw "$Path changed after it was signed." }
    if ($RequireTrusted -and $signature.Status -ne 'Valid') { throw "$Path has no trusted signature: $($signature.Status)" }
}

function Wait-Title([System.Diagnostics.Process]$Process, [string]$Title) {
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline) {
        $Process.Refresh()
        if ($Process.HasExited) { throw "Leve closed with code $($Process.ExitCode) before showing '$Title'." }
        if ($Process.MainWindowTitle -eq $Title) { Write-Host "Found window: $Title"; return }
        Start-Sleep -Milliseconds 500
    }
    throw "Leve did not show '$Title'. Last title: '$($Process.MainWindowTitle)'"
}

Assert-Signature $Installer
$setup = Start-Process $Installer '/S' -PassThru -Wait
if ($setup.ExitCode -ne 0) { throw "The installer failed with code $($setup.ExitCode)." }
Assert-Signature $app
Assert-Signature $uninstaller

$process = Start-Process $app -PassThru
try {
    Wait-Title $process ("Leve " + [char]0x2014 + " Editor")
    Start-Sleep -Seconds 5
    if ($process.HasExited) { throw 'Leve closed right after starting.' }
} finally { if (-not $process.HasExited) { $process.Kill($true); $process.WaitForExit() } }

# A startup failure must show an error window instead of closing silently.
# Leve cannot create its data folder while a junction to a missing folder has the same name.
$data = Join-Path $env:LOCALAPPDATA 'dev.leve.editor'
$missing = Join-Path $env:TEMP 'leve-missing-data'
$deadline = (Get-Date).AddSeconds(30)
while (Test-Path $data) {
    # WebView2 can hold files for a moment after Leve closes.
    try { Remove-Item $data -Recurse -Force }
    catch { if ((Get-Date) -gt $deadline) { throw }; Start-Sleep -Seconds 1 }
}
New-Item $missing -ItemType Directory | Out-Null
New-Item $data -ItemType Junction -Value $missing | Out-Null
Remove-Item $missing
$process = Start-Process $app -PassThru
try { Wait-Title $process 'Leve needs to close' }
finally {
    if (-not $process.HasExited) { $process.Kill($true); $process.WaitForExit() }
    [System.IO.Directory]::Delete($data)
}

Start-Process $uninstaller '/S' -Wait
$deadline = (Get-Date).AddSeconds(30)
while ((Test-Path $app) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
if (Test-Path $app) { throw 'The uninstaller left leve-editor.exe behind.' }
Write-Host 'Install, startup, startup error, and uninstall checks passed.'
