import {
  LaneCongestion,
  type Lane,
  type LaneGraph,
  type Point,
  type RoadClass,
} from '@gridlock/contracts';
import { mapTokens } from '../theme/map-tokens';
import { roadSides } from './roads';

/**
 * Congestion colours (decision 59): a lane's average speed as a share of its
 * limit (C4), in four steps that differ in lightness as well as hue, so
 * colour-blind players can tell them apart. Listed from free flow down.
 */
export const CONGESTION_STEPS = [
  { minPercent: 70, color: mapTokens.color.trafficFree },
  { minPercent: 40, color: mapTokens.color.trafficSlow },
  { minPercent: 20, color: mapTokens.color.trafficCrawl },
  { minPercent: 0, color: mapTokens.color.trafficStopped },
] as const;

/** The step for traffic that has stopped: its bands carry dashes as well as their colour. */
export const STOPPED_STEP = CONGESTION_STEPS.length - 1;

/** The index in CONGESTION_STEPS for a lane's congestion byte, or -1 for a lane with no traffic. */
export function congestionStep(value: number): number {
  if (value === LaneCongestion.noTraffic) return -1;
  return CONGESTION_STEPS.findIndex((step) => value >= step.minPercent);
}

/**
 * How wide a lane's band is, in metres, at `scale` points to a metre
 * (01-tokens › map.congestion.band): 1.1 m, never under 4 points on screen,
 * and never over 2.4 m, so neighbouring lanes' bands stay apart.
 */
export function bandWidth(scale: number): number {
  const { congestionWidth, congestionMinPoints, congestionMaxWidth } = mapTokens.map;
  return Math.min(congestionMaxWidth, Math.max(congestionWidth, congestionMinPoints / scale));
}

/**
 * One direction of one road, for far out, where a band a lane would be
 * thinner than a pixel: all its lanes show as one band, in the colour of the
 * worst of them.
 */
export interface DirectionBand {
  class: RoadClass;
  /** The road's middle line between its junctions. */
  spine: Point[];
  /** Which side of the middle line this direction keeps to: right of it (1), left (-1), or astride it on a one-way road (0). */
  side: -1 | 0 | 1;
  /** This direction runs the way the middle line does (else against it). */
  forward: boolean;
  /** How far this direction's paving reaches from the middle line, in metres. */
  reach: number;
  /** Its lanes, as indices in `graph.lanes`. */
  lanes: number[];
}

/** Every road's directions, for the far-out bands. `spineOf` gives a road's middle line (map.ts `centreMarking`). */
export function directionBands(
  graph: LaneGraph,
  spineOf: (road: LaneGraph['roads'][number]) => Point[],
): DirectionBand[] {
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const index = new Map(graph.lanes.map((lane, i) => [lane, i]));
  const bands: DirectionBand[] = [];
  for (const road of graph.roads) {
    const spine = spineOf(road);
    if (spine.length < 2) continue;
    const { forward, backward } = roadSides(road, lanes);
    const twoWay = forward.length > 0 && backward.length > 0;
    const full = (side: readonly Lane[]) =>
      side.filter((lane) => lane.kind === 'driving').reduce((sum, lane) => sum + lane.widthM, 0);
    const add = (side: readonly Lane[], keeps: -1 | 0 | 1) => {
      if (side.length === 0) return;
      bands.push({
        class: road.class,
        spine,
        side: keeps,
        forward: side === forward,
        reach: keeps === 0 ? full(side) / 2 : full(side),
        lanes: side.map((lane) => index.get(lane)!),
      });
    };
    add(forward, twoWay ? 1 : 0);
    add(backward, twoWay ? -1 : 0);
  }
  return bands;
}

/** The worst step among some lanes (the highest index), or -1 where none of them has traffic. */
export function worstStep(steps: ArrayLike<number>, lanes: readonly number[]): number {
  let worst = -1;
  for (const lane of lanes) worst = Math.max(worst, steps[lane] ?? -1);
  return worst;
}

/**
 * A direction's band far out (gn-map.js `congestionFar`): where it runs,
 * as an offset from the road's middle line, and how wide it is. The road is
 * drawn at least `least` metres wide at this zoom (its class's least width on
 * screen), and the band is 80% of this direction's share of it; traffic that
 * is moving gets a thinner band, so a calm town is quiet.
 */
export function farBand(
  band: DirectionBand,
  step: number,
  least: number,
): { offset: number; width: number } {
  const { congestionFarShare, congestionFarMoving } = mapTokens.map;
  const reach = Math.max(band.reach, least / 2);
  const whole = band.side === 0 ? reach * 2 : reach;
  return {
    offset: band.side === 0 ? 0 : (band.side * reach) / 2,
    width: whole * congestionFarShare * (step === 0 ? congestionFarMoving : 1),
  };
}
