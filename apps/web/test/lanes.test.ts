import { expect, it } from 'vitest';
import type { NetworkLane, Point } from '@gridlock/contracts';
import { applyEdits, buildLaneGraph, g1TownNetwork, ON_V1_PRICES } from '@gridlock/sim';
import {
  addLane,
  addTurnLane,
  approachDirection,
  laneArrows,
  lanesBatch,
  moveBay,
  removeLane,
  tappedDirection,
  validLanes,
} from '../src/editor/lanes';
import { arrowPaths } from '../src/rendering/map';
import { mapTokens } from '../src/theme/map-tokens';

it.each([1, 2])('adds a full lane without arrows to %i lanes', (count) => {
  expect(addLane(Array.from({ length: count }, () => ({})))).toEqual(
    Array.from({ length: count + 1 }, () => ({})),
  );
});
it.each([1, 2])('adds either bay and leaves %i default lanes to the sim', (count) => {
  // Not frozen: on defaults, the lane beside the bay gives up its turn to it.
  const lanes = Array.from({ length: count }, () => ({}));
  expect({
    left: addTurnLane(lanes, 'left'),
    right: addTurnLane(lanes, 'right'),
    original: lanes,
  }).toEqual({
    left: [{ arrows: ['left'], bayLengthM: 30 }, ...lanes],
    right: [...lanes, { arrows: ['right'], bayLengthM: 30 }],
    original: Array.from({ length: count }, () => ({})),
  });
});
it('keeps explicit arrows and existing bay lengths', () => {
  const lanes: NetworkLane[] = [{ arrows: ['through'] }, { arrows: ['right'], bayLengthM: 25 }];
  expect(addTurnLane(lanes, 'left')).toEqual([{ arrows: ['left'], bayLengthM: 30 }, ...lanes]);
});
it('inserts a full lane before a right bay', () => {
  expect(addLane([{}, { arrows: ['right'], bayLengthM: 30 }])).toEqual([
    {},
    {},
    { arrows: ['right'], bayLengthM: 30 },
  ]);
});
it('moves a bay to the other edge and leaves the other lanes as they are', () => {
  expect(moveBay([{ arrows: ['left'], bayLengthM: 40 }, {}], 0, 'right')).toEqual([
    {},
    { arrows: ['right'], bayLengthM: 40 },
  ]);
  const explicit: NetworkLane[] = [{ arrows: ['through'] }, { arrows: ['right'], bayLengthM: 25 }];
  expect(moveBay(explicit, 1, 'left')).toEqual([
    { arrows: ['left'], bayLengthM: 25 },
    { arrows: ['through'] },
  ]);
});
it.each<{ lanes: NetworkLane[]; empty?: boolean; valid: boolean }>([
  { lanes: [], valid: false },
  { lanes: [], empty: true, valid: true },
  { lanes: [{}], valid: true },
  { lanes: [{ bayLengthM: 30 }], valid: false },
  { lanes: [{ bayLengthM: 30 }, {}], valid: true },
  { lanes: [{ bayLengthM: 30 }, { bayLengthM: 30 }], valid: false },
  { lanes: [{}, { bayLengthM: 30 }, {}], valid: false },
  { lanes: [{ bayLengthM: 10 }, {}, { bayLengthM: 300 }], valid: true },
  { lanes: [{ bayLengthM: 301 }, {}], valid: false },
  { lanes: [{ bayLengthM: 0 }, {}], valid: false },
  { lanes: [{ bayLengthM: NaN }, {}], valid: false },
  { lanes: [{ arrows: [] }], valid: false },
  { lanes: [{ arrows: ['left', 'left'] }], valid: false },
  { lanes: [{ arrows: ['left', 'through', 'right'] }], valid: true },
  { lanes: Array.from({ length: 6 }, () => ({})), valid: true },
  { lanes: Array.from({ length: 7 }, () => ({})), valid: false },
])('validates lane rules: %j', ({ lanes, empty, valid }) => {
  expect(validLanes(lanes, empty)).toEqual(valid);
});
it('removal keeps a full lane and never makes a two-way direction empty', () => {
  const lanes: NetworkLane[] = [{ bayLengthM: 30 }, {}];
  expect({
    bay: removeLane(lanes, 0),
    full: validLanes(removeLane(lanes, 1)),
    last: validLanes(removeLane([{}], 0)),
    oneWay: validLanes(removeLane([{}], 0), true),
  }).toEqual({ bay: [{}], full: false, last: false, oneWay: true });
});
it('defaults cover left, middle and right lanes', () => {
  expect([0, 1, 2].map((index) => laneArrows([{}, {}, {}], index))).toEqual([
    ['left', 'through'],
    ['through'],
    ['through', 'right'],
  ]);
});
it.each<{ points: Point[]; tap: Point; side: string; approach: string }>([
  {
    points: [
      [0, 0],
      [100, 0],
    ],
    tap: [80, 3],
    side: 'forward',
    approach: 'forward',
  },
  {
    points: [
      [0, 0],
      [100, 0],
    ],
    tap: [20, -3],
    side: 'backward',
    approach: 'backward',
  },
  {
    points: [
      [0, 0],
      [100, 0],
    ],
    tap: [80, -3],
    side: 'backward',
    approach: 'forward',
  },
  {
    points: [
      [0, 0],
      [0, 100],
    ],
    tap: [-3, 20],
    side: 'forward',
    approach: 'backward',
  },
  {
    points: [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
    tap: [103, 80],
    side: 'backward',
    approach: 'forward',
  },
])('uses tap side and closest junction separately: %j', ({ points, tap, side, approach }) => {
  expect([tappedDirection(points, tap), approachDirection(points, tap)]).toEqual([side, approach]);
});
it.each(['left', 'right', 'full'] as const)(
  'G1 applies %s lane, builds graph and restores inverse',
  (preset) => {
    const town = g1TownNetwork();
    const road = town.roads.find((item) => item.class === 'arterial')!;
    const lanes = preset === 'full' ? addLane(road.forward) : addTurnLane(road.forward, preset);
    const applied = applyEdits(town, lanesBatch(road, 'forward', lanes), ON_V1_PRICES);
    const graph = buildLaneGraph(applied.network);
    const edited = applied.network.roads.find((item) => item.id === road.id)!;
    const graphRoad = graph.roads.find((item) => item.id === road.id)!;
    const index = preset === 'left' ? 0 : lanes.length - 1;
    const bay = graph.lanes.find((item) => item.id === graphRoad.laneIds[index])!;
    expect({
      lane: edited.forward[index],
      kind: bay.kind,
      length: Math.round(
        bay.points
          .slice(1)
          .reduce(
            (sum, point, i) =>
              sum + Math.hypot(point[0] - bay.points[i]![0], point[1] - bay.points[i]![1]),
            0,
          ),
      ),
      restored: applyEdits(applied.network, applied.inverse, ON_V1_PRICES).network,
    }).toEqual({
      lane: preset === 'full' ? {} : { arrows: [preset], bayLengthM: 30 },
      kind: preset === 'full' ? 'driving' : 'turn',
      length:
        preset === 'full'
          ? Math.round(
              bay.points
                .slice(1)
                .reduce(
                  (sum, point, i) =>
                    sum + Math.hypot(point[0] - bay.points[i]![0], point[1] - bay.points[i]![1]),
                  0,
                ),
            )
          : 30,
      restored: town,
    });
  },
);
it('real worker rejects a bay longer than available road storage', () => {
  const town = g1TownNetwork();
  const road = town.roads.find((item) => item.class === 'arterial')!;
  let reason: unknown;
  try {
    buildLaneGraph(
      applyEdits(
        town,
        lanesBatch(road, 'forward', addTurnLane(road.forward, 'left', 300)),
        ON_V1_PRICES,
      ).network,
    );
  } catch (error) {
    reason = (error as { reason: string }).reason;
  }
  expect(reason).toEqual('road_too_short');
});
it('draws arrows before the stop line with left and right on their respective sides', () => {
  const paths = arrowPaths(
    [
      [0, 0],
      [100, 0],
    ],
    ['left', 'through', 'right'],
  );
  expect({
    branches: paths.length,
    before: paths.flat().every((point) => point[0] <= 100 - mapTokens.map.arrowStopGap),
    left: paths[0]!.at(-1)![1],
    right: paths[4]!.at(-1)![1],
    degenerate: arrowPaths(
      [
        [0, 0],
        [0, 0],
      ],
      ['left'],
    ),
  }).toEqual({
    branches: 6,
    before: true,
    left: -mapTokens.map.arrowWidth,
    right: mapTokens.map.arrowWidth,
    degenerate: [],
  });
});
it('draws a turn arm longer than its head, so three movements read as a stem and two arms', () => {
  const [arm, head] = arrowPaths(
    [
      [0, 0],
      [100, 0],
    ],
    ['left'],
  );
  // The arm runs across from the stem to its tip; the head's back ends short of the stem.
  const reach = Math.abs(arm!.at(-1)![1]);
  const headBack = Math.abs(head![0]![1]);
  expect(reach).toBeCloseTo(mapTokens.map.arrowWidth);
  expect(reach - headBack).toBeLessThan(reach * 0.6);
  expect(headBack).toBeGreaterThan(reach * 0.4);
});
