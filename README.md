# Gridlock North

A top-down traffic puzzle game set in Ontario. You get a town that has outgrown its roads and a budget. Fix the junctions, add lanes, retime the lights, then watch a simulated morning rush test your work, distracted drivers included.

**[Play it in your browser](https://gridlock.amaavi.casa)** (phone or desktop, no account)

![Elmvale's morning rush: streets coloured by traffic speed, with Gus the goose reporting a near-miss](docs/images/elmvale-morning-rush.png)

*In development. The first level, Elmvale's morning rush, is playable. "Gridlock North" is a working title.*

## What's interesting in here

- **A deterministic simulation.** The same map, seed and edits always give the same run. Simulation state uses a seeded random generator, a fixed 10 Hz tick, and no maths functions that browsers may round differently. Golden tests pin the state hashes, so an accidental change fails the build.
- **Off the main thread.** The simulation runs in a Web Worker and the map is drawn with PixiJS. In the headless benchmark, a rush hour of about 900 cars averages 0.8 ms per tick on a Mac, against a budget of 25 ms at 4× speed.
- **Drivers with rules, and some who break them.** Cars follow each other, change lanes, obey signs and signals, and choose routes. A few are distracted or impatient, which leads to near-misses, crashes and blocked lanes.
- **It explains itself.** Tap a jammed junction to see why it's jammed. After an edit, the game compares the traffic before and after.
- **Real neighbourhoods.** An offline tool turns OpenStreetMap data into a map the simulation can run. Streetsville, Mississauga, is the first.

## How it was built

I plan and direct the work, and two AI coding agents write the code. Claude Code mainly owns the simulation and Codex mainly owns the web app. Each works on its own branch, in its own part of the repository, against shared typed contracts, with cross-reviews between the two before work is merged.

What makes that work is mostly ordinary engineering: clear ownership, contracts agreed first, and checks that have to pass. The rules both agents follow are in [AGENTS.md](AGENTS.md). Comments such as "(Codex, !125)" in the tests mark cases found in those reviews.

The project is developed in a private repository. This is a public copy, without its history, planning documents and deployment files.

## Layout

| Path | What it is |
| --- | --- |
| `packages/contracts` | Shared schemas and types: networks, edits, rules, saves and worker messages |
| `packages/geometry` | Lane, junction and polyline geometry |
| `packages/rules` | Loads the Ontario road rules for the simulation and editor |
| `packages/sim` | The simulation and its Web Worker entry |
| `apps/web` | The game: React, PixiJS and Vite |
| `tools/osm-import` | OpenStreetMap to game map |
| `content` | Tunable data: rules, prices and travel demand |
| `docs/design` | The design brief and handoff |

## Run it

Needs Node 22 and pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm --filter @gridlock/web dev      # play locally

pnpm typecheck && pnpm lint && pnpm format:check && pnpm test
pnpm --filter @gridlock/sim bench    # headless timing
pnpm --filter @gridlock/web build && pnpm --filter @gridlock/web smoke --grep @core   # browser tests
```

There are about 1,170 unit tests, plus Playwright browser tests on desktop and phone sizes.

## Licence

Copyright © 2026 Prabhjyot Singh. All rights reserved. The code is here to read; please ask before reusing it.

Two parts have their own licences: the map data in `tools/osm-import` is © OpenStreetMap contributors ([ODbL](https://opendatacommons.org/licenses/odbl/1-0/)), and the Fredoka font is under the [SIL Open Font License](apps/web/src/theme/fonts/OFL.txt).
