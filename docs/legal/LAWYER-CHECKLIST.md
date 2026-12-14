| A6  | version/commit for `/licenses`                  | **AGENT-VERIFIED (done)**     | Both are baked at build time. `VATRA_VERSION` from `package.json`; `VATRA_COMMIT` now comes from `resolveBuildCommit` (`src/lib/legal/build-commit.ts`) — an explicit value, else `GITHUB_SHA`/`VERCEL_GIT_COMMIT_SHA`, else `git rev-parse HEAD`, else nothing rather than a guess. Measured on a real production build: `.next/required-server-files.json` carries `VATRA_COMMIT = dba0be7a1b71ee25952d4aaaf14a0f4ad1fe9f60` next to `VATRA_VERSION = 0.4.0`, which is the block the server reads on start. Guarded by `build-commit.test.ts` (6 tests; removing the env entry fails it). |
# Lawyer checklist — Vatra (P11-01)

> **DRAFT — for lawyer review, not legal advice.** Prepared 2026-11-07; factual gaps closed
> 2026-12-13 and re-verified by an agent pass 2026-12-14 (see the two "Closed" sections below).
> Documents in this folder: PRIVACY-APPS.md,
> PRIVACY-CLOUD.md, TERMS-CLOUD-DRAFT.md, DSA-CONTACT.md, AI-DISCLOSURE.md, license-policy.md;
> hub pages `/privacy`, `/legal`, `/licenses`, `/support`, `/account/delete`; repo `SECURITY.md`,
> `public/.well-known/security.txt`, `LICENSE` (AGPL-3.0), `NOTICE.md`.
> Every remaining **non-legal** gap is in **Owner actions**; every **legal** question is in
> **Lawyer questions**.

## Context in one paragraph

Vatra is a self-hosted smart-home hub (Raspberry Pi / VM, AGPL-3.0) with native apps (Android,
iOS, Windows) published by an individual (Dragos Catalin Vladulescu, Romania) under personal
developer accounts — not a company, so there is no CUI/TVA to state. Household data stays on the
user's hub. Optional "Vatra Cloud" (free beta, Google Cloud EU) relays encrypted traffic,
end-to-end-encrypted push and ACME DNS challenges. The hub can open the front door (intercom),
control heating and run a local AI assistant; a nutrition coach can call the publisher's codai AI
gateway. The Android build was submitted to Google Play on **2026-12-13** (package
`ro.vatra.home`; iOS/desktop stay `ro.vatra.app` / `ro.vatra.desktop`). The legal pages are served
from the Vatra Cloud demo hub today (`https://vatra-demo-oouyuce4fq-lm.a.run.app`); the product
domain `vatra.dragoscatalin.ro` is not deployed yet.

## Lawyer questions (only a lawyer can answer)

| #   | Topic                           | Question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Where it matters                                      |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| L1  | **Cloud ToS**                   | Review TERMS-CLOUD-DRAFT.md end to end: liability caps for an individual publisher, missed safety notifications (door, smoke), suspension/appeal wording, governing law and consumer forum, beta-to-paid transition.                                                                                                                                                                                                                                                                                                                                                                                        | TERMS-CLOUD-DRAFT.md §3, §6–§10                       |
| L2  | **CRA product class**           | Under the Cyber Resilience Act (Reg. 2024/2847), is a hub that controls door locks / intercoms and smart-home devices a _default_, _important class I_ (Annex III, e.g. "smart home general purpose virtual assistants", "smart home products with security functionalities, including smart door locks…") or _class II_ product? Does free AGPL software published by an individual without monetisation fall under the open-source steward / non-commercial exclusion — and does that change once Vatra Cloud is paid? Conformity route and timeline (reporting from 11 Sep 2026, full from 11 Dec 2027). | SECURITY.md (vulnerability handling), release process |
| L3  | **AI Act art. 50(2)**           | Publisher is a deployer of third-party models (Ollama local, codai gateway). Must hub-generated text (chat answers, coach notification) carry machine-readable marking, or does the upstream provider's marking suffice? Effect of the AI Omnibus grace period (2 Dec 2026). Is the art. 50(1) notice as implemented sufficient?                                                                                                                                                                                                                                                                            | AI-DISCLOSURE.md; `src/components/ai/ai-consent.tsx`  |
| L4  | **DSA trader / classification** | Is the publisher a "trader" (individual, free apps, later paid cloud)? Confirm mere-conduit classification of the relay/push services and the micro-enterprise exemption (art. 19). Is a phone number needed on `/legal`?                                                                                                                                                                                                                                                                                                                                                                                   | DSA-CONTACT.md, `/legal`                              |
| L5  | **Romanian consumer law**       | Free app + later paid web subscription: OUG 34/2014 (information, 14-day withdrawal, art. 11¹ withdrawal button), OUG 141/2021 (digital content conformity, including for "free" content paid with data), Law 363/2007, ANPC/SAL information, price-change notice. Do the apps need consumer information while free?                                                                                                                                                                                                                                                                                        | TERMS-CLOUD-DRAFT.md §3, §10; future checkout         |
| L6  | **Export of data**              | Is the encrypted whole-hub backup (owner only) a sufficient portability mechanism (art. 20) for members, or must each member get a self-service export (e.g. nutrition journal CSV)? Data Act Ch. VI switching: applicable to Vatra Cloud given it holds no customer data?                                                                                                                                                                                                                                                                                                                                  | `/privacy` "Export and delete"                        |
| L7  | **Children**                    | Child profiles created by the hub owner: household exemption (art. 2(2)(c)) vs. publisher duties; digital age of consent in Romania (default 16); store age ratings and Apple Kids / Google Families policies; nutrition journal for minors.                                                                                                                                                                                                                                                                                                                                                                | PRIVACY-APPS.md §8                                    |
| L8  | Roles                           | Hub owner as controller vs. publisher; is the household exemption lost when the owner invites guests or runs it for a small office? Does the publisher become a processor for anything hub-side (it does not receive data)?                                                                                                                                                                                                                                                                                                                                                                                 | PRIVACY-APPS.md §2, `/privacy`                        |
| L9  | Transfers                       | APNs/FCM: processors or independent controllers? Reliance on EU-US DPF given pending appeal C-703/25 P; SCC fallback text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | PRIVACY-APPS.md §4, PRIVACY-CLOUD.md §4               |
| L10 | Legitimate interest             | Balancing test for abuse-prevention logs (IP, hub id, 30 days).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | PRIVACY-CLOUD.md §3, §5                               |
| L11 | Account deletion                | Owner cannot self-delete (must reset the hub / transfer ownership). Acceptable for Google Play and Apple 5.1.1(v)? Apps have no in-app delete button yet — they link to the hub; is "open your hub in a browser" enough for Play's in-app path?                                                                                                                                                                                                                                                                                                                                                             | `/account/delete`, `src/lib/account/delete.ts`        |
| L12 | Audit log after deletion        | We keep "account deleted" + user id for 30 days live, then an archive on the hub (indefinite). Lawful under art. 17(3)? Should the archive be pruned?                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `src/lib/audit-retention.ts`                          |
| L13 | Safe harbour                    | Enforceability of SECURITY.md safe-harbour language in Romania (Criminal Code art. 360–365 on illegal access).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | SECURITY.md                                           |
| L14 | Licences                        | Confirm the NOTICE allow-list additions **OFL-1.1** (Inter fonts), **MIT-0** (nodemailer), **Zlib** (pako, `MIT AND Zlib`), and that **MPL-2.0** files (noVNC, web-push) shipped unmodified meet MPL notice duties; `node-forge` taken under BSD-3-Clause from `BSD-3-Clause OR GPL-2.0`; `caniuse-lite` CC-BY-4.0 attribution via NOTICE.md. AGPL-3.0 §13 "source to network users" satisfied by `/licenses` + `VATRA_SOURCE_URL` once the repository is public?                                                                                                                                           | `src/lib/legal/notice-core.ts`, `/licenses`           |
| L15 | codai as processor              | The publisher's own codai gateway processes coach facts: DPA / retention / no-training statement needed?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | AI-DISCLOSURE.md                                      |
| L16 | ePrivacy                        | Hub sets only strictly necessary cookies (session, locale, appearance, sidebar state). Confirm no consent banner needed (Law 506/2004 art. 4(5)).                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Hub                                                   |

## Owner actions

The only values that are genuinely not available yet. Each is stated once in the documents
("owner action") rather than as a scattered TODO; every other legal value is filled with a true,
published one. Set the env override where a mechanism exists so a fork can supply its own.

| #   | Action                                                                                                           | Where it lands                                                 | Why it is still open                                       |
| --- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------- |
| A1  | Supply a postal address (P.O. box or equivalent) and, optionally, a phone (E.164)                                | `/legal`, all docs, DSA-CONTACT.md                             | Not obtained yet                                           |
| A2  | Deploy `vatra.dragoscatalin.ro` and switch every base URL to it                                                  | store listings, `DEFAULT_PUBLIC_URL`, security.txt `Canonical` | Domain registered, no server deployed                      |
| A3  | Set Cloud Logging retention on `dragos-devcloud` to 30 days                                                      | Vatra Cloud logs                                               | Must match the retention stated in PRIVACY-CLOUD.md §5     |
| A4  | Confirm the public source repository name (today `github.com/dragos-catalin/vmui`; private)                      | `/licenses`, security.txt `Policy`                             | AGPL §13 source offer needs a reachable URL                |
| A5  | Renew `security.txt` `Expires` (currently 2027-11-07) and publish it at the `Canonical` URL                      | `public/.well-known/security.txt`                              | Yearly renewal                                             |
| A6  | Provide the release version/commit for the `/licenses` page                                                      | `/licenses`                                                    | Set from the image build (`VATRA_VERSION`, `VATRA_COMMIT`) |
| A7  | Provision the mailboxes `privacy@`, `security@` and `support@dragoscatalin.ro`                                   | published contacts                                             | Values are fixed; inbound delivery must exist              |
| A8  | Store-account items (out of scope for this document): Play account/keystore, App Store record, Authenticode cert | store consoles                                                 | Not a legal-document gap                                   |

## Closed 2026-12-13

Replaced with the value that is true today, discovered from the repo:

- **Emails:** `privacy@dragoscatalin.ro` (data protection), `security@dragoscatalin.ro` (security),
  `support@dragoscatalin.ro` (support, published in the store listings). No longer marked placeholders.
- **Public URL:** the demo hub `https://vatra-demo-oouyuce4fq-lm.a.run.app` (answers 200, used by
  the Google Play listing); the product domain is an owner action (A2).
- **Source URL:** `https://github.com/dragos-catalin/vmui` (the git remote and every release/HAOS
  manifest), replacing the incorrect `dragoscatalin/vatra`.
- **Cloud hostnames:** `relay.` / `push.` / `acme.` / `<hubId>.vatra.dragoscatalin.ro` filled in place
  of `<domain>`.
- **Account deletion:** the live URL is `/account/delete` on the hub and
  `https://vatra-demo-oouyuce4fq-lm.a.run.app/account/delete` publicly.
- **Android privacy facts:** no `ACCESS_BACKGROUND_LOCATION` (foreground-only presence), location
  sent to the hub only as "home"/"away", CAMERA for QR pairing only, no ads/analytics/crash SDK —
  the legal texts match the 2026-12-13 Play submission.
- **Retention:** audit log 30 days (`src/lib/audit-retention.ts`), sessions 30 days
  (`src/lib/auth.ts` `SESSION_DAYS`) — the numbers stated are the code's.

## Closed 2026-12-14 (agent pass — drafting, verification, URL/page proofs)

Not legal advice. This pass only did work that is drafting, making two documents agree, filling a
verifiable fact, or proving a page/URL works. Every legal interpretation or sign-off is still in
**Lawyer questions** (L1–L16) and is untouched.

### A1–A8 classification

No A-item needs a lawyer; most need the owner because the value does not exist yet. The honest split:

| #   | Owner action                                    | Classification                | What is true today / what remains                                                                                                                                                                                                                                                                          |
| --- | ----------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | postal address (+ optional phone)               | **OWNER-ONLY** (unknown fact) | No value exists to fill. Already a visible placeholder on `/legal` and named once in every doc; do NOT invent one.                                                                                                                                                                                         |
| A2  | deploy `vatra.dragoscatalin.ro`, move base URLs | **OWNER-ONLY** (deploy)       | Domain is dead (**NXDOMAIN**, measured 2026-12-14). Legal URLs correctly stay on the demo hub; no doc claims it is live (re-checked).                                                                                                                                                                      |
| A3  | set Cloud Logging retention to 30 days          | **OWNER-ONLY** (console)      | Docs already state 30 days; only the `dragos-devcloud` log-bucket value remains.                                                                                                                                                                                                                           |
| A4  | confirm the public source repository name       | **AGENT-VERIFIED** (part)     | `github.com/dragos-catalin/vmui` agrees in `config.ts`, `license-policy.md`, `security.txt` `Policy` and `NOTICE`. Making it _reachable_ (public) is OWNER — AGPL §13.                                                                                                                                     |
| A5  | renew `security.txt` `Expires`                  | **OWNER-ONLY** (yearly)       | Current value `2027-11-07T00:00:00.000Z` is valid today; only a calendar reminder remains.                                                                                                                                                                                                                 |
| A6  | version/commit for `/licenses`                  | **AGENT-PARTIAL**             | `VATRA_VERSION` is wired (`next.config.ts` reads `package.json`); `VATRA_COMMIT` is **read but set nowhere** (`config.ts:72`), so the page shows "not recorded". One-line build-config fix remains (outside this pass's file set).                                                                         |
| A7  | provision the mailboxes                         | **OWNER-ONLY** (mail hosting) | Values are fixed and consistent across pages, docs and listings; inbound delivery is not verifiable from the repo.                                                                                                                                                                                         |
|     | (measured)                                      | 2026-12-14                    | The zone **does** route mail: MX `mx.fabricai.ro` (prio 10) and SPF `v=spf1 mx -all`, so `@dragoscatalin.ro` is served by that host and only it may send. What a repo cannot answer is whether `privacy@`, `security@` and `support@` exist and reach a human — that is the owner's one-line confirmation. |
| A8  | store-account items                             | **OUT OF SCOPE**              | Not a legal-document gap (Play/App Store accounts, keystores, Authenticode cert).                                                                                                                                                                                                                          |

### Page probes — demo hub `https://vatra-demo-oouyuce4fq-lm.a.run.app` (VERIFIED 2026-12-14)

| Route                       | Status | Note                                                                                                                                                           |
| --------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/privacy`                  | 200    | store privacy-policy URL                                                                                                                                       |
| `/legal`                    | 200    | DSA contact page                                                                                                                                               |
| `/licenses`                 | 200    |                                                                                                                                                                |
| `/account/delete`           | 200    | store account-deletion URL                                                                                                                                     |
| `/.well-known/security.txt` | 200    | RFC 9116                                                                                                                                                       |
| `/support`                  | 307    | **live hub predates the allow-list entry** → redirects to `/sign-in`. The repo (`src/proxy.ts`) already allows `/support`; the next demo-hub deploy serves it. |
| `/terms`                    | 307    | **no such page on the live hub yet** — the repo now serves it (`src/app/(legal)/terms` + `/terms` in `src/proxy.ts`); the next demo-hub deploy serves it.      |
| `/`                         | 307    | app shell requires a session (expected)                                                                                                                        |

**Proxy allow-list verdict (VERIFIED):** `PUBLIC_PREFIXES` in `src/proxy.ts` covers exactly the
store-visible legal paths — `/privacy`, `/legal`, `/licenses`, `/support`, `/account/delete` and
`/.well-known/security.txt` — so a fresh build serves all of them without a session.

### EN/RO parity (VERIFIED)

`node .copilot-tmp/parity.mjs` (flattens both files): `messages/legal/en.json` **151 keys** =
`messages/legal/ro.json` **151 keys**, **0** keys only in one locale, **0** shape mismatches
(`PARITY: OK`). No user-visible legal string is hard-coded: the `(legal)` pages and
`legal-bits.tsx` / `delete-account-card.tsx` render only `t()` / `getTranslations()` values.

### Legal/store URL gate — **FAILS** (VERIFIED)

`node scripts/ci/check-legal-urls.mjs` → exit **1**, **14 findings**. The allowed base
(`DEFAULT_PUBLIC_URL` = the demo hub) disagrees with the host named by:

- `store/listing/microsoft-store.en.json` + `.ro.json` (privacy / support / marketing)
- `apps/desktop/store/partner-center.json` (privacy / support / website / installer)
- `apps/desktop/store/winget/manifests/v/Vatra/Vatra/0.4.0/Vatra.Vatra.locale.en-US.yaml` (Publisher / Support / Privacy / Package)

All name the **un-deployed** product domain `vatra.dragoscatalin.ro`. These files are **another
agent's** (read-only here) — reported, not edited. Fix: switch them together
(`scripts/ops/map-vatra-domain.ps1`) or deploy the domain; do not edit one listing.

### Contradictions found (all outside this pass's file set — reported, not edited)

1. **Google Play Data safety disagrees with itself.** `apps/android/store/play.json` declares
   location (approximate + precise) and `deviceOrOtherIDs` as **collected: true**; the mirror
   `store/listing/google-play.en.json` declares the same rows **collected: false** (with
   `deviceOrOtherIDs.shared: true`). Play treats "shared" as a subset of "collected", so the mirror
   is the likely-wrong side. Owner to reconcile; `play.json` is the declared source of truth.
2. **App disclosure string still promises background location.** `apps/android/app/src/main/res/values/strings.xml`
   (and `apps/ios/Shared/Localizable.xcstrings`) say the app "uses your location **in the background,
   even when the app is closed**", while the manifest ships **no** `ACCESS_BACKGROUND_LOCATION` and
   `PRIVACY-APPS.md` §3 / `play.json` say foreground-only. The privacy docs, not the strings, match
   the code. Owner to correct the strings (or re-introduce the permission — a lawyer/product call).

**Android privacy facts re-verified against the code:** `AndroidManifest.xml` requests CAMERA,
POST_NOTIFICATIONS, USE_FULL_SCREEN_INTENT, NFC, ACCESS_COARSE/FINE_LOCATION — **no**
`ACCESS_BACKGROUND_LOCATION`; `PRIVACY-APPS.md` §3 states exactly this.

### Edits made in this pass

- `PRIVACY-APPS.md` — corrected the stale "fillable `[brackets]`" header line (none remain); mirrored
  the EN transfer-mechanism lawyer note (EU-US DPF certified, pending appeal C-703/25 P) into the RO
  section so the two halves of the policy agree.
- `DSA-CONTACT.md` — added the "Telefon" line to the RO half (the EN half already had it).
- `store/README.md` — added a "Current state (2026-12-14)" note: the served base is the demo hub, the
  MS/winget files name the dead product domain, and the gate fails on them.

### Still open for a lawyer (unchanged, exact questions in "Lawyer questions")

L1–L16. The most store-submission-critical: **L11** (is a web `/account/delete` URL — no in-app
delete button — acceptable for Play's in-app deletion path and Apple 5.1.1(v)?) and **L2** (CRA
product class). Neither is answerable by an agent.
