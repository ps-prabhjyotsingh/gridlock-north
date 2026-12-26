import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  AGENT_FRAME_STRIDE,
  RealMapSchema,
  SIM_TICK_HZ,
  type RealMap,
  type Scenario,
} from '@gridlock/contracts';
import { Session, g1TownScenario, onWeekdayDemand, spikeGridScenario } from '@gridlock/sim';
import { areaById, importArea, type OsmExtract } from '../src/index';
import { carsADay } from '../src/outside';

const read = (path: string): Buffer => readFileSync(new URL(path, import.meta.url));
const { map, gateways, flags } = importArea(
  JSON.parse(gunzipSync(read('../data/streetsville.osm.json.gz')).toString()) as OsmExtract,
  areaById('streetsville'),
);
const { nodes, roads } = map.network;

/** The junction where all these streets meet. */
function junction(...names: string[]) {
  const found = nodes.filter((node) => {
    const here = roads.filter((r) => r.fromNodeId === node.id || r.toNodeId === node.id);
    return here.length > 2 && names.every((name) => here.some((r) => r.name === name));
  });
  expect(found, names.join(' & ')).toHaveLength(1);
  return found[0]!;
}

describe('Streetsville', () => {
  it('is the map in maps/, so a change to the importer shows in the map’s diff', () => {
    expect(map).toEqual(JSON.parse(read('../maps/streetsville.json').toString()) as RealMap);
  });

  it('is a valid map with nothing left loose', () => {
    expect(RealMapSchema.safeParse(map).success).toBe(true);
    const kinds = new Set(flags.map((flag) => flag.kind));
    for (const kind of ['One-way traps', 'A road over another', 'Control with no junction']) {
      expect(kinds).not.toContain(kind);
    }
  });

  it('has the lights the town has, plaza entrances included', () => {
    expect(nodes.filter((node) => node.control === 'signal')).toHaveLength(8);
    expect(junction('Queen Street South', 'Thomas Street').control).toBe('signal');
    expect(junction('Queen Street South', 'Main Street', 'Pearl Street').control).toBe('signal');
    expect(junction('Church Street', 'Main Street').control).toBe('signal');
    expect(junction('Tannery Street', 'Joymar Drive').control).toBe('all_way_stop');
    expect(roads.filter((road) => road.id.includes('d'))).toHaveLength(4);
  });

  it('stops the side streets at Queen St S that OpenStreetMap has no sign for', () => {
    for (const street of ['James', 'Caroline', 'Princess', 'Church']) {
      const node = junction('Queen Street South', `${street} Street`);
      expect(node.control, street).toBe('stop');
      const priority = roads.filter((road) => node.priorityRoadIds!.includes(road.id));
      expect(priority.map((road) => road.name)).toEqual([
        'Queen Street South',
        'Queen Street South',
      ]);
    }
  });

  it('lets Queen St S and Thomas St leave the map', () => {
    const names = gateways.filter((g) => g.road.class !== 'local').map((g) => g.road.name);
    expect(names.filter((name) => name === 'Queen Street South')).toHaveLength(2);
    expect(names).toContain('Thomas Street');
  });

  it('has the town’s homes, shops, schools and station parking', () => {
    const count = (kind: string): number =>
      map.scenery.buildings.filter((building) => building.kind === kind).length;
    expect(count('house')).toBeGreaterThan(500);
    expect(count('shop')).toBeGreaterThan(100);
    const inside = map.network.zones.filter((zone) => !zone.outside);
    expect(inside.filter((zone) => zone.landUse === 'school').map((zone) => zone.name)).toEqual([
      'Streetsville Secondary School',
      'Kendellhurst Academy',
      'Saint Joseph Elementary School',
    ]);
    const residents = inside.reduce((sum, zone) => sum + zone.population, 0);
    expect(residents).toBeGreaterThan(2500);
    expect(residents).toBeLessThan(4000);
    // The lot at the GO station, the biggest in town.
    expect(Math.max(...map.network.parkingLots!.map((lot) => lot.capacity))).toBeGreaterThan(1000);
  });

  it('draws the Credit River whole, with its islands', () => {
    const river = map.scenery.areas.find((area) => area.kind === 'water' && area.holes);
    expect(river!.holes!.length).toBeGreaterThan(0);
  });

  it('sends each street that leaves the map about the traffic of its class', () => {
    const zones = map.network.zones;
    const cars = carsADay(zones, onWeekdayDemand().flows);
    const target = { arterial: 16_000, collector: 6000, local: 500 };
    expect(zones.filter((zone) => zone.outside)).toHaveLength(18);
    for (const { nodeId, road } of gateways) {
      const here = cars[zones.findIndex((zone) => zone.id === `outside-${nodeId}`)]!;
      expect(here / target[road.class], road.name).toBeCloseTo(1, 1);
    }
  });

  it('runs a weekday morning, with traffic to and from the rest of the city', () => {
    const session = new Session({
      ...g1TownScenario({ seed: 1, busyness: 1 }),
      map: { kind: 'network', network: map.network },
      chaos: { share: 0 },
    });
    // How long the car that has stood still longest has been there, in sim seconds.
    const still = new Map<number, number>();
    let longestS = 0;
    while (session.clockS < 9.5 * 3600) {
      session.step();
      const { id, v } = session.sim.agents;
      for (let i = 0; i < session.sim.agentCount; i++) {
        const ticks = v[i]! < 0.1 ? (still.get(id[i]!) ?? 0) + 1 : 0;
        still.set(id[i]!, ticks);
        longestS = Math.max(longestS, ticks / SIM_TICK_HZ);
      }
    }
    // Side streets and left turns get let in after a long wait: nobody is stuck.
    expect(longestS).toBeLessThan(120);
    const trips = session.demand!.trips;
    const outside = (id: string): boolean => id.startsWith('outside-');
    expect(trips.filter((trip) => trip.status === 'cancelled')).toHaveLength(0);
    expect(trips.filter((trip) => trip.status === 'arrived').length).toBeGreaterThan(150);
    expect(trips.some((trip) => outside(trip.from) && outside(trip.to))).toBe(true);
    expect(trips.some((trip) => outside(trip.from) && !outside(trip.to))).toBe(true);
    expect(trips.some((trip) => !outside(trip.from) && outside(trip.to))).toBe(true);
  });

  it('carries 100 cars for half an hour without locking up', () => {
    const scenario: Scenario = {
      ...spikeGridScenario({ seed: 1, agents: 100 }),
      map: { kind: 'network', network: map.network },
      chaos: { share: 0 },
    };
    const session = new Session(scenario);
    for (let tick = 0; tick < 18_000; tick++) session.step();
    expect(session.sim.agentCount).toBe(100);
    const frame = new Float32Array(100 * AGENT_FRAME_STRIDE);
    session.sim.writeFrame(frame, new Uint8Array(session.sim.laneCount));
    const speeds = Array.from({ length: 100 }, (_, i) => frame[i * AGENT_FRAME_STRIDE + 4]!);
    expect((speeds.reduce((sum, v) => sum + v, 0) / 100) * 3.6).toBeGreaterThan(15);
  });
});
