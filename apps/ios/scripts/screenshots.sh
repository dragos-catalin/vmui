#!/usr/bin/env bash
# App Store screenshots of the Vatra iPhone / iPad app, captured on a macOS host.
#
#   scripts/screenshots.sh list        print the simulator device types available on this host
#   scripts/screenshots.sh capture     build for the Simulator, then capture EN + RO into build/shots
#   scripts/screenshots.sh verify      report the pixel size of every capture (fails when none)
#
# WHY a hosted macOS runner: this repo's Windows dev box has no Simulator at all, and the devcloud
# Mac is Intel without Metal (ADR-0003), so Apple screenshots can only be taken on Apple silicon.
# See docs/runbooks/apple-cloud-build.md for the route comparison; the workflow that calls this is
# .github/workflows/apple-screenshots.yml.
#
# NOT YET RUN ON A MAC. It is written from the working pattern in the vitals repo
# (apps/ios/scripts/build.sh + .github/workflows/ios-screenshots.yml) and from Apple's published
# screenshot size table, but every line here is EXPECTED until the first green run on macos-15 —
# review the log of that run before uploading anything to App Store Connect.
#
# Sizes App Store Connect accepts (documented; the runner's runtime decides the exact pixels, so
# the script ASSERTS what it captured instead of trusting it):
#   iPhone 6.9"   1320x2868
#   iPad 13"      2064x2752
#   Apple Watch   416x496 (the current large watch size; the 45mm runtime yields 396x484 instead —
#                 both are accepted, the script prints what it got)
set -euo pipefail

MODE="${1:-capture}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE"

OUT="$HERE/build/shots"
DERIVED="$HERE/build/sim"
BUNDLE_ID="ro.vatra.app"
SCHEME="Vatra"

# The pairing deep link the QR flow mints (vatra://pair?h=<hub>&c=<invite>). Export it in the
# environment; without it the captures show the "Join a home" screen, which is not a store shot.
INVITE_URL="${VATRA_INVITE_URL:-}"

log() { printf '== %s\n' "$*"; }
die() { printf '!! %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || die "this script needs macOS (xcrun simctl); see docs/runbooks/apple-cloud-build.md"

case "$MODE" in
  list)
    xcrun simctl list devicetypes | sed -n '1,80p'
    exit 0
    ;;
  verify)
    # The run must say WHAT it captured: App Store Connect refuses a wrong size silently otherwise.
    shopt -s nullglob
    shots=("$OUT"/*.png)
    ((${#shots[@]})) || die "no captures in $OUT — the capture step produced nothing"
    python3 - "$OUT" <<'PY'
import os, struct, sys
out = sys.argv[1]
bad = []
for name in sorted(os.listdir(out)):
    if not name.endswith(".png"):
        continue
    with open(os.path.join(out, name), "rb") as fh:
        head = fh.read(33)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        bad.append(name)
        print(f"{name}: NOT A PNG")
        continue
    w, h = struct.unpack(">II", head[16:24])
    print(f"{name}: {w}x{h}")
print(f"{len([n for n in os.listdir(out) if n.endswith('.png')])} capture(s)")
sys.exit(1 if bad else 0)
PY
    exit $?
    ;;
  capture) ;;
  *) die "unknown mode '$MODE' (use: list | capture)" ;;
esac

command -v xcodegen >/dev/null 2>&1 || die "xcodegen not on PATH (brew install xcodegen)"
command -v xcrun >/dev/null 2>&1 || die "xcrun not found — is Xcode installed?"

mkdir -p "$OUT" "$DERIVED"

# ---- device names: the first runtime-provided device whose type matches wins, so a different Xcode
# ---- version does not break the script (device names move every release).
# Preferred order matters: App Store Connect's big slots want the LARGEST device of the family
# (a 6.9" iPhone, a 13" iPad). "Any iPhone" would silently produce a 6.1" capture in the wrong slot.
DEVICE_PREFS_IPHONE=("iphone 17 pro max" "iphone 16 pro max" "iphone 15 pro max" "iphone pro max" "iphone 1")
DEVICE_PREFS_IPAD=("ipad pro 13" "ipad pro 12.9" "ipad pro")

# pick_device <pref1> <pref2> … — the first preference that matches any available device wins.
pick_pref() {
  local p got
  for p in "$@"; do
    got="$(pick_device "$p")"
    if [ -n "$got" ]; then printf '%s' "$got"; return 0; fi
  done
  return 0
}

pick_device() {
  local want="$1"
  xcrun simctl list devices available --json \
    | python3 -c "
import json,sys
want = sys.argv[1].lower()
data = json.load(sys.stdin)['devices']
best = None
for runtime, devs in data.items():
    for d in devs:
        if d.get('isAvailable') and want in d['name'].lower():
            if best is None or d['name'] < best:
                best = d['name']
if best:
    print(best)
" "$want"
}

IPHONE="$(pick_pref "${DEVICE_PREFS_IPHONE[@]}")"; IPHONE="${IPHONE:-$(pick_device 'iphone')}"
IPAD="$(pick_pref "${DEVICE_PREFS_IPAD[@]}")"
[ -n "$IPHONE" ] || die "no iPhone simulator device found (scripts/screenshots.sh list)"
log "iPhone simulator: ${IPHONE}"
[ -n "$IPAD" ] && log "iPad simulator:   ${IPAD}" || log "iPad simulator:   (none on this runtime — skipping iPad shots)"

log "generating the Xcode project (project.yml -> Vatra.xcodeproj)"
xcodegen generate --spec project.yml --project "$HERE"

log "building $SCHEME for the Simulator (unsigned; the Simulator does not check signatures)"
# The log directory must exist BEFORE the first tee: tee opens its file before reading stdin, so a
# missing directory kills it instantly and the whole build output (including every compiler
# diagnostic) disappears — which is exactly what the first two runs looked like.
mkdir -p "$DERIVED"
set -o pipefail
# No `tail`: the runner log is where a Mac-only failure must be readable. tee keeps a copy next to
# the products for the artefact, and pipefail keeps a failed build a failed step.
# NO `-sdk`: it pins one SDK for every target in the build, and this scheme embeds a watchOS app
# and its complication, so a pinned iphonesimulator SDK compiles watch code against iOS and dies on
# watch-only API ("'accessoryCorner' is unavailable in iOS"). `-destination` alone picks the right
# SDK per target — vitals builds its iPhone+watch app exactly this way.
xcodebuild -project "$HERE/Vatra.xcodeproj" -scheme "$SCHEME" -configuration Debug \
  -destination "platform=iOS Simulator,name=${IPHONE}" \
  -derivedDataPath "$DERIVED" build 2>&1 | tee "$DERIVED/build.log"

# The watch half must be embedded, not merely declared: an iPhone bundle without Watch/ ships a phone
# app whose watch app is missing, and only the built product can say so (vitals checks the same).
APP="$DERIVED/Build/Products/Debug-iphonesimulator/Vatra.app"
if [ -d "$APP" ]; then
  if [ -d "$APP/Watch/VatraWatch.app" ]; then
    log "watch app embedded: Watch/VatraWatch.app"
  else
    log "WARNING: no Watch/VatraWatch.app inside $APP (the watch half is not in the bundle)"
  fi
  # App Store Connect refuses a build whose bundle has no privacy manifest (ITMS-91053), so name it
  # here rather than discovering it at upload time.
  if [ -f "$APP/PrivacyInfo.xcprivacy" ]; then
    log "privacy manifest in the bundle: PrivacyInfo.xcprivacy"
  else
    log "WARNING: PrivacyInfo.xcprivacy is missing from $APP (App Store Connect rejects such a build)"
  fi
fi

APP="$(find "$DERIVED/Build/Products" -maxdepth 2 -name 'Vatra.app' -type d | head -1)"
[ -n "$APP" ] || die "Vatra.app not found under $DERIVED/Build/Products"

# Swift accepts several -AppleLanguages forms; the parenthesised list is the documented one.
shoot() {
  local device="$1" lang="$2" tag="$3" wait_s="${4:-12}"
  log "booting $device"
  xcrun simctl boot "$device" 2>/dev/null || true
  xcrun simctl bootstatus "$device" -b >/dev/null

  log "installing $APP"
  xcrun simctl install "$device" "$APP"

  if [ -n "$INVITE_URL" ]; then
    log "pairing with the demo hub through the invite deep link"
    xcrun simctl launch "$device" "$BUNDLE_ID" >/dev/null 2>&1 || true
    xcrun simctl openurl "$device" "$INVITE_URL" || die "could not open $INVITE_URL on the device"
    sleep 8
  fi

  log "capturing ${device} (${lang})"
  # Relaunching with the language arguments is what makes the app render EN or RO.
  xcrun simctl terminate "$device" "$BUNDLE_ID" >/dev/null 2>&1 || true
  # The region half of the locale must be upper case, and macOS ships bash 3.2, where ${lang^^} is a
  # parse error ("bad substitution", line 177 of the first run that got this far): use tr.
  local region
  region="$(printf '%s' "$lang" | tr '[:lower:]' '[:upper:]')"
  xcrun simctl launch "$device" "$BUNDLE_ID" -AppleLanguages "($lang)" -AppleLocale "${lang}_${region}" >/dev/null
  sleep "$wait_s"

  local shot="$OUT/${tag}-${lang}.png"
  xcrun simctl io "$device" screenshot "$shot"
  local size
  size="$(python3 - "$shot" <<'PY'
import struct,sys
with open(sys.argv[1],'rb') as f: head = f.read(33)
w,h = struct.unpack('>II', head[16:24])
print(f'{w}x{h}')
PY
)"
  printf '   %s  %s\n' "$(basename "$shot")" "$size"

  # The whole point of capturing is a size the store accepts — say so, do not assume it.
  case "$tag" in
    iphone) [ "$size" = "1320x2868" ] || log "NOTE: iPhone shots are $size, not the documented 1320x2868 — check App Store Connect's accepted sizes for this runtime" ;;
    ipad)   [ "$size" = "2064x2752" ] || log "NOTE: iPad shots are $size, not the documented 2064x2752" ;;
  esac
}

for lang in en ro; do
  shoot "$IPHONE" "$lang" iphone
  [ -n "$IPAD" ] && shoot "$IPAD" "$lang" ipad
done

log "done: $(ls -1 "$OUT" | tr '\n' ' ')"
log "upload these under App Store Connect > the app > Previews and Screenshots (per locale)."
[ -n "$INVITE_URL" ] || log "NOTE: VATRA_INVITE_URL was not set, so the shots show the pairing screen."
