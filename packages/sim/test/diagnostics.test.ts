import {
  AGENT_FRAME_STRIDE,
  AgentActivitySchema,
  AgentFlag,
  AgentReasonSchema,
  ChaosType,
  ChaosTypeNameSchema,
  FromWorkerMessageSchema,
  IncidentEventSchema,
  MAX_HINT_PINS,
  PROTOCOL_VERSION,
  type FromWorkerMessage,
  type NetworkNode,
  type NetworkRoad,
  type NetworkSignalPlan,
  type RoadNetwork,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  BUSY_QUEUED,
  CALM_QUEUED,
  HELD_ACTIVITY,
  Held,
  LONG_RED_WAIT_S,
  MAX_PINS,
  SPILL_TICKS,
  STARVED_TICKS,
  WASTED_RED_TICKS,
  isBusy,
  junctionCause,
  junctionScore,
  type ApproachStats,
} from '../src/diagnostics';
import { SimDriver, type DriverHost } from '../src/driver';
import { g1TownScenario } from '../src/g1-town';
import { crossingOf, placeOf } from '../src/network-edits';
import { buildLaneGraph } from '../src/network-graph';
import { causeOf } from '../src/safety';
import { Session } from '../src/session';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid, spikeGridScenario } from '../src/spike-grid';

// Junction diagnostics (A27): what the sim can say for certain about a stuck
// junction, and what tap-for-details says about a car.

const quiet: ApproachStats = {
  roadId: 'r',
  queued: 0,
  waitS: -1,
  redWaitS: -1,
  starvedTicks: 0,
  starvedBlocks: false,
  spillTicks: 0,
  spillFromNodeId: null,
  wastedRedTicks: 0,
};

describe('naming a cause', () => {
  it('names none for a junction that is merely busy', () => {
    expect(junctionCause([{ ...quiet, queued: 12, waitS: 70 }])).toBeNull();
    expect(junctionCause([])).toBeNull();
  });

  it('names starved left turns only when they held long enough and their queue blocks others', () => {
    const starved = { ...quiet, roadId: 'king', starvedTicks: STARVED_TICKS, starvedBlocks: true };
    expect(junctionCause([starved])).toEqual({ kind: 'leftTurnStarved', roadId: 'king' });
    expect(junctionCause([{ ...starved, starvedTicks: STARVED_TICKS - 1 }])).toBeNull();
    expect(junctionCause([{ ...starved, starvedBlocks: false }])).toBeNull();
  });

  it('names spillback only when the queue is known to come from another junction', () => {
    const spill = { ...quiet, spillTicks: SPILL_TICKS, spillFromNodeId: 'n8' };
    expect(junctionCause([spill])).toEqual({ kind: 'spillback', fromNodeId: 'n8' });
    expect(junctionCause([{ ...spill, spillFromNodeId: null }])).toBeNull();
    expect(junctionCause([{ ...spill, spillTicks: SPILL_TICKS - 1 }])).toBeNull();
  });

  it('names a long red only with idle red time and a long wait for the green, and rounds the wait', () => {
    const red = { ...quiet, roadId: 'elm', wastedRedTicks: WASTED_RED_TICKS, redWaitS: 61.4 };
    expect(junctionCause([red])).toEqual({ kind: 'longRed', roadId: 'elm', waitS: 61 });
    expect(junctionCause([{ ...red, redWaitS: LONG_RED_WAIT_S - 1 }])).toBeNull();
    expect(junctionCause([{ ...red, wastedRedTicks: WASTED_RED_TICKS - 1 }])).toBeNull();
    // A long wait that wasn't for the green (a slow crawl up the block) names nothing.
    expect(junctionCause([{ ...red, waitS: 90, redWaitS: -1 }])).toBeNull();
  });

  it('puts spillback first, then starved left turns, then a long red; the worst approach of a kind', () => {
    const spill = { ...quiet, spillTicks: SPILL_TICKS, spillFromNodeId: 'n8' };
    const starved = { ...quiet, roadId: 'king', starvedTicks: 200, starvedBlocks: true };
    const worse = { ...starved, roadId: 'queen', starvedTicks: 260 };
    const red = { ...quiet, roadId: 'elm', wastedRedTicks: 200, redWaitS: 50 };
    expect(junctionCause([red, starved, spill])?.kind).toBe('spillback');
    expect(junctionCause([red, starved, worse])).toEqual({
      kind: 'leftTurnStarved',
      roadId: 'queen',
    });
    expect(junctionCause([red])?.kind).toBe('longRed');
  });

  it('pins a busy junction, keeps the pin until it calms, and ranks by queue and wait', () => {
    const busy = [{ ...quiet, queued: BUSY_QUEUED }];
    const easing = [{ ...quiet, queued: CALM_QUEUED }];
    expect(isBusy(busy, false)).toBe(true);
    expect(isBusy(easing, false)).toBe(false);
    expect(isBusy(easing, true)).toBe(true);
    expect(isBusy([{ ...quiet, queued: CALM_QUEUED - 1 }], true)).toBe(false);
    expect(isBusy([{ ...quiet, waitS: 50 }], false)).toBe(true);
    expect(
      junctionScore([
        { ...quiet, queued: 4, waitS: 30 },
        { ...quiet, queued: 2 },
      ]),
    ).toBe(12);
    expect(MAX_PINS).toBe(MAX_HINT_PINS);
  });

  it('maps every hold to an activity and reason the contract knows', () => {
    expect(HELD_ACTIVITY).toHaveLength(Object.keys(Held).length);
    for (const [activity, reason] of HELD_ACTIVITY) {
      expect(AgentActivitySchema.safeParse(activity).success).toBe(true);
      expect(AgentReasonSchema.safeParse(reason).success).toBe(true);
    }
  });
});

// A cross: node c at the origin with roads 200 m north (rn), east (re), south
// (rs) and west (rw). Lanes into c are `rX/b0`; lanes out of it are `rX/f0`.
// With `leftBay`, the road from the west has a 30 m left-turn bay, `rw/bL`.
function cross(centre: Partial<NetworkNode>, leftBay = false): RoadNetwork {
  const road = (id: string, to: string): NetworkRoad => ({
    id,
    class: 'local',
    speedLimitKmh: 50,
    fromNodeId: 'c',
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward:
      leftBay && id === 'rw'
        ? [{ arrows: ['left'], bayLengthM: 30 }, { arrows: ['through', 'right'] }]
        : [{}],
  });
  const far = (id: string, x: number, y: number): NetworkNode => ({
    id,
    position: [x, y],
    control: 'none',
  });
  return {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [
      { id: 'c', position: [0, 0], control: 'none', ...centre },
      far('n', 0, -200),
      far('e', 200, 0),
      far('s', 0, 200),
      far('w', -200, 0),
    ],
    roads: [road('rn', 'n'), road('re', 'e'), road('rs', 's'), road('rw', 'w')],
    zones: [],
  };
}

const all = (fromRoadId: string) => ({
  fromRoadId,
  movements: ['through' as const, 'left' as const, 'right' as const],
});

function world(centre: Partial<NetworkNode>, leftBay = false) {
  const graph = buildLaneGraph(cross(centre, leftBay));
  const sim = new Simulation(graph, 1, 0);
  const index = (id: string) => graph.lanes.findIndex((lane) => lane.id === id);
  return {
    sim,
    graph,
    /** A car `before` metres short of the stop line on `lane`, heading across to `to`. */
    place(lane: string, before: number, to: string, v = 0): number {
      const s = sim.laneLengthM(index(lane)) - 1 - before;
      return sim.addAgent(lane, s, { v, nextId: `${lane}>${to}` });
    },
    /** A car in the through lane from the west, `before` metres short of the line at `v` m/s, heading for a left turn. */
    wantingLeft(before = 120, v = 10): number {
      const s = sim.laneLengthM(index('rw/b0')) - 1 - before;
      return sim.addAgent('rw/b0', s, { v, exitRoadId: 'rn' });
    },
    run(ticks: number, each?: (tick: number) => void) {
      for (let t = 0; t < ticks; t++) {
        each?.(sim.currentTick);
        sim.step();
      }
    },
    /**
     * Steady westbound traffic from the east, a car every 2.5 s at 13 m/s:
     * the road starts full of it, and `more` adds the next car when due.
     * Returns the ids of the cars already on the road.
     */
    oncoming(): number[] {
      const ids: number[] = [];
      for (let s = 6; s < sim.laneLengthM(index('re/b0')) - 20; s += 32) {
        ids.push(sim.addAgent('re/b0', s, { v: 13, nextId: 're/b0>rw/f0' }));
      }
      return ids;
    },
    more(tick: number): number | undefined {
      if (tick % 25 !== 0) return undefined;
      return sim.addAgent('re/b0', 6, { v: 13, nextId: 're/b0>rw/f0' });
    },
  };
}

/** East–west green for `ewS` seconds, then north–south for `nsS`. */
function plan(ewS: number, nsS: number): NetworkSignalPlan {
  return {
    offsetS: 0,
    phases: [
      { green: [all('rw'), all('re')], greenS: ewS, amberS: 3, allRedS: 2 },
      { green: [all('rn'), all('rs')], greenS: nsS, amberS: 3, allRedS: 2 },
    ],
  };
}

describe('tap for details: a car', () => {
  it('says a car at a red light is waiting at the light, and the one behind it too', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) });
    const front = w.place('rn/b0', 20, 'rs/f0', 8);
    const behind = w.place('rn/b0', 45, 'rs/f0', 8);
    w.run(150);
    const first = w.sim.inspectAgent(front)!;
    expect(first.activity).toBe('waiting_at_signal');
    expect(first.reason).toBe('red_light');
    expect(first.stoppedS).toBeGreaterThan(5);
    expect(first.trip).toBe(-1);
    expect(w.sim.inspectAgent(behind)).toMatchObject({
      activity: 'waiting_at_signal',
      reason: 'red_light',
    });
  });

  it('says a car coming up to a stop sign is waiting at it, then just driving', () => {
    const w = world({ control: 'all_way_stop' });
    const car = w.place('rn/b0', 12, 'rs/f0', 6);
    w.run(8);
    expect(w.sim.inspectAgent(car)).toMatchObject({
      activity: 'waiting_at_stop',
      reason: 'stop_sign',
    });
    w.run(120);
    expect(w.sim.inspectAgent(car)!.activity).toBe('driving');
    expect(w.sim.inspectAgent(car)!.stoppedS).toBe(0);
  });

  it('says a left turn is giving way to oncoming traffic, and to which car', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) });
    const turner = w.place('rw/b0', 2, 'rn/f0');
    const oncoming = w.oncoming();
    w.run(120, (tick) => {
      const next = w.more(tick);
      if (next !== undefined) oncoming.push(next);
    });
    const insight = w.sim.inspectAgent(turner)!;
    expect(insight.activity).toBe('giving_way');
    expect(insight.reason).toBe('oncoming_traffic');
    expect(oncoming).toContain(insight.causeAgentId);
  });

  it('says a car in a queue is queued behind the one ahead, and blocked behind a breakdown', () => {
    const w = world({ control: 'none' });
    const sim = new Simulation(buildLaneGraph(cross({ control: 'none' })), 1, 0, {
      chaos: { share: 1, weights: [0, 0, 0, 0, 0, 0, 1] },
    });
    const broken = sim.addAgent('rn/b0', 100, { v: 0, breaksDownAt: 1 });
    const stuck = sim.addAgent('rn/b0', 90, { v: 0 });
    const further = sim.addAgent('rn/b0', 80, { v: 0 });
    for (let t = 0; t < 30; t++) sim.step();
    const wreck = sim.inspectAgent(broken)!;
    expect(wreck).toMatchObject({ activity: 'broken_down', reason: 'waiting_for_tow' });
    expect(wreck.incidentId).toBeGreaterThanOrEqual(0);
    for (const car of [stuck, further]) {
      expect(sim.inspectAgent(car)).toMatchObject({
        activity: 'queued',
        reason: 'blocked_lane',
        causeAgentId: broken,
        incidentId: wreck.incidentId,
      });
    }
    // An ordinary queue: slow cars close behind one another.
    const lead = w.sim.addAgent('rn/b0', 100, { v: 0.5, desired: 0.05 });
    const follower = w.sim.addAgent('rn/b0', 92, { v: 0.5 });
    w.run(20);
    expect(w.sim.inspectAgent(follower)).toMatchObject({
      activity: 'queued',
      reason: 'traffic_ahead',
      causeAgentId: lead,
    });
  });

  it('knows nothing of a car that has left', () => {
    const w = world({ control: 'none' });
    expect(w.sim.inspectAgent(9999)).toBeNull();
    expect(w.sim.inspectNode('nowhere')).toBeNull();
  });
});

describe('tap for details: a junction, and its cause', () => {
  it('reports each road’s queue and average wait', () => {
    const w = world({ control: 'signal', signalPlan: plan(60, 6) });
    for (const before of [5, 13, 21]) w.place('rn/b0', before, 'rs/f0');
    w.run(300);
    const node = w.sim.inspectNode('c')!;
    expect(node.control).toBe('signal');
    expect(node.approaches.map((a) => a.roadId).sort()).toEqual(['re', 'rn', 'rs', 'rw']);
    const north = node.approaches.find((a) => a.roadId === 'rn')!;
    expect(north.queued).toBe(3);
    expect(north.pedestriansWaiting).toBe(0);
    // Nobody has left yet, so there is no wait to average.
    expect(north.averageWaitS).toBeUndefined();
    expect(node.approaches.find((a) => a.roadId === 'rw')!.queued).toBe(0);
  });

  it('names a long red when cars wait while nobody uses the green', () => {
    const w = world({ control: 'signal', signalPlan: plan(60, 6) });
    for (const before of [5, 13, 21]) w.place('rn/b0', before, 'rs/f0');
    // East–west has its minute of green with no traffic at all. After 15 s
    // the cars haven't waited long enough to say so...
    w.run(150);
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
    // ...after 30 s they have, and the wait named is theirs so far...
    w.run(150);
    const early = w.sim.inspectNode('c')!.cause as { kind: string; roadId: string; waitS: number };
    expect(early).toMatchObject({ kind: 'longRed', roadId: 'rn' });
    expect(early.waitS).toBeGreaterThanOrEqual(20);
    expect(early.waitS).toBeLessThan(35);
    // ...and it grows until their green, 65 s in.
    w.run(350);
    const node = w.sim.inspectNode('c')!;
    expect(node.cause).toMatchObject({ kind: 'longRed', roadId: 'rn' });
    const cause = node.cause as { waitS: number };
    expect(cause.waitS).toBeGreaterThan(55);
    expect(cause.waitS).toBeLessThan(75);
    expect(w.sim.hintPins).toEqual([{ nodeId: 'c', cause: node.cause }]);
    // Once they have gone, nobody is waiting: the cause goes too.
    w.run(150);
    const after = w.sim.inspectNode('c')!;
    expect(after.approaches.find((a) => a.roadId === 'rn')!.averageWaitS).toBeGreaterThan(55);
    expect(after.cause).toBeUndefined();
  });

  it('names no long red for one stray car', () => {
    const w = world({ control: 'signal', signalPlan: plan(60, 6) });
    w.place('rn/b0', 5, 'rs/f0');
    w.run(650);
    // It waits as long as the three above, but one car proves nothing.
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('names no long red when the green is in use', () => {
    const w = world({ control: 'signal', signalPlan: plan(60, 6) });
    for (const before of [5, 13, 21]) w.place('rn/b0', before, 'rs/f0');
    w.oncoming();
    w.run(700, w.more);
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('names starved left turns when oncoming traffic never leaves a gap and the turn bay overflows', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) }, true);
    // Four cars fill the 30 m bay; every 10 s another arrives in the through
    // lane wanting to turn left, finds no room, and has to drive on.
    for (const before of [2, 9, 16, 23]) w.place('rw/bL', before, 'rn/f0');
    const bay = w.graph.lanes.findIndex((lane) => lane.id === 'rw/bL');
    const inBay = () => Array.from(w.sim.agents.id).filter((_, i) => w.sim.agents.lane[i] === bay);
    const late: number[] = [];
    let everGotIn = false;
    const traffic = (tick: number) => {
      w.more(tick);
      if (tick % 100 === 0) late.push(w.wantingLeft());
      if (inBay().some((id) => late.includes(id))) everGotIn = true;
    };
    w.oncoming();
    w.run(100, traffic);
    // Not yet: a cause needs to have held for a good part of the window.
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
    w.run(250, traffic);
    // None of the latecomers ever got into the bay, at any tick...
    expect(everGotIn).toBe(false);
    expect(inBay()).toHaveLength(4);
    // ...and the first of them have driven on past it, missing their turn.
    const road = (id: number) =>
      w.graph.lanes[w.sim.agents.lane[Array.from(w.sim.agents.id).indexOf(id)]!]!.roadId;
    expect(road(late[0]!)).not.toBe('rw');
    expect(road(late[1]!)).not.toBe('rw');
    expect(w.sim.inspectNode('c')!.cause).toEqual({ kind: 'leftTurnStarved', roadId: 'rw' });
    expect(w.sim.hintPins[0]).toEqual({
      nodeId: 'c',
      cause: { kind: 'leftTurnStarved', roadId: 'rw' },
    });
  });

  it('names no starved left turn while everyone turning left fits in the bay', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) }, true);
    // The bay is full, but nobody is left outside it: it hasn't overflowed.
    for (const before of [2, 9, 16, 23]) w.place('rw/bL', before, 'rn/f0');
    w.oncoming();
    w.run(350, w.more);
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('doesn’t take a car that signals and gets into the bay for an overflow', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) }, true);
    // One car waits in the bay; another comes slowly up the through lane,
    // signals for the bay for a second, and moves in behind it.
    const turner = w.place('rw/bL', 2, 'rn/f0');
    const joiner = w.wantingLeft(60, 3);
    w.oncoming();
    w.run(350, w.more);
    const bay = w.graph.lanes.findIndex((lane) => lane.id === 'rw/bL');
    const laneOf = (id: number) => w.sim.agents.lane[Array.from(w.sim.agents.id).indexOf(id)];
    expect(laneOf(turner)).toBe(bay);
    expect(laneOf(joiner)).toBe(bay);
    // The turner is as starved as ever, but nothing overflowed.
    expect(w.sim.inspectAgent(turner)!.reason).toBe('oncoming_traffic');
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('names no starved left turn while the turn bay has room', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) }, true);
    const turner = w.place('rw/bL', 2, 'rn/f0');
    w.place('rw/bL', 9, 'rn/f0');
    w.oncoming();
    w.run(350, w.more);
    // It is waiting, as starved as in the test above, but the bay isn't overflowing.
    expect(w.sim.inspectAgent(turner)!.reason).toBe('oncoming_traffic');
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('names no starved left turn from a lane shared with through traffic', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) });
    const turner = w.place('rw/b0', 2, 'rn/f0');
    for (const before of [10, 18, 26, 34, 42]) w.place('rw/b0', before, 're/f0');
    w.oncoming();
    w.run(350, w.more);
    // Cars are stuck behind it, but there is no turn bay to overflow: a busy corner.
    expect(w.sim.inspectAgent(turner)!.reason).toBe('oncoming_traffic');
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('names no starved left turn when the oncoming cars are themselves stuck', () => {
    const w = world({ control: 'signal', signalPlan: plan(120, 5) }, true);
    const turner = w.place('rw/bL', 2, 'rn/f0');
    for (const before of [9, 16, 23]) w.place('rw/bL', before, 'rn/f0');
    // The road west of the junction is full of cars that barely move, so the
    // oncoming car at its line has a green and nowhere to go.
    for (let s = 3; s < 60; s += 7) w.sim.addAgent('rw/f0', s, { v: 0, desired: 0.01 });
    const stuck = w.place('re/b0', 2, 'rw/f0');
    // The bay overflows, as in the test above.
    w.run(350, (tick) => {
      if (tick % 100 === 0) w.wantingLeft();
    });
    expect(w.sim.inspectAgent(stuck)).toMatchObject({
      activity: 'queued',
      reason: 'junction_full',
    });
    // The turner still gives way to it, but that is no lack of gaps in traffic.
    expect(w.sim.inspectAgent(turner)).toMatchObject({
      reason: 'oncoming_traffic',
      causeAgentId: stuck,
    });
    expect(w.sim.inspectNode('c')!.cause).toBeUndefined();
  });

  it('says a left turn off a side road is giving way to cross traffic, not oncoming', () => {
    // A two-way stop: north–south keeps going, east–west stops.
    const w = world({ control: 'stop', priorityRoadIds: ['rn', 'rs'] });
    const turner = w.place('rw/b0', 2, 'rn/f0');
    const southbound: number[] = [];
    const lane = w.graph.lanes.findIndex((l) => l.id === 'rn/b0');
    for (let s = 6; s < w.sim.laneLengthM(lane) - 20; s += 32) {
      southbound.push(w.sim.addAgent('rn/b0', s, { v: 13, nextId: 'rn/b0>rs/f0' }));
    }
    w.run(120, (tick) => {
      if (tick % 25 === 0) {
        southbound.push(w.sim.addAgent('rn/b0', 6, { v: 13, nextId: 'rn/b0>rs/f0' }));
      }
    });
    const insight = w.sim.inspectAgent(turner)!;
    expect(insight).toMatchObject({ activity: 'giving_way', reason: 'cross_traffic' });
    expect(southbound).toContain(insight.causeAgentId);
  });
});

// Two signals 150 m apart on one street: a (west) and b (east), each with a
// cross street. b gives the street almost no green, so its queue fills the
// block and reaches back into a.
function twoSignals(planForB?: NetworkSignalPlan): RoadNetwork {
  const road = (id: string, from: string, to: string): NetworkRoad => ({
    id,
    class: 'local',
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward: [{}],
  });
  const end = (id: string, x: number, y: number): NetworkNode => ({
    id,
    position: [x, y],
    control: 'none',
  });
  const signal = (id: string, x: number, street: string[], side: string[], streetS: number) => ({
    id,
    position: [x, 0] as [number, number],
    control: 'signal' as const,
    signalPlan: {
      offsetS: 0,
      phases: [
        { green: street.map(all), greenS: streetS, amberS: 3, allRedS: 2 },
        { green: side.map(all), greenS: 90 - streetS, amberS: 3, allRedS: 2 },
      ],
    },
  });
  return {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 400, maxY: 250 },
    nodes: [
      signal('a', 0, ['west', 'mid'], ['an', 'as'], 80),
      signal('b', 150, ['mid', 'east'], ['bn', 'bs'], 2),
      end('w', -200, 0),
      end('e', 350, 0),
      end('an', 0, -200),
      end('as', 0, 200),
      end('bn', 150, -200),
      end('bs', 150, 200),
    ].map((node) => (node.id === 'b' && planForB ? { ...node, signalPlan: planForB } : node)),
    roads: [
      road('west', 'w', 'a'),
      road('mid', 'a', 'b'),
      road('east', 'b', 'e'),
      road('an', 'an', 'a'),
      road('as', 'a', 'as'),
      road('bn', 'bn', 'b'),
      road('bs', 'b', 'bs'),
    ],
    zones: [],
  };
}

describe('spillback', () => {
  it('names the junction a queue comes from when it blocks the one before', () => {
    const graph = buildLaneGraph(twoSignals());
    const sim = new Simulation(graph, 1, 0);
    const id = (road: string) => graph.lanes.find((lane) => lane.id.startsWith(`${road}/f`))!.id;
    const mid = id('mid');
    const west = id('west');
    const length = (lane: string) => sim.laneLengthM(graph.lanes.findIndex((l) => l.id === lane));
    // The block between the signals is full of stopped cars, up to b's line...
    for (let s = length(mid) - 2; s > 6; s -= 7) sim.addAgent(mid, s, { exitRoadId: 'east' });
    // ...and cars at a have a green, and nowhere to go.
    for (const before of [3, 11, 19, 27])
      sim.addAgent(west, length(west) - before, { exitRoadId: 'mid' });
    for (let t = 0; t < 100; t++) sim.step();
    expect(sim.inspectNode('a')!.cause).toBeUndefined();
    for (let t = 0; t < 150; t++) sim.step();
    expect(sim.inspectNode('a')!.cause).toEqual({ kind: 'spillback', fromNodeId: 'b' });
    const pinned = sim.hintPins.map((pin) => pin.nodeId);
    expect(pinned).toContain('a');
    expect(sim.hintPins.find((pin) => pin.nodeId === 'a')!.cause).toEqual({
      kind: 'spillback',
      fromNodeId: 'b',
    });
    // The front car at a says so too.
    const front =
      sim.agents.id[
        Array.from(sim.agents.lane).indexOf(graph.lanes.findIndex((l) => l.id === west))
      ]!;
    expect(sim.inspectAgent(front)).toMatchObject({ activity: 'queued', reason: 'junction_full' });
  });

  it('blames no junction when the queue is behind a breakdown', () => {
    const graph = buildLaneGraph(twoSignals());
    const sim = new Simulation(graph, 1, 0, {
      chaos: { share: 1, weights: [0, 0, 0, 0, 0, 0, 1] },
    });
    const id = (road: string) => graph.lanes.find((lane) => lane.id.startsWith(`${road}/f`))!.id;
    const mid = id('mid');
    const west = id('west');
    const length = (lane: string) => sim.laneLengthM(graph.lanes.findIndex((l) => l.id === lane));
    for (let s = length(mid) - 2; s > 6; s -= 7) {
      sim.addAgent(mid, s, { exitRoadId: 'east', breaksDownAt: 1 });
    }
    for (const before of [3, 11, 19, 27])
      sim.addAgent(west, length(west) - before, { exitRoadId: 'mid' });
    for (let t = 0; t < 70; t++) sim.step();
    expect(sim.inspectNode('a')!.cause).toBeUndefined();
    for (let t = 0; t < 230; t++) sim.step();
    expect(sim.inspectNode('a')!.cause).toBeUndefined();
  });

  it('blames no junction when the queue at the next one doesn’t reach back', () => {
    const graph = buildLaneGraph(twoSignals());
    const sim = new Simulation(graph, 1, 0);
    const id = (road: string) => graph.lanes.find((lane) => lane.id.startsWith(`${road}/f`))!.id;
    const mid = id('mid');
    const west = id('west');
    const length = (lane: string) => sim.laneLengthM(graph.lanes.findIndex((l) => l.id === lane));
    // Three cars wait at b's line; far behind them, one that barely moves
    // sits just past a. It is the one in the way, and b didn't put it there.
    for (const before of [2, 9, 16])
      sim.addAgent(mid, length(mid) - before, { exitRoadId: 'east' });
    sim.addAgent(mid, 5, { v: 0, desired: 0.01, exitRoadId: 'east' });
    const front = sim.addAgent(west, length(west) - 3, { exitRoadId: 'mid' });
    for (const before of [11, 19, 27])
      sim.addAgent(west, length(west) - before, { exitRoadId: 'mid' });
    for (let t = 0; t < 300; t++) sim.step();
    expect(sim.inspectAgent(front)).toMatchObject({ activity: 'queued', reason: 'junction_full' });
    expect(sim.inspectNode('a')!.cause).toBeUndefined();
  });

  it('stops naming a spill once the queue moves off', () => {
    // b holds the street for 35 s, then gives it a minute of green.
    const street = [all('mid'), all('east')];
    const side = [all('bn'), all('bs')];
    const graph = buildLaneGraph(
      twoSignals({
        offsetS: 0,
        phases: [
          { green: side, greenS: 30, amberS: 3, allRedS: 2 },
          { green: street, greenS: 60, amberS: 3, allRedS: 2 },
        ],
      }),
    );
    const sim = new Simulation(graph, 1, 0);
    const id = (road: string) => graph.lanes.find((lane) => lane.id.startsWith(`${road}/f`))!.id;
    const mid = id('mid');
    const west = id('west');
    const length = (lane: string) => sim.laneLengthM(graph.lanes.findIndex((l) => l.id === lane));
    for (let s = length(mid) - 2; s > 6; s -= 7) sim.addAgent(mid, s, { exitRoadId: 'east' });
    for (const before of [3, 11, 19, 27])
      sim.addAgent(west, length(west) - before, { exitRoadId: 'mid' });
    for (let t = 0; t < 300; t++) sim.step();
    expect(sim.inspectNode('a')!.cause).toEqual({ kind: 'spillback', fromNodeId: 'b' });
    // b's green came at 35 s. By 50 s the spill is over, though most of the
    // last 30 s were spent in it.
    for (let t = 0; t < 200; t++) sim.step();
    expect(sim.inspectNode('a')!.cause).toBeUndefined();
  });
});

describe('pins and tap-for-details agree', () => {
  it('gives a pinned junction the same cause in its pin and its card, at any tick', () => {
    const scenario = g1TownScenario({ busyness: 10 });
    const session = new Session(scenario);
    let pinsSeen = 0;
    for (let t = 0; t < 1500; t++) {
      session.step();
      if (t % 7 !== 0) continue;
      for (const pin of session.sim.hintPins) {
        pinsSeen++;
        expect(session.sim.inspectNode(pin.nodeId)!.cause, `tick ${t}`).toEqual(pin.cause);
      }
    }
    expect(pinsSeen).toBeGreaterThan(0);
    // CI's shared runner is 15 to 25 times slower than a laptop.
  }, 240_000);
});

describe('spotted chaos drivers (C13)', () => {
  it('flags a runner from its first red, keeps its record, and names its type on incidents', () => {
    const graph = buildSpikeGrid();
    const sim = new Simulation(graph, 42, 1000, {
      chaos: { share: 1, weights: [0, 0, 0, 1, 0, 0, 0] },
    });
    const flagged = (): Map<number, boolean> => {
      const frame = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(frame, new Uint8Array(sim.laneCount));
      return new Map(
        Array.from({ length: sim.agentCount }, (_, i) => [
          frame[i * AGENT_FRAME_STRIDE]!,
          (frame[i * AGENT_FRAME_STRIDE + 6]! & AgentFlag.spotted) !== 0,
        ]),
      );
    };
    // Nobody is spotted before doing anything.
    expect([...flagged().values()].some(Boolean)).toBe(false);
    for (let t = 0; t < 1200; t++) sim.step();
    const flags = flagged();
    let spotted = 0;
    let records = 0;
    for (let i = 0; i < sim.agentCount; i++) {
      const id = sim.agents.id[i]!;
      const insight = sim.inspectAgent(id)!;
      expect(flags.get(id)).toBe(sim.isSpotted(i));
      // The record shows exactly when the driver is spotted.
      expect(insight.chaos !== undefined).toBe(sim.isSpotted(i));
      if (!insight.chaos) continue;
      spotted++;
      expect(insight.chaos.type).toBe('red_light_runner');
      records += insight.chaos.redsRun + insight.chaos.stopSignsRolled + insight.chaos.nearMisses;
      expect(insight.chaos.redsRun + insight.chaos.nearMisses).toBeGreaterThan(0);
    }
    expect(spotted).toBeGreaterThan(20);
    expect(spotted).toBeLessThan(sim.agentCount);
    expect(records).toBeGreaterThanOrEqual(spotted);
    const events = sim.takeIncidents().filter((e) => e.kind === 'near_miss' || e.kind === 'crash');
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(event.chaosType).toBe('red_light_runner');
      expect(IncidentEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    }
    // A car's card links to the incident it was last part of: a near-miss
    // too, for both cars, not only a crash.
    let nearMissLinks = 0;
    for (let i = 0; i < sim.agentCount; i++) {
      const id = sim.agents.id[i]!;
      const insight = sim.inspectAgent(id)!;
      if (insight.incidentId === undefined) continue;
      const event = events.find((e) => e.incidentId === insight.incidentId)!;
      expect(event, `car ${id}`).toBeDefined();
      // A car held up behind a wreck, or one that ran into it afterwards
      // (tested with the incidents), links to a crash it wasn't in; so does
      // a tow truck called to it (A19, test/responders.test.ts).
      if (insight.reason === 'blocked_lane' || insight.activity === 'crashed') continue;
      const responder = ['responding', 'on_scene', 'returning', 'towing'];
      if (insight.trip === -1 && responder.includes(insight.activity)) continue;
      expect(event.agentIds, `car ${id}, incident ${insight.incidentId}`).toContain(id);
      if (event.kind === 'near_miss') nearMissLinks++;
    }
    expect(nearMissLinks).toBeGreaterThan(0);
    // Both cars of a near-miss link to it. Take each near-miss that is the
    // last incident either of its cars was in, with both still driving.
    const onMap = new Set(sim.agents.id);
    const later = new Set<number>();
    let pairs = 0;
    for (const event of [...events].reverse()) {
      const cars = event.agentIds!;
      const last = cars.every((id) => !later.has(id) && onMap.has(id));
      for (const id of cars) later.add(id);
      if (event.kind !== 'near_miss' || !last) continue;
      const insights = cars.map((id) => sim.inspectAgent(id)!);
      if (insights.some((insight) => insight.reason === 'blocked_lane')) continue;
      for (const insight of insights) expect(insight.incidentId).toBe(event.incidentId);
      pairs++;
    }
    expect(pairs).toBeGreaterThan(0);
    // An edit keeps what is known about each driver: its record, and for a
    // wreck, its crash. (What a moving car is doing is worked out afresh.)
    const known = (id: number) => {
      const insight = sim.inspectAgent(id)!;
      const wreck = insight.activity === 'crashed';
      return { chaos: insight.chaos, wreck, crash: wreck ? insight.incidentId : undefined };
    };
    const ids = Array.from(sim.agents.id);
    const before = ids.map(known);
    expect(before.some((car) => car.wreck)).toBe(true);
    expect(sim.replaceGraph(buildSpikeGrid())).toBe(0);
    expect(Array.from(sim.agents.id)).toEqual(ids);
    expect(ids.map(known)).toEqual(before);
  });

  it('names the type whose move each cause is, for every type that can cause an incident', () => {
    const event = {
      id: 0,
      incidentId: 0,
      kind: 'near_miss',
      tick: 10,
      x: 0,
      y: 0,
      agentIds: [1, 2],
      spareS: 0.4,
    };
    // Breakdown drivers never take a risky move, so they never cause one.
    const risky = ChaosTypeNameSchema.options.filter((name) => name !== 'breakdown');
    risky.forEach((chaosType) => {
      const type = ChaosTypeNameSchema.options.indexOf(chaosType) + 1;
      for (const ranStop of [false, true]) {
        const parsed = IncidentEventSchema.safeParse({
          ...event,
          cause: causeOf(type, ranStop),
          chaosType,
        });
        expect(parsed.success, `${chaosType}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      }
    });
  });

  it('never flags a calm driver', () => {
    const sim = new Simulation(buildSpikeGrid(), 42, 300);
    for (let t = 0; t < 600; t++) sim.step();
    for (let i = 0; i < sim.agentCount; i++) {
      expect(sim.isSpotted(i)).toBe(false);
      expect(sim.chaosOf(i)).toBe(ChaosType.none);
    }
  });
});

function harness() {
  const messages: FromWorkerMessage[] = [];
  let now = 0;
  const host: DriverHost = { post: (message) => messages.push(message), now: () => now };
  const driver = new SimDriver(host);
  return {
    driver,
    messages,
    advance(ms: number) {
      now += ms;
      driver.pump();
    },
    ofType: <T extends FromWorkerMessage['type']>(type: T) =>
      messages.filter((m): m is Extract<FromWorkerMessage, { type: T }> => m.type === type),
  };
}

describe('the worker’s messages', () => {
  it('reports loading in two steps before ready, on load and on rewind', () => {
    const h = harness();
    const load = { type: 'load', protocol: PROTOCOL_VERSION, scenario: g1TownScenario() };
    h.driver.handle(load);
    expect(h.messages.slice(0, 4).map((m) => m.type)).toEqual([
      'loadProgress',
      'loadProgress',
      'ready',
      'frame',
    ]);
    expect(h.ofType('loadProgress').map((m) => m.step)).toEqual(['roads', 'traffic']);
    h.driver.handle({ type: 'rewind' });
    expect(h.ofType('loadProgress').map((m) => m.step)).toEqual([
      'roads',
      'traffic',
      'roads',
      'traffic',
    ]);
    for (const message of h.messages) {
      expect(FromWorkerMessageSchema.safeParse(message).success, message.type).toBe(true);
    }
  });

  it('answers inspect for a car, a junction and a lot, and says gone for what isn’t there', () => {
    const h = harness();
    const scenario = g1TownScenario({ busyness: 6 });
    h.driver.handle({ type: 'load', protocol: PROTOCOL_VERSION, scenario });
    h.driver.handle({ type: 'step', ticks: 600 });
    const frame = h.ofType('frame').at(-1)!;
    const agentId = new Float32Array(frame.agents)[0]!;
    const nodeId = h.ofType('ready')[0]!.laneGraph.nodes.find((n) => n.control === 'signal')!.id;
    const ask = (requestId: string, target: unknown) =>
      h.driver.handle({ type: 'inspect', requestId, target });
    ask('car', { kind: 'agent', agentId });
    ask('junction', { kind: 'node', nodeId });
    ask('nobody', { kind: 'agent', agentId: 999_999 });
    ask('nowhere', { kind: 'node', nodeId: 'nowhere' });
    ask('no-lot', { kind: 'lot', lotId: 'p1' });
    const answers = new Map(h.ofType('inspected').map((m) => [m.requestId, m]));
    expect(answers.size).toBe(5);
    for (const message of answers.values()) {
      expect(FromWorkerMessageSchema.safeParse(message).success, message.requestId).toBe(true);
      expect(message.tick).toBe(frame.tick);
    }
    const car = answers.get('car')!.result;
    expect(car.kind).toBe('agent');
    if (car.kind === 'agent') {
      // A trip car: where it is going, how long it has been out, and the empty-road time.
      expect(car.trip?.mode).toBe('car');
      expect(car.trip!.elapsedS).toBeGreaterThan(0);
      expect(car.trip!.emptyRoadS).toBeGreaterThan(0);
      expect(
        scenario.map.kind === 'network' && scenario.map.network.zones.map((z) => z.id),
      ).toContain(car.trip!.toZoneId);
    }
    const junction = answers.get('junction')!.result;
    expect(junction.kind).toBe('node');
    if (junction.kind === 'node') {
      expect(junction.control).toBe('signal');
      expect(junction.approaches.length).toBeGreaterThanOrEqual(3);
    }
    for (const id of ['nobody', 'nowhere', 'no-lot']) {
      expect(answers.get(id)!.result).toEqual({ kind: 'gone' });
    }
  });

  it('answers inspect for a lot on a map that has one', () => {
    const scenario = g1TownScenario();
    if (scenario.map.kind !== 'network') throw new Error('expected a network map');
    scenario.map.network.parkingLots = [
      {
        id: 'p1',
        kind: 'lot',
        polygon: [
          [10, 10],
          [40, 10],
          [40, 40],
        ],
        capacity: 60,
      },
    ];
    const session = new Session(scenario);
    expect(session.inspect({ kind: 'lot', lotId: 'p1' })).toEqual({
      kind: 'lot',
      lotId: 'p1',
      capacity: 60,
      occupied: 0,
      lookingForParking: 0,
    });
  });

  it('sends hint pins when they change, and starts each run with none', () => {
    const h = harness();
    // Busy enough that some junction queues.
    const scenario = g1TownScenario({ busyness: 10 });
    h.driver.handle({ type: 'load', protocol: PROTOCOL_VERSION, scenario });
    for (let k = 0; k < 20; k++) h.driver.handle({ type: 'step', ticks: 300 });
    const hints = h.ofType('hints');
    expect(hints.length).toBeGreaterThan(0);
    for (const message of hints) {
      expect(FromWorkerMessageSchema.safeParse(message).success).toBe(true);
      expect(message.pins.length).toBeLessThanOrEqual(MAX_HINT_PINS);
    }
    // Only changes are sent: no two in a row are the same.
    hints.forEach((message, k) => {
      if (k > 0) expect(message.pins).not.toEqual(hints[k - 1]!.pins);
    });
    expect(hints[0]!.pins.length).toBeGreaterThan(0);
    // 6,000 ticks of a busy town: slow on CI's shared runner.
  }, 240_000);

  it('says where on the map a refused edit fails', () => {
    const h = harness();
    h.driver.handle({
      type: 'load',
      protocol: PROTOCOL_VERSION,
      scenario: spikeGridScenario({ agents: 0 }),
    });
    const { nodes } = h.ofType('ready')[0]!.network!;
    // A slanted road two blocks over and one down crosses a street mid-block,
    // without meeting it at a junction. (A true diagonal would pass through corners.)
    const from = nodes.find((node) => node.id === 'n0_0')!;
    const block = Math.min(
      ...nodes.map((node) => node.position[0] - from.position[0]).filter((dx) => dx > 0),
    );
    const to = nodes.find(
      (node) =>
        node.position[0] === from.position[0] + 2 * block &&
        node.position[1] === from.position[1] + block,
    )!;
    const diagonal: NetworkRoad = {
      id: 'diagonal',
      class: 'local',
      speedLimitKmh: 40,
      fromNodeId: from.id,
      toNodeId: to.id,
      laneWidthM: 3.5,
      forward: [{}],
      backward: [{}],
    };
    h.driver.handle({ type: 'quote', requestId: 'q1', edits: [{ op: 'addRoad', road: diagonal }] });
    const refused = h.ofType('editRejected')[0]!;
    expect(refused.reason).toBe('invalid_network');
    expect(FromWorkerMessageSchema.safeParse(refused).success).toBe(true);
    const [x, y] = refused.conflictPoint!;
    // On the diagonal, strictly between its ends.
    const along = (x - from.position[0]) / (to.position[0] - from.position[0]);
    expect(along).toBeGreaterThan(0);
    expect(along).toBeLessThan(1);
    expect(y).toBeCloseTo(from.position[1] + along * (to.position[1] - from.position[1]), 6);
    // An unknown id has no place.
    h.driver.handle({
      type: 'quote',
      requestId: 'q2',
      edits: [{ op: 'removeRoad', roadId: 'nope' }],
    });
    expect(h.ofType('editRejected')[1]!.conflictPoint).toBeUndefined();
  });

  it('finds the middle of a road, a node, and where two roads cross', () => {
    const network = cross({ control: 'none' });
    expect(placeOf(network, 'c')).toEqual([0, 0]);
    expect(placeOf(network, 're')).toEqual([100, 0]);
    expect(placeOf(network, 're/b0')).toEqual([100, 0]);
    expect(placeOf(network, 'nope')).toBeUndefined();
    network.nodes.push({ id: 'p', position: [50, -50], control: 'none' });
    network.nodes.push({ id: 'q', position: [50, 50], control: 'none' });
    network.roads.push({ ...network.roads[0]!, id: 'pq', fromNodeId: 'p', toNodeId: 'q' });
    expect(crossingOf(network, 'pq', 're')).toEqual([50, 0]);
  });

  it('puts the tag where two roads run along each other, or come closest', () => {
    // `re` runs east from c to (200, 0). A long bent road lies along its last
    // 40 m only: the tag belongs there, not at the middle of the long road.
    const network = cross({ control: 'none' });
    network.nodes.push({ id: 'far', position: [160, -300], control: 'none' });
    network.nodes.push({ id: 'end', position: [260, 0], control: 'none' });
    network.roads.push({
      ...network.roads[0]!,
      id: 'long',
      fromNodeId: 'far',
      toNodeId: 'end',
      via: [[160, 0]],
    });
    expect(crossingOf(network, 'long', 're')).toEqual([180, 0]);
    expect(crossingOf(network, 're', 'long')).toEqual([180, 0]);
    // A road that only passes near: the point of it nearest the other.
    network.nodes.push({ id: 'u', position: [-120, -40], control: 'none' });
    network.nodes.push({ id: 'v', position: [-120, -300], control: 'none' });
    network.roads.push({ ...network.roads[0]!, id: 'near', fromNodeId: 'u', toNodeId: 'v' });
    expect(crossingOf(network, 'near', 'rw')).toEqual([-120, -40]);
    expect(crossingOf(network, 'rw', 'near')).toEqual([-120, 0]);
  });
});
