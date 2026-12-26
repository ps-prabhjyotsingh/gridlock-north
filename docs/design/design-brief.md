# Gridlock North — Design brief for the design overhaul

> **For Claude Design.** This brief is everything you need to redesign Gridlock North's interface and look. Read it end to end before you draw anything. Your job is to **explore several genuinely different design directions, compare them honestly, recommend one, and then refine it into a handoff** that Claude Code and Codex can build without guessing. The maintainer approves the design; the approved design comes back to the coding agents.
>
> Written November 7, 2026, by Claude Code (Lane A), from the living plan, the M1 and M2 phase docs, the shared contracts and the current build.

---

## 0. How to work through this brief

Follow these steps in order. Don't skip to polished screens.

1. **Understand the game.** Read sections 1–3. Play the current build (section 10) on a phone and on a desktop if you can, or study its screenshots.
2. **Audit what's there.** Write down what is hard to understand, and why, for a non-technical player (section 2 lists our suspicions; confirm or reject each one, and add your own).
3. **Brainstorm widely.** Produce **at least three distinct design directions** (section 7). They must differ in kind, not only in colour: layout model, tool model, map style, and how the game explains itself.
4. **Storyboard each direction** through the same five player stories (section 7.3), so they can be compared fairly.
5. **Compare** the directions in one table against the criteria in section 7.4, then **recommend** one (or a blend) and say what you'd give up.
6. **Ask the maintainer** the open choices as a short list of decisions with options and your recommendation (section 11). Wait for answers on anything that changes the direction.
7. **Refine** the chosen direction into the handoff package (section 8): design tokens, components, screen specs at four sizes, states, motion, copy and flows.

Where this brief says **fixed**, treat it as a constraint. Where it says **open**, you're free to propose something better, as long as you explain why.

---

## 1. The game in one page

**Gridlock North** is a traffic-management puzzle game set in Ontario, Canada. Players fix traffic in small towns and real Ontario neighbourhoods by building and changing roads, lanes, intersections, signals, speed limits and rules, and then watching a live simulation of every car, truck, pedestrian and emergency vehicle react.

- **Hook:** "Fix the traffic on your own street." Real Ontario neighbourhoods (from OpenStreetMap) are in the game, alongside generated towns.
- **Platforms (fixed):** one web app (installable PWA) for **phones, tablets and desktops**, in **portrait and landscape**, with **touch, mouse and keyboard** all first-class.
- **Players:** mostly **non-technical**: people who know traffic from the driver's seat, not from engineering. City-builder fans are the secondary audience; they want depth one tap away.
- **Tone (fixed):** grounded, with a humour setting (Light, Medium (default), Heavy) that changes wording, never information.
- **Launch:** June 2027 (Toronto Games Week). Free.

### Modes (fixed)

| | Campaign | Real Ontario | Infinite | Casual |
| --- | --- | --- | --- | --- |
| Map | Designed puzzle levels on generated towns | Curated real neighbourhoods | A generated town that grows in waves | Any unlocked map |
| Time | Fixed run (for example one morning rush), pausable | Before/after: watch the jammed "before" rush, edit while paused, replay the same rush | Continuous | Follows the map |
| Money | Fixed budget per level | Fixed budget | Income from completed trips; may go below $0 for a while, with alarms | Unlimited |
| Ends when | Gridlock meter fills, or money runs out | Same as Campaign | Gridlock meter fills, or the debt timer runs out | Never |
| Score | Three goal stars plus a detail report | Stars compare against the "before" run | Milestone stars, days survived | Stars plus report |

### Core loop (fixed)

1. **Observe:** run the sim; watch congestion colours, emotes and the gridlock meter.
2. **Diagnose:** tap a jammed intersection or a vehicle to see why, in plain words.
3. **Change:** edit roads, lanes, signals, signs, speed limits and rules. Each change has a price (shown; charged from M3, except in Casual).
4. **Run:** continue or replay. The same traffic seed replays exactly, so before/after comparisons are fair.
5. **Score:** stars for goals met, with the detail report one tap away.

### What's in the simulation (what the UI must be able to show)

- **Road users:** cars on commutes, errands and school runs; **chaos drivers** (speeder, lane weaver, red-light runner, distracted driver, blocker, breakdown); **ambulances and fire trucks** with lights and siren (traffic pulls right and stops); **tow trucks and road crews**; **pedestrians** (crossing at crosswalks, pedestrian crossovers and school crossings, plus jaywalkers); **delivery vans** (double-park briefly) and **trucks** (slow, wide turns, truck routes).
- **Incidents:** near-misses and crashes come from chaos drivers' risky moves only; crashes block lanes until a tow truck clears them; buildings make medical and fire calls.
- **World:** street parking, lots and garages (cars circle when full); drive-thru queues that can spill onto the road; speed zones and school zones; crossings; rules (truck bans, no parking, no right on red, no left turn, "Walkers first"); later construction zones, rivers, bridges, rail, day/night and a weekly cycle.
- **Time:** cars move in real time. The clock shows time of day only and runs about 15× faster (about 4 real minutes per game hour at 1×). Speeds: pause, 1×, 2×, 4×, rewind to start.
- **Scale:** maps up to about 1.5 × 1.5 km; up to about 1,000 agents on a phone (1,500 later).

---

## 2. Why we're redesigning

The maintainer's words, November 7, 2026: **"The design right now isn't good and is hard to understand. We need a dedicated round for the design rehaul."**

The current build was built tool by tool to prove the simulation and the editing model. Our suspicions about what's wrong (**confirm, reject or add to these in your audit**):

1. **It looks like an engineering tool, not a game.** Grey roads, small labels, panels of options; little sense of place, character or reward.
2. **It doesn't tell you what to do.** On opening, a town is running, but nothing says what's wrong, where to look, or what a good first move is.
3. **The map is hard to read at phone size.** Lanes, turn arrows, stop signs, signal states and roundabouts are tiny; it's hard to tell a junction's control or a road's class at a glance.
4. **Tools are organised the way the code is** (Roads, Lanes, Intersections, Signals), not the way a player thinks ("this junction is jammed, what can I do here?").
5. **Cause and effect are invisible.** After an edit, it's not obvious whether it helped. Congestion colours average over about 30 seconds and include red-light waits, so quiet streets into a signal can read as "slow" (decision 67: revisit in playtests).
6. **Costs and refusals feel abrupt.** Quotes and "can't do that" messages appear in panels and toasts without much context.
7. **M2 adds a lot to show:** many kinds of road user, chaos drivers, emotes, incidents, emergency responses, pedestrians, parking, zones and rules. Without a clear visual language and a way to explain events, the screen will become noise.

---

## 3. Audience and design principles

These principles come from decisions already made. Treat them as **fixed** unless marked open.

1. **Understand what's wrong within a minute, without reading a number.** Congestion colours and emotes tell the story; words explain on demand.
2. **Plain words.** No traffic-engineering jargon in player-facing text ("Main road", not "arterial"; "Traffic light timing", not "phase plan"). Every string lives in the English translation file; no literal strings in components.
3. **One row of tools.** A new player never sees more than one row of tool groups. Campaign unlocks tools level by level.
4. **Presets first, depth one tap away.** Every tool has a **Presets** view (two to four plain choices) and a **Full controls** view for fans. The first launch asks "Have you played traffic or city-building games before?" (Yes = Full, No = Presets); Settings changes the default. (Fixed as a requirement; how the switch looks and where it lives is open.)
5. **Information never rides on colour or emotes alone.** Everything an emote or colour says is also available in words (tap for details, the explainer, the report). Congestion colours must work for colour-blind players (today: four steps separated by lightness, at least 11 CIE L* apart, also for deuteranopes).
6. **Big targets.** Every touch target is at least **44 × 44 points**.
7. **The same parts on every device.** A player who moves from phone to laptop should find everything where they expect it, adapted to the screen. (The current five-part layout is described in section 10; the layout itself is **open**.)
8. **Undo is always in reach,** and undo refunds an edit in full.
9. **Build tools pause the sim** by default (with a setting to turn that off), so players can think.
10. **Warm minimal flat** is the agreed art direction: shapes drawn in code from a theme file, plus one sprite sheet for vehicles, emotes and icons, so an artist can restyle later without code changes. (The style direction is **open** within that technical constraint: propose alternatives if you believe they read better; see 7.1.)
11. **Humour is a dial, not a requirement.** At Light, chaos drivers have plain labels ("Speeding driver"); at Medium and Heavy they get character names (Lead Foot, Amber Gambler, Phone Scroller, Lane Hopper, Double Parker). Information is identical at every level.

---

## 4. Scope of this design round

### P0: design now (needed for M2, January–February 2027)

**The play screen, end to end:**

- **Map rendering language:**
  - **Network:** road classes (local, collector, arterial), lanes and lane markings, turn bays and per-lane arrows, one-way roads, junction controls (none, two-way stop, all-way stop, signals with per-lane signal state, roundabouts), and zones/buildings coloured by land use (homes, shops, industry, school, hospital, fire station, tow yard).
  - **Road users:** every vehicle and pedestrian kind, with their states (braking, indicating, lights and siren, crashed, broken down, parked, double-parked, towing, jaywalking, chaos tint).
  - **M2 features:** crosswalks, crossovers and school crossings; speed and school zones; parking lots; drive-thrus.
  - **Overlays:** congestion colours (on/off), selection, hover, edit previews (ghost roads, snapping), refused-edit feedback.
- **HUD:** goal stars, gridlock meter, money, clock (12-hour, "7:42 AM"), time controls (pause, 1×, 2×, 4×, rewind), traffic-colours toggle.
- **Tools** (presets and full views), with live cost quotes, confirm/cancel, and refusal messages:
  - Roads: draw, delete, grid.
  - Lanes: add a lane, add a turn lane, per-lane arrows.
  - Intersections: stop sign, traffic light, roundabout, plus "no signs".
  - Signals: Balanced, Favour main road, Add left-turn arrow, full timing editor.
  - **New in M2:**
    - **Zones:** draw an area; speed limit, school zone, community safety zone.
    - **Crossings:** a crosswalk at a junction leg; a pedestrian crossover or school crossing at a junction or mid-block.
    - **Rules:** truck ban and no parking per road; no right on red and no left turn per approach; "Walkers first" per junction.
- **Undo and redo**; the **more-options menu** (long-press or right-click on a road or junction); **hover tooltips** on desktop; **keyboard shortcuts**.
- **Diagnostics:**
  - **Emotes** over vehicles and pedestrians: 15 situations, a small cap, most severe first (section 9.3).
  - **Tap for details** on a vehicle, pedestrian, junction or parking lot: what it's doing and why (section 9.4).
  - **Incident feed:** recent near-misses, crashes, breakdowns, emergency calls and responses; tap to fly the map there.
  - **"Why did that happen?" explainer:** plain-language cause, in three humour levels.
- **Notifications:** autosave restored ("Your town was restored · Start over"), edit refused, auto-pause on build, gridlock warnings (meter at half and near full: emote, sound, screen-edge glow), Infinite's debt alarm banner (amber, then red and pulsing).

### P1: design in this round if there's time; otherwise next (M3–M4)

- First launch (the one question), **home**, mode select, level select (Campaign chapters, Real Ontario map picker, Infinite, Casual).
- **Pre-run brief** (three goals in plain words, budget), **result screen** (stars, detail report, before/after side by side for Real Ontario), **run over** (gridlock or out of money).
- **Settings** (controls default, humour, audio volumes, auto-pause, autosave), **sign-in nudge** after level 3 (email magic link; guest first), feedback button, help/replay tips.
- **Onboarding:** guided level 1 (connect houses to a shop with one road, then add a traffic light when a jam forms; a highlight points at the next tap; instructions one sentence at a time) and first-use tips (one line plus a small animation; "Got it" dismisses).
- Day/night palette swap; OpenStreetMap attribution placement.

---

## 5. Functional requirements (what each part must do)

### 5.1 Editing model (fixed behaviour)

- The sim worker owns the map. A tool builds an **edit**, asks for a **quote** (price, or a refusal with a reason), the player confirms, the worker applies it and sends back the new map plus the edits that undo it.
- **Prices** are shown, never charged, in M1 and M2; from M3 they come from the level's budget (Casual is free). Removing something refunds a share (25% today). Undo refunds in full; redo charges again.
- **Refusals** have reason codes, each with a plain message: a road under 10 m between junctions; roads that would cross without a junction; lanes that break a rule (a turn bay in the middle, no full-length lane, more than six lanes a direction); controls that don't fit the junction; a stale selection (the road changed). Design how a refusal is shown *before* the player commits (live preview) as well as after.
- **Drawn roads snap and split:** an end within the 44-point target snaps to a junction; an end on the middle of a road makes a T; a road drawn across another makes a crossing junction. Straight roads only for now (bends later). Overshoots under 20 m are trimmed.
- **New junctions get sensible controls automatically:**
  - Local × local: none (yield to the right).
  - A smaller road meeting a bigger one: two-way stop, with the bigger road keeping going.
  - Collector × collector: all-way stop.
  - Arterial × arterial and arterial × collector: traffic lights.
- **Autosave:** each edit saves at once (one slot per level); on reload the town is restored at the level's start time.

### 5.2 Tools: presets and full views

| Tool | Presets (plain choices) | Full controls |
| --- | --- | --- |
| Roads | Small street, Main road, Big road; Grid (drag a rectangle; blocks of 120, 180 or 240 m) | Class (local, collector, arterial), lane count, one-way |
| Lanes | Add a lane; Add a turn lane (asks left or right; about 30 m, room for ~4 cars) | Per-lane arrows (left, through, right), bay side and length |
| Intersections | Stop sign (two-way or all-way to suit the roads), Traffic light, Roundabout | No signs; two-way stop (pick the roads that keep going) or all-way; roundabout size (Small 12 m, Standard, Large) |
| Signals | Balanced (20/20 s), Favour main road (27/13 s), Add left-turn arrow (leading lefts on the main road) | Phases: green 5–90 s, amber 3–6 s, all-red 0–4 s per phase; arrows per approach |
| Zones (M2) | Draw a zone; pick Slow / Normal / Fast, or School zone (40 km/h at school times) | Exact km/h within 30–80 in 10 km/h steps; school zone on or off; community safety zone label |
| Crossings (M2) | Add a crosswalk (junction leg); Add a pedestrian crossover; Add a school crossing | Place mid-block by distance; change kind; remove |
| Rules (M2) | No trucks (road); No right on red (approach); No parking (street); No left turn (approach); Walkers first (junction) | The same, per road, per approach and per junction |

Notes:
- **Zone membership:** a road belongs to a zone when the midpoint of its centreline is inside the drawn area; the zone tool should highlight the roads a zone will take.
- **Signals are always red, amber and green;** signal state is per lane (green, amber, red).
- **Defaults:** new roads get 40 / 50 / 60 km/h by class.
- **Prices are placeholders** (for example, signals about $300,000, a roundabout about $1.5 million, a stop sign $2,000); show amounts that can run to millions.

### 5.3 Selection and inspection

- **Tap or click** a road, junction, vehicle, pedestrian or parking lot to select it; a context panel shows what it is, what's happening, and what you can do there.
- **Long-press or right-click** opens a short menu for what's under the finger:
  - A road: Remove road, Add a lane, Add a turn lane, Details.
  - A junction: Stop sign, Traffic light, Roundabout, plus Signal timings at lights.
- **Hover (desktop):** after about 0.5 s a tooltip names the thing ("Main road, 50 km/h, 2 lanes" or the junction's control).
- **Keyboard:** number keys pick tools (1 Roads, 2 Lanes, 3 Intersections, 4 Signals; the active tool's key puts it down); arrow keys pan (Shift for faster); Space pauses; Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z redoes; Escape cancels.

### 5.4 Input by device (fixed)

| Action | Touch | Mouse and keyboard |
| --- | --- | --- |
| Draw a road | Drag | Click and drag |
| Pan | Two-finger drag | Right-drag or arrow keys |
| Zoom | Pinch | Scroll wheel |
| Inspect | Tap | Click; hover shows a tooltip |
| More options | Long-press | Right-click |
| Undo / redo | Buttons | Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z |
| Pause | Button | Space |
| Pick a tool | Toolbar | Number keys |

### 5.5 Diagnostics behaviour (fixed in substance; presentation open)

- **Emotes are chosen by the simulation** (one per agent at most, only for notable states). The app shows only a few at once, most severe first, in the order in section 9.3. Tapping a vehicle shows its emote with a one-line reason.
- **Chaos drivers get a subtle red tint once spotted** (after their first notable act, or when tapped).
- **Tap for details** asks the simulation once and then about once a second while open (section 9.4 lists exactly what comes back).
- **The incident feed** lists recent incidents as they happen; each entry has a place and a cause; tapping it moves the map there.
- **The explainer** turns a cause code into a plain sentence at the chosen humour level, for example:
  - Light: "A driver ran a red light at Main and King."
  - Medium: "Amber Gambler ran the red at Main and King. Again."
  - Heavy: "Amber Gambler treats red lights at Main and King as a suggestion."

---

## 6. Constraints (fixed)

**Technology**
- React for the interface, PixiJS (WebGL canvas) for the map. The simulation runs in a Web Worker; the map is redrawn at 60 fps from frames the worker sends 10 times a second.
- **Everything visual must be expressible as design tokens** in one theme file (colours, sizes, spacing, radii, shadows, motion) plus **one sprite sheet** (vehicles, pedestrians, emotes, icons). No hard-coded colours in components.
- Map shapes (roads, markings, junctions, zones) are drawn in code from geometry: design them as rules ("lane marking 0.18 m wide, dashed 3 m on, 6 m off") rather than as bitmaps.

**Performance and size**
- **60 fps with 1,000 agents on a mid-range Android phone** (Galaxy S20 class) and iPhone 13/14. Effects must be cheap: no per-agent blur, glow or shadows on the map; at most a few dozen emote bubbles on screen.
- **Download budgets (gzip):** entry about 92 KB, largest lazy chunk 100 KB, total 370 KB. That rules out large icon fonts, big web-font families and heavy UI libraries. One system font stack or one small variable font. Panels for M2 tools load lazily.

**Accessibility**
- Touch targets ≥ 44 × 44 points; text contrast WCAG AA (4.5:1 body, 3:1 large); never colour alone; congestion steps distinguishable by lightness for colour-blind players; respects reduced motion.

**Layout**
- Works from 320 to 2,560 px wide, portrait and landscape, with safe-area insets (notches, home indicators). The map always gets most of the screen.

**Content**
- English first, translation-ready: design for strings about 30% longer than English; no text baked into images. Real maps carry "© OpenStreetMap contributors".

**Vehicles at real scale**
- A car is 4.5 × 1.9 m; at a typical phone zoom, a car is only about 6–12 px long. Sprites must read at that size; kinds must be told apart by shape and silhouette as much as by colour.

---

## 7. Brainstorm: explore multiple directions

### 7.1 Produce at least three directions that differ in kind

Vary along several of these axes (combine freely), and make each direction a coherent whole:

- **Layout model:**
  - The current five parts (top bar, tool rail or bottom bar, slide-in context panel);
  - A map-first layout with a single floating action bar and bottom sheets;
  - A contextual layout where tools appear where you tap;
  - Split view with a persistent inspector on large screens.
- **Tool model:**
  - Tool-first (pick a tool, then act on the map);
  - Object-first (tap the thing, then see what you can do to it);
  - Problem-first (the game highlights a problem and offers two or three fixes, such as "This junction is jammed: add a left-turn arrow, add a lane, or try a roundabout");
  - A blend.
- **Map style:**
  - Warm minimal flat (current direction);
  - Schematic or transit-map clarity;
  - Toy-town or isometric-feel flat (still 2D top-down);
  - Blueprint or night mode.
  - Say how each keeps lanes, controls and signal states legible at phone size.
- **Explaining the game:**
  - Emotes plus feed;
  - A narrator or advisor character;
  - A "traffic report" ticker;
  - Pinned problem markers on the map;
  - A replay of the last incident.
- **Feedback on edits:**
  - Before/after flashes;
  - A small "trips faster/slower" delta;
  - Live mini-charts;
  - Ghost previews of where traffic will go.

At least one direction should stay close to today's structure (a safe evolution); at least one should be bold.

### 7.2 For each direction, show

1. **Concept** in two or three sentences, plus a mood board or visual references described in words (and generated where you can).
2. **Key screens** at phone portrait (390 × 844 pt) and desktop (1440 × 900):
   - the play screen with a jam visible;
   - a tool open, with a quote;
   - tap-for-details on a vehicle and on a junction;
   - the incident feed with the explainer.
3. **The map language:** a junction with lights and turn bays, a roundabout, a two-way stop, a school zone, a crosswalk; each vehicle kind; three or four emotes; a crash with a tow truck arriving.
4. **The five stories** below, as storyboards (four to six frames each).
5. **Pros, cons and risks** (including what's hard to build on React plus PixiJS, and performance risks).

### 7.3 The same five stories for every direction

1. **First minute:** a new player opens a jammed town. How do they learn what's wrong and make a first fix?
2. **Fix a junction:** a busy intersection queues every rush hour; the player tries a traffic light, then a left-turn arrow, and sees whether it helped.
3. **Build a street grid** on a blank lot with a main road, by touch on a phone, with snapping, quotes and undo.
4. **A crash happens:** a red-light runner hits a car; a tow truck and an ambulance come; the player finds out why and what to change (for example, a protected left or a lower limit).
5. **Fan mode:** an experienced player switches to Full controls and edits a signal's phases and a lane's arrows on a desktop with mouse and keyboard.

### 7.4 Compare directions in one table

Score each direction (for example 1–5) and explain the low scores:

- First-minute clarity for a non-technical player.
- Map legibility at phone size (controls, lanes, signal states, kinds of road user).
- Touch ergonomics (one-handed reach, gesture conflicts with pan, pinch and draw).
- Depth and speed for fans (Full controls, keyboard).
- Legibility of chaos, incidents and emergencies without clutter.
- Fit with the technical constraints (tokens and sprite sheet, 60 fps, bundle budgets).
- Implementation cost and risk.
- Character and memorability (would someone screenshot it?).

Then **recommend** one direction (or a named blend), list what it gives up, and list the decisions the maintainer must make (section 11).

---

## 8. Handoff package (what to give back once a direction is approved)

Deliver as markdown specs plus images. The coding agents implement from this, so be explicit. Anything you don't specify, they'll guess.

1. **Design tokens** as JSON, organised like the current theme file:
   - `color`: UI surfaces and text; the map palette (ground, roads by class, markings, zones by land use, water later); the four congestion steps; signal states; vehicle kinds and states; selection, hover, preview, error.
   - `space`, `radius`, `elevation` or shadows, typography (family, sizes, weights, line heights), `motion` (durations, easing), and map sizes in metres (lane width, marking widths and dash patterns, stop line, signal and sign sizes, emote bubble size).
   - Include contrast checks for every text and background pair, and lightness (L*) values for the congestion steps.
2. **Sprite sheet spec:** every vehicle and pedestrian kind with its size in metres and its states (braking, indicating left or right, lights, siren, crashed, broken down, towing), plus the chaos tint; all 15 emotes; all icons (tools, HUD, menus). Give each sprite's drawing size at 1×, 2× and 3× and how it reads at 6–12 px.
3. **Component inventory:** each component with its parts, props, states (default, hover, pressed, focused, disabled, selected, loading, error) and sizes. At least:
   - the HUD items, toolbar buttons and tool groups;
   - context panels, preset chips and the Full-controls switch;
   - quote and confirm UI, refusal messages and toasts;
   - the more-options menu and tooltip;
   - the emote bubble, the incident feed item, the explainer card and the details panel (vehicle, junction, lot);
   - dialogs and banners (gridlock warning, debt alarm).
4. **Screen specs** for every P0 screen at four sizes:
   - phone portrait 390 × 844;
   - phone landscape 844 × 390;
   - tablet portrait 834 × 1194;
   - desktop 1440 × 900.
   Show layout, spacing and every state: empty, loading, selected, editing, refused, paused, and running at 4×.
5. **Interaction specs:**
   - gestures and their priorities (pan versus draw versus long-press);
   - snapping and preview feedback;
   - what auto-pauses;
   - focus order and keyboard map;
   - motion (what animates, how long, with reduced-motion alternatives).
6. **Copy:** every player-facing string as translation keys with English text (Light, Medium and Heavy where the humour setting applies), including tool names, presets, refusal messages, activity and reason sentences (section 9.4), incident causes (section 9.5) and the explainer templates.
7. **Flows:** final storyboards for the five stories in section 7.3.
8. **Change list:** what changes from today's build, screen by screen, so Lane B can plan the work, plus anything that needs the simulation or contracts to send more data (flag it clearly; we'll add it).

---

## 9. Data the interface can show

The simulation already sends (or will send in M2) exactly this. Design within it, or flag what's missing.

### 9.1 Every frame, per agent (10 times a second)

- Position (x, y in metres), heading, speed (m/s).
- **Kind:** car, van, truck, pedestrian, ambulance, fire truck, tow truck, road crew.
- **States:** braking, stopped, indicating left, indicating right, chaos driver, siren (lights and siren on a call), lights (flashing lights at work or at a scene), crashed, broken down, parked (curb spots only), parking (pulling in or out), double-parked, towing, jaywalking.
- **Chaos type:** speeder, lane weaver, red-light runner, distracted, blocker, breakdown.
- **One emote id** (section 9.3) or none.

Also every frame:
- each lane's signal state (none, green, amber, red);
- each lane's congestion: average speed as a share of the limit, or "no traffic";
- the game clock;
- new incident events (section 9.5).

### 9.2 The map

- Roads with class, limit, lanes per direction (with arrows and turn bays) and an optional name.
- Junctions with their control and settings.
- Zones (land use, population, jobs; hospitals, fire stations and the tow yard are zones).
- Speed zones, parking lots and garages, drive-thrus, crossings, and rules per road, approach and junction.

### 9.3 Emotes, most severe first (the order the app's cap uses)

1. Crashed.
2. Near-miss.
3. Broken down.
4. Help is coming (crash or breakdown with a tow truck on the way).
5. Ran a red.
6. Pulling over (for an emergency vehicle).
7. Long queue.
8. Weaving.
9. Speeding.
10. Distracted.
11. Waiting to cross (pedestrian).
12. Long red.
13. Looking for parking.
14. In a drive-thru line.
15. Arrived on time (shown sparingly).

The plan's picture ideas, for reference only (redesign them freely):
- fuming face (long queue), tapping fingers (long red);
- grin with speed lines (speeding), smirk and "!" (ran a red), phone (distracted), zig-zag arrow (weaving);
- wide eyes (near-miss), dizzy stars (crashed) then a tow-truck icon (help is coming), smoke and spanner (broken down);
- "P?" (looking for parking), coffee cup (drive-thru), pull-over arrow (pulling over);
- foot tap (waiting to cross), small smile (arrived on time).

### 9.4 Tap for details

**A vehicle or pedestrian:**

- **Activity:** driving, waiting at a signal, waiting at a stop sign, giving way, queued, changing lanes, looking for parking, parking, parked, double-parked, in a drive-thru, crashed, broken down, pulling over, responding (to a call), on scene, returning, towing, walking, waiting to cross, crossing, jaywalking.
- **Reason:** red light, stop sign, oncoming traffic, car on the right, cross traffic, pedestrian, emergency vehicle, blocked lane, traffic ahead, junction full, no gap, parking full, crash, breakdown, medical call, fire call, debris, waiting for the tow.
- **Context:**
  - who it's waiting for (another agent, which you can highlight);
  - the incident it's part of;
  - how long it has been stopped;
  - its trip: purpose (commute, errand, school, delivery), mode (car, van, truck, walk), from and to, time so far, and the same trip's time on empty roads.

**A junction:** its control, plus for each road arriving there: vehicles queued, average wait over the last ~30 s, and pedestrians waiting to cross.

**A parking lot:** capacity and spaces taken.

### 9.5 Incidents

- **Kinds:** near-miss, crash, breakdown, call (one per responder sent), on scene, cleared.
- **Causes:** ran a red light, unsafe lane change, speeding, late braking (distracted), blocked the junction, jaywalking, mechanical failure, medical emergency, building fire.
- **Each event carries:**
  - where it happened (x, y, and the road, junction or building);
  - who was involved;
  - the responder (tow truck, ambulance, fire truck, road crew);
  - blocked lanes;
  - whether someone was hurt;
  - time to spare (near-misses);
  - response time (on scene);
  - speed and limit (for "doing 72 in a 50").
- Events in one incident share an id, so the feed can group a crash with its calls, arrivals and clearance.

---

## 10. The current build (for your audit)

- **Live:** https://gridlock.amaavi.casa (production, M1).
- **Today the player can:**
  - draw roads and street grids, delete them, add lanes and turn bays;
  - set junction controls (stop signs, all-way stops, traffic lights with presets and a timing editor, roundabouts);
  - undo and redo; use time controls, congestion colours with a Traffic toggle, the more-options menu, hover tooltips and keyboard shortcuts;
  - have their town autosaved and restored.
  Traffic runs on a 1 × 1 km test town (or a blank lot) through a 7:00–9:30 morning rush.
- **Current layout (the "five parts"):**
  - top bar: stars, gridlock meter, money, time controls and clock;
  - toolbar: Roads, Lanes, Intersections, Signals, as icon plus word, along the bottom in portrait and down the left side in landscape and on desktop;
  - context panel: slides up from the bottom in portrait, in from the right in landscape and on desktop;
  - undo and redo next to the toolbar;
  - the map fills the rest.
- **Current palette** (warm minimal flat; a starting point, not a requirement):
  - Background `#F3EFE6`, ground `#E5E8D7`, road `#797A72`, lane marking `#F8F3DD`.
  - Zones: residential `#B6CDA6`, commercial `#A9C9D0`, industrial `#CABAA4`, school `#E8CA82`, hospital `#DCAAA1`.
  - Vehicle `#436C80` (braking `#294555`).
  - Signals: green `#47805A`, amber `#C58A26`, red `#BA5147`.
  - Congestion: free `#25683F`, slow `#F2CD4F`, crawl `#E8833A`, stopped `#6E1A1A`.
  - UI: surface `#FFFCF5`, muted surface `#EAE4D8`, border `#D4CBBB`, text `#333D36`, muted text `#62685E`, accent `#386950`, selection `#B34E18`.
- **Current sizes:** spacing 4/8/12/16/24 px; touch target 44 pt; drag threshold 6 pt; long-press and hover delay 500 ms; panel slide 180 ms.
- **Strings:** about 190 keys in `apps/web/src/i18n/en.json`, grouped by `editor`, `roads`, `lanes`, `intersections`, `signals`, `tools`, `history`, `edit` (refusals), `time`, `clock`, `tooltip`, `save`, `more`, `goals`, `traffic`, `money`, `gridlock`.

---

## 11. Decisions to bring to the maintainer

Present these as choices with options and a recommendation, after the brainstorm and before refining. Add any others your exploration raises.

1. Which direction (or blend) to take forward.
2. Tool model: tool-first, object-first, problem-first, or a blend.
3. Whether the map shows lanes realistically at every zoom or simplifies to a schematic when zoomed out.
4. How chaos drivers are revealed: tint on first act, always visible, or only when tapped.
5. How much the game volunteers advice ("This junction is jammed: try…") versus letting players discover.
6. Where the incident feed and explainer live on a phone (sheet, ticker or pinned markers).
7. Character and branding: a logo or wordmark, a mascot or advisor, the tone of the humour levels.
8. Typography: system fonts only, or one small custom font within the bundle budget.

---

## 12. Out of scope for this round

- The simulation's behaviour, Ontario's road rules, scoring rules, money rules and game modes (all fixed; section 1).
- Sound design and music (M4), and the marketing site.
- Accessibility *options* beyond the fixed requirements (colour-blind palettes, text size settings) are on the roadmap, not in the MVP.

---

## 13. Glossary

- **Local / collector / arterial:** road classes. Players see "Small street / Main road / Big road".
- **Two-way stop:** only the smaller road stops; the bigger keeps going.
- **All-way stop:** everyone stops; first to stop goes first; ties yield to the right.
- **Turn bay:** a short extra lane for turning, about 30 m long, at a junction.
- **Leading left (left-turn arrow):** a short phase before the main green when both directions turn left together.
- **Pedestrian crossover (PXO):** a marked crossing where drivers must wait until the pedestrian has crossed the whole road (Ontario HTA s. 140).
- **Community safety zone:** a signed area where fines are higher; in the game a label only.
- **Move Over:** drivers slow down and change lanes away from stopped emergency vehicles, tow trucks and road crews.
- **Chaos driver:** one of the six risky driver types (3%, 6% or 10% of drivers on Easy, Normal and Hard).
- **Gridlock meter:** fills while a large share of traffic is stuck or a hospital, school or fire station can't be reached; full ends the run (except in Casual).
- **Presets / Full controls:** the simple and detailed views of every tool.
- **Quote:** the price of an edit before it's confirmed (a negative price is a refund).
