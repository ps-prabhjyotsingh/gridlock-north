import { expect, it } from 'vitest';
import { intersectLines } from '../src/editor/vector';

it('finds crossing segments in units of each direction vector', () => {
  expect(intersectLines([0, 0], [8, 0], [2, -3], [0, 6])).toEqual({ t: 0.25, u: 0.5 });
});

it('includes segments touching at an end', () => {
  expect(intersectLines([0, 0], [8, 0], [8, 0], [0, 6])).toEqual({ t: 1, u: 0 });
});

it('returns null for parallel segments', () => {
  expect(intersectLines([0, 0], [8, 0], [0, 3], [8, 0])).toBeNull();
});

it('returns null for collinear segments', () => {
  expect(intersectLines([0, 0], [8, 0], [2, 0], [8, 0])).toBeNull();
});
