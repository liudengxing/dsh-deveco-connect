# Stop the opencode-deveco proxy on Windows.
#
# The supervisor goes first: it restarts its child on exit, so killing only the
# proxy on the port would see it come back a second later.

param(
  [int]$Port = 17128
)

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$PidFile = Join-Path $ProjectRoot "proxy-daemon.pid"

$stopped = $false

if (Test-Path $PidFile) {
  $daemonPid = (Get-Content $PidFile -Raw -ErrorAction SilentlyContinue).Trim()
  if ($daemonPid -match '^\d+$') {
    $proc = Get-Process -Id ([int]$daemonPid) -ErrorAction SilentlyContinue
    # Windows recycles pids quickly and an unclean shutdown leaves the file
    # behind, so only a node process is treated as ours.
    if ($proc -and $proc.ProcessName -eq "node") {
      # /T takes the proxy child down too: Stop-Process -Force is a bare
      # TerminateProcess, which neither forwards a signal nor walks the tree, so
      # with a non-default -Port the proxy would outlive its supervisor.
      taskkill /PID $proc.Id /T /F 2>&1 | Out-Null
      Write-Host "Stopped supervisor (PID $($proc.Id)) and its proxy child."
      $stopped = $true
    }
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

$conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($conn) {
  $procId = $conn.OwningProcess | Select-Object -First 1
  # The pid file only covers a supervisor started from THIS vendor tree. A
  # supervisor from another checkout (or a stale pid file) can still own the
  # port; it would respawn its child right after we kill the listener. Look at
  # the listener's parent and take the whole daemon tree down first.
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
  if ($owner -and $owner.ParentProcessId -gt 0) {
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($owner.ParentProcessId)" -ErrorAction SilentlyContinue
    if ($parent -and $parent.Name -eq "node.exe" -and $parent.CommandLine -match "daemon\.js" -and $parent.ProcessId -ne $PID) {
      taskkill /PID $parent.ProcessId /T /F 2>&1 | Out-Null
      Write-Host "Stopped supervisor (PID $($parent.ProcessId)) and its proxy child."
      $stopped = $true
    }
  }
  if (Get-Process -Id $procId -ErrorAction SilentlyContinue) {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped proxy (PID $procId) on port $Port."
    $stopped = $true
  }
}

if (-not $stopped) {
  Write-Host "Nothing to stop (no supervisor pid file, nothing listening on port $Port)."
}
