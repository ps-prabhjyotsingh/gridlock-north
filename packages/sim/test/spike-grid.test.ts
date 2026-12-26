import { LaneGraphSchema, RoadNetworkSchema, ScenarioSchema } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { buildSpikeGrid, spikeGridNetwork, spikeGridScenario } from '../src/spike-grid';

describe('buildSpikeGrid', () => {
  const graph = buildSpikeGrid();

  it('produces a valid lane graph from a valid road network', () => {
    expect(RoadNetworkSchema.safeParse(spikeGridNetwork()).error?.issues ?? []).toEqual([]);
    const result = LaneGraphSchema.safeParse(graph);
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it('has the expected size for the 8 × 8 default', () => {
    expect(graph.nodes).toHaveLength(64);
    expect(graph.roads).toHaveLength(112);
    expect(graph.lanes.filter((l) => l.kind === 'driving')).toHaveLength(224);
    // Corners have 2 turns, edges 6, interior 12 (3 movements from each of 4 approaches).
    expect(graph.lanes.filter((l) => l.kind === 'connector')).toHaveLength(
      4 * 2 + 24 * 6 + 36 * 12,
    );
  });

  it('signalises every node with three or more roads', () => {
    expect(graph.nodes.filter((n) => n.control === 'signal')).toHaveLength(60);
    expect(graph.nodes.filter((n) => n.control === 'none')).toHaveLength(4);
  });

  it('leaves no dead ends', () => {
    expect(graph.lanes.every((l) => l.successorIds.length > 0)).toBe(true);
  });

  it('joins every lane end to the start of each successor', () => {
    const byId = new Map(graph.lanes.map((l) => [l.id, l]));
    for (const lane of graph.lanes) {
      const [ex, ey] = lane.points[lane.points.length - 1]!;
      for (const id of lane.successorIds) {
        const [sx, sy] = byId.get(id)!.points[0]!;
        expect(Math.hypot(ex - sx, ey - sy)).toBeLessThan(1e-9);
      }
    }
  });

  it('keeps every lane to the right of travel (right-hand traffic)', () => {
    const eastbound = graph.lanes.find(
      (l) => l.kind === 'driving' && l.points[1]![0] > l.points[0]![0],
    )!;
    const road = graph.roads.find((r) => r.id === eastbound.roadId)!;
    // Heading east with +y south, the right-hand side is +y.
    expect(eastbound.points[0]![1]).toBeGreaterThan(road.centreline[0]![1]);
  });
});

describe('spikeGridScenario', () => {
  it('is a valid scenario with 500 agents by default', () => {
    const scenario = spikeGridScenario();
    expect(ScenarioSchema.safeParse(scenario).success).toBe(true);
    expect(scenario.demand.agents).toBe(500);
  });
});
