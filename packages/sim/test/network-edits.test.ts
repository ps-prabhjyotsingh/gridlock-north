import type { Edit, NetworkNode, NetworkRoad, PriceTable, RoadNetwork } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { EditFailure, applyEdits } from '../src/network-edits';
import { ON_V1_PRICES, roundDollars } from '../src/pricing';

/** Round numbers so each rule's price is easy to check by hand. */
const prices: PriceTable = {
  id: 'ON-v1',
  version: '0.0.1',
  roadBedPerMetre: { local: 1, collector: 2, arterial: 3 },
  lanePerMetre: 10,
  controls: { stop: 100, all_way_stop: 200, signal: 300, roundabout: 400 },
  signalPlanChange: 50,
  refundShare: 0.5,
};

const node = (id: string, x: number, y: number, extra: Partial<NetworkNode> = {}): NetworkNode => ({
  id,
  position: [x, y],
  control: 'none',
  ...extra,
});

const road = (id: string, from: string, to: string, extra: Partial<NetworkRoad> = {}) =>
  ({
    id,
    class: 'local',
    speedLimitKmh: 40,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward: [{}],
    ...extra,
  }) satisfies NetworkRoad;

/** a(0,0) —ab— b(100,0), c(100,100) unconnected; ab is a 100 m two-lane local road. */
const base = (): RoadNetwork => ({
  version: 1,
  bounds: { minX: -50, minY: -50, maxX: 250, maxY: 250 },
  nodes: [node('a', 0, 0), node('b', 100, 0), node('c', 100, 100)],
  roads: [road('ab', 'a', 'b')],
  zones: [],
});

const cost = (edits: Edit[], network = base()) => applyEdits(network, edits, prices).cost;

/** Nodes and roads sorted by id: an undo may append a road back at the end. */
const sorted = (n: RoadNetwork) => ({
  ...n,
  nodes: [...n.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  roads: [...n.roads].sort((a, b) => a.id.localeCompare(b.id)),
});

function failure(edits: Edit[], network = base()): EditFailure {
  try {
    applyEdits(network, edits, prices);
  } catch (error) {
    if (error instanceof EditFailure) return error;
    throw error;
  }
  throw new Error('Expected the batch to fail');
}

describe('pricing (C5 rules)', () => {
  it('prices a road as its bed plus every lane, and refunds the share on removal', () => {
    // 100 m × (1 bed + 2 lanes × 10) = 2,100.
    expect(cost([{ op: 'addRoad', road: road('bc', 'b', 'c') }])).toBe(2100);
    expect(cost([{ op: 'removeRoad', roadId: 'ab' }])).toBe(-1050);
    // A one-way road has one lane less.
    expect(cost([{ op: 'addRoad', road: road('bc', 'b', 'c', { backward: [] }) }])).toBe(1100);
  });

  it('prices a split as its new junction only: the halves replace the road', () => {
    const split = (control: NetworkNode['control'], halves = road): Edit[] => [
      { op: 'removeRoad', roadId: 'ab' },
      { op: 'addNode', node: node('m', 50, 0, { control }) },
      { op: 'addRoad', road: halves('am', 'a', 'm') },
      { op: 'addRoad', road: halves('mb', 'm', 'b') },
    ];
    expect(cost(split('none'))).toBe(0);
    expect(cost(split('stop'))).toBe(100);
    // A bent road split at a bend point: the halves keep their part of the bend.
    const bent = base();
    bent.roads[0]!.via = [[50, 50]];
    expect(
      cost(
        [
          { op: 'removeRoad', roadId: 'ab' },
          { op: 'addNode', node: node('m', 50, 50) },
          { op: 'addRoad', road: road('am', 'a', 'm') },
          { op: 'addRoad', road: road('mb', 'm', 'b') },
        ],
        bent,
      ),
    ).toBe(0);
    // Halves of another class: the new bed in full, the old one refunded at the share.
    const collector = (id: string, from: string, to: string) =>
      road(id, from, to, { class: 'collector' });
    expect(cost(split('none', collector))).toBe(100 * 2 - 0.5 * 100 * 1);
  });

  it('nets the roads a batch adds and removes by bed class and lane-metres', () => {
    // Replacing ab (100 m) with bc (100 m) of the same kind nets to nothing.
    expect(
      cost([
        { op: 'removeRoad', roadId: 'ab' },
        { op: 'addRoad', road: road('bc', 'b', 'c') },
      ]),
    ).toBe(0);
    // A new 100 m street beside a split: the street in full, the split free.
    expect(
      cost([
        { op: 'removeRoad', roadId: 'ab' },
        { op: 'addNode', node: node('m', 50, 0) },
        { op: 'addRoad', road: road('am', 'a', 'm') },
        { op: 'addRoad', road: road('mb', 'm', 'b') },
        { op: 'addNode', node: node('n', 50, 100) },
        { op: 'addRoad', road: road('mn', 'm', 'n') },
      ]),
    ).toBe(2100);
  });

  it('prices lane changes by lane-metres; arrows alone are free', () => {
    const lanes = (forward: NetworkRoad['forward']): Edit[] => [
      { op: 'setLanes', roadId: 'ab', direction: 'forward', lanes: forward },
    ];
    expect(cost(lanes([{}, {}]))).toBe(1000);
    expect(cost(lanes([{ bayLengthM: 30, arrows: ['left'] }, {}]))).toBe(300);
    expect(cost(lanes([{ arrows: ['through'] }]))).toBe(0);
    const twoLanes = base();
    twoLanes.roads[0]!.forward = [{}, {}];
    expect(cost(lanes([{}]), twoLanes)).toBe(-500);
  });

  it('prices a class change as the new bed less the refund of the old one', () => {
    // 100 m × 2 − 0.5 × 100 m × 1 = 150; speed limits and widths are free.
    expect(cost([{ op: 'updateRoad', roadId: 'ab', class: 'collector' }])).toBe(150);
    expect(cost([{ op: 'updateRoad', roadId: 'ab', speedLimitKmh: 60, laneWidthM: 3 }])).toBe(0);
  });

  it('prices reshaping and moving by the change in length', () => {
    // Bending ab through (50, 50) makes it 141.42 m: 41.42 m × 21 = 869.85, rounded.
    expect(cost([{ op: 'reshapeRoad', roadId: 'ab', via: [[50, 50]] }])).toBe(870);
    // Moving b to (50, 0) shortens ab by 50 m: −0.5 × 50 × 21.
    expect(cost([{ op: 'moveNode', nodeId: 'b', position: [50, 0] }])).toBe(-525);
    expect(cost([{ op: 'reverseRoad', roadId: 'ab' }])).toBe(0);
  });

  it('prices controls: the new one less the refund of the old, and plan changes', () => {
    const control = (c: NetworkNode['control'], at = 'a'): Edit => ({
      op: 'setControl',
      nodeId: at,
      control: c,
    });
    expect(cost([control('signal')])).toBe(300);
    expect(cost([control('signal'), control('roundabout')])).toBe(300 + 400 - 150);
    expect(cost([control('stop'), control('stop')])).toBe(100);
    const plan = {
      offsetS: 0,
      phases: [0, 1].map(() => ({
        green: [{ fromRoadId: 'ab', movements: ['through' as const] }],
        greenS: 20,
        amberS: 3,
        allRedS: 2,
      })),
    };
    const twoRoads = base();
    twoRoads.roads.push(road('bc', 'b', 'c'));
    const retime: Edit = { op: 'setControl', nodeId: 'b', control: 'signal', signalPlan: plan };
    expect(cost([control('signal', 'b'), retime], twoRoads)).toBe(300 + 50);
    expect(cost([retime, structuredClone(retime)], twoRoads)).toBe(300);
  });

  it('charges a new node for its control and refunds it on removal', () => {
    expect(cost([{ op: 'addNode', node: node('d', 0, 100, { control: 'stop' }) }])).toBe(100);
    expect(
      cost([
        { op: 'setControl', nodeId: 'c', control: 'stop' },
        { op: 'removeNode', nodeId: 'c' },
      ]),
    ).toBe(50);
  });

  it("reproduces the ON-v1 table's worked examples (A14)", () => {
    const priced = (edits: Edit[], network: RoadNetwork) =>
      applyEdits(network, edits, ON_V1_PRICES).cost;
    const street: RoadNetwork = {
      ...base(),
      nodes: [node('a', 0, 0), node('b', 200, 0), node('c', 200, 300)],
      roads: [],
    };
    expect(priced([{ op: 'addRoad', road: road('ab', 'a', 'b') }], street)).toBe(880_000);
    const collector: RoadNetwork = {
      ...street,
      roads: [road('bc', 'b', 'c', { class: 'collector' })],
    };
    const lanes: Edit = { op: 'setLanes', roadId: 'bc', direction: 'forward', lanes: [{}, {}] };
    expect(priced([lanes], collector)).toBe(210_000);
    const stop = { ...street, nodes: [node('a', 0, 0, { control: 'stop' })] };
    expect(priced([{ op: 'setControl', nodeId: 'a', control: 'signal' }], stop)).toBe(299_500);
    const signal = { ...street, nodes: [node('a', 0, 0, { control: 'signal' })] };
    expect(priced([{ op: 'setControl', nodeId: 'a', control: 'roundabout' }], signal)).toBe(
      1_425_000,
    );
  });

  it('rounds a total to the nearest dollar with halves away from zero', () => {
    expect([roundDollars(12.5), roundDollars(-12.5), roundDollars(-12.4)]).toEqual([13, -13, -12]);
  });
});

describe('checks', () => {
  it('names the reason and the edit that failed', () => {
    const cases: [Edit[], string, number][] = [
      [
        [
          { op: 'moveNode', nodeId: 'a', position: [1, 1] },
          { op: 'removeRoad', roadId: 'x' },
        ],
        'unknown_id',
        1,
      ],
      [[{ op: 'addNode', node: node('a', 5, 5) }], 'duplicate_id', 0],
      [[{ op: 'addRoad', road: road('ab', 'b', 'c') }], 'duplicate_id', 0],
      [[{ op: 'removeNode', nodeId: 'a' }], 'node_in_use', 0],
      [[{ op: 'addRoad', road: road('cc', 'c', 'c') }], 'invalid_network', 0],
      [
        [
          {
            op: 'setLanes',
            roadId: 'ab',
            direction: 'forward',
            lanes: [{}, { bayLengthM: 10 }, {}],
          },
        ],
        'invalid_lanes',
        0,
      ],
      [[{ op: 'setLanes', roadId: 'ab', direction: 'forward', lanes: [] }], 'invalid_lanes', 0],
      [
        [
          { op: 'moveNode', nodeId: 'c', position: [100, 90] },
          { op: 'setControl', nodeId: 'b', control: 'stop', priorityRoadIds: ['nope'] },
        ],
        'invalid_control',
        1,
      ],
    ];
    for (const [edits, reason, editIndex] of cases) {
      expect(failure(edits)).toMatchObject({ reason, editIndex });
    }
  });

  it('refuses a road that crosses another without a junction, but not an overpass already on the map', () => {
    // A road from (50, -40) to (50, 40) crosses ab at (50, 0) with no node there.
    const crosses: Edit[] = [
      { op: 'addNode', node: node('n', 50, -40) },
      { op: 'addNode', node: node('s', 50, 40) },
      { op: 'addRoad', road: road('ns', 'n', 's') },
    ];
    expect(failure(crosses)).toMatchObject({ reason: 'invalid_network', editIndex: 2 });
    // With a junction where they meet, it builds.
    const joined: Edit[] = [
      { op: 'removeRoad', roadId: 'ab' },
      { op: 'addNode', node: node('m', 50, 0) },
      { op: 'addRoad', road: road('am', 'a', 'm') },
      { op: 'addRoad', road: road('mb', 'm', 'b') },
      ...crosses.slice(0, 2),
      { op: 'addRoad', road: road('nm', 'n', 'm') },
      { op: 'addRoad', road: road('ms', 'm', 's') },
    ];
    expect(() => applyEdits(base(), joined, prices)).not.toThrow();
    // A second road between the same two nodes lies on top of ab (Codex's review of !49),
    // and so does one along part of it.
    expect(
      failure([{ op: 'addRoad', road: road('ab2', 'a', 'b', { class: 'collector' }) }]),
    ).toMatchObject({ reason: 'invalid_network', editIndex: 0 });
    expect(
      failure([
        { op: 'addNode', node: node('p', 30, 0) },
        { op: 'addNode', node: node('q', 150, 0) },
        { op: 'addRoad', road: road('pq', 'p', 'q') },
      ]),
    ).toMatchObject({ reason: 'invalid_network', editIndex: 2 });
    // A map that already has the crossing (an overpass, say) still takes edits elsewhere.
    const overpass = base();
    overpass.nodes.push(node('n', 50, -40), node('s', 50, 40));
    overpass.roads.push(road('ns', 'n', 's'));
    expect(() =>
      applyEdits(overpass, [{ op: 'addRoad', road: road('bc', 'b', 'c') }], prices),
    ).not.toThrow();
  });

  it('leaves the network it was given untouched', () => {
    const network = base();
    const before = structuredClone(network);
    applyEdits(network, [{ op: 'removeRoad', roadId: 'ab' }], prices);
    failure(
      [
        { op: 'removeRoad', roadId: 'ab' },
        { op: 'removeNode', nodeId: 'zz' },
      ],
      network,
    );
    expect(network).toEqual(before);
  });
});

describe('undo', () => {
  const batches: [string, Edit[]][] = [
    [
      'the grid tool',
      [
        { op: 'addNode', node: node('g1', 0, 200) },
        { op: 'addNode', node: node('g2', 200, 200, { control: 'all_way_stop' }) },
        { op: 'addRoad', road: road('g', 'g1', 'g2') },
        { op: 'addRoad', road: road('cg', 'c', 'g2') },
      ],
    ],
    [
      'a road split',
      [
        { op: 'removeRoad', roadId: 'ab' },
        { op: 'addNode', node: node('m', 50, 0) },
        { op: 'addRoad', road: road('am', 'a', 'm') },
        { op: 'addRoad', road: road('mb', 'm', 'b') },
      ],
    ],
    [
      'road changes',
      [
        { op: 'reshapeRoad', roadId: 'ab', via: [[50, 20]] },
        { op: 'updateRoad', roadId: 'ab', class: 'arterial', speedLimitKmh: 60 },
        { op: 'setLanes', roadId: 'ab', direction: 'backward', lanes: [] },
        { op: 'reverseRoad', roadId: 'ab' },
        { op: 'moveNode', nodeId: 'b', position: [120, 10] },
        { op: 'setControl', nodeId: 'b', control: 'roundabout', roundaboutRadiusM: 15 },
      ],
    ],
  ];

  for (const [name, edits] of batches) {
    it(`restores the network after ${name}`, () => {
      const start = base();
      const done = applyEdits(start, edits, prices);
      const undone = applyEdits(done.network, done.inverse, prices);
      expect(sorted(undone.network)).toEqual(sorted(start));
      // Undoing prices like any edit: removals refund only the share. A split
      // (with an uncontrolled junction) costs nothing either way.
      if (name === 'a road split') expect([done.cost, undone.cost]).toEqual([0, 0]);
      else expect(undone.cost).not.toBe(-done.cost);
    });
  }
});

describe('controls that name an edited road', () => {
  /** A T at b: ab from the west, bc to the south, bd to the east; b is a signal. */
  const tee = (): RoadNetwork => {
    const network = base();
    network.nodes.push(node('d', 200, 0));
    network.roads.push(road('bc', 'b', 'c'), road('bd', 'b', 'd'));
    network.nodes[1] = node('b', 100, 0, {
      control: 'signal',
      signalPlan: {
        offsetS: 0,
        phases: [
          {
            green: [{ fromRoadId: 'ab', movements: ['through'] }],
            greenS: 20,
            amberS: 3,
            allRedS: 2,
          },
          { green: [{ fromRoadId: 'bc', movements: ['left'] }], greenS: 20, amberS: 3, allRedS: 2 },
          {
            green: [{ fromRoadId: 'bd', movements: ['through'] }],
            greenS: 20,
            amberS: 3,
            allRedS: 2,
          },
        ],
      },
    });
    return network;
  };

  it('drops greens for a removed road, and undo puts them back', () => {
    const start = tee();
    const done = applyEdits(start, [{ op: 'removeRoad', roadId: 'bc' }], prices);
    const b = done.network.nodes.find((n) => n.id === 'b')!;
    expect(b.signalPlan?.phases.map((p) => p.green[0]!.fromRoadId)).toEqual(['ab', 'bd']);
    const undone = applyEdits(done.network, done.inverse, prices);
    expect(sorted(undone.network)).toEqual(sorted(start));
  });

  it('drops a plan left with one phase, and priority roads that no longer meet', () => {
    const start = tee();
    start.nodes[0] = node('a', 0, 0, { control: 'stop', priorityRoadIds: ['ab'] });
    const done = applyEdits(
      start,
      [
        { op: 'removeRoad', roadId: 'bc' },
        { op: 'setLanes', roadId: 'bd', direction: 'backward', lanes: [] },
        { op: 'removeRoad', roadId: 'ab' },
      ],
      prices,
    );
    const [a, b] = done.network.nodes;
    expect(a).toEqual(node('a', 0, 0, { control: 'stop' }));
    expect(b).toEqual(node('b', 100, 0, { control: 'signal' }));
    expect(sorted(applyEdits(done.network, done.inverse, prices).network)).toEqual(sorted(start));
  });
});
