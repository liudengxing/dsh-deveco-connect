# Start the opencode-deveco proxy as a hidden background process on Windows.
#
# By default the proxy runs under its supervisor (dist/daemon.js), so a crash
# is restarted automatically; -NoWatchdog runs dist/proxy.js directly (the same
# as `npm run start:proxy`).
#
# Usage (from the project root, or pass the entry path):
#   powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1 -NoWatchdog
#   powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1 -EntryJs dist\proxy.js
#
# The process runs with no visible window (WindowStyle Hidden). Logs go to
# proxy.log in the project root (or -LogFile). Stop it with stop-windows.ps1,
# which kills the supervisor first — killing only the proxy would have the
# supervisor restart it.

param(
  [string]$EntryJs = "",
  [string]$LogFile = "proxy.log",
  [int]$Port = 17128,
  [switch]$NoWatchdog,
  [string]$NodeExe = ""
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir

if (-not $EntryJs) {
  $EntryJs = if ($NoWatchdog) { "dist\proxy.js" } else { "dist\daemon.js" }
}
$EntryPath = Join-Path $ProjectRoot $EntryJs
$LogPath = Join-Path $ProjectRoot $LogFile

# Resolve an absolute node executable instead of relying on PATH:
# Windows PowerShell's Start-Process does not reliably search PATH, which made
# startup fail when DSH was launched from a shortcut without node in PATH.
$NodeExe = if ($NodeExe) { $NodeExe } else { $env:DEVECO_NODE_EXE }
if (-not $NodeExe -or -not (Test-Path $NodeExe)) {
  $dshHost = $env:DSH_NODE_EXECUTABLE
  if ($dshHost -and (Test-Path $dshHost)) {
    $bundled = Join-Path (Split-Path -Parent $dshHost) "resources\runtime\primary-runtime\dependencies\node\bin\node.exe"
    if (Test-Path $bundled) { $NodeExe = $bundled }
    elseif (-not $NodeExe) { $NodeExe = $dshHost } # Electron exe; ELECTRON_RUN_AS_NODE=1 below
  }
}
if (-not $NodeExe -or -not (Test-Path $NodeExe)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $NodeExe = $cmd.Source }
}
if (-not $NodeExe -or -not (Test-Path $NodeExe)) {
  Write-Error "node executable not found. Pass -NodeExe, set DEVECO_NODE_EXE, or put node on PATH."
  exit 1
}

if (-not (Test-Path $EntryPath)) {
  Write-Error "Entry point not found at $EntryPath. Run 'npm run build' first."
  exit 1
}

# Already running? Check the port.
$existing = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($existing) {
  $procId = $existing.OwningProcess | Select-Object -First 1
  Write-Host "Proxy already running on port $Port (PID $procId). Nothing to do."
  Write-Host "Status: $(Invoke-RestMethod "http://127.0.0.1:$Port/v2/status" -ErrorAction SilentlyContinue)"
  exit 0
}

# Start hidden. -WindowStyle Hidden = no window at all.
$env:DEVECO_PROXY_PORT = "$Port"
# When the resolved executable is the Electron host (DeepSeek Harness.exe)
# rather than a plain node.exe, ELECTRON_RUN_AS_NODE makes it behave as node.
# node.exe ignores this variable.
$env:ELECTRON_RUN_AS_NODE = "1"
# The argument is quoted by hand: Start-Process does not quote a single
# -ArgumentList value, so a project path containing a space would be split and
# node would be handed a truncated module path.
$proc = Start-Process -FilePath $NodeExe `
  -ArgumentList "`"$EntryPath`"" `
  -WorkingDirectory $ProjectRoot `
  -WindowStyle Hidden `
  -RedirectStandardOutput $LogPath `
  -RedirectStandardError "$LogPath.err" `
  -PassThru

# Wait up to 15 s for the proxy to listen (slow machines / antivirus scans).
$check = $null
$deadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 500
  $check = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($check) { break }
}

# Verify it came up.
if ($check) {
  $mode = if ($NoWatchdog) { "no watchdog" } else { "supervised" }
  Write-Host "Proxy started (PID $($proc.Id), $mode, no window)."
  Write-Host "  Port: $Port"
  Write-Host "  Logs: $LogPath  (and $LogPath.err)"
  $status = Invoke-RestMethod "http://127.0.0.1:$Port/v2/status" -ErrorAction SilentlyContinue
  Write-Host "  Status: $($status | ConvertTo-Json -Compress)"
} else {
  Write-Error "Proxy failed to start. Check $LogPath.err"
  exit 1
}