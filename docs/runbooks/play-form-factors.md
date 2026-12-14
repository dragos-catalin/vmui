# Play form factors — one listing, three artifacts, and how a resume goes

Measured 2026-12-13 against app `4972574016405698896` (`ro.vatra.home`) under developer
`5206135689750310170`. This is the mechanical resume sheet: follow it step by step after the review
finishes. The live state of each factor is in `apps/android/store/form-factors.json` (hand-maintained
— update it whenever a step below completes) and is printed by `npm run store:status`.

## The three artifacts

One Play listing, three bundles. The Kotlin namespaces differ (`ro.vatra.home` / `ro.vatra.wear` /
`ro.vatra.tv`), the `applicationId` and the signing key are shared, and Play keeps the bundles apart
by form factor.

| Module  | Form factor         | minSdk | versionCode                      | Where it goes                                           |
| ------- | ------------------- | ------ | -------------------------------- | ------------------------------------------------------- |
| `:app`  | phone / tablet / XR | 29     | `VATRA_VERSION_CODE`             | production track (phones, tablets, Android XR)          |
| `:wear` | Wear OS             | 30     | `1_000_000 + VATRA_VERSION_CODE` | the dedicated **Wear OS only** track                    |
| `:tv`   | Google TV / TV      | 29     | `2_000_000 + VATRA_VERSION_CODE` | production track, alongside `:app` ("alongside mobile") |

`minSdk 29` on `:tv` is deliberate (Android TV wants ≤ 31 to reach the common devices). The
`+1_000_000` / `+2_000_000` offsets exist because **Play rejects two artifacts of one app that share a
version code**, and a code that was ever used — even by a discarded draft — is spent forever:

> Version code 1000002 has already been used. Try another version code.

A Wear bundle uploaded to the phone track is refused verbatim with:

> This APK or bundle requires the Wear OS system feature android.hardware.type.watch. To publish this
> release on the current track, remove this artifact.

## State at 2026-12-13 (what is already done)

- **phone** — `3 (0.4.0)` attached to production release **2**, saved as **Draft** (release `1 (0.4.0)`
  is the one In review). Nothing to build.
- **tv** — `2000002 (0.4.0)` attached to that SAME draft release. The track's device set already reads
  "Phones, Tablets, Android TV, Desktop, Android XR". **Form factor now 2 of 2**: the 5 Android TV
  screenshots + the 1280x720 TV banner are uploaded (captured on the owner's Bedroom TV, a
  Chromecast with Google TV) and **Android TV is opted in** — "Android TV set to opted-in in
  Advanced settings" sits in the Publishing overview change list. Both were sent for review on
  2026-12-13 (the in-flight review restarted, which Play warned about).
- **wear** — `wear-release.aab` `1000003 (0.4.0)` **published to the Wear-OS-only internal testing
  track** ("Available to internal testers"), tester list "Vatra internal". **Form factor now 3 of 3**:
  the 6 watch screenshots are uploaded (captured on the SM-L315F) and the Wear OS opt-in is done —
  the page reads "Form factor Wear OS by Google set to opted-in". The 3 pending changes (phone
  screenshots, Wear screenshots, the Wear opt-in) were submitted for review on 2026-12-14.
- **BOTH form factors are Active**: Advanced settings → Form factors shows Android TV and Wear OS,
  each with an **Opt-out** button and no pending step. The submission that carried them is in review.

## Wear OS — DONE 2026-12-14 (kept as the recipe)

The screenshots step goes through the same store-listing editor as Android TV (Step 1 Assets → Step 2
Review). Measured on 2026-12-14: the editor IS editable while a submission is in review, so the
"asset editing is disabled" note is not a hard block — try it before waiting.

1. Play Console → **Test and release → Advanced settings → Form factors → Wear OS →
   "Upload Wear OS screenshots for all store listings"**. Upload 1–10 square (1:1) screenshots,
   **384–3840 px** per side, PNG/JPEG **with no transparency**, ≤ 8 MB — play's own wording. The watch
   yields 480x480 **RGBA** frames, and Play refuses transparency: flatten them onto the app's own
   background first (`flatten-wear.ps1` writes a 24bpp copy through a temp file, IHDR colour type 2),
   and verify uniqueness (Play rejects duplicates). `adb shell screencap` + `adb pull` does not
   corrupt the PNG; a PowerShell `>` redirect does.
2. "Release a Wear OS app bundle or APK to a testing track" is already complete — if Play shows it
   as pending again, the bundle's version code was consumed: rebuild with
   `$env:VATRA_VERSION_CODE='<n+1>'` and re-upload to the Wear-only track (Test and release →
   Internal testing → the _Wear OS only_ selector → Create new release).
3. **"Opt-in to Wear OS and agree to the review policy"** — it unlocks as soon as 1 and 2 are
   complete (the screenshots step counts as done the moment the assets are attached). Read the
   policy, then opt in; the form factor then reads **Active** with an Opt-out button.
4. Update `apps/android/store/form-factors.json` (`wear.status`) and, if the pins above moved, this
   table.

## Resume: Android TV (steps 1 and 2 remain)

## Android TV — DONE 2026-12-13 (kept as the recipe)

1. **Real device, network debugging on** — no emulators. On the TV: Settings → System → About →
   tap _Build_ 7× → Developer options → **Network debugging** (on), then `adb connect <ip>:<port>`.
   Measured: the Bedroom TV answered on `192.168.100.31:44871` (Chromecast with Google TV,
   Android 14, `tv,nosdcard`, leanback features, 3840×2160 panel with a 1920×1080 override).
2. Install and launch the TV build, then pair it (see the traps below — the pairing is the part
   that wastes an hour):
   `.\gradlew.bat :tv:assembleRelease` → `adb install -r ...\tv-release.apk` →
   `adb shell monkey -p ro.vatra.home -c android.intent.category.LEANBACK_LAUNCHER 1`.
3. Capture with `adb shell screencap -p /sdcard/x.png` + `adb pull` (**never** a PowerShell `>`
   redirect — it corrupts the PNG), drive the UI with `input keyevent 19/20/21/22` (D-pad) and 23
   (center). 5 shots + `store/graphics/tv-banner-1280x720.{en,ro}.png` (from
   `store/scripts/make-store-graphics.mjs`) live in `store/graphics/`, written up in
   `store/graphics/androidtv-shots.md`.
4. **Form factors → Android TV → "Upload Android TV screenshots for all store listings"** — this
   opens the default store listing editor on a 2-step wizard (Assets → Review). Open the asset
   library, upload, then attach: mind that files uploaded from the _screenshots_ slot are attached
   there, so the banner has to be removed and re-attached in the _TV banner_ slot. Finish with
   **Save** on step 2 (the step-2 AI-asset declaration must be answered — "Don't label assets", the
   assets are device captures and script-generated SVGs, not model output) and then
   **Publishing overview → Submit N changes for review**. The step then reads
   **"1 of 2 complete"** with the opt-in unlocked.
5. **"Opt-in to Android TV and agree to the review policy"** → _Opt-in and go to overview_. Play then
   shows an **Opt-out** button for the form factor (the proof the opt-in stuck).
6. Update `apps/android/store/form-factors.json` (`tv.status`).

The TV _artifact_ does not have to wait for the screenshots: it already rides the production release
alongside the phone bundle, and Play serves it only to TV devices.

## After the current review finishes

Publishing overview → the draft release **`3 (0.4.0)`** (phone v3 + TV, with the release notes) is
ready: open it, preview, and **send it for review**. The release notes are also in the repo
(`apps/android/store/release-notes.{en,ro}.txt`, checked by `scripts/ops/print-release-notes.mjs`),
so the console text and the files cannot drift.

## Known traps (each one cost time)

- **Pairing a TV by approving the code from the owner's PC used to leave the app dead.** Before
  2026-12-13 `bindingFor` (`src/lib/devices/pairing.ts`) bound an approval made through the shared
  desktop token only for `vitals-*` platforms, so a `vatra-tv` row stayed `user_id = NULL` and every
  `/api/v1/app/*` call answered `403 not_bound` — while the TV UI printed "Can't reach the hub.",
  which sent you hunting a network fault. The Vatra app platforms (`vatra-tv`, `vatra-wear`,
  `vatra-android`, `vatra-ios`, `vatra-watchos`, legacy `android`) now bind to the owner too, so a
  fresh approval works; an already-dead row is fixed by binding it to a member (the hub's
  Family → Devices card, or `UPDATE paired_devices SET user_id = <member id> WHERE id = <device id>;`
  on the hub's `vmui.db`) and the dashboard appears on the next 5 s poll. The app-side refusal strings
  (`tv_unbound` / `tv_refused` in the TV and Wear apps) still tell a refusal from a network failure.
- **A Compose text field on TV swallows the D-pad**: after typing the hub address in "Join a home",
  `input keyevent 20` moves the caret, not the focus, and an injected touch tap
  (`input tap x y`) does not fire the button. `input keyevent 61` (TAB) moves the focus onto the
  button and `23` (center) clicks it. `uiautomator dump` + `focused="true"` is the way to see where
  the focus actually is.
- Approving from the PC needs an actor the hub accepts: the shared `ESP_DISPLAY_TOKEN`
  (`x-esp-token`) works on `/api/devices` (the app API refuses it), and the 4-digit code shown on the
  TV must match the pending row — `POST /api/devices {"op":"approve","id":…,"code":…}`.
- The release-notes field takes the language tags **only** in the interleaved form the field itself
  shows (`<en-US>…</en-US>` then `<ro>…</ro>`). A single misplaced or unclosed tag is rejected as
  `Line 1: tag not closed for en-US>`. Setting the textarea's value and dispatching `input` works;
  `fill()` on that Material control silently does nothing.
- `gh workflow run` and the REST dispatch endpoint both 404 for a workflow that does not exist on the
  **default branch** — a verification branch cannot be used to try a new workflow out.
- A version code is spent the moment an upload is accepted, even if the draft is then discarded.
