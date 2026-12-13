# Vatra — publish readiness audit (2026-12-13)

Goal: publish the **native Vatra apps** on their stores for **Windows, Linux, Android, iOS, macOS**,
with copy, descriptions and screenshots produced by the agent, and the owner only authenticating in
the store consoles. This document is the consolidated truth behind that goal.

Evidence: seven independent audits under `.copilot-tmp/vatra-audit/` (gitignored):
`1-windows-publish.md`, `2-linux-publish.md`, `3-macos-publish.md`, `4-android-play.md`,
`5-ios-appstore.md`, `6-store-assets-legal.md`, `7-tracker-reconcile.md`.

Naming: product = **Vatra**; technical ids stay `vmui` (repo, packages, `VMUI_*`, exe `vmui-desktop.exe`).

---

## 1. Inventory

### Apps (source of truth)

| Surface                   | Path                                  | Stack                                                                      | Identity                                                                      | Version                 |
| ------------------------- | ------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------- |
| Desktop (Win/Linux/macOS) | `apps/desktop`                        | Tauri 2 + Vite/React                                                       | `ro.vatra.desktop`                                                            | `0.4.0`                 |
| Android phone/Wear/TV     | `apps/android`                        | Kotlin 2.4 + Compose, `compileSdk 37 / targetSdk 36 / minSdk 29` (wear 30) | `ro.vatra.home`                                                               | env-driven, default `1` |
| iOS/iPadOS/watchOS        | `apps/ios`                            | SwiftUI, XcodeGen, iOS 18 / watchOS 11                                     | `ro.vatra.app` (+ `.widgets`, `.nse`, `.watchkitapp`, `.watchkitapp.widgets`) | `0.1.0` build `1`       |
| Hub (Linux server)        | `pi/`, `deploy/vatra/`, `cloud/` (Go) | Node standalone + Go relays + Pi image                                     | —                                                                             | `0.4.0`                 |

### Trackers (5)

| Tracker                                           | Rows | Open | Note                           |
| ------------------------------------------------- | ---- | ---- | ------------------------------ |
| `docs/VMUI.csv` (ledger `docs/VMUI.ledger.jsonl`) | 399  | 45   | union view incl. DC-_/P-_/X-\* |
| `docs/product/TRACKER.csv`                        | 68   | 28   | product/store plan             |
| `docs/devcloud/TRACKER.csv`                       | 46   | 16   | build infra                    |
| `docs/ui/TRACKER.csv`                             | 210  | 0    | closed                         |
| `docs/desktop/TRACKER.csv`                        | 74   | 0    | closed                         |

Reconciliation (`7-tracker-reconcile.md`): of 45 open rows → **14 PARTIAL**, **28 truly OPEN**.
The report first flagged three devcloud rows as STALE; re-checking the evidence corrected that:
**`DC-072` was truly stale and is now closed** (ledger + `docs/devcloud/TRACKER.csv`), while
**`DC-071` is not stale** (the win-flutter image is baked and boot-tested; it waits on the owner
installing the `devcloud-runners` App on the `dragos-catalin` org) and **`DC-034` is open**
(the node24 image family is genuinely not baked). Lesson: verify a "stale" claim against the row's
own evidence before flipping a status.

### Workflows

Only `ci.yml`, `firmware.yml`, `release-image.yml`. **No release/publish workflow for any app** —
no tag→build→sign→upload for desktop, Android, or iOS. `release-image.yml` builds the hub _container_,
not OS images.

### Legal (`docs/legal/`)

`AI-DISCLOSURE.md`, `DSA-CONTACT.md`, `LAWYER-CHECKLIST.md`, `license-policy.md`, `PRIVACY-APPS.md`,
`PRIVACY-CLOUD.md`, `TERMS-CLOUD-DRAFT.md` — **all still DRAFT**, holding placeholders
(P.O. box, emails, `<product-domain>`). `NOTICE.md` + AGPL/MIT licence split are final.

---

## 2. Per-OS readiness

### Windows — PARTIAL (prep done, owner inputs missing)

- Bundle: **NSIS only** (`tauri.conf.json:35`), currentUser, en/ro. No MSI, no MSIX (Store logos on
  disk are unused). Store path is a Win32 "EXE" submission, not MSIX.
- Signing: `sign.ps1` refuses without `VATRA_SIGN_THUMBPRINT`; **no certificate anywhere** →
  builds are unsigned.
- `store/partner-center.json` = full Partner Center field set (en-us + ro-ro) but every external value
  is a `<product-domain>` placeholder; app name not reserved.
- No winget manifest; no release CI.
- **Blocker:** owner's Authenticode certificate + domain + name reservation + submission.

### Linux — MISSING (desktop), PARTIAL (hub)

- `tauri.conf.json` `targets: ["nsis"]` → the desktop app ships **Windows only**; no deb/rpm/AppImage/Flatpak.
- The tray agent is Windows-shaped (schtasks, registry icon theme, Win32 PC verbs; autostart token
  stored plaintext off-Windows).
- The real Linux product is the **hub image** (`deploy/vatra/pi-image`, x86 Packer, HAOS add-on) —
  built, but images go to a 14-day GCS bucket and are **not published** (P5-04).
- Owner's `homepi` runs via `scripts/pi-deploy.ps1`, not the product image.
- **Blocker:** decision on Linux desktop scope; then bundle targets + webkit2gtk deps + keyring.

### macOS — MISSING (no product at all)

- Tauri config has no `app`/`dmg`, no `minimumSystemVersion`, no entitlements, no arch; `icon.icns`
  exists but is unlisted.
- No `notarytool`/`codesign`/`.p8` anywhere.
- Only macOS build path = the `vmui-mac` GCE VM: **`SUSPENDED`, Intel (c4-standard-16), no Metal** →
  cannot produce an arm64 slice nor validate a WKWebView GUI; today builds only the unsigned iOS app.
- `PrivacyInfo.xcprivacy` exists for iOS only.
- **Blocker:** owner Developer ID cert + notary key + Apple-silicon build capacity; distribution choice.

### Android — PARTIAL (app ready, Play ops missing)

- One listing, three form factors (phone + Wear standalone + TV leanback), `applicationId ro.vatra.home`
  (**renamed on 2026-12-13: `ro.vatra.app` was already taken on Google Play**; the Kotlin namespace is now
  `ro.vatra.home` too, and the Apple bundle id remains `ro.vatra.app`).
- `targetSdk 36` meets the 2026 floor. Versions env-driven with no release process.
- Release key only from env; **no keystore / Play App Signing**; release builds unsigned without it.
- No Android release CI; `scripts/android-release.ps1` is the legacy Tauri target.
- Play Console: the **app record was created 2026-12-13** (name "Vatra", app id `4972574016405698896`,
  default language en-US, App / Free) after `ro.vatra.app` proved taken on Google Play → the Android
  `applicationId` is now **`ro.vatra.home`**. Listing, Data safety, content rating and graphics still to fill.
- **Blocker:** Play account + keystore/App Signing + 12-tester closed test (12×14 days) + privacy/deletion URLs.

### iOS — PARTIAL (app ready, ASC ops missing)

- Bundle ids per target; deployment iOS 18 / watchOS 11; privacy manifest **present** (P8-01 done).
- Signing: unsigned (`CODE_SIGNING_ALLOWED=NO`); no ASC API key; `vmui-mac` cannot Apple-ID sign.
- **Defect:** `project.yml:46` hardcodes `aps-environment: development` (blocks production push).
- ASC: greenfield — no record/version/TestFlight. Listing/screenshots/age-rating missing. Export
  compliance answered. In-app deletion present; no generative-AI feature (Apple 5.1.2(i) likely N/A).
- **Blocker:** ASC app record + team/capabilities + provisioning + real signing hardware + legal URLs.

---

## 3. Store asset matrix (all stores)

| Asset                          | Microsoft Store                               | Google Play                      | App Store (iOS) | macOS       | Linux   |
| ------------------------------ | --------------------------------------------- | -------------------------------- | --------------- | ----------- | ------- |
| Listing copy (name/short/full) | PARTIAL (`partner-center.json`, placeholders) | MISSING                          | MISSING         | MISSING     | n/a     |
| Keywords                       | PARTIAL                                       | n/a (indexed desc)               | MISSING         | MISSING     | n/a     |
| Icon (store size)              | PARTIAL (Squares/StoreLogo)                   | MISSING (512 + feature 1024×500) | MISSING (1024)  | MISSING     | MISSING |
| Screenshots                    | MISSING                                       | MISSING                          | MISSING         | MISSING     | n/a     |
| Privacy policy URL             | placeholder                                   | placeholder                      | placeholder     | placeholder | n/a     |
| Support / marketing URL        | placeholder                                   | placeholder                      | placeholder     | placeholder | n/a     |
| Data safety / privacy labels   | IARC prepared                                 | MISSING                          | MISSING         | MISSING     | n/a     |
| Age rating                     | prepared                                      | MISSING                          | MISSING         | MISSING     | n/a     |

Reusable tooling in the fleet: `E:\gh\codai\brand\scripts\render-store-shots.mjs` + `store-frame.mjs`
(screenshots), `asc-listing.mjs`, `play-listing.mjs`. Copy limits to honour: Apple 30/30/170/100,
Play 30/80/4000, MS ~200/10000.

---

## 4. Ranked program

Phase A — agent-doable now (no owner input needed)

1. Release CI per surface: `release-desktop.yml` (tag→build→sign→upload), `release-android.yml`
   (signed `bundleRelease` + optional `fastlane supply`), `release-ios.yml` (build→upload driver).
2. Fix iOS `aps-environment` (`$(APS_ENVIRONMENT)`, Debug=development / Release=production).
3. Tauri config: add macOS (`app`,`dmg`, universal, `minimumSystemVersion`, entitlements, `icon.icns`)
   and Linux bundle targets (deb/rpm/AppImage) + Linux capability fix + keyring for autostart token.
4. macOS entitlements + `PrivacyInfo.xcprivacy` (macOS) + `NSLocalNetworkUsageDescription`/`NSBonjourServices`
   - a Developer-ID build/notarize/staple driver script.
5. Listing copy JSON per store (EN+RO) + Play 512 icon, Play feature graphic 1024×500, MS 300×300 + poster.
6. Screenshots via the cloud runner / emulators; a `store-shots` script.
7. `winget` manifest template + `store/play.json` (Data-safety source) + content-rating answers.
8. Tracker hygiene: close the 3 stale devcloud rows via the ledger; mark PARTIAL rows.
9. Hub image publish (P5-04): attach `vatra-hub-pi4/pi5 .img.xz` + `os_list.json` + `SHA256SUMS` to a release.
10. Docs: install guide (P11-05), privacy/support pages.

Phase B — owner-gated (owner action, agent prepares everything)

1. Accounts/identity: Authenticode certificate, Play account + keystore/App Signing, ASC record +
   Apple Developer team/provisioning, DSA trader verification, name reservation, product domain.
2. Legal: finalise privacy/TDS + lawyer sign-off; fill every placeholder.
3. Hardware/capacity: Apple-silicon build capacity (GH macos-26 or Scaleway M4/Tart, DC-054);
   Android emulator pool (DC-052) for TV/Wear shots.
4. Store submissions: first closed/production submissions where a console login is required.

Phase C — product features still open (X-01..X-13, P0-05/06, P1-01, P2-01/03, P4-01/02, P10-05, P11-02/04)
— independent of store launch; tracked in `docs/product/TRACKER.csv`.

---

## 5. Decisions needed from the owner

1. **Which surface ships first** (the rest follow): Android/Play, iOS, Windows, macOS, or Linux.
2. **macOS channel**: Developer ID + notarized DMG (recommended: the tray/PC-agent features break under
   the Mac App Store sandbox) vs Mac App Store.
3. **Linux scope**: a full Tauri desktop app for Linux distros, and/or the hub image as the Linux product.
4. **Screenshots**: authorise generating them via the cloud browser runner / emulators.

Owner answers land in this document and in `docs/product/TRACKER.csv`.
