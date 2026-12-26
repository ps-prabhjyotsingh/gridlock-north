import type { JunctionDelaysEvent, RoadNetwork } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  FEW_TRIPS,
  addMinute,
  chipState,
  editedJunctions,
  edited,
  newRun,
  startComparison,
  type Comparison,
} from '../src/hud/compare-runs';
import { chipWords, tripTime } from '../src/hud/ResultChip';
import { t } from '../src/i18n/play';

// The result chip's comparison (03-components.md › Result chip, 07-flows.md
// stories 1 and 2): trips through the junction last edited, this run against
// the last, over the same clock window.

const minute = (
  m: number,
  hash: string,
  junctions: { nodeId: string; trips: number; throughS: number }[],
): JunctionDelaysEvent => ({
  type: 'junctionDelays',
  tick: (m + 1) * 40,
  run: { seed: 7, editsHash: hash },
  minute: m,
  junctions: junctions.map((j) => ({ ...j, delayS: 0 })),
});

/** `count` more minutes of a run on layout `hash`, each with `trips` trips of `meanS` through J. */
function play(state: Comparison, hash: string, count: number, trips: number, meanS: number) {
  const from = state.current.last + 1;
  for (let m = from; m < from + count; m++) {
    state = addMinute(state, minute(m, hash, [{ nodeId: 'J', trips, throughS: trips * meanS }]));
  }
  return state;
}

/**
 * A plus-shaped town: J where four roads meet; N, E, S, W at their ends. Each
 * road runs into J.
 */
const town: RoadNetwork = {
  nodes: ['J', 'N', 'E', 'S', 'W'].map((id) => ({ id, position: [0, 0] })),
  roads: ['N', 'E', 'S', 'W'].map((end) => ({
    id: `r${end}`,
    fromNodeId: end,
    toNodeId: 'J',
    class: 'local',
    speedLimitKmh: 40,
    laneWidthM: 3.5,
    forward: [{}],
    backward: [{}],
  })),
} as unknown as RoadNetwork;

describe('the result chip', () => {
  it('shows nothing before any edit, and nothing on a replay with no edits', () => {
    let state = play(startComparison(), 'a', 5, 4, 100);
    expect(chipState(state)).toBeNull();
    state = play(newRun(state), 'a', 5, 4, 100);
    expect(chipState(state)).toBeNull();
  });

  it('offers a replay after the first edit, with nothing to compare', () => {
    let state = play(startComparison(), 'a', 3, 4, 100);
    state = edited(state, ['J']);
    expect(chipState(state)).toEqual({ kind: 'first' });
  });

  it('waits for 8 trips in both runs, then compares the mean time through (story 1)', () => {
    let state = play(startComparison(), 'a', 10, 4, 160);
    state = edited(state, ['J']);
    state = newRun(state);
    // The first minute of the replay: 3 trips, too few.
    state = play(state, 'b', 1, 3, 115);
    expect(chipState(state)).toEqual({ kind: 'few', node: 'J', trips: 3 });
    state = play(state, 'b', 3, 3, 115);
    expect(chipState(state)).toMatchObject({
      kind: 'better',
      node: 'J',
      beforeS: 160,
      afterS: 115,
      minutes: 4,
      cutoff: null,
    });
    expect(FEW_TRIPS).toBe(8);
  });

  it('calls within 5 seconds the same, and 5 or more slower worse', () => {
    const replay = (meanS: number) => {
      const state = newRun(edited(play(startComparison(), 'a', 4, 4, 100), ['J']));
      return chipState(play(state, 'b', 4, 4, meanS));
    };
    expect(replay(104)).toMatchObject({ kind: 'same' });
    expect(replay(96)).toMatchObject({ kind: 'same' });
    expect(replay(105)).toMatchObject({ kind: 'worse', beforeS: 100, afterS: 105 });
    expect(replay(95)).toMatchObject({ kind: 'better' });
  });

  it('says the junction has changed when it is edited during the replay (story 2)', () => {
    let state = newRun(edited(play(startComparison(), 'a', 4, 4, 100), ['J']));
    state = play(state, 'b', 4, 4, 90);
    // Another junction's edit leaves the comparison alone.
    state = edited(state, ['K']);
    expect(chipState(state)).toMatchObject({ kind: 'better', node: 'J' });
    state = edited(state, ['J']);
    expect(chipState(state)).toEqual({ kind: 'changed', node: 'J' });
    // The next replay compares the last junction edited, afresh.
    state = play(newRun(state), 'c', 4, 4, 80);
    expect(chipState(state)).toMatchObject({ kind: 'better', node: 'J', beforeS: 90, afterS: 80 });
  });

  it('compares only up to where the last run stopped (ended early)', () => {
    // The last run was rewound after 3 whole minutes.
    let state = newRun(edited(play(startComparison(), 'a', 3, 4, 100), ['J']));
    state = play(state, 'b', 3, 4, 80);
    expect(chipState(state)).toMatchObject({ kind: 'better', minutes: 3, cutoff: null });
    state = play(state, 'b', 4, 40, 200);
    // Minutes 3 onwards aren't compared: the figures stay those of minutes 0–2.
    expect(chipState(state)).toMatchObject({
      kind: 'better',
      afterS: 80,
      minutes: 3,
      cutoff: 'rewound',
    });
  });

  it('keeps the last run to compare when a run is rewound before its first minute', () => {
    let state = newRun(edited(play(startComparison(), 'a', 4, 4, 100), ['J']));
    state = newRun(state);
    state = play(state, 'b', 4, 4, 90);
    expect(chipState(state)).toMatchObject({ kind: 'better', beforeS: 100 });
  });

  it('compares only the minutes before an edit in the last run, not a mix of both layouts (Codex, !126)', () => {
    // The last run: 4 minutes on layout a at 100 s, then an edit, then 6 more at 300 s.
    let state = play(startComparison(), 'a', 4, 4, 100);
    state = edited(state, ['J']);
    state = play(state, 'a2', 6, 4, 300);
    // The replay, on the edited layout, for 8 minutes at 90 s.
    state = play(newRun(state), 'b', 8, 4, 90);
    expect(chipState(state)).toMatchObject({
      kind: 'better',
      beforeS: 100,
      afterS: 90,
      minutes: 4,
      cutoff: 'edited',
    });
  });

  it('offers no replay for an edit that touched no junction (Codex, !126)', () => {
    const state = edited(play(startComparison(), 'a', 3, 4, 100), []);
    expect(chipState(state)).toBeNull();
  });

  it('compares nothing when a run is edited before its first whole minute (Codex, !130)', () => {
    // The replay of J's edit, edited again before any minute is in: that
    // minute's key is the newer layout's, so no minute is on the one it started on.
    const replay = newRun(edited(play(startComparison(), 'a', 4, 4, 100), ['J']));
    let state = edited(replay, ['K']);
    state = play(state, 'c', 4, 4, 90);
    expect(chipState(state)).toEqual({ kind: 'first' });
    // An edit and its undo before the first minute: the same.
    state = edited(edited(replay, ['K']), ['K']);
    state = play(state, 'b', 4, 4, 90);
    expect(chipState(state)).toEqual({ kind: 'first' });
    // Left alone, the same replay compares.
    expect(chipState(play(replay, 'b', 4, 4, 90))).toMatchObject({ kind: 'better', minutes: 4 });
    // And a replay of the same layout, with no edit at all, shows nothing.
    expect(chipState(play(newRun(play(startComparison(), 'a', 4, 4, 100)), 'a', 4, 4, 100))).toBe(
      null,
    );
  });

  it('offers Undo only while it would undo the edit being measured (Codex, !130)', () => {
    const worse = () => newRun(edited(play(startComparison(), 'a', 4, 4, 100), ['J']));
    expect(chipState(play(worse(), 'b', 4, 4, 140))).toMatchObject({
      kind: 'worse',
      undoable: true,
    });
    // An edit at K during the replay: Undo would undo K now.
    let state = play(worse(), 'b', 4, 4, 140);
    state = edited(state, ['K']);
    expect(chipState(state)).toMatchObject({ kind: 'worse', undoable: false });
    // An edit that touched no junction after J's, before the replay: Undo would undo that.
    state = edited(edited(play(startComparison(), 'a', 4, 4, 100), ['J']), []);
    state = play(newRun(state), 'b', 4, 4, 140);
    expect(chipState(state)).toMatchObject({ kind: 'worse', node: 'J', undoable: false });
  });

  it('offers no Undo after an Undo, whose batch is off the history; a Redo puts it back (Codex, !135)', () => {
    // Edit K, then J; replay J, a few minutes in, Undo J; rewind and replay.
    let state = edited(edited(play(startComparison(), 'a', 4, 4, 100), ['K']), ['J']);
    state = play(newRun(state), 'b', 4, 4, 100);
    state = edited(state, ['J'], true);
    state = play(newRun(state), 'c', 4, 4, 140);
    // Undo now would undo K (or nothing), not the J being measured.
    expect(chipState(state)).toMatchObject({ kind: 'worse', node: 'J', undoable: false });
    // A Redo of J is an edit like any other: Undo would undo it.
    state = edited(state, ['J']);
    state = play(newRun(state), 'd', 4, 4, 180);
    expect(chipState(state)).toMatchObject({ kind: 'worse', node: 'J', undoable: true });
  });

  it('ignores a minute it already has', () => {
    const state = play(startComparison(), 'a', 2, 4, 100);
    const again = addMinute(state, minute(1, 'a', [{ nodeId: 'J', trips: 99, throughS: 1 }]));
    expect(again).toBe(state);
  });
});

describe('the result chip’s words', () => {
  const SEVEN = 7 * 3600;
  it('shows mean times as minutes and seconds', () => {
    expect(tripTime(160)).toBe('2:40');
    expect(tripTime(114.6)).toBe('1:55');
    expect(tripTime(9)).toBe('0:09');
  });

  it('says what changed, and offers the action each state has', () => {
    const better = chipWords(
      {
        kind: 'better',
        node: 'J',
        beforeS: 160,
        afterS: 115,
        minutes: 46,
        cutoff: null,
        undoable: true,
      },
      null,
      SEVEN,
    );
    expect(better).toMatchObject({
      tone: 'good',
      title: 'Trips through the junction: 2:40 → 1:55',
      body: 'Compared with your last run of this rush, 7:00 AM–7:46 AM.',
      action: null,
    });
    const worseState = {
      kind: 'worse',
      node: 'J',
      beforeS: 115,
      afterS: 140,
      minutes: 10,
      cutoff: 'rewound',
      undoable: true,
    } as const;
    const worse = chipWords(worseState, null, SEVEN);
    // Ended early: the comparison's icon, an ink border, and where it stops.
    expect(worse).toMatchObject({
      tone: 'ink',
      icon: t('chip.icon.worse'),
      body: 'Compared up to 7:10 AM, where your last run stopped.',
      action: 'undo',
    });
    // No Undo once it would undo some other edit (Codex, !130).
    expect(chipWords({ ...worseState, undoable: false }, null, SEVEN).action).toBeNull();
    expect(
      chipWords(
        {
          kind: 'better',
          node: 'J',
          beforeS: 140,
          afterS: 100,
          minutes: 20,
          cutoff: 'edited',
          undoable: true,
        },
        null,
        SEVEN,
      ).body,
    ).toBe(t('chip.edited.body', { time: '7:20 AM' }));
    expect(chipWords({ kind: 'first' }, null, SEVEN)).toMatchObject({
      action: 'replay',
      title: 'First run of this rush',
    });
    expect(chipWords({ kind: 'changed', node: 'J' }, null, SEVEN)).toMatchObject({
      tone: 'warn',
      action: 'replay',
    });
    expect(chipWords({ kind: 'few', node: 'J', trips: 3 }, null, SEVEN).body).toBe(
      '3 trips through the junction so far. The comparison appears after 8 trips.',
    );
  });
});

describe('which junction an edit touched', () => {
  it('names a junction for its own controls', () => {
    expect(
      editedJunctions([{ op: 'setControl', nodeId: 'J', control: 'all_way_stop' }], town, town),
    ).toEqual(['J']);
  });

  it('names the junction lanes lead into, and never a dead end', () => {
    expect(
      editedJunctions(
        [{ op: 'setLanes', roadId: 'rN', direction: 'forward', lanes: [{}, {}] }],
        town,
        town,
      ),
    ).toEqual(['J']);
    // Backward lanes lead to N, a dead end: the road's junction is J all the same.
    expect(
      editedJunctions(
        [{ op: 'setLanes', roadId: 'rN', direction: 'backward', lanes: [{}, {}] }],
        town,
        town,
      ),
    ).toEqual(['J']);
  });

  it('finds a removed road in the network before the edit', () => {
    const after = { ...town, roads: town.roads.filter((r) => r.id !== 'rW') };
    expect(editedJunctions([{ op: 'removeRoad', roadId: 'rW' }], town, after)).toEqual(['J']);
  });

  it('puts the last edit of a batch first', () => {
    const plus: RoadNetwork = {
      ...town,
      nodes: [...town.nodes, { id: 'K', position: [9, 9] }],
      roads: [
        ...town.roads,
        ...['N', 'E', 'S'].map((end) => ({ ...town.roads[0]!, id: `k${end}`, toNodeId: 'K' })),
      ],
    } as RoadNetwork;
    expect(
      editedJunctions(
        [
          { op: 'setControl', nodeId: 'J', control: 'all_way_stop' },
          { op: 'setControl', nodeId: 'K', control: 'all_way_stop' },
        ],
        plus,
        plus,
      ),
    ).toEqual(['K', 'J']);
  });
});
