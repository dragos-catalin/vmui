# Android TV screenshots (Play: Form factors → Android TV)

Five 1920x1080 PNGs captured from the **Vatra Android TV app on real hardware**, for the Play
Console "Android TV screenshots for all store listings" slot.

| File                             | Screen                                                      | Bytes  |
| -------------------------------- | ----------------------------------------------------------- | ------ |
| `androidtv-1-rooms.png`          | Dashboard, top (header + Bedroom row, Living Room, Kitchen) | 68,081 |
| `androidtv-2-device-focus.png`   | Bedroom row scrolled, device card focused (D-pad ring)      | 78,365 |
| `androidtv-3-living-room.png`    | Living Room / Kitchen rows with a focused card              | 73,981 |
| `androidtv-4-kitchen-office.png` | Kitchen + Office rows                                       | 78,707 |
| `androidtv-5-join-a-home.png`    | Pairing screen ("Join a home")                              | 38,876 |

All five are landscape 16:9 at 1920x1080 (the device's display override), unique images, RGB, no
alpha — accepted by the Play "Android TV screenshots" slot.

## Source device

- Bedroom TV: **Chromecast with Google TV** (`sabrina_prod_stable`), Android 14, characteristics
  `tv,nosdcard`, `android.software.leanback_only`. Wireless debugging: `adb connect 192.168.100.31:44871`.
- Real hub: `homepi` (`192.168.100.232:3737`), hub name shown in the header.

## Build and install used

```
cd apps/android
.\gradlew.bat :tv:assembleRelease        # VATRA_VERSION_CODE=3 -> 2000003, versionName 0.4.0
adb -s 192.168.100.31:44871 install -r tv\build\outputs\apk\release\tv-release.apk
adb -s 192.168.100.31:44871 shell monkey -p ro.vatra.home -c android.intent.category.LEANBACK_LAUNCHER 1
```

## Pairing a TV against a hub (the part that bites)

`src/lib/devices/pairing.ts` `bindingFor` binds a device approved **through the shared desktop
token** for the `vitals-*` **and** the Vatra app platforms (`vatra-tv`, `vatra-wear`,
`vatra-android`, `vatra-ios`, `vatra-watchos`, legacy `android`). (Before 2026-12-13 only the
`vitals-*` platforms bound, so a `vatra-tv` row stayed `user_id = NULL`, the app API answered
`403 not_bound` on every `/api/v1/app/*` call and the TV UI rendered "Can't reach the hub." — it
cannot tell a refusal from a dead network.)

So a TV paired today by approving the code from the owner's PC reads the home straight away. For
these screenshots (captured before the fix) the row was bound on the hub
(`/srv/homepi/vmui/vmui.db`): `UPDATE paired_devices SET user_id = <owner id> WHERE id = <tv device
id>;` — the same effect as re-binding the device in the hub's Family → Devices card.

Re-capturing:

1. Launch the app, type the hub address in "Join a home", press TAB then ENTER to focus/click the
   button (D-pad DOWN does not leave a Compose text field; the button also ignores an injected
   touch tap — TAB + ENTER works).
2. Read the 4-digit code off the TV, approve it in the hub (`POST /api/devices {op:"approve"}` with
   a signed-in session, the phone app, or the shared token), then bind the row to a member.
3. `adb shell screencap -p /sdcard/x.png` + `adb pull` — never a PowerShell `>` redirect (it
   corrupts the PNG). Drive the UI with `input keyevent 19/20/21/22` (D-pad) and 23 (center).
4. Frame the shots by focusing a card and scrolling its row with D-pad LEFT/RIGHT; a vertical swipe
   does not scroll the `LazyColumn` reliably.

## Content note

The screenshots show the real household (rooms, device names). Swap them for a demo hub before the
listing goes public if those names should not be published — the same applies to the Windows and
phone sets already in this directory.
