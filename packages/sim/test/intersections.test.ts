import {
  AGENT_FRAME_STRIDE,
  LaneSignal,
  type NetworkNode,
  type NetworkRoad,
  type RoadNetwork,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../src/network-graph';
import { Simulation, isImpatient, type LaneEnterEvent } from '../src/simulation';
import { SPIKE_DEFAULT_AGENTS, SPIKE_DEFAULT_SEED, buildSpikeGrid } from '../src/spike-grid';

// Give-way at junctions (A8), one rule at a time, on a cross: node c at the
// origin with roads 200 m north (rn), east (re), south (rs) and west (rw).
// Lanes into c are `rX/b0`; lanes out of it are `rX/f0`.

interface Arms {
  lengthM?: number;
  speedKmh?: number;
}

function cross(centre: Partial<NetworkNode>, { lengthM = 200, speedKmh = 50 }: Arms = {}) {
  const road = (id: string, to: string): NetworkRoad => ({
    id,
    class: 'local',
    speedLimitKmh: speedKmh,
    fromNodeId: 'c',
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward: [{}],
  });
  const far = (id: string, x: number, y: number): NetworkNode => ({
    id,
    position: [x, y],
    control: 'none',
  });
  const edge = lengthM + 50;
  const network: RoadNetwork = {
    version: 1,
    bounds: { minX: -edge, minY: -edge, maxX: edge, maxY: edge },
    nodes: [
      { id: 'c', position: [0, 0], control: 'none', ...centre },
      far('n', 0, -lengthM),
      far('e', lengthM, 0),
      far('s', 0, lengthM),
      far('w', -lengthM, 0),
    ],
    roads: [road('rn', 'n'), road('re', 'e'), road('rs', 's'), road('rw', 'w')],
    zones: [],
  };
  return network;
}

function world(centre: Partial<NetworkNode>, arms: Arms = {}) {
  const graph = buildLaneGraph(cross(centre, arms));
  const entries: LaneEnterEvent[] = [];
  const sim = new Simulation(graph, 1, 0, { onLaneEnter: (event) => entries.push(event) });
  const index = (id: string) => graph.lanes.findIndex((lane) => lane.id === id);
  const slowest = new Map<number, number>();
  let closest = Number.POSITIVE_INFINITY;
  return {
    graph,
    sim,
    /** A car `before` metres short of the stop line on `lane`, heading across to `to`. */
    place(lane: string, before: number, to: string, v = 0): number {
      const s = sim.laneLengthM(index(lane)) - 1 - before;
      return sim.addAgent(lane, s, { v, nextId: `${lane}>${to}` });
    },
    /** Runs `ticks`, calling `each` after every one. */
    run(ticks: number, each?: () => void) {
      for (let t = 0; t < ticks; t++) {
        sim.step();
        const { lane, v } = sim.agents;
        v.forEach((speed, i) => {
          // Slowest speed while still approaching the junction.
          if (graph.lanes[lane[i]!]!.kind === 'connector') return;
          if (entries.some((e) => e.agent === i)) return;
          slowest.set(i, Math.min(slowest.get(i) ?? Number.POSITIVE_INFINITY, speed));
        });
        // How close any two cars' centres come, as drawn: under 2.5 m is a crash.
        const frame = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
        sim.writeFrame(frame, new Uint8Array(sim.laneCount));
        for (let a = 0; a < sim.agentCount; a++) {
          for (let b = a + 1; b < sim.agentCount; b++) {
            const dx = frame[a * AGENT_FRAME_STRIDE + 1]! - frame[b * AGENT_FRAME_STRIDE + 1]!;
            const dy = frame[a * AGENT_FRAME_STRIDE + 2]! - frame[b * AGENT_FRAME_STRIDE + 2]!;
            closest = Math.min(closest, Math.hypot(dx, dy));
          }
        }
        each?.();
      }
    },
    closestApproach: () => closest,
    /** The tick and light when car `i` first entered the junction. */
    entered(i: number): LaneEnterEvent {
      const event = entries.find(
        (e) => e.agent === i && graph.lanes[e.toLane]!.kind === 'connector',
      );
      if (!event) throw new Error(`Car ${i} never entered the junction`);
      return event;
    },
    slowest: (i: number) => slowest.get(i)!,
  };
}

describe('two-way stops', () => {
  it('make the minor road stop, then wait for a gap on the priority road', () => {
    const w = world({ control: 'stop', priorityRoadIds: ['re', 'rw'] });
    const minor = w.place('rn/b0', 30, 'rs/f0', 8);
    const major = w.place('rw/b0', 90, 're/f0', 13);
    w.run(400);
    expect(w.slowest(minor)).toBeLessThan(0.3);
    expect(w.slowest(major)).toBeGreaterThan(10);
    expect(w.entered(major).tick).toBeLessThan(w.entered(minor).tick);
  });

  it('default to the highest-class roads keeping going', () => {
    const network = cross({ control: 'stop' });
    network.roads[1]!.class = 'collector';
    network.roads[3]!.class = 'collector';
    const c = buildLaneGraph(network).nodes.find((n) => n.id === 'c')!;
    expect(c.priorityRoadIds).toEqual(['re', 'rw']);
    // All one class: the straightest pair keeps going, so the stop still stops someone.
    const even = buildLaneGraph(cross({ control: 'stop' })).nodes.find((n) => n.id === 'c')!;
    expect(even.priorityRoadIds).toHaveLength(2);
  });
});

describe('a long wait at a two-way stop', () => {
  /** Main-road cars about 3.2 s apart: never the gap of 4 s or more a crossing car needs. */
  const stream = (w: ReturnType<typeof world>, lane: string, to: string): number[] =>
    Array.from({ length: 40 }, (_, k) => w.place(lane, 60 + 45 * k, to, 13.9));
  const long: Arms = { lengthM: 2000 };

  it('ends with traffic that can stop comfortably letting the side street in', () => {
    const w = world({ control: 'stop', priorityRoadIds: ['re', 'rw'] }, long);
    const main = stream(w, 'rw/b0', 're/f0');
    const side = w.place('rn/b0', 2, 'rs/f0');
    let hardest = 0;
    let before = Array.from(w.sim.agents.v);
    w.run(400, () => {
      const now = Array.from(w.sim.agents.v);
      main.forEach((id) => {
        const i = w.sim.agents.id.indexOf(id);
        if (i >= 0) hardest = Math.min(hardest, (now[i]! - before[i]!) / 0.1);
      });
      before = now;
    });
    // 30 s after it stopped, with more cars still on their way.
    expect(w.entered(side).tick).toBeGreaterThan(300);
    expect(() => w.entered(main.at(-1)!)).toThrow();
    expect(w.closestApproach()).toBeGreaterThan(2.5);
    // Whoever held back braked as for an amber light, not in an emergency.
    expect(hardest).toBeLessThan(-1);
    expect(hardest).toBeGreaterThan(-3.5);
  });

  it('ends for a left turn off the main road too, which holds up everyone behind it', () => {
    const w = world({ control: 'stop', priorityRoadIds: ['re', 'rw'] }, long);
    const oncoming = stream(w, 're/b0', 'rw/f0');
    const left = w.place('rw/b0', 2, 'rn/f0');
    w.run(700);
    expect(w.entered(left).tick).toBeGreaterThan(300);
    expect(() => w.entered(oncoming.at(-1)!)).toThrow();
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('ends where nothing controls the junction too, for whoever came first', () => {
    const w = world({ control: 'none' }, long);
    stream(w, 're/b0', 'rw/f0');
    const left = w.place('rw/b0', 2, 'rn/f0');
    w.run(400);
    expect(w.entered(left).tick).toBeLessThan(400);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('lets the left turn go before the side street when both have waited', () => {
    const w = world({ control: 'stop', priorityRoadIds: ['re', 'rw'] }, long);
    stream(w, 're/b0', 'rw/f0');
    const left = w.place('rw/b0', 2, 'rn/f0');
    const side = w.place('rs/b0', 2, 'rn/f0');
    w.run(900);
    expect(w.entered(left).tick).toBeLessThan(w.entered(side).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });
});

describe('all-way stops', () => {
  it('let cars go in the order they stopped, with non-conflicting cars together', () => {
    const w = world({ control: 'all_way_stop' });
    const first = w.place('rn/b0', 15, 'rs/f0', 6);
    const opposite = w.place('rs/b0', 15, 'rn/f0', 6);
    const crossing = w.place('re/b0', 30, 'rw/f0', 6);
    w.run(400);
    for (const car of [first, opposite, crossing]) expect(w.slowest(car)).toBeLessThan(0.3);
    expect(Math.abs(w.entered(first).tick - w.entered(opposite).tick)).toBeLessThan(10);
    expect(w.entered(first).tick).toBeLessThan(w.entered(crossing).tick);
  });
});

describe('uncontrolled junctions', () => {
  it('make a car arriving together give way to the car on its right', () => {
    const w = world({ control: 'none' });
    // Heading west from the east, the car coming south from the north is on its right.
    const southbound = w.place('rn/b0', 25, 'rs/f0', 8);
    const westbound = w.place('re/b0', 25, 'rw/f0', 8);
    w.run(300);
    expect(w.entered(southbound).tick).toBeLessThan(w.entered(westbound).tick);
  });

  it('otherwise go first come, first served', () => {
    const w = world({ control: 'none' });
    const southbound = w.place('rn/b0', 45, 'rs/f0', 8);
    const westbound = w.place('re/b0', 8, 'rw/f0', 8);
    w.run(300);
    expect(w.entered(westbound).tick).toBeLessThan(w.entered(southbound).tick);
  });
});

describe('signals', () => {
  // The balanced plan runs east–west first, so north–south starts on red.
  it('make a left turn wait for oncoming traffic', () => {
    const w = world({ control: 'signal' });
    const left = w.place('rw/b0', 2, 'rn/f0');
    const oncoming = w.place('re/b0', 25, 'rw/f0', 12);
    w.run(200);
    expect(w.entered(oncoming).tick).toBeLessThan(w.entered(left).tick);
    expect(w.entered(left).signal).toBe(LaneSignal.green);
  });

  it('let a right turn go on red after a full stop', () => {
    const w = world({ control: 'signal' });
    const right = w.place('rn/b0', 20, 'rw/f0', 6);
    w.run(150);
    expect(w.slowest(right)).toBeLessThan(0.3);
    expect(w.entered(right).signal).toBe(LaneSignal.red);
  });

  it('hold everything else at red', () => {
    const w = world({ control: 'signal' });
    const through = w.place('rn/b0', 20, 'rs/f0', 6);
    w.run(150);
    expect(() => w.entered(through)).toThrow('never entered');
  });

  /**
   * A left turn waiting at the line from the west; oncoming through traffic
   * from the east at `v` m/s, `spacing` m apart (a new car every `every`
   * ticks, shifted by `shift`); and a southbound car waiting to go straight on
   * across the turn's path. East–west is green for ticks 0–200, then 3 s amber
   * and a 2 s all-red; north–south's green starts at tick 250.
   */
  function leftAgainstStream(v: number, spacing: number, every: number, shift: number) {
    const w = world({ control: 'signal' }, { lengthM: 300 });
    const left = w.place('rw/b0', 2, 'rn/f0');
    const cross = w.place('rn/b0', 2, 'rs/f0');
    const oncoming = w.graph.lanes.findIndex((l) => l.id === 're/b0');
    const start = w.sim.laneLengthM(oncoming) - 1;
    for (let before = 6 + (shift * spacing) / every; before < start; before += spacing) {
      w.place('re/b0', before, 'rw/f0', v);
    }
    const roomAtStart = () =>
      !w.sim.agents.lane.some((lane, k) => lane === oncoming && w.sim.agents.s[k]! < spacing);
    // Oncoming cars leave the map, so follow cars by id, not index.
    const at = (id: number) => w.sim.agents.id.indexOf(id);
    const inJunction = (id: number) =>
      w.graph.lanes[w.sim.agents.lane[at(id)]!]!.kind === 'connector';
    let tick = 0;
    let pulledAway = -1;
    let turned = -1;
    let crossed = -1;
    w.run(600, () => {
      if ((++tick + shift) % every === 0 && tick <= 300 && roomAtStart()) {
        w.place('re/b0', start, 'rw/f0', v);
      }
      if (pulledAway < 0 && w.sim.agents.v[at(left)]! > 0.5) pulledAway = tick;
      if (turned < 0 && inJunction(left)) turned = tick;
      if (crossed < 0 && at(cross) >= 0 && inJunction(cross)) crossed = tick;
    });
    return { v, shift, pulledAway, turned, crossed, closest: w.closestApproach() };
  }

  it('let a left turn waiting at the line finish on amber when oncoming traffic never leaves a gap', () => {
    // Oncoming traffic at IDM's following distance, past the end of the green:
    // never a 4 s gap. Fast (12 m/s every 2.2 s) or slow (5 m/s every 2.8 s, or
    // 3 m/s every 3.7 s, as a queue pulls away), and shifted in time, so the
    // turn can set off from early in the amber to late in the all-red.
    const streams = [
      { v: 12, spacing: 26.4, every: 22 },
      { v: 5, spacing: 14, every: 28 },
      { v: 3, spacing: 11, every: 37 },
    ];
    for (const { v, spacing, every } of streams) {
      for (let shift = 0; shift < every; shift += 2) {
        const result = leftAgainstStream(v, spacing, every, shift);
        const why = JSON.stringify(result);
        // It sets off in its own phase's amber or all-red (decided 2026-11-05)
        // and goes on, even past the next green; the cross street waits for it.
        expect(result.pulledAway, why).toBeGreaterThan(200);
        expect(result.pulledAway, why).toBeLessThanOrEqual(250);
        expect(result.turned, why).toBeGreaterThan(result.pulledAway);
        expect(result.turned - result.pulledAway, why).toBeLessThan(30);
        expect(result.crossed, why).toBeGreaterThan(result.turned);
        expect(result.closest, why).toBeGreaterThan(2.5);
      }
    }
  });

  it('make a left turn that reached the line on amber wait for its next green', () => {
    const w = world({ control: 'signal' });
    w.run(205);
    const late = w.place('rw/b0', 1, 'rn/f0');
    w.run(400);
    expect(w.entered(late).tick).toBeGreaterThanOrEqual(500);
    expect(w.entered(late).signal).toBe(LaneSignal.green);
  });
});

describe('short roads', () => {
  // A two-lane arterial with a two-way stop at c and a junction d `apart` m
  // east: 60 m leaves 43 m lanes between them, as the Roads tool's splits make.
  // Lanes are listed from the left: b0 goes straight or left, b1 straight or right.
  function shortRoad(apart = 60) {
    const road = (id: string, from: string, to: string, local = false): NetworkRoad => ({
      id,
      class: local ? 'local' : 'arterial',
      speedLimitKmh: local ? 40 : 60,
      fromNodeId: from,
      toNodeId: to,
      laneWidthM: 3.5,
      forward: local ? [{}] : [{}, {}],
      backward: local ? [{}] : [{}, {}],
    });
    const node = (id: string, x: number, y: number, extra: Partial<NetworkNode> = {}) => ({
      id,
      position: [x, y] as [number, number],
      control: 'none' as const,
      ...extra,
    });
    const graph = buildLaneGraph({
      version: 1,
      bounds: { minX: -300, minY: -300, maxX: apart + 340, maxY: 300 },
      nodes: [
        node('c', 0, 0, { control: 'stop', priorityRoadIds: ['rw', 'rcd'] }),
        node('d', apart, 0),
        node('w', -250, 0),
        node('e', apart + 290, 0),
        node('n', 0, -200),
        node('s', 0, 200),
        node('dn', apart, -200),
      ],
      roads: [
        road('rw', 'c', 'w'),
        road('rcd', 'c', 'd'),
        road('rde', 'd', 'e'),
        road('rn', 'c', 'n', true),
        road('rs', 'c', 's', true),
        road('rdn', 'd', 'dn', true),
      ],
      zones: [],
    });
    const sim = new Simulation(graph, 1, 0);
    const lane = (id: string) => graph.lanes.findIndex((l) => l.id === id);
    let closest = Number.POSITIVE_INFINITY;
    const firstIn = new Map<number, number>();
    return {
      sim,
      place: (id: string, before: number, options: Parameters<Simulation['addAgent']>[2]) =>
        sim.addAgent(id, sim.laneLengthM(lane(id)) - 1 - before, options),
      run(ticks: number) {
        for (let t = 0; t < ticks; t++) {
          sim.step();
          const frame = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
          sim.writeFrame(frame, new Uint8Array(sim.laneCount));
          for (let a = 0; a < sim.agentCount; a++) {
            const at = graph.lanes[sim.agents.lane[a]!]!;
            if (at.nodeId === 'c' && !firstIn.has(sim.agents.id[a]!)) {
              firstIn.set(sim.agents.id[a]!, sim.currentTick);
            }
            for (let b = a + 1; b < sim.agentCount; b++) {
              const dx = frame[a * AGENT_FRAME_STRIDE + 1]! - frame[b * AGENT_FRAME_STRIDE + 1]!;
              const dy = frame[a * AGENT_FRAME_STRIDE + 2]! - frame[b * AGENT_FRAME_STRIDE + 2]!;
              closest = Math.min(closest, Math.hypot(dx, dy));
            }
          }
        }
      },
      /** The tick car `id` entered junction c. */
      enteredC: (id: number) => firstIn.get(id) ?? Number.POSITIVE_INFINITY,
      closestApproach: () => closest,
    };
  }

  for (const [name, toLaneId] of [
    ['routed straight on', 'rw/f0'],
    // Routed right, but landing in the inner lane with no room to move over in 43 m.
    ['routed right from the wrong lane', 'rn/f0'],
    // Routed right at d, but in the inner lane and heading straight on: off its
    // route until it plans again on the road between d and c.
    ['missed its turn at the junction before', 'rdn/f0'],
  ] as const) {
    it(`make a left turn wait for oncoming traffic still past the junction before (${name})`, () => {
      const r = shortRoad();
      // Eastbound on the major road, turning left at c.
      const left = r.place('rw/b0', 2, { nextId: 'rw/b0>rn/f0' });
      // Westbound at 60 km/h, 5 m short of d: about 4 s from c's crossing, less
      // than the turn needs (5–5.5 s), and 65 m from c's line, closer than it
      // needs to stop (70 m), but not yet on the road between c and d.
      const oncoming = r.place('rde/b0', 5, {
        v: 16.7,
        desired: 1,
        nextId: 'rde/b0>rcd/b0',
        toLaneId,
      });
      r.run(300);
      expect(r.enteredC(oncoming)).toBeLessThan(r.enteredC(left));
      expect(r.closestApproach()).toBeGreaterThan(2.5);
    });
  }

  it('make a left turn wait for a car still turning onto the short road, slow through its turn', () => {
    const r = shortRoad();
    const left = r.place('rw/b0', 2, { nextId: 'rw/b0>rn/f0' });
    // Turning right at d onto the road between d and c at the turn's 5.6 m/s:
    // timed at that speed it seems 10 s away, but on the straight it speeds up
    // and is at c's crossing in about 4.5 s.
    const turning = r.sim.addAgent('rdn/b0>rcd/b1', 2, { v: 5.6, desired: 1, toLaneId: 'rw/f1' });
    r.run(300);
    expect(r.enteredC(turning)).toBeLessThan(r.enteredC(left));
    expect(r.closestApproach()).toBeGreaterThan(2.5);
  });

  it('let a side street cross when traffic past the junction before can stop on the approach', () => {
    // d 100 m east leaves 83 m lanes: room to stop from 60 km/h (70 m), as on an
    // ordinary road, where traffic still past d can wait for a car crossing.
    const r = shortRoad(100);
    // Northbound on the side street, straight across both directions after its stop.
    const minor = r.place('rs/b0', 0.5, { nextId: 'rs/b0>rn/f0' });
    // Westbound at 60 km/h, 5 m short of d: about 6.5 s from where the crossing
    // meets westbound traffic on the far side, inside its gap (about 7.6 s).
    const oncoming = r.place('rde/b0', 5, {
      v: 16.7,
      desired: 1,
      nextId: 'rde/b0>rcd/b0',
      toLaneId: 'rw/f0',
    });
    r.run(400);
    expect(r.enteredC(minor)).toBeLessThan(r.enteredC(oncoming));
    expect(r.closestApproach()).toBeGreaterThan(2.5);
  });
});

describe('roundabouts', () => {
  it('make entering cars give way to the ring', () => {
    const w = world({ control: 'roundabout', roundaboutRadiusM: 15 });
    const ring = w.graph.lanes.filter((lane) => lane.id.startsWith('c/ring:')).map((l) => l.id);
    const joins = ring.find((id) => id.startsWith('c/ring:rn.in>'))!;
    const feeds = ring.find((id) => id.endsWith('>rn.in'))!;
    const circulating = w.sim.addAgent(feeds, 0.5, { v: 6, nextId: joins });
    const entering = w.place('rn/b0', 4, 'c/ring', 4);
    w.run(200);
    const passed = w.entered(circulating);
    expect(w.graph.lanes[passed.toLane]!.id).toBe(joins);
    expect(passed.tick).toBeLessThan(w.entered(entering).tick);
  });
});

describe('regressions from review (!30)', () => {
  it('stop a car from 130 km/h for a red light and a stop sign', () => {
    for (const control of ['signal', 'stop'] as const) {
      const centre = control === 'stop' ? { control, priorityRoadIds: ['re', 'rw'] } : { control };
      const w = world(centre, { lengthM: 400, speedKmh: 130 });
      // Northbound, straight on: red for the first phase, a minor road at the stop.
      const fast = w.place('rs/b0', 300, 'rn/f0', 36);
      w.run(control === 'signal' ? 200 : 400);
      expect(w.slowest(fast)).toBeLessThan(0.3);
      if (control === 'signal') expect(() => w.entered(fast)).toThrow('never entered');
    }
  });

  it('make a car held at the line decide again rather than enter on red', () => {
    const phase = (fromRoadId: string, greenS: number) => ({
      green: [{ fromRoadId, movements: ['through' as const] }],
      greenS,
      amberS: 3,
      allRedS: 1,
    });
    const w = world({
      control: 'signal',
      signalPlan: { offsetS: 0, phases: [phase('rw', 0.2), phase('rn', 20)] },
    });
    // A car already in the junction holds up the one at the line through the short green.
    // Before the fix it stayed committed and entered on red at tick 45. Now it decides
    // again at amber, and since it can stop it must, so it waits; a 0.2 s green in a
    // 28 s cycle never gives it time to get going.
    w.sim.addAgent('rw/b0>re/f0', 0.5, { nextId: 're/f0' });
    const held = w.place('rw/b0', 1, 're/f0');
    w.run(400);
    expect(() => w.entered(held)).toThrow('never entered');
  });

  it('let only one of two crossing movements green together go at a time', () => {
    const through = (fromRoadId: string) => ({ fromRoadId, movements: ['through' as const] });
    const w = world({
      control: 'signal',
      signalPlan: {
        offsetS: 0,
        phases: [
          { green: [through('rn'), through('re')], greenS: 30, amberS: 3, allRedS: 1 },
          { green: [through('rs'), through('rw')], greenS: 30, amberS: 3, allRedS: 1 },
        ],
      },
    });
    const southbound = w.place('rn/b0', 25, 'rs/f0', 8);
    const westbound = w.place('re/b0', 25, 'rw/f0', 8);
    w.run(300);
    // Equal rank, so they take turns; the car on the right goes first.
    expect(w.entered(westbound).tick - w.entered(southbound).tick).toBeGreaterThan(10);
  });

  it('keep all-way stop order when stops are a little under a second apart', () => {
    const w = world({ control: 'all_way_stop' });
    // These stop at ticks 43, 50, 57 and 62: close enough to chain, far enough apart to order.
    const cars = [
      w.place('rn/b0', 6, 'rs/f0'),
      w.place('re/b0', 8, 'rw/f0'),
      w.place('rs/b0', 10, 'rn/f0'),
      w.place('rw/b0', 12, 're/f0'),
    ];
    w.run(400);
    const ticks = cars.map((car) => w.entered(car).tick);
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
  });
});

describe('regressions from the multi-lane probe (!30)', () => {
  // A long run on a grid with two-lane arterials found cars driving through each
  // other inside junctions, which the one-lane spike and these tests had missed.

  it('slow for a turn before the junction, not inside it', () => {
    const w = world({ control: 'none' });
    // Eastbound at 50 km/h, turning right (south), where the limit is 20 km/h.
    const car = w.place('rw/b0', 150, 'rs/f0', 13.9);
    let entrySpeed = Number.NaN;
    let hardest = 0;
    let before = 13.9;
    w.run(300, () => {
      const { lane, v } = w.sim.agents;
      const turning = w.graph.lanes[lane[car]!]!.kind === 'connector';
      if (turning && Number.isNaN(entrySpeed)) entrySpeed = v[car]!;
      hardest = Math.min(hardest, (v[car]! - before) / 0.1);
      before = v[car]!;
    });
    expect(entrySpeed).toBeLessThan(20 / 3.6 + 0.3);
    expect(hardest).toBeGreaterThan(-2.5);
  });

  it('make a left turn out of a stop wait for a gap it can actually merge into', () => {
    const w = world({ control: 'stop', priorityRoadIds: ['re', 'rw'] });
    // Northbound from the minor road, turning left (west) into the westbound lane.
    const left = w.place('rs/b0', 2, 'rw/f0');
    // Westbound, 60 m out at 50 km/h: well over the old 4 s gap away, but a left turn
    // from a standstill needs nearly 6 s to get into that lane, plus a second's margin.
    const major = w.place('re/b0', 60, 'rw/f0', 13.9);
    let hardest = 0;
    let before = 13.9;
    let clear = false;
    w.run(400, () => {
      const { lane, s, v } = w.sim.agents;
      // Until it is well past the junction: the road's far end is a dead end to slow for.
      clear ||= w.graph.lanes[lane[major]!]!.id === 'rw/f0' && s[major]! > 60;
      if (!clear) hardest = Math.min(hardest, (v[major]! - before) / 0.1);
      before = v[major]!;
    });
    expect(w.entered(major).tick).toBeLessThan(w.entered(left).tick);
    // The car with right of way never had to brake for it.
    expect(hardest).toBeGreaterThan(-0.5);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('make a fast car judge a gap at the speed it will turn at, not the speed it has', () => {
    const w = world({ control: 'signal' }, { lengthM: 300, speedKmh: 60 });
    // 55 m out at 54 km/h, as after a late change into the turn lane: it slows to
    // 25 km/h for the turn, so it needs over 7 s to clear the oncoming lane, not 5.
    const left = w.place('rw/b0', 55, 'rn/f0', 15);
    // About 6.5 s from the conflict point.
    const oncoming = w.place('re/b0', 100, 'rw/f0', 13.5);
    w.run(300);
    expect(w.entered(oncoming).tick).toBeLessThan(w.entered(left).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('make a left turn give way to oncoming traffic arriving together where nothing controls the junction', () => {
    const w = world({ control: 'none' });
    // From the west turning left (north), a few ticks ahead of a car from the east going
    // straight: they arrive together, and the left turn waits.
    const left = w.place('rw/b0', 22, 'rn/f0', 8);
    const oncoming = w.place('re/b0', 25, 'rw/f0', 8);
    w.run(300);
    expect(w.entered(oncoming).tick).toBeLessThan(w.entered(left).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('make a car leaving a roundabout stay behind one that went on round, until their paths part', () => {
    const w = world({ control: 'roundabout' });
    const exit = 'c/ring>re/f0';
    const before = w.graph.lanes.find((lane) => lane.successorIds.includes(exit))!;
    const onward = before.successorIds.find((id) => id !== exit)!;
    // A car that went on round has stopped just past the branch, its rear still over it.
    w.sim.addAgent(onward, 2.3, { desired: 0 });
    w.sim.addAgent(before.id, 1, { v: 5, nextId: exit });
    w.run(200);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('let a car committed to its turn keep it when the order shifts as they approach', () => {
    const w = world({ control: 'none' }, { speedKmh: 40 });
    // The left turn is ahead and commits, then slows for the turn while the oncoming
    // car pulls away: their arrival times draw level. It still goes first.
    const left = w.place('rw/b0', 44, 'rn/f0', 9.6);
    const oncoming = w.place('re/b0', 34, 'rw/f0', 5);
    w.run(300);
    expect(w.entered(left).tick).toBeLessThan(w.entered(oncoming).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('make a left turn give way to an oncoming car that stopped at the same moment at an all-way stop', () => {
    const w = world({ control: 'all_way_stop' });
    const left = w.place('rw/b0', 2, 'rn/f0');
    const oncoming = w.place('re/b0', 2, 'rw/f0');
    w.run(400);
    expect(w.entered(oncoming).tick).toBeLessThan(w.entered(left).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('make a left turn wait at the start of green for the oncoming car pulling away', () => {
    const w = world({ control: 'signal' });
    // North–south starts on red, so both wait at the line. Before the fix, a stopped
    // car counted as 2 m/s, so it seemed 6 s away, and both set off together.
    const left = w.place('rs/b0', 2, 'rw/f0');
    const oncoming = w.place('rn/b0', 2, 'rs/f0');
    w.run(800);
    expect(w.entered(oncoming).signal).toBe(LaneSignal.green);
    expect(w.entered(oncoming).tick).toBeLessThan(w.entered(left).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('let opposing left turns go rather than wait for the cars queued behind each other', () => {
    const w = world({ control: 'signal' });
    const lefts = [w.place('rs/b0', 2, 'rw/f0'), w.place('rn/b0', 2, 're/f0')];
    const behind = [w.place('rs/b0', 9, 'rn/f0'), w.place('rn/b0', 9, 'rs/f0')];
    w.run(1200);
    for (const car of [...lefts, ...behind]) expect(w.entered(car).tick).toBeGreaterThan(0);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('keep a car clear of the whole stretch where two paths cross at a shallow angle', () => {
    // Codex's second review of !30: with a crossing point plus 1 m, a car could pull
    // across just behind another where the paths stay close, and the cars touched.
    const w = world({ control: 'none' });
    // Southbound turning left (east) goes first; westbound straight on follows across the
    // end of its turn, where the paths run close together.
    const left = w.place('rn/b0', 2, 're/f0');
    const westbound = w.place('re/b0', 22, 'rw/f0', 8);
    w.run(300);
    expect(w.entered(left).tick).toBeLessThan(w.entered(westbound).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('keep cars apart through the first 30 s of the demo spike', () => {
    // Without following a car that left the same lane by another turn until their
    // paths part, two cars here touched at tick 177.
    const sim = new Simulation(buildSpikeGrid(), SPIKE_DEFAULT_SEED, SPIKE_DEFAULT_AGENTS);
    const frame = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
    const signals = new Uint8Array(sim.laneCount);
    let closest = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 300; t++) {
      sim.step();
      sim.writeFrame(frame, signals);
      const cells = new Map<string, number[]>();
      for (let i = 0; i < sim.agentCount; i++) {
        const key = `${Math.floor(frame[i * AGENT_FRAME_STRIDE + 1]! / 5)},${Math.floor(frame[i * AGENT_FRAME_STRIDE + 2]! / 5)}`;
        cells.set(key, [...(cells.get(key) ?? []), i]);
      }
      for (const [key, list] of cells) {
        const [cx, cy] = key.split(',').map(Number) as [number, number];
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (const j of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
              for (const i of list) {
                if (j <= i) continue;
                const ex = frame[i * AGENT_FRAME_STRIDE + 1]! - frame[j * AGENT_FRAME_STRIDE + 1]!;
                const ey = frame[i * AGENT_FRAME_STRIDE + 2]! - frame[j * AGENT_FRAME_STRIDE + 2]!;
                closest = Math.min(closest, Math.hypot(ex, ey));
              }
            }
          }
        }
      }
    }
    expect(closest).toBeGreaterThan(2.5);
  });

  it('make a car starting on green give way to one still clearing the last amber', () => {
    // Codex's crash probe found a car committed on amber entering after its light
    // turned red, and the cross traffic, now green, going straight into it.
    const through = (fromRoadId: string) => ({ fromRoadId, movements: ['through' as const] });
    const w = world(
      {
        control: 'signal',
        signalPlan: {
          offsetS: 0,
          phases: [
            { green: [through('rw'), through('re')], greenS: 10, amberS: 3, allRedS: 0 },
            { green: [through('rn'), through('rs')], greenS: 20, amberS: 3, allRedS: 0 },
          ],
        },
      },
      { lengthM: 300, speedKmh: 60 },
    );
    // At 60 km/h, 62 m out when the amber starts: too close to stop comfortably, so it
    // goes, and with no all-red it reaches the junction a second into north–south's green.
    const late = w.place('rw/b0', 229, 're/f0', 16.7);
    w.run(130);
    // Arriving at 36 km/h just as its light turns green, too close to stop comfortably:
    // left alone it would reach the middle just as the late car does.
    const arriving = w.place('rs/b0', 7, 'rn/f0', 10);
    w.run(300);
    expect(w.entered(late).signal).toBe(LaneSignal.red);
    expect(w.entered(late).tick).toBeLessThan(w.entered(arriving).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });

  it('make oncoming traffic starting on green give way to a left turn committed on its arrow', () => {
    // The "Add left-turn arrow" preset's lefts stay green into the main phase
    // (decision 24), so a left turn can commit in the arrow's last moment. The
    // probe found oncoming cars pulling away on their new green into it: a car
    // with right of way must still wait for one committed to crossing its path.
    // No amber or all-red here, the hardest case: the arrow hands straight over.
    const all = ['left', 'through', 'right'] as const;
    const plan = {
      offsetS: 0,
      phases: [
        {
          green: [{ fromRoadId: 'rw', movements: ['left' as const] }],
          greenS: 10,
          amberS: 0,
          allRedS: 0,
        },
        {
          green: [
            { fromRoadId: 'rw', movements: [...all] },
            { fromRoadId: 're', movements: [...all] },
          ],
          greenS: 20,
          amberS: 3,
          allRedS: 0,
        },
        {
          green: [
            { fromRoadId: 'rn', movements: [...all] },
            { fromRoadId: 'rs', movements: [...all] },
          ],
          greenS: 10,
          amberS: 3,
          allRedS: 2,
        },
      ],
    };
    let handedOver = 0;
    for (let at = 60; at <= 100; at += 4) {
      const w = world({ control: 'signal', signalPlan: plan });
      // Oncoming traffic waits at its line for the main green at tick 100.
      const oncoming = w.place('re/b0', 1, 'rw/f0');
      w.run(at);
      const left = w.place('rw/b0', 40, 'rn/f0', 11);
      w.run(300);
      const why = JSON.stringify({ at, left: w.entered(left), oncoming: w.entered(oncoming) });
      expect(w.closestApproach(), why).toBeGreaterThan(2.5);
      if (w.entered(left).tick >= 100 && w.entered(left).tick < w.entered(oncoming).tick) {
        handedOver++;
      }
    }
    // Some runs commit just before the change and enter just after it.
    expect(handedOver).toBeGreaterThan(0);
  });

  it('decide the same at a busy signal whatever order the lanes are listed in', () => {
    // Codex's re-check (note 3192): late-amber decisions read commitments while the
    // same pass was updating them, so they could depend on which lane came first.
    const through = (fromRoadId: string) => ({ fromRoadId, movements: ['through' as const] });
    const centre: Partial<NetworkNode> = {
      control: 'signal',
      signalPlan: {
        offsetS: 0,
        phases: [
          { green: [through('rw'), through('re')], greenS: 8, amberS: 3, allRedS: 0 },
          { green: [through('rn'), through('rs')], greenS: 8, amberS: 3, allRedS: 0 },
        ],
      },
    };
    const run = (reverse: boolean): string[] => {
      const built = buildLaneGraph(cross(centre, { lengthM: 300, speedKmh: 60 }));
      const graph = reverse ? { ...built, lanes: [...built.lanes].reverse() } : built;
      const entries: string[] = [];
      const sim = new Simulation(graph, 1, 0, {
        onLaneEnter: (e) => entries.push(`${e.tick} ${e.agent} ${graph.lanes[e.toLane]!.id}`),
      });
      const length = (id: string) => sim.laneLengthM(graph.lanes.findIndex((l) => l.id === id));
      const approaches = [
        ['rw/b0', 're/f0'],
        ['re/b0', 'rw/f0'],
        ['rn/b0', 'rs/f0'],
        ['rs/b0', 'rn/f0'],
      ] as const;
      approaches.forEach(([lane, to], a) => {
        for (let k = 0; k < 5; k++) {
          const s = length(lane) - 1 - (40 + 37 * k + 11 * a);
          sim.addAgent(lane, s, { v: 16.7, nextId: `${lane}>${to}` });
        }
      });
      for (let t = 0; t < 1500; t++) sim.step();
      return entries;
    };
    const asBuilt = run(false);
    expect(asBuilt.length).toBeGreaterThan(40);
    expect(run(true)).toEqual(asBuilt);
  });

  it('make a left turn give way to an oncoming right turn into the same road', () => {
    const w = world({ control: 'signal' });
    const left = w.place('rw/b0', 2, 'rn/f0');
    const right = w.place('re/b0', 70, 'rn/f0', 13.9);
    w.run(400);
    expect(w.entered(right).tick).toBeLessThan(w.entered(left).tick);
    expect(w.closestApproach()).toBeGreaterThan(2.5);
  });
});

describe('room past the junction', () => {
  /** Three cars stopped at the start of the lane east out of c, and a car coming in from the west. */
  function blocked(firstImpatient: boolean) {
    const w = world({ control: 'none' });
    const placeQueue = () => {
      for (const s of [6, 13, 20]) w.sim.addAgent('re/f0', s);
    };
    if (!firstImpatient) placeQueue();
    const arriving = w.place('rw/b0', 8, 're/f0', 5);
    if (firstImpatient) placeQueue();
    return { w, arriving };
  }

  it('keeps most drivers out of a junction they cannot clear', () => {
    const { w, arriving } = blocked(false);
    expect(isImpatient(w.sim.agents.id[arriving]!)).toBe(false);
    w.run(1);
    expect(w.sim.junctionGate(arriving)).toBe(false);
  });

  it('lets about one driver in ten block it anyway', () => {
    const { w, arriving } = blocked(true);
    expect(isImpatient(w.sim.agents.id[arriving]!)).toBe(true);
    w.run(1);
    expect(w.sim.junctionGate(arriving)).toBe(true);
    const impatient = Array.from({ length: 1000 }, (_, id) => isImpatient(id)).filter(Boolean);
    expect(impatient.length).toBeGreaterThan(80);
    expect(impatient.length).toBeLessThan(120);
  });
});
