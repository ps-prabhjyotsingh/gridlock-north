import { describe, expect, it } from 'vitest';
import {
  FromWorkerMessageSchema,
  JunctionCauseSchema,
  MAX_HINT_PINS,
  contractJsonSchemas,
} from '../src/index';

const ok = (message: unknown): boolean => FromWorkerMessageSchema.safeParse(message).success;

describe('junction causes', () => {
  it('name one of three causes, each with what the sentence needs', () => {
    expect(
      JunctionCauseSchema.safeParse({ kind: 'leftTurnStarved', roadId: 'king-1' }).success,
    ).toBe(true);
    expect(JunctionCauseSchema.safeParse({ kind: 'spillback', fromNodeId: 'n8' }).success).toBe(
      true,
    );
    expect(
      JunctionCauseSchema.safeParse({ kind: 'longRed', roadId: 'elm-2', waitS: 100 }).success,
    ).toBe(true);
  });

  it('refuse a cause without its road, junction or wait, and unknown causes', () => {
    expect(JunctionCauseSchema.safeParse({ kind: 'leftTurnStarved' }).success).toBe(false);
    expect(JunctionCauseSchema.safeParse({ kind: 'spillback', roadId: 'king-1' }).success).toBe(
      false,
    );
    expect(JunctionCauseSchema.safeParse({ kind: 'longRed', roadId: 'elm-2' }).success).toBe(false);
    expect(
      JunctionCauseSchema.safeParse({ kind: 'longRed', roadId: 'elm-2', waitS: 0 }).success,
    ).toBe(false);
    expect(JunctionCauseSchema.safeParse({ kind: 'left_turn_starved', roadId: 'k' }).success).toBe(
      false,
    );
    expect(JunctionCauseSchema.safeParse({ kind: 'busy' }).success).toBe(false);
  });

  it('ride on an inspected junction, and may be left out', () => {
    const node = {
      type: 'inspected',
      requestId: 'i2',
      tick: 120,
      result: {
        kind: 'node',
        nodeId: 'n7',
        control: 'signal',
        approaches: [{ roadId: 'king-1', queued: 18, averageWaitS: 100, pedestriansWaiting: 3 }],
      },
    };
    expect(ok(node)).toBe(true);
    const starved = { kind: 'leftTurnStarved', roadId: 'king-1' };
    expect(ok({ ...node, result: { ...node.result, cause: starved } })).toBe(true);
    expect(ok({ ...node, result: { ...node.result, cause: { kind: 'busy' } } })).toBe(false);
  });
});

describe('hint pins', () => {
  const hints = {
    type: 'hints',
    tick: 900,
    pins: [
      { nodeId: 'n7', cause: { kind: 'leftTurnStarved', roadId: 'king-1' } },
      { nodeId: 'n8', cause: { kind: 'spillback', fromNodeId: 'n7' } },
      { nodeId: 'n3' },
    ],
  };

  it('list up to three junctions, with a cause or as a busy corner', () => {
    expect(MAX_HINT_PINS).toBe(3);
    expect(ok(hints)).toBe(true);
    expect(ok({ ...hints, pins: [] })).toBe(true);
  });

  it('refuse a fourth pin, and a junction listed twice', () => {
    expect(ok({ ...hints, pins: [...hints.pins, { nodeId: 'n9' }] })).toBe(false);
    expect(ok({ ...hints, pins: [{ nodeId: 'n7' }, { nodeId: 'n7' }] })).toBe(false);
  });
});

describe('junction delays', () => {
  const delays = {
    type: 'junctionDelays',
    tick: 1240,
    run: { seed: 7, editsHash: '9f2c41aa' },
    minute: 30,
    junctions: [
      { nodeId: 'n7', trips: 12, throughS: 1920, delayS: 1500 },
      { nodeId: 'n8', trips: 3, throughS: 54.5, delayS: 0 },
    ],
  };

  it('carry a run key, a game minute and each junction’s trips and times', () => {
    expect(ok(delays)).toBe(true);
    expect(ok({ ...delays, minute: 0, junctions: [] })).toBe(true);
  });

  it('need the run key whole', () => {
    expect(ok({ ...delays, run: { seed: 7 } })).toBe(false);
    expect(ok({ ...delays, run: { editsHash: '9f2c41aa' } })).toBe(false);
    expect(ok({ ...delays, run: { seed: -1, editsHash: '9f2c41aa' } })).toBe(false);
    expect(ok({ ...delays, run: { seed: 7, editsHash: '' } })).toBe(false);
  });

  it('refuse an entry with no trips, more delay than time, or a repeated junction', () => {
    const entry = delays.junctions[0]!;
    expect(ok({ ...delays, junctions: [{ ...entry, trips: 0 }] })).toBe(false);
    expect(ok({ ...delays, junctions: [{ ...entry, delayS: 2000 }] })).toBe(false);
    expect(ok({ ...delays, junctions: [{ ...entry, throughS: -1 }] })).toBe(false);
    expect(ok({ ...delays, junctions: [{ ...entry, throughS: 0, delayS: 0 }] })).toBe(false);
    expect(ok({ ...delays, junctions: [entry, entry] })).toBe(false);
    expect(ok({ ...delays, minute: -1 })).toBe(false);
  });
});

describe('JSON Schema export', () => {
  it('includes the new worker events', () => {
    const text = JSON.stringify(contractJsonSchemas().FromWorkerMessage);
    for (const name of ['hints', 'junctionDelays', 'leftTurnStarved', 'longRed', 'editsHash']) {
      expect(text).toContain(name);
    }
  });
});
