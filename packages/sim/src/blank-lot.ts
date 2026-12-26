import type { RoadNetwork, Scenario, TripsDemand, Zone } from '@gridlock/contracts';
import { ON_V1, defaultLimitKmh } from '@gridlock/rules';
import { onWeekdayDemand } from './default-demand';

// A blank lot to build a town on (decided 2026-11-06 for B16's G1 gate test,
// and a sandbox start later): 600 × 600 m of land with homes, a school and
// shops laid out on a 150 m plan, and one main road along its south edge.
// No other streets: until players build some, every zone reaches the main
// road, so trips run from the start and move onto new streets as they open.

const LOT_M = 600;
const MARGIN_M = 40;
const CELL_M = 150;
/** Zones stand this far inside their 150 m cell, leaving room for streets between. */
const INSET_M = 20;
/** About 1,560 residents and 660 jobs (0.42 a resident), near G1's density. */
const PEOPLE_PER_HOME_BLOCK = 120;
const JOBS_PER_SHOP_BLOCK = 300;
const JOBS_PER_SCHOOL = 60;
export const BLANK_LOT_DEFAULT_SEED = 7;

/** What stands in cell (row, col) of the 4 × 4 plan: shops on the main road, a school, homes. */
function landUseOf(row: number, col: number): Zone['landUse'] {
  if (row === 3 && (col === 1 || col === 2)) return 'commercial';
  if (row === 1 && col === 0) return 'school';
  return 'residential';
}

/** The blank lot: its zones and the one main road along the south edge. */
export function blankLotNetwork(): RoadNetwork {
  const cells = LOT_M / CELL_M;
  const zones: Zone[] = [];
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const landUse = landUseOf(row, col);
      const x0 = MARGIN_M + col * CELL_M + INSET_M;
      const y0 = MARGIN_M + row * CELL_M + INSET_M;
      const x1 = MARGIN_M + (col + 1) * CELL_M - INSET_M;
      const y1 = MARGIN_M + (row + 1) * CELL_M - INSET_M;
      zones.push({
        id: `z${row}_${col}`,
        landUse,
        polygon: [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
        population: landUse === 'residential' ? PEOPLE_PER_HOME_BLOCK : 0,
        jobs:
          landUse === 'commercial'
            ? JOBS_PER_SHOP_BLOCK
            : landUse === 'school'
              ? JOBS_PER_SCHOOL
              : 0,
      });
    }
  }
  const south = MARGIN_M + LOT_M;
  const extent = LOT_M + 2 * MARGIN_M;
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: extent, maxY: extent },
    nodes: [
      { id: 'main-w', position: [MARGIN_M, south], control: 'none' },
      { id: 'main-e', position: [MARGIN_M + LOT_M, south], control: 'none' },
    ],
    roads: [
      {
        id: 'main',
        class: 'arterial',
        speedLimitKmh: defaultLimitKmh(ON_V1, 'arterial'),
        fromNodeId: 'main-w',
        toNodeId: 'main-e',
        laneWidthM: 3.5,
        forward: [{}, {}],
        backward: [{}, {}],
      },
    ],
    zones,
  };
}

export interface BlankLotScenarioOptions {
  seed?: number;
  /** Multiplies the default demand (decision 22). */
  busyness?: number;
}

/** The blank lot's rush hour, as G1's: 7:00 to 9:30 at 15× under the default weekday demand. */
export function blankLotScenario(
  options: BlankLotScenarioOptions = {},
): Scenario & { demand: TripsDemand } {
  const demand = onWeekdayDemand();
  return {
    version: 1,
    id: 'blank-lot',
    titleKey: 'scenario.blankLot.title',
    mode: 'casual',
    map: { kind: 'network', network: blankLotNetwork() },
    rulesPackId: 'ON-v1',
    seed: options.seed ?? BLANK_LOT_DEFAULT_SEED,
    demand: options.busyness === undefined ? demand : { ...demand, busyness: options.busyness },
    startTimeS: 7 * 3600,
    durationS: 9000,
    clockScale: 15,
    goals: [],
  };
}
