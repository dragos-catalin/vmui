#  Deploy / update the homepi Forgejo git forge (the private git server).
#  Data lives on the microSD "data" disk (/srv/data/forge); the compose file lives on
#  the root disk (/srv/homepi/forge) so a card swap never loses the config.
#
#  pwsh -NoProfile -File scripts/forge-deploy.ps1            # deploy or update
#  pwsh -NoProfile -File scripts/forge-deploy.ps1 -Status    # just show state
#  pwsh -NoProfile -File scripts/forge-deploy.ps1 -RotateAdmin
#
#  Idempotent: re-run after editing pi/forge/compose.yaml to pick up the change.
[CmdletBinding()]
param(
  [string] $Pi = 'homepi',
  [switch] $Status,
  [switch] $RotateAdmin
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent          # repo root
$composeSrc = Join-Path $root 'pi\forge\compose.yaml'
$remoteComposeDir = '/srv/homepi/forge'
$dataDir = '/srv/data/forge'
$credFile = Join-Path $root '.private\forge.env'  # gitignored

function Invoke-Pi([string] $cmd) { ssh -o BatchMode=yes $Pi $cmd; if ($LASTEXITCODE -ne 0) { throw "pi command failed ($LASTEXITCODE): $cmd" } }

if ($Status) {
  Invoke-Pi "echo '--- mount ---'; df -h $dataDir | tail -1; echo '--- container ---'; docker ps --filter name=forgejo --format '{{.Names}} {{.Status}} {{.Image}}'; echo '--- health ---'; curl -fsS -o /dev/null -w 'http %{http_code}\n' http://127.0.0.1:3000/api/healthz || true; echo '--- disk ---'; du -sh $dataDir 2>/dev/null"
  return
}

# 1. The data disk must be mounted (pi/sd-as-data.sh formats + mounts it at /srv/data).
Invoke-Pi "findmnt -n /srv/data >/dev/null 2>&1 || { echo 'ERROR: /srv/data is not a mount point. Run pi/sd-as-data.sh on the Pi first.' >&2; exit 1; }"

# 2. Admin credentials — generated once, kept in .private/forge.env (never committed).
$envMap = @{}
if (Test-Path $credFile) {
  Get-Content $credFile | ForEach-Object { if ($_ -match '^([^=]+)=(.*)$') { $envMap[$matches[1]] = $matches[2] } }
} else {
  $envMap['FORGEJO_ADMIN_USER'] = 'dragos'
  $envMap['FORGEJO_ADMIN_EMAIL'] = (git config --global user.email 2>$null)
  if (-not $envMap['FORGEJO_ADMIN_EMAIL']) { $envMap['FORGEJO_ADMIN_EMAIL'] = 'dragos@homepi.local' }
  $envMap['FORGEJO_ADMIN_PASSWORD'] = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 28 | ForEach-Object { [char]$_ })
  New-Item -ItemType Directory -Force (Split-Path $credFile) | Out-Null
  $envMap.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" } | Set-Content -Encoding utf8 $credFile
  Write-Host 'Generated admin credentials -> .private/forge.env  (save them in your password manager)'
}
$adminUser = $envMap['FORGEJO_ADMIN_USER']
$adminPass = $envMap['FORGEJO_ADMIN_PASSWORD']
$adminEmail = $envMap['FORGEJO_ADMIN_EMAIL']

if ($RotateAdmin) {
  $adminPass = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 28 | ForEach-Object { [char]$_ })
  (Get-Content $credFile) -replace '^FORGEJO_ADMIN_PASSWORD=.*', "FORGEJO_ADMIN_PASSWORD=$adminPass" | Set-Content -Encoding utf8 $credFile
}

# 3. Push compose + prepare dirs.
Invoke-Pi "sudo mkdir -p $dataDir && sudo chown 1000:1000 $dataDir && mkdir -p $remoteComposeDir"
scp -q -o BatchMode=yes $composeSrc "${Pi}:$remoteComposeDir/compose.yaml"
if ($LASTEXITCODE -ne 0) { throw "scp compose failed ($LASTEXITCODE)" }

# 4. Up.
Write-Host "starting forgejo..."
Invoke-Pi "cd $remoteComposeDir && docker compose up -d --remove-orphans 2>&1 | tail -5"

# 5. Wait for health, then ensure the admin user exists.
Write-Host "waiting for health..."
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 4
  $code = (ssh -o BatchMode=yes $Pi "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/healthz").Trim()
  if ($code -eq '200') { $ok = $true; break }
}
if (-not $ok) { throw "forgejo did not become healthy; check: ssh $Pi 'docker logs --tail 50 forgejo'" }

$hasUser = (ssh -o BatchMode=yes $Pi "docker exec -u git forgejo forgejo admin user list 2>/dev/null | grep -qw '$adminUser' && echo yes || echo no").Trim()
if ($hasUser -ne 'yes') {
  Write-Host "creating admin user '$adminUser'..."
  Invoke-Pi "docker exec -u git forgejo forgejo admin user create --admin --username '$adminUser' --password '$adminPass' --email '$adminEmail' --must-change-password=false 2>&1 | tail -3"
} elseif ($RotateAdmin) {
  Write-Host "rotating password for '$adminUser'..."
  Invoke-Pi "docker exec -u git forgejo forgejo admin user change-password --username '$adminUser' --password '$adminPass' 2>&1 | tail -3"
}

Write-Host ""
Write-Host "Forgejo is up:" -ForegroundColor Green
Write-Host "  web:  http://homepi.taild1532d.ts.net:3000/   (LAN: http://192.168.100.232:3000/)"
Write-Host "  ssh:  ssh://git@homepi.taild1532d.ts.net:2222/<owner>/<repo>.git"
Write-Host "  user: $adminUser  (password in .private/forge.env)"
Write-Host ""
Write-Host "Next: add your SSH public key (UI -> Settings -> SSH/GPG Keys), then run:"
Write-Host "  pwsh -NoProfile -File scripts/forge-mirror.ps1 -DryRun"
