import { describe, expect, it } from 'vitest';
import { DEFAULT_IDM, MAX_BRAKE, idmAcceleration } from '../src/idm';

const V0 = 13.9; // 50 km/h

describe('idmAcceleration', () => {
  it('accelerates at the maximum from rest on an open road', () => {
    expect(idmAcceleration(0, V0, Number.POSITIVE_INFINITY, 0, DEFAULT_IDM)).toBe(
      DEFAULT_IDM.maxAccel,
    );
  });

  it('stops accelerating at the desired speed', () => {
    expect(idmAcceleration(V0, V0, Number.POSITIVE_INFINITY, 0, DEFAULT_IDM)).toBeCloseTo(0, 10);
  });

  it('brakes when closing fast on a near leader', () => {
    expect(idmAcceleration(V0, V0, 10, V0, DEFAULT_IDM)).toBeLessThan(-DEFAULT_IDM.comfortDecel);
  });

  it('never brakes harder than the physical limit', () => {
    expect(idmAcceleration(V0, V0, 0, V0, DEFAULT_IDM)).toBe(-MAX_BRAKE);
  });

  it('slows only comfortably when well over the desired speed', () => {
    const acc = idmAcceleration(2 * V0, V0, Number.POSITIVE_INFINITY, 0, DEFAULT_IDM);
    expect(acc).toBeCloseTo(-DEFAULT_IDM.comfortDecel, 10);
    // Just over, it eases off gently as before.
    const near = idmAcceleration(1.05 * V0, V0, Number.POSITIVE_INFINITY, 0, DEFAULT_IDM);
    expect(near).toBeLessThan(0);
    expect(near).toBeGreaterThan(-DEFAULT_IDM.comfortDecel);
  });

  it('holds still behind a stopped leader at the minimum gap', () => {
    const acc = idmAcceleration(0, V0, DEFAULT_IDM.minGap, 0, DEFAULT_IDM);
    expect(acc).toBeCloseTo(0, 10);
  });
});
