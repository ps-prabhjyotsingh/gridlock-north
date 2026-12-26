/**
 * Seeded pseudo-random numbers (sfc32, seeded through splitmix32). Integer
 * maths only, so every JavaScript engine produces the same sequence.
 */
export interface Prng {
  /** Next unsigned 32-bit integer. */
  nextU32(): number;
  /** Next float in [0, 1). */
  next(): number;
  /** Integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
  /** Float in [min, max). */
  range(min: number, max: number): number;
}

export function createPrng(seed: number): Prng {
  let mix = seed >>> 0;
  const splitmix32 = (): number => {
    mix = (mix + 0x9e3779b9) | 0;
    let z = mix;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };

  let a = splitmix32();
  let b = splitmix32();
  let c = splitmix32();
  let d = splitmix32();

  const nextU32 = (): number => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };

  for (let i = 0; i < 12; i++) nextU32();

  const next = (): number => nextU32() / 4294967296;

  return {
    nextU32,
    next,
    int: (maxExclusive) => Math.floor(next() * maxExclusive),
    range: (min, max) => min + next() * (max - min),
  };
}

/** A well-mixed 32-bit hash of two integers. */
export function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * A random number in [0, 1) fixed by a key and a count instead of drawn from
 * a stream: a key's n-th number is the same whatever was drawn before it, and
 * whenever. Drivers draw this way, each from its own key, so an edit that
 * changes when cars set off or meet never changes who they are or the chances
 * they take; a stream shared by all cars would hand the same numbers to
 * different cars.
 */
export function keyedRandom(key: number, n: number): number {
  return mix(key, n) / 4294967296;
}
