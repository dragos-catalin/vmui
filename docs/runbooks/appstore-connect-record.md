# App Store Connect — creating the Vatra record (one screen, copy-paste)

Everything here is prepared and verified; the only thing left is a human clicking through the ASC web
UI, because App Store Connect has **no API to create an app record**. Measured 2026-12-14:
`GET /v1/apps?filter[bundleId]=ro.vatra.app` answers `total: 0` while the same account holds eight
other apps, and the API key itself is valid (`apple-asc.mjs whoami` → `http: 200`, key
`H7M88F6NNP`, team `S6D533QSV2`).

## Already done for you (do not repeat)

| Thing                              | State                                                                                                                                          |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| The four Actions secrets           | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `ASC_TEAM_ID` are set on the repo                                                                 |
| The app builds on a Mac            | `release-apps.yml` → `component: ios`, `dry_run: true` is **green** (run `49203670600`)                                                        |
| Screenshots exist for both locales | `apple-screenshots.yml` produces `iphone-{en,ro}.png` 1320×2868 and `ipad-{en,ro}.png` 2064×2752                                               |
| Listing copy, EN + RO              | `store/listing/apple-appstore.{en,ro}.json`, 34 fields, key-for-key identical, gated by `store/scripts/check-limits.mjs` (8 files, 0 failures) |
| Legal URLs answer 200              | `/privacy`, `/legal`, `/account/delete` on the demo host, re-verified 2026-12-13                                                               |

## The record: what to type, in this order

1. **Agreements, Tax, and Banking** — accept the Account Holder agreement if it is pending.
2. **My Apps → + → New App**:
   - Platforms: **iOS** (iPadOS and watchOS ride along, keep them).
   - Name: `Vatra` — this is the App Store name, ≤30 chars, and it must be free.
   - Primary language: **English (U.S.)**.
   - Bundle ID: `ro.vatra.app` (select it; it appears once the App ID exists in the developer portal).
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
9. **Screenshots** — drag in the four PNGs from the `vatra-appstore-screenshots` artefact (per locale).

## Why the screenshots show the pairing screen today

The script can pair the simulator with the demo home (`VATRA_TRY_PAIRING=1` plus the demo
credentials), and the demo's static invite was verified working (`POST /api/devices/pair` with the
invite → `approved`). What blocks it is iOS itself: after the deep link is delivered, iOS puts up its
own **"Open in Vatra?"** confirmation (seen in the artefact of run `49214868892`), and nothing
headless can tap it — a UI-test target or a human at the Simulator can. Until then the screenshots
show the pairing screen, which is honest but weaker than Guideline 2.3.3 asks for.
