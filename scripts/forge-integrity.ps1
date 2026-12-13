#  Integrity check for the homepi Forgejo: git fsck over every mirrored repo + a
#  completeness count (local repos vs repos on the forge). Exit 1 on any problem.
#
#  pwsh -NoProfile -File scripts/forge-integrity.ps1
[CmdletBinding()]
param(
  [string] $Root = 'E:\gh',
  [string] $Pi = 'homepi',
  [string] $ForgeData = '/srv/data/forge/git/repositories',
  [string[]] $Skip = @('_quarantine', 'temp', 'test-results', 'scratch', 'brivio-launch-deploy-wt', 'HIDE-identity-wt')
)
$ErrorActionPreference = 'Stop'
$logDir = Join-Path (Split-Path $PSScriptRoot -Parent) '.copilot-tmp\forge-mirror'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir ("integrity-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
function Log([string]$m) { Write-Host $m; Add-Content $log $m }

$local = (Get-ChildItem $Root -Directory -Force |
  Where-Object { (Test-Path (Join-Path $_.FullName '.git')) -and ($Skip -notcontains $_.Name) }).Count

Log "forge-integrity $(Get-Date -Format o)"
Log "local repos: $local"

# 1. git fsck on the Pi (connectivity-only is fast and catches missing/corrupt objects).
$remoteScript = @'
set -e
base="__BASE__"
n=0; bad=0
for d in "$base"/*/*.git; do
  [ -d "$d" ] || continue
  n=$((n+1))
  # 'dangling' objects are normal after a forced mirror push; only real errors count.
  out=$(git -C "$d" fsck --connectivity-only --no-progress 2>&1 | grep -v '^dangling ' || true)
  if [ -n "$out" ]; then echo "PROBLEM $(basename "$d")"; echo "$out" | head -5; bad=$((bad+1)); fi
done
echo "FORGE_REPOS=$n"
echo "BAD=$bad"
'@ -replace '__BASE__', $ForgeData

# PowerShell pipes CRLF; bash must see LF or it dies on "do\r".
$res = ($remoteScript -replace "`r", '') | ssh -o BatchMode=yes $Pi 'bash -s' 2>&1
$res | ForEach-Object { Log $_ }
$forgeCount = 0; $bad = 0
foreach ($line in $res) {
  if ($line -match '^FORGE_REPOS=(\d+)') { $forgeCount = [int]$matches[1] }
  if ($line -match '^BAD=(\d+)') { $bad = [int]$matches[1] }
}

Log "forge repos: $forgeCount   bad: $bad"
if ($forgeCount -lt $local) { Log "WARN: forge has fewer repos ($forgeCount) than local ($local) — run forge-mirror.ps1" }
if ($bad -gt 0 -or $forgeCount -lt $local) { exit 1 }
Log "integrity OK"
exit 0
