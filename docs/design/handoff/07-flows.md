# 07 · Flows: the five stories

Visual storyboards: **09 Storyboards** (every frame is a real screen from the kit). This file is the final step list with the round 3 changes applied; where a step differs from the round 2 boards it says so.

## 1 · First minute (phone)

1. Loading veil "Opening Elmvale…" → map at 7:00 AM, 1×. *(new: loading state)*
2. Traffic builds; at ~7:02 a known cause appears: ↰ pin "Left turns stuck" on King & Main; Gus bubble (Light/Medium/Heavy `gus.firstMinute.*`).
3. Tap the pin or the junction → corner card: tags, WHY with the ↰ glyph, three fixes with thumbnails. Play auto-pauses when a fix is picked.
4. Pick "Left-turn arrow" → ghost on the map, quote "Build it · $40,000". Build.
5. Toast "Built · $40,000"; result chip **first**: "Replay to compare". Tap → rewind dialog skipped (the player asked) → 7:00 AM replay.
6. At the first game-minute the chip shows **few** until 8 trips, then **better** "2:40 → 1:55".

## 2 · Fix a junction (phone or desktop)

1. Queen & Main queues every rush (Streetsville: signals from the data). Tap it → corner card with the queue table (desktop) and "Busy corner" if no cause code.
2. Fix 1: Signals preset "Favour main road" → Build → replay → chip **same**.
3. Fix 2: "Add left-turn arrow" → Build. During the replay the player tweaks the timing again → chip **changed** "Queen & Main has changed since last run · Replay to compare". *(new state)*
4. Replay → chip **better**. Gus smug if crashes there stopped (`gus.repeatPrevented.*`).
5. The player rewinds this replay at 7:46 to try one more change, then replays again: the chip compares only up to 7:46 (**ended early**, "Compared up to 7:46, where your last run stopped") and stops updating after 7:46.
6. If the player replays without editing anything, no chip appears (the run would be identical).

## 3 · Build a street grid (phone, touch)

1. Build → tray (play pauses, clock red). Pin the tray.
2. Roads › Grid preset · 180 m. Drag a rectangle from King St: snap ring on King St, ghost streets, quote "$2,160,000" updating.
3. Second finger lands mid-drag → pan/zoom wins, the preview stays, drawing resumes when one finger remains.
4. One street lands 6 m from Main St → red ghost + "Too close to Main St"; refusal box; quote disabled. Drag over → valid.
5. Build it → toast. Undo → toast "Undone · $2,160,000 back". Redo from the ⋯ menu ("Redo grid").
6. Done → play resumes at the previous speed.

## 4 · A crash happens

1. Amber Gambler runs the red at King & Main. Gus alarmed hop + badge 1; bubble built from the cause (`gus.opener.crash.*` + `incident.cause.ran_red_light.*`); "CRASH · KING & MAIN · 7:39 AM", facts "2 lanes blocked · 1 hurt · ambulance 1 min away, tow 2 min"; ! pin.
2. Tow truck and ambulance drive in with siren bars; cars pull over (emote).
3. Tap Gus → incident list: explainer at the top (`incident.cause.ran_red_light.*`), grouped rows CRASH → CALL ×2 → ON SCENE → CLEARED. Tap a row → map flies there (600 ms; reduced motion: cut).
4. "What helps": Left-turn arrow, 40 km/h zone. Pick one → preview → Build.
5. Later: Gus smug "King & Main has been quiet since your change."

## 5 · Fan mode (desktop, mouse and keyboard)

1. Press 4 (Lights) → click King & Main → panel opens on Presets; press F → Full controls.
2. Phase strip; select phase 2; ← → adjust green ±1 s, Shift ±5; arrows per approach toggled with clicks; cycle total updates; quote "Apply · free".
3. Press 2 (Lanes) → click King St east approach → lane rows; set lane 2 to through + right; bay length 36 m → "fits 5 cars".
4. Enter applies, Escape cancels; Ctrl+Z / Shift+Ctrl+Z walk the history.
5. Space resumes; ] to 4×; chip after the replay.

## Changes from the round 2 boards

- Loading and empty states added (story 1, 3).
- Result chip has seven states plus the no-edits rule; story 2 uses **changed**, **ended early** and **no edits**, story 1 uses **few**.
- Redo is in the ⋯ menu on phones (story 3).
- Speed buttons are 44 × 44 on phones.
- Real-map variant of story 2 uses Streetsville's Queen & Main (signals loaded from the data, not auto-rules).
