import { describe, expect, it } from 'vitest';
import { AGENT_FRAME_FIELDS, AGENT_FRAME_STRIDE, type FrameEvent } from '@gridlock/contracts';
import { decodeFrame, interpolateHeading, interpolationAlpha, lerp } from '../src/rendering/frames';

describe('frame decoding', () => {
  const frame: FrameEvent = {
    type: 'frame',
    tick: 0,
    simTimeS: 0,
    agentCount: 2,
    agents: new Float32Array([42, 10, 20, 0.5, 8, 0, 1, 0, 7, 30, 40, -0.5, 9, 1, 2, 3]).buffer,
    laneSignals: new ArrayBuffer(0),
  };
  it('decodes the contract stride and field order, keyed by stable id', () => {
    expect(AGENT_FRAME_STRIDE).toBe(8);
    expect(AGENT_FRAME_FIELDS).toEqual([
      'id',
      'x',
      'y',
      'heading',
      'speed',
      'kind',
      'flags',
      'emote',
    ]);
    const decoded = decodeFrame(frame, 123);
    expect(decoded.arrivedAt).toBe(123);
    expect(decoded.agents.get(42)).toEqual({
      id: 42,
      x: 10,
      y: 20,
      heading: 0.5,
      speed: 8,
      kind: 0,
      flags: 1,
      emote: 0,
    });
    expect(decoded.agents.get(7)).toEqual({
      id: 7,
      x: 30,
      y: 40,
      heading: -0.5,
      speed: 9,
      kind: 1,
      flags: 2,
      emote: 3,
    });
  });
  it('rejects incomplete frames', () => {
    expect(() => decodeFrame({ ...frame, agentCount: 3 }, 0)).toThrow();
  });
});

describe('interpolation', () => {
  it('clamps alpha and respects each speed and pause', () => {
    expect(interpolationAlpha(90, 100, 1)).toBe(0);
    expect(interpolationAlpha(100, 100, 1)).toBe(0);
    expect(interpolationAlpha(150, 100, 1)).toBe(0.5);
    expect(interpolationAlpha(125, 100, 2)).toBe(0.5);
    expect(interpolationAlpha(112.5, 100, 4)).toBe(0.5);
    expect(interpolationAlpha(500, 100, 4)).toBe(1);
    expect(interpolationAlpha(100, 100, 0)).toBe(1);
    expect(lerp(10, 30, 0.5)).toBe(20);
  });
  it('takes the short path in both directions around the circle', () => {
    expect(interpolateHeading(Math.PI - 0.1, -Math.PI + 0.1, 0.5)).toBeCloseTo(Math.PI);
    expect(interpolateHeading(-Math.PI + 0.1, Math.PI - 0.1, 0.5)).toBeCloseTo(-Math.PI);
    expect(interpolateHeading(2 * Math.PI - 0.2, 0.2, 0.5)).toBeCloseTo(2 * Math.PI);
    expect(interpolateHeading(0, 1, 0)).toBe(0);
    expect(interpolateHeading(0, 1, 1)).toBe(1);
  });
});
