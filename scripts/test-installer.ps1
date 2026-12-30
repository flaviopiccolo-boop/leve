# Installs Leve silently, checks signatures and startup, then uninstalls it. Intended for CI runners.
param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$ExpectedSigner,
    [switch]$RequireTrusted
)
$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:LOCALAPPDATA 'Leve'
$app = Join-Path $directory 'leve-editor.exe'
$uninstaller = Join-Path $directory 'uninstall.exe'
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
# WebView2 cannot create its data folder below a file.
$blocker = New-TemporaryFile
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $blocker.FullName 'data'
$process = Start-Process $app -PassThru
try { Wait-Title $process 'Leve needs to close' }
finally {
    Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER
    if (-not $process.HasExited) { $process.Kill($true); $process.WaitForExit() }
    Remove-Item $blocker
}

Start-Process $uninstaller '/S' -Wait
$deadline = (Get-Date).AddSeconds(30)
while ((Test-Path $app) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
if (Test-Path $app) { throw 'The uninstaller left leve-editor.exe behind.' }
Write-Host 'Install, startup, startup error, and uninstall checks passed.'
