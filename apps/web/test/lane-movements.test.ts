import type { NetworkLane, NetworkRoad, RoadNetwork } from '@gridlock/contracts';
import { buildLaneGraph } from '@gridlock/sim';
import { expect, it } from 'vitest';
import { addLane, addTurnLane } from '../src/editor/lanes';
import { laneMovements } from '../src/rendering/map';

/** Eastbound into junction c from the west, with arms north and south and, unless a T, east. */
function junction(westLanes: NetworkLane[], t = false): RoadNetwork {
  const road = (id: string, to: string, forward: NetworkLane[] = [{}]): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: to,
    toNodeId: 'c',
    laneWidthM: 3.5,
    forward,
    backward: [{}],
  });
  const node = (id: string, x: number, y: number) => ({
    id,
    position: [x, y] as [number, number],
    control: 'none' as const,
  });
  return {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [
      node('c', 0, 0),
      node('w', -200, 0),
      node('n', 0, -200),
      node('s', 0, 200),
      ...(t ? [] : [node('e', 200, 0)]),
    ],
    roads: [
      road('rw', 'w', westLanes),
      road('rn', 'n'),
      road('rs', 's'),
      ...(t ? [] : [road('re', 'e')]),
    ],
    zones: [],
  };
}

/** The arrows drawn on each eastbound lane into c, from the left. */
function arrows(network: RoadNetwork): string[][] {
  const graph = buildLaneGraph(network);
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const road = graph.roads.find((r) => r.id === 'rw')!;
  return road.laneIds
    .map((id) => lanes.get(id)!)
    .filter((lane) => lane.points.at(-1)![0] > -50)
    .map((lane) => laneMovements(lane, lanes));
}

it('gives a new left bay the left turn and the lane beside it through and right', () => {
  expect(arrows(junction([{}]))).toEqual([['left', 'through', 'right']]);
  expect(arrows(junction(addTurnLane([{}], 'left')))).toEqual([['left'], ['through', 'right']]);
  expect(arrows(junction(addTurnLane([{}], 'right')))).toEqual([['left', 'through'], ['right']]);
});

it('draws a turn, not a dead "through", on a middle lane added at a T', () => {
  expect(arrows(junction(addLane(addLane([{}])), true))).toEqual([['left'], ['left'], ['right']]);
});
