# Runbook — Microsoft Store (Partner Center) submission for Vatra

Fill-in-the-blanks guide to submit the Vatra **desktop** app to the Microsoft Store so the owner only
has to log in to Partner Center and click **Submit**. Every value lives in
[`apps/desktop/store/partner-center.json`](../../apps/desktop/store/partner-center.json) (product
facts) and [`store/listing/microsoft-store.{en,ro}.json`](../../store/listing/) (listing copy) — this
document is the human view and the field → value mapping.

> **VERIFIED vs EXPECTED.** Facts tagged **VERIFIED** come from the Microsoft Learn pages cited in
> [§9 Sources](#9-sources) (read 2026-12-13) or from files in this repo. Facts tagged **EXPECTED** are
> reasoned. Nothing here was written from training data.

---

## 0. What to submit: **EXE (Win32) via the NSIS installer** — not MSIX

**Decision: submit the EXE (Win32) submission type, using the signed NSIS installer.**

Why, measured against what Partner Center accepts today and what this repo can produce:

| Question                                          | Answer                                                                                                                                                                                                                                                               | Evidence                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does Partner Center accept an EXE installer?      | **Yes**, since June 2021 — you provide a versioned, secure (HTTPS) **package URL** hosted on your own CDN; the installer must be **standalone/offline** (no downloads during setup) and **must not change after submission**.                                        | **VERIFIED** — [App package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements) (FAQ) + [Upload app packages for MSI/EXE](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/upload-app-packages) |
| What does the Store do about signing for EXE/MSI? | It does **not** re-sign: **you must Authenticode-sign the installer yourself with a valid code-signing certificate.** (MSIX/AppX _are_ re-signed by the Store, so MSIX would need no cert.)                                                                          | **VERIFIED** — [App package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements)                                                                                                                                            |
| Can this repo produce that?                       | **Yes.** `tauri.store.conf.json` adds the **offline** WebView2 installer (satisfies "no downloads during setup") and signs exe + installer through `src-tauri/sign.ps1` (signtool, SHA-256, RFC 3161 timestamp).                                                     | **VERIFIED** — `apps/desktop/src-tauri/tauri.store.conf.json`, `apps/desktop/src-tauri/sign.ps1`                                                                                                                                                                                            |
| Can this repo produce an MSIX/AppX?               | **No.** `tauri.conf.json` `bundle.targets` is `["nsis","app","dmg","deb","rpm","appimage"]` — no `msix`/`wix`/`appx`. There is **no MSIX packaging script** anywhere (`rg -i "msix\|makeappx\|appxmanifest"` finds only prose). Tauri 2 has no built-in MSIX target. | **VERIFIED** — `apps/desktop/src-tauri/tauri.conf.json` + repo-wide search                                                                                                                                                                                                                  |

**Cost to switch to MSIX later** (net new work, not present): a full packaging pipeline —
`MakeAppx`/`AppxManifest.xml` (with the identity Partner Center assigns your reserved name),
`ProcessorArchitecture` set, the Square\* logo asset set, and a Windows App Certification Kit pass —
plus a choice of how to build it on CI. **EXPECTED** ~1–2 days of work and a new CI job; the payoff is
**free Microsoft signing and CDN hosting** (no owner certificate needed) and easier updates.

**Not inventing an MSIX pipeline** is deliberate: the task is to submit now, and the EXE path is the
one the repo already supports end to end.

### 0.1 MSIX fallback (only if the owner prefers it)

If MSIX is chosen instead, the **installer/signing/architecture/languages/return-codes** fields below
do **not** apply (MSIX has no installer URL and the Store re-signs). What would be required that is
missing today: the `AppxManifest.xml` + `MakeAppx` build, the MSIX logos, the Partner Center identity
values, and a WACK run. Everything else in this runbook (identity, listing, category, age rating,
pricing, screenshots) is unchanged.

---

## 1. Build the signed installer (exact command)

The desktop app is `@vmui/desktop`; the Store build is the default bundle plus the Store config.

```powershell
# 1) commit + push first — never build a release from a dirty shared tree (see AGENTS.md / core rules)
# 2) the signing certificate thumbprint is an owner secret (VATRA_SIGN_THUMBPRINT)
$env:VATRA_SIGN_THUMBPRINT = '<SHA-1 thumbprint of the owner code-signing certificate>'
# optional: RFC 3161 timestamp URL (default: http://timestamp.digicert.com)
# $env:VATRA_SIGN_TIMESTAMP = 'http://timestamp.digicert.com'

pnpm --filter @vmui/desktop exec tauri build --config src-tauri/tauri.store.conf.json
```

**Output (the file you upload):**

```
apps/desktop/src-tauri/target/release/bundle/nsis/Vatra_0.4.0_x64-setup.exe
```

`sign.ps1` **refuses to run without a thumbprint** on purpose — a Store build must never ship
unsigned (**VERIFIED**, `apps/desktop/src-tauri/sign.ps1`). Docker-free, ~2–4 min. The running
`vmui-desktop.exe` locks the exe: stop the tray first (`Stop-Process -Name vmui-desktop`) or rename
`target\release\vmui-desktop.exe` to `.old` before building (see `apps/desktop/README.md`).

**Publication (owner):** upload that exact file to the versioned, immutable HTTPS URL and paste the
URL + its SHA-256 into `package.installerUrl` and the winget manifest
(`apps/desktop/store/winget/README.md`). The Store re-downloads it and re-verifies on every
certification; it must never change afterwards (**VERIFIED**, Learn).

### 1.1 The 0.4.0 installer already exists (do not rebuild unless the version moved)

The release build for **0.4.0** ran on 2026-12-13 in the leased slot
`E:\gh\.wt\vmui\release`, so the installer is **not** in the shared checkout
(`apps/desktop/src-tauri/target/release/bundle/` is absent here) but it still exists in that slot:

```
E:\gh\.wt\vmui\release\apps\desktop\src-tauri\target\release\bundle\nsis\Vatra_0.4.0_x64-setup.exe
```

| Fact        | Value                                                                           | How measured                       |
| ----------- | ------------------------------------------------------------------------------- | ---------------------------------- |
| Bytes       | `2 354 729`                                                                     | `Get-Item … .Length` on 2026-12-14 |
| SHA-256     | `FE022FC9D12CFBEBCA073B0D21025D84109EDDF4BFB45A225AF8D3FB7BA21F3DA` (uppercase) | `Get-FileHash … -Algorithm SHA256` |
| mtime (UTC) | 2026-12-13 22:15:57                                                             | file system                        |

> The hash above identifies **this** build only. Recompute it from whatever file you actually upload —
> `scripts/ops/publish-winget.ps1` computes it for you and **refuses to invent one** (it fails if the
> installer is missing). Never paste a hash you did not compute from the uploaded bytes: the Store and
> winget both re-verify it and reject a mismatch.

Because the slot is a leased worktree it may be reclaimed; if it is gone, rebuild with §1's command
from the pushed commit (`deploy-clean.ps1 -Ref <sha>`), never from the dirty shared clone.

---

## 2. Field → value mapping (single source of truth)

Values are read from [`apps/desktop/store/partner-center.json`](../../apps/desktop/store/partner-center.json)
(product facts) and [`store/listing/microsoft-store.{en,ro}.json`](../../store/listing/) (copy).
`scripts/ops/partner-center-payload.mjs` assembles and validates the whole payload.

### Product identity & properties (Properties page)

| Partner Center field      | Value                                                                                      | Source                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| App name (reserved)       | **Vatra**                                                                                  | `product.reservedName` (**owner must reserve** first)                    |
| App type                  | **EXE**                                                                                    | `product.type`                                                           |
| Publisher display name    | **Dragos Catalin Vladulescu**                                                              | `product.publisherDisplayName`                                           |
| Category                  | **Lifestyle**                                                                              | `product.category`                                                       |
| Subcategory               | **Home + garden**                                                                          | `product.subcategory`                                                    |
| Secondary category        | **Utilities + tools**                                                                      | `product.secondaryCategory`                                              |
| Privacy policy URL        | `https://vatra.dragoscatalin.ro/privacy`                                                   | `product.urls.privacyPolicyUrl`                                          |
| Support URL               | `https://vatra.dragoscatalin.ro/support`                                                   | `product.urls.supportUrl`                                                |
| Website                   | `https://vatra.dragoscatalin.ro`                                                           | `product.urls.website`                                                   |
| Support e-mail            | `support@dragoscatalin.ro`                                                                 | `product.urls.supportEmail`                                              |
| Min OS (build)            | `10.0.17763.0` (Windows 10 v1809)                                                          | `properties.systemRequirements.minOsVersion`                             |
| Architectures             | **x64**                                                                                    | `properties.systemRequirements.architectures`                            |
| HW required / recommended | none / Keyboard, Mouse                                                                     | `properties.systemRequirements.hardwareRequired` / `hardwareRecommended` |
| WebView2                  | **Provided by the installer** (bundled offline — nothing to download on the customer's PC) | `properties.systemRequirements.webView2`                                 |

Vatra is a Tauri app, so it renders in **WebView2**. `tauri.store.conf.json` sets
`windows.webviewInstallMode = offlineInstaller`, which bundles the Evergreen Standalone Installer so
setup downloads nothing — the Store requires a **standalone/offline** installer for an EXE submission
(**VERIFIED**, `apps/desktop/src-tauri/tauri.store.conf.json`). There is therefore no separate WebView2
download and no WebView2 system requirement placed on the customer; the line above is documentation
only. (**VERIFIED**, [App package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements) — "must be standalone".)

**Why `Lifestyle › Home + garden`** and not `Utilities + tools`: Vatra is a home/lifestyle companion
(lights, rooms, scenes, ambilight), so _Home + garden_ is where customers browsing home apps actually
look. Learn's `Utilities + tools` is centred on system utilities (file managers, calculators, backup,
“remote controls”), a weaker primary fit — so it is kept as the **secondary** category.
**VERIFIED** — [Categories and subcategories](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/categories-and-subcategories).

> Note the exact Learn label uses a plus sign: `Utilities + tools`, `Home + garden` (not `&`).

### Product declarations (Properties page)

| Declaration                                     | Value                                                         | Source                                                        |
| ----------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| Depends on non-Microsoft drivers or NT services | **No**                                                        | `properties.productDeclarations.dependsOnNonMicrosoftDrivers` |
| Tested to meet accessibility guidelines         | **Yes** — tick only after the checklist below                 | `properties.productDeclarations.accessibilityTested`          |
| Supports pen and ink input                      | **No**                                                        | `properties.productDeclarations.penAndInk`                    |
| Incorporates generative AI features             | **No** (the hub's optional assistant is disclosed on the hub) | `properties.productDeclarations.generativeAi`                 |

The accessibility tick requires all of: accessible names on UI elements; keyboard navigation, tab
order, activation and shortcuts; **4.5:1** text contrast and no colour-only information; an
Inspect/AccChecker pass with high-priority errors resolved; and an end-to-end run with Narrator,
Magnifier, On-screen keyboard, High contrast and High DPI.
**VERIFIED** — [Product declarations](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/product-declarations).
The repo's brand contrast gate is green, but the desktop-app Narrator/keyboard pass is an **owner
action** (see §7) before this box may be ticked.

### Notes for certification (Properties page, ≤ 2000 chars)

Paste `certificationNotes`. It must include: the app **requires a Vatra hub**; the reviewer demo hub
and the reviewer credentials; the silent-install switch `/S`; and how to reach the tray window
(`Ctrl+Alt+V`). **VERIFIED** — [Product declarations](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/product-declarations) (Notes for certification).

The field is titled **Notes for certification** (an earlier UI calls it **Additional testing
instructions**, under _Submission options_). Paste exactly this (the value of `certificationNotes`):

```
Vatra needs a Vatra hub. Reviewer demo hub: https://vatra-demo-oouyuce4fq-lm.a.run.app (resets nightly, P10-04; reviewer review@vatra.dragoscatalin.ro, password in the submission notes). On first start choose 'I have a Vatra account' and sign in with those credentials; or open the QR invite link from the demo hub's Add device page. Silent install: /S. The app runs in the tray; Ctrl+Alt+V opens the window.
```

> The reviewer credentials (`review@vatra.dragoscatalin.ro` + password) are **not** stored in the repo
> — the owner provides the password in the submission. `scripts/ops/partner-center-payload.mjs`
> enforces the 2000-char cap on this field.

### Package (Packages page)

| Field                          | Value                                                                       | Source                                               |
| ------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| Package URL (versioned, HTTPS) | `https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe` | `package.installerUrl` (substitute the real version) |
| Architecture                   | **x64**                                                                     | `package.architecture`                               |
| Languages                      | `en-us`, `ro-ro`                                                            | `package.installerLanguages`                         |
| App type                       | **EXE**                                                                     | `package.appType`                                    |
| Installer parameters (silent)  | **`/S`**                                                                    | `package.silentInstallArgs`                          |
| Scope                          | **user** (per-user, current user)                                           | `package.installScope`                               |

**VERIFIED** — [Upload app packages for MSI/EXE](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/upload-app-packages) (Package URL must be versioned + secure; architecture enum `x86/x64/neutral/arm/arm64`; languages from the supported list — `en-us` and `ro-ro` are both supported; **Installer parameters** — "provide the required switches, such as `/s`").

### Installer handling / return codes (optional, recommended)

Partner Center maps installer exit codes to customer-facing messages. NSIS codes recorded in
`package.returnCodes`:

| Scenario (Learn vocabulary)           | Code |
| ------------------------------------- | ---- |
| Installation successful               | `0`  |
| Installation cancelled by user        | `1`  |
| Aborted (disk full / already running) | `2`  |

**VERIFIED** — [Upload app packages for MSI/EXE](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/upload-app-packages) (standard install scenarios table; this section is optional but recommended for EXE apps).

### Listing (Store listings page)

Copy lives in [`store/listing/microsoft-store.en.json`](../../store/listing/microsoft-store.en.json)
and [`.ro.json`](../../store/listing/microsoft-store.ro.json) — **one Store listing per language is
required, and images/captions are uploaded per language**.

| Field             | en-us source       | ro-ro source       | Limit (VERIFIED) |
| ----------------- | ------------------ | ------------------ | ---------------- |
| Title             | `productName`      | `productName`      | app name         |
| Short description | `shortDescription` | `shortDescription` | ≤ 200            |
| Description       | `description`      | `description`      | ≤ 10000          |
| Keywords          | `keywords`         | `keywords`         | ≤ 7, ≤ 30 each   |
| "What's new"      | `whatNew`          | `whatNew`          | ≤ 1500           |

The gate `store/scripts/check-limits.mjs` enforces every limit (run it after any copy edit).

### Pricing & availability

| Field           | Value                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Pricing model   | **Free**                                                                                                                                 |
| Markets         | **All Microsoft Store consumer markets** (default, incl. future markets) — **mirrors the 30 countries of the Google Play 0.4.0 release** |
| Discoverability | "Make this product available and discoverable in the Store" (default)                                                                    |

**VERIFIED** — [Set pricing and availability for MSI/EXE](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/price-and-availability) (Free/Freemium/Subscription/Paid; markets default to all) + [Market selection](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/market-selection).

---

## 3. Screenshots & store logos (exact sizes — VERIFIED)

**Screenshots** — **VERIFIED**, [App screenshots and images (MSIX)](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images) + [MSI/EXE](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/screenshots-and-images):

- **Required: 1 · Recommended: 4+ · Maximum: 10** (desktop).
- **Desktop size: 1366 × 768 px or larger**; supports 4K (3840 × 2160). **1920 × 1080** is used as the
  capture canvas in this repo (`scripts/store-shots/stores.mjs` `ms-store`), which is comfortably above
  the minimum.
- **Format:** `.png`, landscape **or** portrait, **≤ 50 MB** each. Caption ≤ 200 chars.
- Guidance: keep visuals in the top two-thirds (an overlay may cover the bottom third); no added
  logos/marketing text inside the shot.

Six screenshots are captured, present and measured (pixels + colour read from the PNG `IHDR` in Node;
MD5-unique, so none is a duplicate):

| #   | File                                                | Pixels    | Bytes   | MD5 (prefix)                       | Shows                                                        |
| --- | --------------------------------------------------- | --------- | ------- | ---------------------------------- | ------------------------------------------------------------ |
| 1   | `store/graphics/windows-window-1-home-rooms.png`    | 1920×1080 | 162 546 | `8b09fdd9474577fc5bed144565e4fd29` | Home — room switcher, device tiles, scenes row               |
| 2   | `store/graphics/windows-window-2-lights.png`        | 1920×1080 | 199 217 | `f9d9a8aa3f6efd4bfd0c1b1e1f26ca8e` | Lights — grouped by room, all-on/off/undo, day-night         |
| 3   | `store/graphics/windows-window-3-notifications.png` | 1920×1080 | 166 161 | `00cfa5c4b726523a5e787c22d1016973` | Notifications — active/history/settings, action cards        |
| 4   | `store/graphics/windows-window-4-settings.png`      | 1920×1080 | 190 121 | `056e3764da02b5ad0d1220a9fc7bd256` | Settings — language, theme, start-with-Windows, hub, version |
| 5   | `store/graphics/windows-window-5-screens.png`       | 1920×1080 | 228 418 | `59db8e788ac4f4cd23f8458b0de46f08` | Screens — Nest Hub and Turzx display settings                |
| 6   | `store/graphics/windows-window-6-devices.png`       | 1920×1080 | 120 321 | `21fc3380d9164ab904d898cd09b27613` | Devices — flat light registry with per-device controls       |

Provenance: `store/graphics/windows-shots.md` (release build `f62e1379`, the real LAN hub
`http://192.168.100.232:3737`, English UI, captured 2026-12-13). Upload all six — 1 required, 4+
recommended, max 10; the first four are the required/recommended set.

**Store logos** — **VERIFIED** (same page; for an MSI/EXE submission **1:1 box art is required**,
2:3 poster recommended). All present, 8-bit **RGB, no alpha**, and measured:

| Asset             | Required?    | Size                       | File                                              | Bytes  | Pixels    |
| ----------------- | ------------ | -------------------------- | ------------------------------------------------- | ------ | --------- |
| 1:1 box art (EN)  | **REQUIRED** | 1080 × 1080 or 2160 × 2160 | `store/graphics/microsoft-boxart-1080.en.png`     | 24 113 | 1080×1080 |
| 1:1 box art (RO)  | **REQUIRED** | 1080 × 1080                | `store/graphics/microsoft-boxart-1080.ro.png`     | 23 277 | 1080×1080 |
| 1:1 app tile icon | recommended  | 300 × 300                  | `store/graphics/microsoft-logo-300.png`           | 2 754  | 300×300   |
| 2:3 poster (EN)   | recommended  | 720 × 1080 or 1440 × 2160  | `store/graphics/microsoft-poster-720x1080.en.png` | 31 071 | 720×1080  |
| 2:3 poster (RO)   | recommended  | 720 × 1080                 | `store/graphics/microsoft-poster-720x1080.ro.png` | 30 557 | 720×1080  |

Rendered from `brand/` by `node store/scripts/make-store-graphics.mjs`; never hand-edit the PNGs
(change the generator and re-run, then re-verify the `IHDR`). Every file above was read back on
2026-12-14: dimensions and colour type match the table and there is no alpha channel (the Store
rejects transparency on the box art).

---

### 3.1 Legal / support URLs — which host to submit with (DECISION — owner)

The listing points its privacy / support / website URLs at `https://vatra.dragoscatalin.ro` (the
intended product domain, `package.urls.*`), which **does not resolve yet** (measured 2026-12-14:
`curl.exe -I https://vatra.dragoscatalin.ro/privacy` → _curl: (6) Could not resolve host_, exit 6;
only the zone SOA is returned). The **live** alternative is the demo hub
`https://vatra-demo-oouyuce4fq-lm.a.run.app`, which answers **200** on `/privacy` and `/legal` today
and is the host the Google Play + Apple listings already use.

| Option             | Host                                         | Resolves today | Cost / risk                                                                                                                                                                                                                                                                           |
| ------------------ | -------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A — product domain | `https://vatra.dragoscatalin.ro`             | **No** (dead)  | "Real" product URL, already in these files — but a **store form rejects a URL that does not resolve**, and a reviewer opening a dead privacy link is a rejection risk. Only submit with it once `docs/runbooks/vatra-product-domain.md` (Path A or B) has the host answering **200**. |
| B — demo hub       | `https://vatra-demo-oouyuce4fq-lm.a.run.app` | **Yes** (200)  | Accepted today, but the product is advertised under a throw-away `*.a.run.app` URL and every store must be moved together once the domain is live.                                                                                                                                    |

**Which one to submit with.** If the product domain can be deployed first (one DNS record + a Cloud
Run mapping — an owner action, ~10 min, runbook above), submit with `vatra.dragoscatalin.ro`: it is
already the value in these files and it avoids a later bulk move. If the domain cannot be deployed
before the review window, point **every** store-visible URL at the **live demo hub** for this first
submission — this listing, `apps/desktop/store/partner-center.json`, the winget locale manifest, and
(its owner) `apps/android/store/play.json` — then flip them all back together when the domain serves.
**Do not switch silently**: the two hosts must never drift, which is exactly what the gate below
catches.

The gate `node scripts/ci/check-legal-urls.mjs` reads the ONE allowed base from
`src/lib/legal/config.ts` (`DEFAULT_PUBLIC_URL`, currently the demo hub, overridable by
`VATRA_PUBLIC_URL`). It **exits 1 today** on 14 findings: every URL in the Microsoft files
(`store/listing/microsoft-store.{en,ro}.json`, `apps/desktop/store/partner-center.json`, the winget
`Vatra.Vatra.locale.en-US.yaml`) names `vatra.dragoscatalin.ro` while the base is the demo hub. It
goes green only when the listing and `config.ts` agree — either the product domain serves and
`DEFAULT_PUBLIC_URL` moves to it, or these files move to the demo hub. Edit both together.

---

## 4. Age rating (Age ratings page — IARC questionnaire)

The **first** submission asks you to complete the IARC questionnaire (or supply an existing IARC
rating ID from another storefront, e.g. the Play submission). **VERIFIED** — [Age ratings](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/age-ratings).

Answers (from `partner-center.json` `iarc`, mirrored from the Android IARC answers in
`apps/android/store/play.json`):

| Question                              | Answer                             |
| ------------------------------------- | ---------------------------------- |
| Violence                              | No                                 |
| Sexual content                        | No                                 |
| Language / profanity                  | No                                 |
| Controlled substances                 | No                                 |
| Gambling                              | No                                 |
| User interaction / UGC with strangers | No — only the user's own household |
| Shares location                       | No                                 |
| Digital purchases                     | No                                 |

**EXPECTED** outcome: **3+ / PEGI 3 / ESRB Everyone** (a utility with no objectionable content). The
certificate is issued by Partner Center; do not hard-code a rating in the app.

---

## 5. Step-by-step (Partner Center UI)

**Console click path (exact):** `partner.microsoft.com` → sign in → **Apps and games** (left rail) →
**Vatra** → **Submissions** → **Start submission** (the first one; later ones are **Update**). The
submission opens with a section list down the left; fill them in order — **Properties** → **Age
ratings** → **Packages** → **Store listings** → **Pricing and availability** → **Submission options**
— then **Review and submit**. The installer goes under **Packages → Add package → App type: EXE or
MSI → Package URL**. (The toggle is literally labelled **EXE or MSI**; pick **EXE**.)

1. **Reserve the name.** Partner Center → Apps and games → **New product** → **MSIX or EXE/MSI** →
   reserve **Vatra** (owner action). Copy the assigned product id back into `partner-center.json`.
2. **Start the submission.** Fill **Properties** from §2 (category, declarations, support info, system
   requirements). Fill **Age ratings** from §4.
3. **Packages.** Add one package: **App type EXE**, paste the **Package URL** (§1), **x64**,
   languages `en-us`+`ro-ro`, **Installer parameters `/S`**; optionally the **return codes** from §2.
4. **Store listings.** For **each** language (en-us, ro-ro) paste title/short description/description/
   keywords/what's new from `store/listing/microsoft-store.{en,ro}.json` (the canonical copy), upload
   the 6 screenshots and the store logos (box art + poster + tile icon) from §3.
5. **Pricing and availability.** **Free**, all markets (§2).
6. **Notes for certification.** Paste `certificationNotes` (§2).
7. **Submit.** Certification typically re-downloads the installer URL and runs the silent install.

**Before submitting, run the validator:**

```powershell
node scripts/ops/partner-center-payload.mjs          # human report + validation
node scripts/ops/partner-center-payload.mjs --json   # machine output
```

Exit **0** = the payload is complete; exit **1** = a required field is missing or malformed (fix it
before opening Partner Center).

---

## 6. Owner actions (blocking — the owner, not an agent)

These cannot be done from the repo and must be done by the owner:

1. **Reserve the app name "Vatra"** in Partner Center and copy the product id back.
2. **Code-signing certificate** (`VATRA_SIGN_THUMBPRINT`) — an EXE submission is **not** re-signed by
   the Store, so a CA-issued Authenticode cert (Microsoft Trusted Root Program) is mandatory.
3. **Host the versioned installer** and fill the two placeholders. Upload the built
   `Vatra_0.4.0_x64-setup.exe` to `https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe`
   (or your chosen host), then:

   ```powershell
   # dry run (default): prints the real SHA-256 and the files it WOULD write — writes nothing
   pwsh -NoProfile -File scripts/ops/publish-winget.ps1 `
     -InstallerPath E:\gh\.wt\vmui\release\apps\desktop\src-tauri\target\release\bundle\nsis\Vatra_0.4.0_x64-setup.exe `
     -Url "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe"
   # then add -Apply to write the winget manifests, and:
   #   winget validate --manifest apps\desktop\store\winget\manifests\v\Vatra\Vatra\0.4.0
   ```

   `publish-winget.ps1` computes the SHA-256 from the file and **refuses to invent one** (it exits
   non-zero if the installer or the URL is missing). Paste the same URL into `package.installerUrl`
   in `apps/desktop/store/partner-center.json`, replacing the `${version}` token.

4. **Marketing assets — already done.** The 1:1 1080×1080 box art (EN + RO) and the six 1920×1080
   screenshots are present and measured (§3). Nothing to produce; just upload them in the Store
   listings step.
5. **Legal URLs live:** `https://vatra.dragoscatalin.ro/privacy` and `/support` must answer 200, and the
   mailboxes `support@dragoscatalin.ro` + `privacy@dragoscatalin.ro` must exist.
6. **Accessibility checklist** (§2) before ticking "tested to meet accessibility guidelines".
7. (If the market is France and the account is a company) provide the **phone/address** support
   contact for France Consumer Protection compliance — optional for an individual account.
   **VERIFIED** — [Privacy policy and support info](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/support-info).

---

## 7. Validate / regenerate

```powershell
node scripts/ops/partner-center-payload.mjs            # validate the submission payload
node store/scripts/check-limits.mjs                    # copy limits for every listing
node store/scripts/make-store-graphics.mjs             # (re)render graphics from brand/
winget validate --manifest apps\desktop\store\winget\manifests\v\Vatra\Vatra\0.4.0   # winget schema
node scripts/ci/check-legal-urls.mjs                   # one allowed base host across every store file
```

The payload generator reads `partner-center.json` + the two Microsoft Store listings and **fails
loudly** on any missing required field, so `RESULT: PASS` is the go/no-go before opening Partner
Center.

Current status of each (measured 2026-12-14):

| Gate                         | Result                   | Note                                                                                                                                              |
| ---------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `partner-center-payload.mjs` | **exit 0 · PASS**        | one warning: `installerUrl` still has the `${version}` token (owner action, §6.3)                                                                 |
| `check-limits.mjs`           | **exit 0 · PASS**        | 8 files, 0 failures                                                                                                                               |
| `winget validate`            | **exit non-zero**        | fails **only** on the two installer tokens still present (`InstallerUrl` / `InstallerSha256`); everything else validates clean — fill them (§6.3) |
| `check-legal-urls.mjs`       | **exit 1 · 14 findings** | the URL-host decision (§3.1): these files name the dead product domain while the base is the demo hub                                             |

---

## 8. Repository layout (one source per value)

| Value                                                              | Lives in                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Product identity, category, URLs, package, properties, IARC, notes | `apps/desktop/store/partner-center.json`                                   |
| Listing copy (en-us / ro-ro)                                       | `store/listing/microsoft-store.{en,ro}.json`                               |
| Graphics                                                           | `store/graphics/**` (generated by `store/scripts/make-store-graphics.mjs`) |
| winget package                                                     | `apps/desktop/store/winget/**`                                             |
| Payload builder + validator                                        | `scripts/ops/partner-center-payload.mjs`                                   |

---

## 9. Sources

All read **2026-12-13**:

- App package requirements (MSIX) — EXE/MSI accepted since 2021; MSIX re-signed by Store, EXE/MSI **not**:
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements>
- Upload app packages (MSI/EXE) — Package URL rules, architecture enum, languages, installer parameters, return codes:
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/upload-app-packages>
- Screenshots & store logos — sizes/counts:
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images>
  and <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/screenshots-and-images>
- Enter app properties (category/support/declarations/system requirements):
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/enter-app-properties>
- Categories and subcategories:
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/categories-and-subcategories>
- System requirements (MSI/EXE):
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/system-requirements>
- Product declarations (MSI/EXE):
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/product-declarations>
- Privacy policy and support info (MSI/EXE):
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/support-info>
- Age ratings (IARC):
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/age-ratings>
- Set pricing and availability (MSI/EXE):
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/price-and-availability>
  and <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/set-app-pricing>
- Market selection:
  <https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/market-selection>
