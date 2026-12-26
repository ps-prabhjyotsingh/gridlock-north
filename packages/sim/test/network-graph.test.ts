import {
  LaneGraphSchema,
  LaneSignal,
  type Lane,
  type LaneGraph,
  type NetworkNode,
  type NetworkRoad,
  type RoadNetwork,
} from '@gridlock/contracts';
import { polylineLength } from '@gridlock/geometry';
import { describe, expect, it } from 'vitest';
import { LaneGraphBuildError, buildLaneGraph, fitId } from '../src/network-graph';
import { Simulation } from '../src/simulation';

const node = (id: string, x: number, y: number, extra: Partial<NetworkNode> = {}): NetworkNode => ({
  id,
  position: [x, y],
  control: 'none',
  ...extra,
});

const road = (
  id: string,
  from: string,
  to: string,
  extra: Partial<NetworkRoad> = {},
): NetworkRoad => ({
  id,
  class: 'local',
  speedLimitKmh: 40,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  ...extra,
});

const network = (nodes: NetworkNode[], roads: NetworkRoad[]): RoadNetwork => ({
  version: 1,
  bounds: { minX: -300, minY: -300, maxX: 300, maxY: 300 },
  nodes,
  roads,
  zones: [],
});

/** Node `c` at the origin with roads 200 m north, east, south and west, all leaving `c`. */
function cross(
  centre: Partial<NetworkNode> = {},
  roads: Partial<Record<string, Partial<NetworkRoad>>> = {},
) {
  return network(
    [
      node('c', 0, 0, centre),
      node('n', 0, -200),
      node('e', 200, 0),
      node('s', 0, 200),
      node('w', -200, 0),
    ],
    [
      road('rn', 'c', 'n', roads.rn),
      road('re', 'c', 'e', roads.re),
      road('rs', 'c', 's', roads.rs),
      road('rw', 'c', 'w', roads.rw),
    ],
  );
}

const byId = (graph: LaneGraph, id: string): Lane => {
  const lane = graph.lanes.find((l) => l.id === id);
  if (!lane) throw new Error(`No lane ${id}`);
  return lane;
};
const connectorsAt = (graph: LaneGraph, nodeId: string): Lane[] =>
  graph.lanes.filter((l) => l.kind === 'connector' && l.nodeId === nodeId);
const gap = (a: readonly number[], b: readonly number[]): number =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

/** A valid lane graph whose every lane ends exactly where each successor starts. */
function expectSound(graph: LaneGraph): void {
  expect(LaneGraphSchema.safeParse(graph).error?.issues ?? []).toEqual([]);
  const lanes = new Map(graph.lanes.map((l) => [l.id, l]));
  for (const lane of graph.lanes) {
    for (const id of lane.successorIds) {
      expect(gap(lane.points.at(-1)!, lanes.get(id)!.points[0]!)).toBeLessThan(1e-9);
    }
  }
}

describe('buildLaneGraph', () => {
  it('connects each approach of a cross to the other three roads by turn', () => {
    const graph = buildLaneGraph(cross());
    expectSound(graph);
    expect(connectorsAt(graph, 'c')).toHaveLength(12);
    // Southbound from the north arm: left is east, right is west (+y points south).
    expect(byId(graph, 'rn/b0').successorIds.sort()).toEqual([
      'rn/b0>re/f0',
      'rn/b0>rs/f0',
      'rn/b0>rw/f0',
    ]);
    expect(byId(graph, 'rn/b0>re/f0')).toMatchObject({ movement: 'left', speedLimitKmh: 25 });
    expect(byId(graph, 'rn/b0>rw/f0')).toMatchObject({ movement: 'right', speedLimitKmh: 20 });
    expect(byId(graph, 'rn/b0>rs/f0')).toMatchObject({ movement: 'through', speedLimitKmh: 40 });
  });

  it('stops lanes clear of the crossing road, right of the centreline', () => {
    const graph = buildLaneGraph(cross());
    // Northbound out of the junction: half the crossing road (3.5 m) plus the 5 m margin.
    const [x, y] = byId(graph, 'rn/f0').points[0]!;
    expect(x).toBeCloseTo(1.75, 9);
    expect(y).toBeCloseTo(-8.5, 9);
    expect(graph.roads.find((r) => r.id === 'rn')).toMatchObject({
      oneWay: false,
      laneIds: ['rn/f0', 'rn/b0'],
      centreline: [
        [0, 0],
        [0, -200],
      ],
    });
  });

  it('follows lane arrows on a two-lane approach', () => {
    const graph = buildLaneGraph(cross({}, { rw: { backward: [{ arrows: ['left'] }, {}] } }));
    expectSound(graph);
    // Eastbound into the junction from the west arm: left is north.
    expect(byId(graph, 'rw/b0').successorIds).toEqual(['rw/b0>rn/f0']);
    expect(byId(graph, 'rw/b1').successorIds.sort()).toEqual(['rw/b1>re/f0', 'rw/b1>rs/f0']);
  });

  it('makes a turn bay a short lane at the stop line that no junction feeds', () => {
    const graph = buildLaneGraph(
      cross(
        {},
        {
          rw: { backward: [{ bayLengthM: 40, arrows: ['left'] }, {}] },
          re: { forward: [{}, { bayLengthM: 30 }] },
        },
      ),
    );
    expectSound(graph);
    // Bays are named by their side; full lanes are numbered among full lanes.
    const bay = byId(graph, 'rw/bL');
    const full = byId(graph, 'rw/b0');
    expect(bay.kind).toBe('turn');
    expect(gap(bay.points[0]!, bay.points.at(-1)!)).toBeCloseTo(40, 9);
    expect(bay.points.at(-1)![0]).toBeCloseTo(full.points.at(-1)![0], 9);
    expect(bay.successorIds).toEqual(['rw/bL>rn/f0']);
    // The east arm's bay ends at the far node, so traffic leaving here enters only its full lane.
    const fed = new Set(graph.lanes.flatMap((l) => l.successorIds));
    expect(fed.has('rw/bL')).toBe(false);
    expect(fed.has('re/fR')).toBe(false);
    expect(fed.has('re/f0')).toBe(true);
  });

  it('carries every lane round a bend, naming the turn by its shape', () => {
    const graph = buildLaneGraph(
      network(
        [node('a', -200, 0), node('b', 0, 0), node('c', 0, 200)],
        [
          road('ab', 'a', 'b', { forward: [{}, {}], backward: [{}, {}] }),
          road('bc', 'b', 'c', { forward: [{}, {}], backward: [{}, {}] }),
        ],
      ),
    );
    expectSound(graph);
    expect(byId(graph, 'ab/f0').successorIds).toEqual(['ab/f0>bc/f0']);
    expect(byId(graph, 'ab/f1').successorIds).toEqual(['ab/f1>bc/f1']);
    expect(byId(graph, 'ab/f0>bc/f0').movement).toBe('right');
    expect(byId(graph, 'bc/b1').successorIds).toEqual(['bc/b1>ab/b1']);
  });

  it('turns cars round at a dead end, except on a one-way road', () => {
    const graph = buildLaneGraph(
      network(
        [node('a', 0, 0), node('b', 100, 0), node('c', 0, 100), node('d', 100, 100)],
        [road('ab', 'a', 'b'), road('cd', 'c', 'd', { backward: [] })],
      ),
    );
    expectSound(graph);
    expect(byId(graph, 'ab/f0').successorIds).toEqual(['ab/f0>ab/b0']);
    expect(byId(graph, 'ab/f0>ab/b0').movement).toBe('u_turn');
    expect(byId(graph, 'ab/b0').successorIds).toEqual(['ab/b0>ab/f0']);
    expect(byId(graph, 'cd/f0').successorIds).toEqual([]);
    expect(graph.roads.find((r) => r.id === 'cd')?.oneWay).toBe(true);
  });

  describe('signals', () => {
    const greenRoads = (graph: LaneGraph, phase: number): string[] => [
      ...new Set(
        graph.nodes
          .find((n) => n.id === 'c')!
          .signalPlan!.phases[phase]!.greenLaneIds.map((id) => id.split('/')[0]!),
      ),
    ];

    it('times an unplanned signal with facing roads together', () => {
      const graph = buildLaneGraph(cross({ control: 'signal' }));
      expectSound(graph);
      const plan = graph.nodes.find((n) => n.id === 'c')!.signalPlan!;
      expect(plan.offsetS).toBe(0);
      expect(plan.phases.map((p) => p.greenLaneIds.length)).toEqual([6, 6]);
      expect(greenRoads(graph, 0).sort()).toEqual(['re', 'rw']);
      expect(greenRoads(graph, 1).sort()).toEqual(['rn', 'rs']);
    });

    it('gives each road of a bend its own phase', () => {
      const graph = buildLaneGraph(
        network(
          [node('w', -200, 0), node('c', 0, 0, { control: 'signal' }), node('s', 0, 200)],
          [road('rw', 'c', 'w'), road('rs', 'c', 's')],
        ),
      );
      expectSound(graph);
      expect(graph.nodes.find((n) => n.id === 'c')!.signalPlan!.phases).toHaveLength(2);
    });

    it("maps a player's plan onto the movements lanes make, dropping phases none can use", () => {
      const graph = buildLaneGraph(
        cross(
          {
            control: 'signal',
            signalPlan: {
              offsetS: 7,
              phases: [
                {
                  green: [{ fromRoadId: 'rn', movements: ['left'] }],
                  greenS: 10,
                  amberS: 3,
                  allRedS: 1,
                },
                {
                  green: [{ fromRoadId: 're', movements: ['through', 'right'] }],
                  greenS: 15,
                  amberS: 3,
                  allRedS: 1,
                },
                {
                  green: [{ fromRoadId: 'rw', movements: ['left'] }],
                  greenS: 5,
                  amberS: 3,
                  allRedS: 1,
                },
              ],
            },
          },
          { rw: { backward: [{ arrows: ['through', 'right'] }] } },
        ),
      );
      expectSound(graph);
      const plan = graph.nodes.find((n) => n.id === 'c')!.signalPlan!;
      expect(plan.offsetS).toBe(7);
      expect(plan.phases).toEqual([
        { greenLaneIds: ['rn/b0>re/f0'], greenS: 10, amberS: 3, allRedS: 1 },
        { greenLaneIds: ['re/b0>rn/f0', 're/b0>rw/f0'], greenS: 15, amberS: 3, allRedS: 1 },
      ]);
    });

    it('refuses a signal that would have fewer than two usable phases', () => {
      const deadEnd = network(
        [node('a', 0, 0), node('b', 100, 0, { control: 'signal' })],
        [road('ab', 'a', 'b')],
      );
      const leftTurns: NetworkNode = {
        id: 'c',
        position: [0, 0],
        control: 'signal',
        signalPlan: {
          offsetS: 0,
          phases: ['rn', 're'].map((fromRoadId) => ({
            green: [{ fromRoadId, movements: ['left'] }],
            greenS: 10,
            amberS: 3,
            allRedS: 1,
          })),
        },
      };
      expect(() => buildLaneGraph(deadEnd)).toThrow(
        expect.objectContaining({ reason: 'invalid_control', id: 'b' }),
      );
      expect(() => buildLaneGraph(cross(leftTurns))).not.toThrow();
      // Once the east arm can't turn left, its phase is empty and only one is left.
      const noLeft = cross(leftTurns, { re: { backward: [{ arrows: ['through'] }] } });
      expect(() => buildLaneGraph(noLeft)).toThrow(LaneGraphBuildError);
    });
  });

  describe('roundabouts', () => {
    const ring = buildLaneGraph(cross({ control: 'roundabout', roundaboutRadiusM: 15 }));
    const atRing = connectorsAt(ring, 'c');
    const segments = atRing.filter((l) => l.id.startsWith('c/ring:'));

    it('builds a sound ring of segments between the points where roads join it', () => {
      expectSound(ring);
      expect(segments).toHaveLength(8);
      // Named by the two points each joins: the east exit to the east entry passes the east arm.
      expect(segments.map((l) => l.id)).toContain('c/ring:re.out>re.in');
      for (const segment of segments) {
        for (const point of segment.points) expect(gap(point, [0, 0])).toBeCloseTo(15, 9);
      }
      // Approach lanes stop outside the ring: radius, half the ring lane and a 3 m gap.
      expect(byId(ring, 'rn/b0').points.at(-1)![1]).toBeCloseTo(-(15 + 1.75 + 3), 9);
    });

    it('runs anticlockwise on screen and reaches every exit from every entry', () => {
      const lanes = new Map(ring.lanes.map((l) => [l.id, l]));
      // Entering from the east arm, cars turn right onto the ring and head north (up the screen).
      const first = lanes.get(lanes.get('re/b0>c/ring')!.successorIds[0]!)!;
      expect(first.points[1]![1]).toBeLessThan(first.points[0]![1]);
      for (const entry of ['rn/b0', 're/b0', 'rs/b0', 'rw/b0']) {
        const reached = new Set<string>();
        const queue = [...lanes.get(entry)!.successorIds];
        while (queue.length > 0) {
          const id = queue.shift()!;
          if (reached.has(id)) continue;
          reached.add(id);
          if (lanes.get(id)!.kind === 'connector') queue.push(...lanes.get(id)!.successorIds);
        }
        expect(['rn/f0', 're/f0', 'rs/f0', 'rw/f0'].every((exit) => reached.has(exit))).toBe(true);
      }
    });

    it('sizes a ring without a radius to its roads', () => {
      const graph = buildLaneGraph(cross({ control: 'roundabout' }));
      const segment = connectorsAt(graph, 'c').find((l) => l.id.startsWith('c/ring:'))!;
      expect(gap(segment.points[0]!, [0, 0])).toBeCloseTo(12, 9);
    });

    it("keeps each arm's way on and way off apart, as round a splitter island", () => {
      // On the smallest ring, sampled every 0.5 m: a car waiting to enter and one
      // leaving pass with room between them (they once came within 1.8 m).
      const graph = buildLaneGraph(cross({ control: 'roundabout' }));
      const sample = (points: [number, number][]) =>
        points.slice(1).flatMap(([bx, by], k) => {
          const [ax, ay] = points[k]!;
          const n = Math.max(1, Math.ceil(gap([ax, ay], [bx, by]) / 0.5));
          return Array.from({ length: n }, (_, t): [number, number] => [
            ax + ((bx - ax) * t) / n,
            ay + ((by - ay) * t) / n,
          ]);
        });
      for (const arm of ['rn', 're', 'rs', 'rw']) {
        const on = sample(byId(graph, `${arm}/b0>c/ring`).points);
        const off = sample(byId(graph, `c/ring>${arm}/f0`).points);
        const closest = Math.min(...on.flatMap((p) => off.map((q) => gap(p, q))));
        expect(closest).toBeGreaterThan(3);
      }
    });
  });

  it('refuses a road too short for the junctions at its ends', () => {
    const tooShort = network(
      [
        node('a', 0, 0),
        node('b', 12, 0),
        node('an', 0, -100),
        node('as', 0, 100),
        node('bn', 12, -100),
        node('bs', 12, 100),
      ],
      [
        road('ab', 'a', 'b'),
        road('a1', 'a', 'an'),
        road('a2', 'a', 'as'),
        road('b1', 'b', 'bn'),
        road('b2', 'b', 'bs'),
      ],
    );
    expect(() => buildLaneGraph(tooShort)).toThrow(
      expect.objectContaining({ reason: 'road_too_short', id: 'ab' }),
    );
    const noLength = network([node('a', 5, 5), node('b', 5, 5)], [road('ab', 'a', 'b')]);
    expect(() => buildLaneGraph(noLength)).toThrow(
      expect.objectContaining({ reason: 'road_too_short', id: 'ab' }),
    );
  });

  it('builds a map whose roads cross without a junction (a bridge or an overpass)', () => {
    // Only edits are refused for that (see applyEdits); a loaded map may have overpasses.
    const overpass = network(
      [node('a', 0, 0), node('b', 100, 0), node('c', 50, -50), node('d', 50, 50)],
      [road('ab', 'a', 'b'), road('cd', 'c', 'd')],
    );
    expect(() => buildLaneGraph(overpass)).not.toThrow();
  });

  it('refuses a road between junctions with no room for a car to wait (under 10 m of lane)', () => {
    // Two crossroads of local streets: their setbacks take 17 m between them.
    const crossroads = (apart: number) =>
      network(
        [
          node('a', 0, 0),
          node('b', apart, 0),
          node('an', 0, -100),
          node('as', 0, 100),
          node('bn', apart, -100),
          node('bs', apart, 100),
        ],
        [
          road('ab', 'a', 'b'),
          road('a1', 'a', 'an'),
          road('a2', 'a', 'as'),
          road('b1', 'b', 'bn'),
          road('b2', 'b', 'bs'),
        ],
      );
    // 26 m apart leaves 9 m lanes; 28 m leaves 11 m. The minimum holds for the
    // roads an edit touched; a loaded map keeps its short pieces.
    const minLengthFor = new Set(['ab']);
    expect(() => buildLaneGraph(crossroads(26), { minLengthFor })).toThrow(
      expect.objectContaining({ reason: 'road_too_short', id: 'ab' }),
    );
    expect(() => buildLaneGraph(crossroads(26))).not.toThrow();
    const roomy = buildLaneGraph(crossroads(28), { minLengthFor });
    expect(polylineLength(byId(roomy, 'ab/f0').points)).toBeCloseTo(11, 0);
  });

  it('keeps ids within 64 characters and distinct', () => {
    const long = (tail: string) => `${'x'.repeat(60)}${tail}`;
    const graph = buildLaneGraph(
      network(
        [node('a', 0, 0), node('b', 100, 0), node('c', 200, 0)],
        [road(long('1'), 'a', 'b'), road(long('2'), 'b', 'c')],
      ),
    );
    expectSound(graph);
    const ids = graph.lanes.map((l) => l.id);
    expect(ids.every((id) => id.length <= 64)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(fitId('short')).toBe('short');
  });

  it('builds the same graph every time, and keeps lane ids when an unrelated road changes', () => {
    const base = cross({ control: 'signal' });
    expect(buildLaneGraph(base)).toEqual(buildLaneGraph(base));
    const grown = network(
      [...base.nodes, node('x', 250, 250), node('y', 290, 250)],
      [...base.roads, road('xy', 'x', 'y')],
    );
    const before = buildLaneGraph(base).lanes;
    const after = new Map(buildLaneGraph(grown).lanes.map((l) => [l.id, l]));
    for (const lane of before) expect(after.get(lane.id)).toEqual(lane);
  });

  it('keeps derived ids distinct when network ids contain their separators', () => {
    const graph = buildLaneGraph(
      network(
        [node('p', 0, 0), node('q', 100, 0), node('r', 100, 100), node('s', 0, 200)],
        [
          road('a', 'p', 'q', { backward: [] }),
          road('b', 'q', 'r', { backward: [] }),
          road('a/f0>b', 's', 'r', { backward: [] }),
        ],
      ),
    );
    expectSound(graph);
    expect(byId(graph, 'a/f0').successorIds).toEqual(['a/f0>b/f0']);
    expect(byId(graph, 'a%2Ff0%3Eb/f0').roadId).toBe('a/f0>b');
  });

  it('carries a lane round a bend even when its arrows name a turn', () => {
    const graph = buildLaneGraph(
      network(
        [node('w', -200, 0), node('c', 0, 0), node('s', 0, 200)],
        [road('wc', 'w', 'c', { forward: [{ arrows: ['left'] }] }), road('cs', 'c', 's')],
      ),
    );
    expectSound(graph);
    expect(byId(graph, 'wc/f0').successorIds).toEqual(['wc/f0>cs/f0']);
  });

  it('turns a default middle lane at a T, where it would have no through road', () => {
    // A cross without its east arm: eastbound traffic from the west must turn.
    // Three lanes on default arrows: the middle one's "through" leads nowhere,
    // so it takes the left turn on its side ("Add a lane" makes this).
    const t = (backward: NetworkRoad['backward']) => {
      const plain = cross({}, { rw: { backward } });
      return buildLaneGraph({
        ...plain,
        nodes: plain.nodes.filter((n) => n.id !== 'e'),
        roads: plain.roads.filter((r) => r.id !== 're'),
      });
    };
    const graph = t([{}, {}, {}]);
    expectSound(graph);
    expect(byId(graph, 'rw/b0').successorIds).toEqual(['rw/b0>rn/f0']);
    expect(byId(graph, 'rw/b1').successorIds).toEqual(['rw/b1>rn/f0']);
    expect(byId(graph, 'rw/b2').successorIds).toEqual(['rw/b2>rs/f0']);
    // Arrows a player set stay as they are, even where they lead nowhere.
    expect(byId(t([{}, { arrows: ['through'] }, {}]), 'rw/b1').successorIds).toEqual([]);
  });

  describe('turn bays', () => {
    it('shift the other lanes over a 20 m taper just before a left-turn bay', () => {
      const graph = buildLaneGraph(
        cross({}, { rw: { backward: [{ bayLengthM: 40, arrows: ['left'] }, {}] } }),
      );
      expectSound(graph);
      // Eastbound into c: right of travel is +y. The full lane keeps beside the
      // centreline, then moves out one lane width to make room for the bay.
      const full = byId(graph, 'rw/b0');
      expect(full.points[0]![1]).toBeCloseTo(1.75, 9);
      expect(full.points.at(-1)![1]).toBeCloseTo(5.25, 9);
      const lastBeside = full.points.filter((p) => Math.abs(p[1] - 1.75) < 1e-9).at(-1)!;
      const firstOut = full.points.find((p) => Math.abs(p[1] - 5.25) < 1e-9)!;
      expect(firstOut[0] - lastBeside[0]).toBeCloseTo(20, 9);
      expect(firstOut[0]).toBeCloseTo(byId(graph, 'rw/bL').points[0]![0], 9);
    });

    it('widen only the junction at their own end, and a right bay moves no other lane', () => {
      const plain = buildLaneGraph(cross());
      const withBay = buildLaneGraph(cross({}, { re: { forward: [{}, { bayLengthM: 30 }] } }));
      expectSound(withBay);
      // The east arm's bay is at its far end, so the junction at c keeps its size.
      expect(byId(withBay, 'rn/f0').points[0]).toEqual(byId(plain, 'rn/f0').points[0]);
      for (const [, y] of byId(withBay, 're/f0').points) expect(y).toBeCloseTo(1.75, 9);
    });

    it('shift a lane only where a bay that moves it begins', () => {
      // Eastbound into c from x = -200 to the stop line at -8.5 (191.5 m): a 30 m left
      // bay and a 100 m right bay. The full lane only moves for the left bay.
      const graph = buildLaneGraph(
        cross(
          {},
          {
            rw: {
              backward: [
                { bayLengthM: 30, arrows: ['left'] },
                {},
                { bayLengthM: 100, arrows: ['right'] },
              ],
            },
          },
        ),
      );
      expectSound(graph);
      const full = byId(graph, 'rw/b0');
      for (const [x, y] of full.points) {
        if (x < -58.5 - 1e-9) expect(y).toBeCloseTo(1.75, 9);
      }
      expect(full.points.at(-1)![1]).toBeCloseTo(5.25, 9);
      // The right bay starts beside the full lane and moves out with it.
      const right = byId(graph, 'rw/bR');
      expect(right.points[0]).toEqual([expect.closeTo(-108.5, 9), expect.closeTo(5.25, 9)]);
      expect(right.points.at(-1)![1]).toBeCloseTo(8.75, 9);
    });

    it('keep a bend that falls inside a taper', () => {
      // East 100 m, then south 100 m; the 90 m left bay begins 10 m past the corner,
      // so the full lane's taper (90 m to 110 m) turns the corner halfway.
      const graph = buildLaneGraph(
        network(
          [node('a', 0, 0), node('b', 100, 100)],
          [
            road('ab', 'a', 'b', {
              via: [[100, 0]],
              forward: [{ bayLengthM: 90, arrows: ['left'] }, {}],
            }),
          ],
        ),
      );
      expectSound(graph);
      const expected = [
        [0, 1.75],
        [90, 1.75],
        [96.5, 3.5],
        [94.75, 10],
        [94.75, 100],
      ];
      const full = byId(graph, 'ab/f0').points;
      expect(full).toHaveLength(expected.length);
      full.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(expected[i]![0]!, 9);
        expect(y).toBeCloseTo(expected[i]![1]!, 9);
      });
    });

    it('must leave room for the taper on their road', () => {
      const tooLong = cross({}, { re: { forward: [{}, { bayLengthM: 190 }] } });
      expect(() => buildLaneGraph(tooLong)).toThrow(
        expect.objectContaining({ reason: 'road_too_short', id: 're' }),
      );
    });
  });

  it('grows a roundabout for roads meeting at a narrow angle, and refuses one set too small', () => {
    // Arms at 0°, 25°, 140° and 260°: on a 12 m ring the first two crowd each other.
    const arms = (radius?: number) =>
      network(
        [
          node('c', 0, 0, {
            control: 'roundabout',
            ...(radius === undefined ? {} : { roundaboutRadiusM: radius }),
          }),
          ...[0, 25, 140, 260].map((deg, k) =>
            node(
              `a${k}`,
              200 * Math.cos((deg * Math.PI) / 180),
              200 * Math.sin((deg * Math.PI) / 180),
            ),
          ),
        ],
        [0, 1, 2, 3].map((k) => road(`r${k}`, 'c', `a${k}`)),
      );
    const graph = buildLaneGraph(arms());
    const segments = connectorsAt(graph, 'c').filter((lane) => lane.id.startsWith('c/ring:'));
    expect(gap(segments[0]!.points[0]!, [0, 0])).toBeGreaterThan(12);
    for (const segment of segments) {
      const length = segment.points
        .slice(1)
        .reduce((sum, point, k) => sum + gap(segment.points[k]!, point), 0);
      expect(length).toBeGreaterThanOrEqual(5);
    }
    expect(() => buildLaneGraph(arms(12))).toThrow(
      expect.objectContaining({ reason: 'invalid_control', id: 'c' }),
    );
  });

  it('refuses a roundabout where two roads join the ring at the same point', () => {
    const overlapping = network(
      [
        node('c', 0, 0, { control: 'roundabout' }),
        node('e1', 200, 0),
        node('e2', 250, 0),
        node('w', -200, 0),
      ],
      [
        road('x1', 'c', 'e1', { backward: [] }),
        road('x2', 'c', 'e2', { backward: [] }),
        road('rw', 'w', 'c'),
      ],
    );
    expect(() => buildLaneGraph(overlapping)).toThrow(
      expect.objectContaining({ reason: 'invalid_control', id: 'c' }),
    );
  });

  it('runs a signal with unlisted movements red and shared movements green throughout', () => {
    const graph = buildLaneGraph(
      cross({
        control: 'signal',
        signalPlan: {
          offsetS: 0,
          phases: [
            {
              green: [{ fromRoadId: 'rn', movements: ['left', 'through'] }],
              greenS: 10,
              amberS: 3,
              allRedS: 1,
            },
            {
              green: [
                { fromRoadId: 'rn', movements: ['through'] },
                { fromRoadId: 're', movements: ['left', 'through', 'right'] },
              ],
              greenS: 10,
              amberS: 3,
              allRedS: 1,
            },
          ],
        },
      }),
    );
    const sim = new Simulation(graph, 1, 0);
    const watched = {
      right: 'rn/b0>rw/f0',
      fromWest: 'rw/b0>re/f0',
      through: 'rn/b0>rs/f0',
      left: 'rn/b0>re/f0',
    };
    const seen = new Map(Object.keys(watched).map((key) => [key, new Set<number>()]));
    for (let tick = 0; tick < 300; tick++) {
      for (const [key, id] of Object.entries(watched)) {
        seen.get(key)!.add(sim.signalOf(graph.lanes.findIndex((l) => l.id === id)));
      }
      sim.step();
    }
    expect([...seen.get('right')!]).toEqual([LaneSignal.red]);
    expect([...seen.get('fromWest')!]).toEqual([LaneSignal.red]);
    expect([...seen.get('through')!]).toEqual([LaneSignal.green]);
    expect([...seen.get('left')!].sort()).toEqual([
      LaneSignal.green,
      LaneSignal.amber,
      LaneSignal.red,
    ]);
  });
});
