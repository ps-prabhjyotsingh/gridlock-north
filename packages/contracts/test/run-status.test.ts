import { describe, expect, it } from 'vitest';
import {
  EditRejectReasonSchema,
  FromWorkerMessageSchema,
  GoalSchema,
  contractJsonSchemas,
} from '../src/index';

const issues = (message: unknown): string[] => {
  const result = FromWorkerMessageSchema.safeParse(message);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

const status = {
  type: 'runStatus',
  tick: 3000,
  gridlock: 0.42,
  money: 2_360_000,
  spent: 40_000,
  goals: [
    { id: 'trips', value: 232.5, met: true },
    { id: 'calm', value: 0.61, met: false },
    { id: 'thrift', value: 40_000, met: true },
  ],
};

describe('run status', () => {
  it('carries the meter, the money and each goal’s progress', () => {
    expect(issues(status)).toEqual([]);
  });

  it('leaves money out without a budget, and a goal’s value out before there is one', () => {
    expect(issues({ ...status, money: undefined })).toEqual([]);
    expect(issues({ ...status, goals: [{ id: 'trips', met: false }] })).toEqual([]);
    expect(issues({ ...status, goals: [] })).toEqual([]);
  });

  it('lets spending go below zero when removals refund more than was built, but never money', () => {
    expect(issues({ ...status, spent: -12_000, money: 2_412_000 })).toEqual([]);
    expect(issues({ ...status, money: -1 })).not.toEqual([]);
  });

  it('keeps the meter between 0 and 1, and each goal listed once', () => {
    expect(issues({ ...status, gridlock: 1 })).toEqual([]);
    expect(issues({ ...status, gridlock: 1.01 })).not.toEqual([]);
    expect(issues({ ...status, gridlock: -0.1 })).not.toEqual([]);
    const twice = [status.goals[0], status.goals[0]];
    expect(issues({ ...status, goals: twice })).toEqual(['A goal is listed once']);
    const four = [...status.goals, { id: 'extra', met: true }];
    expect(issues({ ...status, goals: four })).not.toEqual([]);
  });

  it('ends a finished run with one star per goal met', () => {
    expect(issues({ ...status, ended: { reason: 'finished', stars: 2 } })).toEqual([]);
    expect(issues({ ...status, ended: { reason: 'finished', stars: 3 } })).toEqual([
      'A finished run earns one star for each goal met',
    ]);
  });

  it('ends a run lost to gridlock with no stars', () => {
    const full = { ...status, gridlock: 1 };
    expect(issues({ ...full, ended: { reason: 'gridlock', stars: 0 } })).toEqual([]);
    expect(issues({ ...full, ended: { reason: 'gridlock', stars: 2 } })).toEqual([
      'A run lost to gridlock earns no stars',
    ]);
    expect(issues({ ...full, ended: { reason: 'out_of_money', stars: 0 } })).not.toEqual([]);
    // Lost to gridlock means the meter is full.
    expect(issues({ ...status, ended: { reason: 'gridlock', stars: 0 } })).toEqual([
      'A run is lost to gridlock only when the meter is full',
    ]);
  });
});

describe('goals and refusals for money and gridlock', () => {
  const goal = { id: 'g', labelKey: 'goal.g' };
  const ok = (value: unknown): boolean => GoalSchema.safeParse(value).success;

  it('gives every goal but "no crashes" a target it can be judged against', () => {
    expect(ok({ ...goal, kind: 'max_gridlock', target: 0.5 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_spend', target: 500_000 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_trip_delay_share', target: 0.5 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_average_trip_time_s', target: 240 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_emergency_response_s', target: 360 })).toBe(true);
    expect(ok({ ...goal, kind: 'no_crashes' })).toBe(true);
    for (const kind of [
      'max_gridlock',
      'max_spend',
      'max_trip_delay_share',
      'max_average_trip_time_s',
      'max_emergency_response_s',
    ]) {
      expect(ok({ ...goal, kind }), kind).toBe(false);
      expect(ok({ ...goal, kind, target: -1 }), kind).toBe(false);
    }
    expect(ok({ ...goal, kind: 'max_fun', target: 1 })).toBe(false);
  });

  it('keeps each target in its range', () => {
    // The meter runs from 0 to 1.
    expect(ok({ ...goal, kind: 'max_gridlock', target: 0 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_gridlock', target: 1 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_gridlock', target: 1.5 })).toBe(false);
    // "No money at all" and "traffic adds nothing" are goals; a trip of no seconds isn't.
    expect(ok({ ...goal, kind: 'max_spend', target: 0 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_trip_delay_share', target: 0 })).toBe(true);
    // A share has no upper limit: "traffic adds no more than 25 times" is lenient, not wrong.
    expect(ok({ ...goal, kind: 'max_trip_delay_share', target: 25 })).toBe(true);
    expect(ok({ ...goal, kind: 'max_average_trip_time_s', target: 0 })).toBe(false);
    expect(ok({ ...goal, kind: 'max_emergency_response_s', target: 0 })).toBe(false);
  });

  it('adds refusals for an edit the player can’t afford and for an edit after the run ended', () => {
    for (const reason of ['over_budget', 'run_ended']) {
      expect(EditRejectReasonSchema.safeParse(reason).success).toBe(true);
      // The batch is refused as a whole: the index is its last edit's.
      const refused = { type: 'editRejected', requestId: 'e1', reason, editIndex: 2 };
      expect(issues(refused)).toEqual([]);
    }
  });

  it('exports the new event and goals in the JSON Schema', () => {
    const text = JSON.stringify(contractJsonSchemas().FromWorkerMessage);
    for (const name of ['runStatus', 'gridlock', 'over_budget', 'run_ended']) {
      expect(text).toContain(name);
    }
    const scenario = JSON.stringify(contractJsonSchemas().Scenario);
    for (const kind of ['max_gridlock', 'max_spend', 'max_trip_delay_share', 'no_crashes']) {
      expect(scenario).toContain(kind);
    }
  });
});
