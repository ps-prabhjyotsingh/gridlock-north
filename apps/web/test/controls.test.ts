import type {
  IntersectionControl,
  NetworkLane,
  NetworkRoad,
  Point,
  RoadNetwork,
} from '@gridlock/contracts';
import { buildLaneGraph } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import { barCorners, octagon, signalBars, signalMarks, stopSigns } from '../src/rendering/controls';
import { signalApproaches } from '../src/rendering/map';

// Where a junction's controls are drawn (B28): signal bars across the lanes,
// stop signs beside the roads that stop, and one mark a junction far out.

/** Four two-way roads into junction c from 200 m out; the west road arrives eastbound with `westLanes`. */
function town(
  control: IntersectionControl,
  westLanes: NetworkLane[] = [{}],
  more: Partial<RoadNetwork['nodes'][number]> = {},
): RoadNetwork {
  const road = (id: string, from: string, forward: NetworkLane[] = [{}]): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: 'c',
    laneWidthM: 3.5,
    forward,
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
      { ...node('c', 0, 0), control, ...more },
      node('w', -200, 0),
      node('n', 0, -200),
      node('s', 0, 200),
      node('e', 200, 0),
    ],
    roads: [road('rw', 'w', westLanes), road('rn', 'n'), road('rs', 's'), road('re', 'e')],
    zones: [],
  };
}

const GAP = 0.4;

describe('signal bars', () => {
  it('are none where there are no lights', () => {
    expect(signalBars(buildLaneGraph(town('all_way_stop')), GAP)).toEqual([]);
    expect(signalBars(buildLaneGraph(town('none')), GAP)).toEqual([]);
  });

  it('give each arriving lane a piece for each move it allows, left to right across the lane', () => {
    const graph = buildLaneGraph(town('signal'));
    const bars = signalBars(graph, GAP);
    // Four lanes arrive, each for left, straight on and right.
    expect(bars).toHaveLength(12);
    const eastbound = bars.filter((bar) => bar.along[0] > 0.99);
    expect(eastbound).toHaveLength(3);
    // The pieces tile the lane, less the gap, from its left edge to its right.
    expect(eastbound[0]!.from).toBeCloseTo(-1.55);
    expect(eastbound[2]!.to).toBeCloseTo(1.55);
    expect(eastbound[1]!.from).toBeCloseTo(eastbound[0]!.to);
    expect(eastbound.map((bar) => graph.lanes[bar.connector]!.movement)).toEqual([
      'left',
      'through',
      'right',
    ]);
    // Eastbound's right is south.
    expect(eastbound[0]!.across[1]).toBeCloseTo(1);
    // Every piece is at the end of a lane, and its turning path starts there.
    for (const bar of bars) {
      const start = graph.lanes[bar.connector]!.points[0]!;
      expect(Math.hypot(start[0] - bar.at[0], start[1] - bar.at[1])).toBeLessThan(1e-6);
    }
  });

  it('give a turn bay its own bar, for its own move', () => {
    // A left turn bay as the Lanes tool adds one: the bay turns left, the lane beside it does the rest.
    const graph = buildLaneGraph(
      town('signal', [{ bayLengthM: 30, arrows: ['left'] }, { arrows: ['through', 'right'] }]),
    );
    const eastbound = signalBars(graph, GAP).filter((bar) => bar.along[0] > 0.99);
    const byLane = new Map<string, string[]>();
    for (const bar of eastbound) {
      const key = bar.at.map((value) => value.toFixed(2)).join(',');
      byLane.set(key, [...(byLane.get(key) ?? []), graph.lanes[bar.connector]!.movement!]);
    }
    // The bay turns left only; the lane beside it goes straight on or right.
    expect([...byLane.values()].sort((a, b) => a.length - b.length)).toEqual([
      ['left'],
      ['through', 'right'],
    ]);
  });

  it('become four corners, just past the lane’s end', () => {
    const bar = signalBars(buildLaneGraph(town('signal')), GAP).find(
      (item) => item.along[0] > 0.99,
    )!;
    const corners = barCorners(bar, 0.25, 0.9);
    expect(corners).toHaveLength(4);
    const xs = corners.map((point) => point[0] - bar.at[0]);
    expect(Math.min(...xs)).toBeCloseTo(0.25);
    expect(Math.max(...xs)).toBeCloseTo(1.15);
    const ys = corners.map((point) => point[1] - bar.at[1]);
    expect(Math.min(...ys)).toBeCloseTo(bar.from);
    expect(Math.max(...ys)).toBeCloseTo(bar.to);
  });
});

describe('stop signs', () => {
  it('stand on the driver’s right at the stop line, one for each road, at an all-way stop', () => {
    const graph = buildLaneGraph(town('all_way_stop', [{}, {}]));
    const signs = stopSigns(graph);
    expect(signs).toHaveLength(4);
    expect(signs.every((sign) => sign.allWay && sign.nodeId === 'c')).toBe(true);
    const eastbound = signs.find((sign) => sign.along[0] > 0.99)!;
    // Two lanes arrive from the west: the sign is at the outer one's kerb, 7 m south of the middle line.
    expect(eastbound.kerb[1]).toBeCloseTo(7);
    expect(eastbound.across).toEqual([-0, 1]);
    // Its stop line is where the lanes end.
    const ends = graph.lanes
      .filter((lane) => lane.roadId === 'rw' && lane.kind !== 'connector')
      .map((lane) => lane.points.at(-1)![0]);
    expect(ends).toContain(eastbound.kerb[0]);
  });

  it('are only on the roads that do not keep going at a two-way stop', () => {
    const graph = buildLaneGraph(town('stop', [{}], { priorityRoadIds: ['rw', 're'] }));
    const signs = stopSigns(graph);
    expect(signs).toHaveLength(2);
    expect(signs.every((sign) => !sign.allWay)).toBe(true);
    // The north and south roads: their drivers head south and north.
    expect(signs.map((sign) => Math.round(sign.along[1])).sort()).toEqual([-1, 1]);
  });

  it('are none at lights or where nobody stops', () => {
    expect(stopSigns(buildLaneGraph(town('signal')))).toEqual([]);
    expect(stopSigns(buildLaneGraph(town('none')))).toEqual([]);
  });
});

describe('a junction’s mark for far out', () => {
  it('has a dot for each road arriving at lights, out toward that road', () => {
    const graph = buildLaneGraph(town('signal'));
    const marks = signalMarks(graph, signalApproaches(graph));
    expect(marks).toHaveLength(1);
    const mark = marks[0]!;
    expect(mark.nodeId).toBe('c');
    expect(mark.at).toEqual([0, 0]);
    expect(mark.arms).toHaveLength(4);
    // One toward each side, a unit vector each (the lane keeps right, so not dead on the axis).
    const sides = mark.arms
      .map((arm) => [Math.round(arm.toward[0]), Math.round(arm.toward[1])].join(','))
      .sort();
    expect(sides).toEqual(['-1,0', '0,-1', '0,1', '1,0']);
    for (const arm of mark.arms) expect(Math.hypot(...arm.toward)).toBeCloseTo(1);
  });

  it('is none for a junction without lights', () => {
    const graph = buildLaneGraph(town('all_way_stop'));
    expect(signalMarks(graph, signalApproaches(graph))).toEqual([]);
  });
});

describe('an octagon', () => {
  it('has eight corners, flat on top, the given distance to its sides', () => {
    const corners = octagon([10, 20], 5);
    expect(corners).toHaveLength(8);
    const xs = corners.map((point: Point) => point[0]);
    const ys = corners.map((point: Point) => point[1]);
    expect(Math.min(...xs)).toBeCloseTo(5);
    expect(Math.max(...xs)).toBeCloseTo(15);
    expect(Math.min(...ys)).toBeCloseTo(15);
    expect(Math.max(...ys)).toBeCloseTo(25);
    // Flat on top: two corners share the highest point.
    expect(ys.filter((y) => Math.abs(y - 15) < 1e-9)).toHaveLength(2);
  });
});
