import type { NetworkLane, NetworkRoad, Point } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  bayFits,
  changedDirection,
  laneEdits,
  laneRows,
  stepBay,
  toggleArrow,
  travelCompass,
  validLanes,
} from '../src/editor/lanes';

// The lanes card's grid (B27; 03-components.md › Lanes).

const bay: NetworkLane = { arrows: ['left'], bayLengthM: 30 };

describe('the grid’s rows', () => {
  it('names bays as bays and numbers the full lanes among themselves, from the left', () => {
    const rows = laneRows([bay, {}, {}, { arrows: ['right'], bayLengthM: 20 }]);
    expect(rows.map((row) => [row.index, row.bay, row.number])).toEqual([
      [0, true, null],
      [1, false, 1],
      [2, false, 2],
      [3, true, null],
    ]);
  });

  it('shows each lane’s arrows: its own, or the sim’s defaults for its place', () => {
    // On defaults the leftmost full lane turns left and the rightmost turns right.
    expect(laneRows([{}, {}, {}]).map((row) => row.arrows)).toEqual([
      ['left', 'through'],
      ['through'],
      ['through', 'right'],
    ]);
    expect(laneRows([{}]).map((row) => row.arrows)).toEqual([['left', 'through', 'right']]);
    expect(laneRows([bay, { arrows: ['through'] }]).map((row) => row.arrows)).toEqual([
      ['left'],
      ['through'],
    ]);
  });
});

describe('a cell’s toggle', () => {
  it('turns one arrow on or off, keeps left-through-right order, and makes the lane’s arrows its own', () => {
    const lanes: NetworkLane[] = [{}, {}];
    // Lane 2 is through and right by default: turning left on gives all three, in order.
    expect(toggleArrow(lanes, 1, 'left')).toEqual([{}, { arrows: ['left', 'through', 'right'] }]);
    expect(toggleArrow(lanes, 1, 'right')).toEqual([{}, { arrows: ['through'] }]);
    // The other lane and the input are left as they were.
    expect(lanes).toEqual([{}, {}]);
  });

  it('never leaves a lane with no way to go', () => {
    expect(toggleArrow([bay, {}], 0, 'left')).toBeNull();
    expect(toggleArrow([{ arrows: ['through'] }], 0, 'through')).toBeNull();
    // Swapping a bay's turn takes two presses: on, then off.
    const both = toggleArrow([bay, {}], 0, 'through')!;
    expect(both[0]).toEqual({ arrows: ['left', 'through'], bayLengthM: 30 });
    expect(toggleArrow(both, 0, 'left')![0]).toEqual({ arrows: ['through'], bayLengthM: 30 });
  });

  it('gives lanes the worker’s rules accept', () => {
    for (const arrow of ['left', 'through', 'right'] as const) {
      for (const index of [0, 1, 2]) {
        const next = toggleArrow([bay, {}, {}], index, arrow);
        if (next) expect(validLanes(next), `${arrow} on lane ${index}`).toBe(true);
      }
    }
  });
});

describe('a bay’s length', () => {
  it('says how many cars fit, as the sim queues them (6.5 m a car), and never none', () => {
    expect(bayFits(36)).toBe(5);
    expect(bayFits(30)).toBe(4);
    // Codex's case: the sim admits three cars to a 20 m bay.
    expect(bayFits(20)).toBe(3);
    expect(bayFits(10)).toBe(1);
    expect(bayFits(5)).toBe(1);
  });

  it('steps a metre at a time, or several, so every whole length can be set', () => {
    expect(stepBay(30, 1, 300)).toBe(31);
    expect(stepBay(36, -1, 300)).toBe(35);
    expect(stepBay(30, 5, 300)).toBe(35);
    expect(stepBay(30, 6, 300)).toBe(36);
    // A length that isn't whole (set before, or by the sim) comes to the next whole metre, not past it.
    expect(stepBay(32.4, 1, 300)).toBe(33);
    expect(stepBay(32.4, -1, 300)).toBe(32);
  });

  it('stops at 10 m and at the road’s length', () => {
    expect(stepBay(10, -1, 300)).toBe(10);
    expect(stepBay(12, -5, 300)).toBe(10);
    expect(stepBay(60, 5, 62.7)).toBe(62);
    expect(stepBay(62, 1, 62.7)).toBe(62);
    // A road too short for any bay still answers the minimum; the worker refuses it.
    expect(stepBay(10, 1, 4)).toBe(10);
  });
});

describe('which way a road’s lanes go', () => {
  const east: Point[] = [
    [0, 0],
    [200, 10],
  ];
  const south: Point[] = [
    [0, 0],
    [30, 50],
    [40, 300],
  ];

  it('names each direction of travel by the compass, with +y south', () => {
    expect(travelCompass(east, 'forward')).toBe('east');
    expect(travelCompass(east, 'backward')).toBe('west');
    expect(travelCompass(south, 'forward')).toBe('south');
    expect(travelCompass(south, 'backward')).toBe('north');
  });

  const road = {
    id: 'r',
    forward: [{}],
    backward: [{}],
  } as unknown as NetworkRoad;

  it('finds the one direction a priced edit changes, so the card can show it', () => {
    // An edit to one direction is sent as both directions' lanes: only one differs.
    expect(changedDirection(road, laneEdits(road, 'backward', [{}, {}]).edits)).toBe('backward');
    expect(changedDirection(road, laneEdits(road, 'forward', [bay, {}]).edits)).toBe('forward');
  });

  it('answers nothing for no change, both changed, or another road’s edit', () => {
    expect(changedDirection(road, [])).toBeNull();
    expect(changedDirection(road, laneEdits(road, 'forward', [{}]).edits)).toBeNull();
    expect(
      changedDirection(road, [
        { op: 'setLanes', roadId: 'r', direction: 'forward', lanes: [{}, {}] },
        { op: 'setLanes', roadId: 'r', direction: 'backward', lanes: [{}, {}] },
      ]),
    ).toBeNull();
    expect(
      changedDirection(road, [
        { op: 'setLanes', roadId: 'other', direction: 'forward', lanes: [{}, {}] },
      ]),
    ).toBeNull();
  });
});
