<#
  devcloud DC-035: warm workspace VM per repo (default codai).
  The VM + its SA + the self-suspend role live in -Project (codai-training: C4D quota is denied in
  dragos-devcloud, 2026-10-12); the control plane stays in -CtlProject (dragos-devcloud): job bucket
  <ctl>-devcloud-jobs, secret devcloud-turbo-token, turbo-cache Cloud Run. Cross-project IAM below.
  c4d-highcpu-64 (AMD Turin, 64 vCPU, 120 GB; C4D has no highcpu-lssd variant, and >208 GB RAM
  cannot be suspended) + Hyperdisk Balanced 300 GB at 24k IOPS / 1000 MB/s. Owner choice 2026-10-12.
  The runner-agent claims jobs from GCS and suspends the VM after -IdleMin idle minutes.

  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws codai               # create or update metadata
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws codai -Status
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws codai -UpdateAgent  # push agent + restart it
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws codai -Delete       # irreversible (asks)

  DC-063 Windows workspace (Windows-only gates: windows crate, Tauri, vitals-win, scripts/verify.ps1):
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws vitals-win -Os windows
  -> image family devcloud-ci-win-desktop (codai-training, DC-051), c4d-standard-16 (16 vCPU / 62 GB),
  300 GB hyperdisk-balanced, metadata windows-startup-script-ps1 (agentq cloud/workspace-startup.ps1)
  + runner-agent. -UpdateAgent on Windows only rewrites metadata: the idle agent adopts it within ~60 s.

  DC-071 Flutter-capable Windows workspace (caelia: dart tests, Windows desktop build, integration tests):
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws caelia -Os windows -Image devcloud-ci-win-flutter -BootGb 200
  -> the win-flutter family ships Flutter 3.47.3 (FLUTTER_ROOT, precache --windows) and, since the
  --android bake, JDK 21 + the Android SDK, so `flutter build apk` also works there.

  devbox (interactive dev machine, 2026-10-19; DEVBOX-DESIGN.md D1/D2): VS Code Remote-SSH / codai desktop attach
  to it; the agent never suspends while a login session (`who`) or load > 1.0 is present, else after -IdleMin.
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws devbox -Interactive -Machine c4d-standard-32 -BootGb 500 -IdleMin 30

  ws-watch-faces (Gradle/Android gates, 2026-10-19): own service account, so only this VM can read the
  Horae signing keys (accessor on exactly those secrets, in their own project):
  pwsh -NoProfile -File infra/devcloud/workspace.ps1 -Ws watch-faces -Machine c4d-highcpu-32 -BootGb 150 -Iops 6000 -ThroughputMb 400 `
    -Sa devcloud-ws-horae -Toolchains android-jdk21 -CleanKeep 'build,tools/wff-tools/*.jar' `
    -SecretAccess 'horae-watchfaces:horae-keystore-push-jks;horae-watchfaces:horae-keystore-push-properties;...'
#>
param(
  [string]$Ws = 'codai', [string]$Project = 'codai-training', [string]$Zone = 'europe-west4-a',
  [string]$CtlProject = 'dragos-devcloud', [ValidateSet('linux', 'windows')][string]$Os = 'linux',
  [string]$Machine = '', [int]$BootGb = 300, [int]$Iops = 24000, [int]$ThroughputMb = 1000, [int]$IdleMin = 15,
  # image family override in -Project (DC-071: caelia needs Flutter -> devcloud-ci-win-flutter, not win-desktop)
  [string]$Image = '',
  [string]$AgentDir = 'E:\gh\agentq\cloud', [switch]$Status, [switch]$Delete, [switch]$UpdateAgent,
  # service account id in -Project (default devcloud-ws, shared by codai + vitals-win)
  [string]$Sa = 'devcloud-ws',
  # metadata devcloud-toolchains for workspace-startup.sh (linux), comma list. Known values:
  # `jdk21` (Temurin 21 only - a gate that compiles Java, e.g. brivio's DUK declaration check),
  # `android-jdk21` (JDK + Android SDK + pwsh, watch-faces), `python-uv`, `flutter`.
  # A toolchain is installed on the next boot or `-UpdateAgent`; the VM is not recreated.
  [string]$Toolchains = '',
  # metadata devcloud-clean-keep for runner-agent: extra `git clean -e` patterns kept between jobs
  [string]$CleanKeep = '',
  # 'project:secret;project:secret' -> roles/secretmanager.secretAccessor for -Sa on each secret only
  [string]$SecretAccess = '',
  # devbox: interactive workspace (metadata devcloud-interactive=1)
  [switch]$Interactive,
  # DC-062: GCE max-run-duration (action STOP) backstop; 0 = default (runner 6 h, devbox 14 h). GCE refuses to
  # change it while RUNNING (suspend/stop clears the timer, so it only fires on a VM RUNNING that long).
  [int]$MaxRunHours = 0
)
$ErrorActionPreference = 'Stop'
if (-not $Machine) { $Machine = if ($Os -eq 'windows') { 'c4d-standard-16' } else { 'c4d-highcpu-64' } }
if ($MaxRunHours -le 0) { $MaxRunHours = if ($Interactive) { 14 } else { 6 } }
$name = "ws-$Ws"; $bucket = "$CtlProject-devcloud-jobs"; $sa = "$Sa@$Project.iam.gserviceaccount.com"; $region = $Zone -replace '-[a-z]$', ''
function G { $o = & gcloud @args 2>&1; if ($LASTEXITCODE) { throw "gcloud $($args -join ' ') failed: $o" }; $o }

if ($Status) {
  & gcloud compute instances describe $name --zone $Zone --project $Project --format='table(name,status,machineType.basename(),lastStartTimestamp,lastSuspendedTimestamp)' 2>&1
  & gcloud storage cat "gs://$bucket/ws/$Ws/heartbeat" 2>$null; ''
  exit 0
}
if ($Delete) {
  $ans = Read-Host "Delete VM $name (boot disk data lost)? type the name to confirm"
  if ($ans -ne $name) { 'aborted'; exit 1 }
  G compute instances delete $name --zone $Zone --project $Project --quiet | Out-Null; "deleted $name"; exit 0
}

# --- shared infra (idempotent). Bucket + secret in the control project; SA + role in the VM project.
$b = & gcloud storage buckets describe "gs://$bucket" --project $CtlProject --format='value(name)' 2>$null
if (-not $b) {
  G storage buckets create "gs://$bucket" --project $CtlProject --location $region --uniform-bucket-level-access --public-access-prevention | Out-Null
  $lc = Join-Path $env:TEMP 'dc-lc.json'; '{"rule":[{"action":{"type":"Delete"},"condition":{"age":7,"matchesPrefix":["jobs/"]}}]}' | Set-Content $lc -Encoding ascii
  G storage buckets update "gs://$bucket" --lifecycle-file $lc | Out-Null; "bucket $bucket"
}
$s = & gcloud iam service-accounts describe $sa --project $Project --format='value(email)' 2>$null
# $sa (email) and the -Sa param are the SAME PowerShell variable (names are case-insensitive): take the id from the email.
$saId = ($sa -split '@')[0]
if (-not $s) { G iam service-accounts create $saId --project $Project --display-name "devcloud warm workspace ($saId)" | Out-Null; Start-Sleep 5; "sa $sa" }
G storage buckets add-iam-policy-binding "gs://$bucket" --member "serviceAccount:$sa" --role roles/storage.objectAdmin | Out-Null
G secrets add-iam-policy-binding devcloud-turbo-token --project $CtlProject --member "serviceAccount:$sa" --role roles/secretmanager.secretAccessor | Out-Null
foreach ($ps in @($SecretAccess -split ';' | Where-Object { $_ })) {
  $sp, $sn = $ps -split ':', 2
  G secrets add-iam-policy-binding $sn --project $sp --member "serviceAccount:$sa" --role roles/secretmanager.secretAccessor | Out-Null
  "secret accessor: $sp/$sn"
}
# suspend itself: custom role with only instances.suspend/get, bound on the VM itself (not the project)
$role = "projects/$Project/roles/devcloudSelfSuspend"
$r = & gcloud iam roles describe devcloudSelfSuspend --project $Project --format='value(name)' 2>$null
if (-not $r) { G iam roles create devcloudSelfSuspend --project $Project --title 'devcloud self suspend' --permissions 'compute.instances.suspend,compute.instances.get' --stage GA | Out-Null }

$turboApi = (G run services describe turbo-cache --project $CtlProject --region europe-central2 --format='value(status.url)').Trim()
$mdFile = Join-Path $env:TEMP 'dc-md'
New-Item -ItemType Directory -Force $mdFile | Out-Null
$startup = if ($Os -eq 'windows') { 'workspace-startup.ps1' } else { 'workspace-startup.sh' }
foreach ($f in 'runner-agent.mjs', 'spec-marker.mjs', $startup) {
  $t = [IO.File]::ReadAllText((Join-Path $AgentDir $f)) -replace "`r`n", "`n"
  [IO.File]::WriteAllText((Join-Path $mdFile $f), $t, [Text.UTF8Encoding]::new($false))
}
$meta = "devcloud-bucket=$bucket,devcloud-ws=$Ws,devcloud-idle-min=$IdleMin,devcloud-turbo-api=$turboApi,devcloud-secret-project=$CtlProject,node-version=24.21.0,pnpm-version=12.9.1"
# values with commas need gcloud's alternate-delimiter syntax: ^@^ makes '@' the pair separator
$meta = '^@^' + ($meta -replace ',', '@') + "@devcloud-toolchains=$Toolchains@devcloud-clean-keep=$CleanKeep"
if ($Interactive) { $meta += '@devcloud-interactive=1@devcloud-busy-load=1.0' }
$startupKey = if ($Os -eq 'windows') { 'windows-startup-script-ps1' } else { 'startup-script' }
$metaFiles = "$startupKey=$mdFile\$startup,runner-agent=$mdFile\runner-agent.mjs,spec-marker=$mdFile\spec-marker.mjs"
$img = if ($Image) { @('--image-family', $Image, '--image-project', $Project) } elseif ($Os -eq 'windows') { @('--image-family', 'devcloud-ci-win-desktop', '--image-project', $Project) } else { @('--image-family', 'ubuntu-2404-lts-amd64', '--image-project', 'ubuntu-os-cloud') }

$exists = & gcloud compute instances describe $name --zone $Zone --project $Project --format='value(status)' 2>$null
if (-not $exists) {
  # A recreated VM starts with an EMPTY workspace, but the delta state in GCS still names the commits
  # the OLD disk already had, so the first cloud run dies with "Repository lacks these prerequisite
  # commits" (hit 2026-11-25 right after recreating ws-caelia from a new bake). The shas are a cache of
  # the disk, not data: empty them so the next run ships a full bundle. This runs BEFORE the create on
  # purpose - doing it after left a window in which a run that was already queued read the stale list
  # (measured: the create returns RUNNING, the reset needs another ~1 min of gcloud calls, and the run
  # launched in that minute still bundled "base known" against commits the fresh disk never had).
  foreach ($uri in @(& gcloud storage ls "gs://$bucket/ws/$Ws/repos/*.json" 2>$null | Where-Object { $_ -match '\.json$' })) {
    $repoName = [IO.Path]::GetFileNameWithoutExtension($uri.TrimEnd('/'))
    $tmpSel = [IO.Path]::GetTempFileName()
    [IO.File]::WriteAllText($tmpSel, ('{"repo":"' + $repoName + '","shas":[],"host":"reset-on-create"}'), [Text.UTF8Encoding]::new($false))
    & gcloud storage cp $tmpSel $uri.TrimEnd('/') --quiet 2>&1 | Out-Null
    Remove-Item $tmpSel -Force
    "reset bundle base for $repoName (the fresh disk has no commits)"
  }
  G compute instances create $name --project $Project --zone $Zone --machine-type $Machine `
    @img `
    --boot-disk-type hyperdisk-balanced --boot-disk-size "${BootGb}GB" --boot-disk-auto-delete `
    --boot-disk-provisioned-iops $Iops --boot-disk-provisioned-throughput $ThroughputMb `
    --service-account $sa --scopes cloud-platform `
    --metadata $meta --metadata-from-file $metaFiles `
    --labels "app=devcloud,ws=$Ws,os=$Os,reaper=keep,kind=$(if ($Interactive) { 'devbox' } else { 'runner' })" --shielded-secure-boot --shielded-vtpm `
    --reservation-affinity none --max-run-duration "$($MaxRunHours)h" --instance-termination-action STOP | Out-Null
  "created $name ($Os, $Machine, $Zone, max-run $($MaxRunHours) h STOP)"
} else {
  G compute instances add-metadata $name --zone $Zone --project $Project --metadata $meta --metadata-from-file $metaFiles | Out-Null
  "metadata updated on $name ($exists)"
  # Re-read: the status above can be stale (a SUSPENDED VM resumed by the idle agent/health check while
  # metadata was being written), and GCE refuses set-scheduling while RUNNING. That refusal used to
  # throw and abort the rest of the branch, so -UpdateAgent never ran (2026-11-25, ws-frontiers).
  $now = (& gcloud compute instances describe $name --zone $Zone --project $Project --format='value(status)' 2>$null) -join ''
  if ($now -eq 'RUNNING') {
    "max-run unchanged on $name (RUNNING: GCE refuses; codai-jobs devcloud-cost-watch sets it once stopped)"
  } else {
    & gcloud compute instances set-scheduling $name --zone $Zone --project $Project --max-run-duration "$($MaxRunHours)h" --instance-termination-action STOP 2>&1 | Out-Null
    if ($LASTEXITCODE) { "max-run NOT set on $name (GCE refused while $now; devcloud-cost-watch sets it once stopped)" }
    else { "max-run $($MaxRunHours) h STOP set on $name" }
  }
  if ($UpdateAgent) {
    if ($now -ne 'RUNNING') { "agent update deferred: $name is $now - start it (gcloud compute instances start) and re-run -UpdateAgent" }
    elseif ($Os -eq 'windows') { 'windows: the idle agent adopts the new runner-agent from metadata within ~60 s' }
    else { G compute ssh $name --zone $Zone --project $Project --command 'sudo google_metadata_script_runner startup' | Out-Null; 'agent restarted (+ startup script re-run)' }
  }
}
G compute instances add-iam-policy-binding $name --zone $Zone --project $Project --member "serviceAccount:$sa" --role $role | Out-Null
"self-suspend role bound on $name"
