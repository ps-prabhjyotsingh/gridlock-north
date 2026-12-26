import {
  AGENT_FRAME_STRIDE,
  AgentFlag,
  ChaosType,
  Emote,
  LaneSignal,
  agentChaosType,
  type ChaosTypeName,
  type Scenario,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  BREAKDOWN_AFTER_MAX,
  CHAOS_SHARE_BY_DIFFICULTY,
  ChaosDice,
  chaosSettingsFor,
  type ChaosSettings,
} from '../src/chaos';
import { g1TownScenario } from '../src/g1-town';
import { keyedRandom } from '../src/prng';
import { Session } from '../src/session';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid, spikeGridScenario } from '../src/spike-grid';

const graph = buildSpikeGrid();

/** Every new driver of one chaos type. */
function only(type: number): ChaosSettings {
  return { share: 1, weights: [0, 1, 1, 1, 1, 1, 1].map((_, k) => (k === type ? 1 : 0)) };
}

/** Frames from `sim`: each agent's flags and emote. */
function frame(sim: Simulation): { flags: number; emote: number; speed: number }[] {
  const agents = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
  sim.writeFrame(agents, new Uint8Array(sim.laneCount));
  return Array.from({ length: sim.agentCount }, (_, i) => ({
    flags: agents[i * AGENT_FRAME_STRIDE + 6]!,
    emote: agents[i * AGENT_FRAME_STRIDE + 7]!,
    speed: agents[i * AGENT_FRAME_STRIDE + 4]!,
  }));
}

describe('chaos settings (decisions 5, 24, 28)', () => {
  it("take the difficulty's share when a scenario names none: Normal's 6% by default (A19)", () => {
    expect(CHAOS_SHARE_BY_DIFFICULTY).toEqual({ easy: 0.03, normal: 0.06, hard: 0.1 });
    const hard: Scenario = { ...spikeGridScenario(), difficulty: 'hard' };
    expect(chaosSettingsFor(hard).share).toBe(0.1);
    expect(chaosSettingsFor(spikeGridScenario()).share).toBe(0.06);
    // A scenario that must stay calm says so.
    expect(chaosSettingsFor({ ...spikeGridScenario(), chaos: { share: 0 } }).share).toBe(0);
  });

  it("take a scenario's own share and weights, in the frame's type order", () => {
    const typeWeights: Partial<Record<ChaosTypeName, number>> = { speeder: 3, breakdown: 0 };
    const settings = chaosSettingsFor({
      ...spikeGridScenario(),
      chaos: { share: 0.2, typeWeights },
    });
    expect(settings).toEqual({ share: 0.2, weights: [0, 3, 1, 1, 1, 1, 0] });
  });
});

describe('ChaosDice', () => {
  it('picks about the share, by weight, and never a type weighted 0', () => {
    const dice = new ChaosDice({ share: 0.3, weights: [0, 2, 1, 1, 1, 0, 1] });
    const counts = new Array<number>(7).fill(0);
    // As the sim draws them: two keyed numbers per driver.
    for (let k = 0; k < 20_000; k++) counts[dice.pick(keyedRandom(k, 0), keyedRandom(k, 1))]!++;
    expect(counts[ChaosType.none]! / 20_000).toBeCloseTo(0.7, 1);
    expect(counts[ChaosType.blocker]).toBe(0);
    expect(counts[ChaosType.speeder]! / counts[ChaosType.laneWeaver]!).toBeCloseTo(2, 0);
  });

  it('is off, picking no one, at a share of 0', () => {
    const dice = new ChaosDice({ share: 0, weights: [0, 1, 1, 1, 1, 1, 1] });
    expect(dice.on).toBe(false);
    expect(
      Array.from({ length: 100 }, (_, k) => dice.pick(k / 100, 0.5)).every((t) => t === 0),
    ).toBe(true);
  });

  it('gives one driver the same type whatever the share, once it is a chaos driver', () => {
    const weights = [0, 1, 1, 1, 1, 1, 1];
    const few = new ChaosDice({ share: 0.1, weights });
    const many = new ChaosDice({ share: 0.5, weights });
    expect(few.pick(0.05, 0.4)).toBe(many.pick(0.05, 0.4));
    expect(few.pick(0.3, 0.4)).toBe(ChaosType.none);
    expect(many.pick(0.3, 0.4)).not.toBe(ChaosType.none);
  });
});

describe('chaos drivers in the sim (A16)', () => {
  it("don't shift the run's own random draws (decision 29)", () => {
    const calm = new Simulation(graph, 42, 300);
    const wild = new Simulation(graph, 42, 300, {
      chaos: { share: 0.5, weights: [0, 1, 1, 1, 1, 1, 1] },
    });
    expect(Array.from(wild.agents.lane)).toEqual(Array.from(calm.agents.lane));
    expect(Array.from(wild.agents.s)).toEqual(Array.from(calm.agents.s));
    expect(calm.stateHash()).toBe(wild.stateHash());
    // Chaos on, dice rolled for every car, but (almost surely) no chaos drivers:
    // the whole run must match the calm one.
    const rolled = new Simulation(graph, 42, 300, {
      chaos: { share: 1e-9, weights: [0, 1, 1, 1, 1, 1, 1] },
    });
    for (let t = 0; t < 600; t++) {
      calm.step();
      rolled.step();
    }
    expect(rolled.stateHash()).toBe(calm.stateHash());
  });

  it('mark chaos drivers and their type in frames', () => {
    const sim = new Simulation(graph, 42, 200, {
      chaos: { share: 0.5, weights: [0, 1, 1, 1, 1, 1, 1] },
    });
    const seen = new Set<number>();
    frame(sim).forEach(({ flags }, i) => {
      const type = agentChaosType(flags);
      expect(type).toBe(sim.chaosOf(i));
      expect((flags & AgentFlag.chaos) !== 0).toBe(type !== ChaosType.none);
      seen.add(type);
    });
    expect(seen.size).toBe(7);
  });

  it('let speeders go well over the limit, and show it', () => {
    const fastest = (sim: Simulation) => {
      for (let t = 0; t < 600; t++) sim.step();
      return frame(sim);
    };
    // The spike grid's limit is 50 km/h; normal drivers want at most 1.1 of it.
    const limit = 50 / 3.6;
    const calm = fastest(new Simulation(graph, 42, 300));
    expect(Math.max(...calm.map((a) => a.speed))).toBeLessThan(limit * 1.12);
    const speeders = fastest(new Simulation(graph, 42, 300, { chaos: only(ChaosType.speeder) }));
    expect(Math.max(...speeders.map((a) => a.speed))).toBeGreaterThan(limit * 1.2);
    expect(speeders.some((a) => a.emote === Emote.speeding)).toBe(true);
  });

  it('let red-light runners go on red at some lights, and no one else', () => {
    const throughRed = (chaos?: ChaosSettings) => {
      let runs = 0;
      const sim = new Simulation(graph, 42, 1000, {
        ...(chaos ? { chaos } : {}),
        onLaneEnter: (e) => {
          const lane = graph.lanes[e.toLane]!;
          if (lane.nodeId && e.signal === LaneSignal.red && lane.movement === 'through') runs++;
        },
      });
      for (let t = 0; t < 1200; t++) sim.step();
      return runs;
    };
    const calm = throughRed();
    const runners = throughRed(only(ChaosType.redLightRunner));
    // Late-amber runners clearing on red are the only through movements on red without chaos.
    expect(runners).toBeGreaterThan(calm * 5 + 20);
  });

  it('give distracted drivers spells of looking away', () => {
    const sim = new Simulation(graph, 42, 300, { chaos: only(ChaosType.distracted) });
    let looking = 0;
    for (let t = 0; t < 600; t++) {
      sim.step();
      if (t % 50 === 0) looking += frame(sim).filter((a) => a.emote === Emote.distracted).length;
    }
    expect(looking).toBeGreaterThan(0);
  });

  it('let lane weavers change lanes far more often', () => {
    // A busy town (the demo's busyness 3 is too quiet to need passing).
    const changes = (typeWeights?: Partial<Record<ChaosTypeName, number>>) => {
      const scenario = g1TownScenario({ busyness: 8 });
      const session = new Session(
        typeWeights ? { ...scenario, chaos: { share: 1, typeWeights } } : scenario,
      );
      let glides = 0;
      for (let t = 0; t < 1500; t++) {
        session.step();
        for (let i = 0; i < session.sim.agentCount; i++) {
          if (session.sim.laneChange(i).from >= 0) glides++;
        }
      }
      return glides;
    };
    const none = { speeder: 0, red_light_runner: 0, distracted: 0, blocker: 0, breakdown: 0 };
    expect(changes({ ...none, lane_weaver: 1 })).toBeGreaterThan(changes() * 1.5);
  });

  it('break cars down in their lane, flag them, and leave them for a tow truck', () => {
    const sim = new Simulation(graph, 42, 200, { chaos: only(ChaosType.breakdown), clockScale: 1 });
    const brokeAt = new Map<number, number>();
    let inJunction = 0;
    for (let t = 0; t <= BREAKDOWN_AFTER_MAX; t++) {
      sim.step();
      for (let i = 0; i < sim.agentCount; i++) {
        const id = sim.agents.id[i]!;
        if (!sim.isBrokenDown(i)) continue;
        if (!brokeAt.has(id)) brokeAt.set(id, t);
        // Never in a junction, not even coasting into one while it slows.
        if (sim.isConnector(sim.agents.lane[i]!)) inJunction++;
      }
    }
    expect(inJunction).toBe(0);
    let broken = 0;
    frame(sim).forEach(({ flags, emote, speed }, i) => {
      if (!sim.isBrokenDown(i)) return;
      broken++;
      expect(flags & AgentFlag.brokenDown).not.toBe(0);
      // Broken down, or broken down with a tow truck on its way (A19).
      expect([Emote.brokenDown, Emote.helpComing]).toContain(emote);
      expect(sim.isConnector(sim.agents.lane[i]!)).toBe(false);
      // Stopped within a few seconds of failing.
      const brokenFor = BREAKDOWN_AFTER_MAX - brokeAt.get(sim.agents.id[i]!)!;
      if (brokenFor > 60) expect(speed).toBeLessThan(0.1);
    });
    expect(broken).toBeGreaterThan(50);
    // Nothing clears itself any more: two game minutes on, they are all still
    // there, waiting for the map edge's two tow trucks, which take them one
    // after another (test/responders.test.ts).
    for (let t = 0; t < 1300; t++) sim.step();
    expect(frame(sim).filter((_, i) => sim.isBrokenDown(i)).length).toBeGreaterThanOrEqual(broken);
  });

  it('never let a broken-down car into a junction, even failing just before one at speed', () => {
    // A car due to fail this tick, 0.5 m before a junction at 13 m/s (Codex's case on !79),
    // and one 60 m back that can stop in time.
    const sim = new Simulation(graph, 7, 0, { chaos: only(ChaosType.breakdown) });
    const road = graph.lanes.find((lane) => lane.roadId && lane.successorIds.length > 0)!;
    const length = sim.laneLengthM(graph.lanes.indexOf(road));
    sim.addAgent(road.id, length - 0.5, { v: 13, breaksDownAt: 1 });
    const far = sim.addAgent(road.id, length - 60, { v: 13, breaksDownAt: 1 });
    let inJunction = 0;
    for (let t = 0; t < 200; t++) {
      sim.step();
      for (let i = 0; i < sim.agentCount; i++) {
        if (sim.isBrokenDown(i) && sim.isConnector(sim.agents.lane[i]!)) inJunction++;
      }
    }
    expect(inJunction).toBe(0);
    // The far one failed on its road and stopped short of the junction.
    const k = Array.from(sim.agents.id).indexOf(far);
    expect(sim.isBrokenDown(k)).toBe(true);
    expect(sim.isConnector(sim.agents.lane[k]!)).toBe(false);
  });

  it('show "ran a red" only once a runner has gone through on red', () => {
    const enteredOnRed = new Map<number, number>();
    const sim: Simulation = new Simulation(graph, 42, 1000, {
      chaos: only(ChaosType.redLightRunner),
      onLaneEnter: (e) => {
        if (e.signal === LaneSignal.red && graph.lanes[e.toLane]!.nodeId) {
          enteredOnRed.set(sim.agents.id[e.agent]!, e.tick);
        }
      },
    });
    let shown = 0;
    for (let t = 0; t < 1200; t++) {
      sim.step();
      const agents = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(agents, new Uint8Array(sim.laneCount));
      for (let i = 0; i < sim.agentCount; i++) {
        if (agents[i * AGENT_FRAME_STRIDE + 7] !== Emote.ranRed) continue;
        shown++;
        const at = enteredOnRed.get(agents[i * AGENT_FRAME_STRIDE]!);
        expect(at).toBeDefined();
        expect(sim.currentTick - at!).toBeLessThan(30);
      }
    }
    expect(shown).toBeGreaterThan(0);
  });

  // Queues take most of the 10 sim minutes to spill back, so the run can't be shorter. It takes
  // about 3 s here but 45–90 s on CI's shared runner, hence a timeout of its own.
  it('let blockers enter junctions with no room past them', { timeout: 180_000 }, () => {
    // Every driver a blocker: queues spill back through junctions, so more cars sit inside them.
    const insideJunctions = (chaos?: ChaosSettings) => {
      const sim = new Simulation(graph, 42, 1000, chaos ? { chaos } : {});
      let inside = 0;
      for (let t = 0; t < 6000; t++) {
        sim.step();
        if (t % 200 !== 0) continue;
        for (let i = 0; i < sim.agentCount; i++) {
          if (sim.isConnector(sim.agents.lane[i]!) && sim.agents.v[i]! < 0.5) inside++;
        }
      }
      return inside;
    };
    expect(insideJunctions(only(ChaosType.blocker))).toBeGreaterThan(insideJunctions() * 1.3);
  });

  it('are deterministic: the same seed and settings give the same run', () => {
    const run = () => {
      const sim = new Simulation(graph, 42, 500, {
        chaos: { share: 0.3, weights: [0, 1, 1, 1, 1, 1, 1] },
      });
      for (let t = 0; t < 1200; t++) sim.step();
      return sim.stateHash();
    };
    expect(run()).toBe(run());
  });
});
