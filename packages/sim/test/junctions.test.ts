import type { LaneGraph, NetworkNode, NetworkRoad, RoadNetwork } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { buildJunctionTables, nearStretch } from '../src/junctions';
import { buildLaneGraph } from '../src/network-graph';

// The junction tables' conflict stretches (A8): where two paths through a
// junction come within 2.5 m of each other, so cars on them could touch.

type Point = readonly [number, number];

function path(points: readonly Point[]) {
  const xs = Float64Array.from(points, ([x]) => x);
  const ys = Float64Array.from(points, ([, y]) => y);
  const cumulative = new Float64Array(xs.length);
  for (let k = 1; k < xs.length; k++) {
    cumulative[k] = cumulative[k - 1]! + Math.hypot(xs[k]! - xs[k - 1]!, ys[k]! - ys[k - 1]!);
  }
  return { xs, ys, cumulative };
}

/** Distance from (x, y) to the nearest point of a polyline. */
function distanceTo(points: readonly Point[], x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let k = 1; k < points.length; k++) {
    const [ax, ay] = points[k - 1]!;
    const [bx, by] = points[k]!;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
  }
  return best;
}

/** Points every 5 cm along a polyline, with their distance along it. */
function* densely(points: readonly Point[]): Generator<[number, number, number]> {
  let along = 0;
  for (let k = 1; k < points.length; k++) {
    const [ax, ay] = points[k - 1]!;
    const [bx, by] = points[k]!;
    const length = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(length / 0.05));
    for (let m = k === 1 ? 0 : 1; m <= steps; m++) {
      yield [
        ax + ((bx - ax) * m) / steps,
        ay + ((by - ay) * m) / steps,
        along + (length * m) / steps,
      ];
    }
    along += length;
  }
}

/** A cross of two-lane roads, so turns and through movements meet at many angles. */
function twoLaneCross(): LaneGraph {
  const road = (id: string, to: string): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: 'c',
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}, {}],
    backward: [{}, {}],
  });
  const far = (id: string, x: number, y: number): NetworkNode => ({
    id,
    position: [x, y],
    control: 'none',
  });
  const network: RoadNetwork = {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [
      { id: 'c', position: [0, 0], control: 'signal' },
      far('n', 0, -200),
      far('e', 200, 0),
      far('s', 0, 200),
      far('w', -200, 0),
    ],
    roads: [road('rn', 'n'), road('re', 'e'), road('rs', 's'), road('rw', 'w')],
    zones: [],
  };
  return buildLaneGraph(network);
}

describe('conflict stretches', () => {
  it('catch a pass closer than 2.5 m that falls between two sample points', () => {
    // Codex's case from !30 note 3192: the nearest point of `a` to `b` is midway
    // between two of a's samples, which are each just over 2.5 m away.
    const a = path([
      [0, 0],
      [10, 0],
    ]);
    const b = path([
      [0.25, 2.49],
      [0.25, 6],
    ]);
    const stretch = nearStretch(a, b, 2.5);
    expect(stretch).not.toBeNull();
    expect(stretch![0]).toBeLessThanOrEqual(0.25);
    expect(stretch![1]).toBeGreaterThanOrEqual(0.25);
  });

  it('record every pair of paths that comes within 2.5 m, and all of each stretch', () => {
    const graph = twoLaneCross();
    const laneIndex = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
    const J = buildJunctionTables(
      graph,
      laneIndex,
      graph.lanes.map((lane) => path(lane.points)),
    );
    const connectors = graph.lanes.flatMap((lane, i) => (lane.nodeId === 'c' ? [i] : []));
    const feeds = (a: number) =>
      graph.lanes.flatMap((l, i) => (l.successorIds.includes(graph.lanes[a]!.id) ? [i] : []));
    let pairs = 0;
    for (const a of connectors) {
      for (const b of connectors) {
        if (a === b) continue;
        const la = graph.lanes[a]!;
        const lb = graph.lanes[b]!;
        // Running on into each other is car-following; leaving one lane is `parting`.
        if (la.successorIds.includes(lb.id) || lb.successorIds.includes(la.id)) continue;
        if (feeds(a).some((p) => feeds(b).includes(p))) continue;
        const k = J.conflicts[a]!.indexOf(b);
        for (const [x, y, s] of densely(la.points)) {
          if (distanceTo(lb.points, x, y) >= 2.5) continue;
          // This pair comes that close here, so it must be recorded, covering this point.
          expect(k, `${la.id} near ${lb.id}`).toBeGreaterThanOrEqual(0);
          expect(s).toBeGreaterThanOrEqual(J.conflictMineIn[a]![k]! - 1e-9);
          expect(s).toBeLessThanOrEqual(J.conflictMineOut[a]![k]! + 1e-9);
          pairs++;
        }
      }
    }
    expect(pairs).toBeGreaterThan(1000);
  });
});
