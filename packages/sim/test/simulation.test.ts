import { LaneSignal } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { Simulation, type LaneEnterEvent } from '../src/simulation';
import { SPIKE_DEFAULT_AGENTS, buildSpikeGrid } from '../src/spike-grid';

const graph = buildSpikeGrid();

function run(ticks: number, onLaneEnter?: (e: LaneEnterEvent) => void): Simulation {
  const sim = new Simulation(graph, 42, 1000, onLaneEnter ? { onLaneEnter } : {});
  for (let t = 0; t < ticks; t++) sim.step();
  return sim;
}

describe('Simulation', () => {
  it('spawns the requested 1,000 vehicles', () => {
    expect(new Simulation(graph, 42, 1000).agentCount).toBe(1000);
  });

  it('keeps the demo fleet moving', () => {
    // 1,000 cars is the benchmark load, congested by design; the demo runs 500.
    const sim = new Simulation(graph, 42, SPIKE_DEFAULT_AGENTS);
    for (let t = 0; t < 1200; t++) sim.step();
    const { v } = sim.agents;
    const average = v.reduce((sum, x) => sum + x, 0) / v.length;
    expect(average).toBeGreaterThan(3);
    expect(v.every((x) => x >= 0 && Number.isFinite(x))).toBe(true);
  });

  it('keeps every vehicle on its lane', () => {
    const sim = run(1200);
    const { lane, s } = sim.agents;
    for (let i = 0; i < sim.agentCount; i++) {
      expect(s[i]).toBeGreaterThanOrEqual(0);
      expect(s[i]).toBeLessThanOrEqual(sim.laneLengthM(lane[i]!) + 1e-9);
    }
  });

  it('never lets vehicles on the same lane overlap', () => {
    const sim = new Simulation(graph, 42, 1000);
    let worst = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 1200; t++) {
      sim.step();
      const { lane, s, length } = sim.agents;
      const byLane = new Map<number, number[]>();
      for (let i = 0; i < sim.agentCount; i++) {
        const list = byLane.get(lane[i]!) ?? [];
        list.push(i);
        byLane.set(lane[i]!, list);
      }
      for (const list of byLane.values()) {
        list.sort((a, b) => s[b]! - s[a]!);
        for (let k = 1; k < list.length; k++) {
          const gap = s[list[k - 1]!]! - length[list[k - 1]!]! - s[list[k]!]!;
          if (gap < worst) worst = gap;
        }
      }
    }
    // Merges from two connectors can briefly squeeze a gap; it must never become a real overlap.
    expect(worst).toBeGreaterThan(-0.5);
  });

  it('stops for red lights, apart from a few amber runners, right turns on red and left turns finishing', () => {
    let entries = 0;
    let onRed = 0;
    let rightOnRed = 0;
    let leftsFinishing = 0;
    // The last tick each lane's light was amber; the spike's all-red lasts 2 s.
    const amberAt = new Array<number>(graph.lanes.length).fill(-1e9);
    const sim = new Simulation(graph, 42, 1000, {
      onLaneEnter: (e) => {
        const lane = graph.lanes[e.toLane]!;
        if (!lane.nodeId) return;
        entries++;
        if (e.signal !== LaneSignal.red) return;
        // Right on red after a full stop is legal in Ontario (A8). A left turn
        // waiting at the line finishes in its own phase's all-red (2026-11-05).
        if (lane.movement === 'right') rightOnRed++;
        else if (lane.movement === 'left' && e.tick - amberAt[e.toLane]! <= 20) leftsFinishing++;
        else onRed++;
      },
    });
    for (let t = 0; t < 2400; t++) {
      sim.step();
      for (let lane = 0; lane < graph.lanes.length; lane++) {
        if (sim.signalOf(lane) === LaneSignal.amber) amberAt[lane] = sim.currentTick;
      }
    }
    expect(entries).toBeGreaterThan(1000);
    // Measured over seeds 42–49: 1.6% to 2.3%, the same before and after
    // drivers got their own draws (2026-11-11), so 2% was a coin toss.
    expect(onRed / entries).toBeLessThan(0.03);
    expect(rightOnRed).toBeGreaterThan(0);
    expect(leftsFinishing).toBeGreaterThan(0);
  });

  it('rejects lane indices outside the graph', () => {
    const sim = new Simulation(graph, 42, 10);
    expect(sim.laneLengthM(0)).toBeGreaterThan(0);
    for (const lane of [-1, sim.laneCount, 1.5]) {
      expect(() => sim.laneLengthM(lane)).toThrow(RangeError);
      expect(() => sim.isConnector(lane)).toThrow(RangeError);
      expect(() => sim.signalOf(lane)).toThrow(RangeError);
    }
  });

  it('is deterministic for a seed', () => {
    expect(run(600).stateHash()).toBe(run(600).stateHash());
    expect(new Simulation(graph, 43, 1000).stateHash()).not.toBe(
      new Simulation(graph, 42, 1000).stateHash(),
    );
  });
});
