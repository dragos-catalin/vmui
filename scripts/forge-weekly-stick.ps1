#  Weekly offline copy on a USB stick you unplug and keep somewhere else (the 3-2-1
#  "offsite by physical separation" leg).
#
#  What it carries (owner's decisions, 2026-12-13 and 2026-12-26) - the things that cannot be
#  re-created:
#    1. the git data from the Pi's Forgejo (~100 bare repositories, ~9 GB) - the full history
#    2. the codai repository (E:\gh\codai), which holds the local training artifacts
#    3. the operator environment (forge-backup-sets.ps1): SSH keys, the release/updater signing
#       keys of every app, ~/.codai, ~/.copilot, .private, the scheduled task definitions
#    4. the small half of the codai DR kit (H:\dr-kit without db\ and media\)
#  The other working copies are NOT copied: they are re-clonable from the forge.
#  A full backup of E:\gh does not fit here (it is >320 GB) and is not what the stick is for.
#
#  Every run ends with `restic check --read-data`: on 2026-12-26 a no-name stick handed back 31
#  silently corrupted packs (Windows logged no error), found only by reading the data back.
#  The result goes to .copilot-tmp/forge-mirror/stick-state.json, which the nightly heartbeat
#  reads while the stick is unplugged.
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
  [string] $DrKit = 'H:\dr-kit',
  # Both default to this checkout; pass them to run a copy of the script from a worktree.
  [string] $PassFile = (Join-Path (Split-Path $PSScriptRoot -Parent) '.private\restic-pass'),
  [string] $StatusDir = (Join-Path (Split-Path $PSScriptRoot -Parent) '.copilot-tmp\forge-mirror'),
  [switch] $Init,
  [switch] $DoIt,
  [switch] $Auto,        # unattended: fail quietly if the stick is absent
  [switch] $NoForge,     # skip fetching the forge (e.g. the Pi is off)
  [switch] $NoPrune,     # skip the prune of data left by interrupted runs
  [switch] $NoOperatorEnv, # skip the operator-environment and DR-kit snapshots
  [switch] $NoCheck,     # skip the read-back check (it is how silent corruption was found)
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
. (Join-Path $PSScriptRoot 'forge-backup-sets.ps1')
# The checkout whose .private goes into the operator environment: the one holding -PassFile
# (the same as $repoRoot, unless a worktree copy of this script runs against the real one).
$envRoot = Split-Path (Split-Path $PassFile -Parent) -Parent
if (-not (Test-Path $PassFile)) { throw 'run scripts/forge-restic.ps1 -Local first (it creates .private/restic-pass)' }
$env:RESTIC_PASSWORD_FILE = $PassFile
$restic = Resolve-ResticExe
New-Item -ItemType Directory -Force $StatusDir | Out-Null
$log = Join-Path $StatusDir 'stick.log'
$stateFile = Join-Path $StatusDir 'stick-state.json'

function Write-Log([string]$m) {
  Write-Host $m
  "$(Get-Date -Format o) $m" | Add-Content $log
}

function Find-Stick {
  @(Get-StickCandidateDrives | Where-Object { Test-Path -LiteralPath (Join-Path $_ '.forge-stick') }) | Select-Object -First 1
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
  $Roots = @(@($Roots) + @($stageRepo) | Select-Object -Unique)
}

if (-not $DoIt) {
  Write-Log 'dry: would back up:'
  foreach ($r in $Roots) { Write-Log "  $r" }
  Write-Log "  -> restic -r $repo  (excludes: $($Exclude.Count))"
  if (-not $NoOperatorEnv) {
    Write-Log ("  + operator environment: {0} paths, DR kit: {1} paths" -f @(Get-OperatorEnvPaths -RepoRoot $envRoot).Count, @(Get-DrKitSmallPaths -Kit $DrKit).Count)
  }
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

# --- 2. the operator environment and the DR kit's small half ---------------------------
if (-not $NoOperatorEnv) {
  $n = Export-TaskDefinitions
  Write-Log "  exported $n scheduled task definitions (to ~\.codai\backups\scheduled-tasks)"
  $sets = [ordered]@{
    'operator-env' = @(Get-OperatorEnvPaths -RepoRoot $envRoot)
    'dr-kit'       = @(Get-DrKitSmallPaths -Kit $DrKit)
  }
  $opEx = @(); foreach ($e in $OperatorEnvExcludes) { $opEx += @('--exclude', $e) }
  foreach ($tag in $sets.Keys) {
    $paths = $sets[$tag]
    if (-not $paths.Count) { Write-Log "  SKIP $tag (nothing to back up)"; continue }
    $list = Join-Path $StatusDir "paths-$tag.txt"
    Write-PathList $paths $list
    Write-Log "== backup $tag ($($paths.Count) paths, listed in $list) =="
    & $restic (@('-r', $repo, 'backup', '--files-from-verbatim', $list, '--host', $env:COMPUTERNAME, '--tag', 'stick', '--tag', $tag) + $opEx)
    if ($LASTEXITCODE -eq 3) { Write-Log "  WARN some $tag files could not be read (held open by a running program); the rest is saved" }
    elseif ($LASTEXITCODE -ne 0) { throw "restic backup of $tag failed ($LASTEXITCODE)" }
  }
}

Write-Log '== forget/prune retention =='
& $restic -r $repo unlock --remove-all 2>&1 | Out-Null
# The operator-env/dr-kit path lists change as keys and folders appear, and restic groups by
# paths by default, so every run would be its own group and never thinned. Thin them per tag.
foreach ($tag in 'operator-env', 'dr-kit') {
  & $restic -r $repo forget --compact --tag $tag --group-by host,tags --keep-weekly 8 --keep-monthly 12 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Log "  WARN forget for $tag returned $LASTEXITCODE" }
}
& $restic -r $repo forget --prune --keep-weekly 8 --keep-monthly 12
if ($LASTEXITCODE -eq 11) {
  Write-Log '  lock held by a dead run (11) - clearing and retrying'
  & $restic -r $repo unlock --remove-all 2>&1 | Out-Null
  & $restic -r $repo forget --prune --keep-weekly 8 --keep-monthly 12
}
if ($LASTEXITCODE -ne 0) { throw "restic forget failed ($LASTEXITCODE)" }

# --- 3. read everything back -------------------------------------------------------------
$checkOk = $null
if (-not $NoCheck) {
  Write-Log '== read-back check (restic check --read-data) =='
  & $restic -r $repo check --read-data 2>&1 | Where-Object { "$_" -notmatch '^\[' } | ForEach-Object { Write-Log "  $_" }
  $checkOk = ($LASTEXITCODE -eq 0)
}
$snaps = @(& $restic -r $repo snapshots --json 2>$null | ConvertFrom-Json)
$newest = $snaps | Sort-Object { ConvertTo-Dto $_.time } | Select-Object -Last 1
$state = @{ lastSnapshot = (ConvertTo-IsoTime $newest.time); snapshots = $snaps.Count; drive = $stick; seenAt = [DateTimeOffset]::Now.ToString('o') }
if ($null -ne $checkOk) { $state.checkOk = $checkOk; $state.checkedAt = [DateTimeOffset]::Now.ToString('o') }
Write-StickState -Path $stateFile -State $state
if ($checkOk -eq $false) {
  throw 'the read-back check FAILED: the stick returned corrupt data. Do not trust it: replace it, -Init the new one and run -DoIt again. stick-state.json records the failure, so the nightly heartbeat keeps alerting until then.'
}

Write-Log '== snapshots on the stick =='
& $restic -r $repo snapshots --compact
Write-Log ''
Write-Log '== DONE. Unplug the stick and keep it somewhere else. =='
