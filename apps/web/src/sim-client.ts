import {
  PROTOCOL_VERSION,
  type FromWorkerMessage,
  type Scenario,
  type ToWorkerMessage,
} from '@gridlock/contracts';
import {
  EDITS_VERSION,
  ON_V1_PRICES,
  PRICING_VERSION,
  blankLotScenario,
  elmvaleRushScenario,
  g1TownScenario,
  spikeGridScenario,
} from '@gridlock/sim';

import type { LevelMap } from './level-map';
import type { LevelBasis } from './save/level-save';

export type { LevelMap };

/**
 * What playing a level's saved edits again depends on, for the save's
 * fingerprint: the level as shipped, the prices the worker charges, the
 * version of what edits do and the version of how they are priced.
 */
export function levelBasis(scenario: Scenario): LevelBasis {
  return {
    scenario,
    prices: ON_V1_PRICES,
    editsVersion: EDITS_VERSION,
    pricingVersion: PRICING_VERSION,
  };
}

/** No chaos drivers: since tow trucks came (A19) a scenario that names no share gets Normal's 6%. */
const CALM = { share: 0 } as const;

/**
 * The level this page runs: the benchmark, the first level, the blank lot,
 * the small smoke-test grid, or the G1 town. The benchmark and smoke tests'
 * maps run with no chaos drivers, so their runs stay the same and have no
 * incidents (except `test-chaos`, and a smoke test's `?chaos=` on the lot);
 * the demo town and the lot get Normal's 6% unless `?chaos=` says otherwise.
 */
export function levelScenario(bench = false, smoke = false, map?: LevelMap, search = ''): Scenario {
  if (bench) return { ...spikeGridScenario({ agents: 1000 }), chaos: CALM };
  // A level is played as it ships: no preview flags.
  if (map === 'elmvale') return elmvaleRushScenario();
  if (map === 'test-finish' || map === 'test-jam') {
    return { ...testRun(map === 'test-jam'), chaos: CALM };
  }
  // Smoke tests' town with incidents: the demo town, half its drivers chaos drivers.
  if (map === 'test-chaos') return { ...g1TownScenario({ busyness: 3 }), chaos: { share: 0.5 } };
  const params = new URLSearchParams(search);
  const busynessValue = params.get('busyness');
  const busynessCandidate = busynessValue?.trim() ? Number(busynessValue) : NaN;
  const busyness =
    Number.isFinite(busynessCandidate) && busynessCandidate >= 1 && busynessCandidate <= 10
      ? busynessCandidate
      : undefined;
  const previewFlagAllowed = !smoke || map === 'blank';
  // Busyness 5 gives a town built on the lot 30–40 cars at the peak.
  const scenario =
    map === 'blank'
      ? blankLotScenario({ busyness: previewFlagAllowed ? (busyness ?? 5) : 5 })
      : smoke
        ? spikeGridScenario({ agents: 20, params: { columns: 7, rows: 7, blockLengthM: 180 } })
        : g1TownScenario({ busyness: previewFlagAllowed ? (busyness ?? 3) : 3 });
  if (smoke) scenario.chaos = CALM;
  const value = params.get('chaos');
  const share = value?.trim() ? Number(value) : NaN;
  if (previewFlagAllowed && Number.isFinite(share) && share >= 0 && share <= 0.5) {
    scenario.chaos = { share };
  }
  return scenario;
}

/**
 * Smoke tests' short runs with goals, so the browser tests of a run's start,
 * end and retry don't play a whole rush hour: the small smoke-test grid for
 * two minutes (long enough that a slow test machine can't run it out by the
 * clock), which finishes with its stars; or a grid so full it locks up within
 * a few minutes. They borrow Elmvale's name and goals for their strings.
 */
function testRun(jams: boolean): Scenario {
  const grid = jams
    ? spikeGridScenario({ agents: 300, params: { columns: 3, rows: 3, blockLengthM: 60 } })
    : spikeGridScenario({ agents: 20, params: { columns: 7, rows: 7, blockLengthM: 180 } });
  return {
    ...grid,
    titleKey: 'scenario.elmvaleRush.title',
    mode: 'campaign',
    durationS: jams ? 3600 : 120,
    budget: 2_500_000,
    goals: [
      { id: 'calm', kind: 'max_gridlock', target: 0.5, labelKey: 'goal.elmvaleRush.calm' },
      { id: 'thrift', kind: 'max_spend', target: 1_500_000, labelKey: 'goal.elmvaleRush.thrift' },
    ],
  };
}

export class SimClient {
  private readonly worker = new Worker(new URL('./sim.worker.ts', import.meta.url), {
    type: 'module',
  });

  /**
   * `paused` starts the scenario with the clock stopped: the pause goes to
   * the worker ahead of the load, so no tick runs before the page asks for
   * one (a level waits behind its brief).
   */
  constructor(receive: (message: FromWorkerMessage) => void, scenario: Scenario, paused = false) {
    this.worker.onmessage = (event: MessageEvent<FromWorkerMessage>) => receive(event.data);
    this.worker.onerror = () => receive({ type: 'error', fatal: true, message: 'Worker failed' });
    this.worker.onmessageerror = () =>
      receive({ type: 'error', fatal: true, message: 'Unreadable worker message' });
    if (paused) this.post({ type: 'setSpeed', speed: 0 });
    this.load(scenario);
  }

  load(scenario: Scenario): void {
    this.post({ type: 'load', protocol: PROTOCOL_VERSION, scenario });
  }

  post(message: ToWorkerMessage): void {
    this.worker.postMessage(message);
  }

  destroy(): void {
    this.worker.terminate();
  }
}
