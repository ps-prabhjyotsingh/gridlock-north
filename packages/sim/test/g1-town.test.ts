import { RoadNetworkSchema, ScenarioSchema } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { G1_DEFAULT_SEED, g1TownNetwork, g1TownScenario } from '../src/g1-town';
import { buildLaneGraph } from '../src/network-graph';
import { Session } from '../src/session';
import { Simulation } from '../src/simulation';

// The G1 test town (A13; decided 2026-11-01): about 1 × 1 km of an Ontario
// suburb with every M1 control, and its 7:00–9:30 rush hour at 15×.

describe('the G1 test town', () => {
  const network = g1TownNetwork();
  const graph = buildLaneGraph(network);

  it('is a valid 1 km suburb with every M1 control and two-lane arterials', () => {
    expect(RoadNetworkSchema.safeParse(network).success).toBe(true);
    expect(network.bounds.maxX - network.bounds.minX).toBeGreaterThanOrEqual(1000);
    const controls = new Set(network.nodes.map((node) => node.control));
    expect([...controls].sort()).toEqual(['all_way_stop', 'none', 'roundabout', 'signal', 'stop']);
    // Two arterials crossing at a signal in the middle.
    const middle = network.nodes.find(
      (node) => node.position[0] === 540 && node.position[1] === 540,
    );
    expect(middle?.control).toBe('signal');
    const arterials = network.roads.filter((road) => road.class === 'arterial');
    expect(arterials.length).toBeGreaterThan(0);
    for (const road of arterials) {
      expect([road.forward.length, road.backward.length]).toEqual([2, 2]);
    }
  });

  it('has about 4,000 residents, about half as many jobs, a plaza, a business park and a school', () => {
    const count = (use: string) => network.zones.filter((zone) => zone.landUse === use).length;
    expect([count('commercial'), count('industrial'), count('school')]).toEqual([4, 4, 1]);
    const people = network.zones.reduce((sum, zone) => sum + zone.population, 0);
    const jobs = network.zones.reduce((sum, zone) => sum + zone.jobs, 0);
    expect(people).toBeGreaterThan(3800);
    expect(people).toBeLessThan(4300);
    expect(jobs / people).toBeGreaterThan(0.4);
    expect(jobs / people).toBeLessThan(0.55);
  });

  it('puts homes on quiet streets and the plaza on the arterials', () => {
    const sim = new Simulation(graph, 1, 0);
    const roadClass = new Map(graph.roads.map((road) => [road.id, road.class]));
    network.zones.forEach((zone, z) => {
      const access = sim.accessOf(z)!;
      const road = graph.lanes[access.lanes[0]!]!.roadId!;
      if (zone.landUse === 'residential') expect(roadClass.get(road)).not.toBe('arterial');
      if (zone.landUse === 'commercial') expect(roadClass.get(road)).toBe('arterial');
    });
  });

  it('runs a full rush hour from 7:00 to 9:30, every trip finding its way', () => {
    const scenario = g1TownScenario();
    expect(ScenarioSchema.safeParse(scenario).success).toBe(true);
    const session = new Session(scenario);
    expect(session.clockS).toBe(7 * 3600);
    // 2.5 game hours at 15×: 600 s, 6,000 ticks.
    while (session.clockS < 9.5 * 3600) session.step();
    expect(session.sim.currentTick - session.warmupTicks).toBe(6000);
    const trips = session.demand!.trips;
    expect(trips.filter((trip) => trip.status === 'arrived').length).toBeGreaterThan(50);
    expect(trips.filter((trip) => trip.status === 'cancelled')).toEqual([]);
  });

  it('runs the same twice from the same seed, and differently from another', () => {
    const run = (seed: number) => {
      const session = new Session(g1TownScenario({ seed }));
      for (let t = 0; t < 1500; t++) session.step();
      return { hash: session.sim.stateHash(), trips: session.demand!.trips };
    };
    const first = run(G1_DEFAULT_SEED);
    expect(run(G1_DEFAULT_SEED)).toEqual(first);
    expect(run(G1_DEFAULT_SEED + 1).hash).not.toBe(first.hash);
  });

  it('builds the 1.5 km benchmark map on the same plan', () => {
    const big = g1TownNetwork({ sizeM: 1500 });
    expect(RoadNetworkSchema.safeParse(big).success).toBe(true);
    expect(big.bounds.maxX - big.bounds.minX).toBeGreaterThanOrEqual(1500);
    expect(() => buildLaneGraph(big)).not.toThrow();
  });
});
