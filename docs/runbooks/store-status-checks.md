# Runbook — Vatra store-status checks (no credentials)

A repeatable way to answer "did it go live yet?" for Vatra's store submissions **without any
console login**. The instrument is
[`scripts/ops/watch-vatra-submissions.mjs`](../../scripts/ops/watch-vatra-submissions.mjs); this
document is the human view of what it sees, what it cannot, and where to look when it is not enough.

## Run it

```powershell
# one pass, human output
node scripts/ops/watch-vatra-submissions.mjs
# or the npm script (same thing)
pnpm store:status

# machine output
pnpm store:status --json

# poll every 30 minutes, bounded to 2 hours
node scripts/ops/watch-vatra-submissions.mjs --watch 30 --duration 120
```

Exit code is **0** when every probe got an answer (a store listing that is not live yet counts as an
answer) and **1** only when a probe could not get any HTTP response at all (DNS/TCP/TLS/timeout).
Usage errors exit **2**.

## Automated checks (CI) — the `store-checks` workflow

[`.github/workflows/store-checks.yml`](../../.github/workflows/store-checks.yml) runs the three static
checks that used to exist only as manual commands, on every push to `main` and every PR that touches a
store/legal file (`store/listing/**`, `store/graphics/**`, `scripts/store-shots/**`,
`apps/android/store/**`, `apps/desktop/store/**`, `src/lib/legal/config.ts`, or any of the scripts),
plus `workflow_dispatch`. Pure Node, ~2 s, no network, no secret — so path filters keep it off
unrelated PRs.

| Gate                      | What it asserts                                                                                                                                                                   | Fails when                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Legal / store URLs**    | every store/legal URL names the ONE allowed base host (`scripts/ci/check-legal-urls.mjs`)                                                                                         | a finding names a host that is **neither** the allowed base **nor** the tracked product domain |
| **Form-factor assets**    | the graphics each form factor's listing **declares** (`screenshots`/`graphics` in `form-factors.json`) exist, are the right size and are unique                                   | a **declaring** factor has a missing, mis-sized or duplicate file                              |
| **App Store screenshots** | every committed `store/graphics/appstore/<slot>-<locale>.png` is at a size Apple accepts (`scripts/store-shots/check-committed.mjs`, sizes from `scripts/store-shots/stores.mjs`) | a committed shot is missing, mis-sized, or not a PNG                                           |

Both gates first run the scripts' own unit tests (`node --test …`), so a broken check is caught before it gates.

### Why the gates wrap the scripts instead of calling them raw

Each script exits **1** on a condition that is real today but **tracked and expected**, so calling it
raw would paint `main` red for a known state:

1. **14 known URL findings (legal gate).** The Microsoft store listings and `apps/desktop` (Partner
   Center + winget) name the product domain `https://vatra.dragoscatalin.ro` (`src/lib/legal/config.ts`
   `PRODUCT_DOMAIN`), which is **not deployed yet**, while the allowed base is the demo hub
   (`DEFAULT_PUBLIC_URL` = `https://vatra-demo-oouyuce4fq-lm.a.run.app`). **The owner is clearing this
   by deploying the product domain and flipping `DEFAULT_PUBLIC_URL`** (he chose the domain-first
   order). Until then the gate fails **only on NEW drift** — a finding on a host that is neither the
   base nor the product domain. The 14 known findings still print (each tagged `known`), so they stay
   visible. When the base is flipped, the demo-hub URLs in the Play/Apple listings become the
   "known" set instead — both hosts are on the allow-list, so the gate stays green either way.
2. **Phone screenshots (asset gate).** The repo's `store/graphics/phone-*.png` are raw 1440×3120
   device captures that fall outside Play's square/16:9 rule, so the **convention-glob** check reports
   `phone: 0/5 screenshots invalid`. The images Play actually accepted live in Play Console, not the
   repo. The gate therefore asserts only over what `form-factors.json` **declares** (today only `tv`,
   which is fully covered); the phone/wear convention globs stay **informational**, as they always were.

### Run a gate locally

```powershell
pnpm check:legal-urls     # the RAW gate: exits 1 with all 14 known findings (expected — see above)
pnpm test:ci-scripts      # both scripts' unit tests (node:test)
pnpm store:shots:check    # the committed App Store PNGs against the sizes the store accepts
pnpm store:status         # the Form factors + Form factor assets blocks (informational)
```

The CI verdicts are baseline-aware; to reproduce one exactly, copy the `run:` body of the matching
step from [`.github/workflows/store-checks.yml`](../../.github/workflows/store-checks.yml).

### What a red means

- **Legal gate red** → a store/legal URL names a host that is neither the allowed base nor the product
  domain. Fix it, or — if a second legitimate host is intended — that is a decision: the gate assumes
  exactly ONE base. The 14 `known` lines are **not** a failure.
- **Asset gate red** → a form factor whose `form-factors.json` entry declares `screenshots`/`graphics`
  is missing a declared file, has one the wrong size, or has a duplicate (identical MD5). Re-capture
  the graphic, or correct the declaration.
- **App Store shots red** → a committed `store/graphics/appstore/*.png` is missing, is not a PNG, or
  is at a size Apple refuses. Re-run `gh workflow run apple-screenshots.yml --ref main` and copy the
  fresh set over; never crop or resize one by hand (Apple reviews the shot as the app's UI).

### Known follow-up (one line in each script)

### The flags the workflow uses (2026-12-14)

Each CI step is ONE call to the real script — the earlier heredoc reimplementations are gone:

```
node scripts/ci/check-legal-urls.mjs --allow-hosts vatra.dragoscatalin.ro
node scripts/ops/watch-vatra-submissions.mjs --assets-only
node scripts/store-shots/check-committed.mjs
```

- `--allow-hosts <a,b>` marks a host **tolerated**: its findings are still printed (a bullet, not a
  cross) but they do not fail. It exists for one real drift — the Microsoft/winget listings name the
  product domain while the base is still the interim demo host, which the owner closes by publishing
  the domain. Any OTHER host still fails, and without the flag the toleration is off entirely.
- `--assets-only` runs the graphics check alone: no network, deterministic, exit 1 the moment a form
  factor that **declares** `screenshots`/`graphics` has a missing, mis-sized, duplicate or
  (Wear) alpha-carrying file. Both flags are unit-tested, including the tolerance split and the exit
  decision, so the CI behaviour is asserted rather than trusted.
- `store-shots/check-committed.mjs` takes no flags: it reads what is committed and compares it with
  the catalogue's accepted sizes. Apple takes **more than one** size per display class (a 6.9″ shot is
  1320 × 2868 **or** 1290 × 2796; the 13″ iPad 2064 × 2752 **or** 2048 × 2732; the watch 416 × 496,
  396 × 484 or 422 × 514), and which one a capture produces is a property of the simulator runtime —
  `accepts` in `stores.mjs` is what keeps a real capture from being reported as a gap.

## What it can see (public, no login)

| Target          | Source                                                           | "Live" means                                           | "Not live yet" means                     |
| --------------- | ---------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| **Google Play** | `play.google.com/store/apps/details?id=ro.vatra.home`            | HTTP 200 **and** the page carries the app name "Vatra" | HTTP 404, or a 200 page without the name |
| **Apple**       | `itunes.apple.com/lookup?bundleId=ro.vatra.home&country={us,ro}` | `resultCount > 0` (prints track name + version)        | `resultCount == 0`                       |
| **Legal URLs**  | a plain GET (redirects followed)                                 | the status codes printed (2xx)                         | a non-2xx status (reported as-is)        |

The legal probes are:

- `https://vatra-demo-oouyuce4fq-lm.a.run.app/privacy`
- `https://vatra-demo-oouyuce4fq-lm.a.run.app/legal`
- `https://vatra-demo-oouyuce4fq-lm.a.run.app/account/delete`
- `https://vatra.dragoscatalin.ro/privacy` (the product domain, once it is deployed)

Every legal URL is **probed twice**: a Cloud Run instance that has scaled to zero can answer the
**first** request with `503` and the second with `200`. Both statuses are printed so a genuine
outage (both non-2xx) is distinguishable from a cold start (first non-2xx, second 2xx).

## Form factors

Beyond the public store presence, the report carries a **form-factor readiness** block. Its facts
live in ONE committed file — [`apps/android/store/form-factors.json`](../../apps/android/store/form-factors.json) —
so the probe stays credential-free and there is a single place that records what is done and what
is blocked. Each key is a form factor with `{ status, artifact, versionCode, blocker }`:

```json
{
  "phone": {
    "status": "submitted",
    "artifact": "app-play-release.aab",
    "versionCode": 3
  },
  "wear": {
    "status": "published",
    "artifact": "wear-release.aab",
    "versionCode": 1000003,
    "blocker": "…"
  },
  "tv": {
    "status": "draft",
    "artifact": "tv-release.aab",
    "versionCode": 2000002,
    "blocker": "…"
  }
}
```

An item is shown as **PENDING** in the human output when it carries a non-empty `blocker`; a missing
`blocker` means the step is done. The same summary appears as a `formFactors` key in `--json`. If
the file is absent the report prints `unknown` for the block — a missing file is never an error.

**This file is hand-maintained, and it is the ONE place the pending blockers are written down**, so
**whoever completes a store step updates it in the same change**: set the new `status`, bump
`versionCode` when a fresh bundle is uploaded, and **delete the `blocker`** for that form factor
when it is unblocked.

The form-factor block is **informational only**: it never changes the exit code. Exit stays **1**
only when a legal URL cannot be reached at all, exactly as described above. (The CI `store-checks`
workflow runs a baseline-aware gate over this block's data — see **Automated checks (CI)**.)

## Form-factor assets (offline — no network)

The same run also proves, from files alone, that the **graphics each form factor's listing needs
exist in the repo and are usable**. It reads the assets declared in
[`apps/android/store/form-factors.json`](../../apps/android/store/form-factors.json) — the free-text
`screenshots` string for `tv` (e.g. `store/graphics/androidtv-{…}.png + store/graphics/tv-banner-1280x720.{en,ro}.png`),
or a `screenshots`/`graphics` array/object — and, for a factor with no declaration, falls back to the
convention glob (`store/graphics/phone-*.png`, `…/wear-*.png`, `…/androidtv-*.png` +
`…/tv-banner-1280x720.*.png`). For every file it reads the PNG `IHDR` (no image library) and checks
Play's rule for that slot, plus MD5 uniqueness within a group:

| Group                    | Rule                                       |
| ------------------------ | ------------------------------------------ |
| phone / Wear screenshots | square **or** 16:9, every side 320–3840 px |
| Android TV screenshots   | landscape 16:9, **≥ 1366×768**             |
| Android TV banner        | **exactly** 1280×720                       |

```powershell
node scripts/ops/watch-vatra-submissions.mjs        # the block prints after "Form factors"
pnpm store:status                                    # same thing
node scripts/ops/watch-vatra-submissions.mjs --json  # the same data as the formFactorAssets key
node scripts/ops/watch-vatra-submissions.mjs --assets-only   # ONLY that check: no network, exit 1 on any gap
```

The block prints one line per factor, `<id>: <ok>/<max(found, need)> <kind> [ + … ] <verdict>`, and
each bad file on a line of its own with its reason. The verdicts mean:

- **`OK`** — every required graphic is present, correctly sized and unique.
- **`missing`** — a group has fewer files than the listing requires (none at all, or short of the
  minimum); the parenthetical names the pattern that found nothing.
- **`invalid`** — files were found but at least one fails a rule (wrong dimensions, a duplicate, or
  not a PNG); each offender is listed with its exact reason.

This block is **informational only**, like the form-factor summary above: a `missing`/`invalid`
asset **never** changes the exit code. (The CI `store-checks` workflow turns it into a gate over the
assets a form factor **declares** — see **Automated checks (CI)**.)

## What it CANNOT see (needs the signed-in console)

The review/approval queue is behind authentication and has **no public API without credentials**:

- Play Console **review status** ("In review", "Approved", "Rejected") for the closed test and the
  production release.
- App Store Connect build processing, review and availability.
- Partner Center certification status.
- Whether a listing that IS public is the _new_ version (Play can serve a stale cached page for a
  short time after a release).

For those, log in to the console — the URLs are below.

## When to run it

- After submitting a Play production release or a closed-test build, to know when the **public**
  listing flips to live (usually within hours to a couple of days of approval).
- After an App Store Connect release, to know when the app appears in the iTunes lookup.
- After any change to the demo/product legal pages, to confirm they answer **before** pasting the URL
  into a store form (a store form rejects a URL that does not resolve).
- In `--watch` mode (`--watch 30 --duration 720`) on the day a release is expected to go live.

## Console URLs

### Google Play Console

- App dashboard — developer `5206135689750310170`, app `4972574016405698896`, package `ro.vatra.home`:
  `https://play.google.com/console/u/0/developers/5206135689750310170/app/4972574016405698896/app-dashboard`
- Review status / releases:
  `https://play.google.com/console/u/0/developers/5206135689750310170/app/4972574016405698896/tracks/4697173979135179214`
- All apps for the developer:
  `https://play.google.com/console/u/0/developers/5206135689750310170/app-list`

> The package on Play is **`ro.vatra.home`**: Play already had `ro.vatra.app`, so the Android app moved
> to `ro.vatra.home`. Apple kept `ro.vatra.app` for a while and could never register it (another
> account owns that App ID globally), so on 2026-12-14 iOS was aligned to `ro.vatra.home` too — both
> platforms now carry the same id, and the App IDs for iOS exist in the team (see
> `appstore-connect-record.md`). Public listing:
> `https://play.google.com/store/apps/details?id=ro.vatra.home`.

### App Store Connect (iOS / iPadOS / watchOS — bundle `ro.vatra.home`)

- Apps list: `https://appstoreconnect.apple.com/apps`
- My apps → Vatra → **App Store** tab (version + review status): open the app from the list above.
- TestFlight: `https://appstoreconnect.apple.com/apps` → Vatra → **TestFlight** tab.

> App Store Connect has no stable deep-link id you can paste blind — the app id is assigned when the
> owner creates the record. Open the apps list and select **Vatra**.

### Microsoft Partner Center (Windows desktop — product `ro.vatra.desktop`)

- Apps and games overview: `https://partner.microsoft.com/en-us/dashboard/apps-and-games`
- The specific product page follows the pattern
  `https://partner.microsoft.com/en-us/dashboard/products/<productId>/overview`, where `<productId>`
  is the Store product id assigned when the app name is reserved (owner-only; not in this repo).
- App name reservation / availability: `https://partner.microsoft.com/en-us/dashboard/apps-and-games/overview`

## Limitations to keep in mind

1. A Google Play **404 is normal** until the app is published the first time; it is not a fault. The
   script prints it as `NOT_LIVE`, which is not an error (exit stays 0).
2. A public page can be **cached**. If Play shows the listing but not the newest version, the console
   is the only source of truth.
3. The iTunes lookup covers the countries queried (`us`, `ro` here). An app available only in another
   country store will read `NOT_LIVE` for these two — widen `APPLE_COUNTRIES` if that matters.
4. The probes send a **desktop User-Agent** and no cookies; a consent wall or a bot challenge can
   change what a status means. If a status looks impossible, re-run once before trusting it.

## Related

- Publish readiness audit:
  [`docs/product/AUDIT-2026-12-13-publish-readiness.md`](../product/AUDIT-2026-12-13-publish-readiness.md)
- Store copy + graphics: [`store/README.md`](../../store/README.md)
- Legal drafts: [`docs/legal/`](../legal/)
