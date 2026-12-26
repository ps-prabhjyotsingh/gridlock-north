import type { Point } from '@gridlock/contracts';
import { add, intersectLines, leftNormal, normalize, pseudoAngle, rightNormal, scale } from './vec';

/** Extra room between the corner where two roads' edges meet and the stop line. */
export const DEFAULT_JUNCTION_MARGIN_M = 2;
/**
 * Two roads meeting at a very sharp angle have edges that cross far from the
 * junction (at 0.1° it's kilometres away). A pair's setback stops at this many
 * times the wider road's half-width; the editor should keep such angles out.
 */
export const MAX_SETBACK_HALF_WIDTHS = 4;

/** One road meeting a junction. */
export interface RoadEnd {
  /** Direction from the junction along the road. */
  dir: Point;
  /** Half the road's paved width. */
  halfWidth: number;
}

export interface JunctionShape {
  /** Distance from the junction's centre to where each road's lanes stop, in input order. */
  setbacks: number[];
  /**
   * The junction's paved surface, clockwise on screen: for each road, the
   * left then the right corner of its stop line. Empty when no road needs a
   * setback (a dead end, or a straight continuation).
   */
  outline: Point[];
}

/**
 * How far each road's lanes stop short of a junction, and the junction's
 * outline. Walking clockwise round the junction, each road's right edge meets
 * the next road's left edge; lanes stop past that corner plus `marginM`. Edges
 * that never meet in front of the junction (a straight continuation, or a gap
 * wider than 180°) don't constrain anything.
 */
export function junctionShape(
  centre: Point,
  ends: readonly RoadEnd[],
  marginM = DEFAULT_JUNCTION_MARGIN_M,
): JunctionShape {
  const dirs = ends.map((end) => normalize(end.dir));
  const order = ends
    .map((_, i) => i)
    .sort((a, b) => pseudoAngle(dirs[a]!) - pseudoAngle(dirs[b]!) || a - b);
  const need = ends.map(() => 0);
  const constrained = ends.map(() => false);

  if (ends.length >= 2) {
    for (let k = 0; k < order.length; k++) {
      const a = order[k]!;
      const b = order[(k + 1) % order.length]!;
      const rightEdgeA = add(centre, scale(rightNormal(dirs[a]!), ends[a]!.halfWidth));
      const leftEdgeB = add(centre, scale(leftNormal(dirs[b]!), ends[b]!.halfWidth));
      const hit = intersectLines(rightEdgeA, dirs[a]!, leftEdgeB, dirs[b]!);
      if (!hit || hit.t <= 0 || hit.u <= 0) continue;
      const cap = MAX_SETBACK_HALF_WIDTHS * Math.max(ends[a]!.halfWidth, ends[b]!.halfWidth);
      need[a] = Math.max(need[a]!, Math.min(hit.t, cap));
      need[b] = Math.max(need[b]!, Math.min(hit.u, cap));
      constrained[a] = true;
      constrained[b] = true;
    }
  }

  const setbacks = need.map((distance, i) => (constrained[i] ? distance + marginM : 0));
  const outline: Point[] = [];
  if (constrained.some(Boolean)) {
    for (const i of order) {
      const stop = add(centre, scale(dirs[i]!, setbacks[i]!));
      outline.push(
        add(stop, scale(leftNormal(dirs[i]!), ends[i]!.halfWidth)),
        add(stop, scale(rightNormal(dirs[i]!), ends[i]!.halfWidth)),
      );
    }
  }
  return { setbacks, outline };
}
