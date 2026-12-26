import type { LaneGraph } from '@gridlock/contracts';

// Static facts for lane changes (A9) and routing (A10), built once per lane
// graph: which road lanes run side by side the same way along one road (a
// group, listed from the left), and for every lane, which lane to take next
// toward each group the junction ahead leads to. Only + − × ÷, so every
// engine agrees.

export interface LaneGroups {
  /** Per group: a stable id, its road's id and direction ("r7/f" or "r7/b"), kept across edits. */
  ids: string[];
  /** Per lane: its group for road lanes, else -1. */
  group: Int32Array;
  /** Per lane: its place in its group, counted from the left (road lanes only). */
  order: Int32Array;
  /** Per group: its lanes, from the left. */
  lanes: Int32Array[];
  /** Per group: the groups a car can leave it for at the junction at its end, in a fixed order. */
  exits: Int32Array[];
  /**
   * Per lane: for each group reachable through the junction ahead (or, on a
   * connector, the rest of the way through it), the next lane to take toward
   * it. Keys are in a fixed order: a lane's successors in order, then each
   * successor's own keys.
   */
  toward: Map<number, number>[];
}

export interface Path {
  xs: Float64Array;
  ys: Float64Array;
  cumulative: Float64Array;
}

/** Where (x, y) is nearest a path: distance along it, and squared distance away. */
export interface Projection {
  s: number;
  d2: number;
}

/** The point of `path` nearest (x, y). Ties go to the earlier segment. */
export function project(path: Path, x: number, y: number, out: Projection): Projection {
  const { xs, ys, cumulative } = path;
  out.s = 0;
  out.d2 = Number.POSITIVE_INFINITY;
  for (let k = 1; k < xs.length; k++) {
    const ax = xs[k - 1]!;
    const ay = ys[k - 1]!;
    const dx = xs[k]! - ax;
    const dy = ys[k]! - ay;
    const length2 = dx * dx + dy * dy;
    let t = length2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / length2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + dx * t - x;
    const qy = ay + dy * t - y;
    const d2 = qx * qx + qy * qy;
    if (d2 < out.d2) {
      out.d2 = d2;
      out.s = cumulative[k - 1]! + (cumulative[k]! - cumulative[k - 1]!) * t;
    }
  }
  return out;
}

export function buildLaneGroups(graph: LaneGraph, laneIndex: Map<string, number>): LaneGroups {
  const n = graph.lanes.length;
  const group = new Int32Array(n).fill(-1);
  const order = new Int32Array(n).fill(-1);
  const lanes: Int32Array[] = [];
  const ids: string[] = [];

  // Each road's lanes, split by the end they run into and ordered from the
  // left by how far right of the road's centreline they finish.
  const byRoad = new Map<string, number[]>();
  graph.lanes.forEach((lane, i) => {
    if (lane.kind === 'connector' || lane.roadId === undefined) return;
    const list = byRoad.get(lane.roadId);
    if (list) list.push(i);
    else byRoad.set(lane.roadId, [i]);
  });
  for (const road of graph.roads) {
    const roadLanes = byRoad.get(road.id);
    if (!roadLanes) continue;
    const line = road.centreline;
    const [x0, y0] = line[0]!;
    const [x1, y1] = line[line.length - 1]!;
    // Travel directions at each end: along the last segment forward, back along the first.
    const fx = x1 - line[line.length - 2]![0];
    const fy = y1 - line[line.length - 2]![1];
    const bx = x0 - line[1]![0];
    const by = y0 - line[1]![1];
    const forward: [number, number][] = [];
    const backward: [number, number][] = [];
    for (const i of roadLanes) {
      const [ex, ey] = graph.lanes[i]!.points.at(-1)!;
      const toEnd = (ex - x1) * (ex - x1) + (ey - y1) * (ey - y1);
      const toStart = (ex - x0) * (ex - x0) + (ey - y0) * (ey - y0);
      // How far right of travel it ends: (end − node) · right of the direction, right = (−dy, dx).
      if (toEnd <= toStart) forward.push([i, -(ex - x1) * fy + (ey - y1) * fx]);
      else backward.push([i, -(ex - x0) * by + (ey - y0) * bx]);
    }
    for (const [side, way] of [
      [forward, 'f'],
      [backward, 'b'],
    ] as const) {
      if (side.length === 0) continue;
      side.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      const g = lanes.length;
      ids.push(`${road.id}/${way}`);
      lanes.push(Int32Array.from(side, ([i]) => i));
      side.forEach(([i], k) => {
        group[i] = g;
        order[i] = k;
      });
    }
  }

  // Connectors first: breadth-first through the junction to the road lanes
  // beyond, remembering the first step taken toward each group.
  const toward: Map<number, number>[] = graph.lanes.map(() => new Map());
  const successors = graph.lanes.map((lane) => lane.successorIds.map((id) => laneIndex.get(id)!));
  graph.lanes.forEach((lane, c) => {
    if (lane.kind !== 'connector') return;
    const map = toward[c]!;
    const seen = new Set<number>([c]);
    const queue: [number, number][] = successors[c]!.map((next) => [next, next]);
    for (let q = 0; q < queue.length; q++) {
      const [at, first] = queue[q]!;
      if (seen.has(at)) continue;
      seen.add(at);
      if (group[at]! >= 0) {
        if (!map.has(group[at]!)) map.set(group[at]!, first);
        continue;
      }
      for (const next of successors[at]!) queue.push([next, first]);
    }
  });
  graph.lanes.forEach((lane, i) => {
    if (lane.kind === 'connector') return;
    const map = toward[i]!;
    for (const next of successors[i]!) {
      if (group[next]! >= 0) {
        if (!map.has(group[next]!)) map.set(group[next]!, next);
        continue;
      }
      for (const g of toward[next]!.keys()) if (!map.has(g)) map.set(g, next);
    }
  });

  const exits = lanes.map((members) => {
    const seen: number[] = [];
    for (const i of members) {
      for (const g of toward[i]!.keys()) if (!seen.includes(g)) seen.push(g);
    }
    return Int32Array.from(seen);
  });
  return { ids, group, order, lanes, exits, toward };
}
