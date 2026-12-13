#  One-time Forgejo setup: generate an admin API token and register your SSH public key,
#  so `git push` over ssh://git@host:2222 works from this machine. Idempotent.
#
#  pwsh -NoProfile -File scripts/forge-init.ps1
#  pwsh -NoProfile -File scripts/forge-init.ps1 -KeyFile ~\.ssh\id_ed25519.pub
[CmdletBinding()]
param(
  [string] $Pi = 'homepi',
  [string] $BaseUrl = 'http://homepi.taild1532d.ts.net:3000',
  [string] $KeyFile = "$env:USERPROFILE\.ssh\id_ed25519.pub",
  [string] $KeyTitle = "pc-$env:COMPUTERNAME"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$credFile = Join-Path $root '.private\forge.env'

$cfg = @{}
if (Test-Path $credFile) { Get-Content $credFile | ForEach-Object { if ($_ -match '^([^=]+)=(.*)$') { $cfg[$matches[1]] = $matches[2] } } }
$adminUser = $cfg['FORGEJO_ADMIN_USER']; if (-not $adminUser) { $adminUser = 'dragos' }

# 1. token
if (-not $cfg['FORGEJO_TOKEN']) {
  Write-Host 'generating admin API token...'
  $tok = (ssh -o BatchMode=yes $Pi "docker exec -u git forgejo forgejo admin user generate-access-token -u '$adminUser' -t 'mirror' --raw --scopes all").Trim()
  if (-not $tok -or $tok -match 'error|Error') { throw "token generation failed: $tok" }
  Add-Content -Encoding utf8 $credFile "FORGEJO_TOKEN=$tok"
  $cfg['FORGEJO_TOKEN'] = $tok
  Write-Host 'token stored in .private/forge.env'
}
$token = $cfg['FORGEJO_TOKEN']
$headers = @{ Authorization = "token $token" }

# 2. ssh key
if (-not (Test-Path $KeyFile)) {
  $alt = Get-ChildItem "$env:USERPROFILE\.ssh\*.pub" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($alt) { $KeyFile = $alt.FullName } else { throw "no public key found; pass -KeyFile" }
}
$pub = (Get-Content $KeyFile -Raw).Trim()
Write-Host "using key: $KeyFile"

$existing = $null
try { $existing = Invoke-RestMethod -Uri "$BaseUrl/api/v1/user/keys" -Headers $headers -TimeoutSec 20 } catch { Write-Warning "listing keys failed: $($_.Exception.Message)" }
$already = $false
foreach ($k in @($existing)) { if ($k.key -and ($k.key.Trim() -eq $pub)) { $already = $true } }

if ($already) {
  Write-Host 'SSH key already registered.'
} else {
  $body = @{ title = $KeyTitle; key = $pub } | ConvertTo-Json
  try {
    Invoke-RestMethod -Uri "$BaseUrl/api/v1/user/keys" -Method Post -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 20 | Out-Null
    Write-Host "SSH key registered as '$KeyTitle'."
  } catch { throw "adding key failed: $($_.Exception.Message)" }
}

# 3. sanity: can we ssh to the forge's git server?
$probe = ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -p 2222 -T "git@homepi.taild1532d.ts.net" 2>&1
Write-Host ('ssh probe: ' + (($probe | Select-Object -First 1) -replace '`n', ' '))
Write-Host 'done. Next: pwsh -NoProfile -File scripts/forge-mirror.ps1 -Only vmui'
