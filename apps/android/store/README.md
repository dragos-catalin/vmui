# Google Play — Vatra (`ro.vatra.home`)

`play.json` is the **source of truth** for the Google Play listing (copy, track config,
Data safety answers, content-rating questionnaire). The app ships one listing for three form
factors — **phone**, **Wear OS** and **Google TV** — all under the application id
`ro.vatra.home` (`apps/android/app`, `apps/android/wear`, `apps/android/tv`).

Facts it encodes, and where they come from:

| Field            | Value                                                                         |
| ---------------- | ----------------------------------------------------------------------------- |
| packageName      | `ro.vatra.home` (`apps/android/app/build.gradle.kts` `applicationId`)         |
| defaultLanguage  | `en-US`                                                                       |
| Listings         | `en-US`, `ro-RO` (app declares `en`, `ro` in `res/xml/locale_config.xml`)     |
| Version code     | env `VATRA_VERSION_CODE` / versionName env `VATRA_VERSION` (build.gradle.kts) |
| Product flavours | `play` (FCM + UnifiedPush) and `foss` (UnifiedPush only, F-Droid/GrapheneOS)  |
| Data Safety      | from `AndroidManifest.xml` permissions + `docs/legal/PRIVACY-APPS.md`         |
| Content rating   | IARC questionnaire (mirrors `apps/desktop/store/partner-center.json` `iarc`)  |

## Data Safety mapping (what the app actually does)

| Permission                                            | Play Data-safety treatment                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ACCESS_COARSE/FINE_LOCATION`                         | Location collected (optional, App functionality), sent to the user's own hub; raw position computed on-device. Foreground only — v1 ships without `ACCESS_BACKGROUND_LOCATION` |
| FCM / UnifiedPush token                               | Device or other IDs — collected, shared with Google for push delivery                                                                                                          |
| `CAMERA`                                              | Not collected — QR scan only, frames never stored/transmitted                                                                                                                  |
| `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `NFC` | Not a Data-safety data type (the full-screen intent is a Play _policy_ declaration)                                                                                            |
| Everything else                                       | Not collected — no analytics, no ads, no crash SDK                                                                                                                             |

> The `dataSafety` and `contentRating` blocks are **stubs** (`needsOwnerConfirmation: true`).
> Confirm them against the final SDK inventory and the lawyer's answers before submitting.

## Push the listing — option A: fastlane `supply`

```ruby
# android/fastlane/Fastfile  (metadata read from a generated fastlane layout)
lane :play_metadata do
  supply(
    package_name: "ro.vatra.home",
    json_key: "play-service-account.json",   # Play Developer API service-account JSON
    metadata_path: "metadata",               # generated from play.json (see below)
    track: "production",                     # direct-to-production
    release_status: "completed",
    aab: "app/build/outputs/bundle/playRelease/app-play-release.aab"
  )
end
```

`fastlane supply` reads a `metadata/android/<locale>/{title,short_description,full_description}.txt`
layout. Generate that tree from `play.json` (one small script), or paste the copy by hand.

## Push the listing — option B: Play Developer API (Edits)

```text
1. exchange the service-account JSON for an OAuth token          (scope .../auth/androidpublisher)
2. POST /androidpublisher/v3/applications/ro.vatra.home/edits            -> editId
3. PUT  .../edits/{editId}/listings/en-US   { title, shortDescription, fullDescription }
   PUT  .../edits/{editId}/listings/ro-RO   { ... }
4. PUT  .../edits/{editId}/tracks/production
        { track: "production", releases: [ { status: "completed", versionCodes: [<VATRA_VERSION_CODE>],
          releaseNotes: [ { language: "en-US", text: "..." }, { language: "ro-RO", text: "..." } ] } ] }
5. POST .../edits/{editId}:commit
```

Data safety, content rating and the "App content" declarations (full-screen intent and the rest
of the App content forms) have **no public API** — they are entered once in the Play Console. Use the
`dataSafety` / `contentRating` / `appContent` blocks in `play.json` as the source to copy from.

## Submit the AAB

```powershell
# Signed release bundle (play flavour). Signing comes from the environment (CI secrets only).
$env:VATRA_VERSION = '0.4.0'; $env:VATRA_VERSION_CODE = '400'
./gradlew :app:bundlePlayRelease     # -> app/build/outputs/bundle/playRelease/app-play-release.aab
```

## What the owner must provide (blocking)

1. **Play account** + enrolment in **Play App Signing** (upload the upload-key, or let Play manage it).
2. **Direct-to-production caveat:** a personal developer account created after Nov 2023 must run a
   **closed test with ≥12 testers for ≥14 days** before production is enabled. Measured 2026-12-13:
   the account accepted a **direct production submission** for 0.4.0 (13 changes went to review from
   the production track, 30 countries, no testers), so the restriction does not gate this account; the
   release is `1 (0.4.0)` in review.
3. **DSA trader** decision (individual → a phone/address may appear on the listing).
4. **Privacy policy URL** and the **account-deletion web URL** (no in-app account; the account is on the hub).
5. **Graphics:** 512×512 icon, 1024×500 feature graphic, 1280×720 TV banner, phone/Wear/TV screenshots.
6. Final legal sign-off on the Data-safety and full-screen-intent declarations.

## Release notes ("What's new")

Play Console release notes are **plain text only**. The console **rejects the XML tag form**:
pasting `<en-US>First release.</en-US>` (or any `<...>` tag) fails with
`Line 1: tag not closed for en-US>`. So the notes carry **no XML, no angle brackets and no
markdown**, and each locale is **≤ 500 characters**. (Robustly inserting the notes is what went
wrong for 0.4.0 — the submission reached Play with an empty notes field.)

The source of truth is the two files in this folder:

| Locale | File                   | Limit |
| ------ | ---------------------- | ----- |
| en-US  | `release-notes.en.txt` | 500   |
| ro-RO  | `release-notes.ro.txt` | 500   |

They are referenced from `play.json` → `releaseNotes.files`, and the same text is mirrored into
`listings.<locale>.releaseNotes` and `tracks.production.releaseNotes`, so a fastlane `supply` or a
Play Developer API push sends exactly the text you reviewed. Check the limit before submitting:

```powershell
node scripts/ops/print-release-notes.mjs   # prints both locales + character counts; exits 1 if > 500
```

To publish them: in Play Console open the release (track → release) and paste each file's contents
**as plain text** into the "Release notes" field for its language — select the language, paste, do
not wrap it in tags. Use the file, not a re-typed summary, so the site, the API push and the file
cannot drift apart.

## Wear OS and Android TV are SEPARATE artifacts (measured 2026-12-13)

One Play listing (`applicationId = "ro.vatra.home"`), **three** bundles that Play keeps apart.
The Kotlin namespaces differ (`ro.vatra.home` / `ro.vatra.wear` / `ro.vatra.tv`) but the id and the
signing key are shared — that is what makes the Wear Data Layer work and keeps it one listing.

| Module  | Form factor         | minSdk | versionCode                      | Track                            |
| ------- | ------------------- | ------ | -------------------------------- | -------------------------------- |
| `:app`  | phone / tablet / XR | 29     | `VATRA_VERSION_CODE`             | production (the mobile track)    |
| `:wear` | Wear OS             | 30     | `1_000_000 + VATRA_VERSION_CODE` | dedicated **Wear OS only** track |
| `:tv`   | Google TV / TV      | 29     | `2_000_000 + VATRA_VERSION_CODE` | mobile track alongside `:app`    |

`minSdk 29` on `:tv` is deliberate: Android TV wants 31 or lower to reach the common devices.
The `+1_000_000` / `+2_000_000` offsets exist because **Play rejects two artifacts of one app that
share a version code**, and a version code that was ever uploaded (even to a discarded draft) is
spent forever — bump `VATRA_VERSION_CODE` if Play answers _"Version code N has already been used"_.

```powershell
# All three, signed, from the same keystore (see "What the owner must provide")
$env:VATRA_VERSION_CODE = '3'
./gradlew :app:bundlePlayRelease     # -> app/build/outputs/bundle/playRelease/app-play-release.aab
./gradlew :wear:bundleRelease        # -> wear/build/outputs/bundle/release/wear-release.aab
./gradlew :tv:bundleRelease          # -> tv/build/outputs/bundle/release/tv-release.aab
```

**A Wear bundle cannot go on the phone track.** Uploading it there is refused verbatim with:
`This APK or bundle requires the Wear OS system feature android.hardware.type.watch. To publish this
release on the current track, remove this artifact.` It belongs on the Wear-only track, which is why
a release that only carries `:app` does **not** deliver the Wear promise.

The three steps, in Play Console → **Test and release → Advanced settings → Form factors → Add form
factor → Wear OS** (Android TV is the same page):

1. **Upload Wear OS screenshots for all store listings** — needs the store listing, so it is
   **blocked while the app is "In review"** (asset editing is disabled then).
2. **Release a Wear OS app bundle or APK to a testing track** — open the Wear-only track
   (`.../tracks/internal-testing?releaseType=wear`), _Create new release_, upload `wear-release.aab`,
   _Save and publish_. Internal testing needs **≥1 tester**: create an email list first
   (Testers tab → _Create email list_), tick it for the track and Save.
3. **Opt-in to Wear OS and agree to the review policy** — unlocked only after 1 and 2 are complete.

State measured on 2026-12-13: `:wear` form factor added, tester list "Vatra internal" created, and
`1000003 (0.4.0)` **published to the Wear-only internal testing track** ("Available to internal
testers") → Play reports **"Wear OS 1 of 3 complete"**. `:tv` form factor added and `tv-release.aab`
built.

**Android TV is DONE (2026-12-13, Play now shows the form factor "Active").** It was captured on the
owner's real Bedroom TV — a Chromecast with Google TV (`sabrina_prod_stable`, Android 14, leanback,
1920x1080 override, network debugging on `adb connect 192.168.100.31:44871`). Five 1920x1080
screenshots + a generated `tv-banner-1280x720.{en,ro}.png` live in `store/graphics/`
(`store/graphics/androidtv-shots.md` describes the capture and the pairing traps). Two things to know:

- **A TV whose code was approved from the owner's PC now binds to the owner.** `bindingFor`
  (`src/lib/devices/pairing.ts`) binds an approval made through the shared desktop token for the
  `vitals-*` **and** the Vatra app platforms (`vatra-tv`, `vatra-wear`, `vatra-android`, `vatra-ios`,
  `vatra-watchos`, and the legacy `android`), so a `vatra-tv` row gets `user_id = <owner>` and
  `/api/v1/app/*` answers instead of `403 not_bound`. (Until 2026-12-13 such a row stayed
  `user_id = NULL` and the app printed "Can't reach the hub.") The apps still show a genuine refusal
  for what it is (`tv_unbound` / `tv_refused` strings in `apps/android/{tv,wear}`).
- Play's **"Upload Android TV screenshots for all store listings"** opens the default store listing
  editor (Step 1 Assets → Step 2 Review, which also asks the AI-asset declaration). The asset library
  attaches an upload to the slot that opened it, so the banner must be removed from _screenshots_ and
  re-attached in the _TV banner_ field. Save on step 2, then **Publishing overview → Submit changes for
  review**; the opt-in unlocks right after and the form factor turns Active.

**Consequence to remember:** the in-review production release `1 (0.4.0)` carries only `:app`
(versionCode 2). The newer phone bundle (versionCode 3) and the TV bundle (2000002) wait in the saved
draft release `3 (0.4.0)`, and the Wear bundle `1000003` is published to the Wear-OS-only internal
testing track — so Wear and TV are delivered from their own track/draft, not from the in-review
phone release.
