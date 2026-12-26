import { expect, it } from 'vitest';
import type { Lane, Point, RoadNetwork } from '@gridlock/contracts';
import {
  hitTest,
  pathDistance,
  selectionPoints,
  type EditorMap,
  type Selection,
} from '../src/editor/selection';

const network: RoadNetwork = {
  version: 1,
  bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 },
  zones: [],
  nodes: [
    { id: 'a', position: [0, 0], control: 'none' },
    { id: 'b', position: [200, 0], control: 'stop' },
    { id: 'c', position: [0, 100], control: 'none' },
    { id: 'd', position: [200, 100], control: 'none' },
  ],
  roads: [
    {
      id: 'lower',
      fromNodeId: 'a',
      toNodeId: 'b',
      class: 'local',
      speedLimitKmh: 40,
      laneWidthM: 3,
      forward: [{}],
      backward: [{}],
    },
    {
      id: 'upper',
      fromNodeId: 'c',
      toNodeId: 'd',
      class: 'collector',
      speedLimitKmh: 50,
      laneWidthM: 3,
      forward: [{}],
      backward: [{}],
    },
  ],
};
const lane = (id: string, y: number): Lane => ({
  id,
  roadId: 'lower',
  kind: 'driving',
  points: [
    [10, y],
    [190, y],
  ],
  widthM: 3,
  speedLimitKmh: 40,
  successorIds: [],
});
const map: EditorMap = {
  network,
  graph: {
    version: 1,
    bounds: network.bounds,
    zones: [],
    nodes: network.nodes.map(({ id, position, control }) => ({ id, position, control })),
    roads: [],
    lanes: [lane('out', 2), lane('back', -2)],
  },
};

const cases: {
  name: string;
  point: Point;
  scale: number;
  lanes?: boolean;
  expected: Selection | null;
}[] = [
  { name: 'road centre', point: [100, 0], scale: 1, expected: { kind: 'road', id: 'lower' } },
  {
    name: 'node wins over road and lane',
    point: [4, 2],
    scale: 1,
    lanes: true,
    expected: { kind: 'node', id: 'a' },
  },
  { name: 'nearest node wins', point: [0, 65], scale: 0.5, expected: { kind: 'node', id: 'c' } },
  {
    name: 'nearest road wins',
    point: [100, 60],
    scale: 0.5,
    expected: { kind: 'road', id: 'upper' },
  },
  {
    name: 'nearest lane wins',
    point: [100, -1],
    scale: 1,
    lanes: true,
    expected: { kind: 'lane', id: 'back' },
  },
  {
    name: 'stable lane tie',
    point: [100, 0],
    scale: 1,
    lanes: true,
    expected: { kind: 'lane', id: 'back' },
  },
  {
    name: '44 point target at low zoom',
    point: [100, 44],
    scale: 0.5,
    expected: { kind: 'road', id: 'lower' },
  },
  {
    name: '44 point target at high zoom',
    point: [100, 5.5],
    scale: 4,
    expected: { kind: 'road', id: 'lower' },
  },
  {
    name: 'outside circular node target still hits road',
    point: [22, 22],
    scale: 1,
    expected: { kind: 'road', id: 'lower' },
  },
  { name: 'empty map clears', point: [100, 50], scale: 1, expected: null },
  { name: 'invalid scale', point: [100, 0], scale: 0, expected: null },
  {
    name: 'visible road width at high zoom',
    point: [100, 2.9],
    scale: 100,
    expected: { kind: 'road', id: 'lower' },
  },
  {
    name: 'visible lane width at high zoom',
    point: [100, 3],
    scale: 100,
    lanes: true,
    expected: { kind: 'lane', id: 'out' },
  },
];
it.each(cases)('$name', ({ point, scale, lanes, expected }) => {
  expect(hitTest(map, point, scale, lanes)).toEqual(expected);
});
it('distinguishes road and junction taps on a 125 m block at phone starting scale', () => {
  const phoneMap: EditorMap = {
    ...map,
    network: {
      ...network,
      nodes: [network.nodes[0]!, { ...network.nodes[1]!, position: [125, 0] }],
      roads: [network.roads[0]!],
    },
  };
  expect(hitTest(phoneMap, [40, 0], 0.722)).toEqual({ kind: 'road', id: 'lower' });
  expect(hitTest(phoneMap, [10, 0], 0.722)).toEqual({ kind: 'node', id: 'a' });
});
it('selects the drawn junction beyond the circular target at high zoom', () => {
  const junctionMap: EditorMap = {
    ...map,
    graph: {
      ...map.graph,
      lanes: [
        ...map.graph.lanes,
        {
          ...lane('connector', 0),
          kind: 'connector',
          roadId: undefined,
          nodeId: 'a',
          points: [
            [0, 0],
            [10, 0],
          ],
        },
      ],
    },
  };
  expect(hitTest(junctionMap, [10, 1], 4)).toEqual({ kind: 'node', id: 'a' });
});
it('handles bends and repeated points', () => {
  expect(
    pathDistance(
      [12, 8],
      [
        [0, 0],
        [10, 0],
        [10, 0],
        [10, 20],
      ],
    ),
  ).toEqual(2);
});
it('uses the latest editable network after a map change', () => {
  const changed: EditorMap = {
    ...map,
    network: { ...network, roads: [{ ...network.roads[0]!, via: [[100, 50]] }] },
  };
  expect(hitTest(changed, [100, 50], 4)).toEqual({ kind: 'road', id: 'lower' });
});
it('drops removed selections', () => {
  expect(selectionPoints(map, { kind: 'road', id: 'removed' })).toEqual([]);
});
