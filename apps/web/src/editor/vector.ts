import type { Point } from '@gridlock/contracts';

export const EPSILON = 1e-9;
export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
export const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0];
export const distance = (a: Point, b: Point): number => {
  const d = sub(b, a);
  return Math.sqrt(dot(d, d));
};

/** Distance along the polyline at each vertex. */
export function cumulativeLengths(points: readonly Point[]): number[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++)
    lengths.push(lengths[i - 1]! + distance(points[i - 1]!, points[i]!));
  return lengths;
}

/**
 * Intersection of p + t·d and q + u·e; callers check [0, 1] for segments.
 * Parallel and collinear lines have no unique intersection and return null.
 */
export function intersectLines(
  p: Point,
  d: Point,
  q: Point,
  e: Point,
): { t: number; u: number } | null {
  const denominator = cross(d, e);
  if (Math.abs(denominator) < EPSILON) return null;
  const qp = sub(q, p);
  return { t: cross(qp, e) / denominator, u: cross(qp, d) / denominator };
}
