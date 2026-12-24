<#
  devcloud: ci-controller queue alert = log-based metric ci_reconcile_queued + alert policy 'devcloud CI queue > 15 for 10 min'.
  pwsh -NoProfile -File infra/devcloud/monitoring/queue-alert.ps1           # create or update both (idempotent)
  pwsh -NoProfile -File infra/devcloud/monitoring/queue-alert.ps1 -Verify   # print what is deployed, change nothing
  Definitions live next to this script: ci-reconcile-queued.metric.yaml, queue-alert.policy.json.
  Notification channels: every channel in the project is attached at apply time (none -> policy without channels).
#>
param([switch]$Verify, [string]$Project = 'dragos-devcloud')
$ErrorActionPreference = 'Stop'
function G { $o = & gcloud @args 2>&1; if ($LASTEXITCODE) { throw "gcloud $($args -join ' ') failed: $o" }; $o }
$metric = 'ci_reconcile_queued'
$metricFile = Join-Path $PSScriptRoot 'ci-reconcile-queued.metric.yaml'
$policy = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'queue-alert.policy.json') | ConvertFrom-Json
$display = $policy.displayName

# Look up by displayName in PowerShell: gcloud --filter quoting through gcloud.cmd is unreliable on Windows.
function Find-Policies { @((G beta monitoring policies list --project $Project --format=json) -join "`n" | ConvertFrom-Json | Where-Object { $_.displayName -eq $display }) }

if (-not $Verify) {
  $exists = & gcloud logging metrics describe $metric --project $Project --format='value(name)' 2>$null
  $verb = if ($LASTEXITCODE -eq 0 -and $exists) { 'update' } else { 'create' }
  G logging metrics $verb $metric --project $Project --config-from-file $metricFile | Out-Null
  "metric ${metric}: $verb"

  $channels = @((G beta monitoring channels list --project $Project --format=json) -join "`n" | ConvertFrom-Json | Where-Object { $_.enabled -ne $false } | ForEach-Object { $_.name })
  $policy.notificationChannels = $channels
  if (-not $channels.Count) { "WARNING: no notification channels in $Project; policy has no channel (incidents only in the console)" }

  $found = Find-Policies
  if ($found.Count -gt 1) { throw "$($found.Count) policies named '$display': $(($found | ForEach-Object name) -join ', '); delete the extras first" }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) "queue-alert-policy-$PID.json"
  try {
    $policy | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $tmp -Encoding utf8NoBOM
    if ($found.Count) { G beta monitoring policies update $found[0].name --project $Project --policy-from-file $tmp | Out-Null; "policy updated: $($found[0].name)" }
    else { G beta monitoring policies create --project $Project --policy-from-file $tmp | Out-Null; 'policy created' }
  } finally { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue }
}

$m = (G logging metrics describe $metric --project $Project --format=json) -join "`n" | ConvertFrom-Json
"metric $($m.name) kind=$($m.metricDescriptor.metricKind) type=$($m.metricDescriptor.valueType) extractor=$($m.valueExtractor)"
"  filter: $($m.filter)"
$found = Find-Policies
if ($found.Count -ne 1) { throw "expected 1 policy named '$display', found $($found.Count)" }
$p = $found[0]; $c = $p.conditions[0].conditionThreshold; $a = $c.aggregations[0]
"policy $($p.name) '$($p.displayName)' enabled=$($p.enabled)"
"  $($a.perSeriesAligner)/$($a.alignmentPeriod) $($a.crossSeriesReducer) $($c.comparison) $($c.thresholdValue) for $($c.duration)"
"  channels: $(if ($p.notificationChannels) { $p.notificationChannels -join ', ' } else { '(none)' })"
