import type { HintPin, InspectedNode, JunctionCause, LaneGraph } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import type { EditorMap } from '../src/editor/selection';
import { approachRows, junctionName, junctionWhy, pinLabel, waitClock } from '../src/editor/why';
import { t } from '../src/i18n/play';
import { PIN_PATHS, pinColor, pinKind, pinMarkColor } from '../src/rendering/pins';

// King St (an arterial) crosses Main St (a collector) at `c`; a nameless
// local road, as a player would draw one, runs from `c` to `x`.
const road = (
  id: string,
  from: string,
  to: string,
  klass: 'arterial' | 'collector' | 'local',
  name?: string,
) => ({
  id,
  class: klass,
  speedLimitKmh: 50,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  ...(name ? { name } : {}),
});
const node = (id: string, x: number, y: number) => ({
  id,
  position: [x, y] as [number, number],
  control: 'none' as const,
});
const map = {
  graph: { lanes: [], roads: [], nodes: [] } as unknown as LaneGraph,
  network: {
    version: 1,
    bounds: { minX: -300, minY: -300, maxX: 300, maxY: 300 },
    nodes: [
      node('c', 0, 0),
      node('w', -200, 0),
      node('e', 200, 0),
      node('n', 0, -200),
      node('x', 150, 150),
      node('lone', 250, 250),
    ],
    roads: [
      road('main-n', 'c', 'n', 'collector', 'Main St'),
      road('king-w', 'w', 'c', 'arterial', 'King St'),
      road('king-e', 'c', 'e', 'arterial', 'King St'),
      road('drawn', 'c', 'x', 'local'),
      road('drawn-2', 'x', 'lone', 'local'),
    ],
    zones: [],
  },
} as unknown as EditorMap;

const inspected = (
  approaches: InspectedNode['approaches'],
  cause?: JunctionCause,
): InspectedNode => ({
  kind: 'node',
  nodeId: 'c',
  control: 'signal',
  approaches,
  ...(cause ? { cause } : {}),
});
const approach = (roadId: string, queued: number, averageWaitS?: number) => ({
  roadId,
  queued,
  pedestriansWaiting: 0,
  ...(averageWaitS === undefined ? {} : { averageWaitS }),
});
const say = (line: { key: Parameters<typeof t>[0]; params: Parameters<typeof t>[1] } | null) =>
  line && t(line.key, line.params);

describe('a junction’s name', () => {
  it('is its two biggest roads, the bigger first, each named once', () => {
    expect(junctionName(map, 'c')).toBe('King St & Main St');
  });

  it('is one road’s name where only one has a name, and a plain stand-in where none has', () => {
    expect(junctionName(map, 'n')).toBe('Main St');
    expect(junctionName(map, 'lone')).toBe('the next junction');
    expect(junctionName(map, 'nowhere')).toBe('the next junction');
  });
});

describe('what the panel says of a junction', () => {
  it('says nothing of a quiet junction', () => {
    const why = junctionWhy(map, inspected([approach('king-w', 0), approach('main-n', 0)]), false);
    expect(why).toEqual({ state: null, tags: [], cause: null, busy: false });
  });

  it('calls it jammed where a cause is named, slow where it is flagged or the wait is long, and neither otherwise', () => {
    const state = (queue: InspectedNode['approaches'], pinned: boolean, cause?: JunctionCause) =>
      junctionWhy(map, inspected(queue, cause), pinned).state;
    const long = [approach('king-w', 9, 50)];
    const short = [approach('king-w', 2, 19.9)];
    expect(state(long, true, { kind: 'spillback', fromNodeId: 'e' })).toBe('jammed');
    // Flagged by the sim with no cause to name: a busy corner is slow.
    expect(state(short, true)).toBe('slow');
    // Not flagged, but somebody waits 20 seconds or more.
    expect(state([approach('king-w', 2, 20)], false)).toBe('slow');
    expect(state(short, false)).toBeNull();
  });

  it('counts who is waiting to cross on foot, over every road in', () => {
    const walkers = (count: number) => ({ ...approach('king-w', 0), pedestriansWaiting: count });
    const why = junctionWhy(map, inspected([walkers(2), walkers(1), approach('main-n', 4)]), false);
    expect(why.tags.map(say)).toEqual(['4 waiting', '3 waiting to cross']);
    // Nobody on foot: no tag for them.
    const none = junctionWhy(map, inspected([approach('main-n', 4)]), false);
    expect(none.tags.map(say)).toEqual(['4 waiting']);
  });

  it('counts who is waiting and gives the longest wait, in whole seconds', () => {
    const why = junctionWhy(
      map,
      inspected([approach('king-w', 7, 44.6), approach('king-e', 5, 12), approach('main-n', 0)]),
      false,
    );
    expect(why.tags.map(say)).toEqual(['12 waiting', 'Up to 45 seconds']);
    expect(why.cause).toBeNull();
    expect(why.busy).toBe(false);
  });

  it('names each cause in a sentence, with the road’s or the junction’s name', () => {
    const cause = (kind: JunctionCause) =>
      say(junctionWhy(map, inspected([approach('king-w', 9, 50)], kind), true).cause);
    expect(cause({ kind: 'leftTurnStarved', roadId: 'king-w' })).toBe(
      'Left-turners on King St wait for a gap in oncoming traffic, and the turn bay overflows into the through lane.',
    );
    expect(cause({ kind: 'spillback', fromNodeId: 'c' })).toBe(
      "The queue from King St & Main St backs up into this junction, so cars here can't clear it.",
    );
    expect(cause({ kind: 'longRed', roadId: 'main-n', waitS: 61.4 })).toBe(
      'Main St waits 61 seconds for its green, much longer than the traffic on it needs.',
    );
    // A road the player drew has no name.
    expect(cause({ kind: 'longRed', roadId: 'drawn', waitS: 30 })).toBe(
      'this road waits 30 seconds for its green, much longer than the traffic on it needs.',
    );
  });

  it('lists each road in for the queue table, the longest queue first, by name and the side it comes from', () => {
    const rows = approachRows(
      map,
      inspected([
        approach('main-n', 0),
        approach('king-e', 5, 12),
        { ...approach('drawn', 2), pedestriansWaiting: 3 },
        approach('king-w', 10, 58.4),
        // A road the map no longer has: left out.
        approach('gone', 4, 9),
      ]),
    );
    expect(rows.map((row) => [row.name, row.queued, row.wait, row.walkers])).toEqual([
      ['King St from the west', 10, '0:58', 0],
      ['King St from the east', 5, '0:12', 0],
      // A road with no name goes by its kind.
      ['Small street from the east', 2, null, 3],
      ['Main St from the north', 0, null, 0],
    ]);
    // Each bar is its queue's share of the longest.
    expect(rows.map((row) => row.share)).toEqual([1, 0.5, 0.2, 0]);
    // Nobody queued anywhere: no bar is longer than nothing.
    expect(approachRows(map, inspected([approach('king-w', 0)]))[0]!.share).toBe(0);
  });

  it('writes a wait as minutes and seconds', () => {
    expect(waitClock(0)).toBe('0:00');
    expect(waitClock(58.4)).toBe('0:58');
    expect(waitClock(59.6)).toBe('1:00');
    expect(waitClock(100)).toBe('1:40');
  });

  it('calls a pinned junction with no single cause a busy corner, and a named cause never that', () => {
    const queue = [approach('king-w', 9, 50)];
    expect(junctionWhy(map, inspected(queue), true).busy).toBe(true);
    expect(junctionWhy(map, inspected(queue), false).busy).toBe(false);
    const named = junctionWhy(map, inspected(queue, { kind: 'spillback', fromNodeId: 'e' }), true);
    expect(named.busy).toBe(false);
  });
});

describe('hint pins', () => {
  const pin = (cause?: JunctionCause): HintPin => ({ nodeId: 'c', ...(cause ? { cause } : {}) });

  it('have a pictogram for every cause the sim can name, and one for a busy corner', () => {
    const kinds = [
      pinKind(pin({ kind: 'leftTurnStarved', roadId: 'king-w' })),
      pinKind(pin({ kind: 'spillback', fromNodeId: 'e' })),
      pinKind(pin({ kind: 'longRed', roadId: 'main-n', waitS: 40 })),
      pinKind(pin()),
    ];
    expect(kinds).toEqual(['leftTurnStarved', 'spillback', 'longRed', 'busy']);
    for (const kind of kinds) {
      const paths = PIN_PATHS[kind];
      expect(paths.length).toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.length % 2).toBe(0);
        expect(path.length).toBeGreaterThanOrEqual(4);
        // Inside the 24-point grid, with a margin for the stroke.
        for (const value of path) {
          expect(value).toBeGreaterThanOrEqual(2);
          expect(value).toBeLessThanOrEqual(22);
        }
      }
    }
  });

  it('are a warning where a cause is named, and only information at a busy corner', () => {
    expect(pinColor('busy')).not.toBe(pinColor('spillback'));
    expect(pinColor('leftTurnStarved')).toBe(pinColor('longRed'));
    for (const kind of ['busy', 'spillback'] as const) {
      expect(pinColor(kind)).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('have a pictogram that can be made out on its disc: 3:1 or better (WCAG 1.4.11)', () => {
    for (const kind of ['busy', 'leftTurnStarved', 'spillback', 'longRed'] as const) {
      expect(contrast(pinMarkColor(kind), pinColor(kind)), kind).toBeGreaterThanOrEqual(3);
    }
  });

  it('say in words what they show and where, for players who can’t see or tap the map', () => {
    expect(pinLabel(map, pin())).toBe('Busy corner at King St & Main St');
    expect(pinLabel(map, pin({ kind: 'leftTurnStarved', roadId: 'king-w' }))).toBe(
      "Left turns can't get through at King St & Main St",
    );
    expect(pinLabel(map, pin({ kind: 'spillback', fromNodeId: 'e' }))).toBe(
      'A queue is backing up at King St & Main St',
    );
    expect(pinLabel(map, pin({ kind: 'longRed', roadId: 'main-n', waitS: 40 }))).toBe(
      'Long wait for a green light at King St & Main St',
    );
    // A junction of roads the player drew has no name to give.
    expect(pinLabel(map, { nodeId: 'lone' })).toBe('Busy corner');
  });
});

/** WCAG 2 contrast ratio of two hex colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((at) => {
      const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
