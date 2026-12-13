#  Configure the 3-2-1 OFFSITE leg: a restic repository in object storage (Cloudflare R2 or
#  Backblaze B2), independent of GitHub and of the Pi. It writes the three keys into the
#  gitignored .private/forge.env, then inits the repo and runs a first backup so the copy is
#  real from day one. Forgejo's own mirror stays on the Pi; this is the copy that survives a
#  fire, a theft, or a wiped disk.
#
#  You supply the credentials (create the bucket in the provider console first):
#    R2 : Cloudflare dashboard -> R2 -> create bucket -> Manage R2 API Tokens -> Object Read & Write
#    B2 : Backblaze -> Buckets -> create -> Application Keys -> add a key (show the key once)
#
#  pwsh -NoProfile -File scripts/forge-offsite-setup.ps1 -Provider r2 `
#      -AccountId <cloudflare-account-id> -Bucket vatra-restic `
#      -AccessKey <access-key-id> -SecretKey <secret-access-key>
#  pwsh -NoProfile -File scripts/forge-offsite-setup.ps1 -Check
#  pwsh -NoProfile -File scripts/forge-offsite-setup.ps1 -Remove
[CmdletBinding()]
param(
  [ValidateSet('r2', 'b2', 'gcs')] [string] $Provider = 'r2',
  [string] $AccountId,          # R2: the Cloudflare account id; B2: the key id (cosmetic)
  [string] $Bucket,
  [string] $Path = '/gh',       # GCS only: path inside the bucket
  [switch] $CreateBucket,       # GCS only: create the bucket (needs gcloud + an active billing project)
  [string] $AccessKey,
  [string] $SecretKey,
  [string] $Endpoint,           # override; B2 needs s3.<region>.backblazeb2.com
  [switch] $Check,
  [switch] $Remove
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $root '.private\forge.env'
New-Item -ItemType Directory -Force (Split-Path $envFile) | Out-Null
if (-not (Test-Path $envFile)) { New-Item -ItemType File $envFile | Out-Null }

function Get-Cfg {
  $c = @{}
  Get-Content $envFile | ForEach-Object { if ($_ -match '^([^=]+)=(.*)$') { $c[$matches[1]] = $matches[2] } }
  return $c
}
function Set-Cfg([string]$k, [string]$v) {
  $lines = @(Get-Content $envFile -ErrorAction SilentlyContinue)
  $found = $false
  $out = foreach ($l in $lines) {
    if ($l -match "^$([regex]::Escape($k))=") { $found = $true; "$k=$v" } else { $l }
  }
  if (-not $found) { $out = @($out) + "$k=$v" }
  ($out -join "`n") | Set-Content -NoNewline -Encoding utf8 $envFile
}
function Del-Cfg([string]$k) {
  $lines = @(Get-Content $envFile -ErrorAction SilentlyContinue) | Where-Object { $_ -notmatch "^$([regex]::Escape($k))=" }
  ($lines -join "`n") | Set-Content -NoNewline -Encoding utf8 $envFile
}

$KEYS = 'RESTIC_REPOSITORY_OFFSITE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'

if ($Remove) {
  foreach ($k in $KEYS) { Del-Cfg $k }
  Write-Host "removed the offsite configuration from .private/forge.env (the remote repo is untouched)"
  return
}

$cfg = Get-Cfg
if ($Check) {
  $repo = $cfg['RESTIC_REPOSITORY_OFFSITE']
  if (-not $repo) { Write-Host 'offsite: NOT configured (no RESTIC_REPOSITORY_OFFSITE in .private/forge.env)'; exit 2 }
  Write-Host "offsite repo: $repo"
  $passFile = Join-Path $root '.private\restic-pass'
  $env:RESTIC_PASSWORD_FILE = $passFile
  if ($repo -match '^gs:') {
    Write-Host 'credentials: Application Default Credentials (gcloud)'
  } else {
    $hasKey = [bool]$cfg['AWS_ACCESS_KEY_ID'] -and [bool]$cfg['AWS_SECRET_ACCESS_KEY']
    Write-Host "credentials: $(if ($hasKey) { 'present' } else { 'MISSING' })"
    if (-not $hasKey) { exit 2 }
    $env:AWS_ACCESS_KEY_ID = $cfg['AWS_ACCESS_KEY_ID']
    $env:AWS_SECRET_ACCESS_KEY = $cfg['AWS_SECRET_ACCESS_KEY']
  }
  & restic -r $repo snapshots --compact
  Write-Host "check exit=$LASTEXITCODE"
  return
}

if ($Provider -eq 'gcs') {
  if (-not $Bucket) { throw 'gcs needs -Bucket' }
  if ($CreateBucket) {
    Write-Host "creating bucket gs://$Bucket ..."
    & gcloud storage buckets create "gs://$Bucket" --uniform-bucket-level-access --default-storage-class=STANDARD 2>&1 | Select-Object -Last 3
    if ($LASTEXITCODE -ne 0) { throw "could not create gs://$Bucket (need gcloud + an active billing project: gcloud config set project <p>)" }
  }
  $repo = "gs:$Bucket`:$Path"
  Set-Cfg 'RESTIC_REPOSITORY_OFFSITE' $repo
  Del-Cfg 'AWS_ACCESS_KEY_ID'; Del-Cfg 'AWS_SECRET_ACCESS_KEY'
  Write-Host "wrote the offsite config to .private/forge.env (repo $repo)"
  Write-Host 'note: gs: uses Application Default Credentials - run `gcloud auth application-default login` once if the backup fails with a credentials error.'
  & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'forge-restic.ps1') -Offsite
  if ($LASTEXITCODE -ne 0) { throw "the first offsite backup failed ($LASTEXITCODE)" }
  Write-Host 'offsite copy created. The weekly job now runs it automatically (see forge-mirror-task.ps1).'
  return
}

if (-not $Bucket -or -not $AccessKey -or -not $SecretKey) {
  throw 'needs -Bucket -AccessKey -SecretKey (and -AccountId for R2). See the header for how to create them.'
}

$host = if ($Provider -eq 'r2') {
  if (-not $AccountId) { throw 'r2 needs -AccountId (the Cloudflare account id)' }
  "$AccountId.r2.cloudflarestorage.com"
} else {
  if (-not $Endpoint) { throw 'b2 needs -Endpoint, e.g. s3.eu-central-003.backblazeb2.com' }
  $Endpoint -replace '^https?://', ''
}
$repo = "s3:https://$host/$Bucket"

Set-Cfg 'RESTIC_REPOSITORY_OFFSITE' $repo
Set-Cfg 'AWS_ACCESS_KEY_ID' $AccessKey
Set-Cfg 'AWS_SECRET_ACCESS_KEY' $SecretKey
Write-Host "wrote the offsite config to .private/forge.env (repo $repo)"

# First backup so the copy exists immediately. Uses the same excludes as -Local.
& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'forge-restic.ps1') -Offsite
if ($LASTEXITCODE -ne 0) { throw "the first offsite backup failed ($LASTEXITCODE) - check the keys and the bucket name" }
Write-Host 'offsite copy created. The weekly job now runs it automatically (see forge-mirror-task.ps1).'
Write-Host 'verify anytime with:  pwsh -NoProfile -File scripts/forge-offsite-setup.ps1 -Check'
