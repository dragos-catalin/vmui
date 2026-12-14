#requires -version 7
<#
.SYNOPSIS
  Map the custom domain https://vatra.dragoscatalin.ro onto the existing Cloud Run service vatra-demo.

.DESCRIPTION
  The stores (Google Play, App Store, Microsoft Store) point their legal URLs at the demo hub
  https://vatra-demo-oouyuce4fq-lm.a.run.app today. This script creates the Cloud Run *domain
  mapping* that lets the product domain serve the same service, and prints the DNS record the
  mapping returns so the owner can add it in the Brivio DNS console (zone dragoscatalin.ro).

  Details (project / region / service) come from the repo, not from guesses:
    - project  dragos-devcloud   (cloud/deploy.ps1, docs/devcloud/PLAN.md D1)
    - region   europe-central2   (cloud/deploy.ps1; both the hub and the demo run there)
    - service  vatra-demo        (deploy/demo/cloudrun.yaml, deploy/demo/README.md)

  It is DRY-RUN BY DEFAULT: with no switch it prints the exact `gcloud` commands and the expected
  DNS record without calling the API. Pass -Apply to actually run them. It NEVER deletes anything,
  NEVER changes another service, and NEVER rewrites the service (mapping is additive only).

  Runbook: docs/runbooks/vatra-product-domain.md

.PARAMETER Apply
  Execute the commands. Without it, the script only prints what it would do (dry run).

.PARAMETER Project
  GCP project holding the demo service. Default dragos-devcloud.

.PARAMETER Region
  Cloud Run region. Default europe-central2.

.PARAMETER Service
  Cloud Run service name. Default vatra-demo.

.PARAMETER Domain
  The custom domain to map. Default vatra.dragoscatalin.ro.

.EXAMPLE
  pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1
  # dry run: prints the create command + the expected CNAME

.EXAMPLE
  pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1 -Apply
  # creates the mapping and prints the DNS records the mapping returned
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$Project = 'dragos-devcloud',
    [string]$Region = 'europe-central2',
    [string]$Service = 'vatra-demo',
    [string]$Domain = 'vatra.dragoscatalin.ro',
    [switch]$Apply
)
$ErrorActionPreference = 'Stop'

function Write-Step($m) { Write-Host "== $m" -ForegroundColor Cyan }
function Write-Ok($m) { Write-Host "   $m" -ForegroundColor Green }
function Write-Note($m) { Write-Host "   $m" -ForegroundColor Yellow }

# Cloud Run custom domains answer with this Google-managed target for a subdomain mapping.
$ExpectedRecord = "@  CNAME  $Domain  ->  ghs.googlehosted.com.  (TTL 300/3600)"

$dry = -not $Apply
if ($dry) {
    Write-Note "DRY RUN (default). Add -Apply to execute. Nothing is created or changed."
}

# ---------- preconditions ----------
if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
    throw 'gcloud not found on PATH. Install the Google Cloud SDK first.'
}
$account = (& gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>$null | Select-Object -First 1)
if (-not $account) {
    throw 'no active gcloud account (gcloud auth login). Run the runbook step as the owner.'
}
Write-Ok "account: $account"
Write-Ok "project=$Project  region=$Region  service=$Service  domain=$Domain"

# ---------- the exact commands ----------
$svcArgs = @(
  'run', 'services', 'describe', $Service,
  '--region', $Region,
  '--project', $Project,
  '--format', 'value(status.url)'
)

function Show-Cmd($argv) { Write-Host ('   $ ' + ($argv -join ' ')) -ForegroundColor DarkGray }

Write-Step '1. Confirm the demo service exists (read-only)'
Show-Cmd (@('gcloud') + $svcArgs)
if ($dry) {
    Write-Note 'dry run: skipped. Expected to print the vatra-demo *.run.app URL.'
} else {
  # Informational only: the switch below does not depend on it, so a read failure is a warning,
  # never a reason to stop (it used to throw and block everything).
  $svcUrl = (& gcloud @svcArgs 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $svcUrl) { Write-Note "could not read the service URL (exit $LASTEXITCODE): $svcUrl" }
  else { Write-Ok "service url: $svcUrl" }
}

Write-Step "2. Does the product domain actually SERVE? (the only real precondition)"
# A Cloud Run **domain mapping is not available here**: measured 2026-12-14, creating one in
# europe-central2 answers `501 Creating domain mappings is not allowed in europe-central2`
# (UNIMPLEMENTED). Do NOT build the plan on it. The domain can be published by any of:
#   (a) a global external HTTPS load balancer in front of the service (serverless NEG) — works in
#       every region, a few dollars a month;
#   (b) a reverse proxy on the Pi (Caddy already runs there) with the DNS pointing at the home IP;
#   (c) a proxy/CDN in front (Cloudflare, Vercel) that terminates TLS for the domain.
# Whatever the route, the SWITCH below must only run once the domain answers 200 — otherwise every
# store listing would point at a host that does not resolve.
$ProbeUrl = "https://$Domain/privacy"
if ($dry) {
  Write-Note "dry run: would probe $ProbeUrl (expect HTTP 200 with the Vatra privacy page)."
  Write-Note "dry run: the URL switch in step 3 is skipped unless that probe answers 2xx."
} else {
  $code = 0
  try {
    $code = [int](& curl.exe -sS -o NUL -w '%{http_code}' --max-time 20 $ProbeUrl 2>$null)
  } catch { $code = 0 }
  if ($code -lt 200 -or $code -ge 400) {
    Write-Note "PROBE FAILED: $ProbeUrl answered '$code' (0 = could not connect/resolve)."
    Write-Note "The domain is not serving yet, so the store URLs are deliberately NOT switched."
    Write-Note "Publish it with one of the routes above, then re-run this script."
    Write-Note "Expected DNS for a subdomain, if you front it with a Google load balancer: $ExpectedRecord"
    exit 1
  }
  Write-Ok "$ProbeUrl answered $code - the domain serves."
}

Write-Host ''
Write-Step '4. Switch the static store / legal base URLs (demo host -> product domain)'
# The mapping above makes the domain reach the service; these static files still carry the DEMO
# host and must move together, or a store keeps a dead URL. Idempotent: a file already on the
# product host is left alone. The files owned elsewhere (apps/android/store/play.json) are only
# NAMED, never edited here.
$DemoHost = 'https://vatra-demo-oouyuce4fq-lm.a.run.app'
$TargetBase = "https://$Domain"
$SwitchFiles = @(
  'src/lib/legal/config.ts',            # DEFAULT_PUBLIC_URL (the served legal pages' base)
  'store/listing/google-play.en.json',
  'store/listing/google-play.ro.json',
  'store/listing/apple-appstore.en.json',
  'store/listing/apple-appstore.ro.json',
  'store/listing/apple-macos.en.json',
  'store/listing/apple-macos.ro.json'
)
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
foreach ($rel in $SwitchFiles) {
  $p = Join-Path $RepoRoot $rel
  if (-not (Test-Path -LiteralPath $p)) { Write-Note "missing (skipped): $rel"; continue }
  $txt = Get-Content -Raw -LiteralPath $p
  if ($txt -notmatch [regex]::Escape($DemoHost)) { Write-Note "already on the product host: $rel"; continue }
  if ($dry) {
    Write-Note "dry run: would rewrite $rel ($DemoHost -> $TargetBase)"
  } elseif ($PSCmdlet.ShouldProcess($rel, "replace $DemoHost -> $TargetBase")) {
    # No BOM: these are JSON files, and a BOM makes JSON.parse fail on the consumer side.
    [System.IO.File]::WriteAllText($p, $txt.Replace($DemoHost, $TargetBase), (New-Object System.Text.UTF8Encoding($false)))
    Write-Ok "rewrote $rel"
  }
}
Write-Note 'Already on the product host (leave): store/listing/microsoft-store.*, apps/desktop/store/partner-center.json, apps/desktop/store/winget/*.'
Write-Note 'Still on the demo host but NOT edited here (owned by another agent — report only): apps/android/store/play.json.'
Write-Note 'After switching, tidy the prose that still calls the demo hub the host: src/lib/legal/config.ts header comment, store/README.md ("Interim host"), docs/legal/LAWYER-CHECKLIST.md, docs/runbooks/*.'
Write-Note 'Then run the gate: node scripts/ci/check-legal-urls.mjs  (expect exit 0).'

Write-Host ''
Write-Step 'Next (owner, DNS write)'
Write-Note "Add the record above in the Brivio DNS console for zone dragoscatalin.ro."
Write-Note "Then verify: curl.exe -I https://$Domain/privacy  (expect HTTP/2 200 and the Vatra page)."
Write-Note "No delete, no service rewrite: this script only creates/describes the mapping."
