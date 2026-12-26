import { describe, expect, it } from 'vitest';
import {
  classifyMovement,
  defaultArrows,
  laneCentrelines,
  laneConnections,
  laneOffsets,
  roadWidth,
} from '../src/index';

describe('lane layout', () => {
  it('keeps each direction right of the centreline on two-way roads', () => {
    expect(laneOffsets({ forward: 2, backward: 1, widthM: 3.5 })).toEqual({
      forward: [1.75, 5.25],
      backward: [1.75],
    });
  });

  it('centres a one-way road on its centreline', () => {
    expect(laneOffsets({ forward: 3, backward: 0, widthM: 3.5 })).toEqual({
      forward: [-3.5, 0, 3.5],
      backward: [],
    });
    expect(roadWidth({ forward: 3, backward: 0, widthM: 3.5 })).toBe(10.5);
  });

  it('builds lane centrelines in each direction of travel, cut back from both junctions', () => {
    const lanes = laneCentrelines(
      [
        [0, 0],
        [100, 0],
      ],
      { forward: 1, backward: 1, widthM: 3.5 },
      10,
      20,
    );
    // Eastbound keeps south (+y); westbound keeps north.
    expect(lanes).toEqual({
      forward: [
        [
          [10, 1.75],
          [80, 1.75],
        ],
      ],
      backward: [
        [
          [80, -1.75],
          [10, -1.75],
        ],
      ],
    });
  });

  it('gives up when the junctions leave no road between them', () => {
    const layout = { forward: 1, backward: 1, widthM: 3.5 };
    expect(
      laneCentrelines(
        [
          [0, 0],
          [10, 0],
        ],
        layout,
        6,
        6,
      ),
    ).toBeNull();
  });
});

describe('movements', () => {
  it('classifies turns with +y pointing south', () => {
    expect(classifyMovement([1, 0], [0, 1])).toBe('right');
    expect(classifyMovement([1, 0], [0, -1])).toBe('left');
    expect(classifyMovement([1, 0], [1, 0])).toBe('through');
    expect(classifyMovement([1, 0], [1, 0.2])).toBe('through');
    expect(classifyMovement([1, 0], [-1, 0])).toBe('u_turn');
  });

  it('gives default arrows: everything for one lane, turns on the outer lanes', () => {
    expect(defaultArrows(1)).toEqual([['left', 'through', 'right']]);
    expect(defaultArrows(3)).toEqual([['left', 'through'], ['through'], ['through', 'right']]);
  });

  it('pairs left turns from the left edge and other movements from the right edge', () => {
    const two = defaultArrows(2);
    expect(laneConnections(two, 'left', 2)).toEqual([[0, 0]]);
    expect(laneConnections(two, 'through', 2)).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(laneConnections(two, 'right', 2)).toEqual([[1, 1]]);
    expect(laneConnections(defaultArrows(1), 'through', 2)).toEqual([[0, 1]]);
  });

  it('merges extra lanes into the nearest one, and connects nothing to no lanes', () => {
    const allThrough = [['through'], ['through'], ['through']] as const;
    expect(laneConnections(allThrough, 'through', 2)).toEqual([
      [0, 0],
      [1, 0],
      [2, 1],
    ]);
    expect(laneConnections(allThrough, 'through', 0)).toEqual([]);
  });
});
