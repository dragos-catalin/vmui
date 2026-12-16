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
# Launch through hidden-run.vbs: an interactive-token task that runs a console exe
# directly flashes a window on every tick, even with the Hidden flag or -WindowStyle
# Hidden (the console exists before any style applies). WScript.Shell.Run(...,0,...)
# does not. A missing launcher must fail loudly, not silently flash a console.
$vbs = Join-Path $PSScriptRoot 'hidden-run.vbs'
if (-not (Test-Path $vbs)) { throw "missing $vbs — the hidden task launcher (a bare console exe flashes a window on every tick)" }
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"{0}" --wait "{1}" -NoProfile -ExecutionPolicy Bypass -File "{2}"' -f $vbs, $pwsh, $script) -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopOnIdleEnd `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Hours 4)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "registered '$taskName' — daily at $At, runs scripts/forge-mirror-task.ps1"
Write-Host "run it now with:  Start-ScheduledTask -TaskName $taskName"
