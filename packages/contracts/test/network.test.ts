import { describe, expect, it } from 'vitest';
import {
  RoadNetworkSchema,
  SaveFileSchema,
  type NetworkRoad,
  type RoadNetwork,
} from '../src/index';

const road = (id: string, from: string, to: string, extra: Partial<NetworkRoad> = {}) => ({
  id,
  class: 'collector' as const,
  speedLimitKmh: 50,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  ...extra,
});

/** A T-junction: an east–west main road with a two-way stop on the road from the south. */
function tJunction(): RoadNetwork {
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 },
    nodes: [
      { id: 'w', position: [0, 100], control: 'none' },
      { id: 'e', position: [200, 100], control: 'none' },
      { id: 's', position: [100, 200], control: 'none' },
      { id: 'm', position: [100, 100], control: 'stop', priorityRoadIds: ['west', 'east'] },
    ],
    roads: [
      road('west', 'w', 'm', {
        class: 'arterial',
        forward: [{}, { bayLengthM: 40, arrows: ['right'] }],
      }),
      road('east', 'm', 'e', { class: 'arterial', via: [[150, 95]] }),
      road('south', 's', 'm', { class: 'local', speedLimitKmh: 40, backward: [] }),
    ],
    zones: [
      {
        id: 'homes',
        landUse: 'residential',
        polygon: [
          [20, 120],
          [80, 120],
          [80, 180],
        ],
        population: 120,
        jobs: 0,
      },
    ],
  };
}

function issues(network: unknown): string[] {
  const result = RoadNetworkSchema.safeParse(network);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('RoadNetworkSchema', () => {
  it('accepts a T-junction with a two-way stop, a turn bay, a bend and a one-way road', () => {
    expect(issues(tJunction())).toEqual([]);
  });

  it('rejects roads to unknown nodes and roads that loop back to their own node', () => {
    const network = tJunction();
    network.roads.push(road('ghost', 'm', 'nowhere'), road('loop', 'w', 'w'));
    expect(issues(network)).toEqual([
      'Unknown node "nowhere"',
      'A road must join two different nodes',
    ]);
  });

  it('allows turn bays only on the outer lanes, and needs one full-length lane', () => {
    const network = tJunction();
    network.roads[1]!.forward = [{}, { bayLengthM: 30 }, {}];
    network.roads[2]!.forward = [{ bayLengthM: 30 }, { bayLengthM: 30 }];
    expect(issues(network)).toEqual([
      'Only the leftmost or rightmost of two or more lanes can be a turn bay',
      'At least one lane must run the full length of the road',
    ]);
  });

  it('rejects repeated arrows', () => {
    const network = tJunction();
    network.roads[0]!.backward = [{ arrows: ['left', 'left'] }];
    expect(issues(network)).toEqual(['Repeated arrow']);
  });

  it('keeps priority roads to two-way stops, and to roads that meet the node', () => {
    const network = tJunction();
    network.nodes[3]!.priorityRoadIds = ['west', 'nope'];
    network.nodes[0]!.priorityRoadIds = ['west'];
    expect(issues(network)).toEqual([
      'Only two-way stop nodes have priorityRoadIds',
      'Road "nope" doesn\'t meet node "m"',
    ]);
  });

  it('lets a signal omit its plan, but checks the roads a plan names', () => {
    const network = tJunction();
    network.nodes[3] = { id: 'm', position: [100, 100], control: 'signal' };
    expect(issues(network)).toEqual([]);
    network.nodes[3].signalPlan = {
      offsetS: 0,
      phases: [
        {
          green: [{ fromRoadId: 'west', movements: ['through', 'right'] }],
          greenS: 20,
          amberS: 3,
          allRedS: 2,
        },
        {
          green: [{ fromRoadId: 'elsewhere', movements: ['left'] }],
          greenS: 10,
          amberS: 3,
          allRedS: 2,
        },
      ],
    };
    expect(issues(network)).toEqual(['Road "elsewhere" doesn\'t meet node "m"']);
  });

  it('rejects signal greens that repeat or that no lane can use', () => {
    const network = tJunction();
    // "east" becomes one-way away from the junction, so none of its lanes arrive there.
    network.roads[1]!.backward = [];
    const phase = { greenS: 20, amberS: 3, allRedS: 2 };
    network.nodes[3] = {
      id: 'm',
      position: [100, 100],
      control: 'signal',
      signalPlan: {
        offsetS: 0,
        phases: [
          {
            green: [
              { fromRoadId: 'west', movements: ['through'] },
              { fromRoadId: 'west', movements: ['right', 'right'] },
            ],
            ...phase,
          },
          { green: [{ fromRoadId: 'east', movements: ['left'] }], ...phase },
        ],
      },
    };
    expect(issues(network)).toEqual([
      'Road "west" is listed twice in one phase',
      'Repeated movement',
      'No lanes of road "east" arrive at node "m"',
    ]);
  });

  it('keeps signal plans and roundabout radii on their own controls, and ids unique', () => {
    const network = tJunction();
    network.nodes[0]!.roundaboutRadiusM = 12;
    network.zones.push({ ...network.zones[0]! });
    expect(issues(network)).toEqual([
      'Duplicate id "homes"',
      'Only roundabout nodes have roundaboutRadiusM',
    ]);
  });
});

describe('save files', () => {
  it('may carry the edited road network', () => {
    const save = {
      version: 1,
      savedAt: '2026-10-25T12:00:00Z',
      scenario: {
        version: 1,
        id: 'test',
        titleKey: 'scenario.test.title',
        mode: 'casual',
        map: { kind: 'network', network: tJunction() },
        rulesPackId: 'ON-v1',
        seed: 1,
        demand: { kind: 'fixed_fleet', agents: 10 },
        startTimeS: 0,
        goals: [],
      },
      laneGraph: {
        version: 1,
        bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
        nodes: [],
        roads: [],
        lanes: [],
        zones: [],
      },
      network: tJunction(),
      moneySpent: 0,
    };
    expect(SaveFileSchema.safeParse(save).success).toBe(true);
    expect(
      SaveFileSchema.safeParse({ ...save, network: { ...tJunction(), roads: 'x' } }).success,
    ).toBe(false);
  });
});
