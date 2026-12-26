# AGENTS.md — Gridlock North

Shared rules for every coding agent on this repo. Codex reads this file directly; Claude Code imports it from `CLAUDE.md`. The project is developed in a private repository; this is a public copy, so the plans and deployment files mentioned in some comments aren't here.

## Lanes and ownership

Two agents work in parallel. Every path has one owner. Never edit files outside your lane; if you need a change there, describe it in your merge request instead.

| Path | Owner |
| --- | --- |
| `packages/sim`, `packages/geometry`, `packages/rules`, `packages/mapgen`, `tools/osm-import` | Lane A: Claude Code |
| `apps/web`, `apps/api`, CI and deployment files, Dockerfiles | Lane B: Codex |
| `packages/contracts`, root config (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc.json`) | Shared: change it in its own small merge request; the maintainer approves; both lanes rebase after it merges |
| `content/`, `docs/` | The maintainer; agents edit them only when a task says so |

Apps import only `@gridlock/contracts` and the public entry points of `@gridlock/sim` (`@gridlock/sim` and `@gridlock/sim/worker`). Never import a file path inside another package.

Add dependencies only to packages you own. If `pnpm-lock.yaml` conflicts, rebase and run `pnpm install` to regenerate it; never merge it by hand.

## Workflow

1. One task, one branch, one git worktree. Lane B works in its own worktree, for example `git worktree add ../gridlock-north-lane-b -b feature/<task> origin/master`.
2. Branch prefixes: `feature/`, `fix/`, `refactor/`, `docs/`. `master` is protected; never commit to it directly.
3. Conventional commits (`feat(sim): …`, `fix(web): …`, `docs: …`), one logical change each. Push right after committing.
4. Open a merge request to `master` right after pushing. Title = the commit subject. Description = objective, file changes, and proof (the commands you ran and their results).
5. Cross-review: the other lane's agent reviews before the maintainer merges.
6. Before every push: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test` must pass.
7. Never commit secrets (`.env` files, credentials). They live in CI/CD variables.

## Tooling

- Node 22 (see `.nvmrc`); pnpm 10 through corepack (`packageManager` in the root `package.json`).
- TypeScript 6.0, strict, ES modules only. TypeScript 7 is out, but typescript-eslint supports only up to 6.0; upgrade both together later.
- Internal packages ship TypeScript source: their `exports` point at `src/*.ts` and there is no build step. Apps bundle them with Vite; tests run them through Vitest.
- Tests: Vitest. Browser smoke tests: Playwright (Lane B). Lint: ESLint flat config with typescript-eslint. Format: Prettier.
- Root scripts: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm format`, `pnpm format:check`.

## Simulation rules

Lane A owns the sim, but every lane must respect these.

- `packages/sim` uses no DOM or browser APIs, so it runs in a Web Worker and in Node.
- Determinism: the same map, seed and edits always give the same run.
  - No `Math.random`, `Date.now` or `performance.now` in sim state; use the seeded PRNG.
  - No transcendental maths (`Math.sin`, `cos`, `atan2`, `exp`, `log`, `pow` with non-integer exponents) in state updates; browsers may compute them slightly differently. `Math.sqrt` and + − × ÷ are exact everywhere.
  - Values used only for drawing (such as heading) are computed after the state update and never fed back into it.
- Fixed 10 Hz tick (dt = 0.1 s). Time controls change how many ticks run per real second, never dt.
- Golden replays: `packages/sim/test/golden.test.ts` pins state hashes. A change that alters them must explain why in its merge request and update the fixture in the same commit.

## World conventions

- Units: metres and seconds. Speed limits are stored in km/h in map and rules data; the sim converts to m/s.
- Axes: +x east, +y south (screen convention); the origin is the map's top-left corner.
- Right-hand traffic (Ontario): each lane sits to the right of its road's centreline in the direction of travel.
- IDs in contracts are stable strings; the sim maps them to array indices internally.

## Interface rules

- Every player-facing string comes from one of the English translation files (`apps/web/src/i18n/en.json` for first-screen UI; `apps/web/src/i18n/en-play.json` for map-side UI); no literal strings in components.
- Colours, sizes and radii come from the theme file; no hard-coded colours.
- Players are mostly non-technical: plain words, touch targets of at least 44 × 44 points, portrait and landscape, touch, mouse and keyboard.

## Checks

- Every change must pass `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, the web build and the bundle-size check.
- Browser tests: every change runs the core set (tests with `@core` in their title). Run the whole suite before a merge.
