import type { Point } from '@gridlock/contracts';

// Everything in this package uses only + − × ÷ and Math.sqrt, which every
// browser computes identically. Lane shapes feed lane lengths and so the sim's
// state, so trigonometry and other transcendental functions are off limits.

/** Lengths below this count as zero. */
export const EPSILON = 1e-9;

export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
export const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];
/** z of the 3D cross product; positive when `b` turns right of `a` (+y points south). */
export const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0];
export const length = (a: Point): number => Math.sqrt(a[0] * a[0] + a[1] * a[1]);
export const distance = (a: Point, b: Point): number => length(sub(b, a));

export function normalize(a: Point): Point {
  const l = length(a);
  if (l < EPSILON) throw new RangeError('Cannot normalise a zero-length vector');
  return [a[0] / l, a[1] / l];
}

/** Unit direction from `a` to `b`. */
export const direction = (a: Point, b: Point): Point => normalize(sub(b, a));

/** The normal on the right of travel along `dir` (with +y south, right of east is south). */
export const rightNormal = (dir: Point): Point => [-dir[1], dir[0]];
export const leftNormal = (dir: Point): Point => [dir[1], -dir[0]];

/**
 * A stand-in for the angle of `dir` that orders directions without
 * trigonometry. It runs from 0 to 4 clockwise on screen: east 0, south 1,
 * west 2, north 3.
 */
export function pseudoAngle(dir: Point): number {
  const sum = Math.abs(dir[0]) + Math.abs(dir[1]);
  if (sum < EPSILON) throw new RangeError('A zero vector has no direction');
  const p = dir[0] / sum;
  return dir[1] >= 0 ? 1 - p : 3 + p;
}

/**
 * Where the lines `p + t·d` and `q + u·e` cross, as the distances `t` and `u`
 * along each (in units of `d` and `e`), or null when they are parallel.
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
