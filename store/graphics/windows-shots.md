# Vatra for Windows — Partner Center screenshots

Real screenshots of the running **Vatra** desktop app (Tauri 2), captured on
2026-12-13 for the Microsoft Store (Partner Center) submission.

- Source: a release build from a **clean tree** at commit `f62e1379`
  (`vmui-desktop.exe`, built via `deploy-clean.ps1` — the shared clone is dirty and a
  release build from the working tree is guard-refused).
- Hub: the app runs as a **developer checkout**, so it talks to the real **home hub on
  the LAN** (`http://192.168.100.232:3737`) with the shared token from
  `.private/credentials.env`. No mock data.
- UI: **English**, dark theme (the app data `lang.txt` was set to `en` for the capture).
- Window: placed at (0,0) and resized to **1920×1080** (Store minimum is 1366×768
  landscape; 1920×1080 is the recommended size).
- Format: **8-bit RGB PNG, no alpha**, each well under 50 MB. Every file's PNG IHDR was
  read back and verified (`width×height`, bit depth 8, colour type 2 = RGB).

| file                                 | pixels    | size     | shows                                                                                                                              |
| ------------------------------------ | --------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `windows-window-1-home-rooms.png`    | 1920×1080 | 158.7 KB | **Home** — the room switcher and the device tiles of the selected room, plus the scenes row (movie / music / off, wake PC, water). |
| `windows-window-2-lights.png`        | 1920×1080 | 194.5 KB | **Lights** — every light grouped by room with its controls, the all-on / all-off / undo actions and the day-night profile.         |
| `windows-window-3-notifications.png` | 1920×1080 | 162.3 KB | **Notifications** — the house notification centre (active / history / settings) with the action cards the house sends.             |
| `windows-window-4-settings.png`      | 1920×1080 | 185.7 KB | **Settings** — language (RO/EN), theme, start-with-Windows, the paired hub, the hub's pages and the version.                       |
| `windows-window-5-screens.png`       | 1920×1080 | 223.1 KB | **Screens** — the Nest Hub and Turzx display settings (same schemas as the hub's `/home` cards).                                   |
| `windows-window-6-devices.png`       | 1920×1080 | 117.5 KB | **Devices** — the light registry as a flat list with per-device controls and a scan action.                                        |

The first four are the required/recommended set (home, lights, notifications,
settings); the last two are extra variety for the up-to-10 slots.

These are honest captures of a live session; the app was quit after the capture (no
tray process or window is left open).
