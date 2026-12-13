# winget manifest — Vatra.Vatra

The scoop/winget package manifest for the Vatra Windows desktop app (Tauri 2, NSIS
installer, per-user). Package identifier `Vatra.Vatra`; `winget install --id Vatra.Vatra -e`
(or `winget install vatra` via the `Moniker`).

This folder mirrors the exact layout the winget-pkgs repository expects:

```
manifests/v/Vatra/Vatra/0.4.0/
├── Vatra.Vatra.yaml               # version manifest
├── Vatra.Vatra.installer.yaml     # installer manifest
├── Vatra.Vatra.locale.en-US.yaml  # default locale (en-US)
└── Vatra.Vatra.locale.ro-RO.yaml  # additional locale (ro-RO)
```

Schema: **1.6.0** (`ManifestVersion: "1.6.0"`), the current multi-file manifest scheme
(<https://github.com/microsoft/winget-cli/tree/master/schemas/JSON/manifests>).

## Facts this manifest encodes

| Field                 | Value                                                                       | Source                                                       |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------ |
| PackageIdentifier      | `Vatra.Vatra`                                                               | fixed                                                        |
| PackageVersion         | `0.4.0`                                                                     | `apps/desktop/src-tauri/tauri.conf.json` `version`           |
| InstallerType          | `nullsoft`                                                                  | Tauri NSIS bundle — **winget's enum value is `nullsoft`, there is no `nsis`** |
| Architecture           | `x64`                                                                       | `partner-center.json` `package.architecture`                 |
| Scope                  | `user`                                                                      | `partner-center.json` `package.installScope`                 |
| Silent switch          | `/S` (Silent + SilentWithProgress)                                          | `partner-center.json` `package.silentInstallArgs`            |
| MinimumOSVersion       | `10.0.17763.0` (Windows 10 1809+)                                           | `partner-center.json` `properties.systemRequirements.os`     |
| Publisher              | `Dragos Catalin Vladulescu`                                                 | `partner-center.json` / legal docs                           |
| License                | `AGPL-3.0` (repo `package.json` declares the SPDX `AGPL-3.0-only`)          | `NOTICE.md`, `LICENSE`                                       |
| Moniker                | `vatra`                                                                     | product name                                                 |
| Locales                | `en-US` (default), `ro-RO`                                                  | app ships Romanian + English                                 |

## Step 1 — fill the two placeholders (release workflow / owner)

`Vatra.Vatra.installer.yaml` carries two template tokens that a real submission needs
substituted (they are intentionally invalid until then — see the note below):

- `InstallerUrl` → the versioned, immutable HTTPS URL of the shipped `Vatra_0.4.0_x64-setup.exe`,
  e.g. `https://<product-domain>/download/windows/Vatra_0.4.0_x64-setup.exe`
  (same URL pattern as `partner-center.json` `package.installerUrl`).
- `InstallerSha256` → the SHA-256 of that exact file (64 lowercase hex chars).

The easy way is to let wingetcompute it:

```powershell
# Recomputes InstallerUrl + InstallerSha256 from the live URL and bumps the version.
wingetcreate update Vatra.Vatra --version 0.4.0 --urls "https://<product-domain>/download/windows/Vatra_0.4.0_x64-setup.exe" --submit
```

Or compute the hash locally and paste it:

```powershell
(Get-FileHash .\Vatra_0.4.0_x64-setup.exe -Algorithm SHA256).Hash.ToLower()
```

> **Why the placeholders do not validate as-is.** `wingetvalidate` requires `InstallerUrl` to
> match `^https?://.+` and `InstallerSha256` to be 64 hex characters, so the schema flags the two
> `${...}` tokens until Step 1 is done. The files still parse as YAML; only the schema check
> complains. This is deliberate: the URL and hash only exist after the installer is built and
> uploaded, and hard-coding a stale hash is worse than a loud placeholder.

## Step 2 — validate locally

```powershell
# winget ships with App Installer; wingetcreate via: winget install Microsoft.WingetCreate
winget validate --manifest .\manifests\v\Vatra\Vatra\0.4.0
# or
wingetcreate validate .\manifests\v\Vatra\Vatra\0.4.0
```

`winget validate` must exit 0 **after** Step 1. It will report the two pattern errors before.

## Step 3 — submit

Two equivalent routes:

```powershell
# A) wingetcreate builds the PR for you (needs a GitHub PAT with public_repo on a fork of microsoft/winget-pkgs)
wingetcreate submit --token <GITHUB_PAT> .\manifests\v\Vatra\Vatra\0.4.0
```

```text
# B) Manual fork + PR to https://github.com/microsoft/winget-pkgs
1. Fork microsoft/winget-pkgs.
2. Copy this folder to manifests/v/Vatra/Vatra/0.4.0/ on a branch.
3. Open a PR titled: New version: Vatra.Vatra version 0.4.0
   The automated moderation pipeline validates the manifest, downloads the installer,
   verifies the SHA-256 and (for an NSIS installer) inspects the silent install.
```

## What the owner must provide

1. **The product domain** (`<product-domain>`) and the versioned HTTPS download URL it serves.
2. **The installer hash** (or run `wingetcreate update …`).
3. **A GitHub account/PAT** for the `wingetcreate submit` route (the winget-pkgs PR is public).
4. Optional: confirm `vatra.dragoscatalin.ro` (or the chosen domain) is the Publisher/Privacy/Support
   URL host used above.
