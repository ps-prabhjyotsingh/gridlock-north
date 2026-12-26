import type {
  Bounds,
  Edit,
  IntersectionControl,
  NetworkNode,
  NetworkRoad,
  Point,
  RoadClass,
  RoadNetwork,
} from '@gridlock/contracts';
import {
  add,
  cumulativeLengths,
  cross,
  distance,
  dot,
  EPSILON,
  intersectLines,
  scale,
  sub,
} from './vector';
import { networkLookup, type NetworkLookup } from './lookup';

export type RoadKind = 'local' | 'collector' | 'arterial';
export interface RoadSettings {
  class: RoadKind;
  lanes: number;
  oneWay: boolean;
}
export const presets: Record<RoadKind, RoadSettings> = {
  local: { class: 'local', lanes: 1, oneWay: false },
  collector: { class: 'collector', lanes: 1, oneWay: false },
  arterial: { class: 'arterial', lanes: 2, oneWay: false },
};
export const speedLimits = { local: 40, collector: 50, arterial: 60 };
export const EDIT_LIMIT = 2000;
export type Stroke = { start: Point; end: Point; tolerance: number };
export type RoadMode = 'road' | 'grid';
export type BlockSize = 120 | 180 | 240;
export interface RoadPreview {
  edits: Edit[];
  paths: Point[][];
  markers: Point[];
}
export class RoadToolError extends Error {
  constructor(readonly reason: 'too_many_edits' | 'too_small' | 'overlap' | 'unsettled') {
    super(reason);
  }
}

/** The prefix is generated once per app session; the counter also reserves preview ids. */
export function createIdAllocator(prefix: string) {
  let counter = 0;
  const reserved = new Set<string>();
  return (network: RoadNetwork): (() => string) => {
    for (const item of [...network.nodes, ...network.roads, ...network.zones])
      reserved.add(item.id);
    return () => {
      let id: string;
      do {
        id = `${prefix}-${++counter}`;
      } while (reserved.has(id));
      reserved.add(id);
      return id;
    };
  };
}

const rank: Record<RoadClass, number> = { local: 0, collector: 1, arterial: 2 };
/** Count distinct source streets, not the two halves created by a split. */
export function junctionControl(classes: RoadClass[]): IntersectionControl {
  const [a, b] = classes.map((kind) => rank[kind]).sort((a, b) => b - a);
  if (b === undefined || a === 0) return 'none';
  if (b === 0) return 'stop';
  return a === 1 ? 'all_way_stop' : 'signal';
}

export function clampPoint(point: Point, bounds: Bounds): Point {
  return [
    Math.max(bounds.minX, Math.min(bounds.maxX, point[0])),
    Math.max(bounds.minY, Math.min(bounds.maxY, point[1])),
  ];
}

function projection(point: Point, a: Point, b: Point) {
  const d = sub(b, a);
  const length2 = dot(d, d);
  const t = length2 <= EPSILON ? 0 : Math.max(0, Math.min(1, dot(sub(point, a), d) / length2));
  return { point: add(a, scale(d, t)), t };
}

export function snapPoint(
  point: Point,
  lookup: NetworkLookup,
  tolerance: number,
): { point: Point; nodeId?: string } {
  let best: NetworkNode | undefined;
  let nearest = tolerance;
  for (const node of lookup.nodes.values()) {
    const next = distance(point, node.position);
    if (next <= nearest && (!best || next < nearest || node.id < best.id)) {
      best = node;
      nearest = next;
    }
  }
  if (best) return { point: best.position, nodeId: best.id };
  let snapped = point;
  for (const path of lookup.paths.values())
    for (let i = 1; i < path.length; i++) {
      const candidate = projection(point, path[i - 1]!, path[i]!).point;
      const next = distance(point, candidate);
      if (next < nearest) {
        nearest = next;
        snapped = candidate;
      }
    }
  return { point: snapped };
}

/** Full blocks only: the last street stays inside the dragged rectangle and map. */
export function gridLayout(
  start: Point,
  end: Point,
  block: BlockSize,
  bounds: Bounds,
): [Point, Point][] {
  const a = clampPoint(start, bounds),
    b = clampPoint(end, bounds);
  const x = Math.min(a[0], b[0]),
    y = Math.min(a[1], b[1]);
  const cols = Math.floor(Math.abs(b[0] - a[0]) / block),
    rows = Math.floor(Math.abs(b[1] - a[1]) / block);
  if (!cols || !rows) throw new RoadToolError('too_small');
  // A lower bound before allocating a potentially enormous grid.
  if ((cols + 1) * (rows + 1) + cols * (rows + 1) + rows * (cols + 1) > EDIT_LIMIT)
    throw new RoadToolError('too_many_edits');
  const lines: [Point, Point][] = [];
  for (let col = 0; col <= cols; col++)
    lines.push([
      [x + col * block, y],
      [x + col * block, y + rows * block],
    ]);
  for (let row = 0; row <= rows; row++)
    lines.push([
      [x, y + row * block],
      [x + cols * block, y + row * block],
    ]);
  return lines;
}

interface Cut {
  at: number;
  node: NetworkNode;
}
interface Street {
  key: string;
  points: Point[];
  lengths: number[];
  cuts: Cut[];
  road?: NetworkRoad;
  class: RoadClass;
}

/** Produces an atomic C2 batch; it never mutates the worker's network. */
export function buildRoadBatch(
  network: RoadNetwork,
  lines: [Point, Point][],
  settings: RoadSettings,
  tolerance: number,
  nextId: () => string,
  lookup = networkLookup(network),
): RoadPreview {
  const nodes = new Map(lookup.nodes);
  const added = new Map<string, NetworkNode>();
  const meeting = new Map<string, Map<string, RoadClass>>();
  const touch = (node: NetworkNode, street: Street) => {
    const classes = meeting.get(node.id) ?? new Map<string, RoadClass>();
    classes.set(street.key, street.class);
    meeting.set(node.id, classes);
  };
  const nodeAt = (point: Point): NetworkNode => {
    let best: NetworkNode | undefined;
    let nearest = tolerance;
    for (const node of nodes.values()) {
      const d = distance(point, node.position);
      if (d <= nearest && (!best || d < nearest || node.id < best.id)) {
        best = node;
        nearest = d;
      }
    }
    if (best) return best;
    const node: NetworkNode = { id: nextId(), position: point, control: 'none' };
    nodes.set(node.id, node);
    added.set(node.id, node);
    return node;
  };
  const cut = (street: Street, at: number, node: NetworkNode) => {
    if (!street.cuts.some((entry) => entry.node.id === node.id)) street.cuts.push({ at, node });
    touch(node, street);
  };
  const old: Street[] = network.roads.map((road) => {
    const points = lookup.paths.get(road.id)!;
    const lengths = cumulativeLengths(points);
    return {
      key: `old:${road.id}`,
      points,
      lengths,
      road,
      class: road.class,
      cuts: [
        { at: 0, node: nodes.get(road.fromNodeId)! },
        { at: lengths.at(-1)!, node: nodes.get(road.toNodeId)! },
      ],
    };
  });
  const fresh: Street[] = lines.map(([start, end], index) => {
    const a = nodeAt(snapPoint(clampPoint(start, network.bounds), lookup, tolerance).point);
    const b = nodeAt(snapPoint(clampPoint(end, network.bounds), lookup, tolerance).point);
    if (a.id === b.id) throw new RoadToolError('too_small');
    const points = [a.position, b.position];
    const street: Street = {
      key: `new:${index}`,
      points,
      lengths: cumulativeLengths(points),
      cuts: [],
      class: settings.class,
    };
    cut(street, 0, a);
    cut(street, street.lengths[1]!, b);
    return street;
  });
  for (let i = 0; i < fresh.length; i++) {
    const street = fresh[i]!;
    const a = street.points[0]!,
      b = street.points[1]!;
    for (const other of [...old, ...fresh.slice(0, i)]) {
      for (let j = 1; j < other.points.length; j++) {
        const c = other.points[j - 1]!,
          d = other.points[j]!;
        const crossing = intersectLines(a, sub(b, a), c, sub(d, c));
        if (!crossing) {
          // Coincident roads are ambiguous; don't silently build duplicate lanes.
          const direction = sub(b, a);
          const length2 = dot(direction, direction);
          const p = dot(sub(c, a), direction) / length2;
          const q = dot(sub(d, a), direction) / length2;
          if (
            Math.abs(cross(sub(c, a), direction)) < EPSILON &&
            Math.min(1, Math.max(p, q)) - Math.max(0, Math.min(p, q)) > EPSILON
          )
            throw new RoadToolError('overlap');
          continue;
        }
        if (
          crossing.t < -EPSILON ||
          crossing.t > 1 + EPSILON ||
          crossing.u < -EPSILON ||
          crossing.u > 1 + EPSILON
        )
          continue;
        const point = add(a, scale(sub(b, a), crossing.t));
        const node = nodeAt(point);
        cut(street, crossing.t * street.lengths[1]!, node);
        cut(other, other.lengths[j - 1]! + crossing.u * distance(c, d), node);
      }
    }
  }
  // Trim only dangling ends: a short overshoot beyond the final junction is
  // usually a finger missing the road, not an intentional cul-de-sac.
  for (const street of fresh) {
    street.cuts.sort((a, b) => a.at - b.at);
    for (const end of ['start', 'end'] as const) {
      if (street.cuts.length < 3) continue;
      const index = end === 'start' ? 0 : street.cuts.length - 1;
      const tip = street.cuts[index]!;
      const adjacent = street.cuts[end === 'start' ? 1 : index - 1]!;
      if (
        added.has(tip.node.id) &&
        meeting.get(tip.node.id)?.size === 1 &&
        distance(tip.node.position, adjacent.node.position) < 20
      ) {
        street.cuts.splice(index, 1);
        added.delete(tip.node.id);
        nodes.delete(tip.node.id);
        meeting.delete(tip.node.id);
      }
    }
  }

  const streets = [...old, ...fresh];
  const pieces = () =>
    streets.flatMap((street) => {
      street.cuts.sort((a, b) => a.at - b.at);
      return street.cuts.slice(1).map((to, index) => {
        const from = street.cuts[index]!;
        const via = street.points.flatMap((point, k) =>
          street.lengths[k]! > from.at + EPSILON && street.lengths[k]! < to.at - EPSILON
            ? [{ point, at: street.lengths[k]! }]
            : [],
        );
        return {
          street,
          from,
          to,
          vertices: [
            { point: from.node.position, at: from.at },
            ...via,
            { point: to.node.position, at: to.at },
          ],
        };
      });
    });
  const sameEnds = (a: { from: Cut; to: Cut }, b: { from: Cut; to: Cut }) =>
    (a.from.node.id === b.from.node.id && a.to.node.id === b.to.node.id) ||
    (a.from.node.id === b.to.node.id && a.to.node.id === b.from.node.id);

  // Snapping a junction bends both incident roads. Recheck those actual
  // pieces, including old roads bent by a split, until the geometry settles.
  for (let pass = 0; ; pass++) {
    if (pass === 8) throw new RoadToolError('unsettled');
    const built = pieces();
    let changed = false;
    let unresolved = false;
    for (let i = 0; i < built.length; i++) {
      const a = built[i]!;
      for (const b of built.slice(0, i)) {
        if (sameEnds(a, b) && a.vertices.length === 2 && b.vertices.length === 2) continue;
        for (let j = 1; j < a.vertices.length; j++) {
          for (let k = 1; k < b.vertices.length; k++) {
            const p = a.vertices[j - 1]!,
              q = a.vertices[j]!;
            const r = b.vertices[k - 1]!,
              s = b.vertices[k]!;
            const ab = sub(q.point, p.point),
              cd = sub(s.point, r.point);
            const crossing = intersectLines(p.point, ab, r.point, cd);
            if (!crossing) {
              const length2 = dot(ab, ab);
              const t = dot(sub(r.point, p.point), ab) / length2;
              const u = dot(sub(s.point, p.point), ab) / length2;
              if (
                Math.abs(cross(sub(r.point, p.point), ab)) < EPSILON &&
                Math.min(1, Math.max(t, u)) - Math.max(0, Math.min(t, u)) > EPSILON
              )
                throw new RoadToolError('overlap');
              continue;
            }
            if (
              crossing.t < -EPSILON ||
              crossing.t > 1 + EPSILON ||
              crossing.u < -EPSILON ||
              crossing.u > 1 + EPSILON
            )
              continue;
            const point = add(p.point, scale(ab, crossing.t));
            if (
              [a.from, a.to].some((end) =>
                [b.from, b.to].some(
                  (other) =>
                    end.node.id === other.node.id && distance(point, end.node.position) < EPSILON,
                ),
              )
            )
              continue;
            const node = nodeAt(point);
            const before = a.street.cuts.length + b.street.cuts.length;
            cut(a.street, p.at + (q.at - p.at) * crossing.t, node);
            cut(b.street, r.at + (s.at - r.at) * crossing.u, node);
            unresolved = true;
            changed ||= a.street.cuts.length + b.street.cuts.length > before;
          }
        }
      }
    }
    if (!changed) {
      if (unresolved) throw new RoadToolError('unsettled');
      break;
    }
  }
  const built = pieces();
  const edits: Edit[] = [],
    paths: Point[][] = [];
  const replacements = new Map<string, NetworkRoad[]>();
  for (const street of [...old, ...fresh]) {
    if (street.road && street.cuts.length === 2) continue;
    street.cuts.sort((a, b) => a.at - b.at);
    if (street.road) edits.push({ op: 'removeRoad', roadId: street.road.id });
    const halves: NetworkRoad[] = [];
    for (let i = 1; i < street.cuts.length; i++) {
      const from = street.cuts[i - 1]!,
        to = street.cuts[i]!;
      const via = street.points.filter(
        (_, k) => street.lengths[k]! > from.at + EPSILON && street.lengths[k]! < to.at - EPSILON,
      );
      // A snapped new stretch may exactly follow a road already present (or
      // another new stretch). Keep that road, with its existing settings.
      if (
        !street.road &&
        via.length === 0 &&
        built.some(
          (piece) =>
            piece.vertices.length === 2 &&
            sameEnds({ from, to }, piece) &&
            streets.indexOf(piece.street) < streets.indexOf(street),
        )
      )
        continue;
      const road: NetworkRoad = {
        ...(street.road ?? {
          class: settings.class,
          speedLimitKmh: speedLimits[settings.class],
          laneWidthM: 3.5,
          forward: Array.from({ length: settings.lanes }, () => ({})),
          backward: Array.from({ length: settings.oneWay ? 0 : settings.lanes }, () => ({})),
        }),
        id: nextId(),
        fromNodeId: from.node.id,
        toNodeId: to.node.id,
        via,
      };
      if (street.road) {
        // Turn settings belong to the original junction's approach only.
        if (to.node.id !== street.road.toNodeId) road.forward = street.road.forward.map(() => ({}));
        if (from.node.id !== street.road.fromNodeId)
          road.backward = street.road.backward.map(() => ({}));
      }
      halves.push(road);
      edits.push({ op: 'addRoad', road });
      paths.push([from.node.position, ...via, to.node.position]);
    }
    if (street.road) replacements.set(street.road.id, halves);
  }
  // Removing a split road prunes explicit settings in the worker. Remap those
  // references to its replacement at each end, preserving the existing control.
  for (const node of network.nodes) {
    const replacement = (id: string) =>
      replacements.get(id)?.find((road) => road.fromNodeId === node.id || road.toNodeId === node.id)
        ?.id ?? id;
    const refs = [
      ...(node.priorityRoadIds ?? []),
      ...(node.signalPlan?.phases.flatMap((phase) =>
        phase.green.map((green) => green.fromRoadId),
      ) ?? []),
    ];
    if (refs.some((id) => replacements.has(id)))
      edits.push({
        op: 'setControl',
        nodeId: node.id,
        control: node.control,
        priorityRoadIds: node.priorityRoadIds?.map(replacement),
        signalPlan: node.signalPlan && {
          ...node.signalPlan,
          phases: node.signalPlan.phases.map((phase) => ({
            ...phase,
            green: phase.green.map((green) => ({
              ...green,
              fromRoadId: replacement(green.fromRoadId),
            })),
          })),
        },
        roundaboutRadiusM: node.roundaboutRadiusM,
      });
  }
  const nodeEdits: Edit[] = [...added.values()].map((node) => ({
    op: 'addNode',
    node: { ...node, control: junctionControl([...(meeting.get(node.id)?.values() ?? [])]) },
  }));
  const batch = [...nodeEdits, ...edits];
  if (batch.length > EDIT_LIMIT) throw new RoadToolError('too_many_edits');
  return { edits: batch, paths, markers: [...meeting.keys()].map((id) => nodes.get(id)!.position) };
}

export function removalBatch(
  network: RoadNetwork,
  roadId: string,
  lookup = networkLookup(network),
): Edit[] {
  const road = lookup.roads.get(roadId);
  if (!road) return [];
  return [
    { op: 'removeRoad', roadId },
    ...[road.fromNodeId, road.toNodeId]
      .filter((id) => lookup.roadsAt.get(id)?.length === 1)
      .map((nodeId): Edit => ({ op: 'removeNode', nodeId })),
  ];
}
