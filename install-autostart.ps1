# Install the ticker server as a task that starts at logon, with no window.
# Run install-autostart.cmd, or: powershell -NoProfile -ExecutionPolicy Bypass -File install-autostart.ps1
# Check only: add -Check. It says whether the task still points at a file that exists.
param([switch]$Check)
$ErrorActionPreference = 'Stop'

$folder = Split-Path -Parent $MyInvocation.MyCommand.Path
$taskName = 'Ticker server'
$launcher = Join-Path $folder 'start-ticker-silent.vbs'
$nodeFile = Join-Path $folder 'autostart-node.txt'

# The launcher path inside the task, or '' when there is no task or no launcher.
function Get-TaskLauncher {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) { return '' }
  $action = $task.Actions | Where-Object { $_.Execute -like '*wscript*' -and $_.Arguments } | Select-Object -First 1
  if (-not $action) { return '' }
  return $action.Arguments.Trim('"')
}

if ($Check) {
  $old = Get-TaskLauncher
  if (-not $old) {
    Write-Host 'No task with a launcher is installed. Run install-autostart.cmd to add it.'
    exit 1
  }
  if (Test-Path $old) {
    Write-Host "OK: the task starts $old"
    exit 0
  }
  Write-Host "BROKEN: the task starts $old, and that file does not exist."
  Write-Host 'Run install-autostart.cmd in the project folder to fix the task.'
  exit 1
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
  Write-Host 'Node.js was not found. Install it from https://nodejs.org, then run this again.'
  exit 1
}
if (-not (Test-Path $launcher)) {
  Write-Host "Cannot find $launcher."
  exit 1
}

# A task left by an older copy of the project points at the old folder. Say so.
# A task from another copy or folder of the project points at that folder. Say so.
$old = Get-TaskLauncher
if ($old -and $old -ne $launcher) {
  $oldFolder = Split-Path -Parent $old
  Write-Host "The task starts $old"
  if (-not (Test-Path $oldFolder)) { Write-Host 'That folder no longer exists, so the task was broken.' }
  Write-Host 'Updating the task to this folder.'
}

# The task does not always see the same PATH, so save the full node path.
Set-Content -Path $nodeFile -Value $node -NoNewline -Encoding ASCII

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + $launcher + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ("{0}\{1}" -f $env:USERDOMAIN, $env:USERNAME)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
  -Settings $settings -Description 'Starts the ticker server with no window at logon.' -Force | Out-Null

Write-Host "Installed the task ""$taskName"" with node $node."
Write-Host 'It starts at your next logon and writes out\server.log.'
Write-Host 'To start it now, run: schtasks /Run /TN "Ticker server"'
