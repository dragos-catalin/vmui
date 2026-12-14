# Deploys the Vatra demo hub (`vatra-demo`, Cloud Run) from the current commit: build the image in
# Cloud Build, pin the digest, apply deploy/demo/cloudrun.yaml, reopen public access, verify live.
#
# Run it from the CLEAN worktree the deploy guard gives you (never from the shared clone):
#   pwsh -NoProfile -File "$env:USERPROFILE\.copilot\hooks\deploy-clean.ps1" `
#     -Command 'pwsh -NoProfile -File scripts/ops/deploy-demo-hub.ps1'
#
# Why a script: deploy/demo/README.md used to ask a human to hand-paste a digest into a YAML and then
# run two gcloud commands, which is exactly where a stale image or a forgotten IAM binding creeps in.
[CmdletBinding()]
param(
  [string]$Project = 'dragos-devcloud',
  [string]$Region = 'europe-central2',
  [string]$Repo = 'vatra',
  [string]$Service = 'vatra-demo',
  [string]$ImageName = 'hub',
  [string]$HubName = 'Vatra Home',
  [string]$Tag = '',
  [switch]$SkipBuild,
  # Cloud Build fails this image at `next build` (exit 1 with no message, ~16 min in, twice — while the
  # SAME command exits 0 on this machine), so the default is to build with the local Docker daemon and
  # push. Use -Cloud only to retry the cloud path once someone has diagnosed that difference.
  [switch]$Cloud
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

if (-not $Tag) { $Tag = (git rev-parse --short HEAD).Trim() }
$image = "$Region-docker.pkg.dev/$Project/$Repo/$ImageName"

# Named Invoke-Gcloud on purpose: a function called `Gcloud` SHADOWS the gcloud.cmd on PATH
# (PowerShell is case-insensitive), so `& gcloud` inside it recursed until "call depth overflow".
# The parameter is NOT `$Args`: that is PowerShell's automatic argument array, and a function that
# declares it splats the WRONG (empty) array, which is how `gcloud` printed its top-level usage.
function Invoke-Gcloud { param([string[]]$CmdArgs)
  $out = & gcloud @CmdArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "gcloud $($CmdArgs -join ' ') failed:`n$($out -join "`n")" }
  return $out
}

$dirty = (git status --porcelain | Measure-Object).Count
if ($dirty -gt 0) { Write-Warning "$dirty path(s) uncommitted in the working tree; the image is built from the TREE, so they WILL be baked in." }

if (-not $SkipBuild) {
  if ($Cloud) {
    Write-Host "== building $image`:$Tag in Cloud Build with BuildKit"
    # --config, not --tag: the Dockerfile's `RUN --mount=type=cache` needs BuildKit, and --tag builds
    # with the legacy builder, which dies on the first cache mount.
    Invoke-Gcloud @('builds', 'submit', '--config', 'deploy/demo/cloudbuild.yaml', '--substitutions', "_IMAGE=$image`:$Tag",
      '--project', $Project, '--suppress-logs', '.') | Out-Null
    Write-Host '== build submitted'
  }
  else {
    Write-Host "== building $image`:$Tag with the LOCAL docker daemon (BuildKit) and pushing"
    # The Dockerfile's `RUN --mount=type=cache` needs BuildKit; the docker driver in Docker Desktop 29
    # is BuildKit by default. --push needs a registry the daemon can authenticate to — gcloud's
    # credential helper is configured by `gcloud auth configure-docker <region>-docker.pkg.dev`.
    & docker buildx build --platform linux/amd64 --tag "$image`:$Tag" --push .
    if ($LASTEXITCODE -ne 0) { throw "docker buildx build --push failed (exit $LASTEXITCODE)" }
    Write-Host '== pushed'
  }
}

$digest = (Invoke-Gcloud @('artifacts', 'docker', 'images', 'describe', "$image`:$Tag", '--project', $Project, '--format=value(image_summary.digest)') | Select-Object -First 1).Trim()
if (-not $digest -or -not $digest.StartsWith('sha256:')) { throw "could not resolve a digest for $image`:$Tag (got '$digest')" }
Write-Host "== digest $digest"

$yaml = Get-Content deploy/demo/cloudrun.yaml -Raw
$rendered = $yaml.Replace('${IMAGE}', "$image@$digest").Replace('${HUB_NAME}', $HubName)
if ($rendered -match '\$\{') { throw 'an unsubstituted ${...} placeholder is left in the rendered service description' }
$tmp = Join-Path $env:TEMP "vatra-demo-$Tag.yaml"
Set-Content -Path $tmp -Value $rendered -NoNewline

Write-Host '== applying the service description'
# The runtime service account must be able to READ the two secrets, or every new revision fails with
# "Permission denied on secret ... for Revision service account ...". Measured 2026-12-14: the grant
# was missing, and the running revision survived only on the value its instances had already read —
# the next cold start would have failed to boot. Idempotent, so it runs on every deploy.
$runtimeSa = (Invoke-Gcloud @('run', 'services', 'describe', $Service, '--project', $Project, '--region', $Region,
    '--format=value(spec.template.spec.serviceAccountName)') | Select-Object -First 1).Trim()
if (-not $runtimeSa) { $runtimeSa = "$((Invoke-Gcloud @('config', 'get-value', 'project', '--project', $Project) | Select-Object -First 1).Trim().Replace(':', ''))-compute@developer.gserviceaccount.com" }
if (-not $runtimeSa) {
  $number = (Invoke-Gcloud @('projects', 'describe', $Project, '--format=value(projectNumber)') | Select-Object -First 1).Trim()
  $runtimeSa = "$number-compute@developer.gserviceaccount.com"
}
if (-not $runtimeSa) { throw 'could not determine the runtime service account of the service' }
foreach ($secret in @('vatra-demo-review-password', 'vatra-demo-invite')) {
  Invoke-Gcloud @('secrets', 'add-iam-policy-binding', $secret, '--member', "serviceAccount:$runtimeSa",
    '--role', 'roles/secretmanager.secretAccessor', '--project', $Project) | Out-Null
  Write-Host "== $runtimeSa can read $secret"
}
Invoke-Gcloud @('run', 'services', 'replace', $tmp, '--project', $Project, '--region', $Region) | Out-Null
Invoke-Gcloud @('run', 'services', 'add-iam-policy-binding', $Service, '--member', 'allUsers', '--role', 'roles/run.invoker',
  '--project', $Project, '--region', $Region) | Out-Null

$url = (Invoke-Gcloud @('run', 'services', 'describe', $Service, '--project', $Project, '--region', $Region, '--format=value(status.url)') | Select-Object -First 1).Trim()
Write-Host "== $url"

# Verify by the thing the app actually reads: the hub's own name on /api/discover. Cloud Run keeps
# serving the OLD revision until the new one is ready, so a single curl would prove nothing.
Write-Host '== waiting for /api/discover to answer with the new name'
$ok = $false
foreach ($i in 1..40) {
  Start-Sleep -Seconds 5
  try { $card = (Invoke-WebRequest -UseBasicParsing -Uri "$url/api/discover" -TimeoutSec 10).Content | ConvertFrom-Json } catch { continue }
  if ($card.host -eq $HubName) {
    Write-Host "== VERIFIED host='$($card.host)' version='$($card.version)' apiVersion=$($card.apiVersion)"
    $ok = $true
    break
  }
  Write-Host "   still '$($card.host)' (attempt $i)"
}
if (-not $ok) { throw "the live hub never reported host='$HubName'; check the revision and the VATRA_HUB_NAME env var" }
Write-Host '== done'
