# winget manifest — Vatra.Vatra

The winget package manifest for the Vatra Windows desktop app (Tauri 2, NSIS
installer, per-user). Package identifier `Vatra.Vatra`;
`winget install --id Vatra.Vatra -e` (or `winget install vatra` via the Moniker).

The full submission procedure is in
[`docs/runbooks/winget-submission.md`](../../../../docs/runbooks/winget-submission.md).

This folder mirrors the exact layout the winget-pkgs repository expects:

```
manifests/v/Vatra/Vatra/0.4.0/
├── Vatra.Vatra.yaml                # version manifest
├── Vatra.Vatra.installer.yaml      # installer manifest
├── Vatra.Vatra.locale.en-US.yaml   # default locale (en-US)
└── Vatra.Vatra.locale.ro-RO.yaml   # additional locale (ro-RO)
```

Schema: **1.12.0** (`ManifestVersion: 1.12.0`) — the current multi-file manifest
scheme shipped with Windows Package Manager 1.12 and validated by winget-pkgs.

## Facts this manifest encodes

| Field                  | Value                                    | Source                                                                       |
| ---------------------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| PackageIdentifier      | `Vatra.Vatra`                            | verified unused (`winget search --id Vatra.Vatra -e` → "No package found")   |
| PackageVersion         | `0.4.0`                                  | `apps/desktop/src-tauri/tauri.conf.json` `version`                           |
| InstallerType          | `nullsoft`                               | Tauri NSIS bundle — winget's enum has no `nsis` value                        |
| Architecture           | `x64`                                    | `partner-center.json` `package.architecture`                                 |
| Scope                  | `user`                                   | `tauri.conf.json` `bundle.windows.nsis.installMode = "currentUser"`          |
| Silent switch          | `/S`                                     | Nullsoft default                                                             |
| MinimumOSVersion       | `10.0.17763.0` (Windows 10 1809+)        | `partner-center.json` `properties.systemRequirements.os`                     |
| ReleaseDate            | `2026-10-18`                             | `CHANGELOG.md` 0.4.0                                                         |
| AppsAndFeaturesEntries | `DisplayName: Vatra`, `Publisher: Vatra` | ARP values written by NSIS (`productName` / `bundle.publisher`)              |
| Publisher              | `Vatra`                                  | matches ARP and the `Vatra.Vatra` identifier                                 |
| License                | `AGPL-3.0-only`                          | root `package.json` `license`                                                |
| Moniker                | `vatra`                                  | product name                                                                 |
| Locales                | `en-US` (default), `ro-RO`               | app ships Romanian + English                                                 |
| ElevationRequirement   | **omitted on purpose**                   | fixed per-user, non-elevating installer — no enum value fits; see note below |

**Why `ElevationRequirement` is omitted.** The installer is per-user
(`installMode: currentUser`) and never requests elevation. Of winget's three
values, `elevationRequired` is false, `elevatesSelf` is false (there is no
runtime elevation logic), and `elevationProhibited` would make winget refuse the
install when run from an elevated shell (and can fail the repository's admin
install scan). `Scope: user` is the correct, sufficient signal.

## The two release-time tokens

`Vatra.Vatra.installer.yaml` carries two tokens that only exist once the installer
is built and served:

- `InstallerUrl` → the versioned HTTPS URL of the shipped installer
- `InstallerSha256` → the SHA-256 of that exact file (64 hex chars, uppercase)

`winget validate` fails while they are present (and **only** then — everything
else validates clean). Fill them with the release script, which computes the real
hash from the built installer and writes all four files:

```powershell
# dry run (default): prints the hash and the files it would write
pwsh -NoProfile -File scripts/ops/publish-winget.ps1 `
  -InstallerPath apps/desktop/src-tauri/target/release/bundle/nsis/Vatra_0.4.0_x64-setup.exe `
  -Url "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe"

# add -Apply to write the files
```

Or let wingetcreate recompute both from the live URL:

```powershell
wingetcreate update Vatra.Vatra --version 0.4.0 `
  --urls "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe" `
  --submit --token $env:GITHUB_PAT
```

## Validate locally

```powershell
winget validate --manifest apps\desktop\store\winget\manifests\v\Vatra\Vatra\0.4.0
```

Expected once the tokens are filled: `Manifest validation succeeded.` (exit 0).
(wingetcreate v1.12.x has no `validate` verb — use `winget validate`.)

## Submit

See [`docs/runbooks/winget-submission.md`](../../../../docs/runbooks/winget-submission.md)
for the `wingetcreate submit` route, the manual `gh` fork + branch + PR route, the
CLA requirement, the CI pipeline and how to verify the PR passed.

## What the owner must provide

1. The download host that serves the versioned HTTPS installer URL (the manifests
   currently assume `vatra.dragoscatalin.ro`; change it in the publish script's
   `-Url` and in `Vatra.Vatra.locale.en-US.yaml`).
2. A GitHub PAT with the `public_repo` scope for the automated route, and the
   signed Microsoft CLA (first submission only).
