#  Tests for forge-backup-sets.ps1: the stick freshness rule and the operator-environment
#  selection. No network, no restic, no real home folder (a temp tree stands in for it).
#
#  pwsh -NoProfile -File scripts/forge-backup-sets.test.ps1      # exit 0 = all passed
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'forge-backup-sets.ps1')

$script:failed = 0
function Assert([bool]$Condition, [string]$Name) {
  if ($Condition) { Write-Host "ok   $Name" } else { Write-Host "FAIL $Name"; $script:failed++ }
}

$now = [DateTimeOffset]::Parse('2026-12-26T12:00:00+02:00')

# --- the alert rule ------------------------------------------------------------------------
Assert ($null -eq (Get-StickAlert -LastSnapshot '2026-12-24T03:00:00+02:00' -Present $false -Now $now)) `
  'an unplugged stick with a 2-day-old snapshot is healthy (it used to alert every night)'
Assert ($null -eq (Get-StickAlert -LastSnapshot '2026-12-24T03:00:00+02:00' -Present $true -Now $now)) `
  'a plugged stick with a fresh snapshot is healthy'
$why = Get-StickAlert -LastSnapshot '2026-12-14T03:00:00+02:00' -Present $false -Now $now
Assert ($why -match '12 zile' -and $why -match 'nu este conectat') 'an unplugged stick 12 days stale alerts with its age'
Assert ($null -ne (Get-StickAlert -LastSnapshot $null -Present $false -Now $now)) 'a stick never seen alerts'
Assert ($null -ne (Get-StickAlert -LastSnapshot $null -Present $true -Now $now)) 'a plugged stick without snapshots alerts'
Assert ((Get-StickAlert -LastSnapshot '2026-12-26T03:00:00+02:00' -Present $true -CheckOk $false -Now $now) -match 'corupte') `
  'a failed read-back check alerts even when the snapshot is fresh'

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('forge-backup-sets-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $tmp | Out-Null
try {
  # --- the heartbeat: live probe, then state file, then the previous last-run.json ------------
  $stateFile = Join-Path $tmp 'stick-state.json'
  $lastRun = Join-Path $tmp 'last-run.json'
  @{ stick = @{ present = $true; snapshots = 4; lastSnapshot = '2026-12-26T03:17:11+02:00'; drive = 'F:' } } |
    ConvertTo-Json -Depth 4 | Set-Content $lastRun
  $s = Get-StickStatus -StateFile $stateFile -LastRunFile $lastRun -Drives @() -Probe { throw 'probed an absent stick' } -Now $now
  Assert (-not $s.present -and $s.snapshots -eq 4 -and -not $s.alert) 'first run without a state file: freshness from the previous heartbeat, no alert'

  $fakeDrive = Join-Path $tmp 'stick'
  New-Item -ItemType Directory $fakeDrive | Out-Null
  New-Item -ItemType File (Join-Path $fakeDrive '.forge-stick') | Out-Null
  $s = Get-StickStatus -StateFile $stateFile -LastRunFile $lastRun -Drives @($fakeDrive) -Now $now `
    -Probe { param($repo) @{ snapshots = 5; lastSnapshot = [datetime]'2026-12-26T10:00:00' } }
  Assert ($s.present -and $s.snapshots -eq 5 -and (Test-Path $stateFile)) 'a plugged stick is probed live and recorded in the state file'

  $s = Get-StickStatus -StateFile $stateFile -LastRunFile $lastRun -Drives @() -Probe { throw 'x' } -Now $now.AddDays(3)
  Assert (-not $s.present -and $s.snapshots -eq 5 -and -not $s.alert) 'unplugged 3 days later: healthy from the state file'
  $s = Get-StickStatus -StateFile $stateFile -LastRunFile $lastRun -Drives @() -Probe { throw 'x' } -Now $now.AddDays(12)
  Assert ($s.alert -match 'zile') 'unplugged 12 days later: alerts'
  Write-StickState -Path $stateFile -State @{ checkOk = $false }
  $s = Get-StickStatus -StateFile $stateFile -LastRunFile $lastRun -Drives @() -Probe { throw 'x' } -Now $now
  Assert ($s.alert -match 'corupte') 'a failed read-back recorded by the stick run keeps alerting while unplugged'

  # --- the operator-environment selection --------------------------------------------------
  $h = Join-Path $tmp 'home'
  $repo = Join-Path $tmp 'repo'
  $files = @(
    '.ssh\id_ed25519', '.codai\phone-release.jks', '.codai\keys\AuthKey_X.p8', '.codai\logs\a.log',
    '.codai\backup\run-backup.ps1', '.codai\backup\work\big.bin', '.codai\fl242-import-1\x.json',
    '.copilot\repos\clone\x.txt', '.copilot\bin\agentq.ps1', '.lietome\upload.jks', '.brivio\android\up.jks',
    '.brivio\other\notes.txt', '.newapp\sign\release.p12', '.newapp\node_modules\dep\test.pem',
    '.deepapp\a\b\c\deep.p12', '.deepapp\a\b\c\d\too-deep.p12',
    '.gradle\caches\k.keystore', 'Documents\not-a-dot-folder.key'
  )
  foreach ($f in $files) {
    $p = Join-Path $h $f
    New-Item -ItemType Directory -Force (Split-Path $p) | Out-Null
    Set-Content -LiteralPath $p 'x'
  }
  New-Item -ItemType Directory -Force (Join-Path $repo '.private') | Out-Null
  Set-Content (Join-Path $repo '.private\restic-pass') 'x'

  $got = @(Get-OperatorEnvPaths -RepoRoot $repo -HomeDir $h | ForEach-Object {
      if ($_.StartsWith($h)) { $_.Substring($h.Length + 1) } else { 'REPO:' + $_.Substring($repo.Length + 1) } })
  $want = @('.ssh', 'REPO:.private', '.codai\phone-release.jks', '.codai\keys', '.codai\backup\run-backup.ps1',
    '.copilot\bin', '.lietome', '.brivio\android', '.newapp\sign\release.p12', '.deepapp\a\b\c\deep.p12')
  $missing = @($want | Where-Object { $got -notcontains $_ })
  Assert ($missing.Count -eq 0) "selection includes the keys, ~/.codai, ~/.copilot, .private and a new app's key (missing: $($missing -join ', '))"
  $leaked = @('.codai\logs', '.codai\backup\work', '.codai\fl242-import-1', '.copilot\repos', '.brivio\other\notes.txt',
    '.newapp\node_modules\dep\test.pem', '.deepapp\a\b\c\d\too-deep.p12', '.gradle\caches\k.keystore',
    'Documents\not-a-dot-folder.key') |
    Where-Object { $p = $_; $got | Where-Object { $_ -eq $p -or $_.StartsWith($p + '\') } }
  Assert (@($leaked).Count -eq 0) "selection leaves out logs, scratch, caches and dependency trees (leaked: $(@($leaked) -join ', '))"
  Assert (@($got | Group-Object | Where-Object Count -gt 1).Count -eq 0) 'no path is listed twice'

  # --- the DR kit's small half -------------------------------------------------------------
  $kit = Join-Path $tmp 'dr-kit'
  foreach ($d in 'code', 'secrets', 'db', 'media') { New-Item -ItemType Directory -Force (Join-Path $kit $d) | Out-Null }
  Set-Content (Join-Path $kit 'RESTORE-PLAN.md') 'x'
  $kitPaths = @(Get-DrKitSmallPaths -Kit $kit | ForEach-Object { Split-Path $_ -Leaf })
  Assert (($kitPaths -contains 'code') -and ($kitPaths -contains 'secrets') -and ($kitPaths -contains 'RESTORE-PLAN.md') -and
    ($kitPaths -notcontains 'db') -and ($kitPaths -notcontains 'media')) 'the DR kit half carries code/secrets/plan, not the db dump or media'
  Assert (@(Get-DrKitSmallPaths -Kit (Join-Path $tmp 'absent')).Count -eq 0) 'no DR kit (H: unplugged) is an empty set, not an error'
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failed) { Write-Host "$script:failed test(s) FAILED"; exit 1 }
Write-Host 'all passed'
exit 0
