import type {
  FixedFleetDemand,
  LaneArrow,
  LaneGraph,
  NetworkNode,
  NetworkRoad,
  NetworkSignalPhase,
  Point,
  RoadNetwork,
  Scenario,
  SpikeGridParams,
} from '@gridlock/contracts';
import { ON_V1, defaultLimitKmh } from '@gridlock/rules';
import { buildLaneGraph } from './network-graph';

export const SPIKE_GRID_DEFAULTS: SpikeGridParams = { columns: 8, rows: 8, blockLengthM: 180 };
/**
 * The demo fleet. Cars never leave this grid. Routed to random destinations
 * (A10), they crowd its middle: over 90 minutes, 700 cars locked up on 4 of
 * 5 seeds and 500 on none (decided 2026-10-29). The benchmark and the golden
 * replay still run 1,000.
 */
export const SPIKE_DEFAULT_AGENTS = 500;
export const SPIKE_DEFAULT_SEED = 42;

const MARGIN_M = 60;
const LANE_WIDTH_M = 3.5;
const ROAD_SPEED_KMH = defaultLimitKmh(ON_V1, 'collector');
const SIGNAL_TIMING = { greenS: 20, amberS: 3, allRedS: 2 } as const;
/** Neighbouring signals start their cycles this many seconds apart. */
const SIGNAL_OFFSET_STEP_S = 5;
const ALL_MOVEMENTS: LaneArrow[] = ['left', 'through', 'right'];

/**
 * The M0 spike map as an editable road network: `rows` × `columns` nodes
 * joined by two-way, one-lane-each-way roads. Nodes with three or four roads
 * get fixed-time two-phase signals (north–south, then east–west), offset in a
 * diagonal wave; corners are uncontrolled.
 */
export function spikeGridNetwork(params: SpikeGridParams = SPIKE_GRID_DEFAULTS): RoadNetwork {
  const { columns, rows, blockLengthM } = params;
  const nodeId = (r: number, c: number): string => `n${r}_${c}`;
  const position = (r: number, c: number): Point => [
    MARGIN_M + c * blockLengthM,
    MARGIN_M + r * blockLengthM,
  ];

  const roads: NetworkRoad[] = [];
  const northSouth = new Map<string, string[]>();
  const eastWest = new Map<string, string[]>();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      northSouth.set(nodeId(r, c), []);
      eastWest.set(nodeId(r, c), []);
    }
  }
  const addRoad = (from: string, to: string, along: Map<string, string[]>): void => {
    const id = `r${roads.length}`;
    roads.push({
      id,
      class: 'collector',
      speedLimitKmh: ROAD_SPEED_KMH,
      fromNodeId: from,
      toNodeId: to,
      laneWidthM: LANE_WIDTH_M,
      forward: [{}],
      backward: [{}],
    });
    along.get(from)!.push(id);
    along.get(to)!.push(id);
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      if (c + 1 < columns) addRoad(nodeId(r, c), nodeId(r, c + 1), eastWest);
      if (r + 1 < rows) addRoad(nodeId(r, c), nodeId(r + 1, c), northSouth);
    }
  }

  const phase = (roadIds: readonly string[]): NetworkSignalPhase => ({
    green: roadIds.map((fromRoadId) => ({ fromRoadId, movements: ALL_MOVEMENTS })),
    ...SIGNAL_TIMING,
  });
  const nodes: NetworkNode[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const id = nodeId(r, c);
      const ns = northSouth.get(id)!;
      const ew = eastWest.get(id)!;
      nodes.push(
        ns.length + ew.length >= 3
          ? {
              id,
              position: position(r, c),
              control: 'signal',
              signalPlan: {
                offsetS: ((r + c) % 4) * SIGNAL_OFFSET_STEP_S,
                phases: [phase(ns), phase(ew)],
              },
            }
          : { id, position: position(r, c), control: 'none' },
      );
    }
  }

  return {
    version: 1,
    bounds: {
      minX: 0,
      minY: 0,
      maxX: 2 * MARGIN_M + (columns - 1) * blockLengthM,
      maxY: 2 * MARGIN_M + (rows - 1) * blockLengthM,
    },
    nodes,
    roads,
    zones: [],
  };
}

/** The spike map's lane graph, built from its road network like any editable map. */
export function buildSpikeGrid(params: SpikeGridParams = SPIKE_GRID_DEFAULTS): LaneGraph {
  return buildLaneGraph(spikeGridNetwork(params));
}

export interface SpikeScenarioOptions {
  seed?: number;
  agents?: number;
  params?: SpikeGridParams;
}

/** The scenario the app loads for the M0 spike and the G0 benchmark. */
export function spikeGridScenario(
  options: SpikeScenarioOptions = {},
): Scenario & { demand: FixedFleetDemand } {
  return {
    version: 1,
    id: 'spike-grid',
    titleKey: 'scenario.spikeGrid.title',
    mode: 'casual',
    map: { kind: 'spike-grid', params: options.params ?? SPIKE_GRID_DEFAULTS },
    rulesPackId: 'ON-v1',
    seed: options.seed ?? SPIKE_DEFAULT_SEED,
    demand: { kind: 'fixed_fleet', agents: options.agents ?? SPIKE_DEFAULT_AGENTS },
    startTimeS: 8 * 3600,
    goals: [],
  };
}
