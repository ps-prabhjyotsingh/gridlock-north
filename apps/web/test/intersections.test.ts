import { expect, it } from 'vitest';
import type { RoadNetwork } from '@gridlock/contracts';
import { autoRoundaboutRadiusM, defaultPriorityRoadIds, g1TownNetwork } from '@gridlock/sim';
import { controlBatch, presetBatch, sizeOfRadius } from '../src/editor/intersection-edits';
import { arrivingRoads, isJunction, junctionRoads, keptGoing } from '../src/editor/intersections';

const network = g1TownNetwork();
const junction = network.nodes.find((node) => node.control === 'signal')!.id;

it('requires an existing node with at least three roads', () => {
  const incident = junctionRoads(network, junction);
  expect(isJunction(network, junction)).toBe(true);
  expect(isJunction(network, 'missing')).toBe(false);
  for (const count of [0, 1, 2]) {
    const small = { ...network, roads: incident.slice(0, count) };
    expect(isJunction(small, junction)).toBe(false);
    expect(controlBatch(small, junction, 'signal')).toEqual([]);
  }
  expect(isJunction({ ...network, roads: incident.slice(0, 3) }, junction)).toBe(true);
});

it('chooses all-way stops for equal classes and two-way stops for mixed classes', () => {
  for (const node of network.nodes.filter((node) => isJunction(network, node.id))) {
    const classes = new Set(junctionRoads(network, node.id).map((road) => road.class));
    expect(presetBatch(network, node.id, 'stop')).toEqual([
      {
        op: 'setControl',
        nodeId: node.id,
        control: classes.size === 1 ? 'all_way_stop' : 'stop',
      },
    ]);
  }
});

it('leaves traffic light plans and preset roundabout radius to the worker', () => {
  for (const control of ['signal', 'roundabout'] as const)
    expect(presetBatch(network, junction, control)).toEqual([
      { op: 'setControl', nodeId: junction, control },
    ]);
});

it('sends priority roads only for two-way stops and copies the chosen list', () => {
  const ids = junctionRoads(network, junction)
    .slice(0, 2)
    .map((road) => road.id);
  const batch = controlBatch(network, junction, 'stop', ids);
  expect(batch).toEqual([
    { op: 'setControl', nodeId: junction, control: 'stop', priorityRoadIds: ids },
  ]);
  ids.pop();
  expect(batch[0]).toHaveProperty('priorityRoadIds.length', 2);
  for (const control of ['none', 'all_way_stop', 'signal'] as const)
    expect(controlBatch(network, junction, control, ids, 'large')).toEqual([
      { op: 'setControl', nodeId: junction, control },
    ]);
});

it('builds small, automatic and capped large roundabouts without stop settings', () => {
  for (const laneWidthM of [3.5, 10]) {
    const wide = { ...network, roads: network.roads.map((road) => ({ ...road, laneWidthM })) };
    const automatic = autoRoundaboutRadiusM(wide, junction);
    for (const [size, radius] of [
      ['small', 12],
      ['standard', undefined],
      ['large', Math.min(40, automatic + 8)],
    ] as const)
      expect(controlBatch(wide, junction, 'roundabout', ['unused'], size)).toEqual([
        {
          op: 'setControl',
          nodeId: junction,
          control: 'roundabout',
          ...(radius === undefined ? {} : { roundaboutRadiusM: radius }),
        },
      ]);
  }
});

it('reads the size back from the radius each size sends', () => {
  for (const size of ['small', 'standard', 'large'] as const) {
    const [edit] = controlBatch(network, junction, 'roundabout', undefined, size);
    expect(edit?.op === 'setControl' && sizeOfRadius(edit.roundaboutRadiusM)).toBe(size);
  }
});

it('offers and keeps only roads traffic arrives on at a two-way stop (Codex, !55)', () => {
  // An outbound-only arterial and two inbound one-way locals.
  const road = (id: string, from: string, to: string, arterial = false) => ({
    id,
    class: arterial ? ('arterial' as const) : ('local' as const),
    speedLimitKmh: arterial ? 60 : 40,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward: [],
  });
  const node = (id: string, x: number, y: number) => ({
    id,
    position: [x, y] as [number, number],
    control: 'stop' as const,
  });
  const t: RoadNetwork = {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [node('c', 0, 0), node('e', 200, 0), node('w', -200, 0), node('s', 0, 200)],
    roads: [road('out', 'c', 'e', true), road('win', 'w', 'c'), road('sin', 's', 'c')],
    zones: [],
  };
  expect(arrivingRoads(t, 'c').map((r) => r.id)).toEqual(['win', 'sin']);
  expect(keptGoing(t, 'c', ['out', 'win'])).toEqual(['win']);
  expect(keptGoing(t, 'c', defaultPriorityRoadIds(t, 'c')).sort()).toEqual(['sin', 'win']);
});
