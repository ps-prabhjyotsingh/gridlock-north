import { LaneCongestion, type NetworkRoad, type RoadNetwork } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '../src/network-graph';
import { Simulation } from '../src/simulation';

// Congestion bytes (A12, C4) on a straight street: w → m → e, 400 m a side,
// one lane each way at 50 km/h, and a side street from m north to n.

function street(): RoadNetwork {
  const road = (id: string, from: string, to: string): NetworkRoad => ({
    id,
    class: 'collector',
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: to,
    laneWidthM: 3.5,
    forward: [{}],
    backward: [{}],
  });
  return {
    version: 1,
    bounds: { minX: -50, minY: -450, maxX: 850, maxY: 50 },
    nodes: [
      { id: 'w', position: [0, 0], control: 'none' },
      { id: 'm', position: [400, 0], control: 'none' },
      { id: 'e', position: [800, 0], control: 'none' },
      { id: 'n', position: [400, -400], control: 'none' },
    ],
    roads: [road('rw', 'w', 'm'), road('re', 'm', 'e'), road('rn', 'm', 'n')],
    zones: [],
  };
}

function world() {
  const graph = buildLaneGraph(street());
  const sim = new Simulation(graph, 1, 0);
  const index = (id: string) => graph.lanes.findIndex((lane) => lane.id === id);
  return {
    sim,
    index,
    run(ticks: number) {
      for (let t = 0; t < ticks; t++) sim.step();
    },
    byte(id: string): number {
      const out = new Uint8Array(sim.laneCount);
      sim.writeFrame(new Float32Array(sim.agentCount * 8), new Uint8Array(sim.laneCount), out);
      return out[index(id)]!;
    },
  };
}

describe('lane congestion', () => {
  it('reports no traffic on a lane no car has used', () => {
    const w = world();
    w.run(100);
    expect(w.byte('rw/f0')).toBe(LaneCongestion.noTraffic);
  });

  it('reports a lane of stopped cars as 0 and one at the limit as 100, faster counting as 100', () => {
    const w = world();
    // A broken-down car on the westbound lane of re; a fast car eastbound on rw.
    w.sim.addAgent('re/b0', 100, { desired: 0 });
    w.sim.addAgent('rw/f0', 5, { v: 15.3, desired: 1.1, nextId: 'rw/f0>re/f0' });
    w.run(100);
    expect(w.byte('re/b0')).toBe(LaneCongestion.stopped);
    expect(w.byte('rw/f0')).toBe(LaneCongestion.freeFlow);
  });

  it('averages the cars that used the lane over about the last 30 s', () => {
    const w = world();
    // A car cruising at 70% of the limit along rw, then on to re.
    w.sim.addAgent('rw/f0', 5, { v: 0.7 * 13.89, desired: 0.7, nextId: 'rw/f0>re/f0' });
    w.run(250);
    expect(w.byte('rw/f0')).toBeGreaterThanOrEqual(68);
    expect(w.byte('rw/f0')).toBeLessThanOrEqual(72);
    // Once it has been gone over 30 s (six 5 s refreshes), the lane has no traffic again.
    while (w.sim.agents.lane[0] === w.index('rw/f0')) w.run(1);
    w.run(250);
    expect(w.byte('rw/f0')).not.toBe(LaneCongestion.noTraffic);
    w.run(110);
    expect(w.byte('rw/f0')).toBe(LaneCongestion.noTraffic);
  });
});
