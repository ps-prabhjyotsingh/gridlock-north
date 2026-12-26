# 02 · Sprite sheet

One vehicle atlas, `vehicles@1x.webp` and `vehicles@2x.webp`, each with its Pixi spritesheet JSON. **There is no 3× sheet.** The game picks the sheet from **zoom × devicePixelRatio** (device pixels per metre), not from the pixel ratio alone (see *Choosing the sheet* below). Emotes and map pins are not in this atlas: they are fixed screen-size items, so they ship as SVG symbols and are rasterised once at the device's pixel ratio. Export everything as **WebP lossless**; add PNG fallbacks only if a supported browser turns out to lack WebP decoding. Everything else on the map (roads, markings, buildings, trees, congestion, signal bars, stop signs) is drawn in code from `01-tokens.json › map`.

Tints: vehicle bodies and pedestrians are white-body sprites, tinted at runtime from `color.vehicle.{day|night}`, so day/night and chaos need no extra frames. Outlines, glass and lamps are separate untinted layers in the same frame (draw order: shadow-free body → glass → details → lamps).

## Drawing sizes

Sprites are drawn at a reference of **8 px per metre** in the 1× sheet and 16 px per metre in the 2× sheet. Pixi scales them to the zoom (0.25–8 px/m); below 1.2 px/m vehicles switch to the code-drawn pill (`map.zoom.farBelowPxPerM`).

### Choosing the sheet

Device pixels per metre = zoom (px/m) × `devicePixelRatio`.

| Device px per metre | Sheet | Example |
|---|---|---|
| ≤ 9 (switch up at > 9, back down at < 7, so it doesn't flicker) | 1× | default play zoom 2.4 px/m on a 3× phone = 7.2 → 1×, sharp |
| > 9 | 2×, loaded the first time it's needed | 3× phone above 3 px/m; 2× screen above 4.5 px/m |
| > 16 | 2×, slightly soft | 3× phone above about 5.3 px/m (close-ups only) |

A 1× desktop never needs the 2× sheet (8 px/m max zoom = 8 device px/m). Until the 2× sheet arrives, keep drawing with the 1× sheet; never block the frame.

| Kind | Size (m) | 1× frame (px) | 2× | At 2.4 px/m (play zoom) | How it reads at 6–12 px |
|---|---|---|---|---|---|
| Car | 4.5 × 1.9 | 36 × 16 | 72 × 32 | 11 × 5 | Rounded body, dark glass band in the middle third, one white roof glint |
| Van | 6 × 2.2 | 48 × 18 | 96 × 36 | 14 × 5 | Squarer, glass only at the front end; light body |
| Truck | 10 × 2.5 | 80 × 20 | 160 × 40 | 24 × 6 | Long pale trailer + dark cab: two-part silhouette |
| Pedestrian | 1.2 × 1.2 | 10 × 10 | 20 × 20 | dot, min 3.2 px | Disc with a contrasting ring |
| Ambulance | 6.5 × 2.4 | 52 × 20 | 104 × 40 | 16 × 6 | White body, red centre stripe, light bar |
| Fire truck | 9 × 2.5 | 72 × 20 | 144 × 40 | 22 × 6 | Red body, ladder hatch, light bar |
| Tow truck | 7 × 2.4 | 56 × 20 | 112 × 40 | 17 × 6 | Yellow cab + dark bed + boom line |
| Road crew | 7.5 × 2.5 | 60 × 20 | 120 × 40 | 18 × 6 | Orange body, white chevron at the rear |

Frames include 2 px transparent padding on every side at 1× (4 px at 2×) for the 0.6 px ink outline and lamp overhang.

## States (layers, not separate bodies)

| State | Layer | Rule |
|---|---|---|
| Braking | `lamp.brake` | Two red bars at the rear, 0.9 px min width; on while decelerating or stopped in a queue |
| Indicating left / right | `lamp.indicator` | Amber dots at the front and rear corners of that side; blink 400 ms on / 400 ms off (reduced motion: steady) |
| Hazards (crashed, broken down) | `lamp.indicator` both sides | Same blink |
| Lights (at work, at a scene) | `bar.work` | Amber light bar; ring `max(0.35 m, 1.5 px)` at 55% opacity, no glow |
| Siren (on a call) | `bar.siren` + ring | Blue/red halves swap every 400 ms (`flashSeconds`); reduced motion: steady split bar, ring stays |
| Crashed | body tint `crashed` | Charcoal by day, light grey at night (so it doesn't vanish on dark asphalt); hazards on; debris dots around (code) |
| Broken down | `marker.triangle` | Warning triangle 2.2 m behind the car, `max(0.9 m, 4 px)`; two smoke puffs ahead |
| Parked | body at 80% alpha | Parked bodies use `parked` at night |
| Double-parked | parked + hazards | |
| Towing | tow frame + towed car | Towed car drawn 6.4 m behind, crashed tint |
| Chaos (spotted) | body tint `chaosTint` + outline | Tint only after the first notable act or a tap (decision: tint on first act) |
| Headlights (night) | `cone.head` | One flat 7 m cone, 14% alpha; no per-agent blur |

## Emotes (15)

Bubble: white circle 22–26 pt (screen space, not scaled with zoom), 1.8 pt ink outline, tail pointing down at the agent, offset 6 pt above. Glyph in the tone colour on white. Shipped as SVG symbols in the icon sprite and rasterised once into a small runtime texture at the device's pixel ratio, so they are sharp on every screen without a bitmap per density.

| # | Id (contract) | Glyph | Tone |
|---|---|---|---|
| 1 | crashed | dizzy stars | danger |
| 2 | near_miss | wide eyes | danger |
| 3 | broken_down | spanner + puff | warn |
| 4 | help_coming | tow-truck hook | info |
| 5 | ran_red | "!" with a red dot | danger |
| 6 | pulling_over | arrow to the kerb | info |
| 7 | long_queue | "•••" (three cars) | warn |
| 8 | weaving | zig-zag arrow | warn |
| 9 | speeding | speed lines | warn |
| 10 | distracted | phone | warn |
| 11 | waiting_to_cross | foot tap | info |
| 12 | long_red | clock face | info |
| 13 | looking_for_parking | "P?" | info |
| 14 | drive_thru | coffee cup | info |
| 15 | arrived | small smile | good |

Cap: 6 on phones, 8 on desktop, 4 at 4×, most severe first (`map.emote`). Tone is also the shape family (danger glyphs are jagged, info glyphs round), so tone never relies on colour alone.

## Map pins

30 pt disc in tone colour with a 2.5 pt ink ring and an ink stem; glyph in white Fredoka 600 15 pt: `↰` known cause (left turns), `⇇` spillback, `◔` long red, `?` busy corner, `!` incident. Optional label pill to the right (12 pt bold). Screen space; SVG symbols rasterised at the device pixel ratio, like the emotes.

## Icons

Stroke icons on a 24 × 24 grid, 2 px stroke (2.2 for 16 px uses), round caps and joins, `currentColor`. Export as an SVG sprite for the React UI (not in the Pixi atlas).

| Group | Icons |
|---|---|
| Tools | roads, lanes, junctions, lights, zones, crossings, rules |
| Bar | pause, play, build (+), done (✓), undo, redo |
| HUD | star (filled / empty, with ink outline), menu (⋯), clock-paused |
| Cards | close (✕), pin, chevron-right, show-on-map, replay (⟲) |
| Fixes | left arrow, longer bay, roundabout, lights, lane, zone, walk signal |
| Lanes | arrow-left, arrow-through, arrow-right (also used on map, code-drawn) |
| Feed | crash, near-miss, breakdown, call, on scene, cleared |
| Real maps | OSM attribution "©" text only, no logo |

## Gus

3 poses (calm, alarmed, smug) × 2 crops (head for the 44–76 pt button, full body for dialogs), at **1× and 2× only**. Head crop frame 64 × 64 at 1×. Separate atlas `gus@1x.webp` / `gus@2x.webp`, chosen by pixel ratio (≤ 1.25 → 1×, else 2×; 3× screens use 2×). **Loaded on Gus's first appearance, not at startup**; the button and bubble appear when the sheet has decoded (about 22 KB, a fraction of a second on 4G).

## Download sizes

Fonts and sprite sheets count against the **370 KB total** download budget (as served), not the 92 KB entry budget, which is JavaScript only. Today's JavaScript and CSS already use **315 KB** (master build check, 9 Nov), so **55 KB** is left for every asset in this file plus the font.

Estimates for flat-colour art as WebP lossless. They are mine, not measured; Lane B should replace them with real numbers from the first export.

| Asset | Size | Loaded |
|---|---|---|
| Vehicle atlas 1× (8 kinds + lamp and bar layers, 384 × 192) | ~8 KB | at startup |
| Vehicle atlas 2× (768 × 384) | ~20 KB | first time zoom × DPR > 9 |
| SVG sprite: UI icons + 15 emotes + 5 pin glyphs (gzip) | ~7 KB | at startup |
| Fredoka latin variable WOFF2 | ~24 KB | at startup |
| Gus 1× (512 × 256) | ~9 KB | Gus's first appearance |
| Gus 2× (1024 × 512) | ~22 KB | Gus's first appearance |

### Per device

| Device | At startup | Worst case (every asset that device can load) | Total with 315 KB of JS/CSS |
|---|---|---|---|
| 1× desktop | 39 KB (vehicles 1×, SVG, font) | 48 KB (+ Gus 1×) | 354 → **363 KB** · fits |
| 2× laptop, tablet or phone | 39 KB | 81 KB (+ vehicles 2× above 4.5 px/m, + Gus 2×) | 354 → **396 KB** · worst case over by 26 KB |
| 3× phone | 39 KB | 81 KB (+ vehicles 2× above 3 px/m, + Gus 2×) | 354 → **396 KB** · worst case over by 26 KB |

The startup set fits on every device, with 16 KB to spare. The **worst case on 2× and 3× screens is still about 26 KB over** if the 370 KB budget counts everything a session downloads, not just the startup download. Two ways to close it, if it does:

- **Gus 2× heads only** (the button is the only place he's large on screen): about 10 KB instead of 22 KB, with the full-body poses at 1×. That saves about 12 KB.
- **Vehicle 2× sheet without lamp layers**, drawing brake lights and indicators as code rectangles at close zoom: about 12 KB instead of 20 KB. That saves about 8 KB.

Even with both, the worst case lands at about 376 KB, so it fits only if the budget is the startup download.
