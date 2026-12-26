import type { IntersectionControl, LaneGraph, Movement } from '@gridlock/contracts';

// Static facts about each junction, built once per lane graph: what control
// governs each connector, and which connectors' paths cross or merge (and
// where along each). The simulation's give-way rules (A8) read these.

/** Controls as small integers for the hot loop. */
export const Control = {
  none: 0,
  stop: 1,
  allWayStop: 2,
  signal: 3,
  roundabout: 4,
} as const;

const CONTROL_CODE: Record<IntersectionControl, number> = {
  none: Control.none,
  stop: Control.stop,
  all_way_stop: Control.allWayStop,
  signal: Control.signal,
  roundabout: Control.roundabout,
};

/** Lower goes first when both may: through traffic, then right turns, then left, then U-turns. */
const MOVEMENT_RANK: Record<Movement, number> = { through: 0, right: 1, left: 2, u_turn: 3 };

/**
 * Two paths conflict where their centrelines come within this of each other:
 * two car widths (1.8 m) and some margin, so cars on them can touch there.
 */
const CONFLICT_REACH_M = 2.5;
/** Paths are checked at points this far apart, and each stretch is widened by as much. */
const SAMPLE_STEP_M = 0.5;

export interface JunctionTables {
  /** Per lane: index of its node for connectors, else -1. */
  node: Int32Array;
  /** Per lane: the Control of its node (connectors only). */
  control: Uint8Array;
  /** Per lane: MOVEMENT_RANK of a connector. */
  rank: Uint8Array;
  /** Per lane: 1 for a connector leaving a priority road at a two-way stop. */
  priority: Uint8Array;
  /** Per lane: 1 for a roundabout ring segment, 2 for an entry onto the ring. */
  ring: Uint8Array;
  /** Per lane: 1 for a right turn (right on red after a stop). */
  right: Uint8Array;
  /** Per connector: unit direction it starts in (x, y), for "on my right". */
  dirX: Float64Array;
  dirY: Float64Array;
  /** Per lane: lanes whose successors include it. */
  predecessors: Int32Array[];
  /**
   * Per connector: the connectors it conflicts with, and for each, the
   * stretch of this path (mine) and of theirs that come within
   * CONFLICT_REACH_M of the other, as metres along each from its start.
   */
  conflicts: Int32Array[];
  conflictMineIn: Float64Array[];
  conflictMineOut: Float64Array[];
  conflictTheirsIn: Float64Array[];
  conflictTheirsOut: Float64Array[];
  /**
   * Per connector: how far along it a car must be to have parted from the
   * other connectors leaving the same lane (CONFLICT_REACH_M apart), else 0.
   * Until then it is still in front of the cars following it on those.
   */
  parting: Float64Array;
}

interface Path {
  xs: Float64Array;
  ys: Float64Array;
  cumulative: Float64Array;
}

/** Squared distance from (x, y) to the nearest point of path `b`. */
function distance2To(b: Path, x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let k = 1; k < b.xs.length; k++) {
    const ax = b.xs[k - 1]!;
    const ay = b.ys[k - 1]!;
    const dx = b.xs[k]! - ax;
    const dy = b.ys[k]! - ay;
    const length2 = dx * dx + dy * dy;
    let t = length2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / length2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + dx * t - x;
    const qy = ay + dy * t - y;
    const d2 = qx * qx + qy * qy;
    if (d2 < best) best = d2;
  }
  return best;
}

/**
 * The stretch of path `a` within `reach` of path `b`, as [in, out] metres
 * along `a`, or null if they never come that close. Checked at points at most
 * SAMPLE_STEP_M apart (+ − × ÷ only). Every point of `a` lies within half a
 * step of one, so testing against `reach` plus half a step never misses a
 * closer pass; the stretch is then widened by a step at each end.
 */
export function nearStretch(a: Path, b: Path, within: number): [number, number] | null {
  const reach = within + SAMPLE_STEP_M / 2;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < b.xs.length; k++) {
    minX = Math.min(minX, b.xs[k]!);
    maxX = Math.max(maxX, b.xs[k]!);
    minY = Math.min(minY, b.ys[k]!);
    maxY = Math.max(maxY, b.ys[k]!);
  }
  const reach2 = reach * reach;
  let first = -1;
  let last = -1;
  for (let i = 1; i < a.xs.length; i++) {
    const length = a.cumulative[i]! - a.cumulative[i - 1]!;
    const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP_M));
    for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
      const t = k / steps;
      const x = a.xs[i - 1]! + (a.xs[i]! - a.xs[i - 1]!) * t;
      const y = a.ys[i - 1]! + (a.ys[i]! - a.ys[i - 1]!) * t;
      if (x < minX - reach || x > maxX + reach || y < minY - reach || y > maxY + reach) continue;
      if (distance2To(b, x, y) > reach2) continue;
      const s = a.cumulative[i - 1]! + length * t;
      if (first < 0) first = s;
      last = s;
    }
  }
  if (first < 0) return null;
  return [Math.max(0, first - SAMPLE_STEP_M), Math.min(a.cumulative.at(-1)!, last + SAMPLE_STEP_M)];
}

/**
 * Junction tables for a lane graph. `paths` are the lanes' points and
 * cumulative lengths as the simulation already holds them.
 */
export function buildJunctionTables(
  graph: LaneGraph,
  laneIndex: ReadonlyMap<string, number>,
  paths: readonly Path[],
): JunctionTables {
  const n = graph.lanes.length;
  const nodeIndex = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const tables: JunctionTables = {
    node: new Int32Array(n).fill(-1),
    control: new Uint8Array(n),
    rank: new Uint8Array(n),
    priority: new Uint8Array(n),
    ring: new Uint8Array(n),
    right: new Uint8Array(n),
    dirX: new Float64Array(n),
    dirY: new Float64Array(n),
    predecessors: [],
    conflicts: [],
    conflictMineIn: [],
    conflictMineOut: [],
    conflictTheirsIn: [],
    conflictTheirsOut: [],
    parting: new Float64Array(n),
  };
  const predecessors: number[][] = Array.from({ length: n }, () => []);
  graph.lanes.forEach((lane, i) => {
    for (const id of lane.successorIds) predecessors[laneIndex.get(id)!]!.push(i);
  });
  tables.predecessors = predecessors.map((list) => Int32Array.from(list));

  const priorityRoads = new Map(
    graph.nodes.map((node) => [node.id, new Set(node.priorityRoadIds)]),
  );
  const roadOf = (lane: number) => graph.lanes[lane]!.roadId;
  const byNode: number[][] = graph.nodes.map(() => []);
  graph.lanes.forEach((lane, i) => {
    if (lane.kind !== 'connector' || lane.nodeId === undefined) return;
    const node = nodeIndex.get(lane.nodeId)!;
    byNode[node]!.push(i);
    tables.node[i] = node;
    tables.control[i] = CONTROL_CODE[graph.nodes[node]!.control];
    tables.rank[i] = MOVEMENT_RANK[lane.movement ?? 'through'];
    tables.right[i] = lane.movement === 'right' ? 1 : 0;
    const from = predecessors[i]![0];
    const fromRoad = from === undefined ? undefined : roadOf(from);
    if (fromRoad !== undefined && priorityRoads.get(lane.nodeId)!.has(fromRoad))
      tables.priority[i] = 1;
    if (tables.control[i] === Control.roundabout) {
      // Entries come off a road; ring segments lead on to other ring segments;
      // exits lead off to a road.
      const next = laneIndex.get(lane.successorIds[0] ?? '');
      if (fromRoad !== undefined) tables.ring[i] = 2;
      else if (next !== undefined && graph.lanes[next]!.kind === 'connector') tables.ring[i] = 1;
    }
    const path = paths[i]!;
    const length = Math.sqrt((path.xs[1]! - path.xs[0]!) ** 2 + (path.ys[1]! - path.ys[0]!) ** 2);
    tables.dirX[i] = length > 0 ? (path.xs[1]! - path.xs[0]!) / length : 0;
    tables.dirY[i] = length > 0 ? (path.ys[1]! - path.ys[0]!) / length : 0;
  });

  const conflicts: number[][] = Array.from({ length: n }, () => []);
  const mineIn: number[][] = Array.from({ length: n }, () => []);
  const mineOut: number[][] = Array.from({ length: n }, () => []);
  const theirsIn: number[][] = Array.from({ length: n }, () => []);
  const theirsOut: number[][] = Array.from({ length: n }, () => []);
  const record = (a: number, b: number, sa: [number, number], sb: [number, number]) => {
    conflicts[a]!.push(b);
    mineIn[a]!.push(sa[0]);
    mineOut[a]!.push(sa[1]);
    theirsIn[a]!.push(sb[0]);
    theirsOut[a]!.push(sb[1]);
    conflicts[b]!.push(a);
    mineIn[b]!.push(sb[0]);
    mineOut[b]!.push(sb[1]);
    theirsIn[b]!.push(sa[0]);
    theirsOut[b]!.push(sa[1]);
  };
  const leads = (a: number, b: number) => graph.lanes[a]!.successorIds.includes(graph.lanes[b]!.id);
  for (const connectors of byNode) {
    for (let x = 0; x < connectors.length; x++) {
      const a = connectors[x]!;
      for (let y = x + 1; y < connectors.length; y++) {
        const b = connectors[y]!;
        // One running on into the other (round a ring) is car-following, not a conflict.
        if (leads(a, b) || leads(b, a)) continue;
        const pa = paths[a]!;
        const pb = paths[b]!;
        const nearA = nearStretch(pa, pb, CONFLICT_REACH_M);
        const nearB = nearA && nearStretch(pb, pa, CONFLICT_REACH_M);
        if (!nearA || !nearB) continue;
        if (predecessors[a]!.some((p) => predecessors[b]!.includes(p))) {
          // Leaving the same lane: the car ahead stays in front until they part (see `parting`).
          tables.parting[a] = Math.max(tables.parting[a]!, nearA[1]);
          tables.parting[b] = Math.max(tables.parting[b]!, nearB[1]);
          continue;
        }
        record(a, b, nearA, nearB);
      }
    }
  }
  tables.conflicts = conflicts.map((list) => Int32Array.from(list));
  tables.conflictMineIn = mineIn.map((list) => Float64Array.from(list));
  tables.conflictMineOut = mineOut.map((list) => Float64Array.from(list));
  tables.conflictTheirsIn = theirsIn.map((list) => Float64Array.from(list));
  tables.conflictTheirsOut = theirsOut.map((list) => Float64Array.from(list));
  return tables;
}
