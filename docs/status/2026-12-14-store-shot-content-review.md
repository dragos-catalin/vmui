# Content review — the six committed App Store screenshots (2026-12-14)

Question this note answers: **are these safe and appropriate to publish?** The owner asked for it
before the App Store upload, because a screenshot is the one artefact a shopper sees before
installing and a leak (a real address, a name, a token) cannot be taken back once it is live.

What was done: every committed PNG under `store/graphics/appstore/` was **looked at** (image
perception on the file itself, not inferred from a log), against what `store/graphics/appstore/shots.json`
says each is meant to show.

**Non-vacuity — the same look was applied to the two known-BAD fixtures**, so "all publishable" cannot
be an artefact of a rubber stamp:

| Fixture                                                 | What the look reports                                                                            | Verdict the review gives |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------ |
| `scripts/store-shots/fixtures/blank-ipad-ro.png`          | Only the system status bar (`4:31 PM Mon Dec 14`, `100%`) on white; **no app content at all**      | change-needed            |
| `scripts/store-shots/fixtures/watch-onboarding-ro.png`    | The join screen: `Intră într-o casă`, `Folosește iPhone-ul meu` — not the app in use               | change-needed            |

Both are rejected, so the criterion discriminates.

## Per shot

| File | What is visibly on screen | Verdict |
| --- | --- | --- |
| `iphone-6.9-en.png` | Home tab: status bar `4:25`, header `Vatra Home`, `Signed in as App Review`, `WATER TODAY` with `1000 of 2250 ml` + `+ Glass` + `Undo`, quick actions `Movie lights` / `Lights off` / `Wake PC`, `LIVING ROOM` (air conditioner On, floor lamp Off, climate sensor, light On with a slider), `KITCHEN`, tab bar with `Alerts` badge 3 | publishable |
| `iphone-6.9-ro.png` | The same home, Romanian chrome: `Acasă` / `Lumini` / `Alerte` / `Setări`, `Conectat ca App Review`, `APĂ AZI`, `1000 din 2250 ml`, `+ Pahar`, `Anulează`, `Lumini de film`, `Stinge luminile`, `Pornește PC-ul` | publishable |
| `ipad-13-en.png` | The same home on the iPad canvas, more rooms visible (`LIVING ROOM`, `KITCHEN`, `BEDROOM`, `HALLWAY` with `Front door lock`, `Intercom`), status bar `4:27 PM Mon Dec 14` | publishable |
| `ipad-13-ro.png` | The same, Romanian chrome (`Apă azi`, `+ Pahar`, `Anulează`, `Pornește PC-ul`), status bar `6:05 PM Mon Dec 14` | publishable (see note 3) |
| `watch-en.png` | Watch: `4:28`, `Water today` with its gauge, `+ Glass`, `Movie lights` | publishable |
| `watch-ro.png` | Watch, Romanian: `4:32`, `Apă azi` with its gauge, `+ Pahar`, `Lumini de film` | publishable |

## What was looked for, and NOT found

No personal name, account, address, IP, hostname, URL, e-mail, phone number, token or key in any of the
six. The home on screen is the **demo home** (generic entities: "Living room light", "Kitchen light",
"Front door lock"), so there is nothing to redact. No placeholder/dev wording ("TODO", "lorem", "test")
anywhere. Dates are consistent and possible (`Mon Dec 14` is the capture day). The English shots are
English and the Romanian ones are Romanian **with correct diacritics** (`Acasă`, `Lumini`, `Alerte`,
`Setări`, `Apă azi`, `Anulează`, `Pornește`) — the font renders ă â î ș ț correctly, which is the usual
failure of a burned-in caption and was checked for that reason.

Each shot shows the app **in use** (rooms, devices, toggles, the water card, the watch gauge and its
actions) rather than a menu or a splash, which is what Apple 2.3.3 asks for.

## Three things worth a decision, none of them a blocker

1. **`Signed in as App Review` on the phone/iPad shots.** It is an internal label, and a shopper sees it.
   Recommendation: **keep it** — the account is literally the one App Review signs in with, and a
   reviewer recognising their own session reads better than a mystery account. If the owner prefers
   shopper-facing copy, the alternative is to re-capture with a neutral account name (a launch-argument
   change, not a code change).
2. **The Romanian shots keep English room and device names.** `LIVING ROOM`, `Air conditioner`,
   `Kitchen light` next to Romanian chrome. This is **demo-hub data**, not an app localisation gap: the
   app shows the entity names the hub carries, which for a real home are the owner's own. Optional
   improvement: rename the demo hub's rooms and devices in Romanian, so a Romanian shopper sees a
   coherent screen. Nothing to change in the app.
3. **The status-bar clocks differ between shots** — `4:25`–`4:28` on five files and `6:05` on
   `ipad-13-ro.png`. Cause, and it is known: the set is assembled from **two** capture runs (documented
   in `docs/store-artefacts.md`) — five files are run `49323542082`'s artifact and the RO iPad is run
   `49347639715`'s, the first RO iPad capture that was not blank. Harmless for review (real screenshots
   are taken at different times), but it is the visible trace of that assembly, so it is recorded here
   rather than left to be discovered.
4. **The third quick action is truncated on the phone.** It reads `Pornește` at 1320 px wide and
   `Pornește PC-ul` on the iPad (and `Wake PC` in English on both, where it fits). Cosmetic, and it is
   the app's own label running out of room rather than anything this pipeline introduced — recorded
   because a reviewer comparing the two shots will see it, and because it is the kind of thing that is
   invisible until someone looks at the pictures side by side.

## Verdict

**Publishable as-is.** No shot needs to change for correctness, privacy or guideline reasons. The only
open items are the three taste decisions above, and none of them blocks the upload. The captioned copies
that will actually ship (`store/graphics/appstore/captioned/`, drawn by `scripts/store-shots/caption.mjs`)
show the same content with the caption band added underneath and can never cover the app: that step was
verified with the same judge, and the committed originals here remain untouched.
