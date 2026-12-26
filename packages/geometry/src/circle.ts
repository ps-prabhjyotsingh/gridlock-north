import type { Point } from '@gridlock/contracts';
import { add, normalize, scale } from './vec';

/**
 * Points evenly spaced round a circle, clockwise on screen starting due
 * east. Built by repeatedly bisecting the four compass points (only + ÷ and
 * √), so every browser gets the same coordinates; `levels` 3 gives 32 points.
 */
export function circlePoints(centre: Point, radius: number, levels = 3): Point[] {
  let unit: Point[] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (let level = 0; level < levels; level++) {
    unit = unit.flatMap((point, i) => {
      const next = unit[(i + 1) % unit.length]!;
      return [point, normalize(add(point, next))];
    });
  }
  return unit.map((point) => add(centre, scale(point, radius)));
}

/**
 * The circulating lane of a single-lane roundabout: anticlockwise on screen,
 * as right-hand traffic drives it, and closed (it ends where it starts).
 */
export function roundaboutRing(centre: Point, radius: number, levels = 3): Point[] {
  const clockwise = circlePoints(centre, radius, levels);
  const ring = [clockwise[0]!, ...clockwise.slice(1).reverse()];
  return [...ring, ring[0]!];
}
