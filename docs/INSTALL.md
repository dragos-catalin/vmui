# Install Vatra

Vatra has three parts: the **hub** (a small computer in your home that stores everything and talks
to Home Assistant), the **desktop app** (Windows tray + control window) and the **phone apps**
(Android, iOS). This guide installs the hub, claims it, and pairs the apps.

The hub ships as a **signed image**, so you do not build anything to install it. Building from
source (see [../README.md](../README.md)) is for development only — never build the hub on the Pi
itself (4 GB RAM); see [../AGENTS.md](../AGENTS.md).

You need: a Raspberry Pi 4/5 (or a VM, or an existing Home Assistant OS), a home network and a
phone. The hub works fully offline on the home network once claimed; **Vatra Cloud** (remote
access, push) is optional and off by default.

## 1. Install the hub

### Option A — Raspberry Pi image

1. Download `vatra-hub-pi5-<version>.img.xz` (Pi 5) or `vatra-hub-pi4-<version>.img.xz`
   (Pi 4 / 400 / CM4) from the project's release page; `SHA256SUMS` is published alongside them.
2. Flash it to a microSD card (16 GB+) with Raspberry Pi Imager. You can add the image as a custom
   repository: _Choose OS → Other general purpose OS → Use custom URL_, point it at the release's
   `os_list.json`, then pick **Vatra**. (Imager's own customisation is not used — the hub is
   configured from the app.)
3. Insert the card, connect Ethernet (recommended for the first boot) and power the Pi.
4. Give it about two minutes: `vatra-firstboot` names the host `vatra-xxxx`, grows the root
   partition and starts the stack. The images are baked in, so the hub answers (and can be claimed)
   even before it has internet.

**No cable and no Wi-Fi?** After ~90 s the hub starts a WPA2 hotspot named `Vatra-XXXX`. The
password is in `vatra-setup.txt` on the boot partition (readable from any PC). Join it and the
captive portal (English / Romanian) opens to pick your home Wi-Fi. Alternative: put a file named
`vatra-wifi.txt` on the boot partition with `SSID=` and `PASSWORD=` lines; it is consumed at boot
and the outcome is written to `vatra-wifi-result.txt`. (On the A/B image — `VATRA_AB=1` builds —
updates switch system slots with tryboot; see [product/os-ab.md](product/os-ab.md).)

### Option B — x86 virtual machine or mini PC

Download `vatra-hub-x86-<version>.qcow2` (Proxmox, KVM, Unraid), `.ova` (VirtualBox, VMware) or
`.vhdx` (Hyper-V), boot it, and read the setup code from the VM console. The hub needs host
networking for Home Assistant and ESPHome (mDNS, HomeKit); enable that in the hypervisor.

### Option C — Docker (any Linux host)

The hub is one pinned stack: the Vatra container, Mosquitto, Home Assistant and ESPHome — every
image pinned **by digest** in a single compose file.

1. Get the release images (`docker load`) and `deploy/vatra/compose.yaml` plus a `.env` that pins
   each `*_IMAGE` by digest (the `vatra-updater` writes this `.env` on the appliances; never use a
   `latest` tag).
2. State lives under `/srv/vatra/{data,ha,esphome,mosquitto}`.
3. Start it:

   ```sh
   docker compose --env-file /srv/vatra/.env up -d
   ```

Home Assistant and ESPHome already use `network_mode: host` in the compose file.

### Option D — Home Assistant OS add-on (you already run HAOS)

1. Add the Vatra add-on repository in Home Assistant (Settings → Add-ons → Add-on store → ⋮ →
   Repositories) and install **Vatra**.
2. Start it and open its log: while the hub has no owner it prints a six-digit **setup code**. The
   hub talks to Home Assistant through the Supervisor, so there is no token to create.
3. Vatra is now reachable at `http://<home-assistant-host>:3737`, and its data (users, rooms, paired
   devices, the encryption key) lives in the add-on's storage and in your Home Assistant backups.

## 2. Claim the hub (first run)

The hub has no owner until you claim it. No account has a password, and SSH accepts keys only.

1. On the same network, open the app: **`http://vatra.local:3737`** (mDNS; if that name does not
   resolve, use `http://vatra-xxxx.local:3737` or `http://<hub-ip>:3737`), or open the phone app.
   The six-digit setup code is in `vatra-setup.txt` on the boot partition (Pi), on the console
   (VM), or in the add-on log (HAOS).
2. The hub redirects to **Create the first Vatra admin**. Enter a name, an email and a password, and
   the **six-digit setup code** — it proves you are next to the hub.
3. Home Assistant onboarding: the bundled Home Assistant is configured for you, or choose BYO
   (enter its URL and a token). Your HA homes, rooms and devices then appear in Vatra.
4. Add family members and their room permissions later in **Home → Settings → Family**; they join
   through an `/invite/<token>` link.

> **Restoring instead of claiming?** On an unclaimed hub open `/setup/restore` (linked from the
> sign-up page). A claimed hub restores from **Settings → Data**.

## 3. Install the apps

### Windows desktop app

- Download and run `Vatra_<version>_x64-setup.exe` — an NSIS installer, per-user, signed by the
  publisher. Silent install: `/S`. Or install **Vatra** from the Microsoft Store.
- First start shows the pairing screen. The window lives in the tray (`Ctrl+Alt+V` opens it) and
  can start with Windows. A Store build bundles WebView2 offline.

### macOS desktop app

- **Not built yet.** The desktop bundle is Windows-only today
  (`apps/desktop/src-tauri/tauri.conf.json` targets `nsis`); a notarized `.dmg` (Developer ID)
  comes once the Apple-silicon build capacity is available — see
  [product/AUDIT-2026-12-13-publish-readiness.md](product/AUDIT-2026-12-13-publish-readiness.md).
  Until then, macOS users control the house from the phone apps or the hub's web UI.

### Linux desktop app

- **Not built yet.** deb / rpm / AppImage targets are planned (same audit); the Linux first-class
  product is the hub image above.

### Android — phone, Wear OS, Google TV

- Install **Vatra** from Google Play (one listing, three form factors). During the closed beta,
  install the APK the hub serves at `/api/desktop/apk`; the app compares `versionCode` against
  `GET /api/desktop/apk?meta=1` and offers the update.
- Open it: it discovers the hub over mDNS (`_vatra._tcp`, `vatra.local`, `homepi`) and the LAN, then
  asks for approval (step 4).

### iOS / iPadOS / watchOS

- Install **Vatra** from the App Store, open it, and pair as below.

## 4. Pair a phone, watch or computer

Every extra device is paired once. Three ways — pick the easiest:

- **QR invite** — on the hub open **Devices → Add device**; the app scans the QR (or you open the
  `vatra://pair?...` link on the desktop). Redeemed at once.
- **4-digit code** — the app shows a code; approve it on the hub, on another paired phone, or from
  the desktop tray. Approving from the web binds the device to a family member.
- **Sign in** — sign in with the hub account on the device; approved immediately.

Pairing tokens are stored in the platform keystore (Android Keystore, iOS Keychain, Windows
Credential Manager) and are revocable in **Vatra → Devices**. To remove one device, use **Forget**
(Android / iOS) or **Disconnect** (Windows); the owner can also revoke it in Home → Settings →
Family.

## 5. Optional — Vatra Cloud (remote access and push)

Off by default; a hub without it works fully on the home network. When you turn it on (Settings →
Vatra Cloud) the hub gets a `<hubId>.<domain>` name with a Let's Encrypt certificate, is reachable
from outside the home over an end-to-end-TLS relay, and its notifications arrive end-to-end
encrypted. Free during the beta; details in [legal/PRIVACY-CLOUD.md](legal/PRIVACY-CLOUD.md).

## Where to go next

- [../README.md](../README.md) — the home and agent (MCP) surfaces, and the developer quick start.
- [home-assistant.md](home-assistant.md) — Home Assistant operations and its traps.
- [product/PLAN.md](product/PLAN.md) — the product plan and what is still open.
- [legal/LAWYER-CHECKLIST.md](legal/LAWYER-CHECKLIST.md) — the placeholders the publisher fills before store launch.
- Support and the privacy policy are served by every hub at **`/support`** and **`/privacy`**.

## Română (pe scurt)

Hubul se instalează dintr-o **imagine semnată**, nu se compilează:

- **Pi** — scrie `vatra-hub-pi4/pi5-<v>.img.xz` pe card cu Raspberry Pi Imager (sau adaugă
  `os_list.json` ca depozit), apoi pornește. Fără cablu și fără Wi-Fi, hubul ridică hotspotul
  `Vatra-XXXX` (parola în `vatra-setup.txt`) cu portal de configurare în română.
- **x86** — pornește `.qcow2` / `.ova` / `.vhdx`.
- **Docker** — `docker compose --env-file /srv/vatra/.env up -d`.
- **HAOS** — adaugă depozitul de add-on-uri și instalează **Vatra**.

Apoi **revendică hubul**: deschide `http://vatra.local:3737` (sau `http://<ip>:3737`), creează
primul administrator și introdu **codul din șase cifre** (din `vatra-setup.txt`, din consolă sau din
jurnalul add-on-ului). Instalează aplicațiile — Windows: instalatorul NSIS sau Microsoft Store;
macOS și Linux: încă neconstruite, folosește webul sau telefonul; Android / iOS: din magazin — și
asociază-le prin **cod QR**, **cod din 4 cifre** sau **autentificare**. Pornește opțional **Vatra
Cloud** pentru acces de la distanță și notificări. Suport și politica de confidențialitate:
**`/support`** și **`/privacy`**.
