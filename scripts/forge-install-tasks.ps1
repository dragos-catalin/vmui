#  Register the Forgejo maintenance scheduled task (nightly mirror + weekly jobs).
#  Runs as the current logged-on user, so it uses YOUR ssh key to reach the Pi.
#  StartWhenAvailable: a run missed while the PC was off happens at the next opportunity.
#
#  pwsh -NoProfile -File scripts/forge-install-tasks.ps1
#  pwsh -NoProfile -File scripts/forge-install-tasks.ps1 -Remove
[CmdletBinding()]
param(
  [switch] $Remove,
  [string] $At = '03:30'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$taskName = 'forge-maintenance'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "removed scheduled task '$taskName'"
  return
}

$pwsh = (Get-Command pwsh.exe).Source
$script = Join-Path $PSScriptRoot 'forge-mirror-task.ps1'
if (-not (Test-Path $script)) { throw "missing $script" }

# No -Principal: registering as the CURRENT logged-on user works WITHOUT elevation.
# (S4U / "run whether logged on or not" needs an elevated shell; if you want that,
#  run this script from an Administrator prompt and add the S4U principal back.)
$action = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopOnIdleEnd `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Hours 4)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "registered '$taskName' — daily at $At, runs scripts/forge-mirror-task.ps1"
Write-Host "run it now with:  Start-ScheduledTask -TaskName $taskName"
