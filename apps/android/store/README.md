# Google Play — Vatra (`ro.vatra.home`)

`play.json` is the **source of truth** for the Google Play listing (copy, track config,
Data safety answers, content-rating questionnaire). The app ships one listing for three form
factors — **phone**, **Wear OS** and **Google TV** — all under the application id
`ro.vatra.home` (`apps/android/app`, `apps/android/wear`, `apps/android/tv`).

Facts it encodes, and where they come from:

| Field                | Value                                                                          |
| -------------------- | ------------------------------------------------------------------------------ |
| packageName          | `ro.vatra.home` (`apps/android/app/build.gradle.kts` `applicationId`)            |
| defaultLanguage      | `en-US`                                                                        |
| Listings             | `en-US`, `ro-RO` (app declares `en`, `ro` in `res/xml/locale_config.xml`)       |
| Version code         | env `VATRA_VERSION_CODE` / versionName env `VATRA_VERSION` (build.gradle.kts)   |
| Product flavours     | `play` (FCM + UnifiedPush) and `foss` (UnifiedPush only, F-Droid/GrapheneOS)    |
| Data Safety          | from `AndroidManifest.xml` permissions + `docs/legal/PRIVACY-APPS.md`           |
| Content rating       | IARC questionnaire (mirrors `apps/desktop/store/partner-center.json` `iarc`)    |

## Data Safety mapping (what the app actually does)

| Permission                       | Play Data-safety treatment                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `ACCESS_COARSE/FINE/BACKGROUND_LOCATION` | Location collected (optional, App functionality), sent to the user's own hub; raw position computed on-device |
| FCM / UnifiedPush token          | Device or other IDs — collected, shared with Google for push delivery                       |
| `CAMERA`                         | Not collected — QR scan only, frames never stored/transmitted                               |
| `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `NFC` | Not a Data-safety data type (the full-screen intent is a Play *policy* declaration) |
| Everything else                  | Not collected — no analytics, no ads, no crash SDK                                          |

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

Data safety, content rating and the "App content" declarations (background location,
full-screen intent) have **no public API** — they are entered once in the Play Console. Use the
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
   **closed test with ≥12 testers for ≥14 days** before production is enabled — verify whether it
   applies; if so use the `closed` track block, then promote to `production`.
3. **DSA trader** decision (individual → a phone/address may appear on the listing).
4. **Privacy policy URL** and the **account-deletion web URL** (no in-app account; the account is on the hub).
5. **Graphics:** 512×512 icon, 1024×500 feature graphic, 1280×720 TV banner, phone/Wear/TV screenshots.
6. Final legal sign-off on the Data-safety and background-location/full-screen-intent declarations.
