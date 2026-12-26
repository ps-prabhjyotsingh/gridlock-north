import {
  AGENT_FRAME_STRIDE,
  AgentFlag,
  ChaosType,
  Emote,
  FrameEventSchema,
  IncidentEventSchema,
  LaneSignal,
  type IncidentEvent,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { RUN_RED_TICKS, type ChaosSettings } from '../src/chaos';
import { g1TownNetwork } from '../src/g1-town';
import { buildLaneGraph } from '../src/network-graph';
import { TOW_WORK_GAME_S } from '../src/responders';
import { NEAR_MISS_S } from '../src/safety';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid } from '../src/spike-grid';

const graph = buildSpikeGrid();

function only(type: number): ChaosSettings {
  return { share: 1, weights: [0, 1, 1, 1, 1, 1, 1].map((_, k) => (k === type ? 1 : 0)) };
}

/** Run `sim` for `ticks`, collecting its incident events (and calling `each` every tick). */
function collect(sim: Simulation, ticks: number, each?: () => void): IncidentEvent[] {
  const events: IncidentEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    sim.step();
    events.push(...sim.takeIncidents());
    each?.();
  }
  return events;
}

// Most of these run 1,000 cars for 3,000 ticks: a second or two on a laptop,
// but 30 to 75 s each on CI's shared runner, where the default 60 s is too
// little (the last one, which runs two such fleets, timed out there).
const SLOW = 300_000;

describe('incidents (A17)', { timeout: SLOW }, () => {
  it("don't happen without chaos drivers (decision 2)", () => {
    const sim = new Simulation(graph, 42, 1000);
    expect(collect(sim, 3000)).toEqual([]);
  });

  it('count a touch as a crash only during a risky move (decision 2)', () => {
    const road = graph.lanes.find((lane) => lane.roadId && lane.successorIds.length > 0)!;
    // The spike's limit is 50 km/h (13.9 m/s). Chaos is on, so the safety model runs;
    // the car behind overlaps the one ahead by a metre.
    const behind = (options: Parameters<Simulation['addAgent']>[2]) => {
      const sim = new Simulation(graph, 7, 0, { chaos: only(ChaosType.breakdown) });
      sim.addAgent(road.id, 40, { v: 10 });
      sim.addAgent(road.id, 36.5, { v: 10, ...options });
      return collect(sim, 1).filter((e) => e.kind === 'crash');
    };
    expect(behind({})).toEqual([]);
    // A breakdown driver whose car hasn't failed, and a speeder under the limit, take no risk.
    expect(behind({ breaksDownAt: 1_000_000 })).toEqual([]);
    expect(behind({ chaos: ChaosType.speeder })).toEqual([]);
    const speeding = behind({ chaos: ChaosType.speeder, v: 20 });
    expect(speeding).toHaveLength(1);
    expect(speeding[0]!.cause).toBe('speeding');
  });

  it('let a car that runs into a wreck join it, with no crash of its own', () => {
    const road = graph.lanes.find((lane) => lane.roadId && lane.successorIds.length > 0)!;
    const sim = new Simulation(graph, 7, 0, { chaos: only(ChaosType.breakdown) });
    sim.addAgent(road.id, 60, { v: 0 });
    sim.addAgent(road.id, 56.5, { v: 20, chaos: ChaosType.speeder });
    const crashes = collect(sim, 1).filter((e) => e.kind === 'crash');
    expect(crashes).toHaveLength(1);
    // A normal driver ends up a metre inside the speeder's wreck (it slid on in the crash).
    const wrecks = crashes[0]!.agentIds.map((id) => Array.from(sim.agents.id).indexOf(id));
    const tail = Math.min(...wrecks.map((k) => sim.agents.s[k]!)) - 4.5;
    const late = sim.addAgent(road.id, tail + 1, { v: 0 });
    // Nothing happens but the tow truck setting off (A19).
    expect(collect(sim, 1).filter((e) => e.kind !== 'call')).toEqual([]);
    expect(sim.isCrashed(Array.from(sim.agents.id).indexOf(late))).toBe(true);
    // Its card links to the crash it joined (A27).
    expect(sim.inspectAgent(late)).toMatchObject({
      activity: 'crashed',
      incidentId: crashes[0]!.incidentId,
    });
  });

  it('freeze a wreck caught mid lane change, blocking both lanes', () => {
    const town = buildLaneGraph(g1TownNetwork());
    const right = town.lanes.find((lane) => !lane.nodeId && lane.id.endsWith('/f1'))!;
    const left = right.id.replace('/f1', '/f0');
    const sim = new Simulation(town, 7, 0, { chaos: only(ChaosType.breakdown) });
    sim.addAgent(right.id, 43.5, { v: 8 });
    // A weaver gliding over from the left lane runs into the back of it.
    const weaver = sim.addAgent(right.id, 40, {
      v: 12,
      chaos: ChaosType.laneWeaver,
      glidingFrom: left,
    });
    const crashes = collect(sim, 1).filter((e) => e.kind === 'crash');
    expect(crashes).toHaveLength(1);
    expect([...crashes[0]!.laneIds!].sort()).toEqual([left, right.id].sort());
    collect(sim, 50);
    const k = Array.from(sim.agents.id).indexOf(weaver);
    expect(sim.isCrashed(k)).toBe(true);
    expect(town.lanes[sim.laneChange(k).from]?.id).toBe(left);
  });

  it('come from red-light runners as crashes and near-misses, all valid C8 events', () => {
    const sim = new Simulation(graph, 42, 1000, { chaos: only(ChaosType.redLightRunner) });
    const events = collect(sim, 3000);
    const crashes = events.filter((e) => e.kind === 'crash');
    const nearMisses = events.filter((e) => e.kind === 'near_miss');
    expect(crashes.length).toBeGreaterThan(5);
    expect(nearMisses.length).toBeGreaterThan(10);
    for (const event of events) {
      expect(IncidentEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    }
    expect(crashes.every((e) => e.cause === 'ran_red_light')).toBe(true);
    expect(nearMisses.every((e) => e.spareS! < NEAR_MISS_S)).toBe(true);
    // Ids rise in the order the events happened.
    expect(events.map((e) => e.id)).toEqual(events.map((_, k) => k));
  });

  it('fit in a frame: oldest first, none later than the frame', () => {
    const sim = new Simulation(graph, 42, 1000, { chaos: only(ChaosType.redLightRunner) });
    for (let t = 0; t < 1500; t++) sim.step();
    const incidents = sim.takeIncidents();
    expect(incidents.length).toBeGreaterThan(1);
    const frame = {
      type: 'frame',
      tick: sim.currentTick,
      simTimeS: sim.simTimeS,
      agentCount: 0,
      agents: new ArrayBuffer(0),
      laneSignals: new Uint8Array(sim.laneCount).buffer,
      incidents,
    };
    expect(FrameEventSchema.safeParse(frame).success).toBe(true);
  });

  it('stop crashed cars where they are, flag them, and leave them until a tow truck has worked there', () => {
    const sim = new Simulation(graph, 42, 1000, { chaos: only(ChaosType.redLightRunner) });
    const crashedAt = new Map<number, number>();
    const seen = new Set<number>();
    let moving = 0;
    let unflagged = 0;
    let gone = 0;
    // By incident: when its tow truck got there (A19); by wreck: its incident.
    const towArrived = new Map<number, number>();
    const incidentOf = new Map<number, number>();
    for (let t = 0; t < 3000; t++) {
      sim.step();
      for (const event of sim.takeIncidents()) {
        if (event.kind === 'crash') {
          for (const id of event.agentIds) incidentOf.set(id, event.incidentId);
        }
        if (event.kind === 'on_scene' && event.responder === 'tow_truck') {
          towArrived.set(event.incidentId, event.tick);
        }
      }
      const agents = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(agents, new Uint8Array(sim.laneCount));
      const here = new Set<number>();
      for (let i = 0; i < sim.agentCount; i++) {
        if (!sim.isCrashed(i)) continue;
        const id = sim.agents.id[i]!;
        here.add(id);
        seen.add(id);
        if (!crashedAt.has(id)) crashedAt.set(id, sim.currentTick);
        if (sim.agents.v[i]! !== 0) moving++;
        const flags = agents[i * AGENT_FRAME_STRIDE + 6]!;
        const emote = agents[i * AGENT_FRAME_STRIDE + 7]!;
        const shown: number[] = [Emote.crashed, Emote.helpComing];
        if (!(flags & AgentFlag.crashed) || !shown.includes(emote)) {
          unflagged++;
        }
      }
      // A wreck leaves only after its incident's tow truck has worked there
      // for 2 game minutes (the spike's clock runs at sim speed: 1,200 ticks).
      for (const id of [...crashedAt.keys()]) {
        if (here.has(id)) continue;
        crashedAt.delete(id);
        gone++;
        // A car that ran into a wreck joins its incident with no crash event of its own.
        const incident = incidentOf.get(id);
        if (incident === undefined) continue;
        const arrived = towArrived.get(incident);
        expect(arrived, `wreck ${id}`).toBeDefined();
        expect(sim.currentTick - arrived!).toBeGreaterThanOrEqual(TOW_WORK_GAME_S * 10);
      }
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(moving).toBe(0);
    expect(unflagged).toBe(0);
    expect(gone).toBeGreaterThan(0);
  });

  it('report breakdowns with the lane they block', () => {
    const sim = new Simulation(graph, 42, 300, { chaos: only(ChaosType.breakdown) });
    const breakdowns = collect(sim, 3000).filter((e) => e.kind === 'breakdown');
    expect(breakdowns.length).toBeGreaterThan(50);
    for (const event of breakdowns) {
      expect(event.cause).toBe('mechanical_failure');
      expect(event.agentIds).toHaveLength(1);
      expect(event.laneIds).toHaveLength(1);
      expect(event.roadId).toBeDefined();
    }
  });

  it('let red-light runners roll through stop signs, named as such, and no one else', () => {
    const town = buildLaneGraph(g1TownNetwork());
    const control = new Map(town.nodes.map((n) => [n.id, n.control]));
    const run = (chaos?: ChaosSettings) => {
      let fastAtStops = 0;
      const sim: Simulation = new Simulation(town, 7, 300, {
        ...(chaos ? { chaos } : {}),
        onLaneEnter: (e) => {
          const node = town.lanes[e.toLane]!.nodeId;
          if (node && control.get(node) === 'all_way_stop' && sim.agents.v[e.agent]! > 6) {
            fastAtStops++;
          }
        },
      });
      const events = collect(sim, 3000);
      return { fastAtStops, events };
    };
    // Everyone else stops at an all-way stop, so nobody enters one at speed: normal
    // drivers, and every other kind of chaos driver.
    expect(run().fastAtStops).toBe(0);
    expect(run({ share: 1, weights: [0, 1, 1, 0, 1, 1, 1] }).fastAtStops).toBe(0);
    const runners = run(only(ChaosType.redLightRunner));
    expect(runners.fastAtStops).toBeGreaterThan(0);
    const rolled = runners.events.filter((e) => e.cause === 'ran_stop_sign');
    expect(rolled.length).toBeGreaterThan(0);
    // Each cause names the control where the runner took its chance.
    for (const event of rolled.filter((e) => e.nodeId)) {
      expect(['stop', 'all_way_stop']).toContain(control.get(event.nodeId!));
    }
    for (const event of runners.events.filter((e) => e.cause === 'ran_red_light' && e.nodeId)) {
      expect(control.get(event.nodeId!)).toBe('signal');
    }
  });

  it("don't take a runner's legal right on red, after a full stop, for running it", () => {
    const signals = new Set(graph.nodes.filter((n) => n.control === 'signal').map((n) => n.id));
    const right = graph.lanes.find((l) => l.movement === 'right' && signals.has(l.nodeId ?? ''))!;
    const approach = graph.lanes.find((l) => l.successorIds.includes(right.id))!;
    const c = graph.lanes.indexOf(right);
    const sim = new Simulation(graph, 7, 0, { chaos: only(ChaosType.redLightRunner) });
    const lights = new Uint8Array(sim.laneCount);
    const frame = () => {
      const agents = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(agents, lights);
      return agents;
    };
    // Wait until its light has been red for longer than any runner would run it.
    for (let redFor = 0; redFor <= RUN_RED_TICKS;) {
      sim.step();
      frame();
      redFor = lights[c] === LaneSignal.red ? redFor + 1 : 0;
    }
    // A runner 20 m out comes up to the line, stops, and turns right on red with nothing coming.
    let length = 0;
    for (let p = 1; p < approach.points.length; p++) {
      const [[ax, ay], [bx, by]] = [approach.points[p - 1]!, approach.points[p]!];
      length += Math.hypot(bx - ax, by - ay);
    }
    const runner = sim.addAgent(approach.id, length - 20, {
      v: 5,
      nextId: right.id,
      chaos: ChaosType.redLightRunner,
    });
    const k = Array.from(sim.agents.id).indexOf(runner);
    let entry: { onRed: boolean } | undefined;
    let shownAsRun = false;
    for (let t = 0; t < 300; t++) {
      sim.step();
      const agents = frame();
      if (sim.agents.lane[k] !== c) continue;
      entry ??= { onRed: lights[c] === LaneSignal.red };
      shownAsRun ||= agents[k * AGENT_FRAME_STRIDE + 7] === Emote.ranRed;
    }
    expect(entry?.onRed).toBe(true);
    expect(shownAsRun).toBe(false);
  });

  it('let distracted drivers and speeders cause near-misses by braking late', () => {
    for (const type of [ChaosType.distracted, ChaosType.speeder]) {
      const sim = new Simulation(graph, 42, 1000, { chaos: only(type) });
      const nearMisses = collect(sim, 3000).filter((e) => e.kind === 'near_miss');
      expect(nearMisses.length, `type ${type}`).toBeGreaterThan(0);
    }
  });
});
