#  restic snapshots (point-in-time versioning) for the git assets — the layer the
#  git mirror does NOT give you: protection against a force-push, an accidental repo
#  delete, or corruption, and a copy that does not depend on GitHub.
#
#    -Local   : Pi  -> /srv/data/restic     (the forge bare repos + DB)
#               H:  -> H:\restic\gh         (E:\gh working trees + .git, minus build junk)
#    -Offsite : -> the R2/B2 repo from .private/forge.env (independent of GitHub & the Pi)
#    -Status  : list snapshots
#    -Check   : restic check (structure + data subset)
#    -Restore : -Snapshot <id> -Target <dir>
#
#  pwsh -NoProfile -File scripts/forge-restic.ps1 -Local
#  pwsh -NoProfile -File scripts/forge-restic.ps1 -Status
[CmdletBinding()]
param(
  [string] $Root = 'E:\gh',
  [string] $Pi = 'homepi',
  [string] $PiRepo = '/srv/data/restic',
  [string] $PiSource = '/srv/data/forge',
  [string] $HostRepo = 'H:\restic\gh',
  [string] $OffsiteRepo = $null,
  [string[]] $OffsiteRoots = @('E:\gh\codai'),
  [string] $ForgeStage = 'E:\forge-stage',
  [switch] $Local,
  [switch] $Offsite,
  [switch] $Status,
  [switch] $Check,
  [switch] $Restore,
  [string] $Snapshot,
  [string] $Target,
  [string[]] $Exclude = @(
    # Bare names: restic matches a pattern without a path separator against the BASENAME,
    # which is what "any directory called node_modules, at any depth" needs. The `**/x`
    # form silently matched nothing on Windows (backslash separators), so a "12 minute"
    # backup was really archiving every node_modules in E:\gh.
    'node_modules', '.next', '.turbo', '.venv', 'venv', 'dist', 'build', 'target', 'obj',
    '__pycache__', '.pytest_cache', '.pnpm-store', '.pnpm', 'coverage', 'test-results',
    '.copilot-tmp', '.copilot-scratch', '.scratch', '.r5clone', '.git-backup',
    # Measured 2026-12-13 (see .copilot-tmp/git-recon/size-probe.log): these were the bulk of a
    # 385 GB E:\gh. Scratch archives and leased worktree slots are re-creatable and had been
    # pushing the backup past what the disk can hold.
    '.copilot-tmp-archive', '.wt', '.sesclone', '.gradle', '.kotlin', '.cache'
  )
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent   # NOT $root: PowerShell is case-insensitive and $root would clobber $Root
$cfgFile = Join-Path $repoRoot '.private\forge.env'
$passFile = Join-Path $repoRoot '.private\restic-pass'
$cfg = @{}
if (Test-Path $cfgFile) { Get-Content $cfgFile | ForEach-Object { if ($_ -match '^([^=]+)=(.*)$') { $cfg[$matches[1]] = $matches[2] } } }
$keep = @('--keep-daily', '7', '--keep-weekly', '4', '--keep-monthly', '6', '--keep-yearly', '1')

# 1. password (shared across all repos); also place it on the Pi for its local repo.
if (-not (Test-Path $passFile)) {
  New-Item -ItemType Directory -Force (Split-Path $passFile) | Out-Null
  (-join ((48..57) + (65..90) + (97..122) | Get-Random -Count 40 | ForEach-Object { [char]$_ })) | Set-Content -NoNewline -Encoding ascii $passFile
  Write-Host 'generated .private/restic-pass (save it — without it the snapshots are unrecoverable)'
}
$env:RESTIC_PASSWORD_FILE = $passFile
$pass = Get-Content $passFile -Raw
# mirror the password to the Pi once
$piPassExists = (ssh -o BatchMode=yes $Pi 'test -f /srv/data/.restic-pass && echo yes || echo no').Trim()
if ($piPassExists -ne 'yes') { $pass | ssh -o BatchMode=yes $Pi 'cat > /srv/data/.restic-pass && chmod 600 /srv/data/.restic-pass' }

$restic = (Get-Command restic -ErrorAction Stop).Source

function Restic([string[]]$a) {
  & $restic @a
  $rc = $LASTEXITCODE
  # restic exit 3 = "backup completed but some source files could not be read" (a running
  # DB's WAL/socket) - a warning, not a failure. Anything else non-zero is fatal.
  if ($rc -eq 3 -and ($a -contains 'backup')) { Write-Warning 'restic: some source files could not be read (exit 3); backup completed'; return }
  # exit 11 = the repo is locked by a run that is gone. Its lock is younger than restic's
  # 30-min unlock window, so a plain `unlock` refuses to drop it and forget/prune then fails.
  # Clear the locks and retry once (measured on the stick, 2026-12-13).
  if ($rc -eq 11 -and ($a -contains 'forget')) {
    Write-Warning "restic: $($a[1]) is locked by a dead run (exit 11); clearing locks and retrying"
    & $restic -r $a[1] unlock --remove-all | Out-Null
    & $restic @a
    $rc = $LASTEXITCODE
  }
  if ($rc -ne 0) { throw "restic $($a[0..1] -join ' ') failed ($rc)" }
}

if ($Status) {
  Write-Host '== host repo (H:) =='; if (Test-Path $HostRepo) { Restic @('-r', $HostRepo, 'snapshots', '--compact') } else { Write-Host 'not created yet' }
  $piState = ssh -o BatchMode=yes $Pi "test -f $PiRepo/config && RESTIC_PASSWORD_FILE=/srv/data/.restic-pass restic -r $PiRepo snapshots --compact || echo 'not created yet'"
  Write-Host "== pi repo ==`n$piState"
  if ($OffsiteRepo) { Restic @('-r', $OffsiteRepo, 'snapshots', '--compact') }
  return
}
if ($Check) {
  Write-Host '== check host =='; Restic @('-r', $HostRepo, 'check')
  Write-Host '== check pi =='; ssh -o BatchMode=yes $Pi "RESTIC_PASSWORD_FILE=/srv/data/.restic-pass restic -r $PiRepo check 2>&1 | tail -5"
  if ($LASTEXITCODE -ne 0) { throw 'pi restic check failed' }
  return
}
if ($Restore) {
  if (-not $Snapshot -or -not $Target) { throw '-Restore needs -Snapshot <id> -Target <dir>' }
  Restic @('-r', $HostRepo, 'restore', $Snapshot, '--target', $Target)
  Write-Host "restored $Snapshot -> $Target"
  return
}

if ($Local) {
  # Pi: forge bare repos + DB (versioned on the card; a copy also goes offsite below).
  Write-Host '== restic: Pi forge -> /srv/data/restic =='
  $ex = ($Exclude | ForEach-Object { "--exclude `"$_`"" }) -join ' '
  $piCmd = @(
    'set -e'
    'export RESTIC_PASSWORD_FILE=/srv/data/.restic-pass'
    "restic -r $PiRepo init 2>/dev/null || true"
    "rc=0; restic -r $PiRepo backup $PiSource --host homepi --tag forge $ex || rc=`$?"
    "if [ `$rc -ne 0 ] && [ `$rc -ne 3 ]; then echo `"restic backup fatal exit `$rc`" >&2; exit `$rc; fi"
    "restic -r $PiRepo unlock --remove-all 2>/dev/null || true"
    "restic -r $PiRepo forget --prune --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --keep-yearly 1"
  ) -join '; '
  ssh -o BatchMode=yes $Pi $piCmd 2>&1 | Select-Object -Last 8
  if ($LASTEXITCODE -ne 0) { throw "pi restic step failed ($LASTEXITCODE)" }

  # Host: E:\gh working trees + .git -> H: (the local layer that survives a PC disk loss).
  Write-Host '== restic: E:\gh -> H:\restic\gh =='
  New-Item -ItemType Directory -Force $HostRepo | Out-Null
  try { Restic @('-r', $HostRepo, 'cat', 'config') } catch { Restic @('-r', $HostRepo, 'init') }
  $exArgs = @(); foreach ($e in $Exclude) { $exArgs += @('--exclude', $e) }
  Restic (@('-r', $HostRepo, 'backup', $Root, '--host', $env:COMPUTERNAME, '--tag', 'gh') + $exArgs)
  Restic (@('-r', $HostRepo, 'forget', '--prune') + $keep)
}

if ($Offsite) {
  if (-not $OffsiteRepo) { $OffsiteRepo = $cfg['RESTIC_REPOSITORY_OFFSITE'] }
  if (-not $OffsiteRepo) { throw 'no offsite repo: set RESTIC_REPOSITORY_OFFSITE in .private/forge.env (gs:<bucket>:/path for GCS, or s3:https://<account>.r2.cloudflarestorage.com/<bucket>)' }
  # Credentials: only the s3: backend needs explicit keys. gs: uses Application Default
  # Credentials (gcloud auth application-default login), so nothing secret goes in forge.env.
  if ($OffsiteRepo -notmatch '^gs:') {
    foreach ($k in 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY') {
      if (-not (Get-Item "env:$k" -ErrorAction SilentlyContinue) -and $cfg[$k]) { Set-Item "env:$k" $cfg[$k] }
    }
  }
  Write-Host "== restic offsite -> $OffsiteRepo =="
  try { Restic @('-r', $OffsiteRepo, 'cat', 'config') } catch { Restic @('-r', $OffsiteRepo, 'init') }
  # Scope: the crown jewel (E:\gh\codai) plus the forge git data if the stick staged it.
  # The rest of E:\gh is on H: and is re-creatable; offsite carries what a fire must not take.
  $roots = $OffsiteRoots
  $stage = Join-Path $ForgeStage 'git-repositories'
  if (Test-Path $stage) { $roots += $stage }
  $exArgs = @(); foreach ($e in $Exclude) { $exArgs += @('--exclude', $e) }
  foreach ($r in $roots) {
    if (-not (Test-Path $r)) { Write-Host "  SKIP (absent): $r"; continue }
    Write-Host "== offsite backup $r =="
    Restic (@('-r', $OffsiteRepo, 'backup', $r, '--host', $env:COMPUTERNAME, '--tag', 'offsite') + $exArgs)
  }
  Restic (@('-r', $OffsiteRepo, 'forget', '--prune') + $keep)
}

if (-not ($Local -or $Offsite -or $Status -or $Check -or $Restore)) { Write-Host 'nothing to do: pass -Local / -Offsite / -Status / -Check / -Restore' }
