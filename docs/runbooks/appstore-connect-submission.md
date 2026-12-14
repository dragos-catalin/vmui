# App Store Connect submission — Vatra (iOS + macOS)

> Prepared 2026-12-13 from the committed tree, **without any Apple login**. Everything an agent can
> do off-console is done; every step that needs an Apple ID, the Developer Program, a signing
> identity or Xcode is listed under [§7 Cannot be done on this machine](#7-cannot-be-done-on-this-machine).
> Field values live in `store/listing/apple-*.json` and are validated by
> `scripts/ops/apple-submission-payload.mjs`; this runbook is the mapping and the procedure.

Product: **Vatra**. Technical ids stay `vmui` (repo, packages, `VMUI_*`). Server hub = a Vatra hub
(a Raspberry Pi / mini-PC / Home Assistant add-on).

---

## 1. One app record or two? — **Two.**

Apple lets multiple platforms share **one** App Store Connect _app record_ **only when they share the
same bundle ID**:

> “If you want to offer an app with multiple platforms as a single purchase, create it as a single
> record in App Store Connect. All platforms will share the same bundle ID, but you’ll add
> platform-specific information separately.” — https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app

Vatra’s two Apple targets have **different bundle IDs**:

| Surface                | Bundle ID          | Where it comes from                        |
| ---------------------- | ------------------ | ------------------------------------------ |
| iOS / iPadOS / watchOS | `ro.vatra.home`    | `apps/ios/project.yml`                     |
| macOS (Tauri)          | `ro.vatra.desktop` | `apps/desktop/src-tauri/tauri.conf.json:6` |

Therefore **two separate app records**:

| Record | Platforms                                                  | SKU           | Bundle ID          |
| ------ | ---------------------------------------------------------- | ------------- | ------------------ |
| iOS    | iOS, iPadOS, watchOS (watchOS is part of the iOS platform) | `vatra-ios`   | `ro.vatra.home`    |
| macOS  | macOS                                                      | `vatra-macos` | `ro.vatra.desktop` |

> **Note for the owner.** The task brief said “a macOS Tauri build with the same bundle id”. That is
> **not** what the tree contains — `tauri.conf.json` sets `ro.vatra.desktop`. If the intent is a
> single multi-platform record, the macOS bundle ID must first be changed to `ro.vatra.home`; do not
> do that lightly (it changes the app’s identity and any existing installs). Absent that change, ship
> **two records**.

App Store Connect SKUs are private and must be unique within the account; the values above are the
proposed ones and match the listing JSONs.

---

## 2. The metadata field set (identical shape for both records)

Only `name`, `subtitle`, `description`, `keywords`, and the **Support URL** + **Privacy Policy URL**
are required; the rest are optional. **Per-locale**: `subtitle`, `description`, `keywords`,
`promotionalText`. **Account-level (shared by all locales)**: `name` (the app name on the record).

### 2.1 Limits — verified 2026-12-13 against Apple

| Field              | Limit                                                    | Source (developer.apple.com)                                                                                                                                                                               |
| ------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App name           | 30 chars                                                 | `app-store/product-page/` — “An app name can be up to 30 characters long.”                                                                                                                                 |
| Subtitle           | 30 chars                                                 | `app-store/product-page/` — “A subtitle can be up to 30 characters long”                                                                                                                                   |
| Promotional text   | 170 chars                                                | `app-store/product-page/` (170) and `help/app-store-connect/reference/app-information/platform-version-information` — “This property can’t be longer than 170 characters.”                                 |
| Description        | 4000 chars                                               | `…/platform-version-information` — “A description of the app… Limited to 4000 characters.”                                                                                                                 |
| Keywords           | 100 (chars/bytes), comma-sep, **no spaces after commas** | `app-store/product-page/` — “Keywords are limited to 100 characters total, with terms separated by commas and no spaces.” `…/platform-version-information` — “You can provide up to 100 bytes of content.” |
| What’s New         | 4000 chars (per version)                                 | `…/platform-version-information` — “Limited to 4000 characters.”                                                                                                                                           |
| Support URL        | **required**                                             | `help/app-store-connect/reference/app-information/required-localizable-and-editable-properties`                                                                                                            |
| Privacy Policy URL | **required**                                             | same page + App Review Guideline 5.1.1                                                                                                                                                                     |
| Marketing URL      | optional                                                 | same page                                                                                                                                                                                                  |

The validator also treats keywords as **UTF-8 bytes** ≤ 100 (Apple’s wording), which is the binding
constraint for the Romanian list (diacritics `ă â î ș ț` are 2 bytes each).

### 2.2 Field → value (from the listing JSONs)

| ASC field        | iOS (en-US / ro)                            | macOS (en-US / ro)                   | JSON key                          |
| ---------------- | ------------------------------------------- | ------------------------------------ | --------------------------------- |
| App name         | `Vatra`                                     | `Vatra`                              | `name`                            |
| Subtitle         | `Home & machines` / `Casă și mașini`        | `Home & machines` / `Casă și mașini` | `subtitle`                        |
| Promotional text | (see file)                                  | (see file)                           | `promotionalText`                 |
| Description      | (see file)                                  | (see file)                           | `description`                     |
| Keywords         | (see file)                                  | (see file)                           | `keywords`                        |
| Support URL      | `…/legal` (live) → `/support` when deployed | same                                 | `urls.supportUrl`                 |
| Privacy URL      | `…/privacy`                                 | `…/privacy`                          | `urls.privacyPolicyUrl`           |
| Marketing URL    | _(omitted)_                                 | _(omitted)_                          | `urls.marketingUrl`               |
| Primary category | Lifestyle                                   | Utilities                            | `availability.category`           |
| Secondary        | Utilities                                   | Lifestyle                            | `availability.secondaryCategory`  |
| Age rating       | 12+ (IARC)                                  | 12+ (IARC)                           | `availability.ageRating`          |
| Languages        | en, ro                                      | en, ro                               | `availability.supportedLanguages` |
| Version          | iOS **MARKETING_VERSION 0.1.0** build 1     | **0.4.0** (Tauri)                    | —                                 |

> **Reconcile the iOS version first.** `apps/ios/project.yml` sets `MARKETING_VERSION: 0.1.0` /
> `CURRENT_PROJECT_VERSION: 1`; the brief said iOS is 0.4.0. The version you type into ASC must equal
> the built app’s `CFBundleShortVersionString`. Decide the number and set it in `project.yml` before
> archiving.
> **iOS version — verified 2026-12-14.** `apps/ios/project.yml` sets `MARKETING_VERSION: "0.4.0"` /
> `CURRENT_PROJECT_VERSION: "1"` (lines 19–20); the earlier note that it was still `0.1.0` is stale.
> The version typed into ASC must equal the built app’s `CFBundleShortVersionString` (**0.4.0**) —
> it now matches the Tauri macOS version, so both records ship as **0.4.0**.

### 2.3 In-app **account deletion** (App Review 5.1.1(v))

Apple requires any app that lets a user create an account to also offer in-app deletion. Vatra does:
the public `/account/delete` page (route `src/app/(legal)/account/delete/page.tsx`) plus the in-app
`DeleteAccountCard`. Give ASC the URLs:

- account deletion: `https://vatra-demo-oouyuce4fq-lm.a.run.app/account/delete` (200, verified)

---

## 3. Legal / support URLs — measured live (2026-12-13)

The intended product domain `https://vatra.dragoscatalin.ro` is **not deployed**; another agent owns
that domain. Until it is live, the listings point at the **live demo hub**. Measured with
`curl.exe -s -o NUL -w "%{http_code}"`:

| URL (demo hub)                                              | raw     | follow `-L` | Use for                                         |
| ----------------------------------------------------------- | ------- | ----------- | ----------------------------------------------- |
| `https://vatra-demo-oouyuce4fq-lm.a.run.app/privacy`        | 200     | 200         | **Privacy Policy URL**                          |
| `https://vatra-demo-oouyuce4fq-lm.a.run.app/legal`          | 200     | 200         | **Support URL** (live contact/legal page)       |
| `https://vatra-demo-oouyuce4fq-lm.a.run.app/account/delete` | 200     | 200         | account deletion                                |
| `https://vatra-demo-oouyuce4fq-lm.a.run.app/licenses`       | 200     | 200         | (not used by the listing)                       |
| `https://vatra-demo-oouyuce4fq-lm.a.run.app/support`        | **307** | 200         | intended support page — **see note**            |
| `https://vatra-demo-oouyuce4fq-lm.a.run.app/` (root)        | 307     | 200         | auth-gated (→ `/sign-in`); not a marketing page |

**Why `/support` is 307 and `/legal` is 200.** `/support` **is** in the repo’s public allow-list
(`src/proxy.ts`, `PUBLIC_PREFIXES` contains `"/support"`) and the page is public
(`src/app/(legal)/support/page.tsx`). The **live demo deployment runs an older build** that predates
that allow-list line, so it still redirects `/support` → `/sign-in`. **After the next demo-hub
deploy, `/support` returns 200 and should replace `/legal` as the Support URL.** Until then `/legal`
is the working support/contact page.

**Marketing URL is deliberately omitted.** The three candidate hosts are all unusable as a marketing
site today: the product domain is not deployed, the GitHub repo `dragoscatalin/vatra` returns **404**
(private/not yet created), and the demo hub root is auth-gated (307 → `/sign-in`). Apple treats the
Marketing URL as optional, so it is left `null` with the intended value recorded:

- **intended final domain (all URLs move together):** `https://vatra.dragoscatalin.ro` — the value of
  `VATRA_CLOUD_DOMAIN` / `VATRA_PUBLIC_URL` (`src/lib/legal/config.ts`, `docs/product/PLAN.md`).

### 3.1 Validate the payload before pasting

```
node scripts/ops/apple-submission-payload.mjs          # human report + PASS/FAIL
node scripts/ops/apple-submission-payload.mjs --json    # machine payload on stdout
```

Exits non-zero on a missing required field, an over-limit string, a keyword list with a space next
to a comma, or a non-https URL. Current result: **PASS** (4 listings).

---

## 4. Screenshots — CURRENT required sizes (verified 2026-12-13)

Source: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/

**Required device sizes (Apple’s words):**

- **iPhone:** “At least one screenshot for iPhone with Dynamic Island (medium display).”
- **iPad** (the app supports iPadOS — `TARGETED_DEVICE_FAMILY "1,2"`): “At least one screenshot for
  iPad 13-inch display.”
- **Apple Watch:** the watch app (`VatraWatch`) has its own screenshot slots in ASC.
- **Mac** (the separate Mac App Store record): Mac screenshot sizes.

**Display scaling:** “If your app’s user interface is consistent across multiple device sizes and
localizations, you only need to provide screenshots for the **highest required resolution**. App
Store Connect automatically scales them down.” → produce **one** high-resolution set per device class.
Images must be `.jpeg`/`.jpg`/`.png`, **no alpha channel**, at least 1 and up to 10 per size.

**Accepted pixel sizes** (same page, 2026-12-13):

| Class                                         | Accepted sizes (portrait × landscape)                                 |
| --------------------------------------------- | --------------------------------------------------------------------- |
| iPhone (Duo / Dynamic Island, medium display) | 1398 × 2034 · 2007 × 2853                                             |
| iPhone 6.9″ / 6.5″                            | 1260 × 2736 · 1290 × 2796 · 1320 × 2868                               |
| iPad 13″                                      | 2064 × 2752 (iPad Air M4/M3/M2, iPad Pro 13″) · 2048 × 2732 (12.9″)   |
| Mac                                           | 1280 × 800 · 1440 × 900 · 2560 × 1600 · 2880 × 1800                   |
| Apple Watch                                   | 422 × 514 · 410 × 502 · 416 × 496 · 396 × 484 · 368 × 448 · 312 × 390 |

Least-effort set for Vatra: **iPhone 1320 × 2868** (or 1398 × 2034 for the newest), **iPad 2064 ×
2752**, **Apple Watch 416 × 496**, **Mac 1440 × 900**. Screenshots must show the app **in use**
(Guideline 2.3.3) — not mockups. The screenshot tooling note is in `scripts/store-shots/README.md`
(iOS shots need the Simulator → **not on this Windows machine**, see §7 — but they ARE produced:
`.github/workflows/apple-screenshots.yml` captures them on a hosted macOS runner, and the committed
copies live in `store/graphics/appstore/`).

---

## 5. Build & archive

**No `fastlane` and no `Gemfile` exist in the repo** — the build is a plain XcodeGen + `xcodebuild`
flow. There is also no iOS release workflow in `.github/workflows/` (the audit confirms this).

Two entry points:

```bash
# On a macOS host (the real path) — apps/ios/scripts/build.sh
DEVELOPMENT_TEAM=<TEAMID> apps/ios/scripts/build.sh build
#   = swiftc app-icon → xcodegen generate → xcodebuild -scheme Vatra -configuration Release
#     -destination 'generic/platform=iOS'  (currently CODE_SIGNING_ALLOWED=NO, unsigned)
```

```powershell
# From Windows — ships the committed tree to the devcloud Mac guest and runs the above there
pwsh -NoProfile -File scripts/ios-build.ps1 -Mode all          # test + unsigned build
pwsh -NoProfile -File scripts/ios-build.ps1 -Mode build -Ref origin/main
```

To produce an **App Store build** (needs the team + a signing identity — see §7), the shape is:

```bash
xcodebuild -project Vatra.xcodeproj -scheme Vatra -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath build/Vatra.xcarchive archive

# then export an .ipa with an ExportOptions.plist whose method = app-store-connect
xcodebuild -exportArchive -archivePath build/Vatra.xcarchive \
  -exportOptionsPlist ExportOptions.plist -exportPath build/ipa
```

Upload the `.ipa` to App Store Connect with **Transporter**, or `xcrun altool --upload-app`, or Xcode
Organizer. (`running releases note` — none of this runs on Windows.)

**Mac App Store variant** (the separate `ro.vatra.desktop` record): the audit (§5.2) recommends a
**notarized Developer-ID DMG** instead, because the tray/PC-agent features break under the Mac App
Store sandbox — see `apps/desktop/src-tauri/tauri.conf.json` and the audit. If MAS is chosen, the
Tauri config needs `bundle.macOS` entitlements + `PrivacyInfo.xcprivacy` + `NSLocalNetworkUsageDescription`
(not yet present).

**The macOS record is now wired end-to-end (VERIFIED 2026-12-15).** `ro.vatra.desktop` is App Store
Connect app **`6847361608`**, store name **Vatra for Mac** (SKU `vatra-macos`), version 1.0 `MAC_OS`
`PREPARE_FOR_SUBMISSION`. The metadata push ran for real (`apple-push-metadata.mjs --bundle-id
ro.vatra.desktop --apply`) and wrote the name, subtitle, description, keywords, promotionalText,
support/privacy URLs and category into both locales (en-US and ro). The two Mac screenshots are
**uploaded**: `mac-en.png` / `mac-ro.png` (1440×900) as the **`APP_DESKTOP`** set, one per locale —
verified with `appstore-shots.mjs --list --bundle-id ro.vatra.desktop` (a set each for `en-US` and `ro`).
The capture itself is produced by `.github/workflows/mac-screenshots.yml` (see `docs/store-artefacts.md`).

The uploader is now bundle-aware (`--bundle-id`, `--dir`), so the two records are driven by the same
tool:

```bash
# macOS (the Mac screenshots come from the mac-screenshots.yml artefact, NOT committed):
node scripts/ops/appstore-shots.mjs --upload --bundle-id ro.vatra.desktop --dir <mac-dir> --apply
# iOS (the framed set lives in the repo):
node scripts/ops/appstore-shots.mjs --upload --dir store/graphics/appstore/captioned --apply
```

**Fixed since the audit:** `apps/ios/project.yml` no longer hardcodes `aps-environment`. It uses
`aps-environment: $(APS_ENVIRONMENT)` with `Debug: development` / `Release: production`
(`project.yml` settings.configs) — the “Defect” in
`docs/product/AUDIT-2026-12-13-publish-readiness.md` §2 iOS is now stale.

---

## 6. TestFlight → App Review flow

1. **Create the record(s)** in App Store Connect (needs the Account Holder agreement signed).
2. **Archive + upload** a build (§5). Processing takes minutes to ~1 hour.
3. **Export compliance**: the iOS app sets `INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO`
   (`project.yml`), so the export-compliance question is answered automatically. Confirm per build.
4. **TestFlight**: builds appear under the app’s TestFlight tab. Internal testers (up to 100, team
   members) get the build immediately; **external** testing needs Apple’s Beta App Review (usually
   < 24 h) and a test-information note.
5. **Submit for App Review**: pick the build, fill the metadata (this runbook), answer the App
   Privacy questionnaire, attach the demo reviewer notes, and submit. First review is typically
   24–48 h. Rejections here are mostly metadata (Guideline 2.3) — the validator in §3.1 guards the
   copy limits, and the URLs in §3 must be live.
6. **Release**: manual or automatic after approval.

**Reviewer demo access.** From `store/listing/google-play.en.json` + `deploy/demo/`: the demo hub
resets nightly and the reviewer account is `review@vatra.dragoscatalin.ro` (owner of the demo house).
Supply these in _App Review Information → Notes_, and note that Vatra needs a Vatra hub.

---

## 7. Cannot be done on this machine

This is a **Windows 11** workstation. Every Apple-console, signing and build step is impossible here,
for the reason named:

| Step                                                        | Why it cannot run here                                                                                                                                                                                          |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `xcodebuild`, `xcrun`, `xcodegen`, `swift test`             | **Xcode and the Apple toolchain do not exist on Windows.** Only macOS ships them.                                                                                                                               |
| iOS Simulator (`xcrun simctl io booted screenshot`) locally | Needs the Simulator, which needs **Metal**; unavailable here (see below) — the hosted macOS runner in `apple-screenshots.yml` has both, and that is what produces the committed shots.                          |
| Creating the ASC app record, accepting agreements           | Requires an **Apple ID + the Apple Developer Program**, a browser login. Not scriptable off-console.                                                                                                            |
| Signing / archiving / uploading a build                     | Needs a **Developer certificate + provisioning profile** (owner-owned) and macOS.                                                                                                                               |
| Screenshots for **Apple Watch**                             | Not manual any more: the same run installs the embedded watch app on a watchOS simulator and captures it (`shoot_watch` in `apps/ios/scripts/screenshots.sh`). Its file uploads to the console like the others. |

**The only mac available is `vmui-mac` and it cannot sign or run the Simulator.** From
`docs/local-kvm-macos.md`, `docs/devcloud/ADR-0003-macos-ios.md` and
`docs/product/AUDIT-2026-12-13-publish-readiness.md` §2 macOS:

- it is a **GCE `c4-standard-16` (Intel, nested KVM) running OSX-KVM**, currently **`SUSPENDED`**;
- **no Metal** — `MTLCreateSystemDefaultDevice()` returns `NULL` (emulated VGA) → **no iOS Simulator
  UI, so no screenshots** (`vfio/README.md`, `ADR-0003`);
- **Xcode is not installed** and **Apple ID sign-in fails** because the SMBIOS reports the placeholder
  serial `W00000000001` → it can build **unsigned** (`CODE_SIGNING_ALLOWED=NO`) but cannot sign or
  upload;
- the macOS licence permits virtualisation only on Apple hardware anyway (`ADR-0003`).

So `vmui-mac` is used only for **`swift test` + an unsigned `xcodebuild` compile** — a compile-time
smoke test, not a submission artifact.

### Owner-gated steps (the complete list)

1. **Apple Developer Program** enrolment for the publisher, and the **Account Holder agreement**
   signed in ASC → Business.
2. **App Store Connect accounts/roles** and the two app records (§1), with the SKUs above.
3. **Signing identity**: an Apple Development/distribution certificate + provisioning profiles for
   `ro.vatra.home` (+ `.widgets`, `.nse`, `.watchkitapp`) and `ro.vatra.desktop`; `DEVELOPMENT_TEAM`
   set for `xcodebuild`.
4. **An Apple-silicon build host** (GitHub `macos-26` runner or a Scaleway Mac mini M4 / Tart) for
   archive + upload — `vmui-mac` is insufficient (no Metal, no signing). Tracked as `DC-054`.
5. **The product domain `https://vatra.dragoscatalin.ro`** deployed, then move **all** base URLs to
   it in one edit (privacy, support, marketing) and re-run the validator.
6. **Confirm the mailboxes** `support@dragoscatalin.ro` and `privacy@dragoscatalin.ro` exist (they are
   shown on `/support`, `/legal` and in the ASC Support/Privacy fields).
7. **A postal address** for the publisher (currently `[P.O. box — owner to fill]`, `/legal`).
8. **Screenshots**: iPhone / iPad / Apple Watch are produced by
   `.github/workflows/apple-screenshots.yml` and committed under `store/graphics/appstore/` (§4);
   **Mac** shots still need a Mac with Metal.
9. **Legal sign-off**: `docs/legal/PRIVACY-APPS.md` is still a DRAFT — finish it before submitting.
10. **Reconcile the iOS version** (§2.2) and decide the macOS channel (§5).

---

## 8. Files

| File                                                                         | Role                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| `store/listing/apple-appstore.{en,ro}.json`                                  | iOS listing copy + URLs (one record)                    |
| `store/listing/apple-macos.{en,ro}.json`                                     | macOS listing copy + URLs (separate record)             |
| `scripts/ops/apple-submission-payload.mjs`                                   | Build/validate/print the payload                        |
| `scripts/ops/apple-push-metadata.mjs`                                        | Push the listing JSONs into ASC (find/create-or-update) |
| `store/scripts/check-limits.mjs`                                             | Repo-wide listing limit gate (all stores)               |
| `apps/ios/project.yml`, `apps/ios/scripts/build.sh`, `scripts/ios-build.ps1` | The iOS build inputs                                    |
| `src/app/(legal)/{privacy,legal,support,licenses,account/delete}/page.tsx`   | The public pages Apple crawls                           |
| `src/proxy.ts`                                                               | Public allow-list for those pages                       |

---

## 9. After the app record exists

> **Re-verified 2026-12-14 — no record exists yet.** Through the shared helper the key authenticates
> (`node ~/.copilot/bin/apple-asc.mjs whoami` → HTTP 200, team `S6D533QSV2`) and both lookups return
> `meta.paging.total: 0`:
>
> - `GET /v1/apps?filter[bundleId]=ro.vatra.home` → **total 0**
> - `GET /v1/apps?filter[bundleId]=ro.vatra.desktop` → **total 0**
>
> Neither bundle id is among the account’s 13 existing apps. **Do not run `--apply` until a record
> exists** — the push exits 1 with the verbatim message in §9.3.
>
> **Creating the app record is a web-UI-only step.** Apple exposes **no API endpoint** for it, so it
> must be created by hand in App Store Connect. The record(s) do **not** exist yet.

### 9.0 Owner checklist — create the record(s) (console, one per bundle id)

Do this once per record (iOS and macOS are **two** records — §1). Repeat steps 1–8 for the macOS row.

1. Sign in at <https://appstoreconnect.apple.com> as **Account Holder** and accept any pending
   agreements (Business → Agreements, Tax, and Banking) — a record cannot be created until they are
   active.
2. **My Apps → ＋ → New App.**
3. **Platforms**: tick **iOS** (the iOS record also carries iPadOS + watchOS). For the second record
   tick **macOS**.
4. **Name**: `Vatra Smart Home` (≤ 30 chars). MEASURED 2026-12-15: plain `Vatra` is rejected with
   "The app name you entered is already being used" — the name must be unique across the whole store, so
   the committed name in `store/listing/apple-appstore.{en,ro}.json` is the one to use here.
5. **Primary Language**: `English (U.S.)`.
6. **Bundle ID**: select `ro.vatra.home` (iOS) / `ro.vatra.desktop` (macOS) from the dropdown — it
   appears only after the bundle id exists in Certificates, Identifiers & Profiles (owner-gated, §7).
7. **SKU**: `vatra-ios` (iOS) / `vatra-macos` (macOS). Any unique private string works.
8. **User Access**: actively choose **Full Access** (the radio starts UNSELECTED — with it unset the
   **Create** button stays disabled even with every field filled: measured 2026-12-15), then **Create**.
9. Back in the repo: re-run the dry-run (`§9.1`), confirm it reads clean, then `--apply` per record.

Only after step 8 does the record exist, and the API can then fill the listing copy (§9.2).

Once the record exists, the local listing JSONs are pushed into App Store Connect with
`scripts/ops/apple-push-metadata.mjs`. It **spawns the shared JWT transport**
`~/.copilot/bin/apple-asc.mjs` (usage: `GET|POST|PATCH <path> [json|@file]`) — it never signs a token
itself — resolves the app id from the bundle id, then performs a **find-then-create-or-update**
(idempotent) write per locale. It **never deletes** anything and **never** creates the app record.
Hitting a missing record fails loudly (message in §9.3).

### 9.1 The exact sequence

```powershell
# 1. PREVIEW (default mode) — prints every request it WOULD send and sends NOTHING.
node scripts/ops/apple-push-metadata.mjs --dry-run                                # iOS record ro.vatra.home
node scripts/ops/apple-push-metadata.mjs --bundle-id ro.vatra.desktop --dry-run   # macOS record

# 2. APPLY — only after the record exists and the dry-run reads clean.
node scripts/ops/apple-push-metadata.mjs --apply
node scripts/ops/apple-push-metadata.mjs --bundle-id ro.vatra.desktop --apply

# 3. IDEMPOTENCY CHECK — re-run the dry-run; every object must now report PATCH, not POST.
node scripts/ops/apple-push-metadata.mjs --dry-run
```

`--dry-run` is the default; `--dry-run` and `--apply` are mutually exclusive. Run the script **twice**
in total (once per record), because iOS and macOS are two separate app records with different bundle
IDs (§1).

### 9.2 Fields it covers (per locale)

The file is selected by `meta.bundleId` and the locale comes from `meta.locale` (`en-US`, `ro`).
Verify the field names against Apple's own references:

| ASC object                     | Endpoint (find / create / update)                                                                                                                      | Fields written                                                             | Reference (developer.apple.com)                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `appInfoLocalizations`         | `GET /v1/appInfos/{id}/appInfoLocalizations` · `POST /v1/appInfoLocalizations` · `PATCH /v1/appInfoLocalizations/{id}`                                 | `name`, `subtitle`, `privacyPolicyUrl`                                     | `…/appinfolocalization/attributes-data.dictionary`, `…/appinfolocalizationcreaterequest/data-data.dictionary`, `…/appinfolocalizationupdaterequest/data-data.dictionary`                         |
| `appStoreVersionLocalizations` | `GET /v1/appStoreVersions/{id}/appStoreVersionLocalizations` · `POST /v1/appStoreVersionLocalizations` · `PATCH /v1/appStoreVersionLocalizations/{id}` | `description`, `keywords`, `supportUrl`, `marketingUrl`, `promotionalText` | `…/appstoreversionlocalization/attributes-data.dictionary`, `…/appstoreversionlocalizationcreaterequest/data-data.dictionary`, `…/appstoreversionlocalizationupdaterequest/data-data.dictionary` |
| `appInfos` (relationship)      | `PATCH /v1/appInfos/{id}`                                                                                                                              | `primaryCategory`, `secondaryCategory`                                     | `…/appinfo/relationships-data.dictionary`                                                                                                                                                        |

Notes that matter:

- **Create vs. update.** If a localization for the locale already exists it is `PATCH`ed; otherwise it
  is `POST`ed with the parent relationship (`appInfo` / `appStoreVersion`). The category is always a
  `PATCH` on the existing `appInfos` (it is not created). `appStoreVersionLocalizations` need a
  version to exist first; on a brand-new record the initial version is created by Apple, and the
  script picks the editable one (falling back to the newest).
- **Never deletes / never clears.** `marketingUrl` is `null` in the listings and is therefore
  **omitted** from the body — the script never sends a `null` that would clear a field.
- **Categories.** `availability.category` / `availability.secondaryCategory` come from the **en-US**
  listing and are mapped to ASC category ids (`Lifestyle` → `LIFESTYLE`, `Utilities` → `UTILITIES`).
  (Read path verified 2026-12-13: `/v1/appCategories` returns 57 entries including `LIFESTYLE` and
  `UTILITIES`.)

### 9.2.1 The exact values it writes (measured from `store/listing/`, 2026-12-14)

Two records × two locales = four listing files. The push writes the **same field shape** for both
surfaces; only the copy differs. `meta.bundleId` selects the file, `meta.locale` the locale.

| Push field (ASC object)                                       | iOS `ro.vatra.home` (en-US / `ro`)   | macOS `ro.vatra.desktop` (en-US / `ro`) | Source key                                     |
| ------------------------------------------------------------- | ------------------------------------ | --------------------------------------- | ---------------------------------------------- |
| `name` (appInfoLocalization)                                  | `Vatra`                              | `Vatra`                                 | `name`                                         |
| `subtitle` (appInfoLocalization)                              | `Home & machines` / `Casă și mașini` | `Home & machines` / `Casă și mașini`    | `subtitle`                                     |
| `privacyPolicyUrl` (appInfoLocalization)                      | `…/privacy`                          | `…/privacy`                             | `urls.privacyPolicyUrl`                        |
| `primaryCategory` + `secondaryCategory` (appInfos, one write) | `LIFESTYLE` + `UTILITIES`            | `UTILITIES` + `LIFESTYLE`               | `availability.category` / `.secondaryCategory` |
| `description` (appStoreVersionLocalization)                   | 1541 / 1705 chars                    | 1284 / 1384 chars                       | `description`                                  |
| `keywords` (appStoreVersionLocalization)                      | 89 / 95 bytes                        | 96 / 91 bytes                           | `keywords`                                     |
| `supportUrl` (appStoreVersionLocalization)                    | `…/legal`                            | `…/legal`                               | `urls.supportUrl`                              |
| `promotionalText` (appStoreVersionLocalization)               | 128 / 113 chars                      | 124 / 107 chars                         | `promotionalText`                              |
| `marketingUrl`                                                | **omitted** (`null`)                 | **omitted** (`null`)                    | `urls.marketingUrl`                            |

The push writes **9 fields** (`marketingUrl` deliberately omitted). Apple-required of those: `name`,
`subtitle`, `description`, `keywords`, `supportUrl`, `privacyPolicyUrl`. **Not** covered by the push
(console-only): the app icon, screenshots, age rating, App Privacy answers and pricing/availability
(§9.4, §9.5). Field lengths are gated by `scripts/ops/apple-submission-payload.mjs` (§3.1) — currently
**PASS** for all 4 listings.

### 9.3 Verify each push with a GET

The push is done in three independent objects; confirm each one by reading it back through the same
transport (`node ~/.copilot/bin/apple-asc.mjs GET <path>`):

| What to verify                          | GET                                                                           | Expect                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The app record exists                   | `/v1/apps?filter[bundleId]=ro.vatra.home`                                     | `total: 1`                                                                            |
| The App Info                            | `/v1/apps/{appId}/appInfos`                                                   | 1 item                                                                                |
| App name/subtitle/localized privacy URL | `/v1/appInfos/{appInfoId}/appInfoLocalizations`                               | one YAML entry per locale (`en-US`, `ro`) with `name`, `subtitle`, `privacyPolicyUrl` |
| The category                            | `/v1/appInfos/{appInfoId}` (with `include=primaryCategory,secondaryCategory`) | the ids you pushed                                                                    |
| Per-locale store copy                   | `/v1/appStoreVersions/{versionId}/appStoreVersionLocalizations`               | `description`, `keywords`, `supportUrl`, `promotionalText` per locale                 |

A missing record prints this **verbatim** (and exits 1):

```
ERROR: no App Store Connect app record for bundle id "ro.vatra.home" - GET /v1/apps?filter[bundleId]=ro.vatra.home returned total 0. Creating the app record is a WEB-UI-ONLY step (there is no API for it): create it in App Store Connect (Apps -> + -> New App, Bundle ID "ro.vatra.home"), then re-run this command with --apply.
```

### 9.4 What stays MANUAL (not covered by the push)

The script pushes **only** the localized copy and the categories. Everything else is still a
web-console step, because there is no API (or it is IARC/legal-gated):

| Step                                   | Why it is manual                                                                                                                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Creating the app record**            | No API (`Apps → + → New App`).                                                                                                                                                                                                                                     |
| **Age rating** (IARC questionnaire)    | The IARC questionnaire is answered in the console and produces the age rating; the API only exposes the resulting `appStoreAgeRating`.                                                                                                                             |
| **App Privacy answers**                | The privacy questionnaire (data-collection declarations) is console-only.                                                                                                                                                                                          |
| **Pricing** and **Availability**       | Territory pricing / availability are set in the console (no push here).                                                                                                                                                                                            |
| **Screenshots** (uploading them)       | The **files** exist (iPhone / iPad / Watch are captured in CI, §4) **and a script uploads them** — `node scripts/ops/appstore-shots.mjs --upload --apply` (§9.5) — so it is no longer a console drag-and-drop. **Mac** shots still need an Apple-silicon host and a capture script for the Tauri window (see the blocker below). |
| **App icon** (1024 × 1024)             | Console upload; the source is `store/graphics/apple-icon-1024.png` (§9.5).                                                                                                                                                                                         |
| **"What's New"** per version           | Build/version-specific; not part of the listing JSONs.                                                                                                                                                                                                             |
| **Encryption / export-compliance**     | Answered per build (`ITSAppUsesNonExemptEncryption = NO`), confirmed in the console (§6).                                                                                                                                                                          |
| **TestFlight + App Review submission** | Build upload + submission are console/Xcode steps (§5, §6).                                                                                                                                                                                                        |

### 9.5 App icon + screenshots

The metadata push (`apple-push-metadata.mjs`) writes **copy only**. The app icon is uploaded by hand in
the console; the **screenshots are uploaded by a script** — see the upload step below.

**App icon (required).** `store/graphics/apple-icon-1024.png` — measured **1024 × 1024** PNG (Apple’s
exact App Store icon requirement; no alpha channel). Upload it under the iOS record’s **App Store →
App Icon**. The macOS record takes no separate 1024 icon (its icon comes from the built `.app`).

**Screenshots (required).** All three classes — iPhone, iPad and Apple Watch — are **produced by
`apple-screenshots.yml`, committed and size-checked**. They all show the **demo house** (the watch is
paired for its own capture, §4.1), so they show the app **in use** (Guideline 2.3.3), not mockups:

| Class                   | Accepted sizes (Apple, §4)                                          | On disk                                                                    | Status      |
| ----------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------- |
| iPhone 6.9″ / 6.5″      | 1260 × 2736 · 1290 × 2796 · **1320 × 2868**                         | `store/graphics/appstore/iphone-6.9-{en,ro}.png`                           | **present** |
| iPad 13″                | 2048 × 2732 · **2064 × 2752**                                       | `store/graphics/appstore/ipad-13-{en,ro}.png`                              | **present** |
| Apple Watch             | 422 × 514 · 416 × 496 · 396 × 484 (the runtime picks the case size) | `store/graphics/appstore/watch-{en,ro}.png` (416 × 496, 23 380 / 20 206 B) | **present** |
| iPhone (Dynamic Island) | 1398 × 2034 · 2007 × 2853                                           | — (the 6.9″ set is the one submitted)                                      | not needed  |
| Mac                     | 1280 × 800 · **1440 × 900** · 2560 × 1600 · 2880 × 1800             | `.github/workflows/mac-screenshots.yml` runs `scripts/store-shots/mac-capture.sh` on a hosted macOS runner | **dispatch, then upload** |

`node scripts/store-shots/check-committed.mjs` fails in CI if any committed App Store PNG leaves the
sizes above (Apple accepts more than one size per slot; the catalogue in `scripts/store-shots/stores.mjs`
knows them, so a real capture is never reported as a gap).

**Uploading them, without the console.** `node scripts/ops/appstore-shots.mjs --list` reads the app, its
version, the per-locale localizations and the screenshot sets that already exist; `--upload` is a
**dry run** that prints every request, and `--upload --apply` does it: it creates the set when the slot
has none (`APP_IPHONE_67`, `APP_IPAD_PRO_3GEN_129`, `APP_WATCH_SERIES_10`), uploads each PNG in chunks,
and commits it with its md5. `--replace` deletes a same-named screenshot first, `--slot`/`--locale`
narrow the run, `--json` prints machine output. It needs the same ASC key as the metadata push
(Secret Manager `dragos-devcloud`), and it never prints a secret.

**Measured 2026-12-14:** the client authenticates against the real API and asks for the right app —
`GET /v1/apps?filter[bundleId]=ro.vatra.home&fields[apps]=name,bundleId,primaryLocale -> 200`, then
`no App Store Connect app record for ro.vatra.home — create it in the console first` (exit 1). So the
upload path is live and correct up to the one thing no API can do: **the app record itself is created in
the console** (§9.0). Until then the only honest invocation is `--list`.

**Order and captions.** `store/graphics/appstore/shots.json` is the manifest of intent: which shot comes
first per slot and locale, and the caption each shot is meant to carry. The upload follows that order
(`orderFiles`), because the order is what a shopper sees. **App Store Connect has no per-screenshot
caption field** for iOS screenshots — any visible text has to be part of the PNG — so the captions there
are the text to draw on the image in a later overlay step, not something the API receives.
`node scripts/store-shots/order.mjs --check` fails when a listed file is missing, when a committed PNG is
listed nowhere, or when a caption is absent in either locale.

**A capture cannot be the pairing screen.** `scripts/store-shots/screen.mjs` recognises a screenshot of
an onboarding screen ("Join a home") from its pixels (a 16x16 average-hash against references generated
by the same code) and prints a verdict per file; its test proves the check is not vacuous with a
negative control that a one-line mutation breaks. The watch shot in particular must show the paired home,
and the capture run prints a line saying whether the watch app reported its seeded hub.

**Remaining blocker (VERIFIED 2026-12-14, corrected).** Only the **Mac** class is missing: those shots
need a Mac App Store record plus a Mac to run on. The Mac app is **not** this iOS project: the macOS
record is `ro.vatra.desktop` and that bundle is the **Tauri desktop app** (`apps/desktop`;
`tauri.conf.json:6` sets the identifier), which is also why `apps/ios/project.yml` correctly declares
`platform: iOS` and `platform: watchOS` only. An earlier revision of this runbook called the missing iOS
`platform: macOS` target a blocker — that was WRONG and would have produced a second Mac app nobody asked
for; the Tauri window is the thing to photograph (same shape as `apple-cloud-build.md` §4 and the
`vitals` `macos-screenshots.yml`). **What unblocks it:** (1) the **Mac App Store record** (owner, console-only — §9.0) and (2) a capture
script for the Tauri window — **done** (`scripts/store-shots/mac-capture.sh`). The host is a **GitHub-hosted
macOS runner** (the only Apple-silicon host this repo can reach — this host is Windows and `vmui-mac` has
**no Metal**, §7): `.github/workflows/mac-screenshots.yml` runs the script there, uploads the PNGs as the
`vatra-macos-screenshots` artefact and shares the `macos-runner` concurrency group with the iOS workflow,
so the two serialise instead of one being cancelled in the queue. The script targets 1440×900 — an App
Store size for Mac and the one the runner's display shows whole — and sets that resolution on the display
first (best effort, reported), because a window larger than the display is captured clipped.

---

> **The iOS record EXISTS now (created 2026-12-15).** `ro.vatra.home` is App Store Connect app
> **6847353934**, whose store name is **Vatra Smart Home** (`Vatra` alone is taken by another developer —
> App Store Connect rejects it with "The app name you entered is already being used"); SKU `vatra-ios`,
> platform iOS, primary language en-US. The metadata push ran for real (`apple-push-metadata.mjs
> --bundle-id ro.vatra.home --apply`) and wrote the name, subtitle, description, keywords,
> promotionalText, support/privacy URLs and category into both locales (en-US and ro). All six App Store
> screenshots are uploaded (`appstore-shots.mjs --upload --dir store/graphics/appstore/captioned --apply`
> — the framed set; `APP_IPHONE_67`, not the deprecated `APP_IPHONE_69`): iPhone 6.9" 1320×2868,
> iPad 13" 2064×2752 and Apple Watch 416×496, each in en-US and ro. **Still owner-only:** the macOS
> record `ro.vatra.desktop` does not exist yet, and the "Add for Review" submission.
