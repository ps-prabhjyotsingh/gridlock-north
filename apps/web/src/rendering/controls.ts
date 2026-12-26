import type { Lane, LaneGraph, Movement, Point } from '@gridlock/contracts';

// Where a junction's controls are drawn (B28; 06-three-zooms): a bar of
// colour across each lane at the lights, an octagon beside each road that
// has to stop, and, far out, one small mark for each junction. Worked out
// once from the lane graph; the renderer sizes and colours them. Drawing
// only: nothing here goes back to the sim.

/** One piece of a lane's signal bar: the state of one of the lane's moves. */
export interface SignalBar {
  /** Index in `graph.lanes` (and so in a frame's `laneSignals`) of the turning path whose state colours this piece. */
  connector: number;
  /** The middle of the lane's end, where its cars stop. */
  at: Point;
  /** Unit vectors: on into the junction, and across the lane to the right of travel. */
  along: Point;
  across: Point;
  /** This piece's span across the lane, in metres from its middle (negative is left). */
  from: number;
  to: number;
}

/** Left to right across the lane, as the driver sees the moves. */
const MOVE_ORDER: Record<Movement, number> = { u_turn: 0, left: 1, through: 2, right: 3 };

/**
 * The signal bars: for each lane arriving at lights, one piece for each move
 * the lane allows, left to right, so a lane for "left or straight on" shows
 * the arrow's green beside the red. `gap` metres are left between neighbouring
 * lanes' bars.
 */
export function signalBars(graph: LaneGraph, gap: number): SignalBar[] {
  const index = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
  const signalled = new Set(
    graph.nodes.filter((node) => node.control === 'signal').map((node) => node.id),
  );
  const bars: SignalBar[] = [];
  for (const lane of graph.lanes) {
    if (lane.kind === 'connector') continue;
    // One turning path for each move: the first the sim lists.
    const moves = new Map<Movement, number>();
    for (const id of lane.successorIds) {
      const i = index.get(id);
      const next = i === undefined ? undefined : graph.lanes[i];
      if (!next || next.kind !== 'connector' || !next.nodeId || !signalled.has(next.nodeId)) {
        continue;
      }
      const move = next.movement ?? 'through';
      if (!moves.has(move)) moves.set(move, i!);
    }
    if (moves.size === 0) continue;
    const { at, along, across } = laneEnd(lane);
    const half = Math.max(0, lane.widthM / 2 - gap / 2);
    const ordered = [...moves].sort((a, b) => MOVE_ORDER[a[0]] - MOVE_ORDER[b[0]]);
    const step = (2 * half) / ordered.length;
    ordered.forEach(([, connector], i) => {
      bars.push({
        connector,
        at,
        along,
        across,
        from: -half + i * step,
        to: -half + (i + 1) * step,
      });
    });
  }
  return bars;
}

/** A lane's end, and the unit vectors on from it and across it to the right. */
function laneEnd(lane: Lane): { at: Point; along: Point; across: Point } {
  const at = lane.points.at(-1)!;
  const before = lane.points.at(-2)!;
  const dx = at[0] - before[0];
  const dy = at[1] - before[1];
  const length = Math.hypot(dx, dy) || 1;
  const along: Point = [dx / length, dy / length];
  return { at, along, across: [-along[1], along[0]] };
}

/** The four corners of a bar's piece, `start` to `start + depth` metres on from the lane's end. */
export function barCorners(bar: SignalBar, start: number, depth: number): Point[] {
  const corner = (side: number, forward: number): Point => [
    bar.at[0] + bar.across[0] * side + bar.along[0] * forward,
    bar.at[1] + bar.across[1] * side + bar.along[1] * forward,
  ];
  return [
    corner(bar.from, start),
    corner(bar.to, start),
    corner(bar.to, start + depth),
    corner(bar.from, start + depth),
  ];
}

/** A stop sign: beside a road that has to stop, on the driver's right, at the stop line. */
export interface StopSign {
  nodeId: string;
  /** Every road stops here (an all-way stop). */
  allWay: boolean;
  /** Where the outermost lane's stop line meets its right-hand edge. */
  kerb: Point;
  /** Unit vectors: on into the junction, and away from the road to the right. */
  along: Point;
  across: Point;
}

/**
 * The stop signs: one for each road that stops at an all-way stop, and at a
 * two-way stop one for each road that does not keep going.
 */
export function stopSigns(graph: LaneGraph): StopSign[] {
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  // The lane furthest to the driver's right, for each road arriving at each junction.
  const outermost = new Map<string, { sign: StopSign; reach: number }>();
  for (const lane of graph.lanes) {
    if (lane.kind === 'connector' || !lane.roadId) continue;
    const nodeId = lane.successorIds.map((id) => lanes.get(id)?.nodeId).find((id) => id);
    const node = nodeId === undefined ? undefined : nodes.get(nodeId);
    if (!node) continue;
    const allWay = node.control === 'all_way_stop';
    const stops =
      allWay || (node.control === 'stop' && !node.priorityRoadIds?.includes(lane.roadId));
    if (!stops) continue;
    const { at, along, across } = laneEnd(lane);
    const half = lane.widthM / 2;
    const kerb: Point = [at[0] + across[0] * half, at[1] + across[1] * half];
    const reach = kerb[0] * across[0] + kerb[1] * across[1];
    const key = `${node.id}\n${lane.roadId}`;
    const best = outermost.get(key);
    if (!best || reach > best.reach) {
      outermost.set(key, { sign: { nodeId: node.id, allWay, kerb, along, across }, reach });
    }
  }
  return [...outermost.values()].map((entry) => entry.sign);
}

/** A signal head: beside a road arriving at lights, on the driver's right, at the stop line. */
export interface SignalHead {
  nodeId: string;
  /** Where the outermost lane's stop line meets its right-hand edge. */
  kerb: Point;
  /** Unit vectors: on into the junction, and away from the road to the right. */
  along: Point;
  across: Point;
  /** Index in `graph.lanes` of the turning path whose state the head shows: straight on where the lane goes straight on. */
  connector: number;
}

/** The signal heads: one for each road arriving at each junction with lights. */
export function signalHeads(graph: LaneGraph): SignalHead[] {
  const index = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
  const signalled = new Set(
    graph.nodes.filter((node) => node.control === 'signal').map((node) => node.id),
  );
  // Where a head stands comes from the road's outermost lane; what it shows,
  // from any of the road's lanes: straight on wherever one goes straight on
  // (an inner through lane beside an outer right-turn-only lane shows through).
  const outermost = new Map<string, { head: Omit<SignalHead, 'connector'>; reach: number }>();
  const shown = new Map<string, { connector: number; through: boolean }>();
  for (const lane of graph.lanes) {
    if (lane.kind === 'connector' || !lane.roadId) continue;
    let nodeId: string | undefined;
    for (const id of lane.successorIds) {
      const i = index.get(id);
      const next = i === undefined ? undefined : graph.lanes[i];
      if (!next?.nodeId || !signalled.has(next.nodeId)) continue;
      nodeId = next.nodeId;
      const key = `${nodeId}\n${lane.roadId}`;
      const through = (next.movement ?? 'through') === 'through';
      const now = shown.get(key);
      if (!now || (through && !now.through)) shown.set(key, { connector: i!, through });
    }
    if (nodeId === undefined) continue;
    const { at, along, across } = laneEnd(lane);
    const half = lane.widthM / 2;
    const kerb: Point = [at[0] + across[0] * half, at[1] + across[1] * half];
    const reach = kerb[0] * across[0] + kerb[1] * across[1];
    const key = `${nodeId}\n${lane.roadId}`;
    const best = outermost.get(key);
    if (!best || reach > best.reach) {
      outermost.set(key, { head: { nodeId, kerb, along, across }, reach });
    }
  }
  return [...outermost].map(([key, { head }]) => ({
    ...head,
    connector: shown.get(key)!.connector,
  }));
}

/** A roundabout's planted middle: a circle inside its ring's lanes. */
export interface Island {
  at: Point;
  radius: number;
}

/**
 * Each roundabout's island: as far out as the ring's turning paths allow,
 * less half a lane and `clearance` metres, so the ring stays paved.
 */
export function roundaboutIslands(graph: LaneGraph, clearance: number): Island[] {
  const islands: Island[] = [];
  for (const node of graph.nodes) {
    if (node.control !== 'roundabout') continue;
    let inner = Number.POSITIVE_INFINITY;
    for (const lane of graph.lanes) {
      if (lane.kind !== 'connector' || lane.nodeId !== node.id) continue;
      for (const point of lane.points) {
        const d = Math.hypot(point[0] - node.position[0], point[1] - node.position[1]);
        inner = Math.min(inner, d - lane.widthM / 2);
      }
    }
    const radius = inner - clearance;
    if (Number.isFinite(radius) && radius > 1) islands.push({ at: node.position, radius });
  }
  return islands;
}

/** A junction with lights, as one mark for far out: a dot for each road arriving, in that road's state. */
export interface SignalMark {
  nodeId: string;
  at: Point;
  /** For each road arriving: the way out to it from the junction (a unit vector) and the turning path whose state it shows. */
  arms: { toward: Point; connector: number }[];
}

/**
 * The far-out marks for junctions with lights. `approaches` are the turning
 * paths that stand for each road arriving (map.ts `signalApproaches`: the
 * straight-on move where there is one).
 */
export function signalMarks(graph: LaneGraph, approaches: readonly number[]): SignalMark[] {
  const marks = new Map<string, SignalMark>();
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const connector of approaches) {
    const lane = graph.lanes[connector];
    const node = lane?.nodeId === undefined ? undefined : nodes.get(lane.nodeId);
    if (!lane || !node) continue;
    // The turning path starts where the arriving lane ends: out that way is the road.
    const start = lane.points[0]!;
    const dx = start[0] - node.position[0];
    const dy = start[1] - node.position[1];
    const length = Math.hypot(dx, dy) || 1;
    const mark = marks.get(node.id) ?? { nodeId: node.id, at: node.position, arms: [] };
    mark.arms.push({ toward: [dx / length, dy / length], connector });
    marks.set(node.id, mark);
  }
  return [...marks.values()];
}

/** A regular octagon about `at`, `radius` to its flat sides, flat side up. */
export function octagon(at: Point, radius: number): Point[] {
  // A flat-topped octagon's corners sit at 22.5° and every 45° on; out to the corners is radius / cos 22.5°.
  const reach = radius / Math.cos(Math.PI / 8);
  return Array.from({ length: 8 }, (_, i): Point => {
    const angle = Math.PI / 8 + (i * Math.PI) / 4;
    return [at[0] + reach * Math.cos(angle), at[1] + reach * Math.sin(angle)];
  });
}
