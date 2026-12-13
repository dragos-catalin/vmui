#  Weekly offline copy on a USB stick you unplug and keep somewhere else (the 3-2-1
#  "offsite by physical separation" leg).
#
#  What it carries (owner's decision, 2026-12-13) - the things that cannot be re-created:
#    1. the git data from the Pi's Forgejo (98 bare repositories, ~3.3 GB) - the full history
#    2. the codai repository (E:\gh\codai), which holds the local training artifacts
#  The other working copies are NOT copied: they are re-clonable from the forge.
#  A full backup of E:\gh does not fit here (it is >320 GB) and is not what the stick is for.
#
#  Setup once:  pwsh -NoProfile -File scripts/forge-weekly-stick.ps1 -Init -DriveLetter F
#  Each week :  pwsh -NoProfile -File scripts/forge-weekly-stick.ps1 -DoIt
#               pwsh -NoProfile -File scripts/forge-weekly-stick.ps1 -Auto -DoIt  (from the scheduler)
#
#  The stick is identified by a marker file '.forge-stick' at its root, so the drive letter
#  can change. After a successful run the script tells you to unplug it.
[CmdletBinding()]
param(
  [string[]] $Roots = @('E:\gh\codai'),
  # NOT inside .copilot-tmp: the exclude list below matches any path COMPONENT named
  # '.copilot-tmp', so a staging directory under it would be silently skipped and the forge
  # data would never reach the stick. Keep it outside E:\gh entirely.
  [string] $ForgeStage = 'E:\forge-stage',
  [string] $Pi = 'homepi',
  [string] $DriveLetter,
  [switch] $Init,
  [switch] $DoIt,
  [switch] $Auto,        # unattended: fail quietly if the stick is absent
  [switch] $NoForge,     # skip fetching the forge (e.g. the Pi is off)
  [switch] $NoPrune,     # skip the prune of data left by interrupted runs
  [string[]] $Exclude = @(
    # Bare names, no path separator: restic matches those against the BASENAME, which is what
    # "any directory called node_modules, at any depth" needs. The `**/x` form matched nothing
    # on Windows (backslash separators) and silently archived every build tree.
    'node_modules', '.next', '.turbo', '.venv', 'venv', 'dist', 'build', 'target', 'obj',
    '__pycache__', '.pytest_cache', '.pnpm-store', '.pnpm', 'coverage', 'test-results',
    '.copilot-tmp', '.copilot-scratch', '.scratch', '.r5clone', '.git-backup',
    '.gradle', '.kotlin', '.cache', 'android-build-cache'
  )
)
$ErrorActionPreference = 'Stop'
# NOT $root: PowerShell is case-insensitive, so `$root` would overwrite the -Root parameter
# ('E:\gh') and the backup would silently cover only this repository.
$repoRoot = Split-Path $PSScriptRoot -Parent
$passFile = Join-Path $repoRoot '.private\restic-pass'
if (-not (Test-Path $passFile)) { throw 'run scripts/forge-restic.ps1 -Local first (it creates .private/restic-pass)' }
$env:RESTIC_PASSWORD_FILE = $passFile
$restic = (Get-Command restic -ErrorAction Stop).Source
$logDir = Join-Path $repoRoot '.copilot-tmp\forge-mirror'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'stick.log'

function Write-Log([string]$m) {
  Write-Host $m
  "$(Get-Date -Format o) $m" | Add-Content $log
}

function Find-Stick {
  foreach ($d in (Get-Volume -ErrorAction SilentlyContinue | Where-Object DriveLetter)) {
    $p = "$($d.DriveLetter):\.forge-stick"
    if (Test-Path $p) { return "$($d.DriveLetter):" }
  }
  return $null
}

if ($Init) {
  if (-not $DriveLetter) { throw '-Init needs -DriveLetter <X> (the stick''s letter)' }
  $stick = "${DriveLetter}:"
  if (-not (Test-Path $stick)) { throw "$stick not found" }
  New-Item -ItemType File -Force (Join-Path $stick '.forge-stick') | Out-Null
  $repo = Join-Path $stick 'restic-gh'
  if (-not (Test-Path (Join-Path $repo 'config'))) { & $restic -r $repo init }
  Write-Host "stick initialised at $repo (marker .forge-stick written). Keep it unplugged when not in use."
  return
}

$stick = if ($DriveLetter) { "${DriveLetter}:" } else { Find-Stick }
if (-not $stick) {
  if ($Auto) { Write-Host 'no .forge-stick detected — skipping weekly stick backup'; exit 0 }
  throw 'no stick with a .forge-stick marker found. Plug it in and run -Init once.'
}
$repo = Join-Path $stick 'restic-gh'
Write-Log "stick: $stick  repo: $repo"

# --- 1. the git data from the Pi ------------------------------------------------------
$stageRepo = Join-Path $ForgeStage 'git-repositories'
if (-not $NoForge) {
  Write-Log '== fetching the forge repositories from the Pi =='
  if (Test-Path $stageRepo) { Remove-Item -Recurse -Force $stageRepo }
  New-Item -ItemType Directory -Force $stageRepo | Out-Null
  # scp -r, NOT a shell pipeline: PowerShell turns a native command's stdout into text when it
  # is piped, which corrupts a binary tar stream. scp moves the bytes untouched.
  & scp -q -r "${Pi}:/srv/data/forge/git/repositories/dragos/." "$stageRepo"
  if ($LASTEXITCODE -ne 0) { throw "could not fetch the forge repositories from $Pi ($LASTEXITCODE)" }
  $repos = @(Get-ChildItem $stageRepo -Directory -Filter '*.git' -ErrorAction SilentlyContinue)
  $bytes = (Get-ChildItem $stageRepo -Recurse -File | Measure-Object -Property Length -Sum).Sum
  Write-Log ("  fetched {0} repositories, {1:N2} GB" -f $repos.Count, ($bytes / 1GB))
  if ($repos.Count -lt 90) { throw "only $($repos.Count) repositories arrived - refusing to call that a backup" }
  $Roots = @($Roots) + @($stageRepo)
}

if (-not $DoIt) {
  Write-Log 'dry: would back up:'
  foreach ($r in $Roots) { Write-Log "  $r" }
  Write-Log "  -> restic -r $repo  (excludes: $($Exclude.Count))"
  Write-Log 'add -DoIt to actually run.'
  return
}

if (-not $NoPrune) {
  Write-Log '== pruning data left by interrupted runs =='
  & $restic -r $repo prune --quiet 2>&1 | Out-Null
}

$exArgs = @(); foreach ($e in $Exclude) { $exArgs += @('--exclude', $e) }
foreach ($r in $Roots) {
  if (-not (Test-Path $r)) { Write-Log "  SKIP (absent): $r"; continue }
  Write-Log "== backup $r =="
  & $restic (@('-r', $repo, 'backup', $r, '--host', $env:COMPUTERNAME, '--tag', 'stick') + $exArgs)
  if ($LASTEXITCODE -ne 0) { throw "restic backup of $r failed ($LASTEXITCODE)" }
}

Write-Log '== forget/prune retention =='
& $restic -r $repo unlock --remove-all 2>&1 | Out-Null
& $restic -r $repo forget --prune --keep-weekly 8 --keep-monthly 12
if ($LASTEXITCODE -eq 11) {
  Write-Log '  lock held by a dead run (11) - clearing and retrying'
  & $restic -r $repo unlock --remove-all 2>&1 | Out-Null
  & $restic -r $repo forget --prune --keep-weekly 8 --keep-monthly 12
}
if ($LASTEXITCODE -ne 0) { throw "restic forget failed ($LASTEXITCODE)" }

Write-Log '== snapshots on the stick =='
& $restic -r $repo snapshots --compact
Write-Log ''
Write-Log '== DONE. Unplug the stick and keep it somewhere else. =='
