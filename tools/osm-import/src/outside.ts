import type {
  NetworkRoad,
  Point,
  RoadClass,
  RoadNetwork,
  TripFlow,
  Zone,
} from '@gridlock/contracts';
import { distance } from '@gridlock/geometry';
import { onWeekdayDemand } from '@gridlock/sim';
import type { Report } from './report';
import { centreOf } from './shapes';

// The rest of the city. A real neighbourhood isn't closed: most cars on its
// main streets start or end somewhere else. Each street that leaves the map
// gets a zone at its end that stands for everywhere it leads (C16).

/** Where a street leaves the map. */
export interface Gateway {
  nodeId: string;
  road: NetworkRoad;
}

/**
 * Cars a weekday to give a street where it leaves the map, both ways added
 * up. Round estimates by class, not counts: OpenStreetMap has no traffic.
 * Tune them here, or replace them with a city's counts.
 */
const CARS_A_DAY: Readonly<Record<RoadClass, number>> = {
  arterial: 16_000,
  collector: 6000,
  local: 500,
};

/** The default demand's own balance, so as many commuters come home as leave. */
const JOBS_PER_RESIDENT = 0.49;
const START_POPULATION = 1000;
const ROUNDS = 200;
/** Half the side of the zone's square. */
const HALF_M = 2;

export function outsideZones(
  gateways: readonly Gateway[],
  inside: readonly Zone[],
  network: RoadNetwork,
  report: Report,
): Zone[] {
  const at = new Map(network.nodes.map((node) => [node.id, node.position]));
  const open = gateways.filter(({ nodeId, road }) => {
    if (road.forward.length > 0 && road.backward.length > 0) return true;
    // A zone sends cars and takes them in; half of that can't work here.
    report.add(
      'check',
      'One-way streets at the edge',
      `${road.name ?? 'Unnamed road'} brings no traffic from outside.`,
      { at: at.get(nodeId)! },
    );
    return false;
  });
  const zones = open.map(({ nodeId }): Zone => {
    const [x, y] = at.get(nodeId)!;
    const corner = (dx: number, dy: number): Point => [x + dx * HALF_M, y + dy * HALF_M];
    return {
      id: `outside-${nodeId}`,
      landUse: 'residential',
      polygon: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
      population: START_POPULATION,
      jobs: Math.round(START_POPULATION * JOBS_PER_RESIDENT),
      outside: true,
    };
  });
  // Every zone draws trips from all the others, so sizes are found by
  // trying: scale each by how far its street is from its target, and again.
  const { flows } = onWeekdayDemand();
  const all = [...inside, ...zones];
  for (let round = 0; round < ROUNDS; round++) {
    const cars = carsADay(all, flows).slice(inside.length);
    zones.forEach((zone, i) => {
      const target = CARS_A_DAY[open[i]!.road.class];
      const size = zone.population * Math.sqrt(target / Math.max(1, cars[i]!));
      zone.population = Math.max(1, Math.round(size));
      zone.jobs = Math.max(1, Math.round(size * JOBS_PER_RESIDENT));
    });
  }
  return zones;
}

/** Cars a day in and out of each zone, by the sim's own rules for trips (`TripDemand`), at busyness 1. */
export function carsADay(zones: readonly Zone[], flows: readonly TripFlow[]): number[] {
  const cars = zones.map(() => 0);
  const centres = zones.map((zone) => centreOf(zone.polygon));
  for (const { from, to, tripsPerDay, decayM, returnAfterS } of flows) {
    const joins = (zone: Zone, end: { landUses: readonly Zone['landUse'][] }): boolean =>
      zone.outside === true || end.landUses.includes(zone.landUse);
    const ways = returnAfterS === undefined ? 1 : 2;
    zones.forEach((zone, z) => {
      if (!joins(zone, from) || zone[from.size] === 0) return;
      const pull = zones.map((other, o) =>
        o === z || !joins(other, to)
          ? 0
          : other[to.size] / (1 + (distance(centres[z]!, centres[o]!) / decayM) ** 2),
      );
      const total = pull.reduce((a, b) => a + b, 0);
      if (total === 0) return;
      const trips = zone[from.size] * tripsPerDay * ways;
      cars[z]! += trips;
      pull.forEach((share, o) => (cars[o]! += (trips * share) / total));
    });
  }
  return cars;
}
