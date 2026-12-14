# Store screenshots — Vatra (vmui)

Pipeline that produces the screenshot sets each app store requires, plus a gate that proves a
produced set matches the store's size/format/count rules. It reuses the fleet's existing cloud
browser runner (`scripts/e2e-cloud/run.mjs`, image family `vmui-e2e-runner`, bucket
`vmui-e2e-runs-dragos-devcloud`, SA `vmui-e2e-runner`) for the web surfaces — **no new dependency,
no browser runs on the workstation** (owner rule 2026-10-11).

Files:

| File             | Role                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `stores.mjs`     | The catalogue: per-store pixel targets, surfaces, filename convention. Imported by both. |
| `capture.mjs`    | Drives a running instance with Playwright and writes PNGs (web surfaces).                |
| `check.mjs`      | Validates a produced set against the catalogue; non-zero exit on a gap.                   |
| `run-cloud.ps1`  | Wraps `scripts/e2e-cloud/run.mjs` to capture + check the web set on a spot VM.            |

Auth + locale + theme reuse the mechanism the headless audit already uses
(`tests/e2e/ui-audit.spec.ts`): the `vmui_session` cookie minted by `scripts/e2e-cloud/seed.cjs`,
a `vmui_locale` cookie, and a `vmui_appearance` cookie plus `localStorage`. The long-lived SSE
streams (`/api/events`, `/api/home/events`, …) are aborted so a page reaches a settled state.

---

## 1. Required sizes per store

Sources: Google Play Console image specs, Apple App Store Connect screenshot specs, Microsoft
Partner Center listing requirements. Dimensions are the exact pixels the store accepts; a capture
reaches them as `viewport × deviceScaleFactor` (see `stores.mjs`).

### Google Play

| Slot                 | Key                   | Exact size  | Count | Notes                                                         |
| -------------------- | --------------------- | ----------- | ----- | ------------------------------------------------------------- |
| Phone                | `play-phone`          | 1080×1920   | 2–8   | portrait 9:16, min side 320 / max 3840, 24-bit PNG or JPEG    |
| 7" tablet            | `play-tablet-7`       | 1920×1080   | 1–8   | landscape 16:9                                                |
| 10" tablet           | `play-tablet-10`      | 2560×1440   | 1–8   | landscape 16:9                                                |
| TV (Android TV)      | `play-tv`             | 1920×1080   | 1–8   | leanback landscape                                            |
| TV banner            | `play-tv-banner`      | 1280×720    | 1     | **asset** (brand tooling) — not a capture                     |
| Feature graphic      | `play-feature-graphic`| 1024×500    | 1     | **asset** — required for the phone listing                    |
| Wear OS              | `play-wear`           | 454×454     | 1–8   | **emulator/device** — RAW only; Play **forbids overlays**     |

### Apple App Store

| Slot           | Key                  | Accepted size(s)                      | Count | Notes                                          |
| -------------- | -------------------- | ------------------------------------- | ----- | ---------------------------------------------- |
| iPhone 6.9"    | `appstore-iphone-69` | 1290×2796 or 1320×2868                | 1–10  | **simulator** — primary; 15/16 Pro Max         |
| iPhone 6.5"    | `appstore-iphone-65` | 1242×2688                             | 0–10  | **simulator** — legacy, only if 6.9" not used  |
| iPad 12.9"/13" | `appstore-ipad-129`  | 2048×2732 or 2064×2752                | 0–10  | **simulator** — only if an iPad build ships    |
| Apple Watch    | `appstore-watch`     | 416×496, 396×484 or 422×514           | 0–10  | **simulator** — only for the watchOS target    |

### Microsoft Store

| Slot        | Key             | Exact size | Count | Notes                                              |
| ----------- | --------------- | ---------- | ----- | ------------------------------------------------- |
| Screenshots | `ms-store`      | 1366×768+  | 4–10  | Win32 EXE submission; 1920×1080 recommended        |
| Poster art  | `ms-poster`     | 720×1080   | 1     | **asset** (2:3 poster + 1:1 1080×1080 box art)     |

> macOS / Linux desktop have **no store of their own** here (a notarized DMG / AppImage is not an
> app store); Windows is the only desktop storefront (`apps/desktop/store/partner-center.json`).

---

## 2. Which surface captures where

| Surface                                   | Where it is captured                                         | Ready today? |
| ----------------------------------------- | ----------------------------------------------------------- | ------------ |
| **Hub web UI** (`/`, `/home`, `/instances`, …) | Cloud browser runner (Playwright in `vmui-e2e-runner`)    | **Yes**      |
| **Desktop web UI** (`apps/desktop`, Vite) | Cloud browser runner pointed at `pnpm --filter @vmui/desktop dev` (Vite), or the same runner after a build | **Yes** (point `--base` at the Vite server) |
| **Android phone / TV**                    | Android emulator or a real device (`adb exec-out screencap`) | **No** — devcloud Android-emulator pool **not provisioned** (tracker `DC-052`) |
| **Wear OS**                               | Android Wear emulator / device                               | **No** — same pool (`DC-052`); never framed |
| **iOS / iPadOS / watchOS**                | Xcode Simulator on Apple silicon, driven by `apps/ios/scripts/screenshots.sh` | **Yes, in CI** — GitHub macOS runner (`apple-screenshots.yml`); `vmui-mac` (SUSPENDED, Intel) is not needed |
| **Feature graphic / TV banner / poster**  | Brand tooling (graphics, not captures)                      | separate step |

`capture.mjs` refuses an `emulator`/`simulator`/`asset` store with a clear message; `check.mjs`
reports those as missing and names the blocker.

---

## 3. What an operator/agent runs, per surface

### Web (hub UI) — local dev server

```powershell
# 1. a running instance (dev server or the real hub), signed in is required for most routes
pnpm dev                                   # or: point --base at a running hub

# 2. mint a session id (reuse the e2e seeder) OR sign in in the browser and copy the cookie.
#    On the cloud VM the seeder writes PW_SESSION_FILE for you; locally, pass --session-file.

# 3. capture + validate
node scripts/store-shots/capture.mjs --store play-phone --routes /,/home,/instances --locales en,ro --themes dark --out store-shots-out
node scripts/store-shots/check.mjs --dir store-shots-out --surface web
```

### Web (hub UI) — cloud (the sanctioned path, nothing on the workstation)

```powershell
# one-off: pwsh -NoProfile -File scripts/e2e-cloud/provision.ps1 ; pwsh ... -File scripts/e2e-cloud/bake-image.ps1
pwsh -NoProfile -File scripts/store-shots/run-cloud.ps1 -Store play-phone -Routes /,/home,/instances -Locales en,ro -Themes dark
pwsh -NoProfile -File scripts/store-shots/run-cloud.ps1 -Store ms-store   -Routes / -Locales en,ro -Themes dark,light -Out ms-out
# prints the exact run.mjs command and exits without launching:
pwsh -NoProfile -File scripts/store-shots/run-cloud.ps1 -Store play-phone -DryRun
```

Results land in `.copilot-tmp/e2e-cloud/<runId>/<Out>/`; the run's exit code is the exit code of
`check.mjs` on the VM.

### Desktop web UI (Vite)

```powershell
# on the VM (or locally), start Vite instead of the hub, then point --base at it:
pnpm --filter @vmui/desktop dev            # Vite, default port in apps/desktop/vite.config.*
node scripts/store-shots/capture.mjs --base http://127.0.0.1:<vite-port> --store ms-store --routes / --locales en,ro --themes dark
```

### Android phone / TV — **needs an emulator (not in the pool yet, `DC-052`)**

Once the pool exists (c4 nested virt), or against a real device:

```powershell
# real device with USB debugging, or an emulator booted by the pool
adb wait-for-device
adb exec-out screencap -p > store-shots-out\play\phone\en\01-home-dark.png   # repeat per screen
node scripts/store-shots/check.mjs --dir store-shots-out --store play-phone
```

### Wear OS — **needs a Wear emulator (not in the pool yet)**

```powershell
adb -s <wear-serial> exec-out screencap -p > store-shots-out\play\wear\en\01-watch-dark.png
node scripts/store-shots/check.mjs --dir store-shots-out --store play-wear
```

### iOS / iPadOS / watchOS — **captured by `apps/ios/scripts/screenshots.sh`**

Do not hand-run `simctl io` for these: the shots have to come from the same build that was
submitted, with the demo home already paired on the device. That script builds the scheme, pairs
each simulator (`VATRA_REQUIRE_PAIRING=1`, so a skipped pairing test fails the run), captures EN and
RO, and prints every pixel size. It runs on a GitHub-hosted macOS runner — `.github/workflows/apple-screenshots.yml`,
`gh workflow run apple-screenshots.yml` — and the PNGs land in `store/graphics/appstore/`; the
workflow also uploads them as an artifact. No Mac and no Apple silicon is needed on this machine.

```bash
bash apps/ios/scripts/screenshots.sh capture   # iPhone 6.9" + iPad 13" + Apple Watch, EN + RO
# Apple already accepts both sizes per slot: 1320x2868 or 1290x2796 (6.9"),
# 2064x2752 or 2048x2732 (13"), 416x496 / 396x484 / 422x514 (watch).
```

To validate a set with the store catalogue, lay it out as the checker expects (`<dir>/app-store/<slot>/<locale>/`)
and run:

```bash
node scripts/store-shots/check.mjs --dir store-shots-out --store appstore-watch
```

The watch shot needs the watchOS app that ships inside the iPhone bundle (`Vatra.app/Watch/VatraWatch.app`);
`screenshots.sh` installs it on the watch simulator itself, which is why it cannot reuse the iPhone capture.

### Assets (feature graphic, TV banner, poster) — brand tooling, not a capture

Produce them with the repo's brand scripts (or the fleet renderer
`E:\gh\codai\brand\scripts\render-store-shots.mjs` + `templates/store-frame.mjs`, read-only
reference) into `store-shots-out/play/feature-graphic/`, `.../play/tv-banner/`,
`.../microsoft/poster/`, then run `check.mjs` (no `--surface` filter) to validate every store at once.

---

## 4. Filename convention

```
<out>/<dir>/<locale>/<NN>-<slug>-<theme>.png
```

- `<dir>` is the store slot from `stores.mjs` (e.g. `play/phone`, `app-store/iphone-6.9`).
- `<NN>` is the route's order in `--routes` (1-based, keeps listing order).
- `<slug>` is the route path kebab-cased (`/` → `root`), same as `tests/e2e/routes.ts routeSlug`.

Example: `store-shots-out/play/phone/en/01-root-dark.png`.

> Google Play forbids marketing overlays/frames on Wear screenshots and Apple reviews a framed shot
> as the app UI, so captures here are **raw** viewport pixels — no caption plate. If a store allows
> framing (Microsoft, Play phone), that is a separate step over the raw PNG.

---

## 5. Flags

`capture.mjs`: `--store`, `--routes`, `--locales`, `--themes`, `--out`, `--base`, `--session`,
`--session-file`, `--settle`, `--timeout`, `--viewport`, `--dsf`, `--full-page`, `--dry-run`,
`--help`. `--dry-run` prints the plan (every file it would write) and opens no browser.

`check.mjs`: `--dir`, `--store`, `--surface`, `--json`, `--help`. Exit `0` all satisfied,
`1` a gap, `2` bad usage. A store with `minCount: 0` is `info` when absent, a `GAP` otherwise.

---

## 6. Open blockers (mirrors `docs/product/AUDIT-2026-12-13-publish-readiness.md`)

- Android emulator pool (`DC-052`) **not provisioned** → phone/TV/Wear shots need a real device or
  the pool before they can be produced in CI.
- iOS / iPadOS / **watchOS** shots are **produced in CI** on a GitHub-hosted macOS runner
  (`.github/workflows/apple-screenshots.yml` → `apps/ios/scripts/screenshots.sh`), so they no longer
  depend on `vmui-mac`, which stays SUSPENDED (Intel, no Metal) and is only needed for a local
  Simulator run.
- Play/App Store/MS asset graphics (feature graphic, banner, poster, box art) come from brand
  tooling; the exact templates are a separate task.
