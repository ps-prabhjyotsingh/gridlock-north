# 09 · Data each screen needs from the simulation

Legend: **✓** in the contracts today · **M2** listed in the brief as coming in M2 · **NEW** not in the contracts — needs a contract change (flagged for you to add).

## Every frame (10 Hz)

| Used by | Data | Status |
|---|---|---|
| Map | agent x, y, heading, speed, kind, states (braking, indicating L/R, chaos, siren, lights, crashed, broken down, parked, parking, double-parked, towing, jaywalking) | ✓ `agents` buffer |
| Map, emotes | one emote id per agent | ✓ (align ids with `02-sprites.md` names) |
| Map | per-lane signal state | ✓ `laneSignals` |
| Map, legend | per-lane congestion (speed / limit or none) | ✓ `laneCongestion` |
| Clock chip | game clock | ✓ `clockS` |
| Gus, feed, pins | incident events | ✓ `incidents` |
| Chaos tint | "spotted" flag per chaos agent (first notable act) | **NEW** — a bit in the agent state flags, so the app doesn't have to infer it from emotes |
| Stars chip | live goal progress per goal (value, target, met?) | **NEW** — e.g. `goals: [{id, value, met}]` once a second |
| Gridlock meter | gridlock 0–1 | **NEW** if not already sent; today's HUD shows "not available yet" |
| Money chip, debt banner | budget now, and income/cost rate (Infinite) | **NEW** (M3) |

## Per screen

| Screen / component | Request | Data back | Status |
|---|---|---|---|
| Loading veil | `load` | `ready` + a progress step (`roads` / `traffic`) | **NEW**: progress events (optional; without them the bar shows two fixed steps) |
| Corner card (known cause) | `inspect node` | control, approaches (queued, averageWaitS, pedestriansWaiting) | ✓ |
| Corner card cause | — | **cause code per junction**: `left_turn_starved` (road), `spillback` (from node), `long_red` (road, wait) | **NEW** — the "Why" box and ↰ ⇇ ◔ pins depend on it |
| Busy corner | `inspect node` | same, no cause | ✓ |
| Hint pins | — | list of {node, cause} the sim currently flags, max 3 | **NEW** (same source as the cause code) |
| Vehicle / walker card | `inspect agent` (1 Hz while open) | activity, reason, causeAgentId, incidentId, stoppedS, trip (purpose, mode, from, to, elapsedS, emptyRoadS) | ✓ |
| Vehicle card "from → to" | — | human names for trip ends (zone or building name, else street) | **NEW**: zone `name` |
| Lot card | `inspect lot` | capacity, occupied | ✓ |
| Lot card "looking for parking: n" | — | count of agents with activity `looking_for_parking` targeting the lot | **NEW** |
| Incident list | events | kind, cause, place (road/node/zone), agents, responder, laneIds, injury, spareS, responseS, speedKmh, limitKmh, shared incident id | ✓ |
| Incident cause `ran_stop_sign` | — | red-light runners rolling through two-way and all-way stops | ✓ (in the contracts since 8 Nov) — copy added |
| Incident persona | — | chaos type of the agent that caused it | **NEW**: `chaosType` on near_miss / crash events (today the app would have to look up the agent, which may have left) |
| Incident place names | — | road names and junction names ("King & Main") | ✓ road `name`; junction name = names of its two biggest roads (app-side) |
| Responder base name | — | "from Elmvale General" | **NEW**: zone `name` for hospitals, fire stations, tow yard |
| Tools: quote | `quote` | cost or refusal code + detail | ✓ |
| Refusal live preview | `quote` on every preview change | refusal code + **position** of the conflict | **NEW**: conflict point (x, y) so the map tag sits at the right spot |
| Zones tool | — | which roads a drawn polygon takes (midpoint rule) | app-side (geometry package) |
| Crossings tool | — | crossing kinds incl. **walk_signal** | **LATER** — add `walk_signal` to `CrossingKindSchema` when a curated map needs one (Streetsville has none). Design and strings are ready: drivers stop on red and wait for green; a crossover stays "yield until the walker has fully crossed". |
| Result chip | — | **per-junction trip delay for the run window**: trips through node N between 7:00 and now, mean time through, count | **NEW**: per-junction aggregate, keyed by run (seed + edit-history hash) so a replay can compare |
| Result chip "changed" | — | whether node N or a road into it was edited since the compared run began | app-side (edit history) |
| Gridlock banner | — | gridlock 0–1 (thresholds 0.5, 0.85 app-side) | see above |
| Undo / redo toasts | `edit` | `mapChanged` with cost / refund | ✓ |
| Autosave restored | — | — | app-side |

## Real maps (Streetsville and later)

| Need | Status |
|---|---|
| Load signals and stop signs **from the map data**; auto-control rules only for junctions the player builds | **NEW** (map import), decision H |
| Zones from building tags + OSM land-use areas for `building=yes`; size/position fallback | **NEW** (map import) — see `10-real-maps.md` |
| Level crossings as scenery (no rail sim) | none |
| Signals where a street meets a service road or parking aisle → traffic lights at the lot entrance, driveway as a junction leg | **NEW** (map import) |
| Stop nodes tagged on an approach → snapped to the next junction along the street | **NEW** (map import) |
| Walk-signal mid-block crossings | **LATER** (none in Streetsville) |
| Parking lot capacity from stall rows along `parking_aisle` (2.75 m stalls both sides) | **NEW** (map import) |
