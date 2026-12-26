import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { t as first, type FirstKey } from '../src/i18n';
import firstWords from '../src/i18n/en.json' with { type: 'json' };
import playWords from '../src/i18n/en-play.json' with { type: 'json' };
import { t, words, type TranslationKey } from '../src/i18n/play';

describe('English translations', () => {
  it('returns the requested text', () => {
    expect(t('app.title')).toBe('Gridlock North');
    expect(t('tools.roads')).toBe('Roads');
  });
  it('interpolates values, including zero', () => {
    expect(t('time.speed', { speed: 2 })).toBe('2×');
    expect(t('time.speedLabel', { speed: 0 })).toBe('Play at 0 times speed');
  });
  it('preserves missing parameters and safely falls back for unknown runtime keys', () => {
    expect(t('time.speed')).toBe('{speed}×');
    expect(t('missing.key' as TranslationKey)).toBe('missing.key');
    expect(t('constructor' as TranslationKey)).toBe('constructor');
    expect(first('missing.key' as FirstKey)).toBe('missing.key');
    expect(first('constructor' as FirstKey)).toBe('constructor');
  });
  it('calls the place where roads meet a junction, everywhere (the maintainer, 2026-11-12)', () => {
    // One word for one thing: the tool is "Junctions", so no card, hint or refusal says "intersection".
    const strays = Object.entries(words).filter(([, text]) => /intersection/i.test(text));
    expect(strays).toEqual([]);
    expect(t('editor.node')).toBe('Junction');
    expect(t('tools.junctions')).toBe('Junctions');
  });
});

// The words are in two files (src/i18n/index.ts): the first screen's, and the
// ones that load with the map, so the first download stays small.
describe('the two files of words', () => {
  const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

  /** The file a relative import names, as Vite would find it. */
  const target = (from: string, spec: string): string | null => {
    const base = resolve(dirname(from), spec);
    return (
      [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
        (candidate) => existsSync(candidate) && !existsSync(`${candidate}/index.ts`),
      ) ?? null
    );
  };

  /** Every module the first download holds: what `main.tsx` imports outright, and so on down. */
  const firstDownload = (): Set<string> => {
    const seen = new Set<string>();
    const queue = [resolve(src, 'main.tsx')];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      if (!/\.tsx?$/.test(file)) continue;
      const code = readFileSync(file, 'utf8');
      // `import … from '…'`, `export … from '…'` and bare `import '…'`; not
      // `import type` (erased) and not `import('…')` (another download).
      const outright = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']*)'/gm;
      for (const match of code.matchAll(outright)) {
        const next = target(file, match[1]!);
        if (next) queue.push(next);
      }
    }
    return seen;
  };

  it('share no key, so neither can hide the other’s words', () => {
    const both = Object.keys(firstWords).filter((key) => Object.hasOwn(playWords, key));
    expect(both).toEqual([]);
    expect(Object.keys(words)).toHaveLength(
      Object.keys(firstWords).length + Object.keys(playWords).length,
    );
  });

  it('the first screen’s `t` knows only the first file; the map’s side knows both', () => {
    expect(first('bar.build')).toBe('Build');
    expect(t('bar.build')).toBe('Build');
    expect(t('agent.kind.car')).toBe('Car');
    // To the first screen a later string is unknown: it would show as its key.
    expect(first('agent.kind.car' as FirstKey)).toBe('agent.kind.car');
  });

  it('keep the map’s words out of the first download', () => {
    const modules = firstDownload();
    // The walk found the app, not just its entry point.
    expect(modules.has(resolve(src, 'App.tsx'))).toBe(true);
    expect(modules.has(resolve(src, 'i18n/index.ts'))).toBe(true);
    expect(modules.has(resolve(src, 'i18n/en.json'))).toBe(true);
    // And nothing in it imports the second file, or the module that does.
    expect(modules.has(resolve(src, 'i18n/play.ts'))).toBe(false);
    expect(modules.has(resolve(src, 'i18n/en-play.json'))).toBe(false);
    // The map itself is another download.
    expect(modules.has(resolve(src, 'MapCanvas.tsx'))).toBe(false);
  });

  it('give the first screen every string a tool tile, a toast or a brief can show', () => {
    // Keys built at run time on the first screen's side must all be in the first file.
    const needed = [/^tools\./, /^edit\.rejected\./, /^history\./, /^loading\./, /^scenario\./];
    for (const group of needed) {
      expect(Object.keys(playWords).filter((key) => group.test(key))).toEqual([]);
    }
  });
});
