# Phone screenshots (Play: "Phone screenshots" slot)

Five 1440x3120 PNGs captured from the **Vatra Android app on a real phone**, for the Play Console
phone-screenshot slot. Three re-shoot the images the listing already has (same names), two are new —
the listing needs ≥4, so these take it to five.

| File                      | Screen                                                                                                                          | Bytes   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `phone-home.png`          | Home: hub header "localhost" / "Signed in as App Review", water card, Ambilight + PC buttons, all four rooms with their devices | 198,080 |
| `phone-alerts.png`        | Alerts: the three demo cards (water, front door locked, welcome)                                                                | 130,268 |
| `phone-settings.png`      | Settings: the paired home, push method, presence, NFC, language, account, version                                               | 214,834 |
| `phone-rooms.png`         | Home scrolled to the last room (Hallway: front door lock, hallway light, intercom)                                              | 169,160 |
| `phone-light-control.png` | Home with lights **on**: brightness sliders under the living-room lights                                                        | 196,816 |

All five are portrait 1440x3120 (the device's physical resolution, uncropped), RGBA, unique images,
with a valid IHDR and IEND. Play's promotion threshold (≥4 screenshots, ≥1080 px per side) is met
(the short side is 1440).

## Source device

- Phone: **Samsung Galaxy S25** (`SM-S938B`), Android 17 (SDK 37), `wm size` 1440x3120.
- Serial: `RZCYA0LJ0NZ`.
- App: `ro.vatra.home`, **versionCode 2 / versionName 0.4.0** (`dumpsys package ro.vatra.home`).
- Hub: the **demo hub** `https://vatra-demo-oouyuce4fq-lm.a.run.app` (its `/api/discover` reports
  `host: "localhost"`, which is the name the app shows as the home). Reviewer account
  `review@vatra.dragoscatalin.ro`.

## The demo hub re-seeds — you usually have to re-pair first

The demo hub wipes `/tmp/vatra` on **every cold start** (and exits at 03:00 UTC), so a device token
issued earlier is gone the next time the container boots. An app whose token is dead is **not**
signed out: `/api/v1/app/state` answers `401 unauthorized`, the Home keeps the last (null) state and
renders "No rooms are shared with you yet. Ask the home owner to give you access." with no "Signed in
as" line — which looks like an access problem but is a stale token. (Verified 2026-12-14: the hub had
re-seeded at `2026-12-13T23:47Z`, ~4 min before the capture, invalidating the phone's pairing from
the previous day.)

Re-pair with the demo static invite (redeemable any number of times, pairs as the reviewer), reading
the invite from Secret Manager and never echoing it:

```powershell
$s = 'RZCYA0LJ0NZ'
$hub = 'https://vatra-demo-oouyuce4fq-lm.a.run.app'
$invite = (gcloud secrets versions access latest --secret=vatra-demo-invite --project=dragos-devcloud).Trim()
adb -s $s shell "am start -a android.intent.action.VIEW -d 'vatra://pair?h=$hub&c=$invite' ro.vatra.home"
```

The pair lands on the running app (`singleTop`); `HubList.add` replaces the stale entry for the same
address and makes it active. Wait until Home shows **"Signed in as App Review"** before capturing.

> Reviewer sign-in (`review@vatra.dragoscatalin.ro` + the `vatra-demo-review-password` secret, entered
> in "Add a home") works too. The static invite is used here because it never puts the password into a
> command.

## Capturing

```powershell
$s = 'RZCYA0LJ0NZ'
# screenshot never via a PowerShell `>` redirect — it corrupts the PNG; use screencap + pull
adb -s $s shell screencap -p /sdcard/x.png
adb -s $s pull /sdcard/x.png store/graphics/<name>.png
```

Bottom tab centres on this 1440x3120 device: **Home** `172 2886` · **Lights** `540 2886` ·
**Alerts** `900 2886` · **Settings** `1260 2886`. Scroll the Home with
`adb shell input swipe 720 1900 720 500 200` (repeat for the Hallway rows in `phone-rooms.png`).

- `phone-home.png` — Home tab, scrolled to the top (default state, lights off).
- `phone-alerts.png` — Alerts tab.
- `phone-settings.png` — Settings tab.
- `phone-rooms.png` — Home tab, swiped to the bottom (Hallway rows).
- `phone-light-control.png` — Home tab at the top after toggling a light on (the room card shows the
  brightness slider). Toggle a light by tapping its switch; on the top of the list the switches sit at
  x≈1285 and y≈895 (air conditioner), 1087 (floor lamp), 1492 (living-room light).

## Build / install used

The app was already installed (from the store build, versionCode 2). Nothing was rebuilt for these
shots; they are the installed release build. If you do rebuild:

```
cd apps/android
.\gradlew.bat :app:assembleRelease
adb -s RZCYA0LJ0NZ install -r app\build\outputs\apk\release\app-release.apk
```

## Which are NEW to the Play listing

Play already has `phone-home.png`, `phone-alerts.png`, `phone-settings.png`. Re-shooting them keeps
the same slot names, so they **replace in place** (no new slot). The two that are **NEW** and must be
uploaded to reach five screenshots are:

- **`phone-rooms.png`**
- **`phone-light-control.png`**

## Content note

Everything shown is the demo hub's simulated house (rooms, device names, the water ring, "Signed in as
App Review") — no real household data. The "Join a home" screen is intentionally NOT included: its
Wi-Fi discovery lists the real LAN hub (`Vatra on homepi`), which must not go to the store.

## Normalised to Play's 9:16

The device frames come out at 1440x3120 (9:19.5), which Play refuses for phone screenshots — its rule
is 16:9 or 9:16, each side 320-3840 px. Every file here is therefore scaled to width 1080 and
centre-cropped to **1080x1920 (9:16)**, the same recipe that produced the three screenshots already
live (`normalise-phone.ps1`; it writes through a temp file so a failure cannot leave a half-written
PNG). The asset check in `store:status` verifies this — `phone: 5/5 screenshots OK` — and it is what
caught the un-normalised first attempt.
