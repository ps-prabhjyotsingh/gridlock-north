import type { Point, RoadNetwork } from '@gridlock/contracts';
import { cross, sub } from '@gridlock/geometry';
import type { Report } from './report';

// Checks on a finished network that need the whole map.

/** The point where two segments cross, or undefined; touching ends count. */
function crossing(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  const [r, s] = [sub(b, a), sub(d, c)];
  const across = cross(r, s);
  if (across === 0) return undefined;
  const t = cross(sub(c, a), s) / across;
  const u = cross(sub(c, a), r) / across;
  if (t < 0 || t > 1 || u < 0 || u > 1) return undefined;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}

/** Roads that cross with no junction: a bridge over another street, or a mapping mistake. */
export function flagCrossings(network: RoadNetwork, report: Report): void {
  const nodes = new Map(network.nodes.map((node) => [node.id, node.position]));
  const lines = network.roads.map((road) => ({
    road,
    points: [nodes.get(road.fromNodeId)!, ...(road.via ?? []), nodes.get(road.toNodeId)!],
  }));
  lines.forEach((a, i) => {
    for (const b of lines.slice(i + 1)) {
      const shared = [a.road.fromNodeId, a.road.toNodeId]
        .filter((id) => id === b.road.fromNodeId || id === b.road.toNodeId)
        .map((id) => nodes.get(id)!);
      for (let j = 1; j < a.points.length; j++) {
        for (let k = 1; k < b.points.length; k++) {
          const at = crossing(a.points[j - 1]!, a.points[j]!, b.points[k - 1]!, b.points[k]!);
          if (!at || shared.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) < 0.05)) continue;
          report.add(
            'check',
            'A road over another',
            `${a.road.name ?? 'Unnamed road'} and ${b.road.name ?? 'unnamed road'} cross with no junction.`,
            { at },
          );
        }
      }
    }
  });
}

/** Junctions some drivers couldn't reach, or couldn't leave, because of one-way streets. */
export function flagTraps(network: RoadNetwork, report: Report): void {
  const onward = new Map<string, string[]>(network.nodes.map((node) => [node.id, []]));
  const back = new Map<string, string[]>(network.nodes.map((node) => [node.id, []]));
  const link = (from: string, to: string): void => {
    onward.get(from)!.push(to);
    back.get(to)!.push(from);
  };
  for (const road of network.roads) {
    link(road.fromNodeId, road.toNodeId);
    if (road.backward.length > 0) link(road.toNodeId, road.fromNodeId);
  }
  const reach = (start: string, next: ReadonlyMap<string, string[]>): Set<string> => {
    const seen = new Set([start]);
    for (const id of seen) for (const to of next.get(id)!) seen.add(to);
    return seen;
  };
  // Start from a junction with the most roads: it is on the main network.
  const start = network.nodes.reduce((a, b) =>
    onward.get(b.id)!.length > onward.get(a.id)!.length ? b : a,
  ).id;
  const [out, into] = [reach(start, onward), reach(start, back)];
  for (const { id, position } of network.nodes) {
    if (out.has(id) && into.has(id)) continue;
    report.add(
      'check',
      'One-way traps',
      out.has(id) ? 'Cars can’t leave here.' : 'Cars can’t get here.',
      { at: position },
    );
  }
}
