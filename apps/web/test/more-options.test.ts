import { buildLaneGraph, g1TownNetwork } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import { moreActions, planAction } from '../src/editor/more-options';
import { roadPoints, type EditorMap } from '../src/editor/selection';
import { tooltipText } from '../src/editor/tooltip';

const network = g1TownNetwork();
const map: EditorMap = { network, graph: buildLaneGraph(network) };
const signal = network.nodes.find((n) => n.control === 'signal')!;
const stop = network.nodes.find((n) => n.control === 'stop')!;
const corner = network.nodes.find(
  (n) => network.roads.filter((r) => r.fromNodeId === n.id || r.toNodeId === n.id).length === 2,
)!;
const road = network.roads.find((r) => r.class === 'collector' && r.backward.length > 0)!;
const middle = (() => {
  const [a, b] = [roadPoints(map, road.id)[0]!, roadPoints(map, road.id).at(-1)!];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number];
})();

describe('more options (B15, decision 69)', () => {
  it('offers road actions on a road or lane, and junction controls on a junction', () => {
    expect(moreActions(map, { kind: 'road', id: road.id })).toEqual([
      'removeRoad',
      'addLane',
      'leftBay',
      'rightBay',
      'details',
    ]);
    const lane = map.graph.lanes.find((l) => l.roadId === road.id)!;
    expect(moreActions(map, { kind: 'lane', id: lane.id })[0]).toBe('removeRoad');
    expect(moreActions(map, { kind: 'node', id: stop.id })).toEqual([
      'stop',
      'signal',
      'roundabout',
      'details',
    ]);
    expect(moreActions(map, { kind: 'node', id: signal.id })).toContain('timings');
    // A corner where two roads meet isn't a junction to control.
    expect(moreActions(map, { kind: 'node', id: corner.id })).toEqual(['details']);
  });

  it('opens the tool on the item and proposes the same edits the tool would', () => {
    const item = { kind: 'road', id: road.id, tap: middle } as const;
    const lane = planAction(map, item, 'addLane')!;
    expect(lane.tool).toBe('lanes');
    expect(lane.selection).toEqual(item);
    expect(lane.proposal?.valid).toBe(true);
    const added = lane.proposal!.edits.find(
      (edit) => edit.op === 'setLanes' && edit.lanes.length === 2,
    );
    expect(added).toBeDefined();
    const bay = planAction(map, item, 'leftBay')!.proposal!.edits;
    expect(
      bay.some(
        (edit) =>
          edit.op === 'setLanes' &&
          edit.lanes[0]?.bayLengthM === 30 &&
          edit.lanes[0].arrows?.[0] === 'left',
      ),
    ).toBe(true);
    expect(planAction(map, item, 'removeRoad')).toEqual({
      tool: null,
      selection: item,
      remove: true,
    });
    // Details only selects: no removal started (Codex, !66).
    expect(planAction(map, item, 'details')).toEqual({ tool: null, selection: item });

    const node = { kind: 'node', id: stop.id } as const;
    expect(planAction(map, node, 'roundabout')).toEqual({
      tool: 'intersections',
      selection: node,
      proposal: {
        edits: [{ op: 'setControl', nodeId: stop.id, control: 'roundabout' }],
        valid: true,
      },
    });
    expect(planAction(map, { kind: 'node', id: signal.id }, 'timings')).toEqual({
      tool: 'signals',
      selection: { kind: 'node', id: signal.id },
    });
  });
});

describe('hover tooltip (B15, decision 70)', () => {
  it('names a road’s kind, speed and lanes, or a junction’s control', () => {
    expect(tooltipText(map, { kind: 'road', id: road.id })).toBe('Main road, 50 km/h, 2 lanes');
    expect(tooltipText(map, { kind: 'node', id: signal.id })).toBe('Traffic lights');
    expect(tooltipText(map, { kind: 'road', id: 'nowhere' })).toBeNull();
  });
});
