# 08 · Change list for Lane B

From today's build (M1, `apps/web`) to the approved "Street Level" design. Grouped by screen area; each line says what changes and which spec covers it. **Sim/contract** items are collected in `09-sim-data.md`.

## Theme and assets

- Replace `theme/tokens.ts` values with `01-tokens.json` (keep `applyTheme()`; add groups `border`, `elevation`, `typography`, day/night `color.map`). Accent and selection become `#2E64E0`; text `#22212B`.
- Font: drop Inter, self-host Fredoka (latin, wght 400–600, ≤ 24 KB) + system UI body. Remove any Google Fonts request.
- New vehicle atlas at 1× and 2× only (WebP lossless), chosen by zoom × devicePixelRatio; emotes, pins and UI icons as one SVG sprite; Gus atlas at 1× and 2×, loaded on his first appearance. Check against the 370 KB total budget (`02-sprites.md › Download sizes`).
- Map renderer (`rendering/map.ts`): toy-town buildings (roofs, sides, awnings), street trees, paved rear lots with stall lines, day/night palettes, per-lane signal bars, crosswalk zebras, square junction ends, lane edges drawn from the simulation's lane geometry (including its 20 m bay tapers, so paint and cars always agree), minimum road widths below 1.2 px/m (`01-tokens.json › map`, `10-real-maps.md`).
- Congestion (`rendering/congestion.ts`): white casing, dashes on Stopped, new night set (Moving `#186630`, Stopped `#DE5F7F`), far-zoom per-direction bands.

## Top bar → HUD chips

- The single top bar becomes floating chips: phone one row (stars + meter, money, clock, ⋯); desktop left group (place, stars + goal, gridlock) and right group (money, clock, ⋯).
- **Time controls move** from the top bar to the bottom play bar (speed ❚❚ / 1× / 2× / 4×, **44 × 44 each**). Rewind moves into the ⋯ menu behind a confirmation.
- Clock chip turns red with ❚❚ while paused.
- Traffic toggle: desktop legend (click or T); phones: ⋯ menu switch.

## Toolbar → Build button + tray

- The always-visible Roads / Lanes / Intersections / Signals toolbar is replaced by **＋ Build** in the play bar, opening a tray of 7 tools. Pin keeps it open. Desktop shows key hints 1–7.
- **Renames**: Intersections → **Junctions**, Signals → **Lights** (keys `tools.junctions`, `tools.lights`). Adds Zones, Crossings, Rules (M2).
- Opening Build auto-pauses (today's `editor/auto-pause.ts` triggers move from tool selection to the Build button).

## Context panel → cards

- Phone: bottom sheet (was slide-up panel 220 high) up to 720; the play bar and Gus hide while it's open. Tablet: 560 sheet. Landscape: 340 right panel. Desktop: 420 right panel (was 300 / 40%).
- New card types: corner card with cause + fix tiles, busy corner, vehicle/walker, lot, incident list + explainer. Today's road/node detail views become "Full controls ›" inside these.
- Presets / Full controls becomes a two-segment switch (key F).
- Lanes editor becomes a lane × arrow grid with a bay-length stepper ("fits n cars").
- Signal timing editor becomes a phase strip + selected-phase steppers (± keys).

## Undo / redo

- Move into the play bar (phone and landscape: Undo only; Redo in the ⋯ menu and on long-press of Undo). Toasts show the amount ("Undone · $40,000 back").

## New surfaces

- Gus button + bubble, badge, poses (`03-components.md › Gus`).
- Map hint pins (↰ ⇇ ◔ ? !) and emotes with caps 6 / 8 / 4 at 4×.
- Result chip, seven states (first, better, worse, same, **few**, **changed**, **ended early**); no chip when nothing was edited.
- Banners: gridlock half / near-full, debt amber / red.
- Loading veil and empty-lot state.
- Rewind confirmation dialog.
- Real maps: OSM attribution pill; controls loaded from data.

## Copy (`06-copy.json`)

- About 190 keys today → about 390. Renamed groups: `intersections.*` → `junctions.*`, `signals.*` → `lights.*`, `edit.rejected.*` → `refused.*` (texts rewritten shorter, with a fix suggestion), `money.*`, `clock.*`, `goals.*`, `gridlock.*` → `hud.*`.
- New: `agent.activity.*`, `agent.reason.*`, `incident.*`, `incident.cause.*.{light|medium|heavy}`, `gus.*.{light|medium|heavy}` (crash and near-miss lines are built from `incident.cause.*`, never fixed), `incident.cause.ran_stop_sign.*`, `persona.*`, `emote.*`, `chip.*`, `banner.*`, `crossings.*` (incl. walk signal), `zones.*`, `rules.*`, `loading.*`, `empty.*`.
- Removed from the player UI: `bench.*` stays for the benchmark page only.

## Interaction

- Gesture priority (two fingers > draw > long-press > one-finger pan > tap) per `05-interactions.md`; one-finger pan is disabled while a draw tool is active.
- Snap radius stays 22 pt; quote debounce 150 ms; live refusal before commit with a map tag at the conflict point.
- New keys: Space, [ ], B, 1–7, F, T, G, + −, arrows, Esc order.

## Accessibility

- All targets ≥ 44 × 44 (speed buttons fixed in round 3). Focus ring 3 pt accent. Reduced-motion alternatives for every animation in `05-interactions.md › Motion`.
- `warn` darkened to `#966A10` and `textFaint` to `#706C7C` to pass 4.5:1.
