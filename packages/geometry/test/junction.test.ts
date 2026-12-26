import type { Point } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_JUNCTION_MARGIN_M,
  MAX_SETBACK_HALF_WIDTHS,
  circlePoints,
  distance,
  junctionShape,
  roundaboutRing,
  turnCurve,
  type RoadEnd,
} from '../src/index';

const EAST: Point = [1, 0];
const SOUTH: Point = [0, 1];
const WEST: Point = [-1, 0];
const NORTH: Point = [0, -1];
const M = DEFAULT_JUNCTION_MARGIN_M;

/** Shoelace area; positive when the polygon runs clockwise on screen (+y south). */
function signedArea(points: readonly Point[]): number {
  let sum = 0;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  });
  return sum / 2;
}

const end = (dir: Point, halfWidth = 3.5): RoadEnd => ({ dir, halfWidth });

describe('junction shapes', () => {
  it('stops each road of a four-way cross clear of the crossing road', () => {
    const shape = junctionShape([0, 0], [end(EAST), end(SOUTH), end(WEST), end(NORTH)]);
    expect(shape.setbacks).toEqual([3.5 + M, 3.5 + M, 3.5 + M, 3.5 + M]);
    expect(shape.outline).toHaveLength(8);
    expect(signedArea(shape.outline)).toBeGreaterThan(0);
  });

  it('sets back by the other road’s width when the roads differ', () => {
    const wide = 7;
    const shape = junctionShape([0, 0], [end(EAST, wide), end(SOUTH), end(WEST, wide), end(NORTH)]);
    expect(shape.setbacks).toEqual([3.5 + M, wide + M, 3.5 + M, wide + M]);
  });

  it('handles a T-junction and keeps the input order', () => {
    const shape = junctionShape([50, 50], [end(SOUTH), end(WEST), end(EAST)]);
    expect(shape.setbacks).toEqual([3.5 + M, 3.5 + M, 3.5 + M]);
    expect(shape.outline).toHaveLength(6);
  });

  it('needs no junction for a straight continuation or a dead end', () => {
    expect(junctionShape([0, 0], [end(EAST), end(WEST)])).toEqual({
      setbacks: [0, 0],
      outline: [],
    });
    expect(junctionShape([0, 0], [end(EAST)])).toEqual({ setbacks: [0], outline: [] });
  });

  it('caps the setback when two roads meet at a hair-thin angle', () => {
    const shape = junctionShape([0, 0], [end(EAST), end([1, 1e-7])]);
    expect(shape.setbacks).toEqual([
      MAX_SETBACK_HALF_WIDTHS * 3.5 + M,
      MAX_SETBACK_HALF_WIDTHS * 3.5 + M,
    ]);
  });

  it('rounds a right-angle bend', () => {
    expect(junctionShape([0, 0], [end(EAST), end(SOUTH)]).setbacks).toEqual([3.5 + M, 3.5 + M]);
  });
});

describe('turn curves', () => {
  it('is a straight line when the ends line up', () => {
    expect(turnCurve([0, 0], EAST, [10, 0], EAST)).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });

  it('honours an arrival heading that points back along the chord', () => {
    const curve = turnCurve([0, 0], EAST, [10, 0], WEST);
    expect(curve.length).toBeGreaterThan(2);
    expect(curve.at(-1)).toEqual([10, 0]);
    // The path overshoots and comes back, so it arrives heading west.
    expect(curve.at(-2)![0]).toBeGreaterThan(10);
  });

  it('follows a quarter circle closely on a right turn', () => {
    // East-bound to south-bound round a corner centred at (0, 10), radius 10.
    const curve = turnCurve([0, 0], EAST, [10, 10], SOUTH);
    expect(curve).toHaveLength(9);
    expect(curve[0]).toEqual([0, 0]);
    expect(curve.at(-1)).toEqual([10, 10]);
    for (const point of curve) expect(Math.abs(distance(point, [0, 10]) - 10)).toBeLessThan(0.05);
  });

  it('gives identical points every time', () => {
    expect(turnCurve([3, 4], EAST, [20, -9], NORTH)).toEqual(
      turnCurve([3, 4], EAST, [20, -9], NORTH),
    );
  });
});

describe('circles and roundabouts', () => {
  it('spaces 32 points evenly at the exact radius, clockwise from east', () => {
    const points = circlePoints([100, 50], 12);
    expect(points).toHaveLength(32);
    expect(points[0]).toEqual([112, 50]);
    expect(points[1]![1]).toBeGreaterThan(50);
    const gaps = points.map((p, i) => distance(p, points[(i + 1) % points.length]!));
    for (const point of points)
      expect(Math.abs(distance(point, [100, 50]) - 12)).toBeLessThan(1e-12);
    for (const gap of gaps) expect(Math.abs(gap - gaps[0]!)).toBeLessThan(1e-9);
  });

  it('runs a roundabout ring anticlockwise and closes it', () => {
    const ring = roundaboutRing([0, 0], 10);
    expect(ring).toHaveLength(33);
    expect(ring.at(-1)).toEqual(ring[0]);
    expect(ring[1]![1]).toBeLessThan(0);
    expect(signedArea(ring.slice(0, -1))).toBeLessThan(0);
  });
});
