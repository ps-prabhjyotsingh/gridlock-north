import { ScenarioSchema } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import { isLevel, levelMapOf } from '../src/level-map';
import { levelScenario } from '../src/sim-client';

describe('the map a page asks for', () => {
  it('opens the first level on the front page, and the demo town only when asked', () => {
    // The game's own address: Elmvale, with its brief.
    expect(levelMapOf('')).toBe('elmvale');
    expect(levelMapOf('?utm_source=mail')).toBe('elmvale');
    // The open demo town, asked for by name; smoke tests and the benchmark keep theirs.
    expect(levelMapOf('?map=town')).toBeUndefined();
    expect(levelMapOf('?smoke=1')).toBeUndefined();
    expect(levelMapOf('?bench=1')).toBeUndefined();
  });

  it('reads the first level and the blank lot from the address', () => {
    expect(levelMapOf('?map=blank')).toBe('blank');
    expect(levelMapOf('?level=elmvale')).toBe('elmvale');
    expect(levelMapOf('?smoke=1&level=elmvale&map=blank')).toBe('elmvale');
    expect(levelMapOf('?level=elmvale&map=town')).toBe('elmvale');
    expect(levelMapOf('?map=town&level=nowhere')).toBeUndefined();
  });

  it('opens the first level for an unknown or empty level or map, never the demo town', () => {
    for (const address of ['?level=nowhere', '?level=', '?map=nowhere', '?map=', '?level&map']) {
      expect(levelMapOf(address)).toBe('elmvale');
    }
    // Smoke tests and the benchmark keep their own towns whatever else is asked.
    expect(levelMapOf('?smoke=1&level=nowhere')).toBeUndefined();
    expect(levelMapOf('?bench=1&map=')).toBeUndefined();
  });

  it('offers the short test runs to smoke tests only', () => {
    expect(levelMapOf('?smoke=1&level=test-finish')).toBe('test-finish');
    expect(levelMapOf('?smoke=1&level=test-jam')).toBe('test-jam');
    expect(levelMapOf('?level=test-finish')).toBe('elmvale');
    expect(levelMapOf('?level=test-jam&map=blank')).toBe('blank');
  });

  it('knows a level, which opens on a brief and is not autosaved, from a plain map', () => {
    expect(isLevel('elmvale')).toBe(true);
    expect(isLevel('test-finish')).toBe(true);
    expect(isLevel('test-jam')).toBe(true);
    expect(isLevel('blank')).toBe(false);
    expect(isLevel(undefined)).toBe(false);
  });

  it('plays the first level as it ships, whatever preview flags the address carries', () => {
    const level = levelScenario(false, false, 'elmvale');
    expect(ScenarioSchema.safeParse(level).success).toBe(true);
    expect(level.id).toBe('elmvale-rush');
    expect(level.mode).toBe('campaign');
    expect(levelScenario(false, true, 'elmvale', '?busyness=2&chaos=0.3')).toEqual(level);
  });

  it.each(['elmvale', 'test-finish', 'test-jam'] as const)(
    'has a valid run with goals, and a string for the title, brief and every goal, for %s',
    (map) => {
      const level = levelScenario(false, true, map);
      expect(ScenarioSchema.safeParse(level).success).toBe(true);
      expect(level.mode).toBe('campaign');
      expect(level.goals.length).toBeGreaterThan(0);
      expect(level.durationS).toBeGreaterThan(0);
      const keys = [
        level.titleKey,
        level.titleKey.replace(/\.title$/, '.brief'),
        ...level.goals.map((goal) => goal.labelKey),
      ];
      for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
    },
  );
});
