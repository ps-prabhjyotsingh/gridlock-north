import type { Point } from '@gridlock/contracts';
import { EPSILON, add, direction, distance, dot, length, rightNormal, scale } from './vec';

/** Miter joins longer than this many offsets become two-point bevels. */
const MITER_LIMIT = 4;

/** The polyline without consecutive duplicate points. */
export function dedupe(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || distance(last, point) > EPSILON) out.push(point);
  }
  return out;
}

/** Distance along the polyline at each vertex; the last entry is its length. */
export function cumulativeLengths(points: readonly Point[]): number[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1]! + distance(points[i - 1]!, points[i]!));
  }
  return lengths;
}

export function polylineLength(points: readonly Point[]): number {
  return cumulativeLengths(points).at(-1) ?? 0;
}

/** The point at distance `s` along the polyline, and the direction of travel there; `s` is clamped. */
export function pointAt(points: readonly Point[], s: number): { point: Point; dir: Point } {
  if (points.length < 2) throw new RangeError('A polyline needs at least two points');
  const lengths = cumulativeLengths(points);
  const total = lengths.at(-1)!;
  const target = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < points.length - 1 && lengths[i]! < target) i++;
  const a = points[i - 1]!;
  const b = points[i]!;
  const segment = lengths[i]! - lengths[i - 1]!;
  const t = segment > EPSILON ? (target - lengths[i - 1]!) / segment : 0;
  return {
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    dir: direction(a, b),
  };
}

/**
 * The part of the polyline between `fromStart` metres after its start and
 * `fromEnd` metres before its end, or null if nothing is left.
 */
export function trimPolyline(
  points: readonly Point[],
  fromStart: number,
  fromEnd: number,
): Point[] | null {
  const clean = dedupe(points);
  const lengths = cumulativeLengths(clean);
  const total = lengths.at(-1)!;
  const end = total - fromEnd;
  if (clean.length < 2 || end - fromStart <= EPSILON) return null;
  const inner = clean.filter((_, i) => lengths[i]! > fromStart && lengths[i]! < end);
  return dedupe([pointAt(clean, fromStart).point, ...inner, pointAt(clean, end).point]);
}

/**
 * Where the offset path turns a corner at `point`, between segments with right
 * normals `before` and `after`: one mitred point, or two (a bevel) when the
 * miter would be too long.
 */
function corner(point: Point, before: Point, after: Point, offset: number): Point[] {
  const sum = add(before, after);
  const sumLength = length(sum);
  // Cosine of half the turn; zero when the path doubles back on itself.
  const cosHalf = sumLength < EPSILON ? 0 : dot(sum, before) / sumLength;
  if (cosHalf > 1 / MITER_LIMIT) {
    // Miter: the corner where the two offset segments meet.
    return [add(point, scale(sum, offset / (cosHalf * sumLength)))];
  }
  return [add(point, scale(before, offset)), add(point, scale(after, offset))];
}

/** The polyline offset sideways by `offset` metres: positive is right of travel, negative left. */
export function offsetPolyline(points: readonly Point[], offset: number): Point[] {
  const clean = dedupe(points);
  if (clean.length < 2) throw new RangeError('A polyline needs at least two distinct points');
  const normals = clean.slice(1).map((point, i) => rightNormal(direction(clean[i]!, point)));
  const out: Point[] = [add(clean[0]!, scale(normals[0]!, offset))];
  for (let i = 1; i < clean.length - 1; i++) {
    out.push(...corner(clean[i]!, normals[i - 1]!, normals[i]!, offset));
  }
  out.push(add(clean.at(-1)!, scale(normals.at(-1)!, offset)));
  return dedupe(out);
}

/**
 * The polyline offset sideways by an amount that changes along it, as for a
 * lane shifting over to make room for a turn bay. `stops` are
 * `[distance along, offset]` pairs in increasing distance: the offset is
 * linear between them and constant before the first and after the last.
 * Vertices are added at each stop and corners are mitred as in
 * `offsetPolyline`, so bends inside a change keep their shape.
 */
export function offsetPolylineAlong(
  points: readonly Point[],
  stops: readonly (readonly [number, number])[],
): Point[] {
  const clean = dedupe(points);
  if (clean.length < 2) throw new RangeError('A polyline needs at least two distinct points');
  if (stops.length === 0) throw new RangeError('An offset needs at least one stop');
  const lengths = cumulativeLengths(clean);
  const total = lengths.at(-1)!;
  const vertices = clean.map((point, i) => ({ point, at: lengths[i]! }));
  for (const [at] of stops) {
    const inside = at > EPSILON && at < total - EPSILON;
    if (inside && vertices.every((vertex) => Math.abs(vertex.at - at) > EPSILON)) {
      vertices.push({ point: pointAt(clean, at).point, at });
    }
  }
  vertices.sort((a, b) => a.at - b.at);
  const offsetAt = (at: number): number => {
    if (at <= stops[0]![0]) return stops[0]![1];
    for (let k = 1; k < stops.length; k++) {
      const [d1, o1] = stops[k]!;
      if (at > d1) continue;
      const [d0, o0] = stops[k - 1]!;
      return d1 - d0 > EPSILON ? o0 + ((o1 - o0) * (at - d0)) / (d1 - d0) : o1;
    }
    return stops.at(-1)![1];
  };
  const path = vertices.map((vertex) => vertex.point);
  const normals = path.slice(1).map((point, i) => rightNormal(direction(path[i]!, point)));
  const out: Point[] = [add(path[0]!, scale(normals[0]!, offsetAt(0)))];
  for (let i = 1; i < path.length - 1; i++) {
    out.push(...corner(path[i]!, normals[i - 1]!, normals[i]!, offsetAt(vertices[i]!.at)));
  }
  out.push(add(path.at(-1)!, scale(normals.at(-1)!, offsetAt(total))));
  return dedupe(out);
}
