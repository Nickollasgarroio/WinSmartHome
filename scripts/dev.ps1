# Abre o app em modo dev (tauri dev): mudanças da interface aparecem na hora.
# Fecha antes a versão instalada, porque as duas têm o mesmo identificador e só uma roda por vez.
# Ao sair do modo dev, reabre a instalada se ela estava aberta.

$root = Split-Path $PSScriptRoot -Parent
$installed = Join-Path $env:LOCALAPPDATA 'WinSmartHome\winsmarthome.exe'
$devExe = Join-Path $root 'src-tauri\target\debug\winsmarthome.exe'
$logDir = Join-Path $root 'src-tauri\target'
$log = Join-Path $logDir 'dev-launcher.log'
$port = 1420

function Write-Log([string]$msg) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg"
    Write-Host $line
    New-Item -ItemType Directory -Force $logDir | Out-Null
    Add-Content -Path $log -Value $line -Encoding utf8
}

function Stop-Launcher([string]$msg) {
    Write-Log "ERROR: $msg"
    Start-Sleep -Seconds 20
    exit 1
}

function Get-AppProcess([string]$path) {
    Get-Process winsmarthome -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $path }
}

$Host.UI.RawUI.WindowTitle = 'WinSmartHome DEV'
Set-Location $root
Write-Log "Dev launcher started in $root"

if (Get-AppProcess $devExe) {
    Write-Log 'Dev app already running; showing its window'
    Start-Process $devExe
    exit 0
}
foreach ($tool in 'npm.cmd', 'cargo') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-Launcher "$tool not found in PATH" }
}
if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
    Stop-Launcher "Port $port is in use by another program"
}
if (-not (Test-Path 'node_modules')) {
    Write-Log 'Installing dependencies'
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { Stop-Launcher "npm ci failed with code $LASTEXITCODE" }
    Write-Log 'Dependencies installed'
}

$running = @(Get-AppProcess $installed)
foreach ($p in $running) {
    Write-Log "Closing installed app (pid $($p.Id))"
    & taskkill.exe /PID $p.Id /T /F | Out-Null
    if (-not $p.WaitForExit(10000)) { Stop-Launcher 'Installed app did not close' }
}

Write-Log 'Starting tauri dev'
& npm.cmd run tauri dev
$code = $LASTEXITCODE
Write-Log "tauri dev ended with code $code"

if ($running.Count -gt 0 -and (Test-Path $installed)) {
    Write-Log 'Reopening installed app'
    Start-Process $installed -ArgumentList '--minimized'
}
if ($code -ne 0) { Stop-Launcher "tauri dev failed with code $code (see messages above)" }
