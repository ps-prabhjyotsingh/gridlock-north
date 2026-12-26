import type { Point } from '@gridlock/contracts';
import { mapTokens } from '../theme/map-tokens';

// Flow arrows: the traffic colours drawn as a row of arrows down each lane,
// pointing the way it runs. How fast the traffic goes shows in the arrows
// themselves as well as in their colour: long and far apart where it moves
// freely, shorter and closer as it slows, and bars across the lane where it
// has stopped. Drawing only: nothing here goes back to the sim.

/** How a lane's marks look at one zoom: metres along and across the lane. */
export interface FlowPattern {
  /** From one mark to the next. */
  spacing: number;
  /** An arrow's length along the lane; 0 draws a bar across it instead. */
  length: number;
  /** Out from the lane's middle to an arrow's tip at either side. */
  halfWidth: number;
}

/** No traffic, or traffic colours off: the arrows still show the way, spaced as for free flow. */
export const NEUTRAL_STEP = -1;

/**
 * The pattern for a congestion step (CONGESTION_STEPS; NEUTRAL_STEP for a
 * plain arrow) at `scale` points to a metre, on a lane `laneWidth` metres
 * wide. Every size has a least size on screen, so the marks stay readable
 * when the map is zoomed out, and an arrow never spills out of its lane.
 */
export function flowPattern(step: number, scale: number, laneWidth: number): FlowPattern {
  const f = mapTokens.map.flow;
  const at = Math.max(0, step);
  const halfWidth = Math.min(
    laneWidth * f.maxShareOfLane,
    Math.max(f.halfWidth, f.halfWidthMinPoints / scale),
  );
  const spacing = Math.max(f.spacing[at]!, f.spacingMinPoints[at]! / scale);
  const bar = at >= f.length.length;
  const length = bar ? 0 : Math.max(f.length[at]!, f.lengthMinPoints[at]! / scale);
  return { spacing, length, halfWidth };
}

/**
 * The marks down a lane's middle line, as lines to stroke: an arrow is three
 * points (one side's end, the tip, the other side's end), a bar two. Marks
 * start half a spacing in, so a lane's marks sit in its middle, and keep
 * `endGap` metres clear of its end, where the lane's own arrows are painted.
 */
export function flowMarks(
  points: readonly Point[],
  pattern: FlowPattern,
  endGap: number,
): Point[][] {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const length = Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
    lengths.push(length);
    total += length;
  }
  const { spacing, length, halfWidth } = pattern;
  const last = total - endGap - length / 2;
  const marks: Point[][] = [];
  let segment = 0;
  let before = 0;
  for (let d = Math.min(spacing / 2, last); d <= last && d >= length / 2; d += spacing) {
    while (segment < lengths.length - 1 && before + lengths[segment]! < d) {
      before += lengths[segment]!;
      segment++;
    }
    const from = points[segment]!;
    const to = points[segment + 1]!;
    const run = lengths[segment]! || 1;
    const along: Point = [(to[0] - from[0]) / run, (to[1] - from[1]) / run];
    // Right of travel, with +y south.
    const across: Point = [-along[1], along[0]];
    const t = (d - before) / run;
    const middle: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    const at = (forward: number, side: number): Point => [
      middle[0] + along[0] * forward + across[0] * side,
      middle[1] + along[1] * forward + across[1] * side,
    ];
    if (length === 0) {
      marks.push([at(0, -halfWidth), at(0, halfWidth)]);
    } else {
      marks.push([at(-length / 2, -halfWidth), at(length / 2, 0), at(-length / 2, halfWidth)]);
    }
  }
  return marks;
}
