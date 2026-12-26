/**
 * Maps a page can ask for: `?map=blank` is the blank lot, where B16's gate
 * test builds a town; `?level=elmvale` is the first level (A29). Smoke tests
 * (`?smoke=1`) can also ask for two short runs with goals: `?level=test-finish`
 * ends after two minutes, `?level=test-jam` locks up; and for a town where
 * half the drivers are chaos drivers, `?map=chaos`, so there are incidents to
 * list (levels have none until they opt in to chaos). Kept apart from the sim
 * client so the entry chunk can read the address without loading the sim.
 *
 * The front page (no `level` or `map` in the address) is the first level: a
 * player opening the game lands in Elmvale's rush, with its brief and a short
 * how-to-play. The open demo town is `?map=town`; smoke tests and the
 * benchmark keep their own towns (`?smoke=1`, `?bench=1`).
 */
export type LevelMap = 'blank' | 'elmvale' | 'test-finish' | 'test-jam' | 'test-chaos';

/**
 * The map a page's address asks for; undefined for the demo town, which is
 * only ever asked for by name (`?map=town`), or a smoke test's or the
 * benchmark's own town. Any other address, an unknown or empty `level` or
 * `map` included, is the front page: the first level.
 */
export function levelMapOf(search: string): LevelMap | undefined {
  const params = new URLSearchParams(search);
  const level = params.get('level');
  const map = params.get('map');
  const smoke = params.get('smoke') === '1';
  if (level === 'elmvale') return 'elmvale';
  if (smoke && (level === 'test-finish' || level === 'test-jam')) return level;
  if (smoke && map === 'chaos') return 'test-chaos';
  if (map === 'blank') return 'blank';
  if (map === 'town' || smoke || params.get('bench') === '1') return undefined;
  return 'elmvale';
}

/** A level: a run with goals, which opens on a brief and isn't autosaved yet. */
export function isLevel(map: LevelMap | undefined): boolean {
  return map !== undefined && map !== 'blank' && map !== 'test-chaos';
}
