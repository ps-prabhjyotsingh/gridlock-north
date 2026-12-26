import {
  findRoadNetworkIssues,
  type Edit,
  type EditRejectReason,
  type NetworkLane,
  type NetworkNode,
  type NetworkRoad,
  type Point,
  type PriceTable,
  type RoadClass,
  type RoadNetwork,
} from '@gridlock/contracts';
import {
  bedPerMetre,
  controlPrice,
  priceOfChange,
  pricePerMetreOfLength,
  roadLength,
  roundDollars,
  samePlan,
  laneMetres,
} from './pricing';

// Applies C2 edits to a road network: in order, all or nothing. Each edit is
// checked as it applies, priced against the network as the earlier edits left
// it (roads added and removed are netted over the batch; see `build`), and
// paired with the edits that undo it. When a road change leaves a
// node's control naming a road that no longer meets or arrives there (a
// two-way stop's priority road, a signal phase's green), those references are
// dropped, and the undo puts them back.

/**
 * The version of what an edit does. Raise it whenever the same batch of
 * edits, applied to the same network, would now build something different,
 * be refused where it was accepted, come back with different ids, or come
 * back with a different inverse (the batch that undoes it): a level's saved
 * progress is its edits, played again (apps/web's level save), and edits
 * saved under another version are not replayed. A change of the table's
 * prices is covered by the table's own `version`; a change in how a batch is
 * priced or how undo and redo are matched, by `PRICING_VERSION`.
 */
export const EDITS_VERSION = 1;

/** Why an edit batch couldn't apply; nothing changed. */
export class EditFailure extends Error {
  constructor(
    readonly reason: EditRejectReason,
    /** Which edit in the batch failed. */
    readonly editIndex: number,
    message: string,
    /** Where on the map it fails, when the failure has a place (C14). */
    readonly at?: Point,
  ) {
    super(message);
    this.name = 'EditFailure';
  }
}

/** A road's centreline: its ends and the bends between. */
function centreline(road: NetworkRoad, nodes: ReadonlyMap<string, NetworkNode>): Point[] {
  const from = nodes.get(road.fromNodeId);
  const to = nodes.get(road.toNodeId);
  if (!from || !to) return [];
  return [from.position, ...(road.via ?? []), to.position];
}

/**
 * Where node, road or lane `id` is on the map, for a refusal's tag: a node's
 * position, or the middle of a road's centreline. A lane's id is its road's
 * with a suffix ("main/f0", "main/bL"). Undefined when the network has no
 * such thing.
 */
export function placeOf(network: RoadNetwork, id: string): Point | undefined {
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const node = nodes.get(id);
  if (node) return node.position;
  const road =
    network.roads.find((r) => r.id === id) ??
    network.roads.find((r) => r.id === id.replace(/\/[fb](?:\d+|[LR])$/, ''));
  const line = road ? centreline(road, nodes) : [];
  if (line.length < 2) return undefined;
  let total = 0;
  for (let k = 1; k < line.length; k++) {
    total += Math.sqrt((line[k]![0] - line[k - 1]![0]) ** 2 + (line[k]![1] - line[k - 1]![1]) ** 2);
  }
  let left = total / 2;
  for (let k = 1; k < line.length; k++) {
    const [ax, ay] = line[k - 1]!;
    const [bx, by] = line[k]!;
    const length = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2);
    if (left <= length && length > 0) {
      const t = left / length;
      return [ax + (bx - ax) * t, ay + (by - ay) * t];
    }
    left -= length;
  }
  return line[line.length - 1];
}

/** Parallel stretches closer than this run along each other, m. */
const ALONGSIDE_M = 10;

/**
 * Where roads `a` and `b` conflict, for a refusal's tag: the first point
 * their centrelines cross; else the middle of the first stretch where they
 * run along each other; else a point where one's end or bend meets the
 * other; else the point of `a` nearest to `b`.
 */
export function crossingOf(network: RoadNetwork, a: string, b: string): Point | undefined {
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const lineOf = (id: string): Point[] => {
    const road = network.roads.find((r) => r.id === id);
    return road ? centreline(road, nodes) : [];
  };
  const one = lineOf(a);
  const two = lineOf(b);
  if (one.length < 2 || two.length < 2) return placeOf(network, a);
  let alongside: Point | undefined;
  let touch: Point | undefined;
  for (let i = 1; i < one.length; i++) {
    for (let j = 1; j < two.length; j++) {
      const [px, py] = one[i - 1]!;
      const [qx, qy] = two[j - 1]!;
      const rx = one[i]![0] - px;
      const ry = one[i]![1] - py;
      const sx = two[j]![0] - qx;
      const sy = two[j]![1] - qy;
      const cross = rx * sy - ry * sx;
      const r2 = rx * rx + ry * ry;
      const s2 = sx * sx + sy * sy;
      if (r2 === 0 || s2 === 0) continue;
      if (cross * cross > 1e-12 * r2 * s2) {
        const t = ((qx - px) * sy - (qy - py) * sx) / cross;
        const u = ((qx - px) * ry - (qy - py) * rx) / cross;
        if (t > 0 && t < 1 && u > 0 && u < 1) return [px + rx * t, py + ry * t];
        // Meeting at an end or a bend: kept in case they don't run along each other.
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) touch ??= [px + rx * t, py + ry * t];
        continue;
      }
      // Parallel: if close, the part of this stretch of `a` that `b` runs along.
      if (alongside) continue;
      const apart = Math.abs((qx - px) * ry - (qy - py) * rx) / Math.sqrt(r2);
      if (apart > ALONGSIDE_M) continue;
      const t0 = ((qx - px) * rx + (qy - py) * ry) / r2;
      const t1 = t0 + (sx * rx + sy * ry) / r2;
      const lo = Math.max(0, Math.min(t0, t1));
      const hi = Math.min(1, Math.max(t0, t1));
      if (lo <= hi) alongside = [px + (rx * (lo + hi)) / 2, py + (ry * (lo + hi)) / 2];
    }
  }
  if (alongside) return alongside;
  if (touch) return touch;
  // They only come close: the point of `a` nearest to one of `b`'s points, or
  // the point of `a` that one of `b`'s stretches passes nearest.
  let best: Point = one[0]!;
  let bestD2 = Number.POSITIVE_INFINITY;
  const consider = (line: Point[], [x, y]: Point, onA: boolean): void => {
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = line[k - 1]!;
      const dx = line[k]![0] - ax;
      const dy = line[k]![1] - ay;
      const length2 = dx * dx + dy * dy;
      const t =
        length2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
      const nx = ax + dx * t;
      const ny = ay + dy * t;
      const d2 = (nx - x) ** 2 + (ny - y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = onA ? [nx, ny] : [x, y];
      }
    }
  };
  for (const point of two) consider(one, point, true);
  for (const point of one) consider(two, point, false);
  return best;
}

export interface AppliedEdits {
  network: RoadNetwork;
  /** Edits that undo the batch, in the order to send them. */
  inverse: Edit[];
  /** Dollars, rounded; negative for a refund. */
  cost: number;
  /** The last edit that touched each node or road id, to blame later failures on. */
  lastTouched: ReadonlyMap<string, number>;
}

interface State {
  nodes: Map<string, NetworkNode>;
  roads: Map<string, NetworkRoad>;
}

/** The lane rules of `findRoadNetworkIssues`, checked for one direction's list. */
function laneProblem(lanes: readonly NetworkLane[], required: boolean): string | null {
  if (required && lanes.length === 0) return 'A road needs at least one forward lane';
  const last = lanes.length - 1;
  for (const [j, lane] of lanes.entries()) {
    if (lane.bayLengthM !== undefined && (lanes.length < 2 || (j !== 0 && j !== last))) {
      return 'Only the leftmost or rightmost of two or more lanes can be a turn bay';
    }
    if (lane.arrows && new Set(lane.arrows).size !== lane.arrows.length) return 'Repeated arrow';
  }
  if (lanes.length > 0 && lanes.every((lane) => lane.bayLengthM !== undefined)) {
    return 'At least one lane must run the full length of the road';
  }
  return null;
}

const roadsAt = (state: State, nodeId: string): NetworkRoad[] =>
  [...state.roads.values()].filter((r) => r.fromNodeId === nodeId || r.toNodeId === nodeId);

/** Restores a node's control and all its settings. */
const setControlTo = (node: NetworkNode): Edit => ({
  op: 'setControl',
  nodeId: node.id,
  control: node.control,
  priorityRoadIds: node.priorityRoadIds,
  signalPlan: node.signalPlan,
  roundaboutRadiusM: node.roundaboutRadiusM,
});

/**
 * Drop control settings at `nodeId` that name roads which no longer meet it
 * (priority) or arrive at it (signal greens). A plan left with fewer than two
 * phases goes back to the balanced default. Returns the edit that restores
 * the node, or null when nothing changed.
 */
function prune(state: State, nodeId: string): Edit | null {
  const node = state.nodes.get(nodeId);
  if (!node) return null;
  const meeting = roadsAt(state, nodeId);
  const meets = new Set(meeting.map((r) => r.id));
  const arrives = new Set(
    meeting
      .filter((r) => r.toNodeId === nodeId || (r.fromNodeId === nodeId && r.backward.length > 0))
      .map((r) => r.id),
  );
  const next: NetworkNode = { id: node.id, position: node.position, control: node.control };
  let changed = false;
  if (node.priorityRoadIds) {
    const kept = node.priorityRoadIds.filter((id) => meets.has(id));
    if (kept.length > 0) next.priorityRoadIds = kept;
    changed ||= kept.length !== node.priorityRoadIds.length;
  }
  if (node.signalPlan) {
    const phases = node.signalPlan.phases
      .map((phase) => ({ ...phase, green: phase.green.filter((g) => arrives.has(g.fromRoadId)) }))
      .filter((phase) => phase.green.length > 0);
    const kept = phases.reduce((sum, phase) => sum + phase.green.length, 0);
    const before = node.signalPlan.phases.reduce((sum, phase) => sum + phase.green.length, 0);
    if (phases.length >= 2) next.signalPlan = { ...node.signalPlan, phases };
    changed ||= kept !== before;
  }
  if (node.roundaboutRadiusM !== undefined) next.roundaboutRadiusM = node.roundaboutRadiusM;
  if (!changed) return null;
  state.nodes.set(nodeId, next);
  return setControlTo(node);
}

/** Grid cell for finding road segments that may cross, m. */
const CROSSING_CELL_M = 64;

/**
 * A road the batch added or changed (one of `touched`) and another road whose
 * centrelines cross away from a node they share, or run along each other, as
 * [touched, other], or null.
 * Junctions are where cars look out for each other, so a crossing anywhere
 * else would have them drive through each other: seen when the Roads tool's
 * snapping bent a new road onto nodes off the line it was drawn along, across
 * a road the line never met. Only edits are refused: a loaded map may hold
 * crossings that are bridges or overpasses, which the M2 import decides how to
 * bring in, and edits elsewhere on it still apply.
 */
function unjoinedCrossing(
  network: RoadNetwork,
  touched: ReadonlySet<string>,
): [string, string] | null {
  const position = new Map(network.nodes.map((node) => [node.id, node.position]));
  const segments: { road: NetworkRoad; a: Point; b: Point }[] = [];
  for (const road of network.roads) {
    const from = position.get(road.fromNodeId)!;
    const line = [from, ...(road.via ?? []), position.get(road.toNodeId)!];
    for (let k = 1; k < line.length; k++) segments.push({ road, a: line[k - 1]!, b: line[k]! });
  }
  const cellOf = (v: number) => Math.floor(v / CROSSING_CELL_M);
  const cells = new Map<string, number[]>();
  const tested = new Set<number>();
  for (let i = 0; i < segments.length; i++) {
    const { road, a, b } = segments[i]!;
    const x1 = cellOf(Math.max(a[0], b[0]));
    const y1 = cellOf(Math.max(a[1], b[1]));
    for (let cx = cellOf(Math.min(a[0], b[0])); cx <= x1; cx++) {
      for (let cy = cellOf(Math.min(a[1], b[1])); cy <= y1; cy++) {
        const key = `${cx},${cy}`;
        const cell = cells.get(key) ?? [];
        for (const j of cell) {
          const other = segments[j]!;
          if (other.road === road || tested.has(j * segments.length + i)) continue;
          tested.add(j * segments.length + i);
          if (!touched.has(road.id) && !touched.has(other.road.id)) continue;
          if (!segmentsCross(a, b, other.a, other.b) && !segmentsOverlap(a, b, other.a, other.b))
            continue;
          return touched.has(road.id) ? [road.id, other.road.id] : [other.road.id, road.id];
        }
        cell.push(i);
        cells.set(key, cell);
      }
    }
  }
  return null;
}

/** Whether segments ab and cd cross at a point inside both (touching at an end doesn't count). */
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-9) return false;
  const qx = c[0] - a[0];
  const qy = c[1] - a[1];
  const t = (qx * sy - qy * sx) / denominator;
  const u = (qx * ry - qy * rx) / denominator;
  // A metre clear of either end: roads that meet at a node touch there.
  const tEnd = 1 / Math.hypot(rx, ry);
  const uEnd = 1 / Math.hypot(sx, sy);
  return t > tEnd && t < 1 - tEnd && u > uEnd && u < 1 - uEnd;
}

/**
 * Whether segments ab and cd lie along each other (cd within half a metre of
 * ab's line) for more than a metre: two roads on top of each other, as the
 * Roads tool's snapping once made between the same two junctions (Codex's
 * review of !49), where cars on the two drive through each other.
 */
function segmentsOverlap(a: Point, b: Point, c: Point, d: Point): boolean {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const length2 = rx * rx + ry * ry;
  if (length2 < 1e-9) return false;
  const length = Math.sqrt(length2);
  const off = (p: Point) => Math.abs((p[0] - a[0]) * ry - (p[1] - a[1]) * rx) / length;
  if (off(c) > 0.5 || off(d) > 0.5) return false;
  const along = (p: Point) => ((p[0] - a[0]) * rx + (p[1] - a[1]) * ry) / length2;
  const [lo, hi] = [along(c), along(d)].sort((x, y) => x - y) as [number, number];
  return (Math.min(1, hi) - Math.max(0, lo)) * length > 1;
}

/** Apply a batch to `network`, or throw `EditFailure` naming the edit that broke it. */
export function applyEdits(
  network: RoadNetwork,
  edits: readonly Edit[],
  prices: PriceTable,
): AppliedEdits {
  const state: State = {
    nodes: new Map(network.nodes.map((node) => [node.id, node])),
    roads: new Map(network.roads.map((road) => [road.id, road])),
  };
  const undo: Edit[][] = [];
  const lastTouched = new Map<string, number>();
  let cost = 0;
  // Roads added and removed in one batch are priced together, by road-bed
  // metres of each class and lane-metres: what the batch adds overall is
  // charged in full and what it takes away overall is refunded at the share.
  // So a split (remove a road, add its two halves) costs only its new
  // junction, while a lone addition or removal prices as before.
  const bedMetres: Record<RoadClass, number> = { local: 0, collector: 0, arterial: 0 };
  let laneMetresBuilt = 0;
  const build = (r: NetworkRoad, sign: 1 | -1) => {
    const length = roadLength(r, state.nodes);
    bedMetres[r.class] += sign * length;
    laneMetresBuilt += sign * laneMetres(r, length);
  };

  edits.forEach((raw, index) => {
    // Edits arrive from messages; copy them so the network shares nothing with the caller.
    const edit = structuredClone(raw);
    const fail = (reason: EditRejectReason, message: string): never => {
      throw new EditFailure(reason, index, message);
    };
    const node = (id: string): NetworkNode =>
      state.nodes.get(id) ?? fail('unknown_id', `No node "${id}"`);
    const road = (id: string): NetworkRoad =>
      state.roads.get(id) ?? fail('unknown_id', `No road "${id}"`);
    const touch = (...ids: string[]) => ids.forEach((id) => lastTouched.set(id, index));
    const pruneEnds = (r: NetworkRoad): Edit[] =>
      [r.fromNodeId, r.toNodeId].map((id) => prune(state, id)).filter((e): e is Edit => e !== null);
    let inverse: Edit[] = [];

    switch (edit.op) {
      case 'addNode': {
        if (state.nodes.has(edit.node.id)) fail('duplicate_id', `Node "${edit.node.id}" exists`);
        state.nodes.set(edit.node.id, edit.node);
        cost += controlPrice(edit.node.control, prices);
        inverse = [{ op: 'removeNode', nodeId: edit.node.id }];
        touch(edit.node.id);
        break;
      }
      case 'moveNode': {
        const old = node(edit.nodeId);
        const affected = roadsAt(state, edit.nodeId);
        const before = affected.map((r) => roadLength(r, state.nodes));
        state.nodes.set(edit.nodeId, { ...old, position: edit.position });
        affected.forEach((r, i) => {
          const delta = roadLength(r, state.nodes) - before[i]!;
          cost += priceOfChange(delta * pricePerMetreOfLength(r, prices), prices);
        });
        inverse = [{ op: 'moveNode', nodeId: edit.nodeId, position: old.position }];
        touch(edit.nodeId, ...affected.map((r) => r.id));
        break;
      }
      case 'removeNode': {
        const old = node(edit.nodeId);
        if (roadsAt(state, edit.nodeId).length > 0) {
          fail('node_in_use', `Roads still use node "${edit.nodeId}"`);
        }
        state.nodes.delete(edit.nodeId);
        cost -= prices.refundShare * controlPrice(old.control, prices);
        inverse = [{ op: 'addNode', node: old }];
        touch(edit.nodeId);
        break;
      }
      case 'addRoad': {
        const r = edit.road;
        if (state.roads.has(r.id)) fail('duplicate_id', `Road "${r.id}" exists`);
        node(r.fromNodeId);
        node(r.toNodeId);
        if (r.fromNodeId === r.toNodeId) fail('invalid_network', 'A road must join two nodes');
        const problem = laneProblem(r.forward, true) ?? laneProblem(r.backward, false);
        if (problem) fail('invalid_lanes', problem);
        state.roads.set(r.id, r);
        build(r, 1);
        inverse = [{ op: 'removeRoad', roadId: r.id }];
        touch(r.id, r.fromNodeId, r.toNodeId);
        break;
      }
      case 'removeRoad': {
        const old = road(edit.roadId);
        build(old, -1);
        state.roads.delete(edit.roadId);
        inverse = [{ op: 'addRoad', road: old }, ...pruneEnds(old)];
        touch(old.id, old.fromNodeId, old.toNodeId);
        break;
      }
      case 'reshapeRoad': {
        const old = road(edit.roadId);
        const before = roadLength(old, state.nodes);
        const next: NetworkRoad = { ...old };
        if (edit.via.length > 0) next.via = edit.via;
        else delete next.via;
        state.roads.set(old.id, next);
        const delta = roadLength(next, state.nodes) - before;
        cost += priceOfChange(delta * pricePerMetreOfLength(old, prices), prices);
        inverse = [{ op: 'reshapeRoad', roadId: old.id, via: old.via ?? [] }];
        touch(old.id, old.fromNodeId, old.toNodeId);
        break;
      }
      case 'updateRoad': {
        const old = road(edit.roadId);
        const next: NetworkRoad = { ...old };
        const back: Edit & { op: 'updateRoad' } = { op: 'updateRoad', roadId: old.id };
        if (edit.class !== undefined) {
          next.class = edit.class;
          back.class = old.class;
          if (edit.class !== old.class) {
            const length = roadLength(old, state.nodes);
            cost += length * bedPerMetre(edit.class, prices);
            cost -= prices.refundShare * length * bedPerMetre(old.class, prices);
          }
        }
        if (edit.speedLimitKmh !== undefined) {
          next.speedLimitKmh = edit.speedLimitKmh;
          back.speedLimitKmh = old.speedLimitKmh;
        }
        if (edit.laneWidthM !== undefined) {
          next.laneWidthM = edit.laneWidthM;
          back.laneWidthM = old.laneWidthM;
        }
        state.roads.set(old.id, next);
        inverse = [back];
        touch(old.id, old.fromNodeId, old.toNodeId);
        break;
      }
      case 'setLanes': {
        const old = road(edit.roadId);
        const problem = laneProblem(edit.lanes, edit.direction === 'forward');
        if (problem) fail('invalid_lanes', problem);
        const next: NetworkRoad = { ...old, [edit.direction]: edit.lanes };
        const length = roadLength(old, state.nodes);
        const delta = laneMetres(next, length) - laneMetres(old, length);
        cost += priceOfChange(delta * prices.lanePerMetre, prices);
        state.roads.set(old.id, next);
        inverse = [
          { op: 'setLanes', roadId: old.id, direction: edit.direction, lanes: old[edit.direction] },
          ...pruneEnds(next),
        ];
        touch(old.id, old.fromNodeId, old.toNodeId);
        break;
      }
      case 'reverseRoad': {
        const old = road(edit.roadId);
        const next: NetworkRoad = { ...old, fromNodeId: old.toNodeId, toNodeId: old.fromNodeId };
        if (old.via) next.via = [...old.via].reverse();
        state.roads.set(old.id, next);
        inverse = [{ op: 'reverseRoad', roadId: old.id }, ...pruneEnds(next)];
        touch(old.id, old.fromNodeId, old.toNodeId);
        break;
      }
      case 'setControl': {
        const old = node(edit.nodeId);
        const next: NetworkNode = { id: old.id, position: old.position, control: edit.control };
        if (edit.priorityRoadIds) next.priorityRoadIds = edit.priorityRoadIds;
        if (edit.signalPlan) next.signalPlan = edit.signalPlan;
        if (edit.roundaboutRadiusM !== undefined) next.roundaboutRadiusM = edit.roundaboutRadiusM;
        if (edit.control !== old.control) {
          cost += controlPrice(edit.control, prices);
          cost -= prices.refundShare * controlPrice(old.control, prices);
        } else if (edit.control === 'signal' && !samePlan(old.signalPlan, edit.signalPlan)) {
          cost += prices.signalPlanChange;
        }
        state.nodes.set(old.id, next);
        inverse = [setControlTo(old)];
        touch(old.id);
        break;
      }
    }
    undo.push(inverse);
  });
  const net = (metres: number, perMetre: number): number =>
    // A split's halves can differ from the whole by rounding; that's no change.
    Math.abs(metres) < 1e-6 ? 0 : metres * perMetre * (metres > 0 ? 1 : prices.refundShare);
  for (const roadClass of Object.keys(bedMetres) as RoadClass[])
    cost += net(bedMetres[roadClass], bedPerMetre(roadClass, prices));
  cost += net(laneMetresBuilt, prices.lanePerMetre);

  const result: RoadNetwork = {
    version: 1,
    bounds: network.bounds,
    nodes: [...state.nodes.values()],
    roads: [...state.roads.values()],
    zones: network.zones,
  };
  const [issue] = findRoadNetworkIssues(result);
  if (issue) {
    const [collection, at, field] = issue.path;
    const id =
      collection === 'nodes'
        ? result.nodes[at as number]?.id
        : collection === 'roads'
          ? result.roads[at as number]?.id
          : undefined;
    const reason: EditRejectReason =
      collection === 'nodes' &&
      ['priorityRoadIds', 'signalPlan', 'roundaboutRadiusM'].includes(field as string)
        ? 'invalid_control'
        : field === 'forward' || field === 'backward'
          ? 'invalid_lanes'
          : 'invalid_network';
    const editIndex = (id !== undefined ? lastTouched.get(id) : undefined) ?? edits.length - 1;
    throw new EditFailure(
      reason,
      editIndex,
      `${issue.path.join('.')}: ${issue.message}`,
      id !== undefined ? placeOf(result, id) : undefined,
    );
  }
  const crossing = unjoinedCrossing(result, new Set(lastTouched.keys()));
  if (crossing) {
    const [road, other] = crossing;
    throw new EditFailure(
      'invalid_network',
      lastTouched.get(road) ?? edits.length - 1,
      `Roads "${road}" and "${other}" cross or overlap without a junction`,
      crossingOf(result, road, other),
    );
  }

  return {
    network: result,
    inverse: undo.reverse().flat(),
    cost: roundDollars(cost),
    lastTouched,
  };
}
