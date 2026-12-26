# Screens: pictures of the Street Level design

Fifty pictures rendered from the visual pages of the Claude Design project "Design audit scoping", so the agents have something to build from after standalone Claude Design closes on December 14, 2026. They were captured on November 11, 2026 from the full export (`Design Audit scoping.zip`, the same files as this handoff package).

**The handoff files win.** Where a picture and a file in `docs/design/handoff/` disagree, follow the file. Pages 06 to 10 come from earlier design rounds and were never redrawn, so they show a few things that later rounds changed:

- Page 06 gives the night "Stopped" colour as `#FF6B6B` and an emote cap of 3. The night set is now Moving `#186630` and Stopped `#DE5F7F`, and the caps are 6 / 8 / 4 (`01-tokens.json`, `02-sprites.md`).
- The "real neighbourhood" frames on pages 06 and 10 are stand-ins. The real one is Streetsville, on page 11.
- Page 08 gives the speed buttons as 42 × 44 pt. They are 44 × 44 each (`03-components.md`, and `11-speed-buttons-chip-states-fredoka.webp`).
- Page 08 names the causes `leftTurnGap` and `starvedApproach`, and a caption in page 09's fifth story says "starved approach". The final causes are `left_turn_starved`, `spillback` and `long_red` in the design files (`09-sim-data.md`), written `leftTurnStarved`, `spillback` and `longRed` in the contracts.
- Page 08's result chip has four states. It now has seven (`03-components.md`).
- Page 08 says only that Rewind sits behind a confirmation; Redo's place in the ⋯ menu was settled later (`08-change-list.md`).
- Page 09's first story says Gus stays quiet because it's a jam, not an incident. In the final flow he gives a one-time pointer at the first jammed corner (`07-flows.md` story 1, `gus.firstMinute.*` in `06-copy.json`).
- Page 07's voice table (`07-gus-voice.webp`) shows tone and layout only. Its sentences are superseded: take every line from `06-copy.json`, where crash and near-miss lines are built from an opener plus the incident's cause.

## Start here

| To build | Look at |
| --- | --- |
| The play screen, cards, tray and menu on a phone | `08-phone-p1` to `08-phone-p10` |
| The same on desktop, with the docked panel | `08-desktop-d1` to `08-desktop-d4` |
| Any state at another size (landscape phone, tablet) | `11-state-01` to `11-state-12` |
| How a flow moves from screen to screen | `09-story-1` to `09-story-5` |
| The map renderer | `06-three-zooms`, `10-downtown-day`, `10-night`, `11-streetsville`, `11-block-interiors` |
| Vehicles and their states | `06-vehicles` |
| Gus | `07-gus-poses`, `07-gus-sizes-and-palette`; `07-gus-voice` for tone only (his lines are in `06-copy.json`) |

## 08 Key Screens

Phone frames are 390 × 844 drawn at 1.5×; desktop frames are 1440 × 900 at 1×. Each picture keeps its caption.

| File | Shows |
| --- | --- |
| `08-phone-p1.webp` | Play screen. The jam is visible, and a hint pin names a known cause. |
| `08-phone-p2.webp` | Corner card with a known cause. Picking a fix previews it on the map and pauses play. |
| `08-phone-p3.webp` | Busy corner. No cause is named, and the fixes are general ones. |
| `08-phone-p4.webp` | Build tray, pinned. Grid preset, one-finger drag, live quote. |
| `08-phone-p5.webp` | Refused before commit. Red ghost and tag on the map, the reason in the tray. |
| `08-phone-p6.webp` | Incident with Gus. An ! pin marks the scene while it's active. |
| `08-phone-p7.webp` | Gus's button opens the incident list, grouped by incident, with the explainer at the top. |
| `08-phone-p8.webp` | Result chip, first run. It offers Replay to compare and doesn't guess. |
| `08-phone-p9.webp` | Result chip on a replay. Same seed, same clock window. |
| `08-phone-p10.webp` | The Rewind confirmation, over the ⋯ menu. The dialog covers the menu's Hints setting; the menu's rows are listed in `03-components.md`. |
| `08-desktop-d1.webp` | Play screen with the corner card docked, and the queue table. |
| `08-desktop-d2.webp` | Busy corner docked, with the result chip after a replay. |
| `08-desktop-d3.webp` | Pinned Build tray (keys 1–7). The tool docks in the panel; the refusal shows on the map. |
| `08-desktop-d4.webp` | Incident with Gus. His bubble sits bottom-left, and the incident list docks on the right. |
| `08-rules.webp` | The page's four rules: speed on phones, hints, the result chip, refusals. |
| `08-reason-templates-and-chip-states.webp` | The corner card's reason templates and the result chip's wording (see the note above). |

## 09 Storyboards

One picture per story, each a row of numbered frames with a caption under every frame. Drawn at about 0.85 of full size for phone frames.

| File | Story |
| --- | --- |
| `09-story-1-first-minute.webp` | 1 · First minute: a new player opens a jammed town |
| `09-story-2-fix-a-junction.webp` | 2 · Fix a junction: traffic light, then left-turn arrow |
| `09-story-3-build-a-grid.webp` | 3 · Build a street grid on a blank lot, by touch |
| `09-story-4-a-crash.webp` | 4 · A crash happens |
| `09-story-5-full-controls.webp` | 5 · Fan mode: Full controls with mouse and keyboard |

## 11 Handoff

**Every state at four sizes.** Each picture is one state, left to right: phone 390 × 844 (drawn at 0.75 of full size), landscape phone 844 × 390 (0.75), tablet 834 × 1194 (0.6) and desktop 1440 × 900 (about 0.5). They show layout; the exact numbers are in `04-screens.md`.

| File | State |
| --- | --- |
| `11-state-01-loading.webp` | Loading |
| `11-state-02-empty-lot.webp` | Empty lot |
| `11-state-03-running-1x-streetsville.webp` | Running at 1×, on Streetsville |
| `11-state-04-running-4x.webp` | Running at 4× |
| `11-state-05-paused.webp` | Paused |
| `11-state-06-selected-junction.webp` | Selected: a junction |
| `11-state-07-selected-vehicle.webp` | Selected: a vehicle |
| `11-state-08-editing.webp` | Editing |
| `11-state-09-refused.webp` | Refused |
| `11-state-10-incident.webp` | Incident |
| `11-state-11-incident-list-explainer.webp` | Incident list and explainer |
| `11-state-12-alert-gridlock.webp` | Alert: gridlock |

The rest of the page:

| File | Shows |
| --- | --- |
| `11-streetsville.webp` | Streetsville in five phone frames: whole area, Queen & Main, night, a close-up, mid zoom. |
| `11-decisions.webp` | The eight decisions from the real geometry (also in the handoff `README.md`). |
| `11-block-interiors.webp` | Fix 1: paved rear lots with stalls, before and after. |
| `11-night-congestion.webp` | Fix 2: the night congestion colours and their lightness values. |
| `11-speed-buttons-chip-states-fredoka.webp` | The 44 × 44 speed buttons, the seven result-chip states, and self-hosted Fredoka. |

## 06 Toy Town Map Sheet, 07 Gus, 10 Map Look v3

| File | Shows |
| --- | --- |
| `06-rules.webp` | The map's drawing rules: the colour band, outlines, shadows, layers. |
| `06-three-zooms.webp` | King & Main at three zooms, and the plaza with its lot and drive-thru. |
| `06-night-and-real-map.webp` | Night, and a stand-in real neighbourhood. |
| `06-colour-tokens.webp` | The colour band as tokens, congestion and crash notes. |
| `06-vehicles.webp` | Vehicles at real scale, and their state layers. |
| `07-gus-poses.webp` | Gus's three poses: calm, alarmed, smug. |
| `07-gus-sizes-and-palette.webp` | His sizes, palette and badge rules. |
| `07-gus-voice.webp` | His voice at each humour level: tone only, the sentences are superseded by `06-copy.json`. |
| `10-rules.webp` | Round 3's summary of what changed. |
| `10-downtown-day.webp` | King & Main by day, round 2 against round 3. |
| `10-night.webp` | Night at play zoom, a night crash, and the signal and chaos-tint note. |
| `10-tokens-and-neighbourhood.webp` | The new downtown tokens, and a stand-in neighbourhood by day and night. |

## How they were made

The export was unpacked into an empty folder and served from `127.0.0.1` with Python's `http.server`. A Playwright script (Chromium, from the repo's `node_modules`) opened each page, waited for the fonts and the maps, and cropped each screen, story, state row or section. Requests were limited to that local server, the three unpkg scripts the pages load (React, ReactDOM, Babel) and Google Fonts; nothing else was asked for. The crops were saved as WebP at quality 72.

Pages 01 to 05 (the audit and the three directions that led to Street Level) are not here; they are in the export if anyone needs the history.
