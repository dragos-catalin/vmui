# store/ — Vatra store listings & graphics

Everything needed to fill the store consoles for **Vatra** (product) whose technical ids
stay **`vmui`**: listing copy in EN + RO for Microsoft Store, Google Play, the App Store
(iOS) and the Mac App Store, plus the icon/feature/poster graphics, all generated from the
repo's own sources. The owner only authenticates and pastes these values into the consoles.

This directory fills the "Store asset matrix" (§3) of
[docs/product/AUDIT-2026-12-13-publish-readiness.md](../docs/product/AUDIT-2026-12-13-publish-readiness.md).

## Layout

```
store/
  listing/
    microsoft-store.en.json   microsoft-store.ro.json   # Partner Center (id ro.vatra.desktop)
    google-play.en.json       google-play.ro.json       # Play (package ro.vatra.home) + dataSafety
    apple-appstore.en.json    apple-appstore.ro.json    # App Store iOS (bundle ro.vatra.home)
    apple-macos.en.json       apple-macos.ro.json       # Mac App Store (bundle ro.vatra.desktop)
  graphics/
    play-icon-512.png                     # Google Play icon          512x512   PNG, no alpha
    play-feature-1024x500.en.png|.ro.png  # Google Play feature       1024x500  PNG, no alpha
    microsoft-logo-300.png                # Microsoft 1:1 logo        300x300   PNG, no alpha
    microsoft-poster-720x1080.en.png|.ro  # Microsoft 2:3 poster      720x1080  PNG, no alpha
    apple-icon-1024.png                   # App Store icon            1024x1024 PNG, no alpha
    appstore/iphone-6.9-{en,ro}.png       # App Store iPhone 6.9"     1320x2868 (captured in CI)
    appstore/ipad-13-{en,ro}.png          # App Store iPad 13"        2064x2752 (captured in CI)
    svg/*.svg                             # the same art as editable vector source
  scripts/
    check-limits.mjs           # the copy gate: parse + limit assertions, exits non-zero on overflow
    make-store-graphics.mjs    # renders graphics/ from brand/, no new dependencies
  README.md
```

## Commands

```powershell
# Gate the copy (every listing parses and is within its store's limits):
node store/scripts/check-limits.mjs

# (Re)generate the graphics from the brand sources:
node store/scripts/make-store-graphics.mjs
```

`make-store-graphics.mjs` renders the SVGs with the **already-installed** Playwright Chromium
(a dev dependency of this repo) and then strips the alpha channel with a tiny pure-Node PNG
encoder, because Play and Apple reject transparency. It self-checks every file it writes
(dimensions + `colourType=2`, i.e. RGB with no alpha). No package is added.

If Playwright's browser is missing it still writes the SVGs and prints the exact fallback
command, e.g.:

```powershell
pnpm exec playwright install chromium      # one-off; then re-run the generator
# or rasterise an SVG with a tool you already have:
rsvg-convert -w 1024 -h 1024 store/graphics/svg/apple-icon-1024.svg -o store/graphics/apple-icon-1024.png
```

## Source of truth per field

| Field(s)                                                                        | Authoritative source                                                                          |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Product name, tray features, system requirements, installer                     | [apps/desktop/store/partner-center.json](../apps/desktop/store/partner-center.json)           |
| Voice, naming rules ("Vatra", "home & machines"), tagline                       | [brand/BRAND.md](../brand/BRAND.md), [brand/brand.json](../brand/brand.json)                  |
| Privacy claims, data types, permissions, account deletion                       | [docs/legal/PRIVACY-APPS.md](../docs/legal/PRIVACY-APPS.md)                                   |
| Android permissions (camera, NFC, notifications, location, full-screen intent)  | `apps/android/*/src/main/AndroidManifest.xml`                                                 |
| iOS capabilities (camera, local network, location, NFC, widgets, Live Activity) | [apps/ios/project.yml](../apps/ios/project.yml)                                               |
| Store copy limits                                                               | `E:\gh\codai\scripts\ops\{ios/asc-listing.mjs, phone/play-listing.mjs}` LIMITS                |
| Graphics geometry (mark, colours, fonts)                                        | [brand/scripts/mark.mjs](../brand/scripts/mark.mjs) → `brand/dist/logo/*` (never edited here) |

Copy limits enforced by `check-limits.mjs`:

| Store             | Fields & limits                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------- |
| Microsoft Store   | shortDescription ≤ 200 · description ≤ 10000 · keywords ≤ 7 (≤ 30 each) · whatNew ≤ 1500 |
| Google Play       | title ≤ 30 · shortDescription ≤ 80 · fullDescription ≤ 4000                              |
| App Store / macOS | name ≤ 30 · subtitle ≤ 30 · promotionalText ≤ 170 · description ≤ 4000 · keywords ≤ 100  |

## App Store screenshots (`graphics/appstore/`)

These PNGs are captured by `.github/workflows/apple-screenshots.yml` running
[apps/ios/scripts/screenshots.sh](../apps/ios/scripts/screenshots.sh) on a hosted macOS runner, and
they are committed here because a GitHub artefact expires after 30 days while the upload to App Store
Connect can happen weeks later. Every slot is captured for both locales; a device whose simulator does
not come up in its bound is reported as skipped in the run and leaves its file out (the run says so,
it never ships a wrong-size file).

| File                     | Slot        | Size                          |
| ------------------------ | ----------- | ----------------------------- |
| `iphone-6.9-{en,ro}.png` | iPhone 6.9" | 1320×2868                     |
| `ipad-13-{en,ro}.png`    | iPad 13"    | 2064×2752                     |
| `watch-{en,ro}.png`      | Apple Watch | 416×496 (or 396×484 on 45 mm) |

They show the **demo house**, not the pairing screen: the workflow sets `VATRA_TRY_PAIRING=1` with the
demo credentials, and the script pairs each simulator through the app's own sign-in form
(`apps/ios/VatraUITests/PairWithDemo.swift`) before capturing. Pairing is REQUIRED in that mode — a run
that cannot pair fails instead of shipping pairing-screen shots as a success. The header reads the name
the hub advertises on `/api/discover`, which the demo sets with `VATRA_HUB_NAME` (see
`deploy/demo/README.md`), so it shows "Vatra Home" rather than the container's own "localhost".

The watch shot is a **different device**, not a crop: the workflow installs the watch app that ships
inside the iPhone bundle (`Vatra.app/Watch/VatraWatch.app`) on a watchOS simulator and screenshots it
there, and it shows the **demo house** too. The watch pairs through the phone with a tap nothing
headless can perform, so the script pairs it the way the sign-in form would — `POST /api/devices/pair`
as platform `vatra-watchos` — and passes the resulting token to the app as a launch argument, which the
watch app honours in Simulator builds only. When pairing is on and the token cannot be minted, the run
fails rather than shipping a join-a-home screenshot.

Re-capture: `gh workflow run apple-screenshots.yml --ref main`, then
`gh run download <id> --name vatra-appstore-screenshots --dir <tmp>` and copy the six files here. The
script prints every captured size, and asserts the watch app and the privacy manifest are inside the
bundle before the run can be called good. `node scripts/store-shots/check-committed.mjs` re-reads
these six files in CI and fails if one is at a size the App Store refuses.

**Uploading them.** `node scripts/ops/appstore-shots.mjs --list` shows the app, its version, the
per-locale localizations and the screenshot sets that already exist; `--upload` prints the plan and
`--upload --apply` does it (creates a missing set, uploads each PNG, commits it with its md5). No
console drag-and-drop. `store/graphics/appstore/shots.json` decides the order and records the caption
each shot is meant to carry — App Store Connect has **no caption field** for iOS screenshots, so that
text has to be drawn on the image itself; `node scripts/store-shots/order.mjs --check` keeps the
manifest honest. `scripts/store-shots/screen.mjs` judges each capture from its pixels and gives one of
three answers — `in-app`, `onboarding` (a capture that silently fell back to "Join a home"), or `blank`
(a flat screen taken before the app rendered) — and the capture run acts on them: a bad verdict deletes
the file and relaunches once with a longer wait, and a second bad verdict fails the run instead of
shipping it.

## External URLs

Every URL is a **real intended value**: the product domain is **`https://vatra.dragoscatalin.ro`**
(the value of `VATRA_CLOUD_DOMAIN`; see `docs/product/PLAN.md` — a dedicated product domain may
replace it before public launch, in which case **all** base URLs move together, one value).

> **Current state (2026-12-14).** `vatra.dragoscatalin.ro` still does **not** resolve (NXDOMAIN), so
> the _served_ base — `DEFAULT_PUBLIC_URL` in `src/lib/legal/config.ts`, the host the hub's legal
> pages and the Google Play / Apple listings use — is the **demo hub**
> `https://vatra-demo-oouyuce4fq-lm.a.run.app`. The Microsoft Store listing, the RO twin,
> `apps/desktop/store/partner-center.json` and the winget manifest still name the un-deployed
> product domain, so the gate `node scripts/ci/check-legal-urls.mjs` **FAILS** with 14 findings.
> Switch those files together (`scripts/ops/map-vatra-domain.ps1`) or deploy the domain — never
> hand-edit one listing.

- privacy: `https://vatra.dragoscatalin.ro/privacy`
- support: `https://vatra.dragoscatalin.ro/support`
- marketing: `https://vatra.dragoscatalin.ro`
- account deletion: `https://vatra.dragoscatalin.ro/account/delete`
- support e-mail: `support@dragoscatalin.ro` (privacy e-mail: `privacy@dragoscatalin.ro`)

**Interim host for the Apple listings.** Because `vatra.dragoscatalin.ro` is not deployed yet, the
four `apple-*.json` files point at the **live demo hub** (`https://vatra-demo-oouyuce4fq-lm.a.run.app`):
`/privacy` and `/legal` answer **200** (verified 2026-12-13), the intended `/support` page answers 307
until the next demo-hub deploy, and the optional Marketing URL is left blank. Move every Apple URL to
`vatra.dragoscatalin.ro` — together with the other stores — once the domain is live. Details, the
current Apple limits with sources, screenshot sizes and the submission procedure:
`docs/runbooks/appstore-connect-submission.md`.

## Owner TODOs

Genuinely owner-only items are collected in each file's `_ownerActions` array and start with
`TODO(owner):` — reserving the app name, the Authenticode / Developer ID certificates, the Play
and App Store Connect accounts + keystores, the Data safety form, the hosted legal pages, and
confirming the mailboxes exist. Nothing else is a placeholder: the copy is ready to paste.

## Editing

- The graphics come from the **brand** package. To change the mark, colours or fonts, edit
  `brand/scripts/*.mjs`, run the brand exporters, then re-run `make-store-graphics.mjs`. Never
  hand-edit `graphics/svg/*` or the PNGs.
- After any copy edit, run `check-limits.mjs` (it fails the build if a field overflows).
- Romanian must keep correct diacritics (ă â î ș ț, comma-below) and use second-person singular.
