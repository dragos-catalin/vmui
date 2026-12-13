# Notarize a Vatra macOS .dmg so Gatekeeper accepts it after download.
#
# macOS-only: it drives xcrun (codesign / notarytool / stapler) and spctl, so run it
# on a Mac with the Xcode command-line tools (`xcode-select --install`). Build the
# .dmg first with `pnpm --dir apps/desktop tauri build --bundles dmg` (on a clean,
# pushed tree), then:
#
#   pwsh -NoProfile -File scripts/macos-notarize.ps1 -Dmg path/to/Vatra.dmg
#
# Apple credentials come from the environment, one of:
#   - App Store Connect key:  APPLE_API_KEY (key id), APPLE_API_ISSUER (issuer uuid),
#                             APPLE_API_KEY_PATH (path to the .p8 private key)
#   - a stored keychain profile: NOTARY_PROFILE
#         (create once: xcrun notarytool store-credentials <name> --apple-id <id> --team-id <id> --password <app-specific>)
#
# Optional signing of the .app before notarizing:
#   -Sign -App path/to/Vatra.app   with  APPLE_SIGNING_IDENTITY='Developer ID Application: Name (TEAMID)'
#
# Without credentials it refuses with instructions and exits non-zero; it never
# echoes key material.
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][string]$Dmg,
    [string]$App,
    [string]$Profile = $env:NOTARY_PROFILE,
    [switch]$Sign
)
$ErrorActionPreference = 'Stop'

function Fail([string]$Message) { Write-Error $Message; exit 1 }

if (-not (Get-Command xcrun -ErrorAction SilentlyContinue)) {
    Fail 'xcrun not found: macos-notarize.ps1 must run on macOS with the Xcode command-line tools (xcode-select --install).'
}
if (-not (Test-Path -LiteralPath $Dmg -PathType Leaf)) { Fail "dmg not found: $Dmg" }
$DmgFull = (Resolve-Path -LiteralPath $Dmg).Path

# --- Apple credentials: an App Store Connect key wins, else a stored keychain profile. ---
$keyId = $env:APPLE_API_KEY
$issuer = $env:APPLE_API_ISSUER
$keyPath = $env:APPLE_API_KEY_PATH
$useKey = [bool]$keyId -and [bool]$issuer -and [bool]$keyPath
if ($useKey -and -not (Test-Path -LiteralPath $keyPath -PathType Leaf)) {
    Fail "APPLE_API_KEY_PATH points to a missing file: $keyPath"
}
if (-not $useKey -and -not $Profile) {
    Fail @'
No Apple notarization credentials. Set ONE of:
  - App Store Connect key:  APPLE_API_KEY (key id), APPLE_API_ISSUER (issuer uuid), APPLE_API_KEY_PATH (.p8 path)
  - stored profile:         NOTARY_PROFILE  (xcrun notarytool store-credentials <name> --apple-id <id> --team-id <id> --password <app-specific>)
'@
}

# --- Optional: (re)sign the .app with a Developer ID Application identity. ---
if ($Sign) {
    $identity = $env:APPLE_SIGNING_IDENTITY
    if (-not $identity) { Fail "APPLE_SIGNING_IDENTITY is not set (e.g. 'Developer ID Application: Name (TEAMID)')." }
    if (-not $App) { Fail '-Sign requires -App <path to .app>.' }
    if (-not (Test-Path -LiteralPath $App)) { Fail "app not found: $App" }
    & codesign --force --deep --options runtime --timestamp --sign $identity $App
    if ($LASTEXITCODE -ne 0) { Fail "codesign failed ($LASTEXITCODE)" }
    & codesign --verify --strict --verbose=2 $App
    if ($LASTEXITCODE -ne 0) { Fail "codesign verify failed ($LASTEXITCODE)" }
}

# --- Submit for notarization and wait for Apple's verdict. ---
$submit = @('notarytool', 'submit', $DmgFull, '--wait')
if ($useKey) {
    $submit += @('--key', $keyPath, '--key-id', $keyId, '--issuer', $issuer)
} else {
    $submit += @('--keychain-profile', $Profile)
}
Write-Host "notarizing: $DmgFull"
& xcrun @submit
if ($LASTEXITCODE -ne 0) {
    Fail "notarytool submit failed ($LASTEXITCODE) - run 'xcrun notarytool log <submission-id>' for the rejection reason."
}

# --- Staple the ticket onto the dmg and verify Gatekeeper accepts it. ---
& xcrun stapler staple $DmgFull
if ($LASTEXITCODE -ne 0) { Fail "stapler staple failed ($LASTEXITCODE)" }
& xcrun stapler validate $DmgFull
if ($LASTEXITCODE -ne 0) { Fail "stapler validate failed ($LASTEXITCODE)" }
& spctl --assess --type open --context context:primary-signature --verbose=2 $DmgFull
if ($LASTEXITCODE -ne 0) { Fail "spctl assessment failed ($LASTEXITCODE)" }

Write-Host "notarized + stapled: $DmgFull"
