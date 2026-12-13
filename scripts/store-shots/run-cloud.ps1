<#
  store-shots · run-cloud — capture the WEB store screenshots on an ephemeral GCE spot VM in
  dragos-devcloud, via the repo's existing cloud runner (scripts/e2e-cloud/run.mjs). Nothing runs
  on the workstation (owner rule). The VM installs, builds, starts next on 127.0.0.1:3737, seeds a
  throwaway admin session (scripts/e2e-cloud/seed.cjs), then runs the capture and copies PNGs back.

    pwsh -NoProfile -File scripts/store-shots/run-cloud.ps1 -Store play-phone -Routes /,/home,/instances
    pwsh -NoProfile -File scripts/store-shots/run-cloud.ps1 -Store ms-store -Routes / -Locales en,ro -Themes dark,light
    pwsh -NoProfile -File scripts/store-shots/run-cloud.ps1 -Store play-phone -DryRun   # print the command

  Results land in .copilot-tmp/e2e-cloud/<runId>/<Out>/. Only "web"-surface stores are capturable
  here; emulator/simulator surfaces (Android/Wear/TV, iOS/watch) must be captured on a device —
  run.mjs will refuse nothing, but capture.mjs errors on those and check.mjs marks them missing.
  The web runner has no Android emulator (devcloud pool DC-052 not provisioned) and no Xcode
  Simulator (vmui-mac SUSPENDED).
#>
[CmdletBinding()]
param(
  [string]$Store = "play-phone",
  [string]$Routes = "/,/home",
  [string]$Locales = "en",
  [string]$Themes = "dark",
  [string]$Out = "store-shots-out",
  [string[]]$Extra = @(),
  [switch]$NoCheck,
  [switch]$Keep,
  [switch]$NoWait,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

# capture.mjs reads PW_BASE_URL + PW_SESSION_FILE from the VM environment, so neither is passed.
$inner = "node scripts/store-shots/capture.mjs --store $Store --routes '$Routes' --locales $Locales --themes $Themes --out $Out"
foreach ($e in $Extra) { $inner += " $e" }
if (-not $NoCheck) {
  # Validate the web set inside the same VM run, so the process exit code reflects any gap.
  $inner += "; node scripts/store-shots/check.mjs --dir $Out --surface web"
}

$runnerArgs = @("scripts/e2e-cloud/run.mjs", "--cmd", $inner, "--fetch", $Out)
if ($Keep) { $runnerArgs += "--keep" }
if ($NoWait) { $runnerArgs += "--no-wait" }

if ($DryRun) {
  Write-Host "repo: $repo"
  $quoted = $runnerArgs | ForEach-Object { if ($_ -match '\s') { "'" + ($_ -replace "'", "'\''") + "'" } else { $_ } }
  Write-Host ("node " + ($quoted -join " "))
  exit 0
}

Write-Host "store-shots/run-cloud: store=$Store routes=$Routes locales=$Locales themes=$Themes out=$Out"
Push-Location $repo
try {
  & node @runnerArgs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
