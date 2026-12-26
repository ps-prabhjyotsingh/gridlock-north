import type { LaneGraph, Point, RoadNetwork } from '@gridlock/contracts';
import { tokens } from '../theme/tokens';
import { mapLookup } from './lookup';

export type Selection = { kind: 'road' | 'node' | 'lane'; id: string; tap?: Point };
export interface EditorMap {
  network?: RoadNetwork;
  graph: LaneGraph;
}

export function roadPoints(map: EditorMap, id: string): Point[] {
  return mapLookup(map).paths.get(id) ?? [];
}

export function selectionPoints(map: EditorMap, selection: Selection): Point[] {
  if (selection.kind === 'road') return roadPoints(map, selection.id);
  if (selection.kind === 'lane') return mapLookup(map).lanes.get(selection.id)?.points ?? [];
  const node = mapLookup(map).nodes.get(selection.id);
  return node ? [node.position] : [];
}

/** Distance to a polyline in world metres, including ends and zero-length segments. */
export function pathDistance(point: Point, points: Point[]): number {
  let distance = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1] ?? a;
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const length2 = dx * dx + dy * dy;
    const along =
      length2 === 0
        ? 0
        : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2));
    distance = Math.min(
      distance,
      Math.hypot(point[0] - a[0] - along * dx, point[1] - a[1] - along * dy),
    );
  }
  return distance;
}

/** Nodes use a 44-point circle; roads and lanes also cover square target corners. */
export function hitTest(
  map: EditorMap,
  point: Point,
  scale: number,
  lanes = false,
): Selection | null {
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const halfTarget = tokens.editor.touchTargetPoints / 2;
  const lookup = mapLookup(map);
  const tolerance = Math.hypot(halfTarget, halfTarget) / scale;
  const nearest = (items: Selection[]): Selection | null => {
    let best: Selection | null = null;
    let distance = Infinity;
    for (const item of items) {
      const next = pathDistance(point, selectionPoints(map, item));
      const drawnJunction =
        item.kind === 'node' &&
        (lookup.connectors.get(item.id) ?? []).some(
          (lane) =>
            lane.kind === 'connector' &&
            lane.nodeId === item.id &&
            pathDistance(point, lane.points) <= lane.widthM / 2,
        );
      const road = item.kind === 'road' ? lookup.network?.roads.get(item.id) : undefined;
      const width =
        item.kind === 'lane'
          ? (lookup.lanes.get(item.id)?.widthM ?? 0)
          : road
            ? (road.forward.length + road.backward.length) * road.laneWidthM
            : item.kind === 'road'
              ? (lookup.widths.get(item.id) ?? 0)
              : 0;
      if (
        (drawnJunction ||
          next <= Math.max(item.kind === 'node' ? halfTarget / scale : tolerance, width / 2)) &&
        (next < distance || (next === distance && item.id < (best?.id ?? '')))
      ) {
        best = item;
        distance = next;
      }
    }
    return best;
  };
  const node = nearest(
    (map.network?.nodes ?? map.graph.nodes).map(({ id }) => ({ kind: 'node', id })),
  );
  if (node) return node;
  return lanes
    ? nearest(
        map.graph.lanes
          .filter((lane) => lane.kind !== 'connector')
          .map(({ id }) => ({ kind: 'lane', id })),
      )
    : nearest((map.network?.roads ?? map.graph.roads).map(({ id }) => ({ kind: 'road', id })));
}
