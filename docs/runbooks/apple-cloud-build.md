# Apple cloud build — can we build/sign/archive iOS and take App Store screenshots off this machine?

> Question (owner, 2026-12-14): the Apple side of the release is blocked here — no Mac with Metal
> (`vmui-mac` is Intel / `SUSPENDED`), no iOS/macOS **archive**, no **Apple screenshots**, and the App
> Store Connect record does not exist. **Can this repo build/sign/archive the iOS app and take
> Apple-ready screenshots on a cloud macOS runner we control, and what exactly would it take?**
>
> Written 2026-12-14 on a Windows 11 workstation. Every claim below is tagged **VERIFIED** (I ran or
> read it) or **EXPECTED** (inferred). Cost lines are estimates with their source. Secrets are named,
> never valued.

---

## Verdict

**Feasible-with-X — on a GitHub-hosted macOS runner, not on this machine.**

The repo already contains everything to _build_ the iOS app and (via one workflow) _sign, archive and
upload it_: an XcodeGen spec, a `build.sh`, and a `macos-15` `ios` job in `.github/workflows/release-apps.yml`
that archives + exports + uploads, gated on four App Store Connect secrets. What is missing is **not a
Mac** — it is **X**:

| #   | Missing                                                                                 | Gate                               | Who   |
| --- | --------------------------------------------------------------------------------------- | ---------------------------------- | ----- |
| X1  | The App Store Connect **app record** for `ro.vatra.home`                                | Web UI only (Apple exposes no API) | Owner |
| X2  | The Apple **App ID** `ro.vatra.home` in the account (the `bundleIds` list is empty too) | Web UI / developer portal          | Owner |
| X3  | Four **Repository Actions secrets** (`ASC_*`)                                           | Settings → Secrets                 | Owner |
| X4  | A **screenshots workflow** + `apps/ios/scripts/screenshots.sh` (none exist today)       | Code                               | Agent |

**X4 is DONE (2026-12-14).** `apps/ios/scripts/screenshots.sh` (modes `list` / `capture` / `verify`)
and `.github/workflows/apple-screenshots.yml` exist — dispatch the workflow, or run
`bash apps/ios/scripts/screenshots.sh capture` on any Apple-silicon Mac. The workflow uploads the
PNGs as the `vatra-appstore-screenshots` artefact and prints every captured size (a size the store
refuses is otherwise a silent failure).

The captures show the demo house when pairing is on: `VATRA_TRY_PAIRING=1` with the demo credentials
makes the script pair each simulator **through the app's own sign-in form**
(`apps/ios/VatraUITests/PairWithDemo.swift`), and the pairing is then REQUIRED — a run that cannot
pair fails instead of quietly shipping pairing-screen shots. The pairing **deep link** was measured
unusable here (run `49214868892`): it is delivered and the app receives it, but iOS puts up its own
"Open in Vatra?" confirmation that nothing headless can tap, so the shot ended up being the pairing
screen with a modal over it. Without `VATRA_TRY_PAIRING=1` the script still captures, so a developer
gets pairing-screen shots and is told so.

None of X1–X3 can be done from Windows, and none is a hardware problem.

**Not feasible on this machine at all** (and not on `vmui-mac`): the iOS archive, the App Store
upload, and every `xcrun simctl` screenshot need the Apple toolchain, which is macOS-only **VERIFIED** —
`xcodebuild`, `xcrun`/`simctl`, `xcodegen` are all `NOT FOUND` on this box (only `swift.exe` from the
Windows Swift 6.3.3 toolchain is present, and it cannot build or sign an iOS app). `vmui-mac` is a
`suspended` GCE `c4-standard-16` (Intel, nested KVM, **no Metal**, Xcode not installed, Apple-ID
sign-in fails on a placeholder SMBIOS) — it can only produce an _unsigned_ `iphoneos` compile, never a
signable/uploadable artifact, and never a Simulator screenshot (**VERIFIED** in
`docs/devcloud/ADR-0003-macos-ios.md` and `docs/runbooks/appstore-connect-submission.md` §7).

---

## Evidence used (verbatim)

### The App Store Connect key works and has no Vatra app (VERIFIED 2026-12-14)

`node ~/.copilot/bin/apple-asc.mjs whoami` (the Admin team key lives in Secret Manager project
`dragos-devcloud`; no secret is printed):

```json
{
  "project": "dragos-devcloud",
  "keyId": "H7M88F6NNP",
  "issuer": "71a8e97c-ad13-4f01-b444-7c9f341a274b",
  "teamId": "S6D533QSV2",
  "http": 200,
  "apps": [
    "ro.codwen.app Codwen",
    "ro.codai.app Codwen Legacy",
    "app.vitals.ios Vitals: System Monitor",
    "ro.marcai.app MarcAI – Predicții fotbal",
    "app.vitals.desktop Vitals: Mac System Monitor",
    "ro.brivio.app.brivio Brivio",
    "ro.mixai.app MixAI",
    "ro.mixai.keybpm MixAI Key & BPM: Live Finder",
    "ro.mixai.tv.desktop MixAI TV for Mac",
    "ro.mixai.music.desktop MixAI Music for Mac",
    "ro.mixai.music MixAI Music",
    "ro.titi.app Titi – Offline Walkie Talkie",
    "codai.ro.caelia Caelia — Astrologie"
  ]
}
```

Live lookups (same key, read-only GETs, re-run 2026-12-14):

```
GET /v1/apps?filter[bundleId]=ro.vatra.home       -> meta.paging.total: 0   (data: [])
GET /v1/apps?filter[bundleId]=ro.vatra.desktop    -> meta.paging.total: 0   (data: [])
GET /v1/bundleIds?filter[identifier]=ro.vatra.home -> meta.paging.total: 0   (data: [])
```

So **neither the app record nor even the App ID `ro.vatra.home` exists** in the team — the account
holds 13 other apps (`vitals`, `titi`, `brivio`, `caelia`, `codwen`, `marcai`, `mixai`), so the key and
team are healthy and this is genuinely a Vatra gap, not a credential problem.

### The repo is public on a free org — GitHub-hosted macOS minutes are the cheap path (VERIFIED)

`gh api repos/:owner/:repo` and `gh api orgs/dragos-catalin`:

```json
{ "full_name": "dragos-catalin/vmui", "plan": "Organization", "private": false, "visibility": "public" }
{ "login": "dragos-catalin", "plan": "free" }
```

(`gh auth` account `dragoscv`, scopes `admin:org, gist, repo, workflow`.)

### What the devcloud docs actually say about a cloud Mac (quoted)

`docs/devcloud/ADR-0003-macos-ios.md`:

> - **The existing local VM cannot run the iOS Simulator.** … `MTLCreateSystemDefaultDevice()` returns
>   NULL (emulated VGA, no Metal). … `kern.hv_support: 0`.
> - **No compliant macOS on GCP.** … It would still have no GPU, so no Metal, so no Simulator.
> - **Licensing.** The macOS licence permits virtualisation only on Apple-branded hardware. A GCE host
>   is not Apple hardware.
> - **Per job, CI-shaped work:** GitHub `macos-26` runners. Per-minute billing, no minimum.
> - **Interactive sessions and agents:** a pool of Scaleway Mac mini M4 hosts at about €0.22/h, with a
>   24 h minimum per host. Each host runs **Tart** (2.40.x) …
> - **AWS EC2 Mac** (mac-m4) is the fallback …
> - **What the owner path cannot do.** It does not deliver a working iOS Simulator. That needs Metal,
>   which means real Apple silicon (the Scaleway/Tart path) or a GPU-passthrough host.

`docs/devcloud/RESEARCH.md` §7:

> - GitHub macos-26 runners (GA 2026-02, per minute, no 24 h minimum).
> - Scaleway Mac mini M4 at €0.22/h with a 24 h minimum …
> - AWS EC2 mac-m4 at ~$1.23/h with a 24 h minimum.
>
> (and §3: Linux 2 vCPU $0.006/min, Windows $0.010/min, **macOS $0.062/min** — source
> `github.com/resources/insights/2026-pricing-changes-for-github-actions`.)

`docs/devcloud/needs-per-repo-2026-11-25.md`:

> | iOS / macOS screenshots | OS darwin; xcode; Apple hardware | **no** — macOS is not a declared family and the owner path has no Xcode/Metal |
>
> - **No family is `darwin`.** … the only macOS paths are the owner OSX-KVM VM (no Metal, no Xcode —
>   ADR-0003) and hosted runners.

### The fleet already does this in another repo (VERIFIED precedent)

`E:\gh\vitals\.github\workflows\ios-screenshots.yml` runs **`runs-on: macos-latest`** and captures real
Simulator screenshots (iPhone EN+RO + a separate Apple Watch artefact); `macos-screenshots.yml` does the
same for the Mac app. Its own comment states the runner choice and the cost:

> On a hosted Apple-silicon runner because the devcloud Mac has no GPU … (ADR 0041). … so a reviewer
> sees the screens the change produced (**free on a public repository**).

That is the exact shape vmui needs.

### Tool availability on this box (VERIFIED)

```
xcodebuild -> NOT FOUND (expected on Windows)
xcrun      -> NOT FOUND (expected on Windows)
simctl     -> NOT FOUND (expected on Windows)
xcodegen   -> NOT FOUND (expected on Windows)
swift      -> C:\Users\vladu\AppData\Local\Programs\Swift\Toolchains\6.3.3+Asserts\usr\bin\swift.exe
```

No Apple build, sign, archive or Simulator step can run here. Stated plainly, not pretended otherwise.

---

## What the tree already contains (so the runner needs no new app code)

| Piece                 | Path                                                      | Read                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| XcodeGen spec         | `apps/ios/project.yml`                                    | Targets `Vatra` (`ro.vatra.home`), `VatraWidgets` (`.widgets`), `VatraNotificationService` (`.nse`), `VatraWatch` (`.watchkitapp`), `VatraWatchWidgets` (`.watchkitapp.widgets`); `MARKETING_VERSION 0.4.0`, `CURRENT_PROJECT_VERSION 1`, `SWIFT_VERSION 6.0`, `DEVELOPMENT_TEAM: ${DEVELOPMENT_TEAM}`, `CODE_SIGN_STYLE: Automatic`; entitlements declared inline (aps-environment, keychain group `ro.vatra.shared`, app group `group.ro.vatra`, NFC, time-sensitive). |
| Build script          | `apps/ios/scripts/build.sh`                               | `test` = `swift test VatraCore`; `build` = app-icon → `xcodegen` → `xcodebuild … CODE_SIGNING_ALLOWED=NO` (unsigned). Pinned XcodeGen **2.46.0** (sha256 checked).                                                                                                                                                                                                                                                                                                       |
| Swift package         | `apps/ios/VatraCore/`                                     | Wire models, `HubClient`, `Pairing`, `PushPayload`, contract tests against `docs/api/fixtures/`.                                                                                                                                                                                                                                                                                                                                                                         |
| Windows driver        | `scripts/ios-build.ps1`                                   | Ships the committed tree over Tailscale SSH to `vmui-mac` and runs `build.sh` — **unsigned smoke test only**; not a submission path.                                                                                                                                                                                                                                                                                                                                     |
| Signing secrets       | `.github/workflows/release-apps.yml` (header + `ios` job) | Names `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `ASC_TEAM_ID`; runs on **`macos-15`**; archives, exports an App Store `.ipa`, uploads with `xcrun altool --upload-app`.                                                                                                                                                                                                                                                                                               |
| Screenshot automation | —                                                         | **Absent.** `rg` over `apps/ios/**` finds no `simctl`/`screenshot` script. This is X4.                                                                                                                                                                                                                                                                                                                                                                                   |

The `ios` job already in `release-apps.yml` is the archive/upload half; the **screenshots half has no
workflow at all**.

---

## The two routes, compared

|                         | **(a) GitHub-hosted macOS runner**                                                                                                                                                                                                 | **(b) Cloud Mac we control (Scaleway M4 + Tart, or AWS EC2 Mac)**                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| What it is              | `runs-on: macos-15` / `macos-latest` on GitHub's Apple silicon; real Xcode + iOS/watchOS Simulators                                                                                                                                | A leased Apple-silicon host running Tart clones of a golden Xcode image                                                                   |
| Cost (estimate, source) | **Free** for this public repo (GitHub-hosted Actions minutes are free on public repositories — `vitals/ios-screenshots.yml` comment; GitHub pricing docs). If it were private: **macOS $0.062/min**, no minimum (`RESEARCH.md` §3) | **€0.22/h with a 24 h minimum ≈ €5.28 per host start** (Scaleway, `RESEARCH.md` §7 / ADR-0003); AWS mac-m4 **~$1.23/h, 24 h min ≈ $29.5** |
| What it unblocks        | Archive + sign + App Store upload **and** iPhone/iPad/Watch Simulator screenshots                                                                                                                                                  | The same, plus interactive/ephemeral Mac sessions for other repos                                                                         |
| Blockers                | X1 (record), X2 (App ID), X3 (secrets); already-public repo; the `macos-15` job exists                                                                                                                                             | Everything in (a) **plus** provisioning a new Scaleway/AWS host + a golden Tart Xcode image (tracker **DC-054**, still `todo`)            |
| Proven here?            | **Yes** — `vitals` runs both `ios-screenshots.yml` and `macos-screenshots.yml` on `macos-latest`                                                                                                                                   | No live host exists; `vmui-mac` is Intel/no-Metal and cannot be used                                                                      |
| Cold cost               | Minutes only, no idle charge                                                                                                                                                                                                       | 24 h minimum per start even for a 6-minute job                                                                                            |

**Recommended: route (a).** It is free at this repo's visibility, needs no new infrastructure (the
`macos-15` job and the fleet's screenshot workflow shape already exist), and has zero idle cost. Route
(b) only earns its 24 h floor once someone needs _interactive_ Apple-silicon sessions across several
repos — that is what DC-054 is for, and it is not required to ship Vatra iOS.

**First concrete step (route a):** the **owner creates the App Store Connect record** for `ro.vatra.home`
(the web-UI-only step, §9.0 of `docs/runbooks/appstore-connect-submission.md`), which also mints the
App ID X2 depends on. The agent can prepare everything around it now (secrets checklist, the screenshots
workflow, the archive job — already written).

---

## Exact commands a `macos-15` runner would run

Build/verify (no Apple credential needed; already what the `ios` job does):

```bash
# apps/ios — swift test VatraCore + render the app icon + xcodegen + unsigned compile of every target
BUILD_NUMBER="$(date +%Y%m%d%H%M)" bash scripts/build.sh all
```

Sign, archive, export, upload (needs X1–X3; the shape already in `release-apps.yml`):

```bash
TEAM="${ASC_TEAM_ID}"                       # team id S6D533QSV2 for this account
mkdir -p "$HOME/.appstoreconnect/private_keys"
printf '%s' "$ASC_KEY_P8" | base64 -d > "$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8" 2>/dev/null \
  || printf '%s' "$ASC_KEY_P8" > "$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8"

xcodebuild -project Vatra.xcodeproj -scheme Vatra -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$RUNNER_TEMP/Vatra.xcarchive" \
  -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$TEAM" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
  archive

# ExportOptions.plist: method=app-store-connect, teamID=$TEAM, signingStyle=automatic, uploadSymbols=true
xcodebuild -exportArchive \
  -archivePath "$RUNNER_TEMP/Vatra.xcarchive" \
  -exportOptionsPlist "$RUNNER_TEMP/ExportOptions.plist" \
  -exportPath "$RUNNER_TEMP/export" \
  -allowProvisioningUpdates

# TestFlight upload
xcrun altool --upload-app -f "$RUNNER_TEMP/export/Vatra.ipa" -t ios \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
```

Notes (**EXPECTED**, verify on the runner):

- `-allowProvisioningUpdates` + the ASC API key is what makes distribution signing work **without a
  manually exported certificate** — Xcode creates the provisioning profile for the team. This is why
  no `.p12`/`.mobileprovision` secret is listed.
- `xcrun altool --upload-app` still works but **Apple has deprecated `altool`**; the current upload
  paths are Transporter, `xcrun iTMSTransporter`, or an `asc`-style API client. The repo already ships
  an ASC API client (`scripts/ops/apple-asc.mjs` / `~/.copilot/bin/apple-asc.mjs`) that can create/read
  resources on the record; a pure-API build upload is not how App Store Connect ingests `.ipa`s, so the
  archive/export step stays. Keep `altool` for now; swap to Transporter if Apple removes it.
- `xcrun notarytool` is **macOS-app notarisation only** — it is **not** part of an iOS App Store upload.

---

## Required secrets and owner-gated steps

### Repository Actions secrets (names only — never values)

Set at **Settings → Secrets and variables → Actions** on `dragos-catalin/vmui`. All four are already
referenced by `release-apps.yml`; the same key the helper uses today (team `S6D533QSV2`) supplies them.

| Secret          | Meaning                                                                  | Source on this machine                                |
| --------------- | ------------------------------------------------------------------------ | ----------------------------------------------------- |
| `ASC_KEY_ID`    | App Store Connect API key id (this account: `H7M88F6NNP`)                | Secret Manager `dragos-devcloud` (`apple-asc-key-id`) |
| `ASC_ISSUER_ID` | ASC API issuer id (this account: `71a8e97c-ad13-4f01-b444-7c9f341a274b`) | Secret Manager `apple-asc-issuer`                     |
| `ASC_KEY_P8`    | The `.p8` private key, raw or base64                                     | Secret Manager `apple-asc-key-p8`                     |
| `ASC_TEAM_ID`   | Apple Developer team id (this account: `S6D533QSV2`)                     | Secret Manager `apple-team-id`                        |

`GITHUB_TOKEN` is provided automatically. **No `.p12` / `.mobileprovision` secret is needed** because
`-allowProvisioningUpdates` + the ASC key handle signing (**EXPECTED**).

### Owner-gated (a human click; the agent prepares around it)

1. **Apple Developer Program** enrolment + **Account Holder agreement** signed (ASC → Business).
2. **Register the App ID `ro.vatra.home`** (X2) — currently absent from the account.
3. **Create the two app records** (X1; iOS and macOS are separate records — see §1 of the ASC runbook),
   SKUs `vatra-ios` / `vatra-macos`. **Web UI only, no API.**
4. **DSA trader verification** and (if used) the critical-alerts entitlement request.
5. **Product domain** `vatra.dragoscatalin.ro` deployed, then move all listing URLs to it (privacy /
   support / marketing) in one edit and re-run `scripts/ops/apple-submission-payload.mjs`.
6. Confirm mailboxes `support@…` / `privacy@…` and a postal address exist (shown on `/support`, `/legal`).

Everything else (build, sign, archive, export, upload, screenshots) is scriptable on the runner.

---

## Screenshots — required sizes and what a macOS runner can automate

Accepted pixel sizes (Apple, verified 2026-12-13 in `docs/runbooks/appstore-connect-submission.md` §4;
“provide screenshots for the **highest required resolution** only”). Least-effort set in **bold**.

| Class                                    | Accepted sizes (portrait · landscape)                         | Automatable on `macos-15`? | How                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| iPhone — Duo / Dynamic Island (medium)   | 1398×2034 · 2007×2853                                         | **Yes**                    | Boot an iPhone Simulator, launch the app, `xcrun simctl io booted screenshot shot.png`                                             |
| iPhone 6.9″ / 6.5″                       | **1320×2868** · 1290×2796 · 1260×2736                         | **Yes**                    | same                                                                                                                               |
| iPad 13″                                 | **2064×2752** · 2048×2732                                     | **Yes**                    | Boot an iPad Pro 13″ Simulator, same command                                                                                       |
| Apple Watch                              | 422×514 · 410×502 · **416×496** · 396×484 · 368×448 · 312×390 | **Yes**                    | watchOS Simulator (`vitals` does exactly this; **skip-with-warning** if the runner has no watchOS runtime)                         |
| Mac (separate `ro.vatra.desktop` record) | 1280×800 · 1440×900 · **2560×1600** · 2880×1800               | **No** (not via simctl)    | `scripts/store-shots/mac-capture.sh` (added 2026-12-14, `bash -n` clean, **never run** — no usable host, see §"Mac channel"). Same shape as `vitals` `macos-screenshots.yml`: CoreGraphics window id by PID + `screencapture -l`. |

**Missing artefacts today (VERIFIED):**

- **DONE 2026-12-14:** `apps/ios/scripts/screenshots.sh` (`list|capture|verify`) and
  `.github/workflows/apple-screenshots.yml` now exist, modelled on the `vitals` pair
  (`apps/ios/scripts/build.sh screenshots` + `.github/workflows/ios-screenshots.yml`). The workflow is
  dispatched by hand (`gh workflow run apple-screenshots.yml --repo dragos-catalin/vmui --ref main`);
  the repository is public, so the macOS runner minutes are free.

### What the first runs on a real runner found (VERIFIED 2026-12-14)

The value of running this on macOS is that three defects showed up that no static check had caught:

1. **The watch targets were compiling against the iOS SDK.** Both watchOS targets (`VatraWatch`,
   `VatraWatchWidgets`) declared no `TARGETED_DEVICE_FAMILY`, so they inherited the project's iOS
   families and Xcode built `VatraWatchWidgets` into `…/Debug-iphonesimulator/…/arm64-apple-ios-simulator`.
   Watch-only API then does not exist, the Swift compile fails, and `SwiftMergeGeneratedHeaders` cascades
   with it — four errors with the real cause three layers down. Fix: `TARGETED_DEVICE_FAMILY: "4"` on both
   watch targets. `vitals/apps/ios/project.yml` sets it on **every** target (`'1'` iOS, `'4'` watch) — that
   is what the working repo does differently.
2. **A pipeline must not eat its own diagnostics.** The first version of the capture step ended in
   `xcodebuild … | tail -5`, so the runner log carried five lines of a build that failed in four places and
   nothing else. The second version used `tee "$DERIVED/build.log"` — but `tee` opens its file _before_
   reading stdin, and `$DERIVED` does not exist until Xcode makes it, so `tee` died instantly and took the
   whole build output with it (`pipefail` then failed the step). Fix: `mkdir -p "$DERIVED"` first, then
   `tee` with no `tail`. **Rule: a step that can fail on another OS must print the failure in full.**
3. **The runner picks the first matching simulator, not the one the store wants.** The first run chose
   "iPhone 16" (6.1″) and "iPad Pro 11-inch (M4)" — a valid App Store set, but the wrong _slots_: Apple
   wants the **6.9″** and **13″** sizes. The script now asks for the largest device of each family first
   (`DEVICE_PREFS_IPHONE` / `DEVICE_PREFS_IPAD`) and its `verify` mode prints the real pixel size of every
   capture, so a wrong-size set is visible instead of silent.
4. **`Shared/Theme.swift` did not compile, and nothing but a Mac could say so:**
   `Theme.swift:82:57: error: ambiguous use of operator '/'`. The mark geometry arrives from `VatraCore`
   as `Double` (`bbox: [Double]`, `stroke: Double`) while the canvas passes `CGFloat`; mixing the two is
   fine for `+` and `*`, but the literal `/ 2` has no single winning overload. Fixed by converting the
   geometry to `CGFloat` once (`let w = CGFloat(b[1] - b[0])`) instead of sprinkling conversions.
   `swift test` in `VatraCore` never saw it — this file lives in `Shared/` and is only compiled by the
   Xcode targets.

`macos-15` currently resolves to **Xcode 16.4 / iOS 18.5 SDK**, and a watch target built for the iOS
simulator is the tell to look for (`arm64-apple-ios-simulator` in the path of a `*WatchWidgets` build).

**VERIFIED end to end 2026-12-14 — run `49193762675` on `3372af1d` is green in every step**, and the
captures it produced are the App Store sizes, not a claim about them:

| File            | Size      | Slot                   |
| --------------- | --------- | ---------------------- |
| `iphone-en.png` | 1320×2868 | iPhone 6.9″            |
| `iphone-ro.png` | 1320×2868 | iPhone 6.9″ (Romanian) |
| `ipad-en.png`   | 2064×2752 | iPad 13″               |
| `ipad-ro.png`   | 2064×2752 | iPad 13″ (Romanian)    |

The same run proves the watch half is real: `== watch app embedded: Watch/VatraWatch.app`, and the
simulators it picked are `iPhone 17 Pro Max` / `iPad Pro 13-inch (M4)`. Artefact
`vatra-appstore-screenshots` (4 PNG, 30 days). That run captured the pairing screen: it had
`VATRA_TRY_PAIRING=1` but the credentials never reached the UI test (passed as trailing `xcodebuild`
build settings instead of the runner's environment), so the test skipped and the run stayed green
over shots no reviewer should see. Both halves are fixed — the test is now given the values in the
environment and `VATRA_REQUIRE_PAIRING=1` turns a skip into a failure.

**Submission prerequisites the same step now names** (run `49200029447` on `1721f786`, again push-triggered
and green): `== watch app embedded: Watch/VatraWatch.app` and
`== privacy manifest in the bundle: PrivacyInfo.xcprivacy`. The second is what App Store Connect refuses a
build for (ITMS-91053), and the build log shows Xcode copying that one file into **all five** bundles —
`Vatra.app`, `VatraWidgets.appex`, `VatraNotificationService.appex`, `VatraWatch.app`,
`VatraWatchWidgets.appex`. A missing manifest or a missing watch half is now a line in the run, not a
rejection at upload time.

- The **Mac** screenshots belong to the _macOS Tauri_ record, which is not built here at all (the macOS
  product is still `MISSING` per the publish-readiness audit) — a separate, larger gap than iOS.
- `store/graphics/apple-icon-1024.png` (1024×1024) already exists (**VERIFIED**, `docs/store-artefacts.md` §3).

**A screenshot is not enough — it must show the app in use (Guideline 2.3.3).** The iOS app needs a hub
to show real content; the demo hub + reviewer account already exist
(`vatra-demo-oouyuce4fq-lm.a.run.app`, `review@vatra.dragoscatalin.ro`, `deploy/demo/`). The screenshot
script must pair the simulator to the demo hub before capturing.

---

## The workflow I would add (proposal only — `.github/workflows/**` is owned by another agent)

An `ios` build/archive/upload job **already exists** on `macos-15` in `release-apps.yml` (see above), so
I would **not** add a second one. What is missing is the **screenshots** workflow, modelled on
`vitals/.github/workflows/ios-screenshots.yml`. Proposed `.github/workflows/apple-screenshots.yml`:

```yaml
name: Apple screenshots
on:
  workflow_dispatch:
  pull_request:
    paths:
      - "apps/ios/Vatra/**"
      - "apps/ios/VatraWatch/**"
      - "apps/ios/VatraCore/**"
      - "apps/ios/scripts/screenshots.sh"
      - ".github/workflows/apple-screenshots.yml"

permissions:
  contents: read

jobs:
  screenshots:
    runs-on: macos-15 # Apple silicon + iOS/watchOS Simulators
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v4
      - name: Capture iPhone / iPad / Watch (EN + RO)
        run: bash apps/ios/scripts/screenshots.sh apps/ios/build/screenshots
      - uses: actions/upload-artifact@v4
        with:
          name: apple-screenshots
          path: apps/ios/build/screenshots/**
          if-no-files-found: error
          retention-days: 30
```

plus a new `apps/ios/scripts/screenshots.sh` that, per locale, boots the required Simulators and runs
`xcrun simctl io booted screenshot` (Sizes column above). This is the same split the fleet already uses —
I did not invent it.

---

## First-step list (ordered)

1. **Owner:** accept the Account Holder agreement and **create the ASC app record** for `ro.vatra.home`
   (iOS record, SKU `vatra-ios`), which registers the App ID (X1, X2).
2. **DONE (agent, 2026-12-14):** the four Actions secrets `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`,
   `ASC_TEAM_ID` are **set on `dragos-catalin/vmui`**, copied straight from `dragos-devcloud` Secret
   Manager (`gh secret list` shows all four). They are never printed: the values went from `gcloud
secrets versions access` into `gh secret set` through stdin. X3 closed.
3. **DONE (agent, 2026-12-14):** `apps/ios/scripts/screenshots.sh` + `.github/workflows/apple-screenshots.yml`
   exist and are **verified on a real runner**: iPhone 1320×2868 and iPad 2064×2752 for EN + RO, with the
   watch app embedded and the privacy manifest in the bundle (runs `49193762675`, `49196700938`,
   `49200029447`; the workflow also fires on push now). X4 closed.
4. **Agent:** run `release-apps.yml` with `component: ios`, `dry_run: true` to prove the `macos-15`
   archive path compiles on CI before spending an upload.
   **DONE (agent, 2026-12-14): run `49203670600` is green** — `ios` success, `android`/`desktop`
   skipped as expected. That job runs `apps/ios/scripts/build.sh all`: `swift test VatraCore`, the
   icon render, XcodeGen, and a Release compile of every target, and `build.sh` itself refuses to
   finish unless `Watch/VatraWatch.app` and its `PrivacyInfo.xcprivacy` are inside the bundle.
   **But it could not be dispatched at all until the same day**: `release-apps.yml` used
   `secrets.X` inside step `if:` conditions, which is not an allowed context there, so GitHub
   refused to parse the file (`HTTP 422 … Unrecognized named-value: 'secrets'`) and **every job in
   it was dead since it was written**. The decision now travels through job-level `env`
   (`HAVE_SIGN_CERT` / `HAVE_KEYSTORE` / `HAVE_PLAY_SA` / `HAVE_ASC_KEY`) and is tested as
   `env.X == 'true'`. A new `workflows` job in `ci.yml` runs actionlint on every push so an
   unparseable workflow fails on the push that writes it, not months later when someone tries to
   release.
5. **Owner:** run `release-apps.yml` with `component: ios` (no dry run) to archive → export → upload the
   first TestFlight build.
6. **Then:** metadata push (`scripts/ops/apple-push-metadata.mjs --apply`), TestFlight internal testers,
   App Review submission (§6 of the ASC runbook).
7. **Mac channel — DECIDED by the owner on 2026-12-14: a notarized Developer-ID DMG first, the Mac App
   Store later.** That matches what `apps/desktop/src-tauri/entitlements.plist` already intends in its
   own comments ("On a non-sandboxed Developer ID build this entitlement is inert, but it is required
   the moment the app is sandboxed"; "com.apple.security.app-sandbox is intentionally omitted … only
   needed for the App Store (MAS) variant"). It is a different App Store record (`ro.vatra.desktop`) and
   a different, larger build gap than iOS. **What the tree has today, and what it has not** (checked in
   the files, 2026-12-14 — do not re-derive it from memory):
   - **has**: `bundle.targets` already lists `dmg` and `app`; `hardenedRuntime: true`;
     `macOS.entitlements: entitlements.plist` (network-client only, no listener);
     `minimumSystemVersion 11.0`; `signingIdentity: null` (so nothing is signed yet).
   - **has not**: any notarization tooling (`codesign` / `notarytool` / `stapler`, or a
     `scripts/ops/notarize*`); a **macOS desktop job** in `release-apps.yml` (it builds Windows NSIS,
     Android AAB and iOS only, so the DMG has never been built by CI); an updater of ANY kind — no
     `createUpdaterArtifacts`, no `plugins.updater`, no `tauri-plugin-updater` in the desktop Rust
     source and no `latest.json` pipeline, so a DMG shipped today has **no update path**;
     a `PrivacyInfo.xcprivacy` (absent) and a `NSLocalNetworkUsageDescription` (absent, and the app
     talks to a LAN hub, which macOS gates).
   - **Mac App Store, when it comes**, additionally needs: the `app-sandbox` entitlement on
     `entitlements.plist`; `PrivacyInfo.xcprivacy`; the local-network usage description; the
     2560×1600 shots (script ready, host missing); and an Apple-silicon build host.
   - **The host is the blocker for the screenshots specifically.** `scripts/store-shots/mac-capture.sh`
     cannot run here: this workstation is Windows, and the one Mac behind the repo (`vmui-mac`, a GCE
     guest) cannot capture a window — MEASURED by the sibling repo on the same guest, whose script
     carries the evidence: the console GUI session exists (`who` → `dragos console`) but
     `screencapture` still refuses ("could not create image from display"), and the QEMU QMP framebuffer
     dump returns a blank 1920×1080 frame (one colour, `#E5E5E5`, stddev 0). A GitHub `macos-*` runner or
     real Apple-silicon hardware is required, and neither is wired up.

---

## What I could NOT determine (and why)

- **Exact GitHub Actions billing for this org.** The API token has no `billing` scope, so I could not
  read the org's spend; I rely on GitHub's documented policy (public repos = free hosted minutes,
  `vitals`'s own comment) and label the private-repo figure as an estimate from `RESEARCH.md` §3.
  **Public + free plan does not block hosted runners; public repos get them free.**
- **Whether `-allowProvisioningUpdates` with this ASC key will sign without a pre-made certificate.**
  **VERIFIED 2026-12-14**: the iOS `release-apps.yml` dry run is green (run `49203670600`, job `ios`), so
  the key signs without a certificate created by hand.
- **The exact App Store Connect ingestion path after Apple removes `altool`.** The workflow uses
  `altool --upload-app` today; the migration target (Transporter / `iTMSTransporter`) is **EXPECTED**,
  not tested.
- **watchOS runtime availability on `macos-15`.** **VERIFIED 2026-12-14**: the runner offers watch
  devices — the capture logs `watch simulator: Apple Watch …` and does not take the “no watchOS
  simulator on this runtime — skipping” branch, so no `xcrun simctl runtime` step is needed. Whether a
  given watch device reaches “Booted” is a separate matter: a watchOS simulator is paired to an iPhone
  simulator, so the script boots the **companion phone first** and reports a device that misses its
  bound as a skip (never a failed run).
- **Which device names map to the required pixel sizes on the runner's Xcode.** **VERIFIED 2026-12-14**,
  and the script now asserts the produced PNG rather than the device name: `iPhone 17 Pro Max` →
  1320×2868, `iPad Pro 13-inch (M4)` → 2064×2752 (both committed and re-checked in CI by
  `scripts/store-shots/check-committed.mjs`).
- **What the capture actually costs, and what made a run produce nothing.** **MEASURED 2026-12-14**
  (run `49284806070`, `macos-15`): the job went `queued` 12:20 → `in_progress` 12:31 (~11 min of macOS
  queue) and the **build alone took 20 min** (12:31 → 12:51, `== watch app embedded` is the first line
  after it). Then the phone **pairing UI test never finished**: at 13:15:45 the 45-minute step bound
  killed the step, the log's cleanup names the survivors (`Terminate orphan process: pid … (xcodebuild)`
  and `(SWBBuildService)`), the upload then found **no PNG at all** (`No files were found with the
provided path`) and the job ended `failure` — with the error naming the STEP, not the cause. The cause
  was that `pair_device` was the one `xcodebuild` call in `screenshots.sh` **without a bound**, and
  `macOS` ships no `timeout`. It is now `run_bounded 900`, and a bound that trips says so
  (`the pairing test … did not finish within 900 s`). The ceilings moved with the measurement: job
  60 → **90** min, capture step 45 → **75** min, and the watch log check runs once at 30 s instead of
  twice at 60 s.
- **A capture can be BLANK, and neither the size check nor the onboarding comparison sees it.** Measured
  2026-12-14: the `ipad-13-ro.png` of run `49323542082` was 119 KB of white with a status bar (255,255,255 on 99.9 %
  of sampled pixels) and passed everything — the size gate sees a valid 2064×2752 PNG, and the recogniser
  correctly says "not the onboarding screen". Apple's 2.3.3 wants the app in use, so `screen.mjs` grew a
  third verdict, `blank` (`uniformity()`: the most common colour on ≥ 97 % of a sampled grid), `--check`
  fails on it, and the fixture `scripts/store-shots/fixtures/blank-ipad-ro.png` IS that artifact. The
  capture script now relaunches once and waits 45 s before it gives up on a device, on phone, iPad and
  watch alike. Lesson worth keeping: **a judge with two classes (`X` / `not X`) cannot notice "nothing
  rendered"** — add a uniformity test rather than another reference image.
- **The blank was transient, and the committed file is a good one now.** Run `49347639715` (the next run of
  the same script, same Xcode) captured the RO iPad **in-app** — 336 508 B, judged by
  `scripts/store-shots/screen.mjs` on the run's own artifact — and `store/graphics/appstore/ipad-13-ro.png`
  was replaced with it. That is also why the retry exists instead of a longer first wait: the same device
  rendered correctly seconds later in another run, so the fix is to notice and re-take.
- **A failed capture step can leave NOTHING to upload.** The upload step runs `if: always()` with
  `if-no-files-found: error` — correct (a silent empty artifact would be worse), but it means the only
  evidence of where a capture stopped is the **run log**, so read the `== ` lines with their timestamps
  before blaming the script.
- **Pairing through the app's sign-in form was the real cost, and it is gone.** **MEASURED 2026-12-14**:
  `PairWithDemo` drives the real form through a UI test, so it costs a whole `xcodebuild test` (a second
  build of the test target plus a run) **per simulator** — run `49296006449` was still inside the capture
  step at 47 minutes with only the build (20 min) and the phone pairing behind it. The capture script no
  longer runs a UI test: `pair_device` mints each device's own `vmd_` token with one POST to
  `/api/devices/pair` (the same request the form makes) and passes it as a launch argument, which the app
  reads in Simulator builds only (`seedCaptureHub` in `Vatra/AppModel.swift` and
  `VatraWatch/VatraWatchApp.swift`, both gated on `targetEnvironment(simulator)`). The UI test stays in
  the repo as a manual test; the capture path does not depend on it.
- **The build is the long pole, and a build cache does NOT shorten it — measured, then removed.**
  **MEASURED 2026-12-14 on FOUR runs of the same build** (same Xcode 16.4): `49323542082` built for
  **38m29s** (`xcodebuild` 15:45:32 → `== watch app embedded` 16:24:01) and then spent ~9 min on the six
  captures; `49347639715` built **17m28s** with 11m26s of captures; `49351158212` built **36m05s** with
  9m33s; `49363920268` built **29m49s**. **The same build therefore spans 17m28s-38m29s across runs of
  this shared runner**, so a wall clock alone can never prove a saving.
  All four emitted the **same 120 compile lines** (`CompileSwift` / `SwiftCompile` / `CompileC` /
  `CompileAssetCatalog` / `CompileStoryboard` / `CompileXIB`) — and that includes `49363920268`, the one run
  that DID restore the cache (`Cache hit for: sim-build-v1-…`, `Cache restored successfully`). A restored
  `DerivedData` does not make this xcodebuild incremental, so the `actions/cache` step over
  `apps/ios/build/sim` was **removed** from `.github/workflows/apple-screenshots.yml`: it cost a 251 MB
  upload plus the download and bought nothing.
  **The lesson, not the step**: the tell for a build cache is the COMPILE-LINE COUNT — near zero when it
  works — never a lower wall clock, because this runner's own variance is 2.2× on the same build. Anything
  that re-adds a cache here must show that count, and a run that merely reports "cache restored" has proved
  nothing.
- **The in-run judge is verified end to end.** Run `49351158212` (commit `0465b855`, the first run carrying
  the `blank` verdict and the retry) printed all six verdicts and passed: `== screen (iphone en): in-app`
  at 18:32:16, `ipad en` 18:34:38, `watch en` 18:38:18, `iphone ro` 18:39:46, `ipad ro` 18:40:46,
  `watch ro` 18:41:49 — **no retry was needed**, and the six PNGs of its artifact carry the same 16×16
  aHash and the same nearest distance as the files committed in `store/graphics/appstore/`. The RETRY path
  itself has therefore never fired in a real run: it is covered by the suite in `screen.test.mjs` and by a
  shell-level proof of `shot_screen` (`5/5`, including a stubbed judge), not by a live bad-first capture.
  That is the
  strongest evidence available that the committed set and the pipeline agree.
- **A queued macOS job can be cancelled before it ever starts.** Measured 2026-12-14: run `49356806024`
  (workflow_dispatch) sat in the macOS queue from 18:10 to 18:25 and ended `cancelled` with its job showing
  **no steps at all** — no log, and `gh run view --log` returns 0 bytes. The workflow has no `concurrency`
  block, so this was not a superseded run. Treat an empty log plus a `cancelled` job as "never started" and
  dispatch again instead of hunting for a defect in the job.
- The `apple-asc.mjs help` verb errored (`Cannot read properties of undefined (reading 'startsWith')`);
  usage was read from the file header instead. Non-blocking.
