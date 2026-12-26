import { describe, expect, it } from 'vitest';
import {
  DAY_S,
  FrameEventSchema,
  ScenarioSchema,
  TripsDemandSchema,
  type Scenario,
  type TripEnd,
  type TripFlow,
  type TripsDemand,
} from '../src/index';

const h = (hours: number) => Math.round(hours * 3600);
const homes: TripEnd = { landUses: ['residential'], size: 'population' };
const workplaces: TripEnd = {
  landUses: ['commercial', 'industrial', 'school', 'hospital'],
  size: 'jobs',
};
const schools: TripEnd = { landUses: ['school'], size: 'jobs' };
const shops: TripEnd = { landUses: ['commercial'], size: 'jobs' };

/**
 * The weekday shape decided on 2026-10-28: two peaks, school round trips at
 * both bells, errands through the day. With one job per two residents, the
 * 7:00–9:30 rush is about 58% commute, 22% school and 20% errand trips (round
 * trips count twice), close to the decided 60/20/20. The numbers are
 * illustrative; A11 sets and tunes the real default.
 */
const weekday: TripFlow[] = [
  {
    purpose: 'commute',
    from: homes,
    to: workplaces,
    tripsPerDay: 0.45,
    profile: [
      [h(6), 0],
      [h(7.5), 1],
      [h(8.5), 1],
      [h(9.5), 0.1],
      [h(11), 0],
    ],
    decayM: 1500,
  },
  {
    purpose: 'commute',
    from: workplaces,
    to: homes,
    // Per job: brings home the 0.45 per resident who left in the morning.
    tripsPerDay: 0.9,
    profile: [
      [h(14), 0],
      [h(15.5), 0.7],
      [h(17), 1],
      [h(18.5), 0.6],
      [h(20), 0],
    ],
    decayM: 1500,
  },
  {
    purpose: 'school',
    from: homes,
    to: schools,
    tripsPerDay: 0.07,
    profile: [
      [h(8.25), 0],
      [h(8.5), 1],
      [h(8.75), 0],
    ],
    decayM: 800,
    returnAfterS: 30,
  },
  {
    purpose: 'school',
    from: homes,
    to: schools,
    tripsPerDay: 0.07,
    profile: [
      [h(15), 0],
      [h(15.25), 1],
      [h(15.5), 0],
    ],
    decayM: 800,
    returnAfterS: 60,
  },
  {
    purpose: 'errand',
    from: homes,
    to: shops,
    tripsPerDay: 0.5,
    profile: [
      [h(7), 0.4],
      [h(9.5), 0.6],
      [h(12), 1],
      [h(14), 0.7],
      [h(17.5), 1],
      [h(21), 0],
    ],
    decayM: 1000,
    returnAfterS: 120,
  },
];

const demand: TripsDemand = { kind: 'trips', flows: weekday, maxAgents: 1000 };

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    version: 1,
    id: 'rush',
    titleKey: 'scenario.rush.title',
    mode: 'campaign',
    map: { kind: 'curated', mapId: 'test-town' },
    rulesPackId: 'ON-v1',
    seed: 7,
    demand,
    startTimeS: h(7),
    durationS: h(2.5),
    clockScale: 15,
    goals: [],
    ...overrides,
  };
}

const flow = weekday[0]!;

describe('trips demand', () => {
  it('accepts the decided weekday shape in a scenario', () => {
    expect(ScenarioSchema.safeParse(scenario()).success).toBe(true);
  });

  it('keeps fixed fleets, and the clock scale and agent limit optional', () => {
    const withoutClock = scenario();
    delete withoutClock.clockScale;
    expect(ScenarioSchema.safeParse(withoutClock).success).toBe(true);
    const fleet = scenario({ demand: { kind: 'fixed_fleet', agents: 10 } });
    expect(ScenarioSchema.safeParse(fleet).success).toBe(true);
    const unlimited = { ...demand };
    delete unlimited.maxAgents;
    expect(TripsDemandSchema.safeParse(unlimited).success).toBe(true);
  });

  it('takes an optional busyness above zero and up to 10', () => {
    for (const busyness of [0.5, 1, 10]) {
      expect(TripsDemandSchema.safeParse({ ...demand, busyness }).success).toBe(true);
    }
    for (const busyness of [0, -1, 10.5]) {
      expect(TripsDemandSchema.safeParse({ ...demand, busyness }).success).toBe(false);
    }
  });

  it('rejects an unknown demand kind and a clock slower than sim time', () => {
    const odd = { ...scenario(), demand: { kind: 'random', agents: 10 } };
    expect(ScenarioSchema.safeParse(odd).success).toBe(false);
    expect(ScenarioSchema.safeParse(scenario({ clockScale: 0.5 })).success).toBe(false);
  });

  it('rejects profiles whose times do not increase', () => {
    const profile: TripFlow['profile'] = [
      [h(8), 1],
      [h(8), 0],
    ];
    const result = TripsDemandSchema.safeParse({ ...demand, flows: [{ ...flow, profile }] });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['flows', 0, 'profile', 1, 0]);
  });

  it('rejects profiles that never rise above zero or leave the day', () => {
    const flat: TripFlow['profile'] = [
      [h(8), 0],
      [h(9), 0],
    ];
    const late: TripFlow['profile'] = [
      [h(23), 1],
      [DAY_S + 1, 0],
    ];
    const fractional: TripFlow['profile'] = [
      [h(8), 1],
      [h(9) + 0.5, 0],
    ];
    for (const profile of [flat, late, fractional]) {
      const flows = [{ ...flow, profile }];
      expect(TripsDemandSchema.safeParse({ ...demand, flows }).success).toBe(false);
    }
  });

  it('rejects an empty trip end and a wait longer than 30 minutes', () => {
    const noLandUse = { ...flow, to: { landUses: [], size: 'jobs' } };
    const longWait = { ...flow, returnAfterS: 1801 };
    for (const bad of [noLandUse, longWait]) {
      expect(TripsDemandSchema.safeParse({ ...demand, flows: [bad] }).success).toBe(false);
    }
  });
});

describe('frame game clock', () => {
  const frame = {
    type: 'frame',
    tick: 10,
    simTimeS: 1,
    agentCount: 0,
    agents: new ArrayBuffer(0),
    laneSignals: new ArrayBuffer(0),
  };

  it('is optional, and counts on past the first week', () => {
    expect(FrameEventSchema.safeParse(frame).success).toBe(true);
    const clockS = 9 * DAY_S + h(8);
    expect(FrameEventSchema.safeParse({ ...frame, clockS }).success).toBe(true);
    expect(FrameEventSchema.safeParse({ ...frame, clockS: -1 }).success).toBe(false);
  });
});
