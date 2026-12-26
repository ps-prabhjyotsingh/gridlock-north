# 03 · Component inventory

All sizes in points. Colours are token names from `01-tokens.json › color.ui`. Every interactive element has a hit area of **at least 44 × 44**, even when drawn smaller. Shared states below apply to every component unless the table says otherwise.

## Shared states

| State | Treatment |
|---|---|
| Default | `surface` fill, 2 pt `ink` border, hard shadow (`elevation.chip` / `card`) |
| Hover (mouse) | Background → `surfaceWarm`; tooltip after 500 ms where the control has no visible label |
| Pressed | Shadow removed and content moves down 3 pt (the "button sinks into its shadow"); 80 ms |
| Focused (keyboard) | 3 pt `accent` ring outside the border, 2 pt gap (`accentRing` on dark fills) |
| Selected / on | `accent` fill + white label, or `good` (speed) / `alarm` (pause) where stated |
| Disabled | Label and icon `disabled`, border `borderSoft`, no shadow; still focusable for its tooltip "Not available: {reason}" |
| Loading | Label replaced by "Checking the cost…" or a 3-dot pulse (reduced motion: static "…"); keeps its width |
| Error | `alarm` border and shadow; message in `alarmTint` box with `alarmInk` text |

## HUD

| Component | Parts | Props | States | Size |
|---|---|---|---|---|
| **Stars + meter chip** (phone) | stars ★★★ (Fredoka 17), gridlock meter 52 × 12 with half mark | stars 0–3, meter 0–100 | meter colour: good < 50, warnBright 50–84, alarm ≥ 85; ≥ 85 adds a 1 s pulse of the chip border (reduced motion: static alarm border) | h 44, pill |
| **Stars + goal chip** (desktop) | stars (19), goal text | stars, goal | goal hides when a panel is open on ≤ 1152 | h 48 |
| **Gridlock chip** (desktop) | label, meter 110 × 14, % | meter | as above | h 48 |
| **Money chip** | Fredoka 16/17 | money, mode | "$2.4M" on phones, full on desktop; Casual hides it; Infinite debt → banner | h 44 / 48 |
| **Clock chip** | time, ❚❚ when paused | time, paused | paused: `alarm` fill + white "❚❚ 7:42 AM" | h 44 / 48 |
| **Menu button** | ⋯ | open | open: ink fill, white glyph | 44 / 48 circle |
| **Place chip** (desktop) | "{town} · Level n" | | hidden when a panel is open, and in landscape | h 48 |
| **Traffic legend** (desktop) | 4 swatches + labels | on | click toggles traffic colours (key T); off: swatches hollow, label "Traffic colours off" | auto, radius 16 |

## Play bar

| Component | Parts | Props | States | Size |
|---|---|---|---|---|
| **Speed segmented** | ❚❚, 1×, 2×, 4× | speed | selected: pause = `alarm`, speeds = `good`; each segment is its own button (`aria-pressed`) | **each 44 × 44** (round 3, item 3), track padding 2, gap 2 |
| **Build button** | "＋ Build" / "Done"; desktop key hint "B" | trayOpen | open: ink fill, label "Done" (phone) / "Done building" (desktop) | phone flex × 46; desktop h 50, padding 26 |
| **Undo / Redo** | ↶ ↷ | canUndo, canRedo | disabled when nothing to undo; phones and landscape show Undo only. Redo is in the ⋯ menu ("Redo {edit}", disabled "Nothing to redo") and on long-press of Undo | 46 / 50 circle |
| **Bar container** | the above | | hidden on phones while a card is open | phone h 60 inset 12 (tablet: 520 wide, centred); desktop centred over the map |

## Gus

| Component | Parts | Props | States | Size |
|---|---|---|---|---|
| **Gus button** | head crop, badge | pose, unread | poses calm / alarmed / smug; badge count in `alarm`; hidden on phones while a card or the tray is open | 62 (phone), 76 (desktop) |
| **Gus bubble** | tag line (dot + caps), sentence, facts, 0–2 actions | tag, tone, text, facts, actions | tone dot: danger / warn / info / good; auto-dismiss after `motion.chipHold` unless it has actions | phone: left 84, right 12; desktop 420 wide (360 in landscape); radius 20/20/20/6 |

## Build tray

| Component | Parts | Props | States | Size |
|---|---|---|---|---|
| **Tray** | title "Build", hint, Pin, 7 tool tiles, presets, refusal, quote row | tool, pinned, presets, quote, refused | unpinned closes after a build; pinned stays (desktop: keys 1–7) | phone inset 10 (tablet 117), radius 22 |
| **Tool tile** | 24-grid icon + label (+ key on desktop) | selected | selected: `accent` fill, white | phone ⅐ width × 56; desktop 74 × 66 |
| **Preset chip** (phone) | label | selected | selected: accent fill | h 38 visual, 44 hit |
| **Preset row** (desktop panel) | radio, title, detail, cost | selected | selected: accent border, `accentTint` fill | min h 54, radius 16 |
| **Presets / Full controls switch** | 2-segment | mode | | h 44 (38 visual), key F |
| **Pin** | icon + "Pin" / "Pinned" | pinned | pinned: ink fill | h 34 visual, 44 hit |

## Quote, confirm, refusal

| Component | Parts | States | Size |
|---|---|---|---|
| **Quote button** | "Build it · $40,000" | loading: "Checking the cost…", disabled until the quote returns; refused: `disabled` fill, no shadow; ok: `good` fill | h 48 (tray) / 50 (card) |
| **Cancel** | "Cancel" | | h 48 / 50 |
| **Price note** | "Prices are shown, not charged, until chapter 2" | M1–M2 only | caption |
| **Refusal box** | "Can't build here." + reason | shown live while the preview is invalid (before commit), and after a rejected edit | `alarmTint`, radius 12 |
| **Map refusal tag** | red ghost + pill at the conflict point | follows the drag | screen space |

## Cards and panels

Phones: bottom sheet, inset 10, radius 26, max h 720 (tablet: 560 wide, right-aligned at 137 inset, max 760). Landscape: right panel 340. Desktop: right panel 420 (380 at ≤ 1152), full height, the map shrinks beside it.

| Card | Parts | Data (see 09) |
|---|---|---|
| **Corner card** (known cause) | title + control, close, tags (Jammed · n waiting · up to t), WHY box with cause glyph, "Try here" fix tiles (thumb, name, cost; selected = accent), "Full controls ›", quote row | junction inspect + cause code |
| **Busy corner** | same, "?" box with the general sentence, "General fixes", tip | junction inspect, no cause |
| **Queue table** (desktop, tablet) | Arriving from · Queued bar · Wait · Walk | per-approach queued, averageWaitS, pedestriansWaiting |
| **Vehicle / walker card** | sprite tile 60 × 46, title, kind · stopped t, WHY box with emote, waiting-for row with "Show me", trip bar (empty-road vs stuck), incident link | agent inspect |
| **Lot card** | title, capacity bar (taken / capacity), "Looking for parking: n" | lot inspect |
| **Incident list + explainer** | Gus head, title "Incidents · This run · n", WHY DID THAT HAPPEN? box, grouped event rows (time · KIND · text), "What helps" fixes | incident events |
| **Tool panel** | Presets / Full controls, preset rows, quote | quote |
| **Signal timing** | cycle total, phase strip (green/amber/red widths ∝ seconds), phase rows, selected phase steppers (Green 5–90, Amber 3–6, All-red 0–4), arrows per approach | node signal plan |
| **Lanes** | direction + junction, lane × (left/through/right) toggles, bay length stepper "36 m · fits 5 cars" | road lanes |
| **Menu** | Hints (Off / Pins / Pins and fixes), Traffic colours switch, **Redo {edit}**, Rewind to 7:00 AM, Settings, Help and tips, Quit to map | — |

Card structure: pinned header, scrolling body, pinned quote/actions row (so Build it is reachable on 390 pt-tall landscape screens). Card states: default; loading (skeleton rows `divider` for ≤ 300 ms, then content — inspect replies are fast); selected fix (accent); stale ("That road changed while you were editing" + Close); gone (agent left the map: "This car has finished its trip" + Close).

## More-options menu and tooltip

| Component | Parts | States | Size |
|---|---|---|---|
| **More menu** | 3–5 rows, icon + label | opens at the finger / cursor, flips to stay on screen; rows 48 high; Esc closes | 220 wide, radius 16, `elevation.card` |
| **Tooltip** | one line | after 500 ms hover; follows target, not cursor | 13 pt, ink fill, white text, radius 8, max 280 |

## Result chip (round 3, item 4: seven states, plus one rule for when it is hidden)

Top-centre under the HUD (phone y 106, landscape 76, desktop 84); width 340 / 380 / 440. Icon disc 26 in the state colour, title Fredoka 16, sub 13 `textMuted`, border and shadow in the state colour.

| State | Icon / colour | Title | Action | When |
|---|---|---|---|---|
| first | `1` / ink | First run of this rush | Replay to compare · Later | after the first edit, no earlier run to compare |
| better | ▼ / good | Trips through {junction}: 2:40 → 1:55 | — | replay, ≥ 5 s faster |
| worse | ▲ / alarm | … 1:55 → 2:20 | Undo last edit | replay, ≥ 5 s slower |
| same | = / textMuted | About the same as last run (1:58 vs 1:55) | — | within ±5 s |
| **few** (new) | … / textMuted | Too few trips to compare yet | — | fewer than **8 trips** through the junction in either run's window; updates each game-minute and turns into better/worse/same when both runs reach 8 |
| **changed** (new) | ↻ / warn | {junction} has changed since last run | Replay to compare | the player edited that junction (or a road into it) during the replay, so the two runs no longer share a layout |
| **ended early** (new) | ▼ ▲ or = as the comparison / ink border | Trips through {junction}: 2:40 → 1:55 | — | the compared run was rewound before now (e.g. at 7:46). The window stops at that time, the sub line says "Compared up to 7:46, where your last run stopped", and the chip **stops updating** once the clock passes 7:46. |
| **no edits** (new) | — | *(no chip)* | — | no edits since the compared run started. The sim is deterministic, so the replay is identical; don't show the chip at all. |

Only one chip at a time; it replaces itself. Hold 8 s, then shrinks to a 44 pt icon pill at the same spot (tap to expand). Reduced motion: no slide, fade only.

## Banners, toasts, dialogs

| Component | Parts | States | Size |
|---|---|---|---|
| **Gridlock banner** | ! disc, title, body | half (warn fill) and near-full (alarm fill + screen-edge glow 12 pt inset, 2 s pulse; reduced motion: static edge) | chip width, radius 18 |
| **Debt banner** (Infinite) | same | amber at < 10% of starting money, red and pulsing below zero | same |
| **Toast** | text + optional yellow action | 4 s; one at a time; undo/redo toasts show amounts | ink pill, h 44 |
| **Autosave restored** | toast "Your town was restored · Start over" | Start over opens the rewind dialog's sibling "Start over?" | — |
| **Rewind dialog** | title, body, Keep playing, Rewind (alarm) | focus starts on Keep playing; Esc = Keep playing | 340 wide, radius 26, scrim |
| **Loading veil** | title, progress bar, step line | roads → traffic | 260 wide, centred |

## Typography

Display: **Fredoka** 600 (self-hosted, see 01-tokens.md) for numbers, titles, buttons, chips. Body: system UI 400/500. Never use Fredoka under 13 pt or for paragraphs. Caps labels: 11 pt, 700, +1 letter-spacing, `textMuted`.
