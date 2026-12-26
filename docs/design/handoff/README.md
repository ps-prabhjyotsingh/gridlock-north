# Gridlock North · Design handoff (section 8)

Direction: **Street Level** (toy-town map, floating HUD, Build tray, cards with fixes, Gus). Map look approved in round 3; Streetsville import rules confirmed in this round.

| # | File | Section 8 item |
|---|---|---|
| 1 | `01-tokens.json`, `01-tokens.md` | Design tokens, contrast and L* checks, Fredoka self-hosting |
| 2 | `02-sprites.md` | Sprite sheet spec (vehicles, states, 15 emotes, pins, icons, Gus) |
| 3 | `03-components.md` | Component inventory with states and sizes (incl. 44 × 44 speed buttons, six result-chip states) |
| 4 | `04-screens.md` + **11 Handoff › Screens** | Every P0 state at 390 × 844, 844 × 390, 834 × 1194, 1440 × 900 |
| 5 | `05-interactions.md` | Gestures, snapping, auto-pause, focus order, keys, motion + reduced motion |
| 6 | `06-copy.json` | Every player-facing string as keys, Light / Medium / Heavy where humour applies |
| 7 | `07-flows.md` + **09 Storyboards** | The five stories, final |
| 8 | `08-change-list.md`, `09-sim-data.md` | Change list for Lane B; data each screen needs (NEW = contract change) |
| — | `10-real-maps.md` | OSM import and drawing rules (Streetsville) |

Reference renderers (design stand-ins, not production code): `gn-map.js` (generated town, palettes `r4` / `r4n`), `gn-real.js` (OSM GeoJSON → map), `Screen.dc.html` (screen kit).

## Decisions log (this round)

- Map look approved (round 3). Fix 1: paved rear lots with stalls. Fix 2: night Moving `#186630`, Stopped `#DE5F7F` (≥ 11 L* apart, normal / deutan / protan).
- A: sage roofs → stone / sand. B: lawn ground + paved forecourts; land use from roofs; OSM land-use areas classify `building=yes` only, never tint the ground; no Voronoi lots.
- C, D applied: stitch split ways, inherit lane tags; square junction ends.
- E: tapers come from the simulation's 20 m turn-bay geometry; the renderer draws lane edges from the sim, never its own rule. A lane-count step before a junction becomes a turn bay on the joined road.
- F: level crossings are scenery.
- G: Streetsville's two "mid-block" signals are **plaza entrances** (signal node shared with a service road / parking aisle) and draw as lights at the lot entrance. Walk signal is designed and in the copy, but the contract change waits until a curated map needs one.
- Stop nodes on approaches snap to the next junction along the street (`direction` picks the side).
- H: real maps load signals and stop signs from the data; auto-control rules only for player-built junctions.
- Result chip: **few**, **changed** and **ended early** added; no chip when nothing was edited since the compared run.
- Gus's crash and near-miss lines follow the incident cause. `ran_stop_sign` copy added. Persona: **Phone Scroller**.
- Redo is in the ⋯ menu on phones and landscape.
- Fonts and sprites count against the 370 KB total budget, and 315 KB of it is already JavaScript and CSS. No 3× sheets; the vehicle sheet is chosen by zoom × DPR; Gus is 1× and 2× only, loaded on first appearance; everything is WebP lossless. The startup set fits (354 KB); the 2× and 3× worst case is about 26 KB over if lazy loads count (see 02-sprites).
- `warn` and `textFaint` darkened to pass contrast.
