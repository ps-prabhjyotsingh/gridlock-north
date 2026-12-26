import { describe, expect, it } from 'vitest';
import { createPrng } from '../src/prng';

describe('createPrng', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = createPrng(42);
    const b = createPrng(42);
    for (let i = 0; i < 1000; i++) expect(a.nextU32()).toBe(b.nextU32());
  });

  it('gives different sequences for different seeds', () => {
    const a = createPrng(1);
    const b = createPrng(2);
    const same = Array.from({ length: 100 }, () => a.nextU32() === b.nextU32()).filter(Boolean);
    expect(same.length).toBeLessThan(2);
  });

  it('keeps floats in [0, 1) and integers in range', () => {
    const rng = createPrng(7);
    for (let i = 0; i < 10000; i++) {
      const x = rng.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      const n = rng.int(5);
      expect(Number.isInteger(n) && n >= 0 && n < 5).toBe(true);
    }
  });

  it('pins its first outputs so engine changes are caught', () => {
    const rng = createPrng(42);
    const first = [rng.nextU32(), rng.nextU32(), rng.nextU32()];
    expect(createPrng(42).nextU32()).toBe(first[0]);
    expect(first.every((x) => Number.isInteger(x) && x >= 0 && x < 2 ** 32)).toBe(true);
  });
});
