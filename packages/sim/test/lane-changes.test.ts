import {
  AGENT_FRAME_STRIDE,
  AgentFlag,
  type LaneGraph,
  type NetworkLane,
  type NetworkNode,
  type NetworkRoad,
  type RoadNetwork,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { buildLaneGroups } from '../src/lane-groups';
import { buildLaneGraph } from '../src/network-graph';
import { Simulation, type LaneEnterEvent } from '../src/simulation';

// Lane changes (A9) on a corridor: node c at the origin, a two-lane-each-way
// road from w (west) into c and on to e (east), and one-lane roads north (rn)
// and south (rs). Lanes into c from the west are rw/f0 (left) and rw/f1
// (right): the left lane also turns left, the right lane also turns right.

interface Corridor {
  westM?: number;
  /** The lanes running east into c, from the left. */
  westLanes?: NetworkLane[];
  centre?: Partial<NetworkNode>;
}

function corridor({ westM = 600, westLanes = [{}, {}], centre = {} }: Corridor = {}): RoadNetwork {
  const road = (
    id: string,
    from: string,
    to: string,
    forward: NetworkLane[],
    backward: NetworkLane[],
  ): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward,
    backward,
  });
  const far = (id: string, x: number, y: number): NetworkNode => ({
    id,
    position: [x, y],
    control: 'none',
  });
  return {
    version: 1,
    bounds: { minX: -westM - 50, minY: -350, maxX: 450, maxY: 350 },
    nodes: [
      { id: 'c', position: [0, 0], control: 'none', ...centre },
      far('w', -westM, 0),
      far('e', 400, 0),
      far('n', 0, -300),
      far('s', 0, 300),
    ],
    roads: [
      road('rw', 'w', 'c', westLanes, [{}, {}]),
      road('re', 'c', 'e', [{}, {}], [{}, {}]),
      road('rn', 'c', 'n', [{}], [{}]),
      road('rs', 'c', 's', [{}], [{}]),
    ],
    zones: [],
  };
}

function world(network: RoadNetwork) {
  const graph = buildLaneGraph(network);
  const entries: LaneEnterEvent[] = [];
  const sim = new Simulation(graph, 1, 0, { onLaneEnter: (event) => entries.push(event) });
  const index = (id: string) => graph.lanes.findIndex((lane) => lane.id === id);
  const laneId = (lane: number) => graph.lanes[lane]!.id;
  const overlaps: string[] = [];
  const lanesOf = new Map<number, Set<string>>();
  return {
    graph,
    sim,
    index,
    /** A car `before` metres short of the stop line on `lane`, heading onto road `exit`. */
    place(lane: string, before: number, exit: string, v = 0, desired = 1): number {
      const s = sim.laneLengthM(index(lane)) - 1 - before;
      return sim.addAgent(lane, s, { v, exitRoadId: exit, desired });
    },
    /** Runs `ticks`, checking every lane for overlapping cars and noting every lane each car used. */
    run(ticks: number, each?: () => void) {
      for (let t = 0; t < ticks; t++) {
        sim.step();
        const { lane, s, length } = sim.agents;
        const byLane = new Map<number, number[]>();
        lane.forEach((l, i) => {
          byLane.set(l, [...(byLane.get(l) ?? []), i]);
          const used = lanesOf.get(i) ?? new Set<string>();
          used.add(laneId(l));
          lanesOf.set(i, used);
        });
        for (const [l, cars] of byLane) {
          cars.sort((a, b) => s[b]! - s[a]!);
          for (let k = 1; k < cars.length; k++) {
            const gap = s[cars[k - 1]!]! - length[cars[k - 1]!]! - s[cars[k]!]!;
            if (gap < 0) {
              overlaps.push(`tick ${sim.currentTick} lane ${laneId(l)}: ${gap.toFixed(2)} m`);
            }
          }
        }
        each?.();
      }
    },
    overlaps,
    used: (i: number) => [...(lanesOf.get(i) ?? [])],
    lane: (i: number) => laneId(sim.agents.lane[i]!),
    /** The connector car `i` took through c. */
    crossed(i: number): string | undefined {
      const event = entries.find(
        (e) => e.agent === i && graph.lanes[e.toLane]!.kind === 'connector',
      );
      return event && laneId(event.toLane);
    },
    enteredAt(i: number): number {
      const event = entries.find(
        (e) => e.agent === i && graph.lanes[e.toLane]!.kind === 'connector',
      );
      return event?.tick ?? Number.POSITIVE_INFINITY;
    },
    flags(i: number): number {
      const out = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(out, new Uint8Array(sim.laneCount));
      return out[i * AGENT_FRAME_STRIDE + 6]!;
    },
    position(i: number): [number, number] {
      const out = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(out, new Uint8Array(sim.laneCount));
      return [out[i * AGENT_FRAME_STRIDE + 1]!, out[i * AGENT_FRAME_STRIDE + 2]!];
    },
  };
}

describe('lane groups', () => {
  const groupsOf = (graph: LaneGraph) => {
    const laneIndex = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
    const groups = buildLaneGroups(graph, laneIndex);
    const at = (id: string) => laneIndex.get(id)!;
    return { groups, at, graph };
  };

  it('groups lanes running the same way along a road, from the left', () => {
    const { groups, at } = groupsOf(buildLaneGraph(corridor()));
    const g = groups.group[at('rw/f0')]!;
    expect(groups.group[at('rw/f1')]).toBe(g);
    expect(groups.group[at('rw/b0')]).not.toBe(g);
    expect(Array.from(groups.lanes[g]!)).toEqual([at('rw/f0'), at('rw/f1')]);
    expect(groups.order[at('rw/f0')]).toBe(0);
    expect(groups.order[at('rw/f1')]).toBe(1);
    // Connectors belong to no group.
    expect(groups.group[at('rw/f0>re/f0')]).toBe(-1);
  });

  it('knows which lanes lead to each road beyond the junction', () => {
    const { groups, at } = groupsOf(buildLaneGraph(corridor()));
    const north = groups.group[at('rn/f0')]!;
    const east = groups.group[at('re/f0')]!;
    const south = groups.group[at('rs/f0')]!;
    expect(groups.toward[at('rw/f0')]!.get(north)).toBe(at('rw/f0>rn/f0'));
    expect(groups.toward[at('rw/f0')]!.has(south)).toBe(false);
    expect(groups.toward[at('rw/f1')]!.get(south)).toBe(at('rw/f1>rs/f0'));
    expect(groups.toward[at('rw/f1')]!.has(north)).toBe(false);
    expect(groups.toward[at('rw/f1')]!.has(east)).toBe(true);
    const exits = Array.from(groups.exits[groups.group[at('rw/f0')]!]!);
    expect(exits.sort()).toEqual([north, east, south].sort());
  });

  it('puts a left-turn bay first', () => {
    const network = corridor({ westLanes: [{ bayLengthM: 50, arrows: ['left'] }, {}, {}] });
    const { groups, at } = groupsOf(buildLaneGraph(network));
    expect(groups.order[at('rw/fL')]).toBe(0);
    expect(groups.order[at('rw/f1')]).toBe(2);
  });

  it('orders lanes by where they lie, not by id or list order', () => {
    // Swap the ids of the two lanes into c from the west, and reverse the lane list.
    const built = buildLaneGraph(corridor());
    const swap = (id: string) =>
      id.replace(/rw\/f([01])/g, (_, k: string) => `rw/f${k === '0' ? '1' : '0'}`);
    const graph: LaneGraph = {
      ...built,
      lanes: built.lanes
        .map((lane) => ({ ...lane, id: swap(lane.id), successorIds: lane.successorIds.map(swap) }))
        .reverse(),
      roads: built.roads.map((road) => ({ ...road, laneIds: road.laneIds.map(swap) })),
    };
    const { groups, at } = groupsOf(graph);
    // The lane now called rw/f1 is the left one.
    expect(groups.order[at('rw/f1')]).toBe(0);
    expect(groups.order[at('rw/f0')]).toBe(1);
  });

  it('finds every exit of a roundabout through its ring', () => {
    const network = corridor({ centre: { control: 'roundabout' } });
    const { groups, at, graph } = groupsOf(buildLaneGraph(network));
    const exits = Array.from(groups.exits[groups.group[at('rw/f0')]!]!);
    const roads = exits.map((g) => graph.lanes[groups.lanes[g]![0]!]!.roadId).sort();
    expect(roads).toEqual(['re', 'rn', 'rs', 'rw']);
  });
});

describe('lane changes', () => {
  it('passes a slow car on the left, then moves back right', () => {
    const w = world(corridor());
    const slow = w.place('rw/f1', 380, 're', 7, 0.5);
    const fast = w.place('rw/f1', 430, 're', 12, 1);
    w.run(500);
    expect(w.overlaps).toEqual([]);
    expect(w.used(fast)).toContain('rw/f0');
    expect(w.enteredAt(fast)).toBeLessThan(w.enteredAt(slow));
    // Back in the right lane once past: drivers who aren't passing keep right.
    expect(w.crossed(fast)).toBe('rw/f1>re/f1');
  });

  it('passes on the right when the slow car stays left', () => {
    const w = world(corridor());
    // The slow car turns left soon, so it keeps to the left lane.
    const slow = w.place('rw/f0', 140, 'rn', 6, 0.4);
    const fast = w.place('rw/f0', 200, 're', 12, 1);
    w.run(400);
    expect(w.overlaps).toEqual([]);
    expect(w.used(slow)).toEqual(['rw/f0', 'rw/f0>rn/f0', 'rn/f0']);
    expect(w.used(fast)).toContain('rw/f1');
    expect(w.enteredAt(fast)).toBeLessThan(w.enteredAt(slow));
  });

  it('keeps right on an empty road', () => {
    const w = world(corridor());
    const car = w.place('rw/f0', 500, 're', 12);
    w.run(100);
    expect(w.lane(car)).toBe('rw/f1');
  });

  it('lets a faster car in the next lane go by before moving over', () => {
    const w = world(corridor());
    // Closing on a car that has almost stopped, so moving over would gain it a lot...
    w.place('rw/f1', 400, 're', 0, 0.05);
    const blocked = w.place('rw/f1', 420, 're', 8, 1);
    // ...but a fast car is coming up in the left lane, and would have to brake hard.
    const fast = w.place('rw/f0', 450, 're', 13.9, 1.1);
    let startedBehind: boolean | undefined;
    let hardest = 0;
    let before = w.sim.agents.v[fast]!;
    w.run(400, () => {
      const { s, v } = w.sim.agents;
      if (w.sim.laneChange(blocked).from >= 0 && startedBehind === undefined) {
        startedBehind = s[fast]! - 4.5 - s[blocked]! >= 1;
      }
      if (w.lane(fast).startsWith('rw/')) hardest = Math.min(hardest, (v[fast]! - before) / 0.1);
      before = v[fast]!;
    });
    expect(w.overlaps).toEqual([]);
    expect(w.used(blocked)).toContain('rw/f0');
    // It pulled out only once the fast car had passed, so that car never had to brake.
    expect(startedBehind).toBe(true);
    expect(hardest).toBeGreaterThan(-0.5);
  });

  it('moves into the left lane for a left turn, signalling first', () => {
    const w = world(corridor());
    const car = w.place('rw/f1', 140, 'rn', 12);
    let signalled = 0;
    let glideStart = -1;
    w.run(300, () => {
      const change = w.sim.laneChange(car);
      if (change.toward >= 0) {
        signalled++;
        expect(w.flags(car) & AgentFlag.indicatingLeft).toBeTruthy();
      }
      if (change.from >= 0 && glideStart < 0) glideStart = w.sim.currentTick;
      if (change.from >= 0) expect(w.flags(car) & AgentFlag.indicatingLeft).toBeTruthy();
    });
    expect(signalled).toBeGreaterThanOrEqual(10);
    expect(glideStart).toBeGreaterThan(0);
    expect(w.crossed(car)).toBe('rw/f0>rn/f0');
  });

  it('glides across smoothly, still taking room in the lane it is leaving', () => {
    const w = world(corridor());
    // A slow car moving left, followed closely by a faster one that stays right.
    const car = w.place('rw/f1', 140, 'rn', 7, 0.5);
    const behind = w.place('rw/f1', 152, 're', 7, 1.1);
    let last = w.position(car);
    let largestStep = 0;
    let largestSideways = 0;
    let glideTicks = 0;
    w.run(300, () => {
      const now = w.position(car);
      if (w.sim.laneChange(car).from >= 0) {
        glideTicks++;
        const { v, s } = w.sim.agents;
        largestStep = Math.max(largestStep, Math.hypot(now[0] - last[0], now[1] - last[1]));
        // The road runs east, so a sideways step is a change in y.
        largestSideways = Math.max(largestSideways, Math.abs(now[1] - last[1]));
        expect(Math.hypot(now[0] - last[0], now[1] - last[1])).toBeLessThan(v[car]! * 0.1 + 0.25);
        // The car behind in the old lane keeps following the gliding car until it has
        // gone (the road is straight, so both lanes measure alike).
        expect(s[car]! - 4.5 - s[behind]!).toBeGreaterThan(0);
        expect(v[behind]!).toBeLessThan(v[car]! + 0.5);
      }
      last = now;
    });
    expect(glideTicks).toBeGreaterThanOrEqual(24);
    // 3.5 m over 2.5 s, eased: at most 1.5 × 3.5 / 25 = 0.21 m a tick sideways.
    expect(largestSideways).toBeLessThan(0.22);
    expect(largestSideways).toBeGreaterThan(0.15);
    expect(largestStep).toBeGreaterThan(0);
    expect(w.crossed(car)).toBe('rw/f0>rn/f0');
  });

  it('waits for a turn bay to begin before moving into it', () => {
    const network = corridor({ westLanes: [{ bayLengthM: 50, arrows: ['left'] }, {}, {}] });
    const w = world(network);
    const car = w.place('rw/f0', 140, 'rn', 10);
    const through = w.index('rw/f0');
    // How far before the line the car was in its old lane when it began to glide.
    let toLine = Number.POSITIVE_INFINITY;
    let glideAt = Number.POSITIVE_INFINITY;
    w.run(300, () => {
      if (w.sim.laneChange(car).from >= 0 && glideAt === Number.POSITIVE_INFINITY) glideAt = toLine;
      const { lane, s } = w.sim.agents;
      if (lane[car] === through) toLine = w.sim.laneLengthM(through) - s[car]!;
    });
    expect(w.used(car)).toContain('rw/fL');
    // The bay is 50 m long, and the whole car must be alongside it.
    expect(glideAt).toBeLessThanOrEqual(50 - 4.5 + 1);
    expect(glideAt).toBeGreaterThan(20);
    expect(w.crossed(car)).toBe('rw/fL>rn/f0');
  });

  it('gets let in by moving traffic in the lane it needs', () => {
    const w = world(corridor());
    // A line of cars in the left lane, 20 m apart at 12 m/s: no gap is safe to cut into as it is.
    const line = Array.from({ length: 10 }, (_, k) => w.place('rw/f0', 40 + 20 * k, 're', 12, 0.9));
    const car = w.place('rw/f1', 130, 'rn', 12, 0.9);
    let hardest = 0;
    let before = [...w.sim.agents.v];
    w.run(400, () => {
      const { lane, v } = w.sim.agents;
      line.forEach((j) => {
        if (lane[j] === w.index('rw/f0')) hardest = Math.min(hardest, (v[j]! - before[j]!) / 0.1);
      });
      before = [...v];
    });
    expect(w.overlaps).toEqual([]);
    expect(w.crossed(car)).toBe('rw/f0>rn/f0');
    // It got in partway along the line, not just behind the last car...
    expect(line.filter((j) => w.enteredAt(j) > w.enteredAt(car)).length).toBeGreaterThanOrEqual(3);
    // ...because the car behind eased off early instead of braking hard once it cut in.
    expect(hardest).toBeGreaterThanOrEqual(-2.5);
  });

  it('misses its turn instead of stopping when the lane it needs is jammed', () => {
    // Left turns from the west wait for phase 2; through traffic is green first.
    const centre: Partial<NetworkNode> = {
      control: 'signal',
      signalPlan: {
        offsetS: 0,
        phases: [
          {
            green: [
              { fromRoadId: 'rw', movements: ['through', 'right'] },
              { fromRoadId: 're', movements: ['left', 'through', 'right'] },
            ],
            greenS: 60,
            amberS: 3,
            allRedS: 2,
          },
          {
            green: [
              { fromRoadId: 'rn', movements: ['left', 'through', 'right'] },
              { fromRoadId: 'rs', movements: ['left', 'through', 'right'] },
              { fromRoadId: 'rw', movements: ['left'] },
            ],
            greenS: 30,
            amberS: 3,
            allRedS: 2,
          },
        ],
      },
    };
    const w = world(corridor({ centre }));
    // A packed queue of left-turners, stopped at their red.
    for (let k = 0; k < 20; k++) w.place('rw/f0', 2 + 6.6 * k, 'rn');
    const car = w.place('rw/f1', 250, 'rn', 12);
    let slowest = Number.POSITIVE_INFINITY;
    w.run(400, () => {
      if (w.lane(car) === 'rw/f1') slowest = Math.min(slowest, w.sim.agents.v[car]!);
    });
    expect(w.overlaps).toEqual([]);
    expect(w.used(car)).not.toContain('rw/f0');
    expect(w.crossed(car)).toBe('rw/f1>re/f1');
    // It slowed from 50 km/h to look for a gap, but never stopped to wait for one.
    expect(slowest).toBeGreaterThan(2.5);
    expect(slowest).toBeLessThan(6);
  });

  it('never brakes hard itself to squeeze in, however near the line', () => {
    // Codex's review of !32: the urgent allowance applies to the car behind, not the merger.
    // A car going slower ahead in the left lane leaves gaps it could only take by braking hard.
    const w = world(corridor());
    const car = w.place('rw/f1', 55, 'rn', 10);
    w.place('rw/f0', 35, 'rn', 5, 5 / 13.9);
    let before = 10;
    let glided = -1;
    let hardest = 0;
    w.run(300, () => {
      const v = w.sim.agents.v[car]!;
      if (glided < 0 && w.sim.laneChange(car).from >= 0) glided = w.sim.currentTick;
      if (glided >= 0 && w.sim.currentTick - glided <= 25) {
        hardest = Math.min(hardest, (v - before) / 0.1);
      }
      before = v;
    });
    expect(glided).toBeGreaterThan(0);
    expect(hardest).toBeGreaterThan(-2.05);
  });

  it('asks firmer braking, up to 4 m/s², of the car it must merge in front of near the line', () => {
    // Codex's re-check of !32 (note 3193): the rear car's urgent allowance had no test.
    // 30 m out, a slow car must get left; a faster one comes up behind in that lane.
    const w = world(corridor());
    const car = w.place('rw/f1', 30, 'rn', 5, 5 / 13.9);
    const rear = w.place('rw/f0', 42, 're', 8, 8 / 13.9);
    let before = 8;
    let hardest = 0;
    w.run(300, () => {
      const v = w.sim.agents.v[rear]!;
      hardest = Math.min(hardest, (v - before) / 0.1);
      before = v;
    });
    expect(w.crossed(car)).toBe('rw/f0>rn/f0');
    // Firmer than the 2 m/s² an ordinary change may ask, but within the urgent limit.
    expect(hardest).toBeLessThan(-2.2);
    expect(hardest).toBeGreaterThan(-4.05);
  });

  it('leaves a roundabout by the exit it chose on the way in', () => {
    const w = world(corridor({ centre: { control: 'roundabout' } }));
    const exits = ['rn', 're', 'rs'] as const;
    const cars = exits.map((exit, k) => w.place(k === 2 ? 'rw/f1' : 'rw/f0', 40 + 15 * k, exit, 8));
    w.run(600);
    expect(w.overlaps).toEqual([]);
    cars.forEach((car, k) => {
      const roads = w.used(car).filter((id) => !id.includes('>') && !id.startsWith('c/'));
      // Its first road after the ring is the one it chose.
      expect(roads.find((id) => !id.startsWith('rw/'))).toBe(`${exits[k]}/f0`);
    });
  });

  it('drops a lane change under way when the map is edited, and still makes its turn', () => {
    for (const stage of ['signalling', 'gliding'] as const) {
      const graph = buildLaneGraph(corridor());
      let current = graph;
      const turns: string[] = [];
      const sim = new Simulation(graph, 1, 0, {
        onLaneEnter: (e) => {
          const lane = current.lanes[e.toLane]!;
          if (lane.kind === 'connector') turns.push(lane.id);
        },
      });
      const lane = graph.lanes.findIndex((l) => l.id === 'rw/f1');
      const car = sim.addAgent('rw/f1', sim.laneLengthM(lane) - 141, { v: 10, exitRoadId: 'rn' });
      const reached = () =>
        stage === 'signalling' ? sim.laneChange(car).toward >= 0 : sim.laneChange(car).from >= 0;
      while (!reached()) sim.step();
      // The same map with its lanes listed in reverse, so every index changes.
      current = { ...graph, lanes: [...graph.lanes].reverse() };
      expect(sim.replaceGraph(current)).toBe(0);
      expect(sim.laneChange(car)).toEqual({ toward: -1, from: -1 });
      for (let t = 0; t < 300; t++) sim.step();
      expect(turns[0]).toBe('rw/f0>rn/f0');
    }
  });

  it('keeps cars in their lanes when a turn bay is added or taken away', () => {
    // Edits carry cars over by lane id. Numbered by list position, a new left bay
    // took the left lane's id, and that lane's cars were squeezed into the bay:
    // the B9 probe found cars overlapping the moment a bay was added.
    const plain = buildLaneGraph(corridor());
    const withBay = buildLaneGraph(
      corridor({ westLanes: [{ bayLengthM: 50, arrows: ['left'] }, {}, {}] }),
    );
    const sim = new Simulation(plain, 1, 0);
    const length = sim.laneLengthM(plain.lanes.findIndex((l) => l.id === 'rw/f0'));
    const cars = [100, 200, 300].map((before) =>
      sim.addAgent('rw/f0', length - before, { exitRoadId: 're' }),
    );
    const before = cars.map((i) => sim.agents.s[i]!);
    for (const graph of [withBay, plain]) {
      expect(sim.replaceGraph(graph)).toBe(0);
      cars.forEach((i, k) => {
        const lane = graph.lanes[sim.agents.lane[i]!]!;
        expect(lane.id).toBe('rw/f0');
        expect(lane.kind).toBe('driving');
        // The full lane bends out over the bay's taper, so it is a few centimetres longer.
        expect(Math.abs(sim.agents.s[i]! - before[k]!)).toBeLessThan(0.5);
      });
    }
  });

  it('indicates before turns, and not when going straight on', () => {
    const w = world(corridor());
    const right = w.place('rw/f1', 20, 'rs', 5);
    const straight = w.place('rw/f0', 20, 're', 5);
    w.sim.step();
    expect(w.flags(right) & AgentFlag.indicatingRight).toBeTruthy();
    expect(w.flags(right) & AgentFlag.indicatingLeft).toBeFalsy();
    expect(w.flags(straight) & (AgentFlag.indicatingLeft | AgentFlag.indicatingRight)).toBe(0);
  });

  it('waits for a car coming onto the lane through the junction before moving over', () => {
    // A car coming at 43 km/h from 0 to 35 m short of the junction before the lane.
    for (const back of [0, 8, 20, 35]) {
      const w = world(corridor());
      // Just inside re's right lane, stopped behind a broken-down car: it wants the left lane...
      w.sim.addAgent('re/f1', 15, { desired: 0 });
      const mover = w.sim.addAgent('re/f1', 4.6);
      // ...just as a car comes through the junction into that lane.
      const coming = w.sim.addAgent('rw/f0', w.sim.laneLengthM(w.index('rw/f0')) - 1 - back, {
        v: 12,
        nextId: 'rw/f0>re/f0',
      });
      let hardest = 0;
      let before = 12;
      w.run(150, () => {
        const v = w.sim.agents.v[coming]!;
        hardest = Math.min(hardest, (v - before) / 0.1);
        before = v;
      });
      expect(w.overlaps).toEqual([]);
      // The car coming through never had to brake for it; it moved over once that car had gone by.
      expect(hardest).toBeGreaterThan(-0.5);
      expect(w.used(mover)).toContain('re/f0');
    }
  });

  it('runs the same twice from the same seed', () => {
    const run = () => {
      const graph = buildLaneGraph(corridor());
      const sim = new Simulation(graph, 7, 60);
      for (let t = 0; t < 1500; t++) sim.step();
      return sim.stateHash();
    };
    expect(run()).toBe(run());
  });
});
