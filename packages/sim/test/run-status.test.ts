import {
  ChaosType,
  FromWorkerMessageSchema,
  PROTOCOL_VERSION,
  type Edit,
  type FromWorkerMessage,
  type Goal,
  type NetworkNode,
  type NetworkRoad,
  type NetworkSignalPlan,
  type RoadNetwork,
  type Scenario,
} from '@gridlock/contracts';
import { ON_V1, type RuleParams } from '@gridlock/rules';
import { describe, expect, it } from 'vitest';
import type { TripRecord } from '../src/demand';
import { SimDriver } from '../src/driver';
import { g1TownScenario } from '../src/g1-town';
import { buildLaneGraph } from '../src/network-graph';
import {
  Ledger,
  METER_DRAIN_S,
  METER_FILL_S,
  METER_MIN_CARS,
  METER_STEADY_SHARE,
  canonical,
  goalProgress,
  meterAfter,
  redCost,
  tripFigures,
  type RunFigures,
} from '../src/run-status';
import { Session, replay } from '../src/session';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid, spikeGridScenario } from '../src/spike-grid';

// Where a run stands (A28, contract C15): the gridlock meter, the goals, the
// money, and how a run ends.

describe('the gridlock meter', () => {
  it('holds steady at the steady share, fills above it and drains below', () => {
    expect(meterAfter(0.5, METER_STEADY_SHARE * 200, 200)).toBe(0.5);
    expect(meterAfter(0.5, 60, 200)).toBeGreaterThan(0.5);
    expect(meterAfter(0.5, 4, 200)).toBeLessThan(0.5);
  });

  it('fills from empty in the fill time with every car stuck, and drains in the drain time with none', () => {
    let meter = 0;
    for (let s = 0; s < METER_FILL_S - 1; s++) meter = meterAfter(meter, 200, 200);
    expect(meter).toBeLessThan(1);
    meter = meterAfter(meterAfter(meter, 200, 200), 200, 200);
    expect(meter).toBe(1);
    for (let s = 0; s < METER_DRAIN_S - 1; s++) meter = meterAfter(meter, 0, 200);
    expect(meter).toBeGreaterThan(0);
    expect(meterAfter(meterAfter(meterAfter(meter, 0, 200), 0, 200), 0, 200)).toBe(0);
  });

  it('is never shown full before it is', () => {
    const session = new Session(level());
    session.gridlock = 0.9996;
    expect(session.status().gridlock).toBe(0.999);
    session.gridlock = 0.4996;
    expect(session.status().gridlock).toBe(0.5);
    session.gridlock = 1;
    expect(session.status().gridlock).toBe(1);
  });

  it('takes a few stuck cars on a quiet road for no gridlock', () => {
    // Three of three cars stuck at night: a share of the minimum, not 100%.
    expect(3 / METER_MIN_CARS).toBeLessThan(METER_STEADY_SHARE);
    expect(meterAfter(0.5, 3, 3)).toBeLessThan(0.5);
  });

  it('counts a car as stuck once it has barely moved for a couple of minutes', () => {
    const graph = buildSpikeGrid();
    const road = graph.lanes.find((lane) => lane.roadId && lane.successorIds.length > 0)!;
    const sim = new Simulation(graph, 7, 0);
    // A car that only creeps, and one held up behind it.
    sim.addAgent(road.id, 60, { v: 0, desired: 0.001 });
    sim.addAgent(road.id, 50, { v: 0 });
    // A minute stopped, as at a long red, is not stuck.
    for (let t = 0; t < 600; t++) sim.step();
    expect(sim.stuckCount).toBe(0);
    for (let t = 0; t < 900; t++) sim.step();
    expect(sim.stuckCount).toBe(2);
  });

  it('leaves a broken-down car out of the stuck count', () => {
    const graph = buildSpikeGrid();
    const road = graph.lanes.find((lane) => lane.roadId && lane.successorIds.length > 0)!;
    // A slow clock keeps the broken-down car on the road long enough to tell
    // (a tow truck takes it two game minutes after it gets there).
    const sim = new Simulation(graph, 7, 0, {
      chaos: { share: 1, weights: [0, 0, 0, 0, 0, 0, 1] },
      clockScale: 0.5,
    });
    const broken = sim.addAgent(road.id, 60, { v: 0, breaksDownAt: 1 });
    const behind = sim.addAgent(road.id, 50, { v: 0, chaos: ChaosType.none });
    for (let t = 0; t < 1500; t++) sim.step();
    // Both have stood still for two and a half minutes. The car held up
    // behind counts; the broken-down one doesn't, and nor does the tow truck
    // (A19), wherever it is.
    const ids = Array.from(sim.agents.id);
    expect(ids).toContain(broken);
    expect(ids).toContain(behind);
    expect(sim.stuckCount).toBe(1);
  });
});

const trip = (record: Partial<TripRecord>): TripRecord => ({
  purpose: 'commute',
  from: 'a',
  to: 'b',
  back: false,
  driver: 0,
  dueTick: 0,
  departTick: 100,
  endTick: -1,
  freeFlowS: 60,
  status: 'driving',
  ...record,
});

describe('what a signal costs a car alone on the roads', () => {
  const green = (time: number) => ({ green: true, time });
  const red = (time: number) => ({ green: false, time });

  it('meets one red in proportion to its length, and waits out half of it', () => {
    // 30 s green, 30 s red: half the arrivals wait, 15 s on average.
    expect(redCost([green(30), red(30)])).toEqual({ share: 0.5, wait: 7.5 });
  });

  it('costs less when the same red comes in two stretches', () => {
    const together = redCost([green(20), green(20), red(20), red(20)]);
    const split = redCost([green(20), red(20), green(20), red(20)]);
    expect(together).toEqual({ share: 0.5, wait: 10 });
    expect(split).toEqual({ share: 0.5, wait: 5 });
  });

  it('takes a red that runs round the end of the cycle as one stretch', () => {
    expect(redCost([red(10), green(40), red(10)])).toEqual(redCost([green(40), red(20)]));
    expect(redCost([red(10), green(40), red(10)]).wait).toBe(400 / 120);
  });

  it('costs nothing when always green, and half the cycle when never', () => {
    expect(redCost([green(30), green(4)])).toEqual({ share: 0, wait: 0 });
    expect(redCost([red(30), red(30)])).toEqual({ share: 1, wait: 30 });
    expect(redCost([])).toEqual({ share: 0, wait: 0 });
  });
});

describe('a lone car’s time through a signal', () => {
  // A cross of 200 m roads at 50 km/h: node c in the middle, a road to each of
  // n, e, s and w. `rw/b0>re/f0` is the way straight through from the west;
  // `rw/b0>rs/f0` is its right turn.
  const cross = (centre: Partial<NetworkNode>): RoadNetwork => ({
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [
      { id: 'c', position: [0, 0], control: 'none', ...centre },
      { id: 'n', position: [0, -200], control: 'none' },
      { id: 'e', position: [200, 0], control: 'none' },
      { id: 's', position: [0, 200], control: 'none' },
      { id: 'w', position: [-200, 0], control: 'none' },
    ],
    roads: ['n', 'e', 's', 'w'].map((to): NetworkRoad => ({
      id: `r${to}`,
      class: 'local',
      speedLimitKmh: 50,
      fromNodeId: 'c',
      toNodeId: to,
      laneWidthM: 3.5,
      forward: [{}],
      backward: [{}],
    })),
    zones: [],
  });
  const all = (fromRoadId: string) => ({
    fromRoadId,
    movements: ['through' as const, 'left' as const, 'right' as const],
  });
  /** Phases in turn, each a green for some roads, then 3 s of amber and 2 s of all-red. */
  const plan = (...phases: [roads: string[], greenS: number][]): NetworkSignalPlan => ({
    offsetS: 0,
    phases: phases.map(([roads, greenS]) => ({
      green: roads.map(all),
      greenS,
      amberS: 3,
      allRedS: 2,
    })),
  });
  const EW = ['rw', 're'];
  const NS = ['rn', 'rs'];
  /** The lone car's time over a connector, with the junction as given. */
  const time = (centre: Partial<NetworkNode>, connector: string, rules: RuleParams = ON_V1) => {
    const graph = buildLaneGraph(cross(centre));
    const sim = new Simulation(graph, 1, 0, { rules });
    return sim.laneEmptyRoadS(graph.lanes.findIndex((lane) => lane.id === connector));
  };
  const signal = (signalPlan: NetworkSignalPlan) => ({ control: 'signal' as const, signalPlan });
  const through = 'rw/b0>re/f0';
  const right = 'rw/b0>rs/f0';
  /** What a full stop costs over slowing for the movement: an all-way stop against no control. */
  const stop = (connector: string) =>
    time({ control: 'all_way_stop' }, connector) - time({}, connector);
  /** What the signal costs over no control. */
  const cost = (signalPlan: NetworkSignalPlan, connector: string, rules?: RuleParams) =>
    time(signal(signalPlan), connector, rules) - time({}, connector);

  // Both cycles are 80 s with east–west red for 50 of them: once, or as two reds of 25.
  const once = plan([EW, 30], [NS, 40]);
  const twice = plan([EW, 15], [NS, 15], [EW, 15], [NS, 15]);

  it('waits out half of one red, in seconds, and stops as often as it meets it', () => {
    expect(stop(through)).toBeGreaterThan(1);
    // Red for 50 s of 80: met 5 times in 8, and 50² / (2 × 80) s of waiting on average.
    expect(cost(once, through)).toBeCloseTo(15.625 + (50 / 80) * stop(through), 6);
  });

  it('waits less when the same red comes as two', () => {
    expect(cost(twice, through)).toBeCloseTo(7.8125 + (50 / 80) * stop(through), 6);
    expect(cost(once, through) - cost(twice, through)).toBeCloseTo(7.8125, 6);
  });

  it('stays green through the change into a phase that keeps it green', () => {
    // West is green for 20 s with east, through the change, and 10 s more on
    // its own: 35 s of 80. East is green for the first 20 s only.
    const lead = plan([EW, 20], [['rw'], 10], [NS, 35]);
    expect(cost(lead, through)).toBeCloseTo((45 * 45) / 160 + (45 / 80) * stop(through), 6);
    expect(cost(lead, 're/b0>rw/f0')).toBeCloseTo(
      (60 * 60) / 160 + (60 / 80) * stop('re/b0>rw/f0'),
      6,
    );
  });

  it('turns right on red after its stop, with no red to wait out', () => {
    expect(cost(once, right)).toBeCloseTo((50 / 80) * stop(right), 6);
    // A red twice as long, met as often, costs the right turn nothing more.
    const long = plan([EW, 60], [NS, 90]);
    expect(cost(long, right)).toBeCloseTo(cost(once, right), 6);
    expect(cost(long, through) - cost(once, through)).toBeCloseTo(15.625, 6);
    // Where the rules ban it, the right turn waits like any other.
    const banned: RuleParams = {
      ...ON_V1,
      intersections: { ...ON_V1.intersections, rightOnRed: 'banned' },
    };
    expect(cost(once, right, banned)).toBeCloseTo(15.625 + (50 / 80) * stop(right), 6);
  });
});

describe('the trips the trip goals count', () => {
  const start = 1000;
  const now = 5000;

  it('counts trips that arrived after the run started, with their driving time', () => {
    const arrived = trip({ status: 'arrived', departTick: 900, endTick: 1800 });
    const early = trip({ status: 'arrived', departTick: 100, endTick: 900 });
    expect(tripFigures([arrived, early], start, now)).toEqual({
      count: 1,
      driveS: 90,
      emptyRoadS: 60,
    });
  });

  it('counts a car still driving once it is running late, with its time so far', () => {
    const late = trip({ departTick: 4000 }); // 100 s out on a 60 s trip
    const onTime = trip({ departTick: 4700 }); // 30 s out
    const waiting = trip({ status: 'waiting', departTick: -1 });
    expect(tripFigures([late, onTime, waiting], start, now)).toEqual({
      count: 1,
      driveS: 100,
      emptyRoadS: 60,
    });
  });

  it('counts a trip an edit cancelled as it stood, but not one lost to a crash or a breakdown', () => {
    const removedLate = trip({ status: 'cancelled', departTick: 2000, endTick: 3500 });
    const removedOnTime = trip({ status: 'cancelled', departTick: 2000, endTick: 2300 });
    const towed = trip({ status: 'cancelled', departTick: 2000, endTick: 3500, towed: true });
    const neverLeft = trip({ status: 'cancelled', departTick: -1, endTick: 3000 });
    expect(tripFigures([removedLate, removedOnTime, towed, neverLeft], start, now)).toEqual({
      count: 1,
      driveS: 150,
      emptyRoadS: 60,
    });
  });
});

describe('judging a goal', () => {
  const figures: RunFigures = {
    trips: { count: 10, driveS: 1500.04, emptyRoadS: 1000 },
    peakGridlock: 0.4996,
    spent: 250_000,
    crashes: 0,
  };
  const goal = (kind: Goal['kind'], target?: number): Goal =>
    ({ id: 'g', labelKey: 'goal.g', kind, ...(target === undefined ? {} : { target }) }) as Goal;

  it('compares trips with empty roads as a share, to three decimals', () => {
    // 1,500.04 s over 1,000 s of empty road: traffic adds 0.50004, shown and judged as 0.5.
    expect(goalProgress(goal('max_trip_delay_share', 0.5), figures)).toEqual({
      id: 'g',
      value: 0.5,
      met: true,
    });
    expect(goalProgress(goal('max_trip_delay_share', 0.49), figures).met).toBe(false);
    expect(goalProgress(goal('max_average_trip_time_s', 150), figures)).toEqual({
      id: 'g',
      value: 150,
      met: true,
    });
  });

  it('has no trip figure, and no star for it, until a trip counts', () => {
    const none = { ...figures, trips: { count: 0, driveS: 0, emptyRoadS: 0 } };
    expect(goalProgress(goal('max_trip_delay_share', 0.5), none)).toEqual({ id: 'g', met: false });
    expect(goalProgress(goal('max_average_trip_time_s', 150), none)).toEqual({
      id: 'g',
      met: false,
    });
  });

  it('judges the meter’s peak, the money spent and crashes', () => {
    expect(goalProgress(goal('max_gridlock', 0.5), figures)).toEqual({
      id: 'g',
      value: 0.5,
      met: true,
    });
    expect(goalProgress(goal('max_gridlock', 0.4), figures).met).toBe(false);
    expect(goalProgress(goal('max_spend', 250_000), figures)).toEqual({
      id: 'g',
      value: 250_000,
      met: true,
    });
    expect(goalProgress(goal('max_spend', 249_999), figures).met).toBe(false);
    expect(goalProgress(goal('no_crashes'), figures)).toEqual({ id: 'g', value: 0, met: true });
    expect(goalProgress(goal('no_crashes'), { ...figures, crashes: 2 })).toEqual({
      id: 'g',
      value: 2,
      met: false,
    });
    // Nothing answers calls yet (A19), so nothing was answered late.
    expect(goalProgress(goal('max_emergency_response_s', 360), figures)).toEqual({
      id: 'g',
      met: true,
    });
  });
});

describe('the ledger: exact undo and redo', () => {
  const slow = (roadId: string, speedLimitKmh: number): Edit[] => [
    { op: 'updateRoad', roadId, speedLimitKmh },
  ];
  const a = slow('r1', 40);
  const undoA = slow('r1', 50);
  const b = slow('r2', 30);
  const undoB = slow('r2', 50);

  it('gives back exactly what the batch before cost, and charges it again on redo', () => {
    const ledger = new Ledger();
    expect(ledger.cost(a, 100)).toBe(100);
    ledger.record(a, undoA, 100);
    expect(ledger.spent).toBe(100);
    // The table would refund 25; an undo refunds it all.
    expect(ledger.cost(undoA, -25)).toBe(-100);
    ledger.record(undoA, a, -100);
    expect(ledger.spent).toBe(0);
    // The table would now charge 999; a redo charges what it cost before.
    expect(ledger.cost(a, 999)).toBe(100);
    ledger.record(a, undoA, 100);
    expect(ledger.spent).toBe(100);
  });

  it('undoes and redoes several batches in turn', () => {
    const ledger = new Ledger();
    ledger.record(a, undoA, 100);
    ledger.record(b, undoB, 40);
    for (const [batch, back, cost] of [
      [undoB, b, -40],
      [undoA, a, -100],
      [a, undoA, 100],
      [b, undoB, 40],
    ] as const) {
      expect(ledger.cost(batch, 7)).toBe(cost);
      ledger.record(batch, back, cost);
    }
    expect(ledger.spent).toBe(140);
  });

  it('ends the chain at any other edit', () => {
    const ledger = new Ledger();
    ledger.record(a, undoA, 100);
    ledger.record(undoA, a, -100);
    const other = slow('r3', 40);
    ledger.record(other, slow('r3', 50), 10);
    // `a` is no longer a redo: it is priced like any edit.
    expect(ledger.cost(a, 999)).toBe(999);
    // And undoing `a` again isn't an undo of the batch before (that is `other`).
    expect(ledger.cost(undoA, -25)).toBe(-25);
  });

  it('matches batches whatever order their keys come in, and prices a free undo at zero', () => {
    expect(canonical([{ op: 'x', b: 1, a: { d: 2, c: 3 } }])).toBe(
      canonical([{ a: { c: 3, d: 2 }, b: 1, op: 'x' }]),
    );
    const ledger = new Ledger();
    ledger.record(a, undoA, 0);
    const reordered = [{ speedLimitKmh: 50, roadId: 'r1', op: 'updateRoad' }] as Edit[];
    expect(Object.is(ledger.cost(reordered, -3), 0)).toBe(true);
  });

  it('tells apart batches JSON would take for the same: a key set to undefined, and -0', () => {
    expect(canonical({ a: 1, b: undefined })).not.toBe(canonical({ a: 1 }));
    expect(canonical([-0])).not.toBe(canonical([0]));
    expect(canonical([undefined])).not.toBe(canonical([null]));
    expect(canonical({ s: 'a"b', n: 1.5, t: true, z: null })).toBe(
      '{"n":1.5,"s":"a\\"b","t":true,"z":null}',
    );
    // The undo of `a` with one more key, left undefined: not an undo, priced by the table.
    const ledger = new Ledger();
    ledger.record(a, undoA, 100);
    const lookalike: Edit[] = [
      { op: 'updateRoad', roadId: 'r1', speedLimitKmh: 50, truckBan: undefined },
    ];
    expect(ledger.cost(lookalike, 7)).toBe(7);
    expect(ledger.cost(undoA, 7)).toBe(-100);
  });

  it('undoes exactly however far back: a batch 600 edits ago gives back all it cost', () => {
    const ledger = new Ledger();
    ledger.record(a, undoA, 100);
    const later = Array.from({ length: 600 }, (_, k) => ({
      edits: slow(`later-${k}`, 40),
      inverse: slow(`later-${k}`, 50),
    }));
    for (const batch of later) ledger.record(batch.edits, batch.inverse, 10);
    expect(ledger.spent).toBe(6100);
    for (const batch of later.toReversed()) {
      expect(ledger.cost(batch.inverse, -2)).toBe(-10);
      ledger.record(batch.inverse, batch.edits, -10);
    }
    // The first batch is still the batch before: an undo of it is exact.
    expect(ledger.cost(undoA, -25)).toBe(-100);
    ledger.record(undoA, a, -100);
    expect(ledger.spent).toBe(0);
  });

  it('charges the same again when the batches still done are played back on a new ledger', () => {
    // What a level's save does: it keeps the batches still done (an exact
    // undo takes the last one away) and plays them back, at the table's
    // prices, on the level as shipped. A long, seeded mix of new edits, undos
    // and redos must end with the same money either way.
    let seed = 20261112;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const price = (edits: readonly Edit[]) => 10 + (canonical(edits).length % 7);
    const ledger = new Ledger();
    const kept: { edits: Edit[]; inverse: Edit[] }[] = [];
    const undone: { edits: Edit[]; inverse: Edit[] }[] = [];
    let fresh = 0;
    for (let step = 0; step < 3000; step++) {
      const roll = random();
      const last = kept.at(-1);
      if (roll < 0.35 && last) {
        // Undo: the inverse of the batch before. The table would refund a quarter.
        const cost = ledger.cost(last.inverse, -price(last.edits) / 4);
        ledger.record(last.inverse, last.edits, cost);
        undone.push(kept.pop()!);
      } else if (roll < 0.5 && undone.length > 0) {
        const again = undone.pop()!;
        ledger.record(again.edits, again.inverse, ledger.cost(again.edits, price(again.edits)));
        kept.push(again);
      } else {
        const batch = { edits: slow(`road-${fresh}`, 40), inverse: slow(`road-${fresh++}`, 50) };
        ledger.record(batch.edits, batch.inverse, ledger.cost(batch.edits, price(batch.edits)));
        kept.push(batch);
        undone.length = 0;
      }
    }
    expect(kept.length).toBeGreaterThan(500);
    const replayed = new Ledger();
    for (const batch of kept) {
      replayed.record(batch.edits, batch.inverse, replayed.cost(batch.edits, price(batch.edits)));
    }
    expect(replayed.spent).toBe(ledger.spent);
  });
});

const goals: Goal[] = [
  { id: 'thrift', kind: 'max_spend', target: 150_000, labelKey: 'goal.thrift' },
  { id: 'calm', kind: 'max_gridlock', target: 0.5, labelKey: 'goal.calm' },
  { id: 'safe', kind: 'no_crashes', labelKey: 'goal.safe' },
];

/** The spike grid as a 30-second level with $400,000 to spend. */
function level(extra: Partial<Scenario> = {}): Scenario {
  return {
    ...spikeGridScenario({ agents: 60 }),
    mode: 'campaign',
    durationS: 30,
    budget: 400_000,
    goals,
    ...extra,
  };
}

const roundabout: Edit[] = [{ op: 'setControl', nodeId: 'n3_3', control: 'roundabout' }];
const widen: Edit[] = [{ op: 'setLanes', roadId: 'r40', direction: 'forward', lanes: [{}, {}] }];

describe('money', () => {
  it('refuses an edit the player can’t afford, and still quotes it', () => {
    const session = new Session(level());
    const price = session.quote(roundabout);
    expect(price).toBeGreaterThan(400_000);
    const control = () => session.network!.nodes.find((node) => node.id === 'n3_3')!.control;
    expect(() => session.edit(structuredClone(roundabout))).toThrow(
      expect.objectContaining({ reason: 'over_budget', editIndex: 0 }),
    );
    expect(control()).toBe('signal');
    expect(session.status()).toMatchObject({ money: 400_000, spent: 0 });
    expect(session.log).toHaveLength(0);
  });

  it('takes the cost off the money, and gives it all back on undo', () => {
    const session = new Session(level());
    const built = session.edit(structuredClone(widen));
    expect(built.cost).toBeGreaterThan(0);
    expect(session.status()).toMatchObject({ money: 400_000 - built.cost, spent: built.cost });
    // Removing the lane any other way would refund a quarter.
    expect(session.quote(built.inverse)).toBe(-built.cost);
    const undone = session.edit(structuredClone(built.inverse));
    expect(undone.cost).toBe(-built.cost);
    expect(session.status()).toMatchObject({ money: 400_000, spent: 0 });
    // Redo costs the same again.
    expect(session.edit(structuredClone(undone.inverse)).cost).toBe(built.cost);
  });

  it('keeps the money spent, and the undo, through a rewind', () => {
    const session = new Session(level());
    const built = session.edit(structuredClone(widen));
    for (let t = 0; t < 50; t++) session.step();
    const again = session.restart();
    expect(again.sim.currentTick).toBe(0);
    expect(again.status()).toMatchObject({ money: 400_000 - built.cost, spent: built.cost });
    expect(again.edit(structuredClone(built.inverse)).cost).toBe(-built.cost);
    expect(again.status().spent).toBe(0);
  });

  it('has no money to run out of without a budget', () => {
    const { budget: _none, ...rest } = level();
    void _none;
    const session = new Session(rest);
    expect(() => session.edit(structuredClone(roundabout))).not.toThrow();
    const status = session.status();
    expect(status.money).toBeUndefined();
    expect(status.spent).toBeGreaterThan(400_000);
    // Spending went past the thrift goal's $150,000.
    expect(status.goals[0]).toEqual({ id: 'thrift', value: status.spent, met: false });
  });
});

const valid = (session: Session): boolean =>
  FromWorkerMessageSchema.safeParse({ type: 'runStatus', ...session.status() }).success;

describe('how a run ends', () => {
  it('finishes when the clock reaches the end, with a star for each goal met', () => {
    const session = new Session(level());
    for (let t = 0; t < 299; t++) session.step();
    expect(session.ended).toBeNull();
    expect(valid(session)).toBe(true);
    session.step();
    expect(session.ended).toEqual({ reason: 'finished', stars: 3 });
    expect(session.status().ended).toEqual({ reason: 'finished', stars: 3 });
    expect(valid(session)).toBe(true);
    // It is over: no more ticks, no more edits; quotes still answer.
    const hash = session.sim.stateHash();
    session.step();
    expect(session.sim.currentTick).toBe(300);
    expect(session.sim.stateHash()).toBe(hash);
    expect(() => session.edit(structuredClone(widen))).toThrow(
      expect.objectContaining({ reason: 'run_ended', editIndex: 0 }),
    );
    expect(session.quote(widen)).toBeGreaterThan(0);
    expect(session.status().spent).toBe(0);
  });

  it('ends at the first tick the clock reaches the end, not at the meter’s next second', () => {
    // 31 game seconds at 15 game seconds a second: the clock passes the end at tick 21.
    const session = new Session(level({ durationS: 31, clockScale: 15 }));
    for (let t = 0; t < 20; t++) session.step();
    expect(session.ended).toBeNull();
    session.step();
    expect(session.sim.currentTick).toBe(21);
    expect(session.ended).toEqual({ reason: 'finished', stars: 3 });
  });

  it('loses a star for a goal missed', () => {
    const session = new Session(level());
    const { cost } = session.edit([
      { op: 'setLanes', roadId: 'r40', direction: 'forward', lanes: [{}, {}] },
      { op: 'setLanes', roadId: 'r41', direction: 'forward', lanes: [{}, {}] },
    ]);
    expect(cost).toBeGreaterThan(150_000);
    while (!session.ended) session.step();
    expect(session.ended).toEqual({ reason: 'finished', stars: 2 });
    expect(session.status().goals.map((goal) => goal.met)).toEqual([false, true, true]);
    expect(valid(session)).toBe(true);
  });

  it('is lost when the gridlock meter fills, with no stars', () => {
    // A 3 × 3 grid of 60 m blocks with every road full: nobody can move.
    const jam = level({
      ...spikeGridScenario({
        agents: 300,
        params: { columns: 3, rows: 3, blockLengthM: 60 },
      }),
      mode: 'campaign',
      durationS: 3600,
      goals,
    });
    const session = new Session(jam);
    while (!session.ended && session.sim.currentTick < 6000) session.step();
    expect(session.ended).toEqual({ reason: 'gridlock', stars: 0 });
    expect(session.sim.currentTick).toBeLessThan(6000);
    const status = session.status();
    expect(status.gridlock).toBe(1);
    expect(status.goals.find((goal) => goal.id === 'calm')).toEqual({
      id: 'calm',
      value: 1,
      met: false,
    });
    expect(valid(session)).toBe(true);
    // A replay of the same run ends at the same tick, the same way.
    const again = replay(jam, [], 6000);
    expect(again.sim.currentTick).toBe(session.sim.currentTick);
    expect(again.ended).toEqual(session.ended);
    expect(again.sim.stateHash()).toBe(session.sim.stateHash());
  });

  it('never ends a Casual run: the meter and the goals only show', () => {
    const jam = level({
      ...spikeGridScenario({
        agents: 300,
        params: { columns: 3, rows: 3, blockLengthM: 60 },
      }),
      mode: 'casual',
      durationS: 30,
      goals,
    });
    const session = new Session(jam);
    for (let t = 0; t < 4000; t++) session.step();
    expect(session.ended).toBeNull();
    expect(session.sim.currentTick).toBe(4000);
    expect(session.status().gridlock).toBe(1);
    expect(valid(session)).toBe(true);
  });

  it('measures nothing during the warm-up, and judges trips against a fair empty-road time', () => {
    const session = new Session({ ...g1TownScenario({ busyness: 0.5 }), mode: 'campaign' });
    expect(session.sim.currentTick).toBe(session.warmupTicks);
    expect(session.gridlock).toBe(0);
    while (!session.ended) session.step();
    expect(session.ended).toEqual({ reason: 'finished', stars: 0 });
    // On a near-empty town, trips take about their empty-road time: the
    // estimate allows for stops, turns and signal waits (time at the speed
    // limits alone would be off by a third or more).
    const done = session.demand!.trips.filter((t) => t.status === 'arrived');
    expect(done.length).toBeGreaterThan(30);
    const drive = done.reduce((sum, t) => sum + (t.endTick - t.departTick) / 10, 0);
    const empty = done.reduce((sum, t) => sum + t.freeFlowS, 0);
    expect(drive / empty).toBeGreaterThan(0.9);
    expect(drive / empty).toBeLessThan(1.1);
    expect(session.peakGridlock).toBe(0);
  });
});

function harness() {
  const messages: FromWorkerMessage[] = [];
  let clock = 0;
  const driver = new SimDriver({
    post: (message) => messages.push(message),
    now: () => clock,
  });
  return {
    driver,
    messages,
    advance(ms: number) {
      clock += ms;
      driver.pump();
    },
    ofType<T extends FromWorkerMessage['type']>(type: T) {
      return messages.filter((m): m is Extract<FromWorkerMessage, { type: T }> => m.type === type);
    },
  };
}

describe('the worker’s run status', () => {
  it('follows every ready, comes at least every 10 ticks, and follows every map change', () => {
    const h = harness();
    h.driver.handle({ type: 'load', protocol: PROTOCOL_VERSION, scenario: level() });
    expect(h.messages.map((m) => m.type)).toEqual([
      'loadProgress',
      'loadProgress',
      'ready',
      'frame',
      'runStatus',
    ]);
    expect(h.ofType('runStatus')[0]).toEqual({
      type: 'runStatus',
      tick: 0,
      gridlock: 0,
      money: 400_000,
      spent: 0,
      goals: [
        { id: 'thrift', value: 0, met: true },
        { id: 'calm', value: 0, met: true },
        { id: 'safe', value: 0, met: true },
      ],
    });
    // One long step still says where the run stands every 10 ticks.
    h.driver.handle({ type: 'step', ticks: 25 });
    expect(h.ofType('runStatus').map((m) => m.tick)).toEqual([0, 10, 20]);
    const before = h.messages.length;
    h.driver.handle({ type: 'edit', requestId: 'e1', edits: widen });
    expect(h.messages.slice(before).map((m) => m.type)).toEqual([
      'mapChanged',
      'runStatus',
      'frame',
    ]);
    const { cost, inverse } = h.ofType('mapChanged')[0]!;
    expect(h.ofType('runStatus').at(-1)).toMatchObject({
      tick: 25,
      money: 400_000 - cost,
      spent: cost,
    });
    // The undo the app sends back, through the message schema, refunds it all.
    h.driver.handle({ type: 'edit', requestId: 'e2', edits: inverse });
    expect(h.ofType('mapChanged')[1]!.cost).toBe(-cost);
    expect(h.ofType('runStatus').at(-1)).toMatchObject({ money: 400_000, spent: 0 });
    for (const message of h.messages) {
      expect(FromWorkerMessageSchema.safeParse(message).success, message.type).toBe(true);
    }
  });

  it('comes every 10 ticks when the clock runs several ticks at a time', () => {
    const h = harness();
    h.driver.handle({ type: 'load', protocol: PROTOCOL_VERSION, scenario: level() });
    h.driver.handle({ type: 'setSpeed', speed: 4 });
    h.advance(0);
    // A quarter of a second at 4×: 8 ticks in one go, twice.
    h.advance(250);
    h.advance(250);
    expect(h.ofType('frame').map((m) => m.tick)).toEqual([0, 8, 16]);
    expect(h.ofType('runStatus').map((m) => m.tick)).toEqual([0, 10]);
    for (let k = 0; k < 3; k++) h.advance(250);
    expect(h.ofType('runStatus').map((m) => m.tick)).toEqual([0, 10, 20, 30, 40]);
  });

  it('says once that the run has ended, then stands still until a rewind', () => {
    const h = harness();
    h.driver.handle({ type: 'load', protocol: PROTOCOL_VERSION, scenario: level() });
    h.driver.handle({ type: 'edit', requestId: 'e1', edits: widen });
    const { cost } = h.ofType('mapChanged')[0]!;
    h.driver.handle({ type: 'setSpeed', speed: 4 });
    h.advance(0);
    for (let k = 0; k < 600 && !h.ofType('runStatus').at(-1)!.ended; k++) h.advance(16);
    const last = h.ofType('runStatus').at(-1)!;
    expect(last.tick).toBe(300);
    expect(last.ended).toEqual({ reason: 'finished', stars: 3 });
    expect(h.ofType('runStatus').filter((m) => m.ended)).toHaveLength(1);
    // Nothing more runs: not by the clock, not by a step. A change of speed does nothing.
    const sent = () => h.messages.filter((m) => m.type !== 'stats').length;
    const count = sent();
    for (let k = 0; k < 20; k++) h.advance(16);
    h.driver.handle({ type: 'step', ticks: 10 });
    h.driver.handle({ type: 'setSpeed', speed: 0 });
    expect(sent()).toBe(count);
    // An edit is refused; a quote and an inspect still answer.
    h.driver.handle({ type: 'edit', requestId: 'e2', edits: widen });
    expect(h.ofType('editRejected').at(-1)).toMatchObject({
      requestId: 'e2',
      reason: 'run_ended',
      editIndex: 0,
    });
    h.driver.handle({ type: 'quote', requestId: 'q1', edits: roundabout });
    expect(h.ofType('quoted').at(-1)!.cost).toBeGreaterThan(400_000);
    h.driver.handle({ type: 'inspect', requestId: 'i1', target: { kind: 'node', nodeId: 'n3_3' } });
    expect(h.ofType('inspected').at(-1)!.result.kind).toBe('node');
    // A rewind starts the run again on the edited map, with the money still spent.
    h.driver.handle({ type: 'rewind' });
    const fresh = h.ofType('runStatus').at(-1)!;
    expect(fresh).toMatchObject({ tick: 0, money: 400_000 - cost, spent: cost });
    expect(fresh.ended).toBeUndefined();
    // The new run goes at the speed the old one had: the pause sent after its end was ignored.
    h.advance(0);
    h.advance(100);
    expect(h.ofType('frame').at(-1)!.tick).toBe(4);
    h.driver.handle({ type: 'step', ticks: 6 });
    expect(h.ofType('runStatus').at(-1)!.tick).toBe(10);
    for (const message of h.messages) {
      expect(FromWorkerMessageSchema.safeParse(message).success, message.type).toBe(true);
    }
  });

  it('refuses an edit over budget with its reason', () => {
    const h = harness();
    h.driver.handle({ type: 'load', protocol: PROTOCOL_VERSION, scenario: level() });
    h.driver.handle({ type: 'edit', requestId: 'e1', edits: roundabout });
    const refused = h.ofType('editRejected')[0]!;
    expect(refused).toMatchObject({ requestId: 'e1', reason: 'over_budget', editIndex: 0 });
    expect(FromWorkerMessageSchema.safeParse(refused).success).toBe(true);
    expect(h.ofType('mapChanged')).toHaveLength(0);
    // Nothing was spent, and no status follows a refusal.
    expect(h.ofType('runStatus')).toHaveLength(1);
  });
});
