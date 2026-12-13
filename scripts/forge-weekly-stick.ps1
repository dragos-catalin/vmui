#  Weekly "hidden stick" backup: a restic repo on a USB stick that you unplug after each
#  run and keep somewhere else (the 3-2-1 offsite-by-physical-separation leg).
#
#  Setup once:  pwsh -NoProfile -File scripts/forge-weekly-stick.ps1 -Init -DriveLetter E
#  Each week :  pwsh -NoProfile -File scripts/forge-weekly-stick.ps1            (auto-detects)
#               pwsh -NoProfile -File scripts/forge-weekly-stick.ps1 -Auto -DoIt  (from the scheduler)
#
#  The stick is identified by a marker file '.forge-stick' at its root, so the drive letter
#  can change. After a successful run the script tells you to unplug it.
[CmdletBinding()]
param(
  [string] $Root = 'E:\gh',
  [string] $DriveLetter,
  [switch] $Init,
  [switch] $DoIt,
  [switch] $Auto,        # unattended: fail quietly if the stick is absent
  [string[]] $Exclude = @(
    # Bare names, no path separator: restic matches those against the BASENAME, which is what
    # "any directory called node_modules, at any depth" needs. The `**/x` form matched nothing
    # on Windows (backslash separators) and silently archived every build tree.
    'node_modules', '.next', '.turbo', '.venv', 'venv', 'dist', 'build', 'target', 'obj',
    '__pycache__', '.pytest_cache', '.pnpm-store', '.pnpm', 'coverage', 'test-results',
    '.copilot-tmp', '.copilot-scratch', '.scratch', '.r5clone', '.git-backup'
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
Write-Host "stick: $stick  repo: $repo"

if (-not $DoIt) {
  Write-Host 'dry: would run'
  Write-Host "  restic -r $repo backup $Root (excludes: $($Exclude.Count))"
  Write-Host "  restic -r $repo forget --prune --keep-weekly 8"
  Write-Host 'add -DoIt to actually run.'
  return
}

$exArgs = @(); foreach ($e in $Exclude) { $exArgs += @('--exclude', $e) }
& $restic (@('-r', $repo, 'backup', $Root, '--host', $env:COMPUTERNAME, '--tag', 'stick') + $exArgs)
if ($LASTEXITCODE -ne 0) { throw "restic backup to stick failed ($LASTEXITCODE)" }
& $restic -r $repo forget --prune --keep-weekly 8 --keep-monthly 12
if ($LASTEXITCODE -ne 0) { throw "restic forget on stick failed ($LASTEXITCODE)" }
Write-Host ''
Write-Host '== DONE. Now UNPLUG the stick and hide it somewhere else. ==' -ForegroundColor Yellow
