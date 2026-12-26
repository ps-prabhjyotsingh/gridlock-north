import type { Lane, LaneArrow, LaneGraph, Point } from '@gridlock/contracts';
import { mapTokens } from '../theme/map-tokens';

/**
 * What a lane's cars can do where it ends: the movements of the junction
 * connectors it feeds, left to right. Drawn from the lane graph rather than
 * the lane list's arrows, so the map shows what the sim does (its defaults
 * depend on the junction: a middle lane at a T turns rather than going
 * straight on).
 */
export function laneMovements(lane: Lane, lanes: ReadonlyMap<string, Lane>): LaneArrow[] {
  const movements = new Set(lane.successorIds.map((id) => lanes.get(id)?.movement));
  return (['left', 'through', 'right'] as const).filter((arrow) => movements.has(arrow));
}

/** Arrow branches in the lane's travel frame, just before its stop line. */
export function arrowPaths(points: readonly Point[], arrows: readonly LaneArrow[]): Point[][] {
  const end = points.at(-1),
    previous = points.at(-2);
  if (!end || !previous) return [];
  const dx = end[0] - previous[0],
    dy = end[1] - previous[1];
  const length = Math.hypot(dx, dy);
  if (!length) return [];
  const {
    arrowLength: size,
    arrowWidth: width,
    arrowHead: head,
    arrowStopGap: gap,
  } = mapTokens.map;
  const scale = Math.min(1, length / (size + gap));
  const at = (forward: number, right: number): Point => [
    end[0] + (((forward - size - gap) * dx - right * dy) / length) * scale,
    end[1] + (((forward - size - gap) * dy + right * dx) / length) * scale,
  ];
  return arrows.flatMap((arrow) => {
    if (arrow === 'through')
      return [
        [at(0, 0), at(size, 0)],
        [at(size - head, -head), at(size, 0), at(size - head, head)],
      ];
    const side = arrow === 'left' ? -1 : 1;
    // A turn's head is smaller than its arm is long, so the arm shows between
    // the stem and the head: with straight on as well, the three read as a
    // stem with two arms, not a diamond.
    const tip = Math.min(head, width * mapTokens.map.arrowTurnHeadShare);
    return [
      [at(0, 0), at(size / 2, 0), at(size / 2, side * width)],
      [
        at(size / 2 - tip, side * (width - tip)),
        at(size / 2, side * width),
        at(size / 2 + tip, side * (width - tip)),
      ],
    ];
  });
}

/**
 * A road's middle line between its junctions: the full-length lanes' ends
 * projected onto the road, preserving bends between them.
 */
export function centreMarking(
  road: LaneGraph['roads'][number],
  lanes: ReadonlyMap<string, LaneGraph['lanes'][number]>,
): Point[] {
  const points = road.centreline;
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(
      distances[i - 1]! +
        Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]),
    );
  }
  const project = (point: Point) => {
    let nearest = Infinity;
    let along = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const squared = dx * dx + dy * dy;
      if (!squared) continue;
      const t = Math.max(
        0,
        Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / squared),
      );
      const distance = (point[0] - a[0] - t * dx) ** 2 + (point[1] - a[1] - t * dy) ** 2;
      if (distance < nearest) {
        nearest = distance;
        along = distances[i - 1]! + t * Math.sqrt(squared);
      }
    }
    return along;
  };
  let start = 0,
    end = distances.at(-1)!;
  let covered = false;
  for (const id of road.laneIds) {
    const lane = lanes.get(id);
    // The lanes that run the road's whole length: a turn bay is only its last
    // few metres, and would cut the middle line down to that.
    if (!lane || lane.kind !== 'driving') continue;
    const a = project(lane.points[0]!),
      b = project(lane.points.at(-1)!);
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
    covered = true;
  }
  if (!covered || end <= start) return [];
  const at = (distance: number): Point => {
    for (let i = 1; i < points.length; i++) {
      const length = distances[i]! - distances[i - 1]!;
      if (length && distance <= distances[i]!) {
        const t = (distance - distances[i - 1]!) / length;
        return [
          points[i - 1]![0] + t * (points[i]![0] - points[i - 1]![0]),
          points[i - 1]![1] + t * (points[i]![1] - points[i - 1]![1]),
        ];
      }
    }
    return points.at(-1)!;
  };
  return [
    at(start),
    ...points.filter((_, i) => distances[i]! > start && distances[i]! < end),
    at(end),
  ];
}

/** One representative connector per incoming road approach; prefer its through movement. */
export function signalApproaches(graph: LaneGraph): number[] {
  const signalNodes = new Set(
    graph.nodes.filter((node) => node.control === 'signal').map((node) => node.id),
  );
  const indices = new Map(graph.lanes.map((lane, index) => [lane.id, index]));
  const approaches = new Map<string, number>();
  for (const incoming of graph.lanes) {
    if (incoming.kind === 'connector') continue;
    for (const id of incoming.successorIds) {
      const index = indices.get(id);
      if (index === undefined) continue;
      const connector = graph.lanes[index]!;
      if (connector.kind !== 'connector' || !connector.nodeId || !signalNodes.has(connector.nodeId))
        continue;
      const key = `${connector.nodeId}:${incoming.roadId ?? incoming.id}`;
      if (!approaches.has(key) || connector.movement === 'through') approaches.set(key, index);
    }
  }
  return [...approaches.values()];
}
