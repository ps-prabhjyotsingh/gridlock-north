import type { Point } from '@gridlock/contracts';
import { offsetPolyline, trimPolyline } from './polyline';

export interface LaneLayout {
  /** Lanes running along the centreline's direction. */
  forward: number;
  /** Lanes running against it; zero for a one-way road. */
  backward: number;
  widthM: number;
}

/**
 * Sideways offsets of each lane's centre from the road's centreline,
 * measured to the right of that lane's own direction of travel. Index 0 is
 * the leftmost lane for its direction.
 *
 * Right-hand traffic: on a two-way road each direction keeps to the right of
 * the centreline. A one-way road's lanes are centred on it.
 */
export function laneOffsets(layout: LaneLayout): { forward: number[]; backward: number[] } {
  const { forward, backward, widthM } = layout;
  if (backward === 0) {
    return {
      forward: Array.from({ length: forward }, (_, i) => (i - (forward - 1) / 2) * widthM),
      backward: [],
    };
  }
  const side = (count: number): number[] =>
    Array.from({ length: count }, (_, i) => (i + 0.5) * widthM);
  return { forward: side(forward), backward: side(backward) };
}

/** Total paved width of the road's lanes. */
export const roadWidth = (layout: LaneLayout): number =>
  (layout.forward + layout.backward) * layout.widthM;

/**
 * Centrelines of a road's lanes, each in its own direction of travel and cut
 * back from the junctions at both ends. `setbackStart` applies at the
 * centreline's first point and `setbackEnd` at its last. Returns null when the
 * setbacks leave no road between the junctions.
 */
export function laneCentrelines(
  centreline: readonly Point[],
  layout: LaneLayout,
  setbackStart: number,
  setbackEnd: number,
): { forward: Point[][]; backward: Point[][] } | null {
  const along = trimPolyline(centreline, setbackStart, setbackEnd);
  if (!along) return null;
  const against = [...along].reverse();
  const offsets = laneOffsets(layout);
  return {
    forward: offsets.forward.map((offset) => offsetPolyline(along, offset)),
    backward: offsets.backward.map((offset) => offsetPolyline(against, offset)),
  };
}
