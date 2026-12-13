# Play form factors — one listing, three artifacts, and how a resume goes

Measured 2026-12-13 against app `4972574016405698896` (`ro.vatra.home`) under developer
`5206135689750310170`. This is the mechanical resume sheet: follow it step by step after the review
finishes. The live state of each factor is in `apps/android/store/form-factors.json` (hand-maintained
— update it whenever a step below completes) and is printed by `npm run store:status`.

## The three artifacts

One Play listing, three bundles. The Kotlin namespaces differ (`ro.vatra.home` / `ro.vatra.wear` /
`ro.vatra.tv`), the `applicationId` and the signing key are shared, and Play keeps the bundles apart
by form factor.

| Module  | Form factor         | minSdk | versionCode                      | Where it goes                                        |
| ------- | ------------------- | ------ | -------------------------------- | ---------------------------------------------------- |
| `:app`  | phone / tablet / XR | 29     | `VATRA_VERSION_CODE`             | production track (phones, tablets, Android XR)       |
| `:wear` | Wear OS             | 30     | `1_000_000 + VATRA_VERSION_CODE` | the dedicated **Wear OS only** track                 |
| `:tv`   | Google TV / TV      | 29     | `2_000_000 + VATRA_VERSION_CODE` | production track, alongside `:app` ("alongside mobile") |

`minSdk 29` on `:tv` is deliberate (Android TV wants ≤ 31 to reach the common devices). The
`+1_000_000` / `+2_000_000` offsets exist because **Play rejects two artifacts of one app that share a
version code**, and a code that was ever used — even by a discarded draft — is spent forever:

> Version code 1000002 has already been used. Try another version code.

A Wear bundle uploaded to the phone track is refused verbatim with:

> This APK or bundle requires the Wear OS system feature android.hardware.type.watch. To publish this
> release on the current track, remove this artifact.

## State at 2026-12-13 (what is already done)

* **phone** — `3 (0.4.0)` attached to production release **2**, saved as **Draft** (release `1 (0.4.0)`
  is the one In review). Nothing to build.
* **tv** — `2000002 (0.4.0)` attached to that SAME draft release. The track's device set already reads
  "Phones, Tablets, Android TV, Desktop, Android XR".
* **wear** — `wear-release.aab` `1000003 (0.4.0)` **published to the Wear-OS-only internal testing
  track** ("Available to internal testers"), tester list "Vatra internal". Play reports
  **"Wear OS 1 of 3 complete"**: the artifact step is done, screenshots and the opt-in are not.
* Both **form factors are added** (Advanced settings → Form factors shows Android TV and Wear OS).

## Resume: Wear OS (steps 1 and 3 remain)

Prerequisite: the default store listing must have LEFT the "In review" state — asset editing is
disabled while a listing is in review, and the Wear step 1 link leads straight into that editor.

1. Play Console → **Test and release → Advanced settings → Form factors → Wear OS →
   "Upload Wear OS screenshots for all store listings"**. Upload 1–10 square (1:1) screenshots,
   320–3840 px per side, PNG/JPEG, ≤ 8 MB. Capture them on a real Wear device; `adb shell screencap`
   + `adb pull` works and does not corrupt the PNG (a PowerShell `>` redirection does).
2. "Release a Wear OS app bundle or APK to a testing track" is already complete — if Play shows it
   as pending again, the bundle's version code was consumed: rebuild with
   `$env:VATRA_VERSION_CODE='<n+1>'` and re-upload to the Wear-only track (Test and release →
   Internal testing → the *Wear OS only* selector → Create new release).
3. **"Opt-in to Wear OS and agree to the review policy"** — it unlocks only after 1 and 2 are
   complete. Read the policy, then opt in.
4. Update `apps/android/store/form-factors.json` (`wear.status`) and, if the pins above moved, this
   table.

## Resume: Android TV (steps 1 and 2 remain)

1. **A real Android TV device is required and it must have network debugging enabled** — the owner's
   rule on this machine is no emulators. On the TV: Settings → System → About → tap *Build* 7× →
   Developer options → **Network debugging** (on). Then it must be reachable: from this PC
   `adb connect <tv-ip>:5555` and `adb devices` must list it. Measured 2026-12-13: no host on
   `192.168.100.0/24` answered on 5555/4321/7301, so no TV was reachable at that moment — the blocker
   is the TV-side switch, not the app.
2. Capture 1–10 landscape screenshots (≥ 1366×768; 1920×1080 is the recommendation) from the real
   device and upload them under **Form factors → Android TV → "Upload Android TV screenshots for all
   store listings"**.
3. Then click **"Opt-in to Android TV and agree to the review policy"**.
4. Update `apps/android/store/form-factors.json` (`tv.status`).

The TV *artifact* does not have to wait for the screenshots: it already rides the production release
alongside the phone bundle, and Play serves it only to TV devices.

## After the current review finishes

Publishing overview → the draft release **`3 (0.4.0)`** (phone v3 + TV, with the release notes) is
ready: open it, preview, and **send it for review**. The release notes are also in the repo
(`apps/android/store/release-notes.{en,ro}.txt`, checked by `scripts/ops/print-release-notes.mjs`),
so the console text and the files cannot drift.

## Known traps (each one cost time)

* The release-notes field takes the language tags **only** in the interleaved form the field itself
  shows (`<en-US>…</en-US>` then `<ro>…</ro>`). A single misplaced or unclosed tag is rejected as
  `Line 1: tag not closed for en-US>`. Setting the textarea's value and dispatching `input` works;
  `fill()` on that Material control silently does nothing.
* `gh workflow run` and the REST dispatch endpoint both 404 for a workflow that does not exist on the
  **default branch** — a verification branch cannot be used to try a new workflow out.
* A version code is spent the moment an upload is accepted, even if the draft is then discarded.
