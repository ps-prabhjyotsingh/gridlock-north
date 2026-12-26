import type { Point } from '@gridlock/contracts';
import { add, cross, distance, dot, normalize, scale, sub } from './vec';

/** Bézier handles at this share of the chord approximate a circular arc for a quarter turn. */
const HANDLE_SHARE = 0.39;
/** Ends this close to lining up (as a sine, or metres per metre) count as straight. */
const ALIGNED = 1e-6;
export const CURVE_SEGMENTS = 8;

/**
 * The path through a junction from `from`, leaving along `fromDir`, to `to`,
 * arriving along `toDir`: a cubic Bézier sampled at `segments + 1` points, or a
 * straight line when the two ends already line up.
 */
export function turnCurve(
  from: Point,
  fromDir: Point,
  to: Point,
  toDir: Point,
  segments = CURVE_SEGMENTS,
): Point[] {
  const chord = distance(from, to);
  if (chord === 0) throw new RangeError('A turn needs distinct end points');
  const a = normalize(fromDir);
  const b = normalize(toDir);
  const ahead = scale(sub(to, from), 1 / chord);
  const aligned =
    Math.abs(cross(a, b)) < ALIGNED &&
    dot(a, b) > 0 &&
    Math.abs(cross(a, ahead)) < ALIGNED &&
    dot(a, ahead) > 0;
  if (aligned) return [from, to];
  const handle = chord * HANDLE_SHARE;
  const c1 = add(from, scale(a, handle));
  const c2 = sub(to, scale(b, handle));
  const points: Point[] = [from];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const u = 1 - t;
    const w0 = u * u * u;
    const w1 = 3 * u * u * t;
    const w2 = 3 * u * t * t;
    const w3 = t * t * t;
    points.push([
      w0 * from[0] + w1 * c1[0] + w2 * c2[0] + w3 * to[0],
      w0 * from[1] + w1 * c1[1] + w2 * c2[1] + w3 * to[1],
    ]);
  }
  points.push(to);
  return points;
}
