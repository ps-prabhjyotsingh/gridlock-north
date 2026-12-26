import type {
  IntersectionControl,
  NetworkNode,
  NetworkRoad,
  RoadClass,
  RoadNetwork,
  Scenario,
  TripsDemand,
  Zone,
} from '@gridlock/contracts';
import { ON_V1, defaultLimitKmh } from '@gridlock/rules';
import { onWeekdayDemand } from './default-demand';

// The G1 test town (A13; decided 2026-11-01): about 1 × 1 km of an Ontario
// suburb on a 125 m street grid. Two arterials cross at a signal in the
// middle; collectors run 250 m from them and around the edge; local streets
// fill in. Controls follow the roads that meet: signals where an arterial
// meets an arterial or a collector, one single-lane roundabout and all-way
// stops where collectors cross, two-way stops where a quieter street meets a
// busier one, and none between local streets. A plaza sits around the
// central crossing, a business park in the north-east, a school in the
// south-west, and homes everywhere else, each block's zone facing its
// quietest street. The same plan at 1.5 km is the benchmark map.

const BLOCK_M = 125;
const MARGIN_M = 40;
export const G1_DEFAULT_SEED = 7;
/** Residents of a home block: about 4,000 in the 1 km town. */
const PEOPLE_PER_BLOCK = 75;
/** Jobs, about 0.49 a resident in the 1 km town, as the default demand assumes. */
const JOBS_PER_SHOP_BLOCK = 225;
const JOBS_PER_PARK_BLOCK = 225;
const JOBS_PER_SCHOOL = 60;

export interface G1TownOptions {
  /** Width and height of the street grid, a multiple of 500 m: 1,000 for G1, 1,500 for the benchmark. */
  sizeM?: number;
  /** Residents of each home block (75 by default). */
  peoplePerBlock?: number;
  /** Lanes each way on the arterials (2 by default). */
  arterialLanes?: number;
}

type Kind = 'arterial' | 'collector' | 'local';

/** Limits are ON-v1's defaults by class: 60, 50 and 40 km/h. */
const ROADS: Record<Kind, { class: RoadClass; speedLimitKmh: number; lanes: number }> = {
  arterial: { class: 'arterial', speedLimitKmh: defaultLimitKmh(ON_V1, 'arterial'), lanes: 2 },
  collector: { class: 'collector', speedLimitKmh: defaultLimitKmh(ON_V1, 'collector'), lanes: 1 },
  local: { class: 'local', speedLimitKmh: defaultLimitKmh(ON_V1, 'local'), lanes: 1 },
};
const RANK: Record<Kind, number> = { local: 0, collector: 1, arterial: 2 };

/** What runs along the grid line `offset` metres in: arterials every 500 m inside, collectors between and round the edge. */
function kindOf(offset: number, size: number): Kind {
  if (offset % 500 === 0 && offset > 0 && offset < size) return 'arterial';
  return offset % 250 === 0 ? 'collector' : 'local';
}

/** The control where a road of kind `a` (north–south) crosses one of kind `b` (east–west). */
function controlAt(x: number, y: number, size: number): IntersectionControl {
  const a = kindOf(x, size);
  const b = kindOf(y, size);
  const edge = x === 0 || x === size || y === 0 || y === size;
  if (a === 'arterial' || b === 'arterial') {
    return a === 'local' || b === 'local' ? 'stop' : 'signal';
  }
  if (a === 'collector' && b === 'collector') {
    if (edge) return 'none';
    // One roundabout, where the collectors cross nearest the north-east corner.
    return x === size - 250 && y === 250 ? 'roundabout' : 'all_way_stop';
  }
  return a === b ? 'none' : 'stop';
}

/** Blocks given over to something other than homes: the plaza, the business park and the schools. */
function landUseOf(row: number, col: number, blocks: number, size: number): Zone['landUse'] {
  // A block beside an arterial along one of its sides, for each direction.
  const besideArterial = (k: number) =>
    kindOf(k * BLOCK_M, size) === 'arterial' || kindOf((k + 1) * BLOCK_M, size) === 'arterial';
  // The four blocks around every crossing of two arterials.
  if (besideArterial(row) && besideArterial(col)) return 'commercial';
  if (row < 2 && col >= blocks - 2) return 'industrial';
  if (row % 8 === 5 && col % 8 === 2) return 'school';
  return 'residential';
}

/**
 * Street names, by grid line: the arterials are King St and Main St (and, in
 * the 1.5 km town, Queen St and Church St), so the central crossing is King &
 * Main. East–west streets first, then north–south.
 */
const STREETS_EW = [
  'Birch St',
  'Cedar St',
  'Elm St',
  'Maple St',
  'King St',
  'Oak St',
  'Pine St',
  'Spruce St',
  'Queen St',
  'Willow St',
  'Aspen St',
  'Poplar St',
  'Walnut St',
];
const STREETS_NS = [
  'First Ave',
  'Second Ave',
  'Third Ave',
  'Fourth Ave',
  'Main St',
  'Fifth Ave',
  'Sixth Ave',
  'Seventh Ave',
  'Church St',
  'Eighth Ave',
  'Ninth Ave',
  'Tenth Ave',
  'Mill St',
];

/** What a block that isn't homes is called (C14), for trip ends: "Oak St → Elmvale Plaza". */
type Side = 'south' | 'north' | 'west' | 'east';
const OPPOSITE: Record<Side, Side> = { south: 'north', north: 'south', west: 'east', east: 'west' };

/** Half a block along side `side`, kept 15 m back from the streets: [ax, ay, bx, by] from its corner. */
function halfBlock(side: Side): [number, number, number, number] {
  const near = 15;
  const far = BLOCK_M / 2 - 10;
  return side === 'south'
    ? [near, BLOCK_M - far, BLOCK_M - near, BLOCK_M - near]
    : side === 'north'
      ? [near, near, BLOCK_M - near, far]
      : side === 'west'
        ? [near, near, far, BLOCK_M - near]
        : [BLOCK_M - far, near, BLOCK_M - near, BLOCK_M - near];
}

function placeName(landUse: Zone['landUse'], row: number): string | undefined {
  switch (landUse) {
    case 'commercial':
      return 'Elmvale Plaza';
    case 'industrial':
      return 'Mill Street Works';
    case 'school':
      // Named for the street along its north side.
      return `${STREETS_EW[row]!.replace(/ (St|Ave)$/, '')} Public School`;
    default:
      return undefined;
  }
}

/** The G1 test town's road network, with its zones. */
export function g1TownNetwork({
  sizeM = 1000,
  peoplePerBlock = PEOPLE_PER_BLOCK,
  arterialLanes = ROADS.arterial.lanes,
}: G1TownOptions = {}): RoadNetwork {
  const lines = sizeM / BLOCK_M + 1;
  const id = (row: number, col: number) => `n${row}_${col}`;
  const nodes: NetworkNode[] = [];
  const roads: NetworkRoad[] = [];
  const road = (
    rid: string,
    from: string,
    to: string,
    kind: Kind,
    name: string | undefined,
  ): NetworkRoad => {
    const spec = ROADS[kind];
    const count = kind === 'arterial' ? arterialLanes : spec.lanes;
    const lanes = Array.from({ length: count }, () => ({}));
    return {
      id: rid,
      ...(name ? { name } : {}),
      class: spec.class,
      speedLimitKmh: spec.speedLimitKmh,
      fromNodeId: from,
      toNodeId: to,
      laneWidthM: 3.5,
      forward: lanes,
      backward: lanes.map(() => ({})),
    };
  };
  for (let row = 0; row < lines; row++) {
    for (let col = 0; col < lines; col++) {
      const x = col * BLOCK_M;
      const y = row * BLOCK_M;
      nodes.push({
        id: id(row, col),
        position: [MARGIN_M + x, MARGIN_M + y],
        control: controlAt(x, y, sizeM),
      });
      if (col + 1 < lines) {
        const street = STREETS_EW[row];
        roads.push(
          road(`h${row}_${col}`, id(row, col), id(row, col + 1), kindOf(y, sizeM), street),
        );
      }
      if (row + 1 < lines) {
        const street = STREETS_NS[col];
        roads.push(
          road(`v${row}_${col}`, id(row, col), id(row + 1, col), kindOf(x, sizeM), street),
        );
      }
    }
  }

  const zones: Zone[] = [];
  const blocks = lines - 1;
  let depotBlock: { x0: number; y0: number; side: Side } | undefined;
  for (let row = 0; row < blocks; row++) {
    for (let col = 0; col < blocks; col++) {
      const landUse = landUseOf(row, col, blocks, sizeM);
      const x0 = MARGIN_M + col * BLOCK_M;
      const y0 = MARGIN_M + row * BLOCK_M;
      // The block's four sides and the roads along them, south first.
      const sides: { side: Side; kind: Kind }[] = [
        { side: 'south', kind: kindOf((row + 1) * BLOCK_M, sizeM) },
        { side: 'north', kind: kindOf(row * BLOCK_M, sizeM) },
        { side: 'west', kind: kindOf(col * BLOCK_M, sizeM) },
        { side: 'east', kind: kindOf((col + 1) * BLOCK_M, sizeM) },
      ];
      // Shops face the busiest road; everything else the quietest.
      const sign = landUse === 'commercial' ? -1 : 1;
      const { side } = sides.reduce((best, next) =>
        sign * RANK[next.kind] < sign * RANK[best.kind] ? next : best,
      );
      const [ax, ay, bx, by] = halfBlock(side);
      const name = placeName(landUse, row);
      zones.push({
        id: `z${row}_${col}`,
        ...(name ? { name } : {}),
        landUse,
        polygon: [
          [x0 + ax, y0 + ay],
          [x0 + bx, y0 + ay],
          [x0 + bx, y0 + by],
          [x0 + ax, y0 + by],
        ],
        population: landUse === 'residential' ? peoplePerBlock : 0,
        jobs:
          landUse === 'commercial'
            ? JOBS_PER_SHOP_BLOCK
            : landUse === 'industrial'
              ? JOBS_PER_PARK_BLOCK
              : landUse === 'school'
                ? JOBS_PER_SCHOOL
                : 0,
      });
      if (landUse === 'industrial' && row === 1 && col === blocks - 2) {
        depotBlock = { x0, y0, side: OPPOSITE[side] };
      }
    }
  }
  // The tow yard (A19): the other half of the business park's block nearest
  // the middle of town. It comes after every block's zone and has no
  // residents or jobs, so the trips and their zones stay as they were.
  if (depotBlock) {
    const { x0, y0, side } = depotBlock;
    const [ax, ay, bx, by] = halfBlock(side);
    zones.push({
      id: 'depot',
      name: 'Mill Street Towing',
      landUse: 'depot',
      polygon: [
        [x0 + ax, y0 + ay],
        [x0 + bx, y0 + ay],
        [x0 + bx, y0 + by],
        [x0 + ax, y0 + by],
      ],
      population: 0,
      jobs: 0,
    });
  }

  const extent = sizeM + 2 * MARGIN_M;
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: extent, maxY: extent },
    nodes,
    roads,
    zones,
  };
}

export interface G1ScenarioOptions extends G1TownOptions {
  seed?: number;
  /** Multiplies the default demand (1 for G1). */
  busyness?: number;
}

/** G1's rush hour: the test town from 7:00 to 9:30 at 15×, under the default weekday demand. */
export function g1TownScenario(
  options: G1ScenarioOptions = {},
): Scenario & { demand: TripsDemand } {
  const demand = onWeekdayDemand();
  return {
    version: 1,
    id: 'g1-town',
    titleKey: 'scenario.g1Town.title',
    mode: 'casual',
    map: { kind: 'network', network: g1TownNetwork(options) },
    rulesPackId: 'ON-v1',
    seed: options.seed ?? G1_DEFAULT_SEED,
    demand: options.busyness === undefined ? demand : { ...demand, busyness: options.busyness },
    startTimeS: 7 * 3600,
    durationS: 9000,
    clockScale: 15,
    goals: [],
  };
}
