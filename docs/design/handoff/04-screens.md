# 04 · Screen specs (P0: the play screen, end to end)

Images: **11 Handoff › Part 2 › Screens** shows every state below at all four sizes, drawn with the real component kit. This file gives the layout rules the images follow.

## Layout by size

| | Phone portrait 390 × 844 | Phone landscape 844 × 390 | Tablet portrait 834 × 1194 | Desktop 1440 × 900 |
|---|---|---|---|---|
| Layout family | phone | desk (compact) | phone (wide) | desk |
| Safe area | top 47 (status), bottom 34 (home bar) | left/right 44 (notch side), bottom 21 | top 24, bottom 20 | — |
| HUD | one row at y 50: stars+meter, money, clock, ⋯; inset 10, gap 6, h 44 | top-left at x 52: stars+meter (gridlock chip); top-right: money, clock, ⋯; h 48 | as phone, inset 10 | top-left: place, stars+goal, gridlock; top-right: money, clock, ⋯; inset 16, h 48 |
| Play bar | bottom 28, inset 12, h 60: speed ×4 (44 each), Build (flex), Undo | bottom 24, centred on the map: speed, Build, Undo (Redo in the ⋯ menu, as on phones) | bottom 28, 520 wide centred | bottom 24, centred on the map |
| Gus | button 62 at left 12, bottom 100; bubble to its right | button 76 at left 52; bubble 360, bottom 100 (above the bar) | as phone | button 76 at left 16; bubble 420, bottom 100 (above the bar) |
| Cards | bottom sheet inset 10, max h 720; hides bar and Gus | right panel 340, full height; map shrinks to 504. While open: Gus hides, the HUD inset drops from 52 to 16 (the panel covers the notch side), money switches to the short form ("$2.4M"), the Gridlock chip collapses into a 52 pt meter beside the stars, the queue table is dropped, and the card body scrolls with the quote row pinned at the bottom | bottom-right sheet 560 × ≤ 760, bar stays visible | right panel 420 (380 at ≤ 1152); map shrinks |
| Build tray | sheet above the bar (bottom 100) | centred above the bar; if a panel is open, tools move into the panel | as phone, inset 117 | centred above the bar, with key hints 1–7 |
| Result chip / banner | top-centre y 106, 340 wide | y 76, 380 | y 106, 440 | y 84, 440 |
| Legend | in ⋯ menu (Traffic colours switch) | in ⋯ menu | bottom-right above bar | bottom-right |
| OSM credit (real maps) | above the bar, right | bottom-right of the map | above the bar, right | bottom-right of the map (left of panel) |

Breakpoints by width: < 600 phone; 600–1023 tablet (phone family, wide sheet); ≥ 1024 desk family. Landscape phones (height < 500) use the desk family with the compact HUD whatever their width. At 320 wide the HUD money chip hides its "$" decimals ("$2M"), and the speed track drops 2× (1× / 4× only) — never smaller targets.

## States (every size)

| State | What's on screen | Spec notes |
|---|---|---|
| **Loading** | map area in `background`, loading veil: "Opening {town}…", progress bar (roads 0–60%, traffic 60–100%), step line; HUD chips show "—" | No spinner; the bar moves in steps. Over 8 s: "Still working…" + Reload |
| **Empty** (blank lot) | grass, existing road(s) only, no traffic; Gus bubble: "Tap Build, then drag to draw your first road." | Build button pulses once (reduced motion: no pulse); speed shows ❚❚ |
| **Running 1×** | live traffic, congestion bands, up to 6 / 8 emotes, hint pins | default |
| **Running 4×** | same, emote cap 4, pins kept; clock chip ticks visibly | 4× stays selected in green; auto-pause still applies |
| **Paused** | clock chip red "❚❚ 7:42 AM", ❚❚ selected red; traffic frozen, emotes stay | Map interactions all still work |
| **Selected** | selection ring (accent 4 pt + white 2 pt halo) on the junction / vehicle; card open | phone: bar and Gus hidden; desktop: map shrinks, HUD right group moves left of the panel |
| **Editing** | tray open (phone) or tool panel (desktop), ghost preview, live quote | play auto-pauses on Build (clock shows ❚❚) |
| **Refused** | red ghost + map tag at the conflict; refusal box in tray/panel; quote button disabled | live, before commit |
| **Incident** | Gus alarmed with badge; ! pin; bubble with facts and "What helps? / Show me"; incident list on tap | |
| **Alerts** | gridlock banner (half / near) or debt banner (amber / red) top-centre | banners stack under the chip slot; max one banner |

## Spacing

Cards on every size: the header (title, close) and the quote / actions row are pinned; everything between scrolls. The primary action is always visible.


Outer inset 10 (phone) / 16 (desktop). Gaps: 6 between HUD chips, 8 inside cards, 12 between card sections. Card padding 16. Row height in lists 44 min.
