#  Nightly wrapper for the Forgejo mirror: run it, record the outcome, alert on failure.
#  Registered by scripts/forge-install-tasks.ps1 as the "forge-maintenance" scheduled task.
#
#  Alert channels (first that is configured wins; all best-effort):
#    - FORGE_ALERT_WEBHOOK  in .private/forge.env  -> Discord/Slack/generic JSON webhook
#    - FORGE_ALERT_NTFY     in .private/forge.env  -> ntfy topic URL (plain-text POST)
#    - always: .copilot-tmp/forge-mirror/ALERT.txt + last-run.json
#
#  The stick is kept unplugged, so its absence is not an alert: the heartbeat alerts only when
#  the last stick snapshot is older than 9 days or its read-back check failed (stick-state.json,
#  see Get-StickStatus in forge-backup-sets.ps1).
#
#  pwsh -NoProfile -File scripts/forge-mirror-task.ps1 [-MirrorOnly]
[CmdletBinding()]
param(
  [switch] $MirrorOnly,  # skip the weekly jobs (fsck / restic), run only the mirror
  [string] $Pi = 'homepi'
)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'forge-backup-sets.ps1')
$resticExe = try { Resolve-ResticExe } catch { 'restic' }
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

  $resticScript = Join-Path $PSScriptRoot 'forge-restic.ps1'
  if (Test-Path $resticScript) {
    "weekly jobs: restic" | Add-Content $runLog
    & pwsh -NoProfile -File $resticScript -Local *>> $runLog
    if ($LASTEXITCODE -ne 0) { Send-ForgeAlert 'restic local FAILED' ((Get-Content $runLog -Tail 30) -join "`n") }
    # the offsite leg runs only once its bucket + keys are configured (scripts/forge-offsite-setup.ps1)
    if ($cfg['RESTIC_REPOSITORY_OFFSITE']) {
      "weekly jobs: restic offsite" | Add-Content $runLog
      & pwsh -NoProfile -File $resticScript -Offsite *>> $runLog
      if ($LASTEXITCODE -ne 0) { Send-ForgeAlert 'restic offsite FAILED' ((Get-Content $runLog -Tail 30) -join "`n") }
    }
    # Read part of the data back: on 2026-12-26 the stick handed back silently corrupted packs
    # that only a read found. -Check reads 5% of H: per week and checks the Pi repo's structure.
    "weekly jobs: restic check" | Add-Content $runLog
    & pwsh -NoProfile -File $resticScript -Check *>> $runLog
    if ($LASTEXITCODE -ne 0) { Send-ForgeAlert 'restic check FAILED' ((Get-Content $runLog -Tail 30) -join "`n") }
  }

  # 3-2-1: remind the owner to run the physical "hidden stick" backup and unplug it.
  Send-ForgeNotice 'Backup săptămânal pe stick' "Plug in the stick and run:`n  pwsh -NoProfile -File scripts\forge-weekly-stick.ps1 -DoIt`nthen unplug it and put it away."
}

# --- 3. heartbeat --------------------------------------------------------------------
$mirrorLog = Get-ChildItem (Join-Path $root '.copilot-tmp\forge-mirror\mirror-*.log') -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime | Select-Object -Last 1
$pushed = 0; $failedRepos = 0
if ($mirrorLog) {
  $pushed = (Select-String -Path $mirrorLog.FullName -Pattern '^ok ').Count
  $failedRepos = (Select-String -Path $mirrorLog.FullName -Pattern '^FAIL ').Count
}
# --- 4. the other two copies, for the 3-2-1 panel ------------------------------------
# vmui runs on the Pi and cannot see H: or the stick, so their state travels in the
# heartbeat. Both probes are best-effort: a missing drive is a red box, never an error.
$passFile = Join-Path $root '.private\restic-pass'

function Get-ResticCopy([string]$repo) {
  $isLocal = $repo -notmatch ':'
  $out = [ordered]@{ present = $true; snapshots = 0; lastSnapshot = $null }
  if ($isLocal) {
    $out.present = (Test-Path (Join-Path $repo 'config'))
    if (-not $out.present) { return $out }
  }
  try {
    $raw = & $resticExe -r $repo --password-file $passFile snapshots --json 2>$null | ConvertFrom-Json
    $snaps = @($raw)
    $out.snapshots = $snaps.Count
    $out.lastSnapshot = ($snaps | Sort-Object time | Select-Object -Last 1).time
  } catch {
    if (-not $isLocal) { $out.present = $false }
    "restic probe failed for ${repo}: $($_.Exception.Message)" | Add-Content $runLog
  }
  return $out
}

$resticHost = Get-ResticCopy 'H:\restic\gh'

# 3-2-1: the stick is the offsite-by-separation leg, so it is NORMALLY unplugged. While it is
# away its freshness comes from stick-state.json; only a snapshot older than 9 days, or a failed
# read-back check, raises the alert - an absent stick alone no longer does (it did every night).
$stick = Get-StickStatus -StateFile (Join-Path $logDir 'stick-state.json') -LastRunFile (Join-Path $logDir 'last-run.json') `
  -Probe { param($repo) Get-ResticCopy $repo }
if ($stick.alert) {
  Send-ForgeAlert 'Backup pe stick INTARZIAT' "$($stick.alert)`nRuleaza: pwsh -NoProfile -File scripts\forge-weekly-stick.ps1 -DoIt`nApoi scoate stick-ul si pastreaza-l in alt loc."
}

# the offsite copy (cloud bucket) - probed only when configured, so an unconfigured
# install shows "missing" instead of erroring.
$offsiteRepo = $cfg['RESTIC_REPOSITORY_OFFSITE']
$offsite = [ordered]@{ present = $false; snapshots = 0; lastSnapshot = $null; repo = $null }
if ($offsiteRepo) {
  $copy = Get-ResticCopy $offsiteRepo
  $offsite.present = $copy.present
  $offsite.snapshots = $copy.snapshots
  $offsite.lastSnapshot = $copy.lastSnapshot
  $offsite.repo = $offsiteRepo
}

@{
  lastRun      = (Get-Date -Format o)
  mirrorCode   = $code
  pushed       = $pushed
  failed       = $failedRepos
  durationS    = [int]((Get-Date) - $start).TotalSeconds
  resticHost   = $resticHost
  stick        = $stick
  offsite      = $offsite
} | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $logDir 'last-run.json')

# Publish the status to the Pi so the vmui /forge page can display it (best effort).
try {
  ssh -o BatchMode=yes -o ConnectTimeout=10 $Pi 'mkdir -p /srv/data/forge/status' 2>$null | Out-Null
  scp -q -o BatchMode=yes -o ConnectTimeout=10 (Join-Path $logDir 'last-run.json') "${Pi}:/srv/data/forge/status/last-run.json" 2>$null
  if ($code -ne 0) {
    $errTmp = Join-Path $logDir 'last-error.txt'
    (Get-Content $runLog -Tail 30) | Set-Content $errTmp
    scp -q -o BatchMode=yes $errTmp "${Pi}:/srv/data/forge/status/last-error.txt" 2>$null
  } else { ssh -o BatchMode=yes $Pi 'rm -f /srv/data/forge/status/last-error.txt' 2>$null | Out-Null }
} catch { "status push to Pi failed: $($_.Exception.Message)" | Add-Content $runLog }

exit $code
