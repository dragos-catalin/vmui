#  Nightly wrapper for the Forgejo mirror: run it, record the outcome, alert on failure.
#  Registered by scripts/forge-install-tasks.ps1 as the "forge-maintenance" scheduled task.
#
#  Alert channels (first that is configured wins; all best-effort):
#    - FORGE_ALERT_WEBHOOK  in .private/forge.env  -> Discord/Slack/generic JSON webhook
#    - FORGE_ALERT_NTFY     in .private/forge.env  -> ntfy topic URL (plain-text POST)
#    - always: .copilot-tmp/forge-mirror/ALERT.txt + last-run.json
#
#  pwsh -NoProfile -File scripts/forge-mirror-task.ps1 [-MirrorOnly]
[CmdletBinding()]
param(
  [switch] $MirrorOnly   # skip the weekly jobs (fsck / restic), run only the mirror
)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $root '.private\forge.env'
$cfg = @{}
if (Test-Path $envFile) { Get-Content $envFile | ForEach-Object { if ($_ -match '^([^=]+)=(.*)$') { $cfg[$matches[1]] = $matches[2] } } }

$logDir = Join-Path $root '.copilot-tmp\forge-mirror'
New-Item -ItemType Directory -Force $logDir | Out-Null
$runLog = Join-Path $logDir 'task-run.log'
$start = Get-Date
"(==== $(Get-Date -Format o) ====)" | Add-Content $runLog

function Send-ForgeAlert([string]$subject, [string]$body) {
  $msg = "$subject`n`n$body"
  $msg | Set-Content (Join-Path $logDir 'ALERT.txt')
  $hook = $cfg['FORGE_ALERT_WEBHOOK']
  if ($hook) {
    try {
      Invoke-RestMethod -Uri $hook -Method Post -TimeoutSec 20 -ContentType 'application/json' `
        -Body (@{ content = "$subject`n$body"; text = "$subject`n$body" } | ConvertTo-Json) | Out-Null
      "alert webhook sent" | Add-Content $runLog
    } catch { "alert webhook FAILED: $($_.Exception.Message)" | Add-Content $runLog }
  }
  $ntfy = $cfg['FORGE_ALERT_NTFY']
  if ($ntfy) {
    try {
      Invoke-RestMethod -Uri $ntfy -Method Post -TimeoutSec 20 -Headers @{ Title = $subject; Priority = 'high'; Tags = 'warning' } -Body $body | Out-Null
      "alert ntfy sent" | Add-Content $runLog
    } catch { "alert ntfy FAILED: $($_.Exception.Message)" | Add-Content $runLog }
  }
}

function Send-ForgeNotice([string]$subject, [string]$body) {
  $hook = $cfg['FORGE_ALERT_WEBHOOK']
  if ($hook) {
    try { Invoke-RestMethod -Uri $hook -Method Post -TimeoutSec 20 -ContentType 'application/json' -Body (@{ content = "$subject`n$body"; text = "$subject`n$body" } | ConvertTo-Json) | Out-Null } catch {}
  }
  $ntfy = $cfg['FORGE_ALERT_NTFY']
  if ($ntfy) {
    try { Invoke-RestMethod -Uri $ntfy -Method Post -TimeoutSec 20 -Headers @{ Title = $subject; Priority = 'default'; Tags = 'floppy_disk' } -Body $body | Out-Null } catch {}
  }
}

# --- 1. the mirror -------------------------------------------------------------------
& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'forge-mirror.ps1') *>> $runLog
$code = $LASTEXITCODE
if ($code -ne 0) {
  Send-ForgeAlert 'Forgejo mirror FAILED' ((Get-Content $runLog -Tail 40) -join "`n")
} else {
  Remove-Item (Join-Path $logDir 'ALERT.txt') -ErrorAction SilentlyContinue
}

# --- 2. weekly jobs (Sundays) --------------------------------------------------------
$isSunday = (Get-Date).DayOfWeek -eq 'Sunday'
if (-not $MirrorOnly -and $isSunday) {
  "weekly jobs: integrity check" | Add-Content $runLog
  & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'forge-integrity.ps1') *>> $runLog
  if ($LASTEXITCODE -ne 0) { Send-ForgeAlert 'Forgejo integrity check FAILED' ((Get-Content $runLog -Tail 30) -join "`n") }

  "weekly jobs: restore drill" | Add-Content $runLog
  & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'forge-verify-restore.ps1') *>> $runLog
  if ($LASTEXITCODE -ne 0) { Send-ForgeAlert 'Forgejo restore drill FAILED' ((Get-Content $runLog -Tail 30) -join "`n") }

  $restic = Join-Path $PSScriptRoot 'forge-restic.ps1'
  if (Test-Path $restic) {
    "weekly jobs: restic" | Add-Content $runLog
    & pwsh -NoProfile -File $restic -Local *>> $runLog
  }

  # 3-2-1: remind the owner to run the physical "hidden stick" backup and unplug it.
  Send-ForgeNotice 'Backup săptămânal pe stick' "Plug in the stick and run:`n  pwsh -NoProfile -File scripts\forge-weekly-stick.ps1 -DoIt`nthen unplug it and put it away."
}

# --- 3. heartbeat --------------------------------------------------------------------
@{
  lastRun   = (Get-Date -Format o)
  mirrorCode = $code
  durationS = [int]((Get-Date) - $start).TotalSeconds
} | ConvertTo-Json | Set-Content (Join-Path $logDir 'last-run.json')

exit $code
