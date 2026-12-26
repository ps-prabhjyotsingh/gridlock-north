import { describe, expect, it } from 'vitest';
import {
  AGENT_FRAME_STRIDE,
  AgentFlag,
  FrameEventSchema,
  LaneCongestion,
  LaneGraphSchema,
  ScenarioSchema,
  ToWorkerMessageSchema,
  contractJsonSchemas,
  type LaneGraph,
  type Scenario,
} from '../src/index';

function twoNodeGraph(): LaneGraph {
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: 200, maxY: 20 },
    nodes: [
      { id: 'a', position: [0, 10], control: 'none' },
      { id: 'b', position: [200, 10], control: 'none' },
    ],
    roads: [
      {
        id: 'r1',
        class: 'local',
        oneWay: false,
        speedLimitKmh: 50,
        fromNodeId: 'a',
        toNodeId: 'b',
        centreline: [
          [0, 10],
          [200, 10],
        ],
        laneIds: ['east', 'west'],
      },
    ],
    lanes: [
      {
        id: 'east',
        kind: 'driving',
        roadId: 'r1',
        points: [
          [0, 11.75],
          [200, 11.75],
        ],
        widthM: 3.5,
        speedLimitKmh: 50,
        successorIds: ['west'],
      },
      {
        id: 'west',
        kind: 'driving',
        roadId: 'r1',
        points: [
          [200, 8.25],
          [0, 8.25],
        ],
        widthM: 3.5,
        speedLimitKmh: 50,
        successorIds: ['east'],
      },
    ],
    zones: [],
  };
}

function scenario(map: Scenario['map']): Scenario {
  return {
    version: 1,
    id: 'test',
    titleKey: 'scenario.test.title',
    mode: 'casual',
    map,
    rulesPackId: 'ON-v1',
    seed: 7,
    demand: { kind: 'fixed_fleet', agents: 10 },
    startTimeS: 8 * 3600,
    goals: [],
  };
}

describe('LaneGraphSchema', () => {
  it('accepts a valid graph', () => {
    expect(LaneGraphSchema.safeParse(twoNodeGraph()).success).toBe(true);
  });

  it('takes priority roads on two-way stops only, naming roads that meet the node', () => {
    const graph = twoNodeGraph();
    graph.nodes[0] = { ...graph.nodes[0]!, control: 'stop', priorityRoadIds: ['r1'] };
    expect(LaneGraphSchema.safeParse(graph).success).toBe(true);
    const paths = (g: LaneGraph) =>
      LaneGraphSchema.safeParse(g).error?.issues.map((issue) => issue.path.join('.'));
    const copy = (g: LaneGraph): LaneGraph => JSON.parse(JSON.stringify(g)) as LaneGraph;
    const signal = copy(graph);
    signal.nodes[0]!.control = 'all_way_stop';
    expect(paths(signal)).toEqual(['nodes.0.priorityRoadIds']);
    const unknown = copy(graph);
    unknown.nodes[0]!.priorityRoadIds = ['r1', 'r9', 'r1'];
    expect(paths(unknown)).toEqual(['nodes.0.priorityRoadIds.1', 'nodes.0.priorityRoadIds.2']);
  });

  it('rejects an unknown successor lane', () => {
    const graph = twoNodeGraph();
    graph.lanes[0]!.successorIds = ['nowhere'];
    const result = LaneGraphSchema.safeParse(graph);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['lanes', 0, 'successorIds', 0]);
  });

  it('rejects duplicate ids', () => {
    const graph = twoNodeGraph();
    graph.lanes[1]!.id = 'east';
    expect(LaneGraphSchema.safeParse(graph).success).toBe(false);
  });

  it('requires a signal plan on signal nodes', () => {
    const graph = twoNodeGraph();
    graph.nodes[0]!.control = 'signal';
    const result = LaneGraphSchema.safeParse(graph);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('signalPlan');
  });

  it('only allows connectors at the same node as signal green lanes', () => {
    const graph = twoNodeGraph();
    graph.nodes[0]!.control = 'signal';
    graph.nodes[0]!.signalPlan = {
      offsetS: 0,
      phases: [
        { greenLaneIds: ['east'], greenS: 20, amberS: 3, allRedS: 2 },
        { greenLaneIds: ['west'], greenS: 20, amberS: 3, allRedS: 2 },
      ],
    };
    expect(LaneGraphSchema.safeParse(graph).success).toBe(false);
  });
});

describe('ScenarioSchema', () => {
  it('accepts every map source kind', () => {
    const maps: Scenario['map'][] = [
      { kind: 'inline', laneGraph: twoNodeGraph() },
      { kind: 'spike-grid', params: { columns: 8, rows: 8, blockLengthM: 180 } },
      { kind: 'curated', mapId: 'toronto-yonge-eglinton' },
      {
        kind: 'network',
        network: {
          version: 1,
          bounds: { minX: 0, minY: 0, maxX: 200, maxY: 20 },
          nodes: [
            { id: 'a', position: [0, 10], control: 'none' },
            { id: 'b', position: [200, 10], control: 'none' },
          ],
          roads: [
            {
              id: 'r1',
              class: 'local',
              speedLimitKmh: 40,
              fromNodeId: 'a',
              toNodeId: 'b',
              laneWidthM: 3.5,
              forward: [{}],
              backward: [{}],
            },
          ],
          zones: [],
        },
      },
    ];
    for (const map of maps) {
      expect(ScenarioSchema.safeParse(scenario(map)).success).toBe(true);
    }
  });

  it('rejects a seed outside 32 bits', () => {
    const s = scenario({ kind: 'curated', mapId: 'x' });
    expect(ScenarioSchema.safeParse({ ...s, seed: 2 ** 32 }).success).toBe(false);
  });
});

describe('worker protocol', () => {
  it('parses commands by type', () => {
    expect(ToWorkerMessageSchema.parse({ type: 'setSpeed', speed: 4 })).toEqual({
      type: 'setSpeed',
      speed: 4,
    });
    expect(ToWorkerMessageSchema.safeParse({ type: 'setSpeed', speed: 3 }).success).toBe(false);
    expect(ToWorkerMessageSchema.safeParse({ type: 'launch' }).success).toBe(false);
  });

  it('accepts a frame with transferable buffers', () => {
    const frame = {
      type: 'frame',
      tick: 1,
      simTimeS: 0.1,
      agentCount: 2,
      agents: new Float32Array(2 * AGENT_FRAME_STRIDE).buffer,
      laneSignals: new Uint8Array(4).buffer,
    };
    expect(FrameEventSchema.safeParse(frame).success).toBe(true);
  });

  it('accepts per-lane congestion bytes, and only as a buffer', () => {
    const laneCongestion = Uint8Array.of(
      LaneCongestion.stopped,
      42,
      LaneCongestion.freeFlow,
      LaneCongestion.noTraffic,
    );
    const frame = {
      type: 'frame',
      tick: 1,
      simTimeS: 0.1,
      agentCount: 0,
      agents: new ArrayBuffer(0),
      laneSignals: new Uint8Array(4).buffer,
    };
    const withBytes = { ...frame, laneCongestion: laneCongestion.buffer };
    expect(FrameEventSchema.safeParse(withBytes).success).toBe(true);
    const asArray = { ...frame, laneCongestion: [0, 42, 100, 255] };
    expect(FrameEventSchema.safeParse(asArray).success).toBe(false);
  });

  it('gives every agent flag its own bit, exact in a Float32 frame field', () => {
    const bits = Object.values(AgentFlag);
    expect(bits.every((bit) => Number.isInteger(Math.log2(bit)))).toBe(true);
    expect(new Set(bits).size).toBe(bits.length);
    const all = bits.reduce((sum, bit) => sum | bit, 0);
    expect(Math.fround(all)).toBe(all);
  });
});

describe('contractJsonSchemas', () => {
  it('exports an object schema for every contract', () => {
    const schemas = contractJsonSchemas();
    expect(Object.keys(schemas).sort()).toEqual([
      'AnalyticsEvent',
      'FromWorkerMessage',
      'LaneGraph',
      'PriceTable',
      'RealMap',
      'RoadNetwork',
      'RulesPack',
      'SaveFile',
      'Scenario',
      'ToWorkerMessage',
    ]);
    expect((schemas.LaneGraph as { type?: string }).type).toBe('object');
  });
});
