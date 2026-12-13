#  Restore drill: prove a repo can actually be restored FROM the forge, not just that a
#  push once succeeded. Clones a repo from the forge into a temp dir and compares its refs
#  with the local copy. Exit 1 on any mismatch (wire into the weekly job).
#
#  pwsh -NoProfile -File scripts/forge-verify-restore.ps1            # a few small repos
#  pwsh -NoProfile -File scripts/forge-verify-restore.ps1 -Repo vmui
#  pwsh -NoProfile -File scripts/forge-verify-restore.ps1 -All
[CmdletBinding()]
param(
  [string] $Root = 'E:\gh',
  [string] $ForgeHost = 'homepi.taild1532d.ts.net',
  [int]    $ForgePort = 2222,
  [string] $Owner = 'dragos',
  [string[]] $Repo = @(),
  [switch] $All
)
$ErrorActionPreference = 'Stop'
if ($Repo.Count -eq 1 -and $Repo[0] -match ',') { $Repo = @($Repo[0] -split '\s*,\s*') }
$base = "ssh://git@$ForgeHost`:$ForgePort/$Owner"

function Get-RefMap([string]$gitdir) {
  $m = @{}
  foreach ($line in (git -C $gitdir show-ref 2>$null)) {
    $sha, $ref = $line -split ' ', 2
    $ref = $ref.Trim()
    # only heads + tags are mirrored; refs/remotes/* and refs/backup/* are local-only
    if ($ref -match '\^\{\}$') { continue }   # peeled tag refs are remote-only
    if ($ref -match '^refs/(heads|tags)/') { $m[$ref] = $sha.Trim() }
  }
  return $m
}

$targets = if ($Repo.Count) { $Repo } elseif ($All) {
  (Get-ChildItem $Root -Directory -Force | Where-Object { Test-Path (Join-Path $_.FullName '.git') }).Name
} else { @('vmui', 'standard', 'agentq') }

$fail = 0
foreach ($name in $targets) {
  $dir = Join-Path $Root $name
  if (-not (Test-Path (Join-Path $dir '.git'))) { Write-Host "SKIP $name (no local repo)"; continue }
  $forgeName = $name -replace '[^A-Za-z0-9._-]', '-'
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("restore-verify-" + [guid]::NewGuid().ToString('N'))
  try {
    git clone --quiet --mirror "$base/$forgeName.git" $tmp
    if ($LASTEXITCODE -ne 0) { Write-Host "FAIL $name (clone from forge failed)"; $fail++; continue }

    $local = Get-RefMap $dir
    $remote = Get-RefMap $tmp
    $diff = @($local.Keys | Where-Object { -not $remote.ContainsKey($_) -or $remote[$_] -ne $local[$_] })
    if ($diff.Count -eq 0) {
      Write-Host ("PASS {0,-24} {1} refs identical" -f $name, $local.Count)
    } else {
      Write-Host ("FAIL {0,-24} {1} ref(s) differ, e.g. {2}" -f $name, $diff.Count, $diff[0]); $fail++
    }
  } finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

if ($fail) { Write-Host "$fail repo(s) FAILED the restore drill"; exit 1 }
Write-Host 'restore drill OK'
exit 0
