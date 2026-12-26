import type { Point } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  dedupe,
  intersectLines,
  offsetPolyline,
  offsetPolylineAlong,
  pointAt,
  polylineLength,
  pseudoAngle,
  rightNormal,
  trimPolyline,
} from '../src/index';

/** Compare points to within floating-point noise. */
function expectPoints(actual: readonly Point[], expected: readonly Point[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((point, i) => {
    expect(point[0]).toBeCloseTo(expected[i]![0], 9);
    expect(point[1]).toBeCloseTo(expected[i]![1], 9);
  });
}

const L: Point[] = [
  [0, 0],
  [10, 0],
  [10, 10],
];

describe('vectors', () => {
  it('puts the right of east to the south, since +y points south', () => {
    expectPoints([rightNormal([1, 0])], [[0, 1]]);
  });

  it('orders compass directions clockwise on screen', () => {
    const clockwise: Point[] = [
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
      [0, -1],
      [1, -1],
    ];
    const angles = clockwise.map(pseudoAngle);
    for (let i = 1; i < angles.length; i++) expect(angles[i]).toBeGreaterThan(angles[i - 1]!);
  });

  it('intersects lines, and reports parallel ones as null', () => {
    expect(intersectLines([0, 0], [1, 0], [5, -3], [0, 1])).toEqual({ t: 5, u: 3 });
    expect(intersectLines([0, 0], [1, 0], [0, 2], [-1, 0])).toBeNull();
  });
});

describe('polylines', () => {
  it('measures length and finds points and directions along it', () => {
    expect(polylineLength(L)).toBe(20);
    const at = pointAt(L, 15);
    expectPoints(
      [at.point, at.dir],
      [
        [10, 5],
        [0, 1],
      ],
    );
    expectPoints(
      [pointAt(L, -4).point, pointAt(L, 99).point],
      [
        [0, 0],
        [10, 10],
      ],
    );
  });

  it('trims both ends, keeping the corners in between', () => {
    expectPoints(trimPolyline(L, 5, 5)!, [
      [5, 0],
      [10, 0],
      [10, 5],
    ]);
    expect(trimPolyline(L, 12, 8)).toBeNull();
  });

  it('drops repeated points', () => {
    expect(
      dedupe([
        [0, 0],
        [0, 0],
        [1, 0],
        [1, 0],
      ]),
    ).toEqual([
      [0, 0],
      [1, 0],
    ]);
  });

  it('offsets a straight line to either side', () => {
    const line: Point[] = [
      [0, 0],
      [10, 0],
    ];
    expectPoints(offsetPolyline(line, 1), [
      [0, 1],
      [10, 1],
    ]);
    expectPoints(offsetPolyline(line, -1), [
      [0, -1],
      [10, -1],
    ]);
  });

  it('meets at an exact miter on a right-angle corner', () => {
    expectPoints(offsetPolyline(L, 1), [
      [0, 1],
      [9, 1],
      [9, 10],
    ]);
  });

  it('bevels a path that doubles back instead of failing', () => {
    expectPoints(
      offsetPolyline(
        [
          [0, 0],
          [10, 0],
          [0, 0],
        ],
        1,
      ),
      [
        [0, 1],
        [10, 1],
        [10, -1],
        [0, -1],
      ],
    );
  });

  it('changes the offset linearly between stops, holding it beyond them', () => {
    const line: Point[] = [
      [0, 0],
      [100, 0],
    ];
    expectPoints(
      offsetPolylineAlong(line, [
        [0, 1],
        [60, 1],
        [80, 3],
      ]),
      [
        [0, 1],
        [60, 1],
        [80, 3],
        [100, 3],
      ],
    );
  });

  it('keeps a corner inside a change of offset', () => {
    // Shifting from 1 to 3 over 10 m to 30 m, with the right-angle corner at 20 m (offset 2).
    const shifted = offsetPolylineAlong(
      L.map(([x, y]): Point => [x * 2, y * 2]),
      [
        [10, 1],
        [30, 3],
      ],
    );
    expectPoints(shifted, [
      [0, 1],
      [10, 1],
      [18, 2],
      [17, 10],
      [17, 20],
    ]);
  });

  it('matches offsetPolyline when the offset never changes', () => {
    expect(offsetPolylineAlong(L, [[0, 1.5]])).toEqual(offsetPolyline(L, 1.5));
  });
});
