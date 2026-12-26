import type { Edit, Scenario } from '@gridlock/contracts';
import { EDITS_VERSION, ON_V1_PRICES, PRICING_VERSION, spikeGridScenario } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import {
  LevelSave,
  canonical,
  fingerprint,
  levelSaveKey,
  withBatch,
  type LevelBasis,
  type LevelSaveFile,
  type LevelStore,
  type SaveTrouble,
  type SavedBatch,
} from '../src/save/level-save';
import { levelBasis } from '../src/sim-client';

// A level's progress on the device: its edits, kept in order and played again.

const level: Scenario = { ...spikeGridScenario({ agents: 20 }), mode: 'campaign', budget: 400_000 };
const basis = levelBasis(level);
/** The level's roads as the worker would report them on `ready` (any value stands in). */
const town = { nodes: [{ id: 'n0' }, { id: 'n1' }], roads: [{ id: 'r1' }] };
const widen = (roadId: string, lanes: number): Edit => ({
  op: 'setLanes',
  roadId,
  direction: 'forward',
  lanes: Array.from({ length: lanes }, () => ({})),
});
/** What the worker answers as the batch that undoes `edits`: two lanes go back to one, one to two. */
const workerInverse = (edits: Edit[]): Edit[] =>
  edits.map((edit) => {
    const lanes = edit as Extract<Edit, { op: 'setLanes' }>;
    return widen(lanes.roadId, lanes.lanes.length === 2 ? 1 : 2);
  });
/** Widen a road to two lanes; undoing it goes back to one. */
const batch = (roadId: string): SavedBatch => ({
  edits: [widen(roadId, 2)],
  inverse: [widen(roadId, 1)],
});
const undoOf = (done: SavedBatch): SavedBatch => ({ edits: done.inverse, inverse: done.edits });
/** The batches as the save file holds them: their edits only. */
const editsOf = (...batches: SavedBatch[]): Edit[][] => batches.map((done) => done.edits);

/** A store whose writes finish when the test says (`finish`), or at once with `instant`. */
function slowStore({ instant = false } = {}) {
  const saves = new Map<string, LevelSaveFile>();
  const puts: number[] = [];
  const unfinished: (() => void)[] = [];
  /** `mostAtOnce`: the most writes that were ever on their way together. */
  const state = { failing: false, mostAtOnce: 0 };
  const store: LevelStore = {
    get: async (key) => {
      if (state.failing) throw new Error('no storage');
      return saves.get(key);
    },
    put: async (key, value) => {
      if (state.failing) throw new Error('no storage');
      saves.set(key, value);
    },
    delete: async (key) => {
      if (state.failing) throw new Error('no storage');
      saves.delete(key);
    },
    // The read and the write happen together, as in one IndexedDB transaction.
    update: async (key, next) => {
      if (state.failing) throw new Error('no storage');
      const value = next(saves.get(key));
      if (value === null) return false;
      puts.push(value.batches.length);
      saves.set(key, value);
      if (!instant) {
        await new Promise<void>((resolve) => {
          unfinished.push(resolve);
          state.mostAtOnce = Math.max(state.mostAtOnce, unfinished.length);
        });
      }
      return true;
    },
  };
  const finish = async () => {
    // Let the write reach its `update`, finish it, and let the loop move on.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    unfinished.shift()?.();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { store, saves, puts, finish, state };
}

/**
 * A visit to the level: a `LevelSave` over `store` once the level has loaded
 * on `network`, with any save that fits played back as the worker would
 * (each batch answered with the worker's own inverse).
 */
async function visit(store: LevelStore, from: LevelBasis = basis, network: unknown = town) {
  const troubles: SaveTrouble[] = [];
  const save = new LevelSave(
    store,
    from,
    (trouble) => troubles.push(trouble),
    () => new Date('2026-11-12T10:00:00Z'),
  );
  const found = await save.restore();
  const fits = save.fits(network);
  if (fits) for (const edits of found) save.replayed(edits, workerInverse(edits));
  return { save, found, fits, troubles };
}
const apply = (save: LevelSave, done: SavedBatch) => save.applied(done.edits, done.inverse);
const key = levelSaveKey(level.id);

describe('the batches kept', () => {
  it('are added in order', () => {
    const a = batch('r1');
    const b = batch('r2');
    expect(withBatch(withBatch([], a), b)).toEqual([a, b]);
  });

  it('lose the last one when the next batch exactly undoes it, and gain it again on redo', () => {
    const a = batch('r1');
    const b = batch('r2');
    const undone = withBatch([a, b], undoOf(b));
    expect(undone).toEqual([a]);
    // Redo is the undo's own inverse: the batch as it first was.
    expect(withBatch(undone, undoOf(undoOf(b)))).toEqual([a, b]);
    // Several undos in a row unwind the list.
    expect(withBatch(undone, undoOf(a))).toEqual([]);
  });

  it('take an undo for what it is whatever order its keys come in', () => {
    const a = batch('r1');
    // As the worker's parser may hand an edit back: the same values, keys in another order.
    const reordered = [
      { lanes: [{}], direction: 'forward', roadId: 'r1', op: 'setLanes' },
    ] as Edit[];
    expect(canonical(reordered)).toBe(canonical(a.inverse));
    expect(withBatch([a], { edits: reordered, inverse: a.edits })).toEqual([]);
  });

  it('keep a batch that only JSON would take for an undo: a key set to undefined, or -0', () => {
    const slow: Edit[] = [{ op: 'updateRoad', roadId: 'r1', speedLimitKmh: 0 }];
    const done = { edits: slow, inverse: slow };
    const withUndefined: Edit[] = [
      { op: 'updateRoad', roadId: 'r1', speedLimitKmh: 0, truckBan: undefined },
    ];
    expect(withBatch([done], { edits: withUndefined, inverse: slow })).toHaveLength(2);
    const minusZero: Edit[] = [{ op: 'updateRoad', roadId: 'r1', speedLimitKmh: -0 }];
    expect(withBatch([done], { edits: minusZero, inverse: slow })).toHaveLength(2);
    // The very same batch is still an undo.
    expect(withBatch([done], { edits: slow, inverse: slow })).toHaveLength(0);
  });

  it('keep a batch that only looks like an undo of an earlier one', () => {
    const a = batch('r1');
    const b = batch('r2');
    // Undoing `a` while `b` is the last batch is a new edit, not an undo of the last.
    expect(withBatch([a, b], undoOf(a))).toHaveLength(3);
  });

  it('unwind however far back, as the worker’s ledger does: 501 batches and 501 undos leave none', () => {
    const first = batch('first');
    const later = Array.from({ length: 500 }, (_, k) => batch(`later-${k}`));
    let kept = [first, ...later].reduce<SavedBatch[]>(withBatch, []);
    expect(kept).toHaveLength(501);
    for (const done of later.toReversed()) kept = withBatch(kept, undoOf(done));
    expect(kept).toEqual([first]);
    expect(withBatch(kept, undoOf(first))).toEqual([]);
  });
});

describe('a fingerprint', () => {
  it('is the same for the same value, however its keys are ordered, and changes when the value does', () => {
    const { id, ...rest } = level;
    expect(fingerprint({ ...rest, id } as Scenario)).toBe(fingerprint(level));
    expect(fingerprint({ ...level, budget: 500_000 })).not.toBe(fingerprint(level));
    expect(fingerprint(level)).toMatch(/^[0-9a-f]{8}$/);
    // Nothing to fingerprint is still a fingerprint.
    expect(fingerprint(null)).toMatch(/^[0-9a-f]{8}$/);
  });

  it('of a level covers the level as shipped, the prices, what edits do and how they are priced', () => {
    expect(basis).toEqual({
      scenario: level,
      prices: ON_V1_PRICES,
      editsVersion: EDITS_VERSION,
      pricingVersion: PRICING_VERSION,
    });
  });
});

describe('a level’s saved progress', () => {
  it('comes back as the batches applied, in order, under the level’s own key', async () => {
    const { store, saves } = slowStore({ instant: true });
    const first = await visit(store);
    expect(first.found).toEqual([]);
    expect(first.fits).toBe(false);
    apply(first.save, batch('r1'));
    await first.save.flush();
    apply(first.save, batch('r2'));
    await first.save.flush();
    expect([...saves.keys()]).toEqual([key]);
    expect(saves.get(key)).toEqual({
      version: 3,
      savedAt: '2026-11-12T10:00:00.000Z',
      levelId: level.id,
      level: fingerprint(basis),
      town: fingerprint(town),
      revision: 2,
      // The edits only: the batch that undoes each comes from the worker on the replay.
      batches: editsOf(batch('r1'), batch('r2')),
    });
    // Another visit: a new LevelSave over the same storage.
    const second = await visit(store);
    expect(second.found).toEqual(editsOf(batch('r1'), batch('r2')));
    expect(second.fits).toBe(true);
    expect(first.troubles).toEqual([]);
  });

  it('carries on from what was restored, undoing it by the worker’s inverses', async () => {
    const { store } = slowStore({ instant: true });
    const first = await visit(store);
    apply(first.save, batch('r1'));
    apply(first.save, batch('r2'));
    await first.save.flush();
    const second = await visit(store);
    apply(second.save, batch('r3'));
    // An undo of the restored-and-extended list's last batch, then of a restored one.
    apply(second.save, undoOf(batch('r3')));
    apply(second.save, undoOf(batch('r2')));
    await second.save.flush();
    expect((await visit(store)).found).toEqual(editsOf(batch('r1')));
    expect(second.troubles).toEqual([]);
  });

  it('is rebuilt from what the worker answers on the replay, as the worker’s ledger is', async () => {
    const { store, saves } = slowStore({ instant: true });
    const first = await visit(store);
    apply(first.save, batch('r1'));
    await first.save.flush();
    // A save whose second batch undoes its first (no page writes one, but a
    // hand-edited file could): the worker's ledger refunds it in full, and the
    // list the page keeps loses both, as the ledger's does.
    saves.get(key)!.batches.push(undoOf(batch('r1')).edits);
    const second = await visit(store);
    expect(second.found).toHaveLength(2);
    apply(second.save, batch('r2'));
    await second.save.flush();
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r2')));
  });

  it('is not replayed, and is deleted, once the level, its prices, what edits do or how they are priced has changed', async () => {
    for (const changed of [
      { ...basis, scenario: { ...level, budget: 1 } },
      { ...basis, scenario: { ...level, seed: level.seed + 1 } },
      { ...basis, prices: { ...ON_V1_PRICES, version: ON_V1_PRICES.version + 1 } },
      { ...basis, prices: { ...ON_V1_PRICES, roadBedPerMetre: 1 } },
      { ...basis, editsVersion: EDITS_VERSION + 1 },
      { ...basis, pricingVersion: PRICING_VERSION + 1 },
    ] satisfies LevelBasis[]) {
      const { store, saves } = slowStore({ instant: true });
      const made = await visit(store);
      apply(made.save, batch('r1'));
      await made.save.flush();
      expect((await visit(store)).found).toHaveLength(1);
      const later = await visit(store, changed);
      expect(later.found).toEqual([]);
      expect(later.fits).toBe(false);
      expect(saves.size).toBe(0);
    }
  });

  it('leaves another level’s save alone', async () => {
    const { store, saves } = slowStore({ instant: true });
    const made = await visit(store);
    apply(made.save, batch('r1'));
    await made.save.flush();
    const other = await visit(store, { ...basis, scenario: { ...level, id: 'another' } });
    expect(other.found).toEqual([]);
    expect(saves.has(key)).toBe(true);
  });

  it('is not replayed, and is deleted, when the level’s roads are no longer the ones it was made on', async () => {
    const { store, saves } = slowStore({ instant: true });
    const made = await visit(store);
    apply(made.save, batch('r1'));
    await made.save.flush();
    // The same level file, but the map behind it now builds another road.
    const rebuilt = await visit(store, basis, { ...town, roads: [{ id: 'r1' }, { id: 'r2' }] });
    expect(rebuilt.found).toHaveLength(1);
    expect(rebuilt.fits).toBe(false);
    await rebuilt.save.flush();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(saves.size).toBe(0);
    // What is built from here on is saved for the new roads.
    apply(rebuilt.save, batch('r2'));
    await rebuilt.save.flush();
    const next = await visit(store, basis, { ...town, roads: [{ id: 'r1' }, { id: 'r2' }] });
    expect(next.found).toEqual(editsOf(batch('r2')));
    expect(next.fits).toBe(true);
  });

  it('takes anything unreadable for no save, and deletes it', async () => {
    const good: LevelSaveFile = {
      version: 3,
      savedAt: '2026-11-12T10:00:00.000Z',
      levelId: level.id,
      level: fingerprint(basis),
      town: fingerprint(town),
      revision: 3,
      batches: editsOf(batch('r1')),
    };
    for (const broken of [
      { ...good, version: 2 },
      { ...good, revision: 'three' },
      { ...good, town: undefined },
      { ...good, batches: 'none' },
      // A batch in the old shape, with no edits, with something that is no edit, with an edit of no kind.
      { ...good, batches: [batch('r1')] },
      { ...good, batches: [[]] },
      { ...good, batches: [['widen']] },
      { ...good, batches: [[{ roadId: 'r1' }]] },
      { ...good, batches: [null] },
      'text',
    ]) {
      const { store, saves } = slowStore({ instant: true });
      saves.set(key, broken as unknown as LevelSaveFile);
      const opened = await visit(store);
      expect(opened.found).toEqual([]);
      expect(opened.fits).toBe(false);
      expect(saves.size).toBe(0);
    }
    const { store, saves } = slowStore({ instant: true });
    saves.set(key, good);
    expect((await visit(store)).found).toEqual(editsOf(batch('r1')));
  });

  it('writes one change at a time, and ends with the latest state', async () => {
    const { store, saves, puts, finish, state } = slowStore();
    const { save } = await visit(store);
    apply(save, batch('r1'));
    apply(save, batch('r2'));
    apply(save, batch('r3'));
    await finish();
    await finish();
    await finish();
    await save.flush();
    // The changes that came while a write was on its way make one more write, not one each.
    expect(puts.length).toBeLessThanOrEqual(2);
    expect(state.mostAtOnce).toBe(1);
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r1'), batch('r2'), batch('r3')));
  });

  it('forgets everything on "Start over", a change not yet written included', async () => {
    const { store, saves, finish } = slowStore();
    const { save } = await visit(store);
    apply(save, batch('r1'));
    apply(save, batch('r2'));
    const cleared = save.clear();
    await finish();
    await cleared;
    expect(saves.size).toBe(0);
    expect((await visit(store)).found).toEqual([]);
    // And it starts a fresh list afterwards.
    apply(save, batch('r3'));
    await finish();
    await save.flush();
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r3')));
  });

  it('lets the game go on when storage refuses, says so once, and saves again when it can', async () => {
    const { store, saves, state } = slowStore({ instant: true });
    state.failing = true;
    const { save, found, troubles } = await visit(store);
    expect(found).toEqual([]);
    apply(save, batch('r1'));
    await save.flush();
    apply(save, batch('r2'));
    await save.flush();
    expect(troubles).toEqual(['failed']);
    await expect(save.clear()).resolves.toBeUndefined();
    // Storage is back: the next change is written, with everything since "Start over".
    state.failing = false;
    apply(save, batch('r3'));
    await save.flush();
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r3')));
    // A later failure is said again.
    state.failing = true;
    apply(save, batch('r4'));
    await save.flush();
    expect(troubles).toEqual(['failed', 'failed']);
  });
});

describe('one level open in two tabs', () => {
  it('is saved by the tab that saved last before; the other stops saving and says so', async () => {
    const { store, saves } = slowStore({ instant: true });
    const before = await visit(store);
    apply(before.save, batch('r1'));
    await before.save.flush();

    const one = await visit(store);
    const two = await visit(store);
    expect(one.found).toEqual(editsOf(batch('r1')));
    expect(two.found).toEqual(editsOf(batch('r1')));
    apply(one.save, batch('r2'));
    await one.save.flush();
    // The second tab's list no longer starts from what is saved: it must not replace it.
    apply(two.save, batch('r9'));
    await two.save.flush();
    expect(two.troubles).toEqual(['elsewhere']);
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r1'), batch('r2')));
    // It says so once, and writes nothing from then on.
    apply(two.save, batch('r8'));
    await two.save.flush();
    expect(two.troubles).toEqual(['elsewhere']);
    // The first tab carries on saving.
    apply(one.save, batch('r3'));
    await one.save.flush();
    expect(one.troubles).toEqual([]);
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r1'), batch('r2'), batch('r3')));
    expect((await visit(store)).found).toEqual(editsOf(batch('r1'), batch('r2'), batch('r3')));
  });

  it('keeps one tab’s town whole when both write at the same moment', async () => {
    const { store, saves } = slowStore({ instant: true });
    const before = await visit(store);
    apply(before.save, batch('r1'));
    await before.save.flush();
    const one = await visit(store);
    const two = await visit(store);
    // Both tabs read revision 1 and write at once; neither waits for the other.
    apply(one.save, batch('r2'));
    apply(two.save, batch('r9'));
    await Promise.all([one.save.flush(), two.save.flush()]);
    // One write landed; the other found the revision moved and wrote nothing.
    expect(saves.get(key)!.revision).toBe(2);
    expect(saves.get(key)!.batches).toEqual(editsOf(batch('r1'), batch('r2')));
    expect(one.troubles).toEqual([]);
    expect(two.troubles).toEqual(['elsewhere']);
  });

  it('does not bring back a town the other tab started over', async () => {
    const { store, saves } = slowStore({ instant: true });
    const one = await visit(store);
    apply(one.save, batch('r1'));
    await one.save.flush();
    const two = await visit(store);
    await two.save.clear();
    expect(saves.size).toBe(0);
    apply(one.save, batch('r2'));
    await one.save.flush();
    expect(one.troubles).toEqual(['elsewhere']);
    expect(saves.size).toBe(0);
  });
});
