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
BUNDLE_ID="ro.vatra.home"
BUNDLE_ID_WATCH="ro.vatra.home.watchkitapp"
SCHEME="Vatra"

# Demo-hub credentials. With VATRA_TRY_PAIRING=1 the script pairs each captured simulator itself,
# through the app's own sign-in form (VatraUITests/PairWithDemo), which is what makes the shots show
# a real home instead of the "Join a home" screen — Apple 2.3.3 asks for the app in use.
DEMO_HUB="${VATRA_DEMO_HUB:-}"
DEMO_EMAIL="${VATRA_DEMO_EMAIL:-}"
DEMO_PASSWORD="${VATRA_DEMO_PASSWORD:-}"
# Pairing is OFF by default so a developer's run does nothing surprising — and it is REQUIRED when it
# is on: a run that cannot pair fails instead of quietly shipping pairing-screen shots.
#
# Why a UI test and not the pairing deep link (measured 2026-12-14, run 49214868892): the link IS
# delivered and the app DOES receive it, but iOS then puts up its own "Open in Vatra?" confirmation
# that nothing headless can tap, so that capture showed the pairing screen WITH a modal over it.
# Typing the code into the app's sign-in form needs no confirmation at all.
TRY_PAIRING="${VATRA_TRY_PAIRING:-0}"
log() { printf '== %s\n' "$*"; }
# For the one function that also prints a value: `$(pair_device …)` captures stdout, so its progress goes
# to stderr. Without this the token would be every log line plus the token, and the app would store a
# nonsense credential (a silent failure that looks exactly like a pairing problem).
logerr() { printf '== %s\n' "$*" >&2; }
die() { printf '!! %s\n' "$*" >&2; exit 1; }

# What does this PNG show? Answered by the repo's own recogniser (`scripts/store-shots/screen.mjs`), the
# same one the store-checks gate runs, so the capture run and CI judge a shot the same way.
#
# Prints exactly one word: `onboarding`, `blank`, `in-app`, or `unknown`. The verdict is the FOURTH
# tab-separated field of the module's line, read with awk rather than by pattern-matching the tail: the
# detail text mentions the onboarding REFERENCES even for an in-app shot (`nearest=watch-onboarding-en`),
# so a suffix match would call every good capture onboarding.
#
# `unknown` is a real state, not a synonym for "fine": it is what you get when the judge cannot run at all
# (no `node` on PATH, no module). A first version folded that into "not onboarding" and a proof caught it —
# with no `node`, every file including a known onboarding screen came back as in-app.
shot_screen() {
  local shot="$1" mod="$HERE/../../scripts/store-shots/screen.mjs" out
  command -v node >/dev/null 2>&1 || { printf 'unknown\n'; return 0; }
  [ -f "$mod" ] || { printf 'unknown\n'; return 0; }
  out="$(node "$mod" "$shot" 2>/dev/null | awk -F '\t' 'NR==1 { print $4 }')"
  case "$out" in
    onboarding|blank|in-app) printf '%s\n' "$out" ;;
    *) printf 'unknown\n' ;;
  esac
}

# Launch the app on a device with the capture's language/region, and — when paired — the demo hub.
# Relaunching with the language arguments is what makes the app render EN or RO.
launch_app() {
  local device="$1" lang="$2" token="${3:-}" region
  # The region half of the locale must be upper case, and macOS ships bash 3.2, where ${lang^^} is a
  # parse error ("bad substitution", line 177 of the first run that got this far): use tr.
  region="$(printf '%s' "$lang" | tr '[:lower:]' '[:upper:]')"
  xcrun simctl terminate "$device" "$BUNDLE_ID" >/dev/null 2>&1 || true
  xcrun simctl launch "$device" "$BUNDLE_ID" \
    $(if [ -n "$token" ]; then printf '%s' "-vatra-demo-hub $DEMO_HUB -vatra-demo-token $token"; fi) \
    -AppleLanguages "($lang)" -AppleLocale "${lang}_${region}" >/dev/null
}

# The pixel size of a PNG, read from its IHDR.
png_size() {
  python3 - "$1" <<'PY'
import struct,sys
with open(sys.argv[1],'rb') as f: head = f.read(33)
w,h = struct.unpack('>II', head[16:24])
print(f'{w}x{h}')
PY
}

# Launch the embedded watch app on its simulator, with the demo hub when one was seeded.
launch_watch() {
  local device="$1" lang="$2" token="${3:-}" region demo_args=""
  region="$(printf '%s' "$lang" | tr '[:lower:]' '[:upper:]')"
  if [ -n "$token" ]; then demo_args="-vatra-demo-hub $DEMO_HUB -vatra-demo-token $token"; fi
  xcrun simctl terminate "$device" "$BUNDLE_ID_WATCH" >/dev/null 2>&1 || true
  run_bounded 120 xcrun simctl launch "$device" "$BUNDLE_ID_WATCH" $demo_args \
    -AppleLanguages "($lang)" -AppleLocale "${lang}_${region}" >/dev/null
}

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

# Which devices to capture. `all` (default) is the committed set. `phone` (iPhone + iPad) and `watch`
# exist so the two halves can run as two jobs of one workflow (`.github/workflows/apple-screenshots.yml`,
# input `split`): the watch capture is a separate simulator and a separate pairing, so splitting it is
# the only way to overlap the two. Each half mints ONLY the tokens it needs, so a watch-only job never
# touches a phone simulator, and a half that cannot pair still fails rather than shipping a pairing shot.
SHOTS_DEVICES="${VATRA_SHOTS_DEVICES:-all}"
case "$SHOTS_DEVICES" in
  all | phone | watch) ;;
  *) die "VATRA_SHOTS_DEVICES must be all, phone or watch (got '$SHOTS_DEVICES')" ;;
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
# The watch app is part of the submitted bundle, so App Store Connect asks for its screenshots too.
# The 46 mm runtime yields 416x496 and the 45 mm one 396x484 — both are accepted by Apple; the script
# prints which one it got instead of assuming.
DEVICE_PREFS_WATCH=("apple watch series 11 (46mm)" "apple watch series 11 (45mm)" "apple watch series 10 (46mm)" "apple watch ultra 3" "apple watch ultra 2" "apple watch")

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
WATCH="$(pick_pref "${DEVICE_PREFS_WATCH[@]}")"
[ -n "$IPHONE" ] || die "no iPhone simulator device found (scripts/screenshots.sh list)"
log "iPhone simulator: ${IPHONE}"
[ -n "$IPAD" ] && log "iPad simulator:   ${IPAD}" || log "iPad simulator:   (none on this runtime — skipping iPad shots)"
[ -n "$WATCH" ] && log "watch simulator:  ${WATCH}" || log "watch simulator:  (none on this runtime — skipping the watch shot)"

# A cold watchOS simulator is the slowest thing in this script and it needs nothing from the phone, so
# start its boot NOW, in the background, and let it warm up while xcodegen, the build, the pairing and
# the iPhone/iPad captures run (each of those is minutes).
#
# It is paired to an iPhone simulator, and a watch booted before its companion can sit in "Booting"
# indefinitely — which is what two runs looked like before this: each spent its whole bound waiting.
# So resolve the pair (create one if the runtime has none), boot the phone side first, then the watch.
# Every step tolerates failure: a watch that still does not come up costs one shot, never the run.
warm_watch() {
  local watch_name="$1" udid phone_udid
  command -v jq >/dev/null 2>&1 || { log "NOTE: no jq here — booting the watch without its companion"; xcrun simctl boot "$watch_name" >/dev/null 2>&1 || true; return 0; }
  udid="$(xcrun simctl list devices available --json 2>/dev/null | jq -r --arg n "$watch_name" '.devices[][] | select(.name==$n) | .udid' | head -1)"
  if [ -z "$udid" ]; then
    log "NOTE: no UDID for '$watch_name' — booting it by name"
    xcrun simctl boot "$watch_name" >/dev/null 2>&1 || true
    return 0
  fi
  phone_udid="$(xcrun simctl list pairs --json 2>/dev/null | jq -r --arg w "$udid" '.pairs[]? | select(.watch.udid==$w) | .phone.udid' | head -1)"
  if [ -z "$phone_udid" ] && [ -n "$IPHONE" ]; then
    phone_udid="$(xcrun simctl list devices available --json 2>/dev/null | jq -r --arg n "$IPHONE" '.devices[][] | select(.name==$n) | .udid' | head -1)"
    if [ -n "$phone_udid" ]; then
      log "no watch/phone pair existed — pairing $watch_name with $IPHONE"
      xcrun simctl pair "$udid" "$phone_udid" >/dev/null 2>&1 || true
    fi
  fi
  if [ -n "$phone_udid" ]; then
    log "booting the watch's companion iPhone first"
    xcrun simctl boot "$phone_udid" >/dev/null 2>&1 || true
  fi
  log "booting $watch_name"
  xcrun simctl boot "$udid" >/dev/null 2>&1 || true
  xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 || true
}

if [ -n "$WATCH" ]; then
  log "pre-booting $WATCH in the background (a cold watchOS simulator is slow to come up)"
  warm_watch "$WATCH" &
fi

# The same warm-up for the phone and the iPad. MEASURED (run 49238860415, green): one `shoot()` took
# 4 min 21 s, and almost all of it is the device boot — `simctl bootstatus -b` has no timeout of its own,
# so four captures spent ~10 min just waiting for simulators to come up. Booting them here overlaps that
# wait with xcodegen, the build and the pairing tests (minutes each).
for dev in "$IPHONE" "$IPAD"; do
  if [ -n "$dev" ]; then
    log "pre-booting $dev in the background"
    ( xcrun simctl boot "$dev" >/dev/null 2>&1 || true; xcrun simctl bootstatus "$dev" -b >/dev/null 2>&1 || true ) &
  fi
done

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

# Pairs ONE device with the demo home and prints its `vmd_` token, so every shot of that device shows a
# real home. Called once per device before its captures: the token is that device's own credential and it
# is handed to the app as a launch argument at capture time.
#
# WHY NOT the sign-in form any more (MEASURED 2026-12-14, run 49296006449): `PairWithDemo` drives the
# real form through a UI test, so it costs a whole `xcodebuild test` — a SECOND build of the UI-test
# target plus a run — per simulator. That run spent 20 min building and then ~15 min per device in the
# test, and before it a 45-minute step bound killed an unbounded copy of the same test and the job
# produced no artifact at all. POST /api/devices/pair is the same request the form makes
# (`src/app/api/devices/pair/route.ts`, unauthenticated by design, rate-limited per IP); using it takes
# seconds and removes the long pole entirely. The app reads it in SIMULATOR builds only, so a device
# build has no such path (see `seedCaptureHub` in Vatra/AppModel.swift and VatraWatch/VatraWatchApp.swift).
#
# Pairing stays REQUIRED when it is on: a run that cannot mint a token fails instead of quietly shipping
# a screenshot of the "Join a home" screen, which looks like a success and is not.
pair_device() {
  local device="$1" platform="$2" label="$3" out body token
  [ -n "$device" ] || return 0
  if [ "$TRY_PAIRING" != "1" ]; then
    logerr "NOTE: pairing is off (VATRA_TRY_PAIRING is not 1); the shots show the pairing screen."
    return 0
  fi
  if [ -z "$DEMO_HUB" ] || [ -z "$DEMO_EMAIL" ] || [ -z "$DEMO_PASSWORD" ]; then
    die "VATRA_TRY_PAIRING=1 but the demo credentials are incomplete (hub / email / password), so no shot can show a home"
  fi
  # The password may contain quotes, so the body is built by python rather than by hand.
  body="$(python3 - "$DEMO_EMAIL" "$DEMO_PASSWORD" "$label" "$platform" <<'PY'
import json,sys
print(json.dumps({"email": sys.argv[1], "password": sys.argv[2], "name": sys.argv[3], "platform": sys.argv[4]}))
PY
)"
  logerr "pairing $label ($platform) with $DEMO_HUB (POST /api/devices/pair)"
  out="$(curl -sS --max-time 60 -X POST "$DEMO_HUB/api/devices/pair" \
    -H 'content-type: application/json' -H 'accept: application/json' -d "$body" 2>/dev/null || true)"
  token="$(printf '%s' "$out" | python3 -c 'import json,sys
try: print((json.load(sys.stdin) or {}).get("token") or "")
except Exception: print("")')"
  [ -n "$token" ] \
    || die "could not mint a $platform token from $DEMO_HUB (the API said: $(printf '%s' "$out" | head -c 300))"
  logerr "$label paired: a $(printf '%s' "$token" | wc -c | tr -d ' ')-char token, so its shots show the demo home"
  printf '%s' "$token"
}

shoot() {
  local device="$1" lang="$2" tag="$3" wait_s="${4:-12}" token="${5:-}"
  log "booting $device (bounded to 240 s)"
  # Bounded for the same reason as the watch: `bootstatus -b` waits forever, and a device that never
  # comes up must cost its own shot, not the run. It is pre-booted in the background, so this normally
  # returns at once.
  boot_bounded "$device" 240 \
    || { log "NOTE: $device did not finish booting in 240 s — skipping the ${tag} shot for ${lang}"; return 0; }

  log "installing $APP"
  xcrun simctl install "$device" "$APP"

  log "capturing ${device} (${lang})"
  launch_app "$device" "$lang" "$token"
  sleep "$([ -n "$token" ] && echo 20 || echo "$wait_s")"

  local shot="$OUT/${tag}-${lang}.png"
  xcrun simctl io "$device" screenshot "$shot"
  local size verdict
  size="$(png_size "$shot")"
  printf '   %s  %s\n' "$(basename "$shot")" "$size"

  # The whole point of capturing is a size the store accepts — say so, do not assume it.
  case "$tag" in
    iphone) [ "$size" = "1320x2868" ] || log "NOTE: iPhone shots are $size, not the documented 1320x2868 — check App Store Connect's accepted sizes for this runtime" ;;
    ipad)   [ "$size" = "2064x2752" ] || log "NOTE: iPad shots are $size, not the documented 2064x2752" ;;
  esac

  # Same judge as the watch (see shoot_watch), and the same ONE retry: a shot taken before the app rendered
  # is a flat rectangle (measured on the committed ipad-13-ro.png, 119 KB of white), and relaunching with a
  # longer wait is what turns that into a real capture instead of a lost run.
  if [ -n "$token" ]; then
    verdict="$(shot_screen "$shot")"
    if [ "$verdict" != "in-app" ]; then
      log "screen ($tag $lang): $verdict — the app may still have been rendering; relaunching with a longer wait, once"
      rm -f "$shot"
      launch_app "$device" "$lang" "$token"
      sleep 45
      xcrun simctl io "$device" screenshot "$shot"
      size="$(png_size "$shot")"
      printf '   %s  %s (retry)\n' "$(basename "$shot")" "$size"
      verdict="$(shot_screen "$shot")"
    fi
    log "screen ($tag $lang): $verdict"
    case "$verdict" in
      in-app) : ;;
      onboarding) rm -f "$shot"; die "the ${lang} ${tag} shot is an onboarding screen even though the device was paired — refusing to ship it" ;;
      unknown) rm -f "$shot"; die "the screen judge could not run for the ${lang} ${tag} shot, so an unjudged capture must not ship" ;;
      *) rm -f "$shot"; die "the ${lang} ${tag} shot is $verdict even after a relaunch — not a store screenshot" ;;
    esac
  fi
}

# The watch app ships INSIDE the iPhone bundle (Vatra.app/Watch/VatraWatch.app), so the watch
# simulator has no app until that bundle is installed on it — which is why this cannot reuse the
# iPhone capture. The watch talks to a hub through the phone, so on a fresh watch simulator it shows
# its own "no hub yet" state: that is what a reviewer sees before pairing, and it is honest.
# Run a command with a hard bound, reporting 124 when the bound expires (the `timeout` convention).
# macOS ships no `timeout`, so the bound is a watchdog on the backgrounded child. `simctl
# install|launch|io` wait on a device that can wedge, and each of those would otherwise park the run
# until the 6 h limit: a stuck simulator costs the watch shot, never the job.
#
# The kill must be UNCONDITIONAL: a wedged `simctl` can ignore SIGTERM, and a loop that only sends TERM
# then keeps polling `kill -0` never ends — which is exactly how a capture step ran past every bound
# without producing an artifact. So: TERM, a short grace window, KILL, and return either way.
run_bounded() {
  local seconds="$1"; shift
  local pid waited=0 grace rc
  "$@" &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$seconds" ]; then
      kill "$pid" 2>/dev/null || true
      grace=0
      while kill -0 "$pid" 2>/dev/null && [ "$grace" -lt 10 ]; do
        sleep 1
        grace=$((grace + 1))
      done
      kill -9 "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      return 124
    fi
    sleep 2
    waited=$((waited + 2))
  done
  wait "$pid"
  rc=$?
  return "$rc"
}

# `simctl bootstatus -b` has no timeout of its own either, and a cold watchOS simulator can take many
# minutes to reach "Booted" — an unbounded wait here parks the job the same way. Boots that exceed the
# bound are reported as a skip, so the run still produces the shots it can.
boot_bounded() {
  local device="$1" seconds="${2:-300}" waited=0 pid grace
  xcrun simctl boot "$device" 2>/dev/null || true
  xcrun simctl bootstatus "$device" -b >/dev/null 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$seconds" ]; then
      kill "$pid" 2>/dev/null || true
      grace=0
      while kill -0 "$pid" 2>/dev/null && [ "$grace" -lt 10 ]; do
        sleep 1
        grace=$((grace + 1))
      done
      kill -9 "$pid" 2>/dev/null || true
      return 1
    fi
    sleep 3
    waited=$((waited + 3))
  done
  wait "$pid" 2>/dev/null || return 1
  return 0
}

shoot_watch() {
  local device="$1" lang="$2" wait_s="${3:-12}" token="${4:-$WATCH_TOKEN}" watch_app size shot
  [ -n "$device" ] || { log "NOTE: no watchOS simulator on this runtime — skipping the watch shot"; return 0; }
  watch_app="$(find "$APP/Watch" -maxdepth 1 -name 'VatraWatch.app' -type d 2>/dev/null | head -1)"
  [ -n "$watch_app" ] || { log "NOTE: Watch/VatraWatch.app is not in the bundle — skipping the watch shot"; return 0; }

  log "booting $device (bounded to 300 s)"
  boot_bounded "$device" 300 \
    || {
      log "NOTE: $device did not finish booting in 300 s — skipping the watch shot for ${lang}"
      # Say WHY in the run itself: the watch devices and their state, so the next reader does not have
      # to guess whether the runtime exists, the device is shut down, or it is stuck booting.
      xcrun simctl list devices available 2>/dev/null | grep -iE 'apple watch' | sed 's/^ *//' | head -5 | sed 's/^/  watch device: /' || true
      return 0
    }
  log "installing $watch_app on the watch"
  run_bounded 180 xcrun simctl install "$device" "$watch_app" \
    || { log "NOTE: installing the watch app on $device failed or timed out — skipping the watch shot"; return 0; }

  launch_watch "$device" "$lang" "$token"
  # A seeded hub fetches /api/v1/app/state over the network, so give it longer than a local screen.
  sleep "$([ -n "$token" ] && echo 20 || echo "$wait_s")"

  shot="$OUT/watch-${lang}.png"
  run_bounded 60 xcrun simctl io "$device" screenshot "$shot" \
    || { rm -f "$shot"; log "NOTE: the watch screenshot on $device timed out — skipping it"; return 0; }
  size="$(png_size "$shot")"
  printf '   %s  %s\n' "$(basename "$shot")" "$size"
  case "$size" in
    416x496|396x484|422x514) : ;;
    *) log "NOTE: the watch shot is $size; Apple accepts 416x496 (46 mm), 396x484 (45 mm) and 422x514 (Ultra)" ;;
  esac

  # The shot itself is the ground truth for "did the seeding work", and it is the judge that has a
  # negative control: `screen.mjs` compares the pixels against references generated by the same code and
  # its suite proves a one-line mutation breaks that comparison. Reading the app's NSLog instead produced
  # a FALSE negative in run 49306568032 — the run printed "did NOT report a seeded hub" while every shot
  # was a correct demo home — so the log is no longer consulted.
  #
  # With pairing ON, anything that is not `in-app` is a FAILURE, not a skip: an onboarding shot is exactly
  # what Apple's 2.3.3 rejects, a blank one shows nothing at all, and an unjudgeable one must not ship
  # either — all three would look like success. A flat capture is retried once after a relaunch, because a
  # cold watch app is slow to draw. Without a token the onboarding screen is expected, so it is only
  # reported.
  local verdict
  verdict="$(shot_screen "$shot")"
  if [ -n "$token" ] && [ "$verdict" != "in-app" ]; then
    log "screen (watch $lang): $verdict — relaunching with a longer wait, once"
    rm -f "$shot"
    launch_watch "$device" "$lang" "$token"
    sleep 45
    run_bounded 60 xcrun simctl io "$device" screenshot "$shot" || { rm -f "$shot"; log "NOTE: the retried watch screenshot timed out — skipping it"; return 0; }
    size="$(png_size "$shot")"
    printf '   %s  %s (retry)\n' "$(basename "$shot")" "$size"
    verdict="$(shot_screen "$shot")"
  fi
  log "screen (watch ${lang}): $verdict"
  case "$verdict" in
    in-app) : ;;
    onboarding)
      if [ -n "$token" ]; then rm -f "$shot"; die "the ${lang} watch shot is the onboarding screen even though the watch was paired — refusing to ship it"; fi
      log "NOTE: the ${lang} watch shot is the onboarding screen (pairing was off, so that is expected)" ;;
    *)
      if [ -n "$token" ]; then rm -f "$shot"; die "the ${lang} watch shot is $verdict even after a relaunch — not a store screenshot"; fi ;;
  esac
}

# Pair each device that gets captured, before the loop, so every shot of it shows a home. One token per
# device (not one for all): the hub records them as separate devices, which is what a reviewer expects.
PHONE_TOKEN=""
IPAD_TOKEN=""
WATCH_TOKEN=""
[ "$SHOTS_DEVICES" != "watch" ] && PHONE_TOKEN="$(pair_device "$IPHONE" vatra-ios 'Vatra iPhone')"
[ "$SHOTS_DEVICES" != "watch" ] && [ -n "$IPAD" ] && IPAD_TOKEN="$(pair_device "$IPAD" vatra-ios 'Vatra iPad')"
[ "$SHOTS_DEVICES" != "phone" ] && WATCH_TOKEN="$(pair_device "$WATCH" vatra-watchos 'Vatra Watch')"

for lang in en ro; do
  if [ "$SHOTS_DEVICES" != "watch" ]; then
    shoot "$IPHONE" "$lang" iphone 12 "$PHONE_TOKEN"
    [ -n "$IPAD" ] && shoot "$IPAD" "$lang" ipad 12 "$IPAD_TOKEN"
  fi
  if [ "$SHOTS_DEVICES" != "phone" ]; then
    shoot_watch "$WATCH" "$lang" 12 "$WATCH_TOKEN"
  fi
done

log "done: $(ls -1 "$OUT" | tr '\n' ' ')"
log "upload these under App Store Connect > the app > Previews and Screenshots (per locale)."
if [ "$TRY_PAIRING" != "1" ]; then
  log "NOTE: pairing was off, so these captures show the pairing screen; set VATRA_TRY_PAIRING=1 with the demo credentials for store-ready ones."
fi
