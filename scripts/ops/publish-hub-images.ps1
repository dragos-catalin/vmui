#requires -version 7
<#
.SYNOPSIS
  Publish the prebuilt Vatra hub OS bundles to a GitHub release (tracker P5-04).

.DESCRIPTION
  The OS bundles are built out-of-band (native arm64 Pi build via
  deploy/vatra/pi-image/build.sh; Packer x86 via deploy/vatra/x86/build.sh) and staged in the
  14-day GCS bucket at runs/<id>/{pi-image,x86-image,x86-ab}/. release-image.yml fetches them
  into -AssetsDir and runs this driver; it also runs on a workstation against a local build.

  It gathers the bundles, writes a SHA256SUMS that lists exactly the uploaded bytes, REGENERATES
  os_list.json through the existing generator (deploy/vatra/pi-image/os_list.py - never a second
  one), creates the release if missing (non-draft; prerelease for a -beta tag) and uploads with
  `gh release upload`. It is idempotent: an asset already on the release with the same sha256 is
  skipped, and after the upload every asset's server-reported digest is compared with the local
  hash (a mismatch fails the run).

  The .img.xz is shipped; the raw .img is not (only its size/sha feed os_list.json). os_list.py
  needs the raw image, so a sibling .img is used when present, else the .xz is decompressed to a
  temp file. A local build can pass the raw images with -RawImage to skip the decompression.

.PARAMETER AssetsDir
  Directory holding the built/fetched bundles; searched recursively. Default: dist/ or
  test-results/ under the repo root, whichever exists.

.PARAMETER RawImage
  Board=path raw images (pi5=<file.img> pi4=<file.img>) so os_list.json can be regenerated
  without decompressing the .xz.

.EXAMPLE
  pwsh -File scripts/ops/publish-hub-images.ps1 -WhatIf
  pwsh -File scripts/ops/publish-hub-images.ps1 -AssetsDir .\test-results -RawImage pi5=C:\igi\work\vatra-hub-pi5.img
  pwsh -File scripts/ops/publish-hub-images.ps1 -AssetsDir dist -VerifyOnly
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$Version,
    [string]$AssetsDir,
    [string[]]$RawImage = @(),
    [string]$ReleaseTag,
    [string]$Repo = 'dragos-catalin/vmui',
    [string]$BaseUrl,
    [string]$Date,
    [string]$Python,
    [switch]$Prerelease,
    [switch]$NoPrerelease,
    [switch]$SkipOsList,
    [switch]$KeepRaw,
    [switch]$NoUpload,
    [switch]$VerifyOnly
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

function Write-Step($m) { Write-Host "== $m" -ForegroundColor Cyan }
function Write-Ok($m) { Write-Host "   $m" -ForegroundColor Green }
function Write-Note($m) { Write-Host "   $m" -ForegroundColor Yellow }

function Get-Sha256([string]$Path) { (Get-FileHash -Algorithm SHA256 -Path $Path).Hash.ToLowerInvariant() }

function Invoke-Gh {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GhArgs)
    $out = & gh @GhArgs 2>&1
    if ($LASTEXITCODE -ne 0) { throw "gh $($GhArgs -join ' ') failed ($LASTEXITCODE):`n$($out -join "`n")" }
    return $out
}

function Get-ReleaseAssets([string]$Tag) {
    $json = & gh release view $Tag --repo $Repo --json assets 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $json) { return @() }
    (($json -join "`n") | ConvertFrom-Json).assets
}

# ---------- version / tag / url ----------
if (-not $Version) { $Version = (Get-Content (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json).version }
if (-not $Version) { throw 'cannot determine the version (package.json)' }
if (-not $ReleaseTag) { $ReleaseTag = "v$Version" }
if (-not $Date) { $Date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd') }
if (-not $BaseUrl) { $BaseUrl = "https://github.com/$Repo/releases/download/$ReleaseTag/" }
if (-not $BaseUrl.EndsWith('/')) { $BaseUrl += '/' }
if (-not $NoPrerelease -and -not $Prerelease -and $ReleaseTag.Contains('-')) { $Prerelease = $true }
$relKind = if ($Prerelease) { 'prerelease' } else { 'release' }
Write-Step "target: $relKind $ReleaseTag on $Repo (version $Version, date $Date)"
Write-Host "   base-url $BaseUrl"

# ---------- assets ----------
if (-not $AssetsDir) {
    $AssetsDir = @('dist', 'test-results') | ForEach-Object { Join-Path $Root $_ } |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $AssetsDir) { throw 'no -AssetsDir and neither dist/ nor test-results/ exists' }
}
$AssetsDir = (Resolve-Path $AssetsDir).Path
Write-Step "assets: $AssetsDir"

# The real emitted names (build.sh / x86 build.sh): vatra-hub-pi4|pi5-<v>.img.xz,
# vatra-hub-x86-<v>.qcow2/.vhdx/.ova, vatra-hub-x86-ab-<v>.qcow2, vatra-os-x86-<v>.rugixb,
# vatra-icon-192.png (Imager icon), os-index.json (x86 A/B).
$pattern = '^(vatra-hub-.*\.(img\.xz|qcow2|vhdx|ova)|vatra-os-.*\.rugixb|vatra-icon-192\.png|os-index\.json)$'
$binaries = @(Get-ChildItem -Path $AssetsDir -Recurse -File | Where-Object { $_.Name -match $pattern })
if ($binaries.Count -eq 0) { throw "no hub OS bundles found under $AssetsDir" }

# ---------- os_list.json (reuse the existing generator) ----------
$osList = Join-Path $AssetsDir 'os_list.json'
$tempRaws = @()
if (-not $SkipOsList) {
    $gen = Join-Path $Root 'deploy\vatra\pi-image\os_list.py'
    if (-not (Test-Path $gen)) { throw "generator missing: $gen" }
    if (-not $Python) {
        $Python = if (Get-Command python3 -ErrorAction SilentlyContinue) { 'python3' }
        elseif (Get-Command python -ErrorAction SilentlyContinue) { 'python' }
        else { throw 'python not found (needed to regenerate os_list.json); pass -Python' }
    }
    # os_list.py splits each spec on ':', so a Windows drive letter would break it. Run it with the
    # assets dir as the working directory and feed relative paths; a raw image on another drive is
    # staged under the assets dir so every spec stays colon-free.
    function Get-SpecPath([string]$Full) {
        $rel = [IO.Path]::GetRelativePath($AssetsDir, $Full)
        if ($rel -match '^[A-Za-z]:') {
            $dest = Join-Path $AssetsDir ('.spec-' + [IO.Path]::GetFileName($Full))
            Copy-Item -LiteralPath $Full -Destination $dest -Force
            $script:tempRaws += $dest
            $rel = [IO.Path]::GetFileName($dest)
        }
        return $rel
    }
    $rawMap = @{}
    foreach ($r in $RawImage) { $k, $v = $r -split '=', 2; $rawMap[$k] = $v }
    $specs = @()
    foreach ($b in @('pi5', 'pi4')) {
        $xz = $binaries | Where-Object { $_.Name -match "^vatra-hub-$b-.*\.img\.xz$" } | Select-Object -First 1
        if (-not $xz) { Write-Note "no $b .img.xz; no os_list entry"; continue }
        $raw = $null
        if ($rawMap.ContainsKey($b) -and (Test-Path $rawMap[$b])) { $raw = (Resolve-Path $rawMap[$b]).Path }
        elseif (Test-Path ($xz.FullName -replace '\.xz$', '')) { $raw = $xz.FullName -replace '\.xz$', '' }
        elseif ($PSCmdlet.ShouldProcess($xz.Name, 'decompress for os_list')) {
            if (-not (Get-Command xz -ErrorAction SilentlyContinue)) { throw "need xz to decompress $($xz.Name), or pass -RawImage $b=<file.img>" }
            $raw = Join-Path $AssetsDir ('.spec-raw-' + $b + '-' + [guid]::NewGuid().ToString('N') + '.img')
            Write-Step "decompress $($xz.Name)"
            $p = Start-Process -FilePath 'xz' -ArgumentList @('-T0', '-dc', $xz.FullName) -RedirectStandardOutput $raw -NoNewWindow -Wait -PassThru
            if ($p.ExitCode -ne 0) { throw "xz failed for $($xz.Name)" }
            $tempRaws += $raw
        }
        if ($raw) { $specs += "$b=$(Get-SpecPath $xz.FullName):$(Get-SpecPath $raw)" }
    }
    if ($specs.Count -gt 0) {
        if ($PSCmdlet.ShouldProcess($osList, "regenerate os_list.json ($($specs.Count) boards)")) {
            Push-Location $AssetsDir
            try { & $Python $gen --version $Version --date $Date --base-url $BaseUrl --out $osList @specs }
            finally { Pop-Location }
            if ($LASTEXITCODE -ne 0) { throw "os_list.py failed ($LASTEXITCODE)" }
            Write-Ok "os_list.json: $($specs.Count) entries"
        }
    }
    elseif (-not (Test-Path $osList)) { Write-Note 'no Pi images and no os_list.json: the Imager has no entry' }
    if (-not $KeepRaw) { foreach ($t in $tempRaws) { Remove-Item -LiteralPath $t -Force -ErrorAction SilentlyContinue } }
}
elseif (-not (Test-Path $osList)) {
    $found = Get-ChildItem -Path $AssetsDir -Recurse -Filter os_list.json -File | Select-Object -First 1
    if ($found) { $osList = $found.FullName }
}

# ---------- SHA256SUMS (lists exactly what is uploaded) ----------
$upload = @($binaries)
if (Test-Path $osList) { $upload += Get-Item $osList }
$upload = @($upload | Sort-Object Name -Unique)

# VerifyOnly: recompute every listed file and fail on drift, no writes.
if ($VerifyOnly) {
    $sumPath = Join-Path $AssetsDir 'SHA256SUMS'
    if (-not (Test-Path $sumPath)) { throw "no SHA256SUMS at $sumPath" }
    $bad = @()
    foreach ($line in Get-Content $sumPath) {
        if (-not $line.Trim()) { continue }
        $h, $name = $line -split '\s+', 2
        $name = $name.Trim()
        $fp = Join-Path $AssetsDir $name
        if (-not (Test-Path $fp)) { $fp = (Get-ChildItem -Path $AssetsDir -Recurse -File | Where-Object Name -eq $name | Select-Object -First 1).FullName }
        if (-not $fp -or -not (Test-Path $fp)) { $bad += "$name missing"; continue }
        if ((Get-Sha256 $fp) -ne $h) { $bad += "$name sha256 mismatch" }
    }
    if ($bad.Count) { throw "verify failed:`n$($bad -join "`n")" }
    Write-Ok "all files match SHA256SUMS"
    return
}

Write-Step "asset matrix ($($upload.Count) files)"
$upload | ForEach-Object { Write-Host ("   {0,-44} {1,14:N0} bytes" -f $_.Name, $_.Length) }

$sumLines = foreach ($f in $upload) { "$(Get-Sha256 $f.FullName)  $($f.Name)" }
$sumPath = Join-Path $AssetsDir 'SHA256SUMS'
if ($PSCmdlet.ShouldProcess($sumPath, 'write SHA256SUMS')) {
    [IO.File]::WriteAllText($sumPath, (($sumLines -join "`n") + "`n"), [Text.UTF8Encoding]::new($false))
    Write-Ok "SHA256SUMS: $($upload.Count) entries"
}

# ---------- publish ----------
if (-not $NoUpload) {
    $exists = $false
    if (-not $WhatIfPreference) {
        & gh release view $ReleaseTag --repo $Repo *> $null
        $exists = ($LASTEXITCODE -eq 0)
    }
    if (-not $exists) {
        if ($PSCmdlet.ShouldProcess("release $ReleaseTag", 'create (non-draft)')) {
            $createArgs = @('release', 'create', $ReleaseTag, '--repo', $Repo, '--verify-tag', '--generate-notes', '--title', "Vatra $Version")
            if ($Prerelease) { $createArgs += '--prerelease' }
            Invoke-Gh @createArgs | Out-Null
            Write-Ok "created $relKind $ReleaseTag"
        }
    }
    else { Write-Ok "release $ReleaseTag exists" }

    $existing = @{}
    if (-not $WhatIfPreference) { foreach ($a in (Get-ReleaseAssets $ReleaseTag)) { $existing[$a.name] = $a.digest } }

    foreach ($f in $upload) {
        $want = "sha256:$(Get-Sha256 $f.FullName)"
        if ($existing.ContainsKey($f.Name) -and $existing[$f.Name] -eq $want) {
            Write-Ok "skip $($f.Name) (already published, same sha256)"
            continue
        }
        if ($PSCmdlet.ShouldProcess("release $ReleaseTag", "upload $($f.Name)")) {
            Invoke-Gh release upload $ReleaseTag $f.FullName --repo $Repo --clobber | Out-Null
            Write-Ok "uploaded $($f.Name)"
        }
    }

    # post-upload proof: the bytes the release serves must equal what SHA256SUMS lists.
    if ($WhatIfPreference) { Write-Note '-WhatIf: skipping the post-upload digest verification'; return }
    $bad = @()
    $served = @{}
    foreach ($a in (Get-ReleaseAssets $ReleaseTag)) { $served[$a.name] = $a.digest }
    foreach ($f in $upload) {
        $want = "sha256:$(Get-Sha256 $f.FullName)"
        if (-not $served.ContainsKey($f.Name)) { $bad += "$($f.Name): missing from the release" }
        elseif (-not $served[$f.Name]) { Write-Note "$($f.Name): release reports no digest (older GitHub); local $want" }
        elseif ($served[$f.Name] -ne $want) { $bad += "$($f.Name): released $($served[$f.Name]) != local $want" }
    }
    if ($bad.Count) { throw "post-upload checksum mismatch:`n$($bad -join "`n")" }
    Write-Ok "all $($upload.Count) assets match their local sha256 on the release"
}
else { Write-Note '-NoUpload: manifest and os_list.json written, nothing sent to GitHub' }
