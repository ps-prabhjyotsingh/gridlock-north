import type { LaneGraph, RoadNetwork, SaveFile, Scenario } from '@gridlock/contracts';

/** Where saves live: IndexedDB in the browser (`idb-store.ts`), a Map in tests. */
export interface SaveStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: SaveFile): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * The level with its saved town in place of its map, or null when there is no
 * usable save for it. Only a light check here: the worker validates the
 * scenario it loads, and a save it refuses is cleared (see MapCanvas).
 */
export function restoredScenario(scenario: Scenario, saved: unknown): Scenario | null {
  if (!isSaveFor(saved, scenario.id)) return null;
  return { ...scenario, map: { kind: 'network', network: saved.network } };
}

function isSaveFor(value: unknown, id: string): value is SaveFile & { network: RoadNetwork } {
  if (typeof value !== 'object' || value === null) return false;
  const save = value as Partial<SaveFile>;
  return (
    save.version === 1 &&
    save.scenario?.id === id &&
    Array.isArray(save.network?.nodes) &&
    Array.isArray(save.network?.roads)
  );
}

/**
 * On-device autosave (B13, decision 63): the edited road network, one slot per
 * level, keyed by the scenario id. A town comes back at the level's start
 * time with fresh traffic; the run itself isn't saved.
 *
 * Each change is written at once, one write at a time: a change made while a
 * write is under way waits for it, and only the latest waiting town is
 * written, so a burst (several undos) costs one or two writes. Decision 63
 * said about a second after each edit; Codex's review of !60 found that a
 * reload inside that second lost the town, because a write started as the
 * page goes away doesn't reliably finish, and edits are rare enough not to
 * need the delay.
 */
export class Autosave {
  private waiting: SaveFile | null = null;
  private writing: Promise<void> | null = null;

  constructor(
    private readonly store: SaveStore,
    private readonly scenario: Scenario,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The level with the saved town, or null (no save, an unreadable one, or no storage). */
  async restore(): Promise<Scenario | null> {
    try {
      return restoredScenario(this.scenario, await this.store.get(this.scenario.id));
    } catch {
      return null;
    }
  }

  /** The town changed (`mapChanged`): save it now. */
  changed(network: RoadNetwork, laneGraph: LaneGraph): void {
    this.waiting = {
      version: 1,
      savedAt: this.now().toISOString(),
      scenario: this.scenario,
      laneGraph,
      network,
      // Costs are shown, not charged, in M1 (decision 8).
      moneySpent: 0,
    };
    this.writing ??= this.write();
  }

  /** Resolves once every change so far is written (or storage refused it). */
  async flush(): Promise<void> {
    await this.writing;
  }

  /** "Start over": forget the saved town and any change not yet written. */
  async clear(): Promise<void> {
    this.waiting = null;
    await this.writing;
    try {
      await this.store.delete(this.scenario.id);
    } catch {
      // Nothing saved, or no storage: nothing to forget.
    }
  }

  private async write(): Promise<void> {
    while (this.waiting) {
      const save = this.waiting;
      this.waiting = null;
      try {
        await this.store.put(this.scenario.id, save);
      } catch {
        // No storage (private browsing, quota): the game goes on without saving.
      }
    }
    this.writing = null;
  }
}
