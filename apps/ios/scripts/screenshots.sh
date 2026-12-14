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
# The watch's own `vmd_` token, minted by pair_watch below; empty when pairing is off.
WATCH_TOKEN=""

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

# Pairs ONE simulator with the demo home, through the app's own sign-in form, so every shot of that
# device shows a real home. Called once per device before its captures: the pairing lives in that
# simulator's app container, not in this shell.
#
# The credentials go in the ENVIRONMENT of xcodebuild (Apple's TEST_RUNNER_ prefix). They were
# silently dropped when passed as trailing build settings: run 49222088130 reported "1 test skipped"
# and the capture came out as the pairing screen, which is worse than having no shot at all because
# it looks like a success. VATRA_REQUIRE_PAIRING turns "no credentials reached the runner" from a
# skip into a failure, so that can never happen quietly again.
pair_device() {
  local device="$1" pair_log
  if [ "$TRY_PAIRING" != "1" ]; then
    log "NOTE: pairing is off (VATRA_TRY_PAIRING is not 1); the shots show the pairing screen."
    return 0
  fi
  if [ -z "$DEMO_HUB" ] || [ -z "$DEMO_EMAIL" ] || [ -z "$DEMO_PASSWORD" ]; then
    die "VATRA_TRY_PAIRING=1 but the demo credentials are incomplete (hub / email / password), so no shot can show a home"
  fi
  pair_log="$DERIVED/pair-$(printf '%s' "$device" | tr ' ' '-').log"
  log "pairing $device with $DEMO_HUB through the app's sign-in form (VatraUITests)"
  # BOUNDED, and the bound is not cosmetic: measured 2026-12-14 (run 49284806070) this test hung for
  # 24 minutes with no output, `xcodebuild` was still running when the 45-minute step bound killed it,
  # and the job produced NO artifact at all — the failure named the step, not the cause. A hung UI test
  # must cost one bounded wait and then say so. (macOS ships no `timeout`; run_bounded is the watchdog.)
  if ! run_bounded 900 env TEST_RUNNER_VATRA_DEMO_HUB="$DEMO_HUB" \
      TEST_RUNNER_VATRA_DEMO_EMAIL="$DEMO_EMAIL" \
      TEST_RUNNER_VATRA_DEMO_PASSWORD="$DEMO_PASSWORD" \
      TEST_RUNNER_VATRA_REQUIRE_PAIRING=1 \
      xcodebuild -project "$HERE/Vatra.xcodeproj" -scheme "$SCHEME" -configuration Debug \
        -destination "platform=iOS Simulator,name=${device}" -derivedDataPath "$DERIVED" \
        -only-testing:VatraUITests/PairWithDemo/testPairWithDemoHub test >"$pair_log" 2>&1; then
    tail -40 "$pair_log" >&2
    die "the pairing test on $device failed or did not finish within 900 s (full log: $pair_log)"
  fi
  if grep -q "testPairWithDemoHub]' skipped" "$pair_log"; then
    tail -40 "$pair_log" >&2
    die "the pairing test SKIPPED on $device, so the credentials never reached the runner (full log: $pair_log)"
  fi
  grep -q "Test Suite 'PairWithDemo' passed" "$pair_log" \
    || { tail -40 "$pair_log" >&2; die "the pairing test did not pass on $device (full log: $pair_log)"; }
  # Proof that the app really got the values, without ever printing them.
  grep -o 'pairing: hub [0-9]* chars, email [0-9]* chars, password [0-9]* chars' "$pair_log" | tail -1 || true
  log "paired: $device shows the demo home from here on"
}

# The watch cannot be tapped from a headless runner, so it is paired the way the phone's sign-in form
# pairs — POST /api/devices/pair with the demo account — and the resulting token is handed to the app as
# a launch argument, which it reads in Simulator builds only (VatraWatchApp.swift: seedCaptureHub). Without
# this the shot is the "Join a home" screen: it is honest, but it shows no app in use, which is not what
# a store screenshot is for. A run that cannot mint the token fails, for the same reason pairing does.
pair_watch() {
  local out body
  [ -n "$WATCH" ] || return 0
  if [ "$TRY_PAIRING" != "1" ]; then
    log "NOTE: pairing is off (VATRA_TRY_PAIRING is not 1); the watch shot shows its join-a-home screen."
    return 0
  fi
  body="$(python3 - "$DEMO_EMAIL" "$DEMO_PASSWORD" <<'PY'
import json,sys
print(json.dumps({"email": sys.argv[1], "password": sys.argv[2], "name": "Vatra Watch", "platform": "vatra-watchos"}))
PY
)"
  log "pairing the watch with $DEMO_HUB (POST /api/devices/pair as vatra-watchos)"
  out="$(curl -sS --max-time 60 -X POST "$DEMO_HUB/api/devices/pair" \
    -H 'content-type: application/json' -H 'accept: application/json' -d "$body" 2>/dev/null || true)"
  WATCH_TOKEN="$(printf '%s' "$out" | python3 -c 'import json,sys
try: print((json.load(sys.stdin) or {}).get("token") or "")
except Exception: print("")')"
  [ -n "$WATCH_TOKEN" ] \
    || die "could not mint a watch token from $DEMO_HUB (the API said: $(printf '%s' "$out" | head -c 300))"
  log "watch paired: a $(printf '%s' "$WATCH_TOKEN" | wc -c | tr -d ' ')-char token, so the shot shows the demo home"
}

shoot() {
  local device="$1" lang="$2" tag="$3" wait_s="${4:-12}"
  log "booting $device (bounded to 240 s)"
  # Bounded for the same reason as the watch: `bootstatus -b` waits forever, and a device that never
  # comes up must cost its own shot, not the run. It is pre-booted in the background, so this normally
  # returns at once.
  boot_bounded "$device" 240 \
    || { log "NOTE: $device did not finish booting in 240 s — skipping the ${tag} shot for ${lang}"; return 0; }

  log "installing $APP"
  xcrun simctl install "$device" "$APP"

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
  local device="$1" lang="$2" wait_s="${3:-12}" region watch_app size shot
  local demo_args=""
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

  region="$(printf '%s' "$lang" | tr '[:lower:]' '[:upper:]')"
  if [ -n "$WATCH_TOKEN" ]; then
    demo_args="-vatra-demo-hub $DEMO_HUB -vatra-demo-token $WATCH_TOKEN"
  fi
  xcrun simctl terminate "$device" "$BUNDLE_ID_WATCH" >/dev/null 2>&1 || true
  run_bounded 120 xcrun simctl launch "$device" "$BUNDLE_ID_WATCH" $demo_args -AppleLanguages "($lang)" -AppleLocale "${lang}_${region}" >/dev/null \
    || { log "NOTE: the watch app did not launch on $device within 120 s — skipping the watch shot"; return 0; }
  # A seeded hub fetches /api/v1/app/state over the network, so give it longer than a local screen.
  sleep "$([ -n "$WATCH_TOKEN" ] && echo 20 || echo "$wait_s")"

  # The screenshot cannot say whether the hub was seeded or the app fell back to "Join a home"; the app's
  # own log can, and a reader of the run should not have to open the PNG to find out. Advisory only: the
  # `log` command itself is moody on a fresh simulator, so a failure to read it is not a failed capture.
  # Once, on the first capture: the answer is the same for both, and `log show` is not cheap on a
  # watch simulator.
  if [ -n "$WATCH_TOKEN" ] && [ "$lang" = "en" ]; then
    if run_bounded 30 xcrun simctl spawn "$device" log show --last 3m --style compact \
      --predicate 'eventMessage CONTAINS "vatra capture"' > "$DERIVED/watch-log.txt" 2>&1; then
      if grep -q 'vatra capture: seeded hub' "$DERIVED/watch-log.txt"; then
        log "watch app reported the seeded hub (log: $DERIVED/watch-log.txt)"
      else
        log "NOTE: the watch app did NOT report a seeded hub — check $DERIVED/watch-log.txt and expect a join-a-home shot"
      fi
    else
      log "NOTE: could not read the watch app's log to confirm the seeded hub (the shot is still captured)"
    fi
  fi

  shot="$OUT/watch-${lang}.png"
  run_bounded 60 xcrun simctl io "$device" screenshot "$shot" \
    || { rm -f "$shot"; log "NOTE: the watch screenshot on $device timed out — skipping it"; return 0; }
  size="$(python3 - "$shot" <<'PY'
import struct,sys
with open(sys.argv[1],'rb') as f: head = f.read(33)
w,h = struct.unpack('>II', head[16:24])
print(f'{w}x{h}')
PY
)"
  printf '   %s  %s\n' "$(basename "$shot")" "$size"
  case "$size" in
    416x496|396x484|422x514) : ;;
    *) log "NOTE: the watch shot is $size; Apple accepts 416x496 (46 mm), 396x484 (45 mm) and 422x514 (Ultra)" ;;
  esac
}

# Pair each device that gets captured, before the loop, so every shot of it shows a home. Doing it
# per device (not once) matters: the pairing lives on that simulator, and the iPad is a second one.
pair_device "$IPHONE"
if [ -n "$IPAD" ]; then pair_device "$IPAD"; fi
pair_watch

for lang in en ro; do
  shoot "$IPHONE" "$lang" iphone
  [ -n "$IPAD" ] && shoot "$IPAD" "$lang" ipad
  shoot_watch "$WATCH" "$lang"
done

log "done: $(ls -1 "$OUT" | tr '\n' ' ')"
log "upload these under App Store Connect > the app > Previews and Screenshots (per locale)."
if [ "$TRY_PAIRING" != "1" ]; then
  log "NOTE: pairing was off, so these captures show the pairing screen; set VATRA_TRY_PAIRING=1 with the demo credentials for store-ready ones."
fi
