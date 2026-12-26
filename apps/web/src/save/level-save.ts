import type { Edit, Scenario } from '@gridlock/contracts';
import { canonical } from '@gridlock/sim';
import type { KeyedStore } from './idb-store';

// A level's progress on the device: the edits the player made, in order.
//
// A level has money, so its town can't be saved as the demo town is (the
// edited network, B13): it would come back with nothing spent. Instead the
// edits themselves are kept and played again through the worker when the
// level opens, which rebuilds the town and charges for it exactly as before,
// refunds and all. The rush starts again from the beginning; the run itself
// isn't saved.
//
// What is kept is the list of batches still done: a batch that exactly
// undoes the one before it takes that one off the list. The worker's ledger
// keeps the same list (packages/sim/src/run-status.ts, which remembers every
// batch for this reason), so playing the list back on the level as shipped
// charges, batch for batch, what was charged the first time.
//
// Only the edits are written. The batch that undoes each one comes from the
// worker as it applies it, the first time and again on the replay, so the
// list is always judged by the worker's own inverses, as its ledger is.

/** One batch of edits, with the batch that undoes it (from its `mapChanged`). */
export interface SavedBatch {
  edits: Edit[];
  inverse: Edit[];
}

export interface LevelSaveFile {
  version: 3;
  savedAt: string;
  levelId: string;
  /**
   * A fingerprint of everything the replay depends on that the page knows
   * before the level loads (`LevelBasis`): edits saved under another one
   * aren't replayed.
   */
  level: string;
  /** A fingerprint of the level's road network as the worker built it, before any edit. */
  town: string;
  /** Goes up by one with each write: how a tab notices that another tab has written since. */
  revision: number;
  /** The edits of each batch still done, in order. */
  batches: Edit[][];
}

/**
 * What a replay depends on, apart from the built network: the level as
 * shipped (its map or map parameters, budget, seed), the price table, the
 * version of what edits do and the version of how they are priced. A change
 * in any of them changes the fingerprint.
 */
export interface LevelBasis {
  scenario: Scenario;
  prices: unknown;
  editsVersion: number;
  pricingVersion: number;
}

/** What the player should be told about saving: the level is being saved from another tab, or a write failed. */
export type SaveTrouble = 'elsewhere' | 'failed';

export type LevelStore = KeyedStore<LevelSaveFile>;

// The worker's ledger's own exact text for a batch (keys in order, an
// explicit `undefined` and `-0` kept apart), so the page matches an undo
// exactly as the ledger does.
export { canonical };

/** A short fingerprint of a value (FNV-1a over its canonical text): it changes when the value does. */
export function fingerprint(value: unknown): string {
  const text = canonical(value);
  let hash = 0x811c9dc5;
  for (let k = 0; k < text.length; k++) {
    hash = Math.imul(hash ^ text.charCodeAt(k), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * The saved batches with one more applied. A batch that exactly undoes the
 * one before it takes that one away instead of being added, which is also
 * how the worker's ledger sees it (a full refund), so an undo leaves nothing
 * behind to replay.
 */
export function withBatch(batches: readonly SavedBatch[], batch: SavedBatch): SavedBatch[] {
  const last = batches.at(-1);
  if (last && canonical(last.inverse) === canonical(batch.edits)) return batches.slice(0, -1);
  return [...batches, batch];
}

/** A list of edits as far as the page can tell: objects that each name an operation. The worker checks the rest. */
const areEdits = (value: unknown): value is Edit[] =>
  Array.isArray(value) &&
  value.every(
    (edit: unknown) =>
      typeof edit === 'object' &&
      edit !== null &&
      typeof (edit as { op?: unknown }).op === 'string',
  );

/** A save this code wrote for this level: its shape, whatever version of the level it is for. */
function readSave(value: unknown, levelId: string): LevelSaveFile | null {
  if (typeof value !== 'object' || value === null) return null;
  const save = value as Partial<LevelSaveFile>;
  const sound =
    save.version === 3 &&
    save.levelId === levelId &&
    typeof save.level === 'string' &&
    typeof save.town === 'string' &&
    typeof save.revision === 'number' &&
    Number.isInteger(save.revision) &&
    Array.isArray(save.batches) &&
    // A batch with nothing in it is no edit, and the worker refuses it.
    save.batches.every((edits: unknown) => areEdits(edits) && edits.length > 0);
  return sound ? (save as LevelSaveFile) : null;
}

/** The key a level's progress is kept under: apart from the demo town's autosave, which uses the bare id. */
export const levelSaveKey = (levelId: string): string => `level:${levelId}`;

/**
 * One slot per level. Each change is written at once, one write at a time,
 * and only the latest waiting state is written (as the town's autosave does):
 * a write started as the page goes away doesn't reliably finish, so nothing
 * waits for a timer.
 *
 * Two tabs on one level would each write the whole list and wipe out the
 * other's. So every write reads the slot first, in the same step as the write
 * (`KeyedStore.update`): if its revision is not the one this tab last read or
 * wrote, another tab has saved since, and this tab writes nothing, stops
 * saving and says so (`onTrouble('elsewhere')`). A write that storage refuses
 * is said too (`'failed'`), once, and saving is tried again with the next
 * change.
 */
export class LevelSave {
  private batches: SavedBatch[] = [];
  private readonly level: string;
  private readonly levelId: string;
  private town = '';
  /** The slot's revision as this tab last read or wrote it; 0 when it is empty. */
  private revision = 0;
  /** A save found at launch, until the level has loaded and `fits` has judged it. */
  private found: LevelSaveFile | null = null;
  private waiting = false;
  private writing: Promise<void> | null = null;
  private elsewhere = false;
  private failing = false;

  constructor(
    private readonly store: LevelStore,
    basis: LevelBasis,
    private readonly onTrouble: (trouble: SaveTrouble) => void = () => undefined,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.levelId = basis.scenario.id;
    this.level = fingerprint(basis);
  }

  private get key(): string {
    return levelSaveKey(this.levelId);
  }

  /**
   * The batches of edits a save holds for this level, in order: to be played
   * again if `fits` then agrees. None without a save. An unreadable save, or
   * one for another version of the level, its prices or its edits, is deleted.
   */
  async restore(): Promise<Edit[][]> {
    let stored: unknown;
    try {
      stored = await this.store.get(this.key);
    } catch {
      return [];
    }
    if (stored === undefined || stored === null) return [];
    const save = readSave(stored, this.levelId);
    if (!save || save.level !== this.level) {
      await this.forget();
      return [];
    }
    this.found = save;
    this.revision = save.revision;
    return save.batches;
  }

  /**
   * The level has loaded: `network` is its roads as the worker built them,
   * before any edit. True if the save found at launch was made on this same
   * network, so its edits can be played again (each one then comes back
   * through `replayed`); false (and the save is deleted) if the map behind
   * the level has changed since.
   */
  fits(network: unknown): boolean {
    this.town = fingerprint(network);
    const { found } = this;
    this.found = null;
    if (!found) return false;
    if (found.town !== this.town) {
      void this.forget();
      return false;
    }
    return true;
  }

  /**
   * The worker applied a saved batch again: keep it with the inverse the
   * worker gave now, which its ledger also holds. Nothing is written, since
   * the save already holds these edits.
   */
  replayed(edits: Edit[], inverse: Edit[]): void {
    this.batches = withBatch(this.batches, { edits, inverse });
  }

  /** The worker applied a batch of the player's (`mapChanged`): keep it. */
  applied(edits: Edit[], inverse: Edit[]): void {
    this.batches = withBatch(this.batches, { edits, inverse });
    if (this.elsewhere) return;
    this.waiting = true;
    this.writing ??= this.write();
  }

  /** Resolves once every change so far is written (or storage refused it). */
  async flush(): Promise<void> {
    await this.writing;
  }

  /** "Start over", or a save that wouldn't replay: forget it, and any change not yet written. */
  async clear(): Promise<void> {
    this.batches = [];
    this.found = null;
    this.waiting = false;
    await this.writing;
    await this.forget();
  }

  private async forget(): Promise<void> {
    this.revision = 0;
    try {
      await this.store.delete(this.key);
    } catch {
      // Nothing saved, or no storage: nothing to forget.
    }
  }

  private async write(): Promise<void> {
    while (this.waiting && !this.elsewhere) {
      this.waiting = false;
      try {
        const save: LevelSaveFile = {
          version: 3,
          savedAt: this.now().toISOString(),
          levelId: this.levelId,
          level: this.level,
          town: this.town,
          revision: this.revision + 1,
          batches: this.batches.map((batch) => batch.edits),
        };
        const mine = this.revision;
        const wrote = await this.store.update(this.key, (current) =>
          (readSave(current, this.levelId)?.revision ?? 0) === mine ? save : null,
        );
        if (!wrote) {
          // Another tab has saved this level since this one last did.
          this.elsewhere = true;
          this.onTrouble('elsewhere');
          break;
        }
        this.revision = save.revision;
        this.failing = false;
      } catch {
        // No storage (private browsing, quota): the game goes on, and the player is told once.
        if (!this.failing) {
          this.failing = true;
          this.onTrouble('failed');
        }
      }
    }
    this.writing = null;
  }
}
