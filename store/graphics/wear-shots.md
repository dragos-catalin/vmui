# Wear OS screenshots (Play: Form factors → Wear OS)

Six 480x480 PNGs captured from the **Vatra Wear app on the owner's real watch**, for the Play
Console "Upload Wear OS screenshots for all store listings" slot (1–10 square 1:1, 320–3840 px per
side, PNG/JPEG ≤ 8 MB).

| File                     | Screen                                                                     | Bytes  |
| ------------------------ | -------------------------------------------------------------------------- | ------ |
| `wear-1-pair.png`        | Pairing screen ("Join a home" + hub-address field + "Ask for approval")    | 34,275 |
| `wear-2-dashboard.png`   | Dashboard top: `Vatra` header, water button, first two light rows          | 28,963 |
| `wear-3-lights.png`      | Scrolled: water button, `Desk Light Bar`, `LED ARGB strip (MELK)`          | 45,220 |
| `wear-4-lights-more.png` | Scrolled further: `LED ARGB strip (MELK)`, `Star Projector`, bedroom row   | 44,256 |
| `wear-5-devices.png`     | Lower rows: `Bedroom Smart Display`, `Sufragerie TV`, `Kitchen TV`         | 32,602 |
| `wear-6-light-on.png`    | Dashboard top with `Desk Light Bar` switched **on** (switch pill lit)      | 32,131 |

All six are 480x480 (square, 1:1), PNG, unique (distinct MD5) — accepted by the Play "Wear OS
screenshots" slot. Verified by reading the PNG `IHDR` in Node:

```
wear-1-pair.png              34275B  480x480  md5=dfd9f14a5948676d00363c3584dc61be
wear-2-dashboard.png         28963B  480x480  md5=6c99d0105ce3cbda0bae2b8ddb7db6d7
wear-3-lights.png            45220B  480x480  md5=a70ca979356badff82d6889a3cd22205
wear-4-lights-more.png       44256B  480x480  md5=e98b23555820a2f30d9f711573cae193
wear-5-devices.png           32602B  480x480  md5=ab87823a32ed75563e1d1444bc978e95
wear-6-light-on.png          32131B  480x480  md5=3282d733c0f6d6d1b0bc8d4142679748
```

## Source device

- Watch: **Samsung Galaxy Watch (SM-L315F)**, `adb` serial `192.168.100.242:42647` (wireless
  debugging), Wear OS on **Android 16 (API 36)**, build `BP2A.250325.020.L315FXXS3BZF4`.
- Display: **480x480** at density 340 (`wm size` / `wm density`).
- Real hub: `homepi` (`http://192.168.100.232:3737`).

## Build and install used

The APK already on the watch is the release build `:wear` — `versionCode 1000003`, `versionName
0.4.0` (`adb shell dumpsys package ro.vatra.home`). To rebuild/install:

```
cd apps/android
$env:VATRA_VERSION_CODE = '3'          # base 1000000 + 3 -> 1000003
.\gradlew.bat :wear:assembleRelease --no-daemon
adb -s 192.168.100.242:42647 install -r wear\build\outputs\apk\release\wear-release.apk
adb -s 192.168.100.242:42647 shell monkey -p ro.vatra.home -c android.intent.category.LAUNCHER 1
```

## Pairing the watch against a hub (the part that bites)

The Wear app joins a hub with a plain approval request (`Pairing.PLATFORM_WEAR = "vatra-wear"`).
There is no on-watch keyboard step that `adb` can drive easily, so type the address in one `adb shell`
session (IME + a single `input text` in one shot — see the trap below):

```
adb -s <serial> shell "input tap 240 300; sleep 1; input text 192.168.100.232:3737"
adb -s <serial> shell input keyevent 4          # dismiss the keyboard
adb -s <serial> shell input tap 240 388         # "Ask for approval"; read the 4-digit code off the watch
```

Then approve from the owner's PC with the shared house token (`.private/credentials.env`, key
`ESP_DISPLAY_TOKEN`, header `x-esp-token`):

```
GET  /api/devices                                   # find the pending vatra-wear row + its code
POST /api/devices {"op":"approve","id":"<id>","code":"<code>"}
```

**This alone is not enough on the hub as deployed today.** `bindingFor` only binds an approval
through the shared token to the owner for the app platforms once the *deployed* hub carries that
change; the hub on `homepi` still returned `user_id = NULL` for the `vatra-wear` row, so every
`/api/v1/app/*` call answered `403 not_bound` and the watch showed the refusal line ("Can't reach the
hub.") instead of the dashboard — it cannot tell a refusal from a dead network. To get a usable
screen, bind **that one row** on the hub exactly as the hub's Family → Devices card does:

```
# ssh homepi, then node with /srv/homepi/vmui/node_modules/better-sqlite3 against /srv/homepi/vmui/vmui.db
UPDATE paired_devices SET user_id = (SELECT id FROM users ORDER BY created_at LIMIT 1) WHERE id = '<wear device id>';
```

Only that row, only the `user_id` column. After this the dashboard renders immediately.

## Re-capturing

```
# capture (never a PowerShell ">" redirect — it corrupts the PNG)
adb -s <serial> shell screencap -p /sdcard/x.png
adb -s <serial> pull /sdcard/x.png <local>.png

# scroll the dashboard (ScalingLazyColumn): slow short drags, not fast flings
adb -s <serial> shell input swipe 240 300 240 250 700

# toggle a light row: tap the trailing switch pill of the *centred* row (edge rows are scaled, so
# their touch target sits elsewhere — wake the screen first, a dimmed watch swallows the tap)
adb -s <serial> shell input keyevent 224
adb -s <serial> shell input tap <switch-pill-x> <switch-pill-y>
```

Traps hit while capturing these:

- `input text` only reaches this Compose `BasicTextField` if the tap and the text go out in **one**
  `adb shell` command (an InputConnection race), and it silently drops the string on the Gboard IME —
  switch to the Samsung keyboard (`adb shell ime set com.samsung.android.honeyboard/.service.HoneyBoardService`)
  and it commits the whole string.
- A fast `input swipe` is a fling and skips to the end of the list; use a slow, short drag.
- The watch ignores touches while the screen is dimming — send `input keyevent 224` (WAKEUP) first.
- A `dumpsys package` / `uiautomator dump` reads the UI fine while touches are ignored, so a "the tap
  did nothing" symptom is the screen being asleep, not a wrong coordinate.

## Content note

The screenshots show the real household (device names such as "Odyssey OLED G8 34\"", "Sufragerie
TV", "Kitchen TV"). Swap them for a demo hub before the listing goes public if those names should not
be published — the same applies to the Android TV, Windows and phone sets already in this directory.
