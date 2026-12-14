# Runbook — submit Vatra to `microsoft/winget-pkgs`

How the Vatra Windows desktop app (Tauri 2, NSIS installer, per-user) becomes
installable with `winget install Vatra.Vatra -e`. This is the **community
repository** route (`microsoft/winget-pkgs`); it is separate from the Microsoft
Store (Partner Center — see `apps/desktop/store/partner-center.json`).

- Package identifier: **`Vatra.Vatra`**
- Manifest root in the repo: `apps/desktop/store/winget/manifests/v/Vatra/Vatra/<version>/`
- Upstream path in `winget-pkgs`: `manifests/v/Vatra/Vatra/<version>/`
- Manifest schema: **1.12.0** (the version shipped with Windows Package Manager
  1.12; winget-pkgs validates against it)

The `v/` is the first letter of the publisher folder `Vatra`
(`manifests/<letter>/<publisher>/<package>/<version>`). `PackageIdentifier`,
`PackageVersion` and the folder path must agree exactly.

## 0. One-time prerequisites

1. A GitHub account and a build of the installer.
2. **Sign the Microsoft CLA** (first PR only). The `microsoft-github-policy-service`
   bot comments on your first PR; reply in a PR comment with either
   `@microsoft-github-policy-service agree company="Vatra"` or, as an individual,
   `@microsoft-github-policy-service agree`. This is one-time.
3. A **GitHub PAT with the `public_repo` scope** for the `wingetcreate submit`
   route (create forks + PRs on a public repo). Classic tokens are simplest and
   are what Microsoft's docs recommend; store it as an env var, never commit it:
   ```powershell
   $env:GITHUB_PAT = '<token>'   # do not echo, do not commit
   ```
4. `wingetcreate` (only for the automated routes):
   ```powershell
   winget install Microsoft.WingetCreate
   ```
   Note: `winget.exe` already ships in the App Installer. As of wingetcreate
   **v1.12.13**, there is **no `validate` verb** — validation is done with
   `winget validate` (step 2).

## 1. Build the installer and fill the two release-time tokens

The installer URL and its SHA-256 do not exist until the installer is built and
served, so the manifests carry two template tokens:

- `${VATRA_WINDOWS_INSTALLER_URL}`
- `${VATRA_WINDOWS_INSTALLER_SHA256}`

`winget validate` **rejects the manifests while those tokens are present** (it is
the only thing that fails — everything else validates clean). Fill them with:

```powershell
# build the NSIS bundle (per-user), from the repo root
pnpm --filter @vmui/desktop exec tauri build

# compute the real SHA-256 and (re)write the four manifest files — dry run first
pwsh -NoProfile -File scripts/ops/publish-winget.ps1 `
  -InstallerPath apps/desktop/src-tauri/target/release/bundle/nsis/Vatra_0.4.0_x64-setup.exe `
  -Url "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe"

# review the printed files, then apply
pwsh -NoProfile -File scripts/ops/publish-winget.ps1 `
  -InstallerPath apps/desktop/src-tauri/target/release/bundle/nsis/Vatra_0.4.0_x64-setup.exe `
  -Url "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe" -Apply
```

The script writes nothing (and exits non-zero) if the installer is missing, so it
can never emit a fake hash. **The `-Url` must serve the byte-identical file** — a
vanity/redirector URL is rejected by the pipeline (`Validation-Indirect-URL`), and
a URL + hash mismatch is reported as `Error-Hash-Mismatch`.

> The owner must confirm the download host. `partner-center.json` and the locale
> manifests currently assume the `vatra.dragoscatalin.ro` host; change it in one
> place (the script's `-Url` and `apps/desktop/store/winget/manifests/.../Vatra.Vatra.locale.en-US.yaml`).

### 1.1 The 0.4.0 installer already exists (no rebuild needed for this release)

The 0.4.0 release build ran 2026-12-13 in the leased slot `E:\gh\.wt\vmui\release`, so the installer
is absent from the shared checkout but present there:

```
E:\gh\.wt\vmui\release\apps\desktop\src-tauri\target\release\bundle\nsis\Vatra_0.4.0_x64-setup.exe
```

| Fact    | Value                                                               | How                              |
| ------- | ------------------------------------------------------------------- | -------------------------------- |
| Bytes   | `2 354 729`                                                         | `Get-Item … .Length`, 2026-12-14 |
| SHA-256 | `FE022FC9D12CFBEBCA073B0D21025D84109EDDF4BFB45A225AF8D3FB7BA21F3DA` | `Get-FileHash -Algorithm SHA256` |

The two commands that finish the manifest, once the file is hosted at the URL you will submit with:

```powershell
# 1) dry run — prints the real SHA-256 and the four files it would write, writes nothing
pwsh -NoProfile -File scripts/ops/publish-winget.ps1 `
  -InstallerPath E:\gh\.wt\vmui\release\apps\desktop\src-tauri\target\release\bundle\nsis\Vatra_0.4.0_x64-setup.exe `
  -Url "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe"

# 2) apply — writes Vatra.Vatra.yaml + .installer.yaml + locale.en-US + locale.ro-RO
pwsh -NoProfile -File scripts/ops/publish-winget.ps1 `
  -InstallerPath E:\gh\.wt\vmui\release\apps\desktop\src-tauri\target\release\bundle\nsis\Vatra_0.4.0_x64-setup.exe `
  -Url "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.4.0_x64-setup.exe" -Apply
```

**Host decision (same one as the Microsoft Store — see
`microsoft-store-submission.md` §3.1).** `-Url` must serve the **byte-identical** file over HTTPS and
come **directly** from the publisher (a redirector/vanity URL fails `Validation-Indirect-URL`). The
product domain `vatra.dragoscatalin.ro` does **not resolve yet** (measured 2026-12-14), so until it
serves the installer under `/download/windows/`, the manifest cannot be completed. The
`winget-submission` PR cannot be opened before the URL answers with the exact bytes; keep the two
tokens in place meanwhile (that is why `winget validate` fails today — it is the ONLY failure).

## 2. Validate locally (required before submitting)

```powershell
winget validate --manifest apps\desktop\store\winget\manifests\v\Vatra\Vatra\0.4.0
```

Expected on success: `Manifest validation succeeded.` (exit 0). If it fails, the
error names the file, field and line; fix and re-run.

## 3. Submit — Route A: `wingetcreate` (automated)

```powershell
# submit the prepared manifests (forks winget-pkgs, pushes, opens the PR)
wingetcreate submit --token $env:GITHUB_PAT `
  apps\desktop\store\winget\manifests\v\Vatra\Vatra\0.4.0
```

For a **later version** you can let wingetcreate recompute the URL + hash from the
live installer (it downloads both installers, computes SHA-256, updates the
manifest, and submits):

```powershell
wingetcreate update Vatra.Vatra --version 0.5.0 `
  --urls "https://vatra.dragoscatalin.ro/download/windows/Vatra_0.5.0_x64-setup.exe" `
  --submit --token $env:GITHUB_PAT
```

## 3. Submit — Route B: manual fork + PR with `gh`

Use this when you want to control the diff or do not have wingetcreate. Do **not**
clone the whole repo (it has hundreds of thousands of files):

```powershell
# fork once
gh repo fork microsoft/winget-pkgs --clone=false

# sparse clone of only the Vatra folder
gh repo clone <your-account>/winget-pkgs -- --filter=blob:none --no-checkout
Set-Location winget-pkgs
git sparse-checkout set manifests/v/Vatra
git checkout
git checkout -b Vatra.Vatra-0.4.0

# copy the four validated files in
$src = 'E:\gh\vmui\apps\desktop\store\winget\manifests\v\Vatra\Vatra\0.4.0'
$dst = 'manifests\v\Vatra\Vatra\0.4.0'
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item "$src\*.yaml" $dst

# commit + push + PR  (ONE package version per PR)
git add manifests/v/Vatra/Vatra/0.4.0
git commit -m "New package: Vatra.Vatra version 0.4.0"
git push -u origin Vatra.Vatra-0.4.0
gh pr create --repo microsoft/winget-pkgs `
  --title "New package: Vatra.Vatra version 0.4.0" `
  --body "Adds Vatra 0.4.0 (Tauri NSIS, per-user). First submission."
```

PR title conventions used by the repo:

- **first** submission: `New package: Vatra.Vatra version 0.4.0`
- **later** versions: `Update: Vatra.Vatra version 0.5.0`

One package + one version per PR (`PullRequest-Error` otherwise).

## 4. What CI runs

Opening the PR starts an automated validation pipeline (Azure Pipelines). It runs
the manifest against the schema and then **installs the real installer**. It
checks, among others:

- schema compliance (required fields, `ManifestVersion` consistency, path shape —
  `Manifest-Validation-Error` / `Manifest-Path-Error`);
- the `InstallerUrl` is reachable over HTTPS and comes **directly** from the
  publisher (`URL-Validation-Error`, `Validation-Unapproved-URL`,
  `Validation-Indirect-URL`);
- the downloaded file's SHA-256 equals `InstallerSha256`
  (`Error-Hash-Mismatch`, `Validation-Hash-Verification-Failed`);
- the installer installs **silently and unattended** and uninstalls cleanly
  (`Validation-Unattended-Failed`, `Validation-Installation-Error`,
  `Validation-Uninstall-Error`);
- the primary application is found after install (`Validation-Executable-Error`);
- the binaries pass an antivirus / PUA scan (`Binary-Validation-Error`);
- no duplicate `PackageIdentifier` (`PullRequest-Error`).

Moderators review after the pipeline is green; first submissions get extra
scrutiny. A **signed CLA** (section 0) is required before any of this runs.

## 5. Verify the PR passed

```powershell
gh pr checks <pr-number>                                   # CI jobs
gh pr view <pr-number> --json state,labels,mergeStateStatus
```

Green signal — a status label appears on the PR:

- `Azure-Pipeline-Passed` — the test pass finished; waiting for approval.
- `Validation-Completed` — passed and queued for merge.

Red signal — an error label names the failure (`Error-Hash-Mismatch`,
`URL-Validation-Error`, `Binary-Validation-Error`, `Needs-Author-Feedback`, …);
read the label's detail page and the Azure job output. `Needs-Author-Feedback`
closes the PR after 10 days if unaddressed.

After merge, confirm through the public source:

```powershell
winget source update
winget show --id Vatra.Vatra -e
```
