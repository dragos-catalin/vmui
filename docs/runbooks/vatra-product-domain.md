# Runbook — serve Vatra at the product domain `https://vatra.dragoscatalin.ro`

Purpose: the app stores (Google Play, App Store, Microsoft Store) currently point their legal
URLs at the long demo-hub host `https://vatra-demo-oouyuce4fq-lm.a.run.app`. This runbook makes
the **product domain** serve the same app so the store URLs can be switched to it
(`store/README.md` "External URLs").

Technical ids stay `vmui`; the product name is **Vatra**.

- Project `dragos-devcloud`, region `europe-central2`, service `vatra-demo` (Cloud Run).
- The demo service is the hub image with `VATRA_DEMO=1` (`deploy/demo/README.md`,
  `deploy/demo/cloudrun.yaml`).

---

## Measured current state (VERIFIED 2026-12-13)

| Check               | Command                                                                                   | Result                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Product domain DNS  | `Resolve-DnsName vatra.dragoscatalin.ro -Server 8.8.8.8`                                  | **does not resolve** — only the zone SOA (`dragoscatalin.ro`) is returned, no A/CNAME for `vatra`                   |
| Product domain HTTP | `curl.exe -s -o NUL -w "%{http_code}" https://vatra.dragoscatalin.ro/privacy`             | **000** (connection failed — name does not resolve)                                                                 |
| Demo hub HTTP       | `curl.exe -s -o NUL -w "%{http_code}" https://vatra-demo-oouyuce4fq-lm.a.run.app/privacy` | **200** (live, serving the Vatra privacy page)                                                                      |
| Apex zone           | `Resolve-DnsName dragoscatalin.ro -Server 8.8.8.8`                                        | A `64.29.17.1`, `216.198.79.1` (the dragoscatalin.ro website host); zone served by Brivio, NS `ns1/ns2.fabricai.ro` |

So today: **the demo hub is the only working host**; the product domain is unconfigured.
Because the domain does **not** resolve, the code default was **not** switched (see step 3).

Re-measure before trusting this table:

```powershell
Resolve-DnsName vatra.dragoscatalin.ro -Server 8.8.8.8 | Format-Table Name,Type,IPAddress,NameHost -AutoSize
curl.exe -s -o NUL -w "vatra=%{http_code}`n" --max-time 15 https://vatra.dragoscatalin.ro/privacy
curl.exe -s -o NUL -w "demo=%{http_code}`n"  --max-time 20 https://vatra-demo-oouyuce4fq-lm.a.run.app/privacy
```

---

## Where the URLs come from (one switch)

The public URL is a **single value**, read by `src/lib/legal/config.ts`: the code default is
`DEFAULT_PUBLIC_URL = "https://vatra-demo-oouyuce4fq-lm.a.run.app"` (the **demo hub** — VERIFIED
2026-12-14; it is what the served legal pages point at today), overridden by `VATRA_PUBLIC_URL` when
set (`legalConfig().publicUrl` → `supportUrl`). The product domain lives in the separate constant
`PRODUCT_DOMAIN = "https://vatra.dragoscatalin.ro"`, which today is only a reference (it flips
`publicUrlPlaceholder`), **not** the served base.

- **The switch is `VATRA_PUBLIC_URL`** (the hub env var, `.env.example` "Network"): when set it wins
  over `DEFAULT_PUBLIC_URL`. Neither is the product domain today — no `VATRA_PUBLIC_URL` is set in
  `.env`, in `.env.example` (commented out) or in the `vatra-demo` Cloud Run env (VERIFIED
  2026-12-14) — so the deployed pages serve the **demo** host.
- The store listing files under `store/listing/*.json` are **static** and must be edited together
  once the domain serves (they are not derived from the env var at runtime).

**The gate** `scripts/ci/check-legal-urls.mjs` enforces that every legal/store-visible URL names the
ONE allowed base (read from this file / the same env var). It exits 1, printing `path:line`, when a
listing points at a different host — so the two hosts cannot drift again.

---

## What the host must serve (the store-visible paths)

A store accepts the listing only if the host answers **200** on every legal path without an account.
In the app these are the `(legal)` routes, and `src/proxy.ts` already allows them unauthenticated:
**`/privacy`**, **`/legal`**, **`/licenses`**, **`/support`**, **`/account/delete`** and
`/.well-known/security.txt` (VERIFIED in `src/proxy.ts` `PUBLIC_PREFIXES`). There is **no `/terms`
route** — the terms page is `/legal`. Whichever host terminates the domain (Cloud Run in Path A, or
`homepi`'s Caddy in Path B) must route the whole vhost to the app — the hub on `127.0.0.1:<port>`
for Path B — with a real TLS certificate, and must **not** place a gate of its own in front of those
paths; the app then serves them 200. On the demo hub today `/privacy`, `/legal` and `/account/delete`
answer 200, but `/support` answers **307 → `/sign-in`**, because the deployed image predates the
`/support` allowlist commit; a redeploy of the current image makes `/support` 200.

---

## Path A — Cloud Run domain mapping + DNS record (recommended)

## ⛔ Path A is NOT AVAILABLE in this region (measured 2026-12-14)

`gcloud beta run domain-mappings create --domain vatra.dragoscatalin.ro --region europe-central2`
answers **`501 Creating domain mappings is not allowed in europe-central2`** (UNIMPLEMENTED). Cloud
Run custom domains exist in other regions; this project's region does not offer them, and moving the
service would move every other resource with it. **Do not plan on Path A.** The working routes are:

| Route                                                                         | What it costs                                                     | What it needs                                                                                                                                 |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Global external HTTPS load balancer** with a serverless NEG to `vatra-demo` | a few dollars a month, works in every region, Google-managed cert | the DNS record below + ~10 min of gcloud                                                                                                      |
| **Caddy on `homepi`** (it already runs there) proxying to the service         | nothing (the Pi is already on)                                    | the DNS pointing at the home IP + a public reachable port, or a Tailscale Funnel (which is how the hub already publishes `/api/v1/me/health`) |
| **A CDN/proxy in front** (Cloudflare, Vercel) terminating TLS for the domain  | free tiers exist                                                  | a zone you can edit + the origin URL                                                                                                          |

Measured again on the same run: the zone **does** route mail (MX `mx.fabricai.ro`, SPF
`v=spf1 mx -all`) and `dragoscatalin.ro` itself is served by Brivio's nameservers — so the DNS write
is the only piece the owner holds.

### The switch itself is unchanged and safe

`scripts/ops/map-vatra-domain.ps1` now **probes** `https://vatra.dragoscatalin.ro/privacy` first and
refuses to touch a single store URL unless that answers 2xx (measured 2026-12-14: it answers `0`, so
the script exits 1 and rewrites nothing). Once whichever route above is live, the same command does
the URL switch in one go.

---

## Path A (historical — the plan before the 501 above was measured)

Google issues and renews the TLS certificate for you; nothing runs on the Pi.

**Owner step (needs DNS write):** add the returned record in **Brivio > DNS > zone `dragoscatalin.ro`**.

### A.1 Create the mapping + get the record

```powershell
pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1            # dry run (default): prints the commands
pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1 -Apply     # creates the mapping, prints the DNS record
```

Equivalent raw command (what the script runs):

```powershell
gcloud beta run domain-mappings create `
  --service vatra-demo `
  --domain vatra.dragoscatalin.ro `
  --region europe-central2 `
  --project dragos-devcloud
# then read the record the mapping returns:
gcloud beta run domain-mappings describe `
  --domain vatra.dragoscatalin.ro --region europe-central2 --project dragos-devcloud --format=json
```

### A.2 Exact DNS record (Cloud Run, subdomain)

For a **subdomain** mapping Cloud Run returns a single **CNAME**:

| Type  | Name                                                         | Value                   | TTL           |
| ----- | ------------------------------------------------------------ | ----------------------- | ------------- |
| CNAME | `vatra` (i.e. `vatra.dragoscatalin.ro` relative to the zone) | `ghs.googlehosted.com.` | 300 (or 3600) |

Add exactly what `describe` prints; the value above is Google's managed target for Cloud Run
custom domains. Do **not** add an A record for Path A.

Notes:

- Google must verify ownership of the domain. If `create`/`describe` shows a `TXT` record
  (`google-site-verification=…`), add that TXT in Brivio too — the script prints whatever the
  mapping returns.
- Because the zone apex is served by Brivio (`ns1/ns2.fabricai.ro`), the record must be added
  **at Brivio**, not at the registrar.

### A.3 Verify (owner, after DNS propagates)

```powershell
# must be 200 and the page must be the Vatra privacy page
curl.exe -I https://vatra.dragoscatalin.ro/privacy
curl.exe -s https://vatra.dragoscatalin.ro/privacy | Select-String -Pattern 'Vatra' -SimpleMatch | Select-Object -First 3
# the support/legal and deletion pages
curl.exe -s -o NUL -w "support=%{http_code}`n"  https://vatra.dragoscatalin.ro/support
curl.exe -s -o NUL -w "legal=%{http_code}`n"    https://vatra.dragoscatalin.ro/legal
curl.exe -s -o NUL -w "delete=%{http_code}`n"   https://vatra.dragoscatalin.ro/account/delete
```

`curl.exe -I …/privacy` must answer **HTTP/2 200** and the page body must be the Vatra privacy
page (title / "Vatra" publisher text) — not a Google 404 or a "domain not found" page.

---

## Path B — `homepi` Caddy reverse proxy → the Cloud Run URL

Alternative when you want the domain to terminate on the Pi (same pattern as
`home.dragoscatalin.ro` and `git.dragoscatalin.ro`, `docs/git-forge.md`, `docs/home-assistant.md`).
No Google mapping; Caddy on `homepi` proxies to the demo-hub URL.

**Owner step (needs DNS write + Pi access):** add the A record AND a Caddy site block on `homepi`.

### B.1 Exact DNS record

`homepi` currently serves `home.` and `git.` behind **its LAN IP** `192.168.100.232` (the record
resolves to the LAN IP; it is reachable on the tailnet / LAN, not from the open internet —
`docs/git-forge.md`). Stores need a **publicly reachable** HTTPS URL, so Path B is only viable if
`homepi` is exposed publicly (a public A record / port-forward or a Funnel). If it is not, use
Path A.

| Type | Name    | Value                                                                               | TTL |
| ---- | ------- | ----------------------------------------------------------------------------------- | --- |
| A    | `vatra` | `<homepi public IP>` (for a public URL) **or** `192.168.100.232` (LAN/tailnet only) | 300 |

### B.2 Caddy site block (on `homepi`), TLS via the Brivio DNS-01 hook

Mirror the marked-block pattern from `pi/publish-git.sh` (idempotent; never touches the
`home.` / `git.` blocks). Issue a cert with lego (DNS-01 through `brivio-acme-hook`), then:

```caddy
# >>> vatra-product-vhost
https://vatra.dragoscatalin.ro {
	tls /etc/caddy/vatra.crt /etc/caddy/vatra.key
	encode zstd gzip
	reverse_proxy https://vatra-demo-oouyuce4fq-lm.a.run.app {
		header_up Host {upstream_hostport}
		header_up X-Forwarded-Proto https
	}
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
	}
	log {
		output file /var/log/caddy/vatra-access.log { roll_size 10mb roll_keep 3 }
	}
}
# <<< vatra-product-vhost
```

Reload: `sudo caddy reload --config /etc/caddy/Caddyfile` (or `systemctl reload caddy`).

### B.3 Verify

Same as A.3 (`curl.exe -I https://vatra.dragoscatalin.ro/privacy` → 200, Vatra page).

---

## Step 3 — switching the code default + the store URLs (conditional)

`src/lib/legal/config.ts` defaults to the **demo hub**, not the product domain (VERIFIED 2026-12-14),
and `VATRA_PUBLIC_URL` overrides it. **Nothing was switched in this round**, because the product
domain does not resolve (re-measure above) — so the demo URLs are left in place.

The single command that does the DNS mapping **and** moves the static base URLs together is
`scripts/ops/map-vatra-domain.ps1`; its **step 4** rewrites the demo host to the product domain in
every owned static file (dry-run by default, `-Apply` to write):

- `src/lib/legal/config.ts` — `DEFAULT_PUBLIC_URL`
- `store/listing/google-play.{en,ro}.json` — `privacyPolicyUrl`, `supportUrl`, `dataDeletionUrl`,
  `dataDeletionRequest`, `marketingUrl`
- `store/listing/apple-appstore.*`, `store/listing/apple-macos.*` — `privacyPolicyUrl`,
  `supportUrl`, `accountDeletionUrl`

It does **not** edit `apps/android/store/play.json` (another agent owns it): that file still carries
the **demo** host (`website` line 8, `privacyPolicyUrl` line 11, `webUrl` line 87) and must be
switched by its owner — report, do not edit.

Once the domain serves (A.3 / B.3 green), do these **together, one value**:

1. `pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1 -Apply` — creates the mapping and rewrites
   the static files above.
2. Set `VATRA_PUBLIC_URL=https://vatra.dragoscatalin.ro` on the hub / demo service (the runtime
   switch — `.env.example`, "Network"). The script already rewrote `DEFAULT_PUBLIC_URL`, so a hub
   with no env var also serves the product domain.
3. `apps/android/store/play.json` (owner) → replace the three demo-hub URLs (lines 8, 11, 87).
4. Tidy the prose that still calls the demo hub the host: this file, `store/README.md` ("Interim
   host"), `docs/legal/LAWYER-CHECKLIST.md`, `docs/runbooks/appstore-connect-submission.md`.
5. Re-run `node store/scripts/check-limits.mjs` **and** `node scripts/ci/check-legal-urls.mjs`
   (both must exit 0).
6. Re-enter the URLs in each store console (the static JSON is the source you paste from).

---

## Rollback

**Path A:**

```powershell
# remove the mapping (stops Google issuing for the host); then delete the CNAME at Brivio
gcloud beta run domain-mappings delete `
  --domain vatra.dragoscatalin.ro --region europe-central2 --project dragos-devcloud
```

**Path B:**

- Delete the `# >>> vatra-product-vhost` … `# <<< vatra-product-vhost` block from
  `/etc/caddy/Caddyfile` and `sudo caddy reload`.
- Delete the `vatra` A record at Brivio.

Either way, leave the demo hub mapping untouched (the stores fall back to the demo-hub URLs until
step 3 is applied), and revert step 3 by restoring the demo-hub base URLs if you must.

---

## Owner responsibilities

- **DNS write** (both paths) — add the record at **Brivio > DNS > dragoscatalin.ro**. An agent
  cannot edit the Brivio zone records here.
- **Path B only** — `homepi` shell access for the Caddy block + cert.
- **Store consoles** — paste the switched URLs after step 3.

## See also

- `deploy/demo/README.md` — what the demo service is.
- `cloud/README.md` — services, region, DNS outline (step 4).
- `store/README.md` — "External URLs" (the intended product-domain values).
- `docs/product/PLAN.md` — the domain decision (`vatra.dragoscatalin.ro` until a dedicated
  product domain is chosen; every base URL moves together).

## PROVISIONED 2026-12-14 — the load balancer exists, one DNS record is left

Owner chose the global HTTPS load balancer (2026-12-14) and approved its recurring cost. It is built and
idempotent from `scripts/ops/provision-product-domain-lb.ps1` (re-running it creates nothing):

| Piece | Name | Value |
| --- | --- | --- |
| Reserved global IPv4 | `vatra-demo-ip` | **34.111.70.57** |
| Serverless NEG → Cloud Run | `vatra-demo-neg` | `vatra-demo` in `europe-central2` |
| Backend / URL map / proxy / rule | `vatra-demo-backend` / `-urlmap` / `-proxy` / `-rule` | `EXTERNAL_MANAGED`, port 443 |
| Google-managed certificate | `vatra-demo-cert` | `PROVISIONING` until DNS resolves here |

**The one step that needs the owner** (the available token, `brv_dns_…`, is scoped to `_acme-challenge*`
TXT only — see `pi/brivio-acme-hook.sh` — and the general DNS API answers 401 with it):

```
A   vatra   34.111.70.57   TTL 300      # vatra.dragoscatalin.ro -> the load balancer
```

After that record exists, the managed certificate turns `ACTIVE` on its own (minutes) and the URL switch is:

```powershell
pwsh -NoProfile -File scripts/ops/map-vatra-domain.ps1 -Apply
```

which probes the domain's privacy page and refuses to touch a single URL until it answers 2xx.

**Cost, stated plainly** (this is why it was asked first): an external global application load balancer bills
by the hour for the forwarding rule plus traffic — order of **18–25 USD/month** while it exists, whether or
not it receives traffic. Deleting the pieces (`gcloud compute forwarding-rules delete vatra-demo-rule`,
then proxy → cert → url-map → backend → NEG → address) stops it.
