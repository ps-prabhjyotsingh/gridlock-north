import type {
  Direction,
  Edit,
  LaneArrow,
  NetworkLane,
  NetworkRoad,
  Point,
} from '@gridlock/contracts';

export function laneArrows(lanes: readonly NetworkLane[], index: number): LaneArrow[] {
  return (
    lanes[index]?.arrows ?? [
      ...(index === 0 ? ['left' as const] : []),
      'through',
      ...(index === lanes.length - 1 ? ['right' as const] : []),
    ]
  );
}

/**
 * A bay at the edge for `side`'s turn (decision 54). The other lanes keep
 * their own arrows, and lanes on the sim's defaults stay on them: with the bay
 * now at the edge, the lane beside it gives up that turn, so turning cars
 * wait in the bay instead of holding up through traffic.
 */
export function addTurnLane(
  lanes: readonly NetworkLane[],
  side: 'left' | 'right',
  length = 30,
): NetworkLane[] {
  const bay: NetworkLane = { arrows: [side], bayLengthM: length };
  return side === 'left' ? [bay, ...lanes] : [...lanes, bay];
}

/** Keep a right bay at the edge; the new full lane deliberately has no arrows. */
export function addLane(lanes: readonly NetworkLane[]): NetworkLane[] {
  const index =
    lanes.length > 1 && lanes.at(-1)?.bayLengthM !== undefined ? lanes.length - 1 : lanes.length;
  return [...lanes.slice(0, index), {}, ...lanes.slice(index)];
}

export function validLanes(lanes: readonly NetworkLane[], allowEmpty = false): boolean {
  if (!lanes.length) return allowEmpty;
  return (
    lanes.length <= 6 &&
    lanes.some((lane) => lane.bayLengthM === undefined) &&
    lanes.every(
      (lane, index) =>
        (!lane.arrows ||
          (lane.arrows.length >= 1 &&
            lane.arrows.length <= 3 &&
            new Set(lane.arrows).size === lane.arrows.length &&
            lane.arrows.every((arrow) => ['left', 'through', 'right'].includes(arrow)))) &&
        (lane.bayLengthM === undefined ||
          (Number.isFinite(lane.bayLengthM) &&
            lane.bayLengthM > 0 &&
            lane.bayLengthM <= 300 &&
            lanes.length >= 2 &&
            (index === 0 || index === lanes.length - 1))),
    )
  );
}

export function removeLane(lanes: readonly NetworkLane[], index: number): NetworkLane[] {
  return lanes.filter((_, i) => i !== index);
}

/** Move a bay to the other edge for that side's turn; the other lanes stay as they are. */
export function moveBay(
  lanes: readonly NetworkLane[],
  index: number,
  side: 'left' | 'right',
): NetworkLane[] {
  const bay = lanes[index];
  if (!bay || bay.bayLengthM === undefined) return [...lanes];
  const others = lanes.filter((_, i) => i !== index);
  const moved: NetworkLane = { ...bay, arrows: [side] };
  return side === 'left' ? [moved, ...others] : [...others, moved];
}

export function lanesBatch(road: NetworkRoad, direction: Direction, lanes: NetworkLane[]): Edit[] {
  return [{ op: 'setLanes', roadId: road.id, direction, lanes }];
}

/**
 * The edits that give `road` (as drafted so far) `lanes` in `direction`, and
 * whether both directions then pass the lane rules: what the Lanes panel and
 * the more-options menu propose.
 */
export function laneEdits(
  road: NetworkRoad,
  direction: Direction,
  lanes: NetworkLane[],
): { edits: Edit[]; valid: boolean } {
  const next = { ...road, [direction]: lanes };
  return {
    edits: [
      ...lanesBatch(road, 'forward', next.forward),
      ...lanesBatch(road, 'backward', next.backward),
    ],
    valid: validLanes(next.forward) && validLanes(next.backward, road.backward.length === 0),
  };
}

export function approachDirection(points: readonly Point[], tap: Point): Direction {
  const distance = (point: Point) => Math.hypot(point[0] - tap[0], point[1] - tap[1]);
  return distance(points.at(-1)!) <= distance(points[0]!) ? 'forward' : 'backward';
}

// The lanes card's grid (03-components.md › Lanes): one direction of a road
// at a time, a row for each lane, and a stepper for a turn bay's length.

/** The compass way traffic in `direction` travels along a road's centreline. +y is south. */
export function travelCompass(
  points: readonly Point[],
  direction: Direction,
): 'north' | 'south' | 'east' | 'west' {
  const [from, to] =
    direction === 'forward' ? [points[0]!, points.at(-1)!] : [points.at(-1)!, points[0]!];
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'east' : 'west') : dy >= 0 ? 'south' : 'north';
}

/** The direction a batch of edits changes on `road`, if it changes just one: the one a card should show. */
export function changedDirection(road: NetworkRoad, edits: readonly Edit[]): Direction | null {
  const changed = (['forward', 'backward'] as const).filter((direction) =>
    edits.some(
      (edit) =>
        edit.op === 'setLanes' &&
        edit.roadId === road.id &&
        edit.direction === direction &&
        JSON.stringify(edit.lanes) !== JSON.stringify(road[direction]),
    ),
  );
  return changed.length === 1 ? changed[0]! : null;
}

export interface LaneRow {
  /** The lane's place among the direction's lanes, from the left. */
  index: number;
  /** A turn bay; otherwise a full lane, numbered among the full lanes from the left. */
  bay: boolean;
  number: number | null;
  arrows: LaneArrow[];
}

/** The grid's rows for one direction's lanes, from the left (the middle of the road) to the kerb. */
export function laneRows(lanes: readonly NetworkLane[]): LaneRow[] {
  let full = 0;
  return lanes.map((lane, index) => {
    const bay = lane.bayLengthM !== undefined;
    return { index, bay, number: bay ? null : ++full, arrows: laneArrows(lanes, index) };
  });
}

/**
 * `lanes` with one lane's arrow turned on or off, in the order left, through,
 * right; null where that would leave the lane no way to go. The lane's
 * arrows are then its own, no longer the sim's defaults.
 */
export function toggleArrow(
  lanes: readonly NetworkLane[],
  index: number,
  arrow: LaneArrow,
): NetworkLane[] | null {
  const now = laneArrows(lanes, index);
  const next = (['left', 'through', 'right'] as const).filter((item) =>
    item === arrow ? !now.includes(item) : now.includes(item),
  );
  if (next.length === 0) return null;
  return lanes.map((lane, i) => (i === index ? { ...lane, arrows: next } : lane));
}

/** A bay is at least this long. Its stepper moves a metre a press, and `BAY_BIG_STEP_M` with Shift or a long hold. */
export const BAY_MIN_M = 10;
export const BAY_BIG_STEP_M = 5;
/**
 * The room one waiting car takes in a bay, as the sim queues them: a 4.5 m
 * car and the 2 m it stops behind the next (packages/sim: `CAR_LENGTH_M`,
 * `DEFAULT_IDM.minGap`).
 */
const BAY_CAR_M = 4.5 + 2;

/** How many cars a turn bay holds: "36 m · fits 5 cars". */
export function bayFits(lengthM: number): number {
  return Math.max(1, Math.floor(lengthM / BAY_CAR_M));
}

/**
 * A bay's length `steps` metres longer or shorter, between 10 m and `maxM`.
 * Every whole length between can be reached; a length that isn't whole (set
 * before, or by the sim) comes to the next whole metre the way it is pressed.
 */
export function stepBay(lengthM: number, steps: number, maxM: number): number {
  const from = steps > 0 ? Math.floor(lengthM) : Math.ceil(lengthM);
  return Math.max(BAY_MIN_M, Math.min(Math.max(BAY_MIN_M, Math.floor(maxM)), from + steps));
}

/** Use the closest centreline segment, including on curved roads. +y is south. */
export function tappedDirection(points: readonly Point[], tap: Point): Direction {
  let nearest = Infinity;
  let result: Direction = 'forward';
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = dx * dx + dy * dy;
    if (!length) continue;
    const t = Math.max(0, Math.min(1, ((tap[0] - a[0]) * dx + (tap[1] - a[1]) * dy) / length));
    const distance = (tap[0] - a[0] - t * dx) ** 2 + (tap[1] - a[1] - t * dy) ** 2;
    if (distance < nearest) {
      nearest = distance;
      result = dx * (tap[1] - a[1]) - dy * (tap[0] - a[0]) >= 0 ? 'forward' : 'backward';
    }
  }
  return result;
}
