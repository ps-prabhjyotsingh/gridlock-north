import { describe, expect, it } from 'vitest';
import {
  AGENT_CHAOS_MASK,
  AGENT_CHAOS_SHIFT,
  AgentFlag,
  ChaosType,
  ChaosTypeNameSchema,
  EMOTE_PRIORITY,
  Emote,
  FromWorkerMessageSchema,
  ScenarioSchema,
  ToWorkerMessageSchema,
  TripFlowSchema,
  agentChaosType,
  type Scenario,
  type TripFlow,
} from '../src/index';

function scenario(extra: Partial<Scenario> = {}): Scenario {
  return {
    version: 1,
    id: 'level-1',
    titleKey: 'level.one',
    mode: 'campaign',
    map: { kind: 'spike-grid', params: { columns: 2, rows: 2, blockLengthM: 120 } },
    rulesPackId: 'ON-v1',
    seed: 7,
    demand: { kind: 'fixed_fleet', agents: 10 },
    startTimeS: 0,
    goals: [],
    ...extra,
  };
}

const walk: TripFlow = {
  purpose: 'school',
  from: { landUses: ['residential'], size: 'population' },
  to: { landUses: ['school'], size: 'jobs' },
  tripsPerDay: 0.1,
  profile: [
    [28_800, 0],
    [30_600, 1],
    [32_400, 0],
  ],
  decayM: 300,
  mode: 'walk',
  maxDistanceM: 800,
};

describe('agent flags and chaos bits', () => {
  it('keep the chaos bits clear of every flag, and exact in a Float32 field', () => {
    const all = Object.values(AgentFlag).reduce((sum, bit) => sum | bit, 0);
    expect(all & AGENT_CHAOS_MASK).toBe(0);
    const everything = all | AGENT_CHAOS_MASK;
    expect(Math.fround(everything)).toBe(everything);
    expect(everything).toBeLessThan(2 ** 24);
  });

  it('read back every chaos type, whatever flags sit beside it', () => {
    const flags = AgentFlag.chaos | AgentFlag.braking | AgentFlag.jaywalking;
    for (const type of Object.values(ChaosType)) {
      const packed = Math.fround(flags | (type << AGENT_CHAOS_SHIFT));
      expect(agentChaosType(packed)).toBe(type);
    }
    expect(agentChaosType(AgentFlag.siren | AgentFlag.lights)).toBe(ChaosType.none);
  });

  it('name the chaos types in the frame order', () => {
    const numbered = Object.entries(ChaosType)
      .filter(([, value]) => value > 0)
      .sort(([, a], [, b]) => a - b)
      .map(([name]) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`));
    expect(numbered).toEqual(ChaosTypeNameSchema.options);
  });
});

describe('emotes', () => {
  it('rank every emote but none exactly once', () => {
    const ids = Object.values(Emote).filter((id) => id !== Emote.none);
    expect([...EMOTE_PRIORITY].sort((a, b) => a - b)).toEqual(ids.sort((a, b) => a - b));
  });
});

describe('scenario road-user settings', () => {
  it('are optional, so M1 scenarios stay valid', () => {
    expect(ScenarioSchema.safeParse(scenario()).success).toBe(true);
  });

  it('take a difficulty, a chaos override and emergency call rates', () => {
    const parsed = ScenarioSchema.safeParse(
      scenario({
        difficulty: 'hard',
        chaos: { share: 0.2, typeWeights: { red_light_runner: 5, breakdown: 0 } },
        emergencyCalls: { medicalPerHour: 2, firePerHour: 0.5 },
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it('reject an unknown difficulty, a share above half, and turning every type off', () => {
    expect(ScenarioSchema.safeParse({ ...scenario(), difficulty: 'nightmare' }).success).toBe(
      false,
    );
    expect(ScenarioSchema.safeParse(scenario({ chaos: { share: 0.6 } })).success).toBe(false);
    const allOff = Object.fromEntries(ChaosTypeNameSchema.options.map((type) => [type, 0]));
    expect(ScenarioSchema.safeParse(scenario({ chaos: { typeWeights: allOff } })).success).toBe(
      false,
    );
    const oneLeft = { ...allOff, speeder: 1 };
    expect(ScenarioSchema.safeParse(scenario({ chaos: { typeWeights: oneLeft } })).success).toBe(
      true,
    );
  });

  it('reject an unknown chaos type and negative call rates', () => {
    expect(
      ScenarioSchema.safeParse({ ...scenario(), chaos: { typeWeights: { tailgater: 1 } } }).success,
    ).toBe(false);
    expect(
      ScenarioSchema.safeParse(scenario({ emergencyCalls: { medicalPerHour: -1, firePerHour: 0 } }))
        .success,
    ).toBe(false);
  });

  it('let trip flows walk, deliver by van or truck, and cap their distance', () => {
    expect(TripFlowSchema.safeParse(walk).success).toBe(true);
    const delivery = { ...walk, purpose: 'delivery', mode: 'van', maxDistanceM: undefined };
    expect(TripFlowSchema.safeParse(delivery).success).toBe(true);
    expect(TripFlowSchema.safeParse({ ...delivery, mode: 'truck' }).success).toBe(true);
    expect(TripFlowSchema.safeParse({ ...walk, mode: 'bicycle' }).success).toBe(false);
    expect(TripFlowSchema.safeParse({ ...walk, maxDistanceM: 0 }).success).toBe(false);
  });
});

describe('inspect', () => {
  it('asks about an agent or a junction', () => {
    const agent = { type: 'inspect', requestId: 'i1', target: { kind: 'agent', agentId: 42 } };
    const node = { type: 'inspect', requestId: 'i2', target: { kind: 'node', nodeId: 'n7' } };
    expect(ToWorkerMessageSchema.safeParse(agent).success).toBe(true);
    expect(ToWorkerMessageSchema.safeParse(node).success).toBe(true);
    const zone = { type: 'inspect', requestId: 'i3', target: { kind: 'zone', zoneId: 'z1' } };
    expect(ToWorkerMessageSchema.safeParse(zone).success).toBe(false);
    const noId = { type: 'inspect', target: { kind: 'agent', agentId: 42 } };
    expect(ToWorkerMessageSchema.safeParse(noId).success).toBe(false);
  });

  it('answers with an agent, a junction, or gone', () => {
    const agent = {
      type: 'inspected',
      requestId: 'i1',
      tick: 120,
      result: {
        kind: 'agent',
        agentId: 42,
        activity: 'giving_way',
        reason: 'pedestrian',
        causeAgentId: 7,
        stoppedS: 4.5,
        trip: {
          purpose: 'commute',
          mode: 'car',
          fromZoneId: 'homes-1',
          toZoneId: 'park-1',
          elapsedS: 95,
          emptyRoadS: 70,
        },
      },
    };
    const node = {
      type: 'inspected',
      requestId: 'i2',
      tick: 120,
      result: {
        kind: 'node',
        nodeId: 'n7',
        control: 'signal',
        approaches: [
          { roadId: 'main-1', queued: 6, averageWaitS: 21, pedestriansWaiting: 2 },
          { roadId: 'elm-2', queued: 0, pedestriansWaiting: 0 },
        ],
      },
    };
    const gone = { type: 'inspected', requestId: 'i3', tick: 120, result: { kind: 'gone' } };
    for (const message of [agent, node, gone]) {
      expect(FromWorkerMessageSchema.safeParse(message).success).toBe(true);
    }
    const badActivity = { ...agent, result: { ...agent.result, activity: 'napping' } };
    expect(FromWorkerMessageSchema.safeParse(badActivity).success).toBe(false);
  });

  it('says why with a reason code, which may be left out', () => {
    const responder = {
      type: 'inspected',
      requestId: 'i4',
      tick: 300,
      result: { kind: 'agent', agentId: 9, activity: 'responding', reason: 'crash', stoppedS: 0 },
    };
    expect(FromWorkerMessageSchema.safeParse(responder).success).toBe(true);
    const driving = { kind: 'agent', agentId: 9, activity: 'driving', stoppedS: 0 };
    const noReason = { ...responder, result: driving };
    expect(FromWorkerMessageSchema.safeParse(noReason).success).toBe(true);
    const unknown = { ...responder, result: { ...responder.result, reason: 'bad_luck' } };
    expect(FromWorkerMessageSchema.safeParse(unknown).success).toBe(false);
  });

  it('shows a spotted chaos driver’s type and record', () => {
    const record = { type: 'red_light_runner', redsRun: 3, stopSignsRolled: 1, nearMisses: 2 };
    const runner = {
      type: 'inspected',
      requestId: 'i5',
      tick: 900,
      result: { kind: 'agent', agentId: 31, activity: 'driving', stoppedS: 0, chaos: record },
    };
    expect(FromWorkerMessageSchema.safeParse(runner).success).toBe(true);
    const bad = (chaos: unknown) =>
      FromWorkerMessageSchema.safeParse({ ...runner, result: { ...runner.result, chaos } }).success;
    expect(bad({ ...record, type: 'redLightRunner' })).toBe(false);
    expect(bad({ ...record, redsRun: -1 })).toBe(false);
    expect(bad({ ...record, nearMisses: 1.5 })).toBe(false);
    expect(bad({ type: 'speeder' })).toBe(false);
  });
});

describe('the spotted flag', () => {
  it('is bit 17, clear of the chaos type and every other flag', () => {
    expect(AgentFlag.spotted).toBe(1 << 17);
    expect(AgentFlag.spotted & AGENT_CHAOS_MASK).toBe(0);
    const others = Object.entries(AgentFlag)
      .filter(([name]) => name !== 'spotted')
      .reduce((sum, [, bit]) => sum | bit, 0);
    expect(AgentFlag.spotted & others).toBe(0);
    const flags = AgentFlag.chaos | AgentFlag.spotted | (ChaosType.speeder << AGENT_CHAOS_SHIFT);
    expect(Math.fround(flags)).toBe(flags);
    expect(agentChaosType(flags)).toBe(ChaosType.speeder);
  });
});
