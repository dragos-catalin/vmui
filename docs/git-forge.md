# Git forge (Forgejo) on homepi — private git server + 3-2-1 backup

A self-hosted git server for the private projects, with GitHub kept as the offsite
copy (and unchanged as the deploy/CI gateway). Every repo under `E:\gh` gets a second
remote on the forge, so **nothing depends on a single provider**.

## Why this shape

- **Private projects** get a first-class home on your own hardware (not GitHub), but
  GitHub is _kept_, because several repos' CI/deploys already pull from it — the
  `origin` remote is never touched, we only **add** a `forgejo` remote.
- The forge runs on **homepi** (Raspberry Pi 4B, already 24/7), data on a dedicated
  microSD (`/srv/data`), the compose file on the root USB SSD, so a card swap never
  loses the config.
- **3-2-1**: 3+ copies, on 2+ media, 1 offsite.

```
 copy 1  dragos-pc  E:\gh\*            working copies            (NVMe SSD)
 copy 2  homepi     Forgejo bare repos /srv/data/forge           (microSD, other machine)
 copy 3  GitHub     all 98 repos        (offsite)                (cloud)
 copy 4  GCS        restic snapshots   gs://vatra-offsite-backup/gh  (offsite, cloud)
 copy 5  H:         restic snapshots   H:\restic\gh              (USB HDD, local)
copy 6  USB stick  restic snapshots   F:\restic-gh: the 98 forge repos + E:\gh\codai
                                      (unplugged after each run) (offsite by separation)
```

**Copy 4 (offsite) is live** (2026-12-13): a Google Cloud Storage bucket
`vatra-offsite-backup` (project `dragos-devcloud`, `europe-central2`) holds a restic
repository at `gs://vatra-offsite-backup/gh`. It carries the same crown-jewel set as the
stick (`E:\gh\codai` + the forge git data), so a fire or a theft no longer takes both
local copies at once. It authenticates with **Application Default Credentials**
(`gcloud auth application-default login`) — no secret is stored in `forge.env`.

**Why the stick does not hold all of `E:\gh`:** it was measured at **~385 GB** (2026-12-13,
`.copilot-tmp-archive` alone is 128.8 GB, `.wt` 34.6 GB, `.scratch` 20.4 GB), which does not
fit a 118 GB stick — and those directories are re-creatable. What the stick carries is what
cannot be re-created: **the forge's git data** (98 bare repositories, ~3.3 GB, full history)
and **`E:\gh\codai`** (~62 GB, including the local training artifacts). Everything else can be
re-cloned from the forge or GitHub.

## Components

| Piece                             | Where                                              | What it does                                                     |
| --------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------- |
| `pi/forge/compose.yaml`           | repo -> `/srv/homepi/forge/compose.yaml` on the Pi | Forgejo 17.0.3 container                                         |
| `scripts/forge-deploy.ps1`        | host                                               | deploy/update the container, create admin                        |
| `scripts/forge-init.ps1`          | host                                               | generate API token + register your SSH key (once)                |
| `scripts/forge-mirror.ps1`        | host                                               | push every repo to the forge (branches+tags+LFS)                 |
| `scripts/forge-mirror-task.ps1`   | host                                               | nightly wrapper: mirror + weekly jobs + alerts                   |
| `scripts/forge-install-tasks.ps1` | host                                               | register the `forge-maintenance` scheduled task                  |
| `scripts/forge-integrity.ps1`     | host                                               | `git fsck` over the forge + repo-count check                     |
| `scripts/forge-restic.ps1`        | host+Pi                                            | restic snapshots (Pi card, H:, offsite)                          |
| `scripts/forge-weekly-stick.ps1`  | host                                               | the unplugged-stick weekly copy (forge git data + `E:\gh\codai`) |

## Access

- Web UI: **`https://git.dragoscatalin.ro/`** (Caddy on the Pi, Let's Encrypt cert via the
  Brivio DNS-01 hook — see `pi/publish-git.sh`). Also `http://homepi.taild1532d.ts.net:3000/`
  (LAN + Tailscale) and `http://192.168.100.232:3000/`.
- git over SSH: `ssh://git@homepi.taild1532d.ts.net:2222/<owner>/<repo>.git`
- **One-time DNS step (owner):** the zone `dragoscatalin.ro` is served by Brivio
  (ns1/ns2.fabricai.ro). Add an **A record `git` -> `192.168.100.232`** in the Brivio DNS
  console (the CLI session is expired; `brivio login --device` restores it, then
  `brivio dns record` can add it). Until then, `git.dragoscatalin.ro` resolves only if you
  add it locally, though the cert + vhost are already live and verified.
- Admin user: `dragos` — password + API token in **`.private/forge.env`** (gitignored).
  **Save these in your password manager** — they are not in git.
- Restore password: **`.private/restic-pass`** — without it the restic snapshots are
  unrecoverable. Back it up out-of-band.

## What runs automatically

The scheduled task `forge-maintenance` (daily 03:30, runs whether or not you are
logged on):

1. `forge-mirror.ps1` — push every repo to the forge (skips repos already in sync, so
   codai's 10 GB is only pushed when it actually changed).
2. On **Sundays**: `forge-integrity.ps1` (`git fsck` on the forge) + `forge-restic.ps1 -Local`
   (snapshot the forge to the card, and `E:\gh` to `H:\restic\gh`), + a reminder to run
   the hidden-stick backup.
3. On any failure: an alert (see _Alerts_ below) + `ALERT.txt` + `last-run.json` under
   `.copilot-tmp/forge-mirror/`.

Logs: `.copilot-tmp/forge-mirror/mirror-*.log`, `.copilot-tmp/forge-mirror/task-run.log`.

## Common tasks

```powershell
# status of everything
pwsh -NoProfile -File scripts/forge-deploy.ps1 -Status
pwsh -NoProfile -File scripts/forge-mirror.ps1 -Status      # per-repo in-sync / drift
pwsh -NoProfile -File scripts/forge-restic.ps1 -Status

# sync now (all, or a subset)
pwsh -NoProfile -File scripts/forge-mirror.ps1
pwsh -NoProfile -File scripts/forge-mirror.ps1 -Only codai,vmui
pwsh -NoProfile -File scripts/forge-mirror.ps1 -Verify      # drift report, no push

# integrity + snapshots
pwsh -NoProfile -File scripts/forge-integrity.ps1
pwsh -NoProfile -File scripts/forge-restic.ps1 -Local
pwsh -NoProfile -File scripts/forge-restic.ps1 -Check

# a new repo (fresh clone) is picked up automatically by the next mirror run; to do it now:
pwsh -NoProfile -File scripts/forge-mirror.ps1 -Only <name>
```

## Alerts

Set a channel in `.private/forge.env` (either):

```
FORGE_ALERT_WEBHOOK=https://discord.com/api/webhooks/...      # or Slack/ntfy/vmui webhook
FORGE_ALERT_NTFY=https://ntfy.sh/<your-topic>                 # or a self-hosted ntfy
```

The vmui alert system already supports discord/slack/ntfy/webhook/smtp
(`src/lib/alert-channels.ts`) — point `FORGE_ALERT_WEBHOOK` at one of those.

**ntfy is self-hosted on the Pi** (`pi/ntfy/compose.yaml`, port 8080). Subscribe in the
ntfy phone app to `http://homepi.taild1532d.ts.net:8080/vatra-alerts-<suffix>` (the exact
URL is `FORGE_ALERT_NTFY` in `.private/forge.env`). On the LAN/Tailscale the topic name is
the only secret; add auth (`NTFY_AUTH_DEFAULT_ACCESS=deny-all` + a user) before exposing it
on a public hostname.

## Offsite setup

### Google Cloud Storage (configured)

One command, once the bucket exists (create it in a **billed** project — a project whose
billing account is `closed` refuses bucket creation with HTTP 403):

```powershell
pwsh -NoProfile -File scripts/forge-offsite-setup.ps1 -Provider gcs `
  -Bucket vatra-offsite-backup -CreateBucket     # -CreateBucket creates it via gcloud
```

It writes `RESTIC_REPOSITORY_OFFSITE=gs:<bucket>:/gh` into `.private/forge.env`, clears any
AWS keys, and runs the first backup. `gs:` uses Application Default Credentials, so run
`gcloud auth application-default login` once on the host if the backup fails on auth.
Verify anytime with `scripts/forge-offsite-setup.ps1 -Check`.

### Cloudflare R2 or Backblaze B2 (alternative)

If you would rather not use GCS, the same script drives an S3-compatible bucket:

1. Cloudflare dashboard → **R2** → _Create bucket_ (e.g. `vatra-backup`). Note the
   **S3 endpoint** (`https://<account_id>.r2.cloudflarestorage.com`).
2. R2 → **Manage R2 API Tokens** → _Create API token_ → permissions **Object Read & Write**,
   scoped to that bucket. Copy the **Access Key ID** and **Secret Access Key** (shown once).
3. Write the keys and run the first backup with one command:

```powershell
pwsh -NoProfile -File scripts/forge-offsite-setup.ps1 -Provider r2 `
  -AccountId <account_id> -Bucket vatra-backup -AccessKey <id> -SecretKey <secret>
```

Backblaze B2 is identical with the S3-compatible endpoint
`-Provider b2 -Endpoint s3.<region>.backblazeb2.com`.

Retention is 7 daily / 4 weekly / 6 monthly / 1 yearly, and the run is wired into the
weekly block, so it repeats on its own after the first setup.

## Disaster recovery

Everything is reproducible from `E:\gh` because each repo has all three remotes.

### The PC / E: is lost

1. Install git, the SSH key (`~/.ssh/id_ed25519`), and Tailscale.
2. `git clone ssh://git@homepi.taild1532d.ts.net:2222/dragos/<repo>.git` (the forge) —
   or clone from GitHub, or restore `E:\gh` from the H:/stick restic snapshot:
   `pwsh -File scripts/forge-restic.ps1 -Restore -Snapshot latest -Target E:\gh`
3. `git remote set-url origin <the GitHub url>` to reattach the GitHub remote if needed.

### The Pi / card fails

- The forge is a **mirror**, not the source of truth: recreate it with
  `scripts/forge-deploy.ps1` (after formatting a new card with `pi/sd-as-data.sh`) and
  `scripts/forge-mirror.ps1`. Every repo is still on the PC and GitHub.
- If you want the _history of the forge itself_ (e.g. to recover a repo that was deleted
  everywhere later), restore from the H: or stick restic snapshot.

### A repo was accidentally deleted (on the forge AND pushed empty)

1. Find the last good snapshot: `pwsh -File scripts/forge-restic.ps1 -Status`
2. Restore just that repo from H: or the stick:
   `restic -r H:\restic\gh restore <snapshot> --target C:\tmp\restore --include "E:\gh\<repo>"`
3. Recreate the forge repo and push the restored clone.

### Ransomware / mass corruption on the PC

The H: and stick snapshots are **immutable point-in-time** copies; the forge and GitHub
are server-side. Recover `E:\gh` from the most recent clean snapshot on a clean machine.

### GitHub is gone / account lost

The forge holds every repo (all branches + tags). Re-add a new GitHub remote and push
`--mirror` if you want a new offsite; nothing is lost.

### Forgejo will not start after a power loss

```bash
ssh homepi 'cd /srv/homepi/forge && docker compose logs --tail 50 forgejo'
ssh homepi 'sudo e2fsck -fp /dev/mmcblk0p1'   # unmount /srv/data first if you can
ssh homepi 'cd /srv/homepi/forge && docker compose up -d'
```

## Verification (run these to prove it works)

```powershell
# forge answers
curl.exe -s -o NUL -w "%{http_code}\n" http://homepi.taild1532d.ts.net:3000/api/healthz   # 200
# every repo present on the forge, refs identical
pwsh -NoProfile -File scripts/forge-mirror.ps1 -Verify
# forge objects are structurally sound
pwsh -NoProfile -File scripts/forge-integrity.ps1
# snapshots exist
pwsh -NoProfile -File scripts/forge-restic.ps1 -Status
```

## Known limits / upgrade path

- **microSD durability**: the card's write path is slow (~17 MB/s measured on the Pi's
  SDIO, which fell back to DDR50). Fine for a nightly mirror; a **USB SSD** on a USB3
  port is the recommended upgrade when convenient (much faster + more durable).
- `git-lfs`: marcai/titi/scrin push LFS objects (`git lfs push --all`); the forge runs an
  LFS server (`/data/git/lfs`). Verify with `git lfs ls-files` on a fresh clone.
- The forge is **not** the CI engine yet (`actions ENABLED=false`); GitHub Actions stays
  the CI/deploy path. Enable Forgejo Actions later if you want to move off GitHub CI.
- Offsite is **active on GCS** (`gs:vatra-offsite-backup:/gh`, via ADC). To switch to
  R2/B2 instead, run `scripts/forge-offsite-setup.ps1 -Provider r2|b2 …` (it writes
  `RESTIC_REPOSITORY_OFFSITE` + `AWS_*` to `.private/forge.env`). Either way it is wired
  into the weekly block; check it with `scripts/forge-offsite-setup.ps1 -Check`.
