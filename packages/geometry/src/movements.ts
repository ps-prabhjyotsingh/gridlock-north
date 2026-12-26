import type { Movement, Point } from '@gridlock/contracts';
import { cross, dot, normalize } from './vec';

/** Turns sharper than this (as a sine) count as left or right rather than through. */
const THROUGH_SINE = 0.5;

/** Classify the movement from heading `inDir` to heading `outDir`. */
export function classifyMovement(inDir: Point, outDir: Point): Movement {
  const a = normalize(inDir);
  const b = normalize(outDir);
  const turn = cross(a, b);
  if (Math.abs(turn) < THROUGH_SINE) return dot(a, b) > 0 ? 'through' : 'u_turn';
  return turn > 0 ? 'right' : 'left';
}

/** The movements a lane allows; index 0 of a road's lanes is the leftmost. */
export type LaneArrows = readonly Exclude<Movement, 'u_turn'>[];

/**
 * Default arrows for an approach with `count` lanes: a single lane allows
 * everything; otherwise the leftmost lane also turns left and the rightmost
 * also turns right.
 */
export function defaultArrows(count: number): LaneArrows[] {
  if (count === 1) return [['left', 'through', 'right']];
  return Array.from({ length: count }, (_, i): LaneArrows => {
    if (i === 0) return ['left', 'through'];
    if (i === count - 1) return ['through', 'right'];
    return ['through'];
  });
}

/**
 * Which incoming lane feeds which outgoing lane for one movement, as
 * `[inIndex, outIndex]` pairs. Lanes are indexed from the left. Left turns
 * pair from the left edge, right turns and through movements from the right
 * edge; when the counts differ, the extra lanes on the far side share the
 * nearest one.
 */
export function laneConnections(
  arrows: readonly LaneArrows[],
  movement: Exclude<Movement, 'u_turn'>,
  outCount: number,
): [number, number][] {
  if (outCount === 0) return [];
  const from = arrows.flatMap((allowed, i) => (allowed.includes(movement) ? [i] : []));
  if (movement === 'left') {
    return from.map((lane, k) => [lane, Math.min(k, outCount - 1)]);
  }
  return from.map((lane, k) => {
    const fromRight = from.length - 1 - k;
    return [lane, Math.max(0, outCount - 1 - fromRight)];
  });
}
