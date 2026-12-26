import { expect, it } from 'vitest';
import { buildSpikeGrid } from '@gridlock/sim';
import { centreMarking, signalApproaches } from '../src/rendering/map';
import type { LaneGraph, Point } from '@gridlock/contracts';

it('stops spike road markings at lane ends, clear of both junction centres', () => {
  const graph = buildSpikeGrid();
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  for (const road of graph.roads) {
    const marking = centreMarking(road, lanes);
    expect(marking).toHaveLength(2);
    expect(marking[0]).not.toEqual(road.centreline[0]);
    expect(marking[1]).not.toEqual(road.centreline.at(-1));
    for (const point of marking) {
      const laneEnds = road.laneIds.flatMap((id) => [
        lanes.get(id)!.points[0]!,
        lanes.get(id)!.points.at(-1)!,
      ]);
      expect(
        laneEnds.some((end) =>
          road.centreline[0]![0] === road.centreline.at(-1)![0]
            ? end[1] === point[1]
            : end[0] === point[0],
        ),
      ).toBe(true);
    }
  }
});

it('preserves bends, handles reversed lanes and uses the common covered span', () => {
  const graph = buildSpikeGrid();
  const road = {
    ...graph.roads[0]!,
    centreline: [
      [0, 0],
      [50, 0],
      [50, 50],
    ] as Point[],
    laneIds: ['a', 'b'],
  };
  const lane = graph.lanes.find((lane) => lane.kind !== 'connector')!;
  const lanes = new Map<string, LaneGraph['lanes'][number]>([
    [
      'a',
      {
        ...lane,
        points: [
          [10, 2],
          [48, 40],
        ],
      },
    ],
    [
      'b',
      {
        ...lane,
        points: [
          [52, 35],
          [15, -2],
        ],
      },
    ],
  ]);
  expect(centreMarking(road, lanes)).toEqual([
    [15, 0],
    [50, 0],
    [50, 35],
  ]);
  expect(centreMarking(road, new Map())).toEqual([]);
  expect(
    centreMarking(
      {
        ...road,
        centreline: [
          [0, 0],
          [0, 0],
        ],
      },
      lanes,
    ),
  ).toEqual([]);
});

it('draws one signal per incoming road approach, choosing its through movement', () => {
  const graph = buildSpikeGrid();
  const approaches = signalApproaches(graph);
  const keys = approaches.map((index) => {
    const connector = graph.lanes[index]!;
    const incoming = graph.lanes.find((lane) => lane.successorIds.includes(connector.id))!;
    return `${connector.nodeId}:${incoming.roadId}`;
  });
  expect(approaches.length).toBeGreaterThan(0);
  expect(new Set(keys).size).toBe(approaches.length);
  expect(approaches.length).toBeLessThan(
    graph.lanes.filter((lane) => lane.kind === 'connector').length,
  );
  for (const index of approaches) {
    const lane = graph.lanes[index]!;
    expect(graph.nodes.find((node) => node.id === lane.nodeId)?.control).toBe('signal');
  }
});
