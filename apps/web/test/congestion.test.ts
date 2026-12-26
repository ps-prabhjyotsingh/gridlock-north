import { LaneCongestion, type NetworkRoad, type RoadNetwork } from '@gridlock/contracts';
import { buildLaneGraph } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import {
  bandWidth,
  CONGESTION_STEPS,
  congestionStep,
  directionBands,
  farBand,
  STOPPED_STEP,
  worstStep,
} from '../src/rendering/congestion';
import { centreMarking } from '../src/rendering/map';
import { mapTokens } from '../src/theme/map-tokens';

it('splits speed as a share of the limit into four steps (decision 59)', () => {
  const step = (value: number) => CONGESTION_STEPS[congestionStep(value)]?.color;
  expect(step(LaneCongestion.freeFlow)).toBe(mapTokens.color.trafficFree);
  expect(step(70)).toBe(mapTokens.color.trafficFree);
  expect(step(69)).toBe(mapTokens.color.trafficSlow);
  expect(step(40)).toBe(mapTokens.color.trafficSlow);
  expect(step(39)).toBe(mapTokens.color.trafficCrawl);
  expect(step(20)).toBe(mapTokens.color.trafficCrawl);
  expect(step(19)).toBe(mapTokens.color.trafficStopped);
  expect(step(LaneCongestion.stopped)).toBe(mapTokens.color.trafficStopped);
  expect(CONGESTION_STEPS[STOPPED_STEP]!.color).toBe(mapTokens.color.trafficStopped);
});

it('leaves lanes with no traffic uncoloured', () => {
  expect(congestionStep(LaneCongestion.noTraffic)).toBe(-1);
});

describe('a lane’s band (B28)', () => {
  it('is 1.1 m wide close up, at least 4 points on screen further out, and never over 2.4 m', () => {
    expect(bandWidth(8)).toBeCloseTo(1.1);
    expect(bandWidth(4)).toBeCloseTo(1.1);
    // 4 points at 2.4 points to a metre.
    expect(bandWidth(2.4)).toBeCloseTo(4 / 2.4);
    expect(bandWidth(2.4) * 2.4).toBeCloseTo(4);
    expect(bandWidth(1.25)).toBeCloseTo(2.4);
    // Two bands side by side still fit in a lane each (3 m at the least).
    expect(bandWidth(1.2)).toBeLessThan(3);
  });
});

describe('far out, one band for each direction of a road', () => {
  /** A west–east road: `forward` lanes eastbound, `backward` westbound, 3.5 m each. */
  const graphOf = (forward: number, backward: number, klass: NetworkRoad['class'] = 'arterial') => {
    const network: RoadNetwork = {
      version: 1,
      bounds: { minX: -250, minY: -50, maxX: 250, maxY: 50 },
      nodes: [
        { id: 'w', position: [-200, 0], control: 'none' },
        { id: 'e', position: [200, 0], control: 'none' },
      ],
      roads: [
        {
          id: 'r',
          class: klass,
          speedLimitKmh: 50,
          fromNodeId: 'w',
          toNodeId: 'e',
          laneWidthM: 3.5,
          forward: Array.from({ length: forward }, () => ({})),
          backward: Array.from({ length: backward }, () => ({})),
        },
      ],
      zones: [],
    };
    const graph = buildLaneGraph(network);
    const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
    return { graph, bands: directionBands(graph, (road) => centreMarking(road, lanes)) };
  };

  it('groups a two-way road’s lanes by direction, each on its own side of the middle line', () => {
    const { graph, bands } = graphOf(2, 1);
    expect(bands).toHaveLength(2);
    const east = bands.find((band) => band.side === 1)!;
    const west = bands.find((band) => band.side === -1)!;
    expect(east.lanes).toHaveLength(2);
    expect(west.lanes).toHaveLength(1);
    expect(east.reach).toBeCloseTo(7);
    expect(west.reach).toBeCloseTo(3.5);
    expect(east.class).toBe('arterial');
    // Eastbound lanes run east; none is a turning path.
    for (const index of east.lanes) {
      const lane = graph.lanes[index]!;
      expect(lane.kind).toBe('driving');
      expect(lane.points.at(-1)![0]).toBeGreaterThan(lane.points[0]![0]);
    }
  });

  it('puts a one-way road’s band astride its middle line', () => {
    const { bands } = graphOf(2, 0);
    expect(bands).toHaveLength(1);
    expect(bands[0]!.side).toBe(0);
    expect(bands[0]!.reach).toBeCloseTo(3.5);
    expect(farBand(bands[0]!, 2, 0)).toEqual({ offset: 0, width: 7 * 0.8 });
  });

  it('colours a direction by its worst lane, and leaves it out where no lane has traffic', () => {
    const steps = new Int8Array([-1, 0, 2, 1, -1]);
    expect(worstStep(steps, [0, 1])).toBe(0);
    expect(worstStep(steps, [1, 2, 3])).toBe(2);
    expect(worstStep(steps, [0, 4])).toBe(-1);
    expect(worstStep(steps, [])).toBe(-1);
    // A lane the bytes do not cover has no traffic.
    expect(worstStep(steps, [9])).toBe(-1);
  });

  it('runs each band down the middle of its side, 80% of the side wide', () => {
    const { bands } = graphOf(1, 1);
    const east = bands.find((band) => band.side === 1)!;
    const west = bands.find((band) => band.side === -1)!;
    // Slow traffic, the road drawn at its real width.
    expect(farBand(east, 1, 0)).toEqual({ offset: 1.75, width: 3.5 * 0.8 });
    expect(farBand(west, 1, 0)).toEqual({ offset: -1.75, width: 3.5 * 0.8 });
  });

  it('follows the road’s least width on screen, and keeps moving traffic’s band thin', () => {
    const { bands } = graphOf(1, 1);
    const east = bands.find((band) => band.side === 1)!;
    // At 0.4 points to a metre a big road is drawn 6.5 points wide: 16.25 m, more than its 7.
    const least = mapTokens.map.minRoadPoints.arterial / 0.4;
    const stopped = farBand(east, STOPPED_STEP, least);
    expect(stopped.offset).toBeCloseTo(least / 4);
    expect(stopped.width).toBeCloseTo((least / 2) * 0.8);
    // The two directions' bands do not meet in the middle.
    expect(stopped.offset - stopped.width / 2).toBeGreaterThan(0);
    // Moving: 36% of the side, as the tokens have it.
    const moving = farBand(east, 0, least);
    expect(moving.width).toBeCloseTo((least / 2) * 0.36);
    expect(moving.offset).toBeCloseTo(stopped.offset);
  });
});
