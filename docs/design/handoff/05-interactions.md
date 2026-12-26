# 05 · Interaction specs

## Gestures and priority (touch)

Evaluated in this order on every pointer-down on the map:

1. **Two or more fingers** → pan + pinch-zoom (always wins; cancels a pending draw or long-press, and discards any preview segment shorter than 10 m).
2. **One finger, Build tray open with Roads / Zones / Crossings** → draw. Starts after 6 pt of movement (`editor.dragThreshold`). The map does not pan under one finger while drawing.
3. **One finger held 500 ms without moving 6 pt** → more-options menu for what's under it (`editor.longPressMs`). Light haptic tick on supporting devices.
4. **One finger, tray closed, moves ≥ 6 pt** → pan (one-finger pan is allowed only when no draw tool is active).
5. **Tap** (< 6 pt, < 500 ms) → select what's under it: vehicle/walker > signal/junction > road > lot > nothing (closes card). Hit radius 22 pt around agents and junction centres.

Desktop: left-drag draws when a draw tool is active, otherwise pans; right-drag always pans; wheel zooms around the cursor; right-click = more-options; hover 500 ms = tooltip.

## Snapping and preview

- Snap radius **22 pt** on screen (half the 44 pt target), converted to metres at the current zoom. Targets in order: existing junction → road midline (makes a T) → crossing of the drawn line with a road (makes a crossing junction).
- The snap target shows a 10 pt accent ring; the ghost road is accent at 55% with the class width.
- End within 20 m past a road → trimmed to the road (overshoot trim), shown live.
- Quote is requested 150 ms after the last change to the preview (debounced); the button shows "Checking the cost…" until it returns.
- Invalid preview: ghost turns alarm red, a pill names the reason at the conflict point, the tray/panel shows the refusal text, the quote button is disabled. Refusal codes → copy keys `refused.*`.
- Grid preset: drag a rectangle; blocks 120 / 180 / 240 m; the ghost shows every street and the total quote.

## What auto-pauses

| Trigger | Pauses | Resumes |
|---|---|---|
| Open Build (tray or panel) | yes | on Done, at the previous speed |
| Pick a fix in a card (preview) | yes | on Cancel or after Build it |
| Rewind dialog | yes | Keep playing → previous speed |
| App in background / tab hidden | yes | no — stays paused, clock chip red |
| Crash or emergency call | **no** (Gus reports it) | — |
| Gridlock near-full | no; banner only | — |

The "Auto-pause on build" setting (P1) can turn off the first two rows.

## Focus order and keyboard

Focus order: HUD left → HUD right (money, clock, menu) → play bar (speeds, Build, Undo, Redo) → Gus → open card (title, close, content, actions) → map (one stop; arrows pan inside it). Opening a card moves focus to its title; closing returns focus to what opened it.

| Key | Action |
|---|---|
| Space | pause / resume |
| [ / ] | slower / faster (❚❚ ↔ 1× ↔ 2× ↔ 4×) |
| B | open / close Build |
| 1–7 | pick tool (Roads, Lanes, Junctions, Lights, Zones, Crossings, Rules); the active tool's key puts it down |
| F | Presets ↔ Full controls in an open panel |
| T | traffic colours on / off |
| G | open Gus / incident list |
| Arrow keys | pan 80 pt (Shift × 4) |
| + / − | zoom |
| Ctrl/Cmd + Z, Shift + Ctrl/Cmd + Z | undo / redo (touch: Undo button; Redo in the ⋯ menu or long-press Undo) |
| Escape | cancel preview → close card → close tray, in that order |
| ← → in a timing stepper | ±1 s (Shift ±5) |

Screen readers: the map is a single labelled region ("Town map, {town}, {n} cars, gridlock {p}%"); selection changes are announced politely (`aria-live`); incidents are announced once, with the Light wording regardless of the humour setting.

## Motion

| What | Duration / easing | Reduced motion |
|---|---|---|
| Card / panel in and out | 180 ms standard | 120 ms fade |
| Bottom sheet | 220 ms standard | 120 ms fade |
| Result chip in | 160 ms slide down 8 pt | fade |
| Gus pose change | 240 ms one hop (alarmed) | pose swap, no hop |
| Badge count change | 120 ms scale 1 → 1.15 → 1 | none |
| Fly to incident | 600 ms pan + zoom | cut |
| Gridlock near-full edge glow | 2 s pulse | static alarm edge |
| Debt red banner | 1 s pulse | static |
| Indicators / hazards | 400 ms blink | steady |
| Siren bar | 400 ms swap | steady split |
| Emote appear | 120 ms pop | none |
| Button press | 80 ms sink | instant |

Nothing animates on the map per agent except lamps and siren bars (performance budget: no blur, glow or shadow per agent).
