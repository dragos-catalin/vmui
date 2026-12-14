# vatra.dragoscatalin.ro pe LB HTTPS global -> NEG serverless -> Cloud Run `vatra-demo`.
# Ruta aleasa de owner 2026-12-14 (maparile de domeniu Cloud Run sunt 501 in europe-central2).
# Idempotent: fiecare pas verifica intai existenta, deci o rerulare nu creeaza duplicate.
# Nu scrie DNS: tokenul disponibil (brv_dns_...) e limitat la TXT _acme-challenge*, deci
# inregistrarea o adauga owner-ul. Scriptul tipareste exact ce trebuie scris.
$ErrorActionPreference = 'Stop'
$proj = 'dragos-devcloud'
$region = 'europe-central2'
$service = 'vatra-demo'
$domain = 'vatra.dragoscatalin.ro'
$ipName = 'vatra-demo-ip'
$negName = 'vatra-demo-neg'
$backend = 'vatra-demo-backend'
$urlmap = 'vatra-demo-urlmap'
$cert = 'vatra-demo-cert'
$proxy = 'vatra-demo-proxy'
$rule = 'vatra-demo-rule'

function Run($label, $script) {
  Write-Output "== $label"
  & ([ScriptBlock]::Create($script))
  if ($LASTEXITCODE -ne 0) { throw "step failed: $label" }
}

Write-Output "== 0. the service we are fronting"
Run "service $service in $region" "gcloud run services describe $service --region $region --project $proj --format='value(status.url)' --quiet"

Run "reserve a global IPv4 address ($ipName)" @"
if (-not (gcloud compute addresses describe $ipName --global --project $proj --quiet 2>`$null)) {
  gcloud compute addresses create $ipName --global --project $proj --quiet
}
"@

Run "serverless NEG -> $service" @"
if (-not (gcloud compute network-endpoint-groups describe $negName --region $region --project $proj --quiet 2>`$null)) {
  gcloud compute network-endpoint-groups create $negName --region $region --project $proj ``
    --network-endpoint-type=serverless --cloud-run-service=$service --quiet
}
"@

Run "backend service" @"
if (-not (gcloud compute backend-services describe $backend --global --project $proj --quiet 2>`$null)) {
  gcloud compute backend-services create $backend --global --project $proj ``
    --load-balancing-scheme=EXTERNAL_MANAGED --quiet
  gcloud compute backend-services add-backend $backend --global --project $proj ``
    --network-endpoint-group=$negName --network-endpoint-group-region=$region --quiet
}
"@

Run "URL map" @"
if (-not (gcloud compute url-maps describe $urlmap --global --project $proj --quiet 2>`$null)) {
  gcloud compute url-maps create $urlmap --global --project $proj --default-service=$backend --quiet
}
"@

Run "managed certificate (stays PROVISIONING until DNS points here)" @"
if (-not (gcloud compute ssl-certificates describe $cert --global --project $proj --quiet 2>`$null)) {
  gcloud compute ssl-certificates create $cert --global --project $proj --domains=$domain --quiet
}
"@

Run "HTTPS proxy" @"
if (-not (gcloud compute target-https-proxies describe $proxy --global --project $proj --quiet 2>`$null)) {
  gcloud compute target-https-proxies create $proxy --global --project $proj ``
    --url-map=$urlmap --ssl-certificates=$cert --quiet
}
"@

Run "forwarding rule on 443" @"
if (-not (gcloud compute forwarding-rules describe $rule --global --project $proj --quiet 2>`$null)) {
  gcloud compute forwarding-rules create $rule --global --project $proj ``
    --target-https-proxy=$proxy --address=$ipName --ports=443 --load-balancing-scheme=EXTERNAL_MANAGED --quiet
}
"@

$ip = (gcloud compute addresses describe $ipName --global --project $proj --format='value(address)' --quiet).Trim()
$certState = (gcloud compute ssl-certificates describe $cert --global --project $proj --format='value(managed.status)' --quiet).Trim()
Write-Output ''
Write-Output '=================== STATE ==================='
Write-Output "reserved IP            : $ip"
Write-Output "managed cert status    : $certState   (ACTIVE only after the DNS record resolves here)"
Write-Output ''
Write-Output 'THE ONE OWNER STEP - add this DNS record:'
Write-Output "    A   vatra   $ip   (TTL 300)      # vatra.dragoscatalin.ro -> the load balancer"
Write-Output ''
Write-Output 'Then the switch is made by: pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1 -Apply'
Write-Output '  (it probes the domain page and refuses to touch any URL until it answers 2xx)'
Write-Output '============================================='
