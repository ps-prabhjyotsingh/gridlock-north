import {
  AgentFlag as F,
  AgentKind as K,
  type IntersectionControl,
  type NetworkRoad,
  type Point,
  type RoadNetwork,
} from '@gridlock/contracts';
import { buildLaneGraph } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import { agentTint } from '../src/rendering/agent-style';
import { roundaboutIslands, signalHeads } from '../src/rendering/controls';
import { flowMarks, flowPattern, NEUTRAL_STEP } from '../src/rendering/flow';
import { LAMPS, lampFor, vehicleGrow } from '../src/rendering/vehicle-art';
import { mapTokens } from '../src/theme/map-tokens';

// The map's clearer pictures: flow arrows down the lanes, signal heads and
// roundabout islands at junctions, and vehicles with colours and lamps.

/** Four two-way roads into junction c from 200 m out. */
function town(control: IntersectionControl): RoadNetwork {
  const road = (id: string, from: string): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: 'c',
    laneWidthM: 3.5,
    forward: [{}],
    backward: [{}],
  });
  const node = (id: string, x: number, y: number) => ({
    id,
    position: [x, y] as [number, number],
    control: 'none' as const,
  });
  return {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [
      { ...node('c', 0, 0), control },
      node('w', -200, 0),
      node('n', 0, -200),
      node('s', 0, 200),
      node('e', 200, 0),
    ],
    roads: [road('rw', 'w'), road('rn', 'n'), road('rs', 's'), road('re', 'e')],
    zones: [],
  };
}

const EAST: Point[] = [
  [0, 0],
  [100, 0],
];

describe('flow arrows', () => {
  it('get closer together and shorter as traffic slows, and stopped traffic gets bars', () => {
    const near = 4;
    const [free, slow, crawl, stopped] = [0, 1, 2, 3].map((step) => flowPattern(step, near, 3.5));
    expect(free!.spacing).toBeGreaterThan(slow!.spacing);
    expect(slow!.spacing).toBeGreaterThan(crawl!.spacing);
    expect(crawl!.spacing).toBeGreaterThan(stopped!.spacing);
    expect(free!.length).toBeGreaterThan(slow!.length);
    expect(slow!.length).toBeGreaterThan(crawl!.length);
    expect(stopped!.length).toBe(0);
    // Plain arrows are spaced as for free flow.
    expect(flowPattern(NEUTRAL_STEP, near, 3.5)).toEqual(free);
  });

  it('keep a least size on screen when zoomed out, but never spill out of their lane', () => {
    const out = flowPattern(0, 0.5, 3.5);
    const close = flowPattern(0, 8, 3.5);
    expect(out.spacing).toBeGreaterThan(close.spacing);
    expect(out.halfWidth).toBeLessThanOrEqual(3.5 * mapTokens.map.flow.maxShareOfLane);
    expect(close.halfWidth).toBe(mapTokens.map.flow.halfWidth);
  });

  it('point the way the lane runs, and keep clear of its end', () => {
    const pattern = { spacing: 10, length: 2, halfWidth: 1 };
    const marks = flowMarks(EAST, pattern, 16);
    // Half a spacing in, then every 10 m, up to 16 m (and half an arrow) short of the end.
    expect(marks.map((mark) => Math.round(mark[1]![0] * 1000) / 1000)).toEqual([
      6, 16, 26, 36, 46, 56, 66, 76,
    ]);
    for (const [left, tip, right] of marks) {
      // The tip is ahead (east) of both ends; left is north (up), right south.
      expect(tip![0]).toBeGreaterThan(left![0]);
      expect(left![1]).toBe(-1);
      expect(right![1]).toBe(1);
    }
    // Westbound, the arrows point west.
    const back = flowMarks([...EAST].reverse(), pattern, 16);
    expect(back[0]![1]![0]).toBeLessThan(back[0]![0]![0]);
  });

  it('follow a bend, and draw bars across a stopped lane', () => {
    const bent: Point[] = [
      [0, 0],
      [20, 0],
      [20, 40],
    ];
    const bars = flowMarks(bent, { spacing: 10, length: 0, halfWidth: 1 }, 0);
    expect(bars).toHaveLength(6);
    // Along the first leg the bars run north–south; along the second, east–west.
    expect(bars[0]![0]![0]).toBeCloseTo(bars[0]![1]![0]);
    expect(bars.at(-1)![0]![1]).toBeCloseTo(bars.at(-1)![1]![1]);
  });

  it('draw nothing on a lane too short for one', () => {
    expect(
      flowMarks(
        EAST.map(([x, y]) => [x / 50, y]),
        { spacing: 10, length: 2, halfWidth: 1 },
        1.5,
      ),
    ).toEqual([]);
  });
});

describe('signal heads', () => {
  it('stand beside each road arriving at lights, on the driver’s right, showing straight on', () => {
    const graph = buildLaneGraph(town('signal'));
    const heads = signalHeads(graph);
    expect(heads).toHaveLength(4);
    const eastbound = heads.find((head) => head.along[0] > 0.99)!;
    // Eastbound's right is south, and its kerb is south of the road's middle.
    expect(eastbound.across[1]).toBeCloseTo(1);
    expect(eastbound.kerb[1]).toBeGreaterThan(0);
    expect(graph.lanes[eastbound.connector]!.movement).toBe('through');
  });

  it('show straight on where any lane goes straight on, whichever lane stands outermost', () => {
    // Two lanes eastbound: one straight on only, one right only, in either order.
    for (const forward of [
      [{ arrows: ['through' as const] }, { arrows: ['right' as const] }],
      [{ arrows: ['right' as const] }, { arrows: ['through' as const] }],
    ]) {
      const network = town('signal');
      network.roads[0] = { ...network.roads[0]!, forward };
      const graph = buildLaneGraph(network);
      const eastbound = signalHeads(graph).find((head) => head.along[0] > 0.99)!;
      expect(graph.lanes[eastbound.connector]!.movement).toBe('through');
    }
  });

  it('are none without lights', () => {
    expect(signalHeads(buildLaneGraph(town('all_way_stop')))).toEqual([]);
  });
});

describe('roundabout islands', () => {
  it('sit in the middle of a roundabout, inside its ring', () => {
    const graph = buildLaneGraph(town('roundabout'));
    const [island, ...more] = roundaboutIslands(graph, 0.6);
    expect(more).toEqual([]);
    expect(island!.at).toEqual([0, 0]);
    // Inside every ring lane's inner edge.
    for (const lane of graph.lanes) {
      if (lane.kind !== 'connector') continue;
      for (const [x, y] of lane.points) {
        expect(Math.hypot(x, y) - lane.widthM / 2).toBeGreaterThan(island!.radius);
      }
    }
    expect(roundaboutIslands(buildLaneGraph(town('signal')), 0.6)).toEqual([]);
  });
});

describe('vehicles', () => {
  it('come in the design’s body colours, one each by id, and keep it while braking', () => {
    const bodies = mapTokens.agents.carBodies;
    const tints = new Set(bodies.map((_, id) => agentTint(K.car, 0, false, id)));
    expect(tints.size).toBe(bodies.length);
    expect(agentTint(K.car, F.braking, false, 3)).toBe(bodies[3]);
  });

  it('light brake lights when braking or queued, and blink indicators and hazards', () => {
    const at = (lamp: (typeof LAMPS)[number]) => LAMPS.indexOf(lamp);
    expect(lampFor(K.car, 0, 0, false)).toBeNull();
    expect(lampFor(K.car, F.braking, 0, false)).toBe(at('brake'));
    expect(lampFor(K.car, F.stopped, 0, false)).toBe(at('brake'));
    const flash = mapTokens.agents.flashSeconds;
    expect(lampFor(K.car, F.indicatingLeft, 0, false)).toBe(at('left'));
    expect(lampFor(K.car, F.indicatingLeft, flash * 1.5, false)).toBeNull();
    expect(lampFor(K.car, F.indicatingRight | F.braking, 0, false)).toBe(at('brakeRight'));
    expect(lampFor(K.car, F.indicatingRight | F.braking, flash * 1.5, false)).toBe(at('brake'));
    expect(lampFor(K.car, F.brokenDown, 0, false)).toBe(at('hazard'));
    // Reduced motion: they stay on.
    expect(lampFor(K.car, F.brokenDown, flash * 1.5, true)).toBe(at('hazard'));
    // Walkers and parked cars have none.
    expect(lampFor(K.pedestrian, F.braking, 0, false)).toBeNull();
    expect(lampFor(K.car, F.parked | F.braking, 0, false)).toBeNull();
  });

  it('are drawn larger than life when zoomed out, never under 9 points long on screen', () => {
    expect(vehicleGrow(8)).toBe(1);
    // On screen: grow × length × scale, at a close, an opening (390-pt phone) and a far zoom.
    for (const scale of [1.5, 390 / 540, 0.5, 0.25]) {
      const points = vehicleGrow(scale) * mapTokens.map.vehicleLength * scale;
      expect(points).toBeCloseTo(mapTokens.map.vehicleMinPoints);
    }
  });
});
