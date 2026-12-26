import type { NetworkLane, NetworkNode, NetworkRoad, RoadNetwork } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { buildLaneGroups, type LaneGroups } from '../src/lane-groups';
import { buildLaneGraph } from '../src/network-graph';
import { RouteFinder, buildRouteGraph, refreshCosts, worthSwitching } from '../src/routing';
import { Simulation, type LaneEnterEvent } from '../src/simulation';
import { buildSpikeGrid } from '../src/spike-grid';

// Routing (A10) on a small town: a long road in from the west (rw) to node a;
// from a to b either directly (rab) or round by c to the north (rac, rcb) or d
// to the south (rad, rdb); then on east to e (rbe). Optionally a road in from
// the south to a (rs).

interface Town {
  directKmh?: number;
  detourKmh?: number;
  westLanes?: NetworkLane[];
  south?: boolean;
  withoutRoads?: string[];
}

function town({
  directKmh = 50,
  detourKmh = 50,
  westLanes = [{}],
  south = false,
  withoutRoads = [],
}: Town = {}): RoadNetwork {
  const node = (id: string, x: number, y: number): NetworkNode => ({
    id,
    position: [x, y],
    control: 'none',
  });
  const road = (
    id: string,
    from: string,
    to: string,
    speedLimitKmh = 50,
    forward: NetworkLane[] = [{}],
  ): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward,
    backward: [{}],
  });
  const roads = [
    road('rw', 'w', 'a', 50, westLanes),
    road('rab', 'a', 'b', directKmh),
    road('rac', 'a', 'c', detourKmh),
    road('rcb', 'c', 'b', detourKmh),
    road('rad', 'a', 'd', detourKmh),
    road('rdb', 'd', 'b', detourKmh),
    road('rbe', 'b', 'e'),
    ...(south ? [road('rs', 's', 'a')] : []),
  ];
  return {
    version: 1,
    bounds: { minX: -1550, minY: -450, maxX: 1050, maxY: 850 },
    nodes: [
      node('w', -1500, 0),
      node('a', 0, 0),
      node('b', 600, 0),
      node('e', 1000, 0),
      node('c', 300, -400),
      node('d', 300, 400),
      ...(south ? [node('s', 0, 800)] : []),
    ],
    roads: roads.filter((r) => !withoutRoads.includes(r.id)),
    zones: [],
  };
}

function world(network: RoadNetwork, seed = 1) {
  const graph = buildLaneGraph(network);
  const entries: LaneEnterEvent[] = [];
  const sim = new Simulation(graph, seed, 0, { onLaneEnter: (event) => entries.push(event) });
  const index = (id: string) => graph.lanes.findIndex((lane) => lane.id === id);
  return {
    graph,
    sim,
    index,
    /** A car `before` metres short of the end of `lane`. */
    place(lane: string, before: number, options: Parameters<Simulation['addAgent']>[2] = {}) {
      return sim.addAgent(lane, sim.laneLengthM(index(lane)) - before, options);
    },
    run(ticks: number) {
      for (let t = 0; t < ticks; t++) sim.step();
    },
    /** The road lanes car `i` has driven onto, in order. */
    driven(i: number): string[] {
      return entries
        .filter((e) => e.agent === i && graph.lanes[e.toLane]!.kind !== 'connector')
        .map((e) => graph.lanes[e.toLane]!.id);
    },
  };
}

const viaDetour = (route: string[]) =>
  route.length === 4 && !route.includes('rab/f') && route.at(-1) === 'rbe/f';

describe('routing', () => {
  it('takes the fastest route by time, not the shortest', () => {
    // Direct: about 560 m at 30 km/h; round by c or d: about 900 m at 80 km/h.
    const w = world(town({ directKmh: 30, detourKmh: 80 }));
    const car = w.place('rw/f0', 1200, { v: 13, toLaneId: 'rbe/f0' });
    const route = w.sim.routeOf(car);
    expect(route[0]).toBe('rw/f');
    expect(viaDetour(route)).toBe(true);
    w.run(2500);
    expect(w.driven(car).slice(0, 3)).toEqual([route[1] + '0', route[2] + '0', 'rbe/f0']);
    expect(w.sim.routing.arrivals).toBe(1);
    // Arrived, it roams: no route.
    expect(w.sim.routeOf(car)).toEqual([]);

    // At equal speeds the direct road is quicker.
    const v = world(town());
    expect(v.sim.routeOf(v.place('rw/f0', 1200, { toLaneId: 'rbe/f0' }))).toEqual([
      'rw/f',
      'rab/f',
      'rbe/f',
    ]);
  });

  it('spreads drivers over equal routes by their own bias, the same way every run', () => {
    const routes = (seed: number) => {
      const w = world(town({ directKmh: 20 }), seed);
      return Array.from({ length: 30 }, (_, k) =>
        w.sim.routeOf(w.place('rw/f0', 1400 - 10 * k, { toLaneId: 'rbe/f0' })).join(' '),
      );
    };
    const first = routes(1);
    expect(first.every((route) => route.includes('rac/f') || route.includes('rad/f'))).toBe(true);
    const north = first.filter((route) => route.includes('rac/f')).length;
    expect(north).toBeGreaterThan(5);
    expect(north).toBeLessThan(25);
    expect(routes(1)).toEqual(first);
  });

  it('costs a turn by the lanes that make it, so a turn-lane queue slows only that turn', () => {
    const graph = buildLaneGraph(
      town({ westLanes: [{ arrows: ['left'] }, { arrows: ['through', 'right'] }] }),
    );
    const laneIndex = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
    const groups = buildLaneGroups(graph, laneIndex);
    const R = buildRouteGraph(groups);
    // Every lane takes 1 s, except a 100 s queue in the left-turn lane.
    const time = new Float64Array(graph.lanes.length).fill(1);
    time[laneIndex.get('rw/f0')!] = 100;
    refreshCosts(R, time);
    const g = groups.ids.indexOf('rw/f');
    const cost = (road: string) => R.cost[g]![groups.exits[g]!.indexOf(groups.ids.indexOf(road))]!;
    // The lane, then one connector through the junction.
    expect(cost('rac/f')).toBe(101);
    expect(cost('rab/f')).toBe(2);
    expect(cost('rad/f')).toBe(2);
  });

  it('breaks ties between equal routes by stable id, not by the order groups are stored in', () => {
    // Stored as s, z, a, t: s leads to z and a, both lead on to t.
    const G = {
      ids: ['s', 'z', 'a', 't'],
      lanes: [0, 1, 2, 3].map(() => new Int32Array(0)),
      exits: [Int32Array.of(1, 2), Int32Array.of(3), Int32Array.of(3), new Int32Array(0)],
    } as unknown as LaneGroups;
    const R = buildRouteGraph(G);
    // Every move takes 1 s, and every road gets the same bias.
    R.cost = G.exits.map((exits) => new Float64Array(exits.length).fill(1));
    R.key.fill(0);
    const route = new RouteFinder().find(G, R, 0, 3, 7);
    expect(Array.from(route!, (g) => G.ids[g])).toEqual(['s', 'a', 't']);
  });

  it('arrives at once when sent to the road it is on', () => {
    const w = world(town());
    const car = w.place('rw/f0', 500, { toLaneId: 'rw/f0' });
    expect(w.sim.routing.arrivals).toBe(1);
    expect(w.sim.routeOf(car)).toEqual([]);
  });

  it('switches only for a route at least 20% and 10 s faster', () => {
    expect(worthSwitching(100, 80)).toBe(true);
    expect(worthSwitching(100, 81)).toBe(false);
    expect(worthSwitching(60, 48)).toBe(true);
    expect(worthSwitching(40, 31)).toBe(false);
    expect(worthSwitching(Number.POSITIVE_INFINITY, 500)).toBe(true);
  });

  it('times lanes by the speeds measured on them, smoothed over about 30 s', () => {
    const w = world(town());
    const jammed = w.index('rab/f0');
    const empty = w.index('rcb/f0');
    const limit = 50 / 3.6;
    const free = (lane: number) => w.sim.laneLengthM(lane) / limit;
    expect(w.sim.laneTravelTimeS(jammed)).toBe(free(jammed));
    // A broken-down car: it wants no speed at all.
    w.place('rab/f0', 20, { desired: 0 });
    w.run(49);
    expect(w.sim.laneTravelTimeS(jammed)).toBe(free(jammed));
    w.run(1);
    // Each 5 s refresh moves the smoothed speed a sixth of the way to the measured 0.
    const after1 = limit + (0 - limit) / 6;
    expect(w.sim.laneTravelTimeS(jammed)).toBeCloseTo(w.sim.laneLengthM(jammed) / after1, 9);
    w.run(50);
    expect(w.sim.laneTravelTimeS(jammed)).toBeCloseTo(
      w.sim.laneLengthM(jammed) / (after1 + (0 - after1) / 6),
      9,
    );
    // Stopped for good, it costs the floor of 0.5 m/s, not forever.
    w.run(2000);
    expect(w.sim.laneTravelTimeS(jammed)).toBeCloseTo(w.sim.laneLengthM(jammed) / 0.5, 9);
    expect(w.sim.laneTravelTimeS(empty)).toBe(free(empty));
  });

  it('re-routes round a jam that builds ahead, but not when already close to the junction', () => {
    const w = world(town({ south: true }));
    // A broken-down car near the end of the direct road.
    w.place('rab/f0', 30, { desired: 0 });
    const far = w.place('rw/f0', 1300, { v: 13, toLaneId: 'rbe/f0' });
    // Waiting 60 m short of a, it can't re-plan its turn there.
    const near = w.place('rs/f0', 60, { desired: 0, toLaneId: 'rbe/f0' });
    expect(w.sim.routeOf(far)).toEqual(['rw/f', 'rab/f', 'rbe/f']);
    expect(w.sim.routeOf(near)).toEqual(['rs/f', 'rab/f', 'rbe/f']);
    w.run(600);
    expect(viaDetour(w.sim.routeOf(far))).toBe(true);
    expect(w.sim.routing.switches).toBe(1);
    expect(w.sim.routeOf(near)).toEqual(['rs/f', 'rab/f', 'rbe/f']);
    w.run(1500);
    expect(w.driven(far)[2]).toBe('rbe/f0');
    expect(w.driven(far)).not.toContain('rab/f0');
  });

  it('re-plans after a missed turn, from the road it ended up on', () => {
    // Round by c is much quicker, but its left turn needs the left lane, full
    // of broken-down cars, so the car misses it and goes straight on.
    const w = world(
      town({
        directKmh: 25,
        detourKmh: 80,
        westLanes: [{ arrows: ['left'] }, { arrows: ['through', 'right'] }],
        withoutRoads: ['rad', 'rdb'],
      }),
    );
    for (let k = 0; k < 20; k++) {
      w.place('rw/f0', 2 + 6.6 * k, { desired: 0, exitRoadId: 'rac' });
    }
    const car = w.place('rw/f1', 250, { v: 12, toLaneId: 'rbe/f0' });
    expect(w.sim.routeOf(car)).toEqual(['rw/f', 'rac/f', 'rcb/f', 'rbe/f']);
    const replans = w.sim.routing.replans;
    w.run(400);
    // Re-planned once, from the road it reached.
    expect(w.driven(car)[0]).toBe('rab/f0');
    expect(w.sim.routing.replans).toBe(replans + 1);
    expect(w.sim.routeOf(car)).toEqual(['rab/f', 'rbe/f']);
    w.run(1500);
    expect(w.driven(car).slice(0, 2)).toEqual(['rab/f0', 'rbe/f0']);
    expect(w.sim.routing.arrivals).toBe(1);
  });

  it('keeps routes an edit leaves alone, and re-plans those it cuts', () => {
    const w = world(town({ directKmh: 20 }));
    const cars = Array.from({ length: 10 }, (_, k) =>
      w.place('rw/f0', 1400 - 10 * k, { toLaneId: 'rbe/f0' }),
    );
    const before = cars.map((car) => w.sim.routeOf(car));
    const replans = w.sim.routing.replans;
    // Rebuilding the same map changes nothing.
    w.sim.replaceGraph(buildLaneGraph(town({ directKmh: 20 })));
    expect(cars.map((car) => w.sim.routeOf(car))).toEqual(before);
    expect(w.sim.routing.replans).toBe(replans);
    // Removing the road by c cuts the routes that use it, and only those.
    w.sim.replaceGraph(buildLaneGraph(town({ directKmh: 20, withoutRoads: ['rcb'] })));
    const north = before.filter((route) => route.includes('rac/f')).length;
    expect(north).toBeGreaterThan(0);
    expect(w.sim.routing.replans).toBe(replans + north);
    const after = cars.map((car) => w.sim.routeOf(car));
    expect(after.every((route) => route.includes('rad/f'))).toBe(true);
  });

  it('keeps the turn of a car too close to change it when an edit cuts its route', () => {
    // d is a dead end, so the way round by c is the quick one.
    const w = world(town({ directKmh: 20, withoutRoads: ['rdb'] }));
    const near = w.place('rw/f0', 10, { v: 10, toLaneId: 'rbe/f0' });
    const far = w.place('rw/f0', 1200, { v: 10, toLaneId: 'rbe/f0' });
    expect(w.sim.routeOf(near)).toEqual(['rw/f', 'rac/f', 'rcb/f', 'rbe/f']);
    // 9 m out at 36 km/h, it commits to its turn.
    w.run(1);
    const replans = w.sim.routing.replans;
    w.sim.replaceGraph(buildLaneGraph(town({ directKmh: 20, withoutRoads: ['rdb', 'rcb'] })));
    // The far car re-plans at once; the near one keeps its turn and re-plans on the next road.
    expect(w.sim.routeOf(far)).toEqual(['rw/f', 'rab/f', 'rbe/f']);
    expect(w.sim.routeOf(near)).toEqual([]);
    expect(w.sim.routing.replans).toBe(replans + 1);
    w.run(100);
    expect(w.driven(near)[0]).toBe('rac/f0');
    expect(w.sim.routing.replans).toBe(replans + 2);
    expect(w.sim.routeOf(near).at(-1)).toBe('rbe/f');
  });

  it('drives the fixed fleet to one random destination after another, the same way every run', () => {
    const run = () => {
      const sim = new Simulation(buildSpikeGrid(), 5, 200);
      for (let t = 0; t < 3000; t++) sim.step();
      return sim;
    };
    const sim = run();
    expect(sim.routing.arrivals).toBeGreaterThan(50);
    for (let i = 0; i < sim.agentCount; i++) expect(sim.routeOf(i).length).toBeGreaterThan(1);
    const again = run();
    expect(again.stateHash()).toBe(sim.stateHash());
    expect(again.routing).toEqual(sim.routing);
  });
});
