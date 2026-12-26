# 01 · Design tokens

Source of truth: `01-tokens.json`. It keeps the groups of `apps/web/src/theme/tokens.ts` (color, space, radius, size, editor, motion, map, font) and adds `border`, `elevation`, `typography` and day/night map sets. `applyTheme()` can keep flattening groups into CSS variables; Pixi reads `color.map.{day|night}` and `map` directly.

Units: UI sizes are points (CSS px at 1×). Map sizes are metres; values written `max(a m, b px)` mean "a metres, but never thinner than b screen pixels".

## Rules

- UI surfaces do **not** change at night. Only the map palette swaps (`color.map.night`, `color.congestion.night`, `color.signal.night`, `color.vehicle.night`).
- Map colours for ground items stay in the band **L\* 58–93, C\* ≤ 30** (day). Anything that carries meaning (congestion, signals, vehicles, pins, emotes) sits outside it.
- No colour may carry meaning alone: Stopped carries dashes, signals are bars at the stop line, chaos is a body tint plus an outline, refusals carry text.
- Land-use colours (`color.map.*.zoneOverlay`) appear only in the Zones tool overlay, never as ground tint on real maps.

## Text contrast (WCAG 2.x)

| Text | On | Ratio | Body 4.5 | Large 3 |
|---|---|---|---|---|
| ink `#22212B` | surface `#FFFDF7` | 15.64 | pass | pass |
| ink `#22212B` | surfaceWarm `#F1E7CF` | 12.93 | pass | pass |
| textMuted `#5E5A6B` | surface `#FFFDF7` | 6.55 | pass | pass |
| textMuted `#5E5A6B` | surfaceWarm `#F1E7CF` | 5.42 | pass | pass |
| textFaint `#706C7C` | surface `#FFFDF7` | 5 | pass | pass |
| onColor `#FFFFFF` | accent `#2E64E0` | 5.23 | pass | pass |
| onColor `#FFFFFF` | good `#1E7F4F` | 5 | pass | pass |
| onColor `#FFFFFF` | alarm `#C93A2E` | 5.09 | pass | pass |
| onColor `#FFFFFF` | warn `#966A10` | 4.81 | pass | pass |
| onColor `#FFFFFF` | ink `#22212B` | 15.9 | pass | pass |
| gusYellow `#F2C14E` | ink `#22212B` | 9.48 | pass | pass |
| alarmInk `#8E2219` | alarmTint `#FBE7E4` | 7.38 | pass | pass |
| ink `#22212B` | accentTint `#EEF3FF` | 14.31 | pass | pass |
| accent `#2E64E0` | surface `#FFFDF7` | 5.14 | pass | pass |
| good `#1E7F4F` | surface `#FFFDF7` | 4.91 | pass | pass |
| alarm `#C93A2E` | surface `#FFFDF7` | 5 | pass | pass |
| ink `#22212B` | divider `#EEE6D2` | 12.79 | pass | pass |

Two pairs failed in the round 3 screens and are fixed here: `textFaint` `#7A7686` (4.3:1) → `#706C7C`, and `warn` `#B07A12` with white text (3.7:1) → `#966A10`. `accent`, `good` and `alarm` as text on `surface` are used for links, ▼/▲ chip icons and labels at 14 pt+.

## Non-text contrast (3:1)

| Item | On | Ratio |
|---|---|---|
| star | surface | 2.26 — drawn with a 1.5 pt ink outline, so the boundary is 15.6:1 |
| goodBright | surface | 3.14 |
| warnBright | surface | 1.96 — meter fill only, inside the ink track |
| disabled | surface | 2.06 — exempt; disabled controls also drop their shadow |
| ink | surface | 15.64 |

Stars always pair with the ★ count in text for screen readers ("1 of 3 goal stars"); `star` on surface is decorative-plus-shape. The gridlock meter fill colours sit inside an ink-outlined track, so the outline carries the 3:1 boundary.

## Congestion lightness (decision 59: adjacent steps ≥ 11 L*, and every step clear of the road)

### day (road `#6C6E73`)

| Step | Hex | L* normal | L* deutan | L* protan | Above road (N / D / P) |
|---|---|---|---|---|---|
| moving | `#25683F` | 39 | 37.9 | 40.5 | -7.4 / -8.4 / -6.1 |
| slow | `#F2CD4F` | 83.5 | 84.9 | 81.1 | 37.1 / 38.6 / 34.5 |
| crawling | `#E8833A` | 64.7 | 67.9 | 59.3 | 18.3 / 21.6 / 12.7 |
| stopped | `#6E1A1A` | 24.1 | 26.9 | 18.8 | -22.3 / -19.4 / -27.8 |

### night (road `#363A44`)

| Step | Hex | L* normal | L* deutan | L* protan | Above road (N / D / P) |
|---|---|---|---|---|---|
| moving | `#186630` | 37.7 | 36.5 | 39.3 | 13.3 / 12.3 / 14.6 |
| slow | `#F7E27A` | 89.7 | 90.6 | 88 | 65.3 / 66.4 / 63.3 |
| crawling | `#F2994A` | 71 | 73.7 | 66.3 | 46.6 / 49.5 / 41.6 |
| stopped | `#DE5F7F` | 57.3 | 60.9 | 51.2 | 32.9 / 36.7 / 26.5 |

Night Moving and Stopped were changed in this round (`#2A8F5A → #186630`, `#D63C63 → #DE5F7F`) so they are ≥ 11 L* apart under normal, deutan and protan vision; see 11 Handoff, Fix 2. Day Moving sits *below* the road in L*, so day bands rely on the white casing (2.1 px) for separation from asphalt — keep the casing.

## Changed from today's theme

- Font: Inter → **Fredoka** (display) + system UI (body). See `03-components.md` › Typography and the self-hosting note below.
- Accent `#386950` → `#2E64E0`; selection `#B34E18` → `#2E64E0` (one interaction colour). Alarm is `#C93A2E`.
- Surfaces `#FFFCF5` → `#FFFDF7`; text `#333D36` → `#22212B` (ink), muted `#62685E` → `#5E5A6B`.
- Map: new toy-town palette (roofs, awnings, trees), day/night sets. Congestion day steps unchanged.
- `agents.emoteCap` 8 → phone 6 / desktop 8 / 4 at 4×.

## Self-hosted Fredoka (round 3, item 5)

- Ship one file: Fredoka variable, **latin subset**, axis wght 400–600 only, WOFF2. Target ≤ 24 KB. Build it with
  `pyftsubset Fredoka[wdth,wght].ttf --unicodes="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2190-2199,U+20AC,U+2122,U+2212,U+25B2,U+25BC,U+2605" --layout-features='kern,liga' --flavor=woff2 --output-file=fredoka-latin-var.woff2` and pin wdth to 100 first with `fonttools varLib.instancer Fredoka.ttf wdth=100 wght=400:600`.
- Licence: SIL OFL 1.1 — include `OFL.txt` next to the file.
- CSS:

```css
@font-face { font-family: "Fredoka"; src: url("/fonts/fredoka-latin-var.woff2") format("woff2"); font-weight: 400 600; font-display: swap; unicode-range: U+0000-00FF, U+2000-206F, U+2190-2199, U+25B2, U+25BC, U+2605; }
@font-face { font-family: "Fredoka Fallback"; src: local("Arial"); size-adjust: 98%; ascent-override: 97%; descent-override: 24%; }
```

- Preload it from `index.html` (`<link rel="preload" as="font" type="font/woff2" crossorigin>`). Fonts and sprite sheets count against the **370 KB total** download budget (the 92 KB entry budget is JavaScript only). See `02-sprites.md › Download sizes` for the full asset estimate. No Google Fonts request at runtime.
- Body text never uses Fredoka; every number in the HUD does (tabular figures are fine — Fredoka's digits are near-monospaced).
