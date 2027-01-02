#  Mirror every repo under E:\gh to the homepi Forgejo (private git server).
#  Adds a `forgejo` remote to each repo and pushes all branches + tags (+ git-lfs),
#  so each project has >=3 copies: this PC + the Pi forge + GitHub (offsite).
#
#  Origin (GitHub) is NEVER touched — repos that deploy from GitHub keep working.
#
#  pwsh -NoProfile -File scripts/forge-mirror.ps1 -DryRun          # show what would change
#  pwsh -NoProfile -File scripts/forge-mirror.ps1                  # sync everything
#  pwsh -NoProfile -File scripts/forge-mirror.ps1 -Only codai,vmui # subset
#  pwsh -NoProfile -File scripts/forge-mirror.ps1 -Verify          # refs-only drift report
#  pwsh -NoProfile -File scripts/forge-mirror.ps1 -Status          # per-repo summary
#
#  Exit 0 = all good, 1 = at least one repo failed (the scheduled-task wrapper emails on non-zero).
[CmdletBinding()]
param(
  [string]   $Root = 'E:\gh',
  [string]   $ForgeHost = 'homepi.taild1532d.ts.net',
  [int]      $ForgePort = 2222,
  [string]   $Owner = 'dragos',
  [string]   $RemoteName = 'forgejo',
  [string[]] $Only = @(),
  [string[]] $Skip = @('_quarantine', 'temp', 'test-results', 'scratch', 'brivio-launch-deploy-wt', 'HIDE-identity-wt'),
  [switch]   $DryRun,
  [switch]   $Force,
  [switch]   $Verify,
  [switch]   $Status,
  [string]   $LogDir = "$PSScriptRoot\..\.copilot-tmp\forge-mirror"
)
$ErrorActionPreference = 'Stop'
if ($Only.Count -eq 1 -and $Only[0] -match ',') { $Only = @($Only[0] -split '\s*,\s*') }
if ($Skip.Count -eq 1 -and $Skip[0] -match ',') { $Skip = @($Skip[0] -split '\s*,\s*') }
$forgeBase = "ssh://git@$ForgeHost`:$ForgePort/$Owner"

# --- collect repos -------------------------------------------------------------------
$repos = Get-ChildItem $Root -Directory -Force |
  Where-Object { (Test-Path (Join-Path $_.FullName '.git')) -and ($Skip -notcontains $_.Name) }
if ($Only.Count) { $repos = $repos | Where-Object { $Only -contains $_.Name } }
$repos = $repos | Sort-Object Name

# git-lfs availability (3 repos use it: marcai, titi, scrin)
$hasLfs = [bool](Get-Command git-lfs -ErrorAction SilentlyContinue) -or ((git lfs version 2>$null) -match 'git-lfs')

function Get-GitRemoteUrl([string]$dir, [string]$name) {
  $u = git -C $dir remote get-url $name 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  return ($u | Select-Object -First 1)
}
function Get-LocalRefs([string]$dir) {
  $map = @{}
  foreach ($line in (git -C $dir show-ref --heads --tags 2>$null)) {
    $sha, $ref = $line -split ' ', 2
    $map[$ref.Trim()] = $sha.Trim()
  }
  return $map
}
function Get-RemoteRefs([string]$url) {
  $map = @{}
  $out = git ls-remote $url 'refs/heads/*' 'refs/tags/*' 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  foreach ($line in $out) {
    $sha, $ref = $line -split "`t", 2
    if (-not $ref) { continue }
    $ref = $ref.Trim()
    # ls-remote also lists peeled tag refs (refs/tags/x^{}); show-ref does not, so ignore
    # them or every repo with an annotated tag looks permanently out of sync.
    if ($ref -match '\^\{\}$') { continue }
    $map[$ref] = $sha.Trim()
  }
  return $map
}
function Test-RepoUsesLfs([string]$dir) {
  if (Test-Path (Join-Path $dir '.git\lfs\objects')) { return $true }
  if (Test-Path (Join-Path $dir '.gitattributes')) {
    return ((Get-Content (Join-Path $dir '.gitattributes') -Raw) -match 'filter=lfs')
  }
  return $false
}

# --- run -----------------------------------------------------------------------------
New-Item -ItemType Directory -Force $LogDir | Out-Null
$log = Join-Path $LogDir ("mirror-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
function Log([string]$m) { Write-Host $m; Add-Content $log $m }

$ok = 0; $pushed = 0; $failed = 0; $noGithub = @(); $failList = @()
Log "forge-mirror $(Get-Date -Format o)  repos=$($repos.Count)  dry=$($DryRun.IsPresent) verify=$($Verify.IsPresent)"
if (-not $hasLfs) { Log "WARN: git-lfs not found on PATH — LFS repos (marcai/titi/scrin) will push pointers only" }

foreach ($r in $repos) {
  $name = $r.Name; $dir = $r.FullName
  $forgeName = $name -replace '[^A-Za-z0-9._-]', '-'   # dirs like "bancai v1" must not carry a space into the URL
  $ghUrl = Get-GitRemoteUrl $dir 'origin'
  if (-not $ghUrl) { $noGithub += $name }

  # ensure the forgejo remote exists and points at the right URL
  $want = "$forgeBase/$forgeName.git"
  $cur = Get-GitRemoteUrl $dir $RemoteName
  if ($cur -ne $want) {
    if ($DryRun) { Log "ADD  $name -> $want" }
    else {
      if ($cur) { git -C $dir remote set-url $RemoteName $want }
      else { git -C $dir remote add $RemoteName $want }
      if ($LASTEXITCODE -ne 0) { $failed++; $failList += $name; Log "FAIL $name (remote add)"; continue }
    }
  }

  if ($Status) {
    $sync = 'unknown'
    $rr = Get-RemoteRefs $want
    if ($rr) {
      $lr = Get-LocalRefs $dir
      $diff = @($lr.Keys | Where-Object { -not $rr.ContainsKey($_) -or $rr[$_] -ne $lr[$_] })
      $sync = if ($diff.Count) { "out-of-sync($($diff.Count))" } else { 'in-sync' }
    } else { $sync = 'no-remote-repo' }
    "{0,-28} {1}" -f $name, $sync | ForEach-Object { Log $_ }
    continue
  }

  # fast skip: identical heads+tags means nothing to push
  if (-not $Force) {
    $lr = Get-LocalRefs $dir
    $rr = Get-RemoteRefs $want
    if ($rr) {
      $changed = @($lr.Keys | Where-Object { -not $rr.ContainsKey($_) -or $rr[$_] -ne $lr[$_] })
      $stale = @($rr.Keys | Where-Object { -not $lr.ContainsKey($_) })     # refs to prune
      if ($changed.Count -eq 0 -and $stale.Count -eq 0) {
        if ($Verify) { Log "OK   $name (in sync)" }
        $ok++; continue
      }
    }
  }

  if ($Verify) { Log "DRIFT $name"; $failed++; $failList += $name; continue }
  if ($DryRun) { Log "PUSH $name -> $want"; $pushed++; continue }

  # push all branches + tags; prune branches deleted locally. NOT forced: the forge is a
  # mirror for most repos, but for a repo whose main lives ON the forge (no GitHub origin,
  # e.g. uvocash/arki) a stale local clone must never rewind it - a non-fast-forward push
  # now fails loudly instead (2027-01-02: a forced mirror push rewound uvocash's main to a
  # 10-hour-old commit; the refs of a WIP clone are not an authority). --no-verify skips
  # the repo's OWN pre-push hook (husky), which is meant for the real upstream and often
  # fails locally.
  # The FIRST push to a brand-new repo (push-to-create) can fail while the repo is being
  # initialised, so retry.
  $pushOk = $false; $out = @()
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    $pushArgs = @('-C', $dir, 'push', '--no-verify', '--prune', $RemoteName,
                  'refs/heads/*:refs/heads/*', 'refs/tags/*:refs/tags/*')
    $out = & git @pushArgs 2>&1
    if ($LASTEXITCODE -eq 0) { $pushOk = $true; break }
    if ($attempt -lt 3) { Start-Sleep -Seconds 3 }
  }
  if (-not $pushOk) {
    $failed++; $failList += $name
    Log "FAIL $name`n      $($out | Select-Object -Last 4 | ForEach-Object { $_.ToString().Trim() } | Out-String -Width 200)"
    continue
  }

  # git-lfs objects travel out-of-band
  if ($hasLfs -and (Test-RepoUsesLfs $dir)) {
    $lfs = git -C $dir lfs push --all $RemoteName 2>&1
    if ($LASTEXITCODE -ne 0) { Log "WARN $name (lfs): $($lfs | Select-Object -Last 2)" }
  }

  $pushed++
  Log "ok   $name"
}

Log ""
Log ("done: ok=$ok pushed=$pushed failed=$failed  log=" + $log)
if ($noGithub.Count) {
  Log ("repos WITHOUT a GitHub origin (only on the PC + forge): " + ($noGithub -join ', '))
}
if ($failList.Count) { Log ("FAILED: " + ($failList -join ', ')); exit 1 }
exit 0
