import { describe, expect, it } from 'vitest';
import {
  FromWorkerMessageSchema,
  ToWorkerMessageSchema,
  type Edit,
  type RoadNetwork,
} from '../src/index';

/** What the grid tool might send: two nodes, a road between them, and a stop sign. */
const gridBatch: Edit[] = [
  { op: 'addNode', node: { id: 'g1', position: [0, 0], control: 'none' } },
  { op: 'addNode', node: { id: 'g2', position: [180, 0], control: 'none' } },
  {
    op: 'addRoad',
    road: {
      id: 'g1-g2',
      class: 'local',
      speedLimitKmh: 40,
      fromNodeId: 'g1',
      toNodeId: 'g2',
      laneWidthM: 3.5,
      forward: [{}],
      backward: [{}],
    },
  },
  { op: 'setControl', nodeId: 'g2', control: 'all_way_stop' },
];

const network: RoadNetwork = {
  version: 1,
  bounds: { minX: -10, minY: -10, maxX: 190, maxY: 10 },
  nodes: [
    { id: 'g1', position: [0, 0], control: 'none' },
    { id: 'g2', position: [180, 0], control: 'all_way_stop' },
  ],
  roads: [
    {
      id: 'g1-g2',
      class: 'local',
      speedLimitKmh: 40,
      fromNodeId: 'g1',
      toNodeId: 'g2',
      laneWidthM: 3.5,
      forward: [{}],
      backward: [{}],
    },
  ],
  zones: [],
};

const emptyLaneGraph = {
  version: 1,
  bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
  nodes: [],
  roads: [],
  lanes: [],
  zones: [],
};

describe('edit commands', () => {
  it('accept a single edit or a batch, and quotes of the same', () => {
    for (const type of ['edit', 'quote'] as const) {
      expect(
        ToWorkerMessageSchema.safeParse({ type, requestId: 'r1', edits: gridBatch }).success,
      ).toBe(true);
    }
    const oneEdit = { type: 'edit', requestId: 'r2', edits: [{ op: 'removeRoad', roadId: 'x' }] };
    expect(ToWorkerMessageSchema.safeParse(oneEdit).success).toBe(true);
  });

  it('replace a whole lane list, and an empty backward list makes a road one-way', () => {
    const edits: Edit[] = [
      {
        op: 'setLanes',
        roadId: 'g1-g2',
        direction: 'forward',
        lanes: [{ arrows: ['left'], bayLengthM: 40 }, {}],
      },
      { op: 'setLanes', roadId: 'g1-g2', direction: 'backward', lanes: [] },
      { op: 'reverseRoad', roadId: 'g1-g2' },
      { op: 'updateRoad', roadId: 'g1-g2', speedLimitKmh: 50 },
      { op: 'reshapeRoad', roadId: 'g1-g2', via: [[90, 20]] },
    ];
    expect(ToWorkerMessageSchema.safeParse({ type: 'edit', requestId: 'r3', edits }).success).toBe(
      true,
    );
  });

  it('reject an empty batch, an unknown operation and a missing request id', () => {
    const bad = [
      { type: 'edit', requestId: 'r', edits: [] },
      { type: 'edit', requestId: 'r', edits: [{ op: 'paint', roadId: 'x' }] },
      { type: 'quote', edits: gridBatch },
      { type: 'edit', requestId: '', edits: gridBatch },
    ];
    for (const message of bad) expect(ToWorkerMessageSchema.safeParse(message).success).toBe(false);
  });
});

describe('edit answers', () => {
  it('describe an applied change with its undo and cost', () => {
    const changed = {
      type: 'mapChanged',
      requestId: 'r1',
      tick: 1200,
      network,
      laneGraph: emptyLaneGraph,
      inverse: [
        { op: 'setControl', nodeId: 'g2', control: 'none' },
        { op: 'removeRoad', roadId: 'g1-g2' },
        { op: 'removeNode', nodeId: 'g2' },
        { op: 'removeNode', nodeId: 'g1' },
      ],
      cost: 412_000,
      removedAgents: 0,
    };
    expect(FromWorkerMessageSchema.safeParse(changed).success).toBe(true);
    expect(FromWorkerMessageSchema.safeParse({ ...changed, inverse: [] }).success).toBe(false);
  });

  it('quote costs, including refunds, and explain refusals with a reason code', () => {
    expect(
      FromWorkerMessageSchema.safeParse({ type: 'quoted', requestId: 'q', cost: -15_000 }).success,
    ).toBe(true);
    const rejected = {
      type: 'editRejected',
      requestId: 'r',
      reason: 'node_in_use',
      editIndex: 3,
      detail: 'Roads g1-g2 still use node g2',
    };
    expect(FromWorkerMessageSchema.safeParse(rejected).success).toBe(true);
    for (const reason of ['invalid_lanes', 'invalid_control']) {
      expect(FromWorkerMessageSchema.safeParse({ ...rejected, reason }).success).toBe(true);
    }
    expect(FromWorkerMessageSchema.safeParse({ ...rejected, reason: 'nope' }).success).toBe(false);
  });

  it('let ready carry the editable network', () => {
    const ready = {
      type: 'ready',
      protocol: 1,
      scenarioId: 'town',
      laneGraph: emptyLaneGraph,
      network,
      tickHz: 10,
      agentCount: 0,
    };
    expect(FromWorkerMessageSchema.safeParse(ready).success).toBe(true);
  });
});
