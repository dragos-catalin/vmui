#!/usr/bin/env bash
# Mac App Store screenshots for Vatra — the TAURI desktop app, NOT the iOS app.
#
# The macOS record is `ro.vatra.desktop` and that bundle is `apps/desktop` (Tauri 2,
# `mainBinaryName: vmui-desktop`). `apps/ios/project.yml` deliberately has NO macOS target; an earlier
# revision of docs/runbooks/appstore-connect-submission.md called that missing target a blocker, which
# would have produced a second Mac app nobody asked for. The Tauri window is the thing to photograph.
#
#   scripts/store-shots/mac-capture.sh <out-dir> [locale ...]     capture (default locales: en ro)
#   scripts/store-shots/mac-capture.sh --check <out-dir>          verify sizes only, capture nothing
#
# It writes `mac-<locale>.png`, each exactly 1440x900 — an App Store size for Mac and the one a hosted
# runner's display shows whole (measured: the sibling `vitals` Mac capture on the same kind of runner
# produces exactly 1440x900).
#
# ==============================  RUN AND VERIFIED  ==============================
# `.github/workflows/mac-screenshots.yml` runs this on a hosted macOS runner and uploads the PNGs as the
# `vatra-macos-screenshots` artefact. MEASURED 2026-12-15 (run 49411260896): two DISTINCT files,
# mac-en.png (English) and mac-ro.png (Romanian), each 1440x900.
#
# A dispatch on `macos-15` was never acquired by a runner and was cancelled by GitHub after 15 min
# ("capacity constraints, jobs targeting macOS arm64 runners"); `macos-latest` got one at once. The Rust
# build is warning-clean under the runner's default `RUSTFLAGS=-D warnings`.
# The app opens on its DEFAULT page (Ambilight). MEASURED 2026-12-15 (run 49413319869): seeding the demo
# hub SUCCEEDS (`POST /api/devices/pair` returns a token, hub.json is written, the log says "paired") but
# the page renders unchanged — the demo hub answers a bare `/api/*` from a desktop device with
# 307 -> /sign-in. So the shots show the app's real UI with its status banner, not a connected home:
# a limitation of the demo hub for a desktop client, not of this capture.
#
# The one Mac behind this repo (`vmui-mac`, a GCE guest) cannot capture, MEASURED by the sibling
# `vitals` repo on the same guest, whose `scripts/macos/appstore-screenshots.sh` carries the evidence:
#   - the guest DOES have a console GUI session (`who` -> `dragos console`), so a missing session is
#     NOT the reason;
#   - `screencapture` refuses anyway: "could not create image from display" for the screen and
#     "could not create image from window" for `-l <winid>`;
#   - dumping the framebuffer from the HOST over QEMU QMP ("screendump") works but returns a BLANK
#     1920x1080 frame: one colour, #E5E5E5, stddev 0. The guest's WindowServer draws its windows, but
#     nothing reaches QEMU's VRAM.
# So the requirement is a Mac whose display macOS will share: a GitHub `macos-*` runner (its runners have
# a logged-in GUI session, which is how the `vitals` script works) or real Apple-silicon hardware.
#
# The window id comes from CoreGraphics by PID (same approach as `vitals`): `screencapture -l` wants a
# CGWindowID, and there is no shell tool for it. The app must be built with a window at the screenshot
# size — a Tauri config MERGE REPLACES ARRAYS WHOLE, so the temp config below restates the window in
# full rather than patching one field.
#
# Locale: the app does NOT read an environment variable. `apps/desktop/src-tauri/src/i18n.rs` loads
# `<app data>/lang.txt` at startup (`app.path().app_data_dir()` -> ~/Library/Application Support/
# ro.vatra.desktop on macOS) and defaults to "ro". MEASURED 2026-12-15: passing VATRA_LOCALE produced two
# BYTE-IDENTICAL PNGs (one language under two names), so the script writes lang.txt before each launch.
set -euo pipefail

MODE=capture
if [ "${1:-}" = "--check" ]; then MODE=check; shift; fi
OUT="${1:?usage: $0 [--check] <out-dir> [locale ...]}"
shift || true
LOCALES=("$@")
[ "${#LOCALES[@]}" -gt 0 ] || LOCALES=(en ro)

# 1440x900 is an App Store size for Mac AND the size a hosted runner's display shows whole (measured:
# the sibling `vitals` Mac capture on the same kind of runner is exactly 1440x900). Apple also accepts
# 2560x1600, but no runner this repo can reach presents it natively, and an upscaled file is only softer.
WIDTH=1440
HEIGHT=900
log() { printf '== %s\n' "$*"; }
die() { printf '!! %s\n' "$*" >&2; exit 1; }

# One size reader for both modes: sips ships with macOS, like the `vitals` script relies on.
png_size() {
  sips -g pixelWidth -g pixelHeight "$1" 2>/dev/null | awk '/pixelWidth/ {w=$2} /pixelHeight/ {h=$2} END {print w "x" h}'
}

if [ "$MODE" = check ]; then
  [ "$(uname -s)" = "Darwin" ] || die "--check needs macOS (sips); it can also run anywhere with python3"
  shopt -s nullglob
  shots=("$OUT"/mac-*.png)
  ((${#shots[@]})) || die "no mac-*.png in $OUT"
  bad=0
  for f in "${shots[@]}"; do
    size="$(png_size "$f")"
    if [ "$size" = "${WIDTH}x${HEIGHT}" ]; then
      log "$(basename "$f") $size OK"
    else
      log "$(basename "$f") $size MISMATCH (expected ${WIDTH}x${HEIGHT})"
      bad=1
    fi
  done
  [ "$bad" = 0 ] || die "an App Store Mac screenshot must be exactly ${WIDTH}x${HEIGHT}"
  exit 0
fi

[ "$(uname -s)" = "Darwin" ] || die "this script needs macOS: it drives the Tauri window and screencapture"
command -v pnpm >/dev/null 2>&1 || die "pnpm is not on PATH"
command -v swift >/dev/null 2>&1 || die "swift is not on PATH (needed only for the CoreGraphics window id)"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$OUT"
cd "$ROOT"

# A headless macOS host starts with a small virtual display, and `screencapture -l` captures a window
# larger than the display CLIPPED, which the size assertion below would then reject. The target
# (1440x900) fits the runner's default display, and GitHub's older x86 runners also accept it through a
# VMware tool (the arm64 ones have no such tool) — so this is best effort and REPORTED, and the size
# check below still decides: a host with a display smaller than 1440x900 fails loudly, never silently.
set_display_size() {
  local tool="/Library/Application Support/VMware Tools/vmware-resolutionSet"
  if [ -x "$tool" ] && sudo -n "$tool" "$WIDTH" "$HEIGHT" >/dev/null 2>&1; then
    sleep 3
    log "display set to ${WIDTH}x${HEIGHT}"
  else
    log "display left as-is (no '${tool}' or no passwordless sudo): the capture must still fit"
  fi
  system_profiler SPDisplaysDataType 2>/dev/null | awk -F': ' '/Resolution/{print "display: " $2}' || true
}
set_display_size

# The window at exactly the screenshot size. `decorations: false` keeps the OS chrome out of the shot;
# `center: true` puts it where a runner's display shows it whole.
CONF="$(mktemp -d)/shots.conf.json"
cat > "$CONF" <<JSON
{"app":{"windows":[{"label":"main","title":"Vatra","width":${WIDTH},"height":${HEIGHT},"resizable":false,"center":true,"decorations":false,"transparent":false,"visible":true,"backgroundColor":"#110b07"}]}}
JSON

log "building the desktop app (no bundle) with a ${WIDTH}x${HEIGHT} window"
pnpm install --frozen-lockfile >/dev/null
(
  cd apps/desktop
  pnpm exec tauri build --no-bundle --config "$CONF"
)

# `apps/desktop/src-tauri/Cargo.toml` is a plain [package] with no workspace above it, so the binary
# lands in that crate's target dir. Both locations are probed so a future workspace move fails loudly
# rather than silently capturing nothing.
BIN=""
for candidate in \
  "$ROOT/apps/desktop/src-tauri/target/release/vmui-desktop" \
  "$ROOT/target/release/vmui-desktop"; do
  [ -x "$candidate" ] && BIN="$candidate" && break
done
[ -n "$BIN" ] || die "no vmui-desktop binary in apps/desktop/src-tauri/target/release or target/release"

# The CGWindowID of OUR process, from CoreGraphics: `screencapture -l` wants it and no shell tool gives it.
WINID="$(mktemp -d)/winid.swift"
cat > "$WINID" <<'SWIFT'
import CoreGraphics
let pid = Int32(CommandLine.arguments[1])!
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for w in list where (w[kCGWindowOwnerPID as String] as? Int32) == pid {
  let b = w[kCGWindowBounds as String] as! [String: CGFloat]
  if b["Width"]! >= 1000 { print(w[kCGWindowNumber as String] as! Int); break }
}
SWIFT

# `i18n.rs` reads `<app data>/lang.txt` ("ro" default, or "en") — not the environment.
DATA="$HOME/Library/Application Support/ro.vatra.desktop"
mkdir -p "$DATA"

# Optional pairing. The app reads its hub ONLY from `<app data>/hub.json` (`{url, token: hex(raw),
# protected:false}` — `hub.rs`), never from the environment, so the token is minted through the same API
# the app calls (`POST /api/devices/pair`, as the iOS capture does) and written there. Silent when the
# demo credentials are absent. MEASURED 2026-12-15: it pairs (the log says so) yet the demo hub 307s a
# bare `/api/*` to `/sign-in`, so the page is unchanged — keep this as the correct mechanism for a hub
# that serves a paired desktop, not as a fix for the demo one.
seed_hub() {
  if [ -z "${VATRA_DEMO_HUB:-}" ] || [ -z "${VATRA_DEMO_EMAIL:-}" ] || [ -z "${VATRA_DEMO_PASSWORD:-}" ]; then
    log "no VATRA_DEMO_* credentials: the shots will show the unpaired app"
    return 0
  fi
  python3 -c 'import json,os;print(json.dumps({"name":"Vatra (screenshots)","platform":"macos","email":os.environ["VATRA_DEMO_EMAIL"],"password":os.environ["VATRA_DEMO_PASSWORD"]}))' > "$DATA/pair-body.json"
  if ! resp="$(curl -fsS -H 'content-type: application/json' --data-binary "@$DATA/pair-body.json" "$VATRA_DEMO_HUB/api/devices/pair")"; then
    rm -f "$DATA/pair-body.json"
    log "pairing with the demo hub FAILED; the shots will show the unpaired app"
    return 0
  fi
  rm -f "$DATA/pair-body.json"
  tok="$(printf '%s' "$resp" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("token",""))')"
  if [ -z "$tok" ]; then
    log "pairing returned no token; the shots will show the unpaired app"
    return 0
  fi
  python3 -c 'import json,sys,pathlib;pathlib.Path(sys.argv[1]).write_text(json.dumps({"url":sys.argv[2],"token":sys.argv[3].encode().hex(),"protected":False}))' "$DATA/hub.json" "$VATRA_DEMO_HUB" "$tok"
  log "paired with $VATRA_DEMO_HUB for the shots"
}
seed_hub

for locale in "${LOCALES[@]}"; do
  file="$OUT/mac-${locale}.png"
  log "capturing $locale"
  printf '%s' "$locale" > "$DATA/lang.txt"
  "$BIN" &
  pid=$!
  id=""
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    id="$(swift "$WINID" "$pid" 2>/dev/null || true)"
    [ -n "$id" ] && break
    sleep 2
  done
  [ -n "$id" ] || { kill "$pid" 2>/dev/null || true; die "no window for locale $locale (the app did not open one)"; }
  # The window needs a moment to paint: `-o` keeps the window shadow out of the file.
  sleep 5
  screencapture -x -o -l "$id" "$file"
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true

  size="$(png_size "$file")"
  [ -n "$size" ] || die "$file: not a PNG (screencapture wrote nothing?)"
  w="${size%x*}"
  h="${size#*x}"
  # A Retina display captures at 2x, so 2880x1800 is the expected raw result. Anything that is not a
  # 16:10 multiple of the target means the window did not get the size we asked for, and resampling it
  # would distort the picture — refuse instead.
  [ "$((w * HEIGHT))" = "$((h * WIDTH))" ] || die "$file is ${w}x${h}: not 16:10, so the window was not ${WIDTH}x${HEIGHT}"
  if [ "$size" != "${WIDTH}x${HEIGHT}" ]; then
    sips -z "$HEIGHT" "$WIDTH" "$file" >/dev/null
    size="$(png_size "$file")"
  fi
  [ "$size" = "${WIDTH}x${HEIGHT}" ] || { rm -f "$file"; die "$file is $size after resampling, not ${WIDTH}x${HEIGHT}"; }
  log "$(basename "$file") $size OK"
done

log "captured ${#LOCALES[@]} file(s) into $OUT"
log "look at them before uploading: they must show the app in use, and each must really be in its language."
