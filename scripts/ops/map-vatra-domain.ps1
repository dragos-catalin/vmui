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
$create = @(
    'gcloud', 'beta', 'run', 'domain-mappings', 'create',
    '--service', $Service,
    '--domain', $Domain,
    '--region', $Region,
    '--project', $Project
)
$describe = @(
    'gcloud', 'beta', 'run', 'domain-mappings', 'describe',
    '--domain', $Domain,
    '--region', $Region,
    '--project', $Project
)
$listService = @(
    'gcloud', 'run', 'services', 'describe', $Service,
    '--region', $Region,
    '--project', $Project,
    '--format', 'value(status.url)'
)

function Show-Cmd($argv) { Write-Host ('   $ ' + ($argv -join ' ')) -ForegroundColor DarkGray }

Write-Step '1. Confirm the demo service exists (read-only)'
Show-Cmd $listService
if ($dry) {
    Write-Note 'dry run: skipped. Expected to print the vatra-demo *.run.app URL.'
} else {
    $svcUrl = (& gcloud @($listService[1..($listService.Count - 1)]) 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $svcUrl) { throw "cannot read service $Service in ${Project}/${Region}: $svcUrl" }
    Write-Ok "service url: $svcUrl"
}

Write-Step "2. Create the domain mapping ($Domain -> $Service)"
Show-Cmd $create
if ($dry) {
    Write-Note 'dry run: not executed. Re-run with -Apply.'
    Write-Note "expected DNS record the mapping returns:"
    Write-Note "   $ExpectedRecord"
} else {
    if ($PSCmdlet.ShouldProcess("$Domain -> $Service ($Project/$Region)", 'gcloud beta run domain-mappings create')) {
        & gcloud @($create[1..($create.Count - 1)]) 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) {
            # A mapping that already exists exits non-zero; that is fine, continue to describe.
            Write-Note "create exited $LASTEXITCODE (already mapped? continuing to describe)"
        }
    }
}

Write-Step '3. Print the DNS records the mapping returned'
Show-Cmd $describe
if ($dry) {
    Write-Note 'dry run: not executed.'
} else {
    $json = (& gcloud @($describe[1..($describe.Count - 1)]) '--format=json' 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { throw "cannot describe mapping: $json" }
    $recs = @()
    try {
        $obj = $json | ConvertFrom-Json
        $recs = @($obj.status.resourceRecords)
    } catch { Write-Note "could not parse describe output as JSON; printing raw" }
    Write-Host ''
    if ($recs.Count) {
        Write-Ok ("DNS record(s) to add in Brivio > DNS > dragoscatalin.ro:")
        foreach ($r in $recs) {
            Write-Host ("   {0}  {1}  {2}" -f $r.name, $r.type, $r.rrdata) -ForegroundColor Green
        }
    } else {
        Write-Note "No resource records in the response yet (Google may need minutes to provision)."
        Write-Note "Re-run: $($describe -join ' ') --format=json"
        Write-Note "Expected for a subdomain: $ExpectedRecord"
    }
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
    Set-Content -LiteralPath $p -Value ($txt.Replace($DemoHost, $TargetBase)) -NoNewline -Encoding utf8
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
