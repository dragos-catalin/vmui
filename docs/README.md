# Documentation

The index of everything worth reading. One line per entry: what it is and when to open it.
New to Vatra? Start with [INSTALL.md](INSTALL.md). The repository brief an agent reads before
changing anything is [../AGENTS.md](../AGENTS.md).

## Start here

- [INSTALL.md](INSTALL.md) — install the hub (Pi image, x86 image, Docker, Home Assistant add-on), the desktop app and the phone apps, then claim the hub and pair devices.
- [../README.md](../README.md) — what Vatra is, the stack, and the home / agent (MCP) surfaces.
- [../AGENTS.md](../AGENTS.md) — the repository guide (conventions, cloud providers, i18n, the home access model).
- [product/PLAN.md](product/PLAN.md) — from a home install to a self-hosted product: goal, owner decisions, phases P0–P11.

## Product

- [product/PLAN.md](product/PLAN.md) — canonical product plan, decisions and phases.
- [product/os-ab.md](product/os-ab.md) — A/B OS updates (Pi tryboot, x86 systemd-boot, Rugix Ctrl): layout, update flow, board QA.
- [product/cloud/CONTRACT.md](product/cloud/CONTRACT.md) — the Vatra Cloud wire contract (SNI relay, push relay, ACME proxy).
- [product/AUDIT-2026-12-13-publish-readiness.md](product/AUDIT-2026-12-13-publish-readiness.md) — per-store publish readiness (Windows/Linux/macOS/Android/iOS), the asset matrix and the ranked program.
- [product/TRACKER.csv](product/TRACKER.csv) — product/store plan tracker (a generated view; the ledger is `VMUI.ledger.jsonl`).

## Operations

- [home-assistant.md](home-assistant.md) — Home Assistant setup, add-ons, Tailscale, custom domain — and the traps that took the appliance down.
- [fleet.md](fleet.md) — every machine on the tailnet: how to reach it and what it is for.
- [git-forge.md](git-forge.md) — the private Forgejo git server on homepi and its 3-2-1 backup.
- [performance.md](performance.md) — performance gate, hook and CI budgets.
- [local-kvm-windows.md](local-kvm-windows.md), [local-kvm-ubuntu.md](local-kvm-ubuntu.md), [local-kvm-macos.md](local-kvm-macos.md) — running a guest OS under local KVM (QEMU / Hyper-V): architecture and troubleshooting.
- [nutrition-codai-phone.md](nutrition-codai-phone.md) — the nutrition contract between the codai phone assistant and the hub.

## Reference

- [api/app-openapi.json](api/app-openapi.json) — the native apps' API v1 (OpenAPI 3.1), generated from `defineRoute`; golden fixtures in `api/fixtures/`.
- [../brand/BRAND.md](../brand/BRAND.md) — the brand pack (mark, tokens, motion, icons). Never hand-edit `brand/dist/**`; run the brand scripts and the contrast gate.
- [../SECURITY.md](../SECURITY.md) — security policy: supported versions, coordinated disclosure, safe harbour.
- [../NOTICE.md](../NOTICE.md) — third-party licences shipped in the hub (AGPL-3.0 hub, MIT firmware/SDK).

## Legal

Drafts and the source behind the public hub pages (`/privacy`, `/legal`, `/licenses`, `/support`,
`/account/delete`). All are **DRAFT** until a lawyer signs them off — see
[legal/LAWYER-CHECKLIST.md](legal/LAWYER-CHECKLIST.md) for the open questions and the placeholders
the publisher must fill before store launch.

- [legal/PRIVACY-APPS.md](legal/PRIVACY-APPS.md) — privacy policy for the Android/iOS/Windows apps (source of the `/privacy` app sections).
- [legal/PRIVACY-CLOUD.md](legal/PRIVACY-CLOUD.md) — privacy notice for Vatra Cloud (source of the `/privacy` cloud section).
- [legal/TERMS-CLOUD-DRAFT.md](legal/TERMS-CLOUD-DRAFT.md) — Vatra Cloud terms of service (beta draft).
- [legal/DSA-CONTACT.md](legal/DSA-CONTACT.md) — Digital Services Act points of contact (also served at `/legal`).
- [legal/AI-DISCLOSURE.md](legal/AI-DISCLOSURE.md) — AI disclosure and consent (AI Act art. 50).
- [legal/license-policy.md](legal/license-policy.md) — licence policy (AGPL hub, MIT firmware/SDK).

## Build infrastructure

- [devcloud/PLAN.md](devcloud/PLAN.md) — the devcloud execution + own-CI plan.
- [devcloud/ci-runners.md](devcloud/ci-runners.md) — CI runners.
- [devcloud/turbo-cache.md](devcloud/turbo-cache.md) — Turborepo remote cache.
- [devcloud/RESEARCH.md](devcloud/RESEARCH.md), [devcloud/PERF-CONFIG-2026-11-21.md](devcloud/PERF-CONFIG-2026-11-21.md), [devcloud/needs-per-repo-2026-11-25.md](devcloud/needs-per-repo-2026-11-25.md) — research and measurements behind the plan.
- [devcloud/ADR-0003-macos-ios.md](devcloud/ADR-0003-macos-ios.md), [devcloud/ADR-0004-repo-profiles-and-placement.md](devcloud/ADR-0004-repo-profiles-and-placement.md) — devcloud decisions.

## Audits & trackers

- [ui/AUDIT-2026-10-18.md](ui/AUDIT-2026-10-18.md) — UI, brand and performance audit.
- Trackers are **generated views** of an append-only `*.ledger.jsonl`; never edit a CSV by hand. Record with `node scripts/track.mjs add|set|close|note` and the views regenerate:
  - [VMUI.csv](VMUI.csv) / [VMUI.md](VMUI.md) — the master tracker, from `VMUI.ledger.jsonl`.
  - [product/TRACKER.csv](product/TRACKER.csv), [devcloud/TRACKER.csv](devcloud/TRACKER.csv), [desktop/TRACKER.csv](desktop/TRACKER.csv), [ui/TRACKER.csv](ui/TRACKER.csv).

## Convention

A decision that is expensive to reverse is written as an ADR (Context, Decision, Consequences).
Product/cloud and devcloud ADRs live next to their plans (`product/`, `devcloud/`) until a
top-level `docs/adr/` is needed.
