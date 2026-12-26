import type { Lane, LaneGraph, Point, RoadClass } from '@gridlock/contracts';

// The shapes of the roads, worked out once from the sim's lane graph and
// drawn by the renderer (B28; docs/design/handoff/08-change-list.md › Map
// renderer). Everything here follows the lanes the sim built: where a turn bay
// begins and the lanes beside it move over (its 20 m taper), the paving and
// the paint move with them, so paint and cars always agree. Drawing only:
// nothing here goes back to the sim.

type Road = LaneGraph['roads'][number];
type Node = LaneGraph['nodes'][number];

/**
 * A line moved sideways by `by` metres: positive is to the right of travel
 * (+y is south, so east-bound's right is south). Bends are mitred, and a
 * sharp one is capped at twice the offset so it can't spike.
 */
export function offsetLine(points: readonly Point[], by: number): Point[] {
  const normals: Point[] = [];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]![0] - points[i - 1]![0];
    const dy = points[i]![1] - points[i - 1]![1];
    const length = Math.hypot(dx, dy) || 1;
    normals.push([-dy / length, dx / length]);
  }
  return points.map((point, i) => {
    const before = normals[Math.max(0, i - 1)] ?? [0, 0];
    const after = normals[Math.min(normals.length - 1, i)] ?? before;
    let nx = before[0] + after[0];
    let ny = before[1] + after[1];
    const length = Math.hypot(nx, ny);
    if (length < 1e-9) return [point[0] + before[0] * by, point[1] + before[1] * by];
    nx /= length;
    ny /= length;
    // The mitre is longer than the offset by 1 / cos(half the bend).
    const stretch = Math.min(2, 1 / Math.max(1e-9, nx * before[0] + ny * before[1]));
    return [point[0] + nx * by * stretch, point[1] + ny * by * stretch];
  });
}

/** The length of a line. */
export function lineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  }
  return total;
}

/**
 * A line as dashes: `on` metres of paint, `off` metres of gap, from its
 * start. A dash that reaches a bend carries on round it.
 */
export function dashes(points: readonly Point[], on: number, off: number): Point[][] {
  const out: Point[][] = [];
  if (on <= 0 || points.length < 2) return out;
  let painting = true;
  let left = on;
  let dash: Point[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    let from = points[i - 1]!;
    const to = points[i]!;
    let room = Math.hypot(to[0] - from[0], to[1] - from[1]);
    while (room > left) {
      const share = left / room;
      const cut: Point = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
      if (painting) {
        dash.push(cut);
        out.push(dash);
      }
      painting = !painting;
      dash = [cut];
      room -= left;
      left = painting ? on : off;
      from = cut;
    }
    left -= room;
    if (painting) dash.push(to);
  }
  if (painting && dash.length > 1) out.push(dash);
  return out;
}

/** The smallest outline round a set of points (Andrew's monotone chain), clockwise on screen. */
export function hull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const turn = (o: Point, a: Point, b: Point) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: readonly Point[]) => {
    const chain: Point[] = [];
    for (const point of list) {
      while (chain.length >= 2 && turn(chain.at(-2)!, chain.at(-1)!, point) <= 0) chain.pop();
      chain.push(point);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/**
 * A road's lanes, each direction's from the middle of the road out to the
 * kerb. A lane's direction is the end it leads to: its turning paths are at
 * the road's `to` end (forward) or its `from` end (backward). Only where that
 * can't tell (a road from a node back to itself, a lane with no way on) does
 * the lane's own heading against the road's ends decide, which a road that
 * doubles back on itself could fool.
 */
export function roadSides(
  road: Road,
  lanes: ReadonlyMap<string, Lane>,
): { forward: Lane[]; backward: Lane[] } {
  const from = road.centreline[0]!;
  const to = road.centreline.at(-1)!;
  const forward: Lane[] = [];
  const backward: Lane[] = [];
  for (const id of road.laneIds) {
    const lane = lanes.get(id);
    if (!lane || lane.kind === 'connector') continue;
    const ends = new Set(
      lane.successorIds.flatMap((next) => {
        const node = lanes.get(next)?.nodeId;
        return node === undefined ? [] : [node];
      }),
    );
    const toEnd = ends.has(road.toNodeId);
    const fromEnd = ends.has(road.fromNodeId);
    if (toEnd !== fromEnd) {
      (toEnd ? forward : backward).push(lane);
      continue;
    }
    const a = lane.points[0]!;
    const b = lane.points.at(-1)!;
    // The sim lists each direction's lanes from the left of travel to the right.
    const along = (b[0] - a[0]) * (to[0] - from[0]) + (b[1] - a[1]) * (to[1] - from[1]);
    (along >= 0 ? forward : backward).push(lane);
  }
  return { forward, backward };
}

/** One road's shapes, in map metres. */
export interface RoadShape {
  id: string;
  class: RoadClass;
  /** The road's middle line between its junctions, in the forward direction. */
  spine: Point[];
  /** How far the full-length lanes reach to the left and to the right of the spine. */
  left: number;
  right: number;
  /** Every lane, as its own middle line and width: a strip of paving each. */
  lanes: { points: Point[]; width: number }[];
  /** The line between the two directions, where the road has two. */
  centre: Point[] | null;
  /** The lines between lanes going the same way, to be dashed: a bay's edge runs only as long as the bay. */
  dividers: Point[][];
}

/**
 * A road's paving and paint from its lanes. The paving is every lane's own
 * strip, plus the core between the outermost full-length lanes: where a turn
 * bay's taper moves the lanes over, the core keeps the wedge they leave paved.
 */
export function roadShape(
  road: Road,
  lanes: ReadonlyMap<string, Lane>,
  spine: Point[],
): RoadShape | null {
  const { forward, backward } = roadSides(road, lanes);
  const all = [...forward, ...backward];
  if (all.length === 0 || spine.length < 2) return null;
  const width = all[0]!.widthM;
  const full = (side: readonly Lane[]) => side.filter((lane) => lane.kind === 'driving').length;
  const twoWay = backward.length > 0 && forward.length > 0;
  // One-way lanes sit centred on the middle line; two-way, each direction keeps to its right.
  const oneWay = (forward.length > 0 ? full(forward) : full(backward)) * width;
  const dividers: Point[][] = [];
  for (const side of [forward, backward]) {
    for (let i = 0; i + 1 < side.length; i++) {
      const inner = side[i]!;
      const outer = side[i + 1]!;
      // Along the shorter of the two: a bay's edge stops where the bay does.
      if (outer.kind === 'turn') dividers.push(offsetLine(outer.points, -outer.widthM / 2));
      else dividers.push(offsetLine(inner.points, inner.widthM / 2));
    }
  }
  return {
    id: road.id,
    class: road.class,
    spine,
    left: twoWay ? full(backward) * width : oneWay / 2,
    right: twoWay ? full(forward) * width : oneWay / 2,
    lanes: all.map((lane) => ({ points: lane.points, width: lane.widthM })),
    centre: twoWay ? spine : null,
    dividers,
  };
}

/** The core of a road as an outline: from `left + grow` on one side of the spine to `right + grow` on the other, with square ends. */
export function coreOutline(shape: RoadShape, grow = 0): Point[] {
  return [
    ...offsetLine(shape.spine, -(shape.left + grow)),
    ...offsetLine(shape.spine, shape.right + grow).reverse(),
  ];
}

/** One junction's shapes. */
export interface JunctionShape {
  id: string;
  /** The biggest class of road that meets here: the junction is paved as that road. */
  class: RoadClass;
  /**
   * The paved middle: the outline round the ends of every turning path here,
   * so the roads end square against it. Empty where there are none.
   */
  outline: Point[];
  /** A dead end: its road ends in a round cap of this radius about this point, as well. */
  cap: { at: Point; radius: number } | null;
}

const CLASS_RANK: Record<RoadClass, number> = { local: 0, collector: 1, arterial: 2 };

/**
 * The junctions' shapes: where turning paths cross, from the ends of the
 * paths the sim built. The outline runs round those ends, so its corners are
 * cut where the sim's turns cut them: a square corner would put a turning
 * car's path over the sidewalk.
 */
export function junctionShapes(graph: LaneGraph): JunctionShape[] {
  const corners = new Map<string, Point[]>();
  for (const lane of graph.lanes) {
    if (lane.kind !== 'connector' || !lane.nodeId) continue;
    const list = corners.get(lane.nodeId) ?? [];
    const half = lane.widthM / 2;
    const ends: [Point, Point][] = [
      [lane.points[0]!, lane.points[1]!],
      [lane.points.at(-1)!, lane.points.at(-2)!],
    ];
    for (const [end, next] of ends) {
      const dx = next[0] - end[0];
      const dy = next[1] - end[1];
      const length = Math.hypot(dx, dy) || 1;
      list.push(
        [end[0] - (dy / length) * half, end[1] + (dx / length) * half],
        [end[0] + (dy / length) * half, end[1] - (dx / length) * half],
      );
    }
    corners.set(lane.nodeId, list);
  }
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const meeting = new Map<string, Road[]>();
  for (const road of graph.roads) {
    for (const nodeId of [road.fromNodeId, road.toNodeId]) {
      meeting.set(nodeId, [...(meeting.get(nodeId) ?? []), road]);
    }
  }
  return graph.nodes.flatMap((node: Node): JunctionShape[] => {
    const roads = meeting.get(node.id) ?? [];
    if (roads.length === 0) return [];
    const biggest = roads.reduce((best, road) =>
      CLASS_RANK[road.class] > CLASS_RANK[best.class] ? road : best,
    );
    const turning = hull(corners.get(node.id) ?? []);
    const outline = turning.length >= 3 ? turning : [];
    if (roads.length !== 1) {
      return outline.length > 0 ? [{ id: node.id, class: biggest.class, outline, cap: null }] : [];
    }
    // A dead end: round, as wide as the road's lanes where they end, round
    // the path cars turn back on. (Its full-length lanes: a turn bay begins
    // along the road, not at its end.)
    const sides = roadSides(roads[0]!, lanes);
    const forward = sides.forward.filter((lane) => lane.kind === 'driving');
    const backward = sides.backward.filter((lane) => lane.kind === 'driving');
    const atNode = roads[0]!.toNodeId === node.id;
    const ends = [
      ...forward.map((lane) => (atNode ? lane.points.at(-1)! : lane.points[0]!)),
      ...backward.map((lane) => (atNode ? lane.points[0]! : lane.points.at(-1)!)),
    ];
    if (ends.length === 0) {
      return outline.length > 0 ? [{ id: node.id, class: biggest.class, outline, cap: null }] : [];
    }
    const at: Point = [
      ends.reduce((sum, point) => sum + point[0], 0) / ends.length,
      ends.reduce((sum, point) => sum + point[1], 0) / ends.length,
    ];
    const reach = Math.max(...ends.map((point) => Math.hypot(point[0] - at[0], point[1] - at[1])));
    const width = (forward[0] ?? backward[0])!.widthM;
    return [{ id: node.id, class: biggest.class, outline, cap: { at, radius: reach + width / 2 } }];
  });
}

/**
 * Where a lane's cars stop and wait: a bar across the lane's end, for lanes
 * that arrive at lights or an all-way stop, and at a two-way stop for the
 * roads that do not keep going. The bar is where the sim stops the cars.
 */
export function stopBars(graph: LaneGraph): [Point, Point][] {
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const bars: [Point, Point][] = [];
  for (const lane of graph.lanes) {
    if (lane.kind === 'connector') continue;
    const nodeId = lane.successorIds.map((id) => lanes.get(id)?.nodeId).find((id) => id);
    const node = nodeId === undefined ? undefined : nodes.get(nodeId);
    if (!node) continue;
    const stops =
      node.control === 'signal' ||
      node.control === 'all_way_stop' ||
      (node.control === 'stop' && !node.priorityRoadIds?.includes(lane.roadId ?? ''));
    if (!stops) continue;
    const end = lane.points.at(-1)!;
    const before = lane.points.at(-2)!;
    const dx = end[0] - before[0];
    const dy = end[1] - before[1];
    const length = Math.hypot(dx, dy) || 1;
    const half = lane.widthM / 2;
    bars.push([
      [end[0] + (dy / length) * half, end[1] - (dx / length) * half],
      [end[0] - (dy / length) * half, end[1] + (dx / length) * half],
    ]);
  }
  return bars;
}

/** A zebra crossing's sizes, metres: how deep, its stripes and gaps, and how far past the stop bar. */
export interface CrosswalkSize {
  depth: number;
  stripe: number;
  gap: number;
  setback: number;
}

/**
 * The zebra crossings (08-change-list.md › crosswalk zebras): one across
 * each road where it meets a junction with lights or stop signs, just past
 * the stop bar on the junction's side, the full width of the road's lanes.
 * Each stripe is a quadrilateral, running the way the traffic does. At
 * lights the crossing starts `atLights` metres past the stop bar instead
 * (at least `size.setback`), clear of the signal's coloured bar, whose depth
 * on the map grows as the map zooms out.
 */
export function crosswalks(
  graph: LaneGraph,
  size: CrosswalkSize,
  atLights = size.setback,
): Point[][] {
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const controls = new Map(graph.nodes.map((node) => [node.id, node.control]));
  const stripes: Point[][] = [];
  for (const road of graph.roads) {
    const sides = roadSides(road, lanes);
    for (const end of ['to', 'from'] as const) {
      const control = controls.get(end === 'to' ? road.toNodeId : road.fromNodeId);
      if (control !== 'signal' && control !== 'all_way_stop' && control !== 'stop') continue;
      // The way into the junction, from the road's middle line.
      const line = end === 'to' ? road.centreline : [...road.centreline].reverse();
      const a = line.at(-2)!;
      const b = line.at(-1)!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const into: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const across: Point = [-into[1], into[0]];
      // Every lane's edge where it meets the junction: arriving lanes end there, leaving lanes start.
      const arriving = end === 'to' ? sides.forward : sides.backward;
      const leaving = end === 'to' ? sides.backward : sides.forward;
      // Signal bars are drawn across arriving lanes only: a one-way road's
      // leaving end has none to clear, so it keeps the design's setback (Codex, !130).
      const setback =
        control === 'signal' && arriving.length > 0
          ? Math.max(size.setback, atLights)
          : size.setback;
      const edges = [
        ...arriving.map((lane) => ({ at: lane.points.at(-1)!, half: lane.widthM / 2 })),
        ...leaving.map((lane) => ({ at: lane.points[0]!, half: lane.widthM / 2 })),
      ];
      if (edges.length === 0) continue;
      const dot = (p: Point, u: Point) => p[0] * u[0] + p[1] * u[1];
      const lo = Math.min(...edges.map((e) => dot(e.at, across) - e.half));
      const hi = Math.max(...edges.map((e) => dot(e.at, across) + e.half));
      // From the stop bar of the lanes that reach furthest in.
      const bar = Math.max(...arriving.map((lane) => dot(lane.points.at(-1)!, into)), -Infinity);
      const base =
        (Number.isFinite(bar) ? bar : Math.max(...edges.map((e) => dot(e.at, into)))) + setback;
      const point = (u: number, v: number): Point => [
        u * into[0] + v * across[0],
        u * into[1] + v * across[1],
      ];
      const pitch = size.stripe + size.gap;
      const count = Math.max(1, Math.floor((hi - lo + size.gap) / pitch));
      // Centred across the road.
      const start = (lo + hi) / 2 - (count * pitch - size.gap) / 2;
      for (let i = 0; i < count; i++) {
        const v0 = start + i * pitch;
        const v1 = v0 + size.stripe;
        stripes.push([
          point(base, v0),
          point(base + size.depth, v0),
          point(base + size.depth, v1),
          point(base, v1),
        ]);
      }
    }
  }
  return stripes;
}
