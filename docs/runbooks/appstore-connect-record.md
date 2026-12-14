# App Store Connect — creating the Vatra record (one screen, copy-paste)

Everything here is prepared and verified; the only thing left is a human clicking through the ASC web
UI, because App Store Connect has **no API to create an app record**. Measured 2026-12-14:
`GET /v1/apps?filter[bundleId]=ro.vatra.home` answers `total: 0` while the same account holds eight
other apps, and the API key itself is valid (`apple-asc.mjs whoami` → `http: 200`, key
`H7M88F6NNP`, team `S6D533QSV2`).

## Already done for you (do not repeat)

| Thing                              | State                                                                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The four Actions secrets           | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `ASC_TEAM_ID` are set on the repo                                                                              |
| The app builds on a Mac            | `release-apps.yml` → `component: ios`, `dry_run: true` is **green** (run `49203670600`)                                                                     |
| Screenshots exist for both locales | committed in `store/graphics/appstore/` (1320×2868 iPhone, 2064×2752 iPad, 416×496 Apple Watch; en+ro), captured by `apple-screenshots.yml`                 |
| Screenshots can be uploaded by API | `node scripts/ops/appstore-shots.mjs --upload --apply` — no console drag-and-drop; needs the app record to exist first (see §9.0 of the submission runbook) |
| Listing copy, EN + RO              | `store/listing/apple-appstore.{en,ro}.json`, 34 fields, key-for-key identical, gated by `store/scripts/check-limits.mjs` (8 files, 0 failures)              |
| Legal URLs answer 200              | `/privacy`, `/legal`, `/account/delete` on the demo host, re-verified 2026-12-13                                                                            |
| The App IDs, in the Apple team     | all five registered + capabilities enabled — table below                                                                                                    |

## Why the bundle id is `ro.vatra.home`

The iOS project carried `ro.vatra.app` until 2026-12-14, but that App ID **cannot be registered**: the
App ID namespace is global across developer accounts, and `POST /v1/bundleIds` for it answers
`HTTP 409 An App ID with Identifier 'ro.vatra.app' is not available` while it is absent from this
team's 38 bundle ids. The Android app had already hit the same wall on Google Play and uses
`ro.vatra.home` (`apps/android/app/build.gradle.kts` says so in a comment), so iOS was aligned to that
id rather than inventing a third identity. Registered 2026-12-14 with the App Store Connect API
(`scripts` beside `.copilot-tmp/asc-register.mjs`), each one verified by reading its capabilities back:

| Identifier                          | Apple id   | Capabilities                       |
| ----------------------------------- | ---------- | ---------------------------------- |
| `ro.vatra.home`                     | G4L5X4VY3Y | `APP_GROUPS`, `PUSH_NOTIFICATIONS` |
| `ro.vatra.home.widgets`             | X6YT9BD5G5 | `APP_GROUPS`                       |
| `ro.vatra.home.nse`                 | 9736FGLJVD | `APP_GROUPS`, `PUSH_NOTIFICATIONS` |
| `ro.vatra.home.watchkitapp`         | 3WWFL86VN4 | `APP_GROUPS`                       |
| `ro.vatra.home.watchkitapp.widgets` | DDSWCKAW38 | `APP_GROUPS`                       |

`APP_GROUPS` is what the shared `group.ro.vatra` container needs (app, widgets, notification service,
watch, watch widgets all read it), and `PUSH_NOTIFICATIONS` is what `aps-environment` in `project.yml`
needs — the notification service extension gets its own copy so it can receive the mutable-content
pushes. Apple adds `IN_APP_PURCHASE` to a new App ID by default; we sell nothing in-app, so it is
inert.

## The record: what to type, in this order

1. **Agreements, Tax, and Banking** — accept the Account Holder agreement if it is pending.
2. **My Apps → + → New App**:
   - Platforms: **iOS** (iPadOS and watchOS ride along, keep them).
   - Name: `Vatra` — this is the App Store name, ≤30 chars, and it must be free.
   - Primary language: **English (U.S.)**.
   - Bundle ID: `ro.vatra.home` (select it; it appears once the App ID exists in the developer portal).
   - SKU: `vatra-ios` (internal only, never shown).
3. **App Information**
   - Category: **Lifestyle**, secondary **Utilities**.
   - Content rights: Vatra contains no third-party content → "does not contain".
   - Age rating: answer **none** to every content question (no violence, no sexual content, no
     gambling, no contests, **no user-generated content shared with strangers**, no unrestricted web
     access). Apple derives the rating; the listing already states 12+ for the equivalent Google
     questionnaire.
4. **Pricing and Availability** — free, all territories. Add Romania and the EU on the digital-services
   tab if ASC asks (DSA trader status).
5. **App Privacy** — the answers are the data types in `docs/legal/PRIVACY-APPS.md`. In short: the app
   talks to the user's own hub; the developer collects nothing for advertising or tracking, so
   **"Data Not Collected"** for tracking purposes, and location is used only for the
   arrive/leave presence the user switches on.
6. **Version information** — paste from `store/listing/apple-appstore.en.json`:
   - Subtitle: `Home & machines`
   - Promotional text: `Your home, in your pocket. Lights, scenes and house notifications with action buttons — private, local-first, from your own hub.`
   - Keywords: `smart home,home assistant,lights,ambilight,remote,machines,server,automation,nfc,presence`
   - Support URL: `https://vatra-demo-oouyuce4fq-lm.a.run.app/legal`
   - Privacy Policy URL: `https://vatra-demo-oouyuce4fq-lm.a.run.app/privacy`
   - Marketing URL: leave empty (Apple treats it as optional) until the product domain serves; the
     load balancer is provisioned and waiting for one DNS record — see
     `docs/runbooks/vatra-product-domain.md`.
   - Description: the `description` field of the same JSON (verbatim; it is within Apple's 4000-char cap).
   - Romanian copy: `store/listing/apple-appstore.ro.json`, same fields.

7. **Build** — after the record exists, CI can archive and upload: run
   `release-apps.yml` with `component: ios` and **without** `dry_run` (the secrets are already set).
   The build then appears under TestFlight.
8. **App Review Information** — the demo hub and the reviewer account:
   - `https://vatra-demo-oouyuce4fq-lm.a.run.app` (resets nightly), account
     `review@vatra.dragoscatalin.ro`, password from the secret `vatra-demo-review-password`.
   - Note for the reviewer: the app needs that hub; sign in with the account, or open the pairing link.
9. **Screenshots** — drag in the four PNGs from `store/graphics/appstore/` (per locale): `iphone-6.9-en.png`,
   `iphone-6.9-ro.png`, `ipad-13-en.png`, `ipad-13-ro.png`. The same four come out of the
   `vatra-appstore-screenshots` artefact of a screenshots run, if you would rather re-capture first.

## How the screenshots get the demo house in them

`VATRA_TRY_PAIRING=1` plus the demo credentials makes `apps/ios/scripts/screenshots.sh` pair **each
simulator** before capturing it, through the app's **own sign-in form**
(`apps/ios/VatraUITests/PairWithDemo.swift`) — see `apple-cloud-build.md` for the run recipe. The
pairing **deep link** is not usable for this: it is delivered and the app receives it, but iOS then
puts up its own **"Open in Vatra?"** confirmation (artefact of run `49214868892`) and nothing
headless can tap it. Pairing is therefore REQUIRED when it is on: with `VATRA_TRY_PAIRING=1` the run
fails rather than shipping pairing-screen shots, and without it the script says in its own log that
the shots are not store-ready.
