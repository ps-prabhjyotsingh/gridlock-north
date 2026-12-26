import {
  AGENT_FRAME_STRIDE,
  DAY_S,
  TripsDemandSchema,
  type NetworkNode,
  type NetworkRoad,
  type RoadNetwork,
  type Scenario,
  type TripFlow,
  type TripsDemand,
  type Zone,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { notes } from '../../../content/demand/ON-weekday-v1.json';
import { onWeekdayDemand } from '../src/default-demand';
import { TripDemand, profileRate } from '../src/demand';
import { buildLaneGraph } from '../src/network-graph';
import { Session } from '../src/session';
import { DEPART_IMPOSSIBLE, DEPART_WAIT, Simulation } from '../src/simulation';

// Trip demand (A11) on a small town: a 4 × 4 grid of nodes 200 m apart,
// joined by one-lane-each-way roads at 50 km/h (hR_C runs east from nRC,
// vR_C south from it). Zones fill half a block each, so the road along that
// half is clearly the nearest.

const h = (hours: number) => Math.round(hours * 3600);

interface TownOptions {
  withoutRoads?: string[];
  oneWay?: string[];
  /** An extra road off on its own, east of the grid, from (1000, 100) to (1000, 300). */
  island?: boolean;
}

function town(
  zones: Zone[],
  { withoutRoads = [], oneWay = [], island = false }: TownOptions = {},
): RoadNetwork {
  const nodes: NetworkNode[] = [];
  const roads: NetworkRoad[] = [];
  const id = (r: number, c: number) => `n${r}${c}`;
  const road = (rid: string, from: string, to: string): NetworkRoad => ({
    id: rid,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward: oneWay.includes(rid) ? [] : [{}],
  });
  if (island) {
    nodes.push({ id: 'i1', position: [1000, 100], control: 'none' });
    nodes.push({ id: 'i2', position: [1000, 300], control: 'none' });
    roads.push(road('island', 'i1', 'i2'));
  }
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      nodes.push({ id: id(r, c), position: [100 + 200 * c, 100 + 200 * r], control: 'none' });
      if (c < 3) roads.push(road(`h${r}_${c}`, id(r, c), id(r, c + 1)));
      if (r < 3) roads.push(road(`v${r}_${c}`, id(r, c), id(r + 1, c)));
    }
  }
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: island ? 1100 : 800, maxY: 800 },
    nodes,
    roads: roads.filter((r) => !withoutRoads.includes(r.id)),
    zones,
  };
}

/** Half of block (r, c), along its top road (hR_C) or its bottom road (hR+1_C). */
function zone(
  zid: string,
  r: number,
  c: number,
  half: 'top' | 'bottom',
  landUse: Zone['landUse'],
  size: { population?: number; jobs?: number },
): Zone {
  const x0 = 130 + 200 * c;
  const x1 = 270 + 200 * c;
  const y0 = half === 'top' ? 110 + 200 * r : 210 + 200 * r;
  const y1 = y0 + 80;
  return {
    id: zid,
    landUse,
    polygon: [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    population: size.population ?? 0,
    jobs: size.jobs ?? 0,
  };
}

const homes = zone('homes', 0, 0, 'bottom', 'residential', { population: 2000 });
const shops = zone('shops', 2, 2, 'top', 'commercial', { jobs: 800 });

const flat: TripFlow = {
  purpose: 'errand',
  from: { landUses: ['residential'], size: 'population' },
  to: { landUses: ['commercial'], size: 'jobs' },
  tripsPerDay: 0.5,
  profile: [
    [0, 1],
    [h(24), 1],
  ],
  decayM: 1000,
};

function scenario(demand: TripsDemand, zones: Zone[], extra: Partial<Scenario> = {}): Scenario {
  return {
    version: 1,
    id: 'town',
    titleKey: 'scenario.town.title',
    mode: 'casual',
    map: { kind: 'network', network: town(zones) },
    rulesPackId: 'ON-v1',
    seed: 3,
    demand,
    startTimeS: h(7),
    clockScale: 15,
    goals: [],
    ...extra,
  };
}

describe('trip demand', () => {
  it('puts a zone access point on the nearest road, in each direction it runs', () => {
    const graph = buildLaneGraph(town([homes, shops]));
    const sim = new Simulation(graph, 1, 0);
    const access = sim.accessOf(0)!;
    // The homes fill the bottom half of block (0, 0), along road h1_0 (y = 300).
    const lanes = access.lanes.map((lane) => graph.lanes[lane]!.id).sort();
    expect(lanes).toEqual(['h1_0/b0', 'h1_0/f0']);
    // Opposite the zone's centre (x = 200), halfway along both directions.
    access.shares.forEach((share) => expect(share).toBeCloseTo(0.5, 1));
  });

  it('starts tripsPerDay × busyness ÷ clockScale cars a day, whatever the clock speed', () => {
    const count = (busyness: number, clockScale: number) => {
      const graph = buildLaneGraph(town([homes, shops]));
      const sim = new Simulation(graph, 1, 0);
      const demand = new TripDemand({ kind: 'trips', flows: [flat], busyness }, graph.zones, 9);
      // 20,000 ticks: 2,000 sim seconds. At a flat rate, each car stands for
      // clockScale trips while the clock runs clockScale times faster, so the
      // count per tick doesn't depend on the clock speed.
      for (let t = 0; t < 20_000; t++) demand.startTrips(sim, h(7) + (t / 10) * clockScale);
      return demand.trips.length;
    };
    // 2,000 residents × 0.5 a day ÷ 15 = 66.7 cars a game day; 2,000 s at 15× is
    // 30,000 game seconds, or 23.1 cars.
    const expected = (2000 * 0.5 * 30_000) / h(24) / 15;
    const at15 = count(1, 15);
    expect(Math.abs(at15 - expected)).toBeLessThan(10);
    const busier = count(3, 15);
    expect(Math.abs(busier - 3 * expected)).toBeLessThan(20);
    expect(Math.abs(count(1, 60) - expected)).toBeLessThan(10);
  });

  it('follows the day profile: a straight-line rate between its points, none outside them', () => {
    const profile: TripFlow['profile'] = [
      [h(8), 0],
      [h(9), 1],
      [h(10), 0],
    ];
    expect(profileRate(profile, h(7.5))).toBe(0);
    expect(profileRate(profile, h(8.5))).toBeCloseTo(0.5, 9);
    expect(profileRate(profile, h(9))).toBe(1);
    expect(profileRate(profile, h(10.5))).toBe(0);
    const graph = buildLaneGraph(town([homes, shops]));
    const sim = new Simulation(graph, 1, 0);
    const demand = new TripDemand(
      { kind: 'trips', flows: [{ ...flat, tripsPerDay: 5, profile }] },
      graph.zones,
      9,
    );
    const dueAt: number[] = [];
    for (let t = 0; t < 4 * 240 * 10; t++) {
      const before = demand.trips.length;
      demand.startTrips(sim, h(7.5) + t * 1.5);
      if (demand.trips.length > before) dueAt.push(h(7.5) + t * 1.5);
    }
    // 2,000 × 5 ÷ 15 = 667 cars over the profile's hour-wide triangle, all within it.
    expect(dueAt.length).toBeGreaterThan(600);
    expect(dueAt.length).toBeLessThan(734);
    expect(dueAt.every((t) => t >= h(8) && t < h(10))).toBe(true);
    const nearPeak = dueAt.filter((t) => Math.abs(t - h(9)) < 1800).length;
    expect(nearPeak / dueAt.length).toBeCloseTo(0.75, 1);
  });

  it('picks destinations by size over 1 + (distance / decayM)²', () => {
    // Two equal shops, their centres 300 m and √(400² + 400²) m from the homes' (decayM 200).
    const near = zone('near', 2, 0, 'top', 'commercial', { jobs: 500 });
    const far = zone('far', 2, 2, 'bottom', 'commercial', { jobs: 500 });
    const graph = buildLaneGraph(town([homes, near, far]));
    const sim = new Simulation(graph, 1, 0);
    const demand = new TripDemand(
      { kind: 'trips', flows: [{ ...flat, tripsPerDay: 10, decayM: 200 }] },
      graph.zones,
      9,
    );
    for (let t = 0; t < 60_000; t++) demand.startTrips(sim, h(7) + t * 1.5);
    const toNear = demand.trips.filter((trip) => trip.to === 'near').length;
    // Weights 1 ÷ (1 + 1.5²) and 1 ÷ (1 + 8).
    const share = 1 / 3.25 / (1 / 3.25 + 1 / 9);
    expect(demand.trips.length).toBeGreaterThan(1000);
    expect(toNear / demand.trips.length).toBeCloseTo(share, 1);
  });

  it('starts and ends trips of every flow outside the map, whatever the land uses (C16)', () => {
    const outside: Zone = {
      ...zone('outside', 3, 0, 'top', 'park', { population: 1000, jobs: 500 }),
      outside: true,
    };
    const trips = (zones: Zone[]): Set<string> => {
      const graph = buildLaneGraph(town(zones));
      const demand = new TripDemand(
        { kind: 'trips', flows: [{ ...flat, tripsPerDay: 10 }] },
        graph.zones,
        9,
      );
      const sim = new Simulation(graph, 1, 0);
      for (let t = 0; t < 5000; t++) demand.startTrips(sim, h(7) + t * 1.5);
      return new Set(demand.trips.map((trip) => `${trip.from} > ${trip.to}`));
    };
    expect(trips([homes, shops, outside])).toEqual(
      new Set(['homes > shops', 'homes > outside', 'outside > shops']),
    );
    expect(trips([homes, shops, { ...outside, outside: false }])).toEqual(
      new Set(['homes > shops']),
    );
  });

  it('brings cars from outside the map in, even when only the way out has room (C16)', () => {
    // The street east of the grid's top row leaves the map at (900, 100).
    const network = town([
      shops,
      {
        ...homes,
        polygon: [
          [898, 98],
          [902, 98],
          [902, 102],
          [898, 102],
        ],
        outside: true,
      },
    ]);
    network.bounds.maxX = 900;
    network.nodes.push({ id: 'edge', position: [900, 100], control: 'none' });
    network.roads.push({ ...network.roads[0]!, id: 'out', fromNodeId: 'n03', toNodeId: 'edge' });
    const graph = buildLaneGraph(network);
    const sim = new Simulation(graph, 1, 0);
    expect(sim.depart(1, 0, 0)).toBeGreaterThanOrEqual(0);
    expect(graph.lanes[sim.agents.lane[0]!]!.id).toBe('out/b0');
    // That car is still at the access point. The lane off the map is free, but no use.
    expect(sim.depart(1, 0, 1)).toBe(DEPART_WAIT);
  });

  it('pulls a car out only into a gap the car behind can stop for comfortably', () => {
    const graph = buildLaneGraph(town([homes, shops]));
    const sim = new Simulation(graph, 1, 0);
    const access = sim.accessOf(0)!;
    // A car at 50 km/h on each side of the road, 30 m short of the access point.
    access.lanes.forEach((lane, k) => {
      const at = access.shares[k]! * sim.laneLengthM(lane);
      sim.addAgent(graph.lanes[lane]!.id, at - 30, { v: 13.9, desired: 1 });
    });
    expect(sim.depart(0, 1, 0)).toBe(DEPART_WAIT);
    // Once they have gone by, it pulls out.
    for (let t = 0; t < 60; t++) sim.step();
    const id = sim.depart(0, 1, 0);
    expect(id).toBeGreaterThanOrEqual(0);
    expect(sim.agents.v[sim.agentCount - 1]).toBe(0);
    // It now stands at the access point: the next car can only go the other way, and a third waits.
    expect(sim.depart(0, 1, 1)).toBeGreaterThanOrEqual(0);
    expect(sim.depart(0, 1, 2)).toBe(DEPART_WAIT);
  });

  it('doesn’t pull a car out beside one still gliding out of that lane into a turn bay', () => {
    // On a one-way road, the bay starts far enough back for cars to glide over beside the access point.
    const network = town([homes, shops], { oneWay: ['h1_0'] });
    const road = network.roads.find((r) => r.id === 'h1_0')!;
    road.forward = [{ bayLengthM: 115, arrows: ['left'] }, {}];
    const graph = buildLaneGraph(network);
    const sim = new Simulation(graph, 1, 0);
    const access = sim.accessOf(0)!;
    const lane = access.lanes[0]!;
    expect(access.lanes).toHaveLength(1);
    const at = access.shares[0]! * sim.laneLengthM(lane);
    sim.addAgent(graph.lanes[lane]!.id, at - 60, { v: 8, exitRoadId: 'v0_1' });
    const frame = new Float32Array(AGENT_FRAME_STRIDE);
    let beside = 0;
    for (let t = 0; t < 150; t++) {
      sim.step();
      sim.writeFrame(frame, new Uint8Array(sim.laneCount));
      // Gliding, with its body across the access point (200 m east).
      const [front, back] = [frame[1]! + 2.25, frame[1]! - 2.25];
      if (sim.laneChange(0).from !== lane || front < 199 || back > 200) continue;
      beside++;
      expect(sim.depart(0, 1, t)).toBe(DEPART_WAIT);
    }
    expect(beside).toBeGreaterThan(3);
  });

  it('never makes the car behind brake harder than comfortably when it pulls out', () => {
    const graph = buildLaneGraph(town([homes, shops]));
    let accepted = 0;
    for (let gap = 20; gap <= 140; gap += 5) {
      const sim = new Simulation(graph, 1, 0);
      const access = sim.accessOf(0)!;
      // A car at 50 km/h on each side of the road, `gap` metres of bumper gap short of the access point.
      access.lanes.forEach((lane, k) => {
        const at = access.shares[k]! * sim.laneLengthM(lane);
        sim.addAgent(graph.lanes[lane]!.id, at - 4.5 - gap, { v: 13.9, desired: 1 });
      });
      // The review's case: 50.3 m back at 13.9 m/s is too close (IDM would brake at 3.3 m/s²).
      if (gap === 50) expect(sim.depart(0, 1, 0)).toBe(DEPART_WAIT);
      if (sim.depart(0, 1, 0) < 0) continue;
      accepted++;
      const before = [sim.agents.v[0]!, sim.agents.v[1]!];
      sim.step();
      [0, 1].forEach((i) => expect((sim.agents.v[i]! - before[i]!) / 0.1).toBeGreaterThan(-2.0001));
    }
    // It does pull out once the gap is long enough.
    expect(accepted).toBeGreaterThan(5);
  });

  it('drives each trip to its destination access point and takes the car off the road', () => {
    const session = new Session(
      scenario({ kind: 'trips', flows: [{ ...flat, tripsPerDay: 3 }] }, [homes, shops], {
        startTimeS: 0,
      }),
    );
    const demand = session.demand!;
    for (let t = 0; t < 6000; t++) session.step();
    const arrived = demand.trips.filter((trip) => trip.status === 'arrived');
    expect(arrived.length).toBeGreaterThan(10);
    for (const trip of arrived) {
      expect(trip).toMatchObject({ from: 'homes', to: 'shops', back: false });
      const drivingS = (trip.endTick - trip.departTick) / 10;
      // About 700 m by the grid at 50 km/h: about 50 s on empty roads.
      expect(trip.freeFlowS).toBeGreaterThan(40);
      expect(trip.freeFlowS).toBeLessThan(70);
      expect(drivingS).toBeGreaterThan(trip.freeFlowS * 0.9);
    }
    // Every car on the road is on a trip still under way.
    const driving = demand.trips.filter((trip) => trip.status === 'driving').length;
    expect(session.sim.agentCount).toBe(driving);
  });

  it('brings a round trip home after its wait, from the far end', () => {
    const session = new Session(
      scenario(
        { kind: 'trips', flows: [{ ...flat, tripsPerDay: 0.5, returnAfterS: 30 }] },
        [homes, shops],
        { startTimeS: 0 },
      ),
    );
    for (let t = 0; t < 8000; t++) session.step();
    const trips = session.demand!.trips;
    const back = trips.filter((trip) => trip.back);
    expect(back.length).toBeGreaterThan(0);
    for (const home of back) {
      expect(home).toMatchObject({ from: 'shops', to: 'homes' });
      // It fell due 30 s (300 ticks) after some outbound car arrived.
      expect(trips.some((out) => !out.back && out.endTick + 300 === home.dueTick)).toBe(true);
    }
  });

  it('keeps cars at their zone, in order, while the car limit is reached', () => {
    const session = new Session(
      scenario(
        { kind: 'trips', flows: [{ ...flat, tripsPerDay: 20 }], maxAgents: 5 },
        [homes, shops],
        { startTimeS: 0 },
      ),
    );
    let most = 0;
    for (let t = 0; t < 3000; t++) {
      session.step();
      most = Math.max(most, session.sim.agentCount);
    }
    expect(most).toBe(5);
    expect(session.demand!.waiting).toBeGreaterThan(0);
    const departed = session.demand!.trips.filter((trip) => trip.departTick >= 0);
    const order = departed.map((trip) => trip.dueTick);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('warms up through the game hour before the start, so the town is busy at 7:00', () => {
    const session = new Session(
      scenario({ kind: 'trips', flows: [{ ...flat, tripsPerDay: 10 }] }, [homes, shops]),
    );
    // An hour of game clock at 15×: 240 s, 2,400 ticks.
    expect(session.warmupTicks).toBe(2400);
    expect(session.sim.currentTick).toBe(2400);
    expect(session.clockS).toBe(h(7));
    expect(session.demand!.trips.length).toBeGreaterThan(0);
    expect(session.sim.agentCount).toBeGreaterThan(0);
  });

  it('drives along the same road to a destination just ahead, and round the block to one behind', () => {
    // Two small zones on road h1_0's south side: west (x = 150) and east (x = 250).
    const small = (zid: string, x: number, landUse: Zone['landUse']): Zone => ({
      ...zone(zid, 1, 0, 'top', landUse, { population: 1, jobs: 1 }),
      polygon: [
        [x - 30, 310],
        [x + 30, 310],
        [x + 30, 370],
        [x - 30, 370],
      ],
    });
    const west = small('west', 150, 'residential');
    const east = small('east', 250, 'commercial');
    // Two-way, each way is a short hop: east on the eastbound side, west on the westbound.
    const twoWay = new Simulation(buildLaneGraph(town([west, east])), 1, 0);
    expect(twoWay.depart(0, 1, 0)).toBeGreaterThanOrEqual(0);
    expect(twoWay.routeOf(0)).toEqual(['h1_0/f']);
    expect(twoWay.depart(1, 0, 1)).toBeGreaterThanOrEqual(0);
    expect(twoWay.routeOf(1)).toEqual(['h1_0/b']);
    // Made one-way eastbound, the way back to the west zone goes round the block.
    const oneWay = new Simulation(buildLaneGraph(town([west, east], { oneWay: ['h1_0'] })), 1, 0);
    expect(oneWay.depart(1, 0, 1)).toBeGreaterThanOrEqual(0);
    const round = oneWay.routeOf(0);
    expect(round.length).toBeGreaterThan(2);
    expect([round[0], round.at(-1)]).toEqual(['h1_0/f', 'h1_0/f']);
    for (let t = 0; t < 1500; t++) oneWay.step();
    expect(oneWay.takeTripOutcomes()).toEqual([
      { trip: 1, tick: expect.any(Number), arrived: true, towed: false },
    ]);
  });

  it('cancels a trip when no road joins its two ends', () => {
    // A zone beside a road of its own, off east of the grid.
    const isle = zone('isle', 0, 4, 'top', 'residential', { population: 100 });
    const graph = buildLaneGraph(town([isle, shops], { island: true }));
    const sim = new Simulation(graph, 1, 0);
    expect(graph.lanes[sim.accessOf(0)!.lanes[0]!]!.id).toMatch(/^island\//);
    expect(sim.depart(0, 1, 0)).toBe(DEPART_IMPOSSIBLE);
  });

  it('re-plans to a destination whose road an edit moved, and cancels trips on deleted lanes', () => {
    const session = new Session(
      scenario({ kind: 'trips', flows: [{ ...flat, tripsPerDay: 3 }] }, [homes, shops], {
        startTimeS: 0,
      }),
    );
    for (let t = 0; t < 1200; t++) session.step();
    const onRoad = session.demand!.trips.filter((trip) => trip.status === 'driving').length;
    expect(onRoad).toBeGreaterThan(0);
    // The shops' road goes: their access moves to the next nearest road.
    const outcome = session.edit([{ op: 'removeRoad', roadId: 'h2_2' }]);
    const cancelled = session.demand!.trips.filter((trip) => trip.status === 'cancelled').length;
    expect(cancelled).toBe(outcome.removedAgents);
    const access = session.sim.accessOf(1)!;
    expect(
      access.lanes.every((lane) => !session.laneGraph.lanes[lane]!.id.startsWith('h2_2')),
    ).toBe(true);
    const arrivedBefore = session.demand!.trips.filter((trip) => trip.status === 'arrived').length;
    for (let t = 0; t < 3000; t++) session.step();
    const arrived = session.demand!.trips.filter((trip) => trip.status === 'arrived').length;
    expect(arrived).toBeGreaterThan(arrivedBefore + 5);
  });

  it('runs the same twice from the same seed', () => {
    const run = () => {
      const session = new Session(
        scenario({ kind: 'trips', flows: [{ ...flat, tripsPerDay: 3, returnAfterS: 20 }] }, [
          homes,
          shops,
        ]),
      );
      for (let t = 0; t < 2000; t++) session.step();
      return { hash: session.sim.stateHash(), trips: session.demand!.trips };
    };
    expect(run()).toEqual(run());
  });
});

describe('the default weekday demand (ON-weekday-v1)', () => {
  it('is valid trip demand, with a sourced note for every flow, and a fresh copy each time', () => {
    const demand = onWeekdayDemand();
    // Exactly what the contract makes of it, with nothing stripped or defaulted.
    expect(TripsDemandSchema.parse(demand)).toEqual(demand);
    expect(onWeekdayDemand()).not.toBe(demand);
    expect(onWeekdayDemand().flows[0]!.profile).not.toBe(demand.flows[0]!.profile);
    demand.flows.forEach((_, k) => {
      expect(notes.some((note) => note.item.startsWith(`flows[${k}]`))).toBe(true);
    });
    notes.forEach((note) => expect(note.url).toMatch(/^https:\/\//));
  });

  it('gives the decided morning mix: about 60% commute, 20% school and 20% errands', () => {
    // Trips a resident due 7:00–9:30; round trips count twice.
    const share = (flow: TripFlow, from: number, to: number) => {
      let part = 0;
      let whole = 0;
      for (let t = 0; t < DAY_S; t += 30) {
        const rate = profileRate(flow.profile, t);
        whole += rate;
        if (t >= from && t < to) part += rate;
      }
      return part / whole;
    };
    const due = new Map<string, number>();
    for (const flow of onWeekdayDemand().flows) {
      if (!flow.from.landUses.includes('residential')) continue;
      const trips =
        flow.tripsPerDay * share(flow, h(7), h(9.5)) * (flow.returnAfterS === undefined ? 1 : 2);
      due.set(flow.purpose, (due.get(flow.purpose) ?? 0) + trips);
    }
    const total = [...due.values()].reduce((sum, x) => sum + x, 0);
    expect(due.get('commute')! / total).toBeCloseTo(0.6, 1);
    expect(due.get('school')! / total).toBeCloseTo(0.2, 1);
    expect(due.get('errand')! / total).toBeCloseTo(0.2, 1);
  });
});
