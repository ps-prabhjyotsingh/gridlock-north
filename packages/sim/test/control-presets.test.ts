import type { NetworkNode, NetworkRoad, RoadNetwork } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  LEADING_LEFT_PHASE,
  autoRoundaboutRadiusM,
  balancedSignalPlan,
  defaultPriorityRoadIds,
  favourMainRoadPlan,
  stopSignPreset,
  withLeadingLefts,
} from '../src/control-presets';
import { g1TownNetwork } from '../src/g1-town';
import { LaneGraphBuildError, buildLaneGraph } from '../src/network-graph';

const node = (id: string, x: number, y: number, extra: Partial<NetworkNode> = {}): NetworkNode => ({
  id,
  position: [x, y],
  control: 'none',
  ...extra,
});

const road = (
  id: string,
  from: string,
  to: string,
  extra: Partial<NetworkRoad> = {},
): NetworkRoad => ({
  id,
  class: 'local',
  speedLimitKmh: 40,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  ...extra,
});

/** A four-way junction `c`: an arterial running east–west, a collector north–south. */
function crossroads(control: NetworkNode['control'] = 'signal'): RoadNetwork {
  const arterial = { class: 'arterial', speedLimitKmh: 60 } as const;
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: 400, maxY: 400 },
    nodes: [
      node('c', 200, 200, { control }),
      node('w', 0, 200),
      node('e', 400, 200),
      node('n', 200, 0),
      node('s', 200, 400),
    ],
    roads: [
      road('west', 'w', 'c', arterial),
      road('east', 'c', 'e', arterial),
      road('north', 'n', 'c', { class: 'collector', speedLimitKmh: 50 }),
      road('south', 'c', 's', { class: 'collector', speedLimitKmh: 50 }),
    ],
    zones: [],
  };
}

const withNode = (network: RoadNetwork, id: string, extra: Partial<NetworkNode>): RoadNetwork => ({
  ...network,
  nodes: network.nodes.map((n) => (n.id === id ? { ...n, ...extra } : n)),
});

const graphNode = (network: RoadNetwork, id: string) =>
  buildLaneGraph(network).nodes.find((n) => n.id === id)!;

describe('the settings the lane graph fills in', () => {
  const town = g1TownNetwork();
  const nodesWith = (control: NetworkNode['control']) =>
    town.nodes.filter((n) => n.control === control);

  it('balancedSignalPlan is the plan a signal runs when it has none', () => {
    const signals = nodesWith('signal');
    expect(signals.length).toBeGreaterThan(0);
    const omitted = buildLaneGraph(town);
    for (const signal of signals) {
      const set = withNode(town, signal.id, { signalPlan: balancedSignalPlan(town, signal.id) });
      expect(graphNode(set, signal.id).signalPlan).toEqual(
        omitted.nodes.find((n) => n.id === signal.id)!.signalPlan,
      );
    }
  });

  it('defaultPriorityRoadIds are the roads a two-way stop lets keep going', () => {
    const stops = nodesWith('stop');
    expect(stops.length).toBeGreaterThan(0);
    const graph = buildLaneGraph(town);
    for (const stop of stops) {
      expect(defaultPriorityRoadIds(town, stop.id)).toEqual(
        graph.nodes.find((n) => n.id === stop.id)!.priorityRoadIds,
      );
    }
  });

  it('autoRoundaboutRadiusM is the radius a roundabout gets when it has none', () => {
    const [roundabout] = nodesWith('roundabout');
    const radius = autoRoundaboutRadiusM(town, roundabout!.id);
    const lanes = (network: RoadNetwork) =>
      buildLaneGraph(network).lanes.filter((lane) => lane.nodeId === roundabout!.id);
    expect(lanes(withNode(town, roundabout!.id, { roundaboutRadiusM: radius }))).toEqual(
      lanes(town),
    );
    expect(lanes(withNode(town, roundabout!.id, { roundaboutRadiusM: radius + 1 }))).not.toEqual(
      lanes(town),
    );
  });

  it('sizes a ring for wider roads and ignores a radius already set', () => {
    const plain = crossroads('roundabout');
    const wide = {
      ...plain,
      roads: plain.roads.map((r) => ({ ...r, forward: [{}, {}, {}], backward: [{}, {}, {}] })),
    };
    expect(autoRoundaboutRadiusM(plain, 'c')).toBe(12);
    expect(autoRoundaboutRadiusM(wide, 'c')).toBeGreaterThan(12);
    expect(autoRoundaboutRadiusM(withNode(plain, 'c', { roundaboutRadiusM: 30 }), 'c')).toBe(12);
  });

  it('refuses a node that does not exist', () => {
    expect(() => stopSignPreset(crossroads(), 'nowhere')).toThrow(/no node "nowhere"/);
  });
});

describe('stopSignPreset', () => {
  it('makes a two-way stop where a smaller road meets a bigger one', () => {
    expect(stopSignPreset(crossroads('none'), 'c')).toBe('stop');
    expect(defaultPriorityRoadIds(crossroads('none'), 'c')).toEqual(['west', 'east']);
  });

  it('never lets a one-way road leading away "keep going" (Codex, !53)', () => {
    // An outbound-only arterial and two inbound one-way locals: only the locals bring traffic.
    const t = (control: NetworkNode['control']): RoadNetwork => ({
      version: 1,
      bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
      nodes: [
        node('c', 0, 0, { control }),
        node('e', 200, 0),
        node('w', -200, 0),
        node('s', 0, 200),
      ],
      roads: [
        road('out', 'c', 'e', { class: 'arterial', speedLimitKmh: 60, backward: [] }),
        road('win', 'w', 'c', { backward: [] }),
        road('sin', 's', 'c', { backward: [] }),
      ],
      zones: [],
    });
    expect(defaultPriorityRoadIds(t('stop'), 'c').sort()).toEqual(['sin', 'win']);
    expect(graphNode(t('stop'), 'c').priorityRoadIds?.sort()).toEqual(['sin', 'win']);
    const plan = favourMainRoadPlan(t('signal'), 'c');
    const main = plan.phases.find((phase) => phase.greenS === 27)!;
    expect(main.green.every((green) => green.fromRoadId !== 'out')).toBe(true);
    expect(main.green.length).toBeGreaterThan(0);
  });

  it('makes an all-way stop where every road has one class', () => {
    const network = crossroads('none');
    const same = {
      ...network,
      roads: network.roads.map((r) => ({ ...r, class: 'local' as const })),
    };
    expect(stopSignPreset(same, 'c')).toBe('all_way_stop');
  });
});

describe('signal presets', () => {
  const network = crossroads();
  const greens = (plan: ReturnType<typeof balancedSignalPlan>) =>
    plan.phases.map((phase) => phase.green.map((green) => green.fromRoadId).sort());

  it('pairs roads facing each other in the balanced plan', () => {
    const plan = balancedSignalPlan(network, 'c');
    expect(greens(plan).sort()).toEqual([
      ['east', 'west'],
      ['north', 'south'],
    ]);
    expect(plan.phases.map((phase) => phase.greenS)).toEqual([20, 20]);
  });

  it('gives the main road twice the side road green in the same cycle', () => {
    const balanced = balancedSignalPlan(network, 'c');
    const plan = favourMainRoadPlan(network, 'c');
    const main = greens(plan).findIndex((roads) => roads.includes('west'));
    expect(plan.phases[main]!.greenS).toBe(27);
    expect(plan.phases[1 - main]!.greenS).toBe(13);
    const cycle = (p: typeof plan) =>
      p.phases.reduce((sum, phase) => sum + phase.greenS + phase.amberS + phase.allRedS, 0);
    expect(cycle(plan)).toBe(cycle(balanced));
    expect(graphNode(withNode(network, 'c', { signalPlan: plan }), 'c').signalPlan).toBeDefined();
  });

  it('splits three phases 2:1:1 where no roads face each other', () => {
    // A Y junction: roads 120° apart each get their own phase.
    const y: RoadNetwork = {
      version: 1,
      bounds: { minX: 0, minY: 0, maxX: 400, maxY: 400 },
      nodes: [node('c', 200, 200), node('a', 400, 200), node('b', 100, 373), node('d', 100, 27)],
      roads: [
        road('ra', 'a', 'c', { class: 'arterial', speedLimitKmh: 60 }),
        road('rb', 'b', 'c'),
        road('rd', 'd', 'c'),
      ],
      zones: [],
    };
    const plan = favourMainRoadPlan(y, 'c');
    expect(plan.phases).toHaveLength(3);
    const main = plan.phases.findIndex((phase) => phase.green[0]!.fromRoadId === 'ra');
    expect(plan.phases[main]!.greenS).toBe(30);
    expect(plan.phases.filter((phase) => phase.greenS === 15)).toHaveLength(2);
  });

  it('leads the main road green with both its lefts together', () => {
    const plan = withLeadingLefts(network, 'c');
    expect(plan.phases).toHaveLength(3);
    const main = plan.phases.findIndex((phase) =>
      phase.green.some((green) => green.fromRoadId === 'west' && green.movements.length === 3),
    );
    const leading = plan.phases[(main + 2) % 3]!;
    expect(leading).toMatchObject(LEADING_LEFT_PHASE);
    expect(leading.green).toHaveLength(2);
    expect(leading.green).toEqual(
      expect.arrayContaining([
        { fromRoadId: 'west', movements: ['left'] },
        { fromRoadId: 'east', movements: ['left'] },
      ]),
    );
    // The lane graph runs it: three phases, the lefts green in the first two.
    const signal = graphNode(withNode(network, 'c', { signalPlan: plan }), 'c').signalPlan!;
    expect(signal.phases).toHaveLength(3);
    const leftLanes = signal.phases[(main + 2) % 3]!.greenLaneIds;
    expect(leftLanes).toHaveLength(2);
    for (const lane of leftLanes) expect(signal.phases[main]!.greenLaneIds).toContain(lane);
  });

  it('adds lefts to the plan it is given, once', () => {
    const favoured = favourMainRoadPlan(network, 'c');
    const plan = withLeadingLefts(network, 'c', favoured);
    expect(plan.phases.map((phase) => phase.greenS).sort((a, b) => a - b)).toEqual([8, 13, 27]);
    expect(withLeadingLefts(network, 'c', plan)).toBe(plan);
  });

  it('leaves a plan alone when the main road lists no left turn', () => {
    const plan = balancedSignalPlan(network, 'c');
    const noLefts = {
      ...plan,
      phases: plan.phases.map((phase) => ({
        ...phase,
        green: phase.green.map((green) => ({ ...green, movements: ['through' as const] })),
      })),
    };
    expect(withLeadingLefts(network, 'c', noLefts)).toBe(noLefts);
  });

  it('refuses a signal that traffic reaches from one road only', () => {
    const network = crossroads();
    const oneIn = {
      ...network,
      nodes: network.nodes.filter((n) => n.id === 'c' || n.id === 'w' || n.id === 'e'),
      roads: [road('west', 'w', 'c'), road('east', 'c', 'e', { backward: [] })],
    };
    expect(() => balancedSignalPlan(oneIn, 'c')).toThrow(LaneGraphBuildError);
  });
});
