# Where this package came from

- **Source:** the `handoff/` folder of the Claude Design project "Design audit scoping", copied on November 10, 2026, after design round 6. Brief: `docs/design/design-brief.md`.
- **Direction:** Street Level (direction B) with Gus, plus A's map rules and a docked panel on large screens. Streetsville, Mississauga, is the first real neighbourhood.
- **Files:** the twelve handoff files are copied unchanged. `01-tokens.json` and `06-copy.json` were run through Prettier (formatting only).
- **`reference/`:** the design stand-in renderers (`gn-map.js` for the generated town, `gn-real.js` for OpenStreetMap data, `gus.js` for Gus). They show the drawing rules in code; they are not production code. They were run through Prettier, and the two map renderers carry `/* eslint-disable */` so the repo's lint skips them.

## Not in the repo

- **The visual pages themselves** (audit, the three directions, map sheet, Gus, key screens, storyboards, every screen state at four sizes) live in the Claude Design project and in its export, `Design Audit scoping.zip`, which the maintainer keeps. Pictures of pages 06 to 11 are in `screens/` (see its `README.md`); pages 01 to 05 are not. Standalone Claude Design closes by December 14, 2026.
- **The Streetsville map data** (`data/streetsville.json` in `10-real-maps.md`). Task A25 (`tools/osm-import`) rebuilds it from OpenStreetMap: bounding box S 43.5748, W −79.7215, N 43.5875, E −79.7041, with land-use areas included.

## Decided after the handoff

- **Download budget:** JavaScript and CSS keep the 370 KB total that CI checks today. Fonts and images get a budget of their own, about 100 KB per device (one screen density), and the bundle check learns to count them. The package's own estimate: 39 KB at startup, 81 KB worst case on 2× and 3× screens.
