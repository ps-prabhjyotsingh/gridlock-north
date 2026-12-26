import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { measureBundle, checkBudgets } from './check-bundle-size.mjs';

test('each budget passes at its limit and fails one byte over it', () => {
  const budgets = { entry: 100, largestLazy: 200, worker: 50, total: 400 };
  assert.deepEqual(checkBudgets(budgets, budgets), []);
  for (const name of Object.keys(budgets)) {
    assert.equal(checkBudgets({ ...budgets, [name]: budgets[name] + 1 }, budgets).length, 1);
    assert.throws(() => checkBudgets(budgets, { ...budgets, [name]: undefined }), /Invalid budget/);
  }
});

test('counts shell dependencies once, all lazy chunks, worker and CSS; rejects missing outputs', () => {
  const dist = mkdtempSync(join(tmpdir(), 'gridlock-size-'));
  try {
    mkdirSync(join(dist, '.vite'));
    mkdirSync(join(dist, 'assets'));
    const manifest = {
      'index.html': {
        isEntry: true,
        file: 'assets/main.js',
        imports: ['shared', 'shared'],
        dynamicImports: ['src/MapCanvas.tsx'],
      },
      shared: { file: 'assets/shared.js', imports: ['index.html'] },
      'src/MapCanvas.tsx': { isDynamicEntry: true, file: 'assets/map.js' },
    };
    writeFileSync(join(dist, '.vite/manifest.json'), JSON.stringify(manifest));
    const files = ['main.js', 'shared.js', 'map.js', 'other.js', 'sim.worker-hash.js', 'style.css'];
    for (const file of files) writeFileSync(join(dist, 'assets', file), file);
    const size = (file) => gzipSync(file).length;
    assert.deepEqual(measureBundle(dist).metrics, {
      entry: size('main.js') + size('shared.js'),
      largestLazy: Math.max(size('map.js'), size('other.js')),
      worker: size('sim.worker-hash.js'),
      total: files.reduce((sum, file) => sum + size(file), 0),
    });
    manifest['index.html'].imports.push('src/MapCanvas.tsx');
    writeFileSync(join(dist, '.vite/manifest.json'), JSON.stringify(manifest));
    assert.throws(() => measureBundle(dist), /lazy canvas/);
    manifest['index.html'].imports.pop();
    writeFileSync(join(dist, '.vite/manifest.json'), JSON.stringify(manifest));
    rmSync(join(dist, 'assets/sim.worker-hash.js'));
    assert.throws(() => measureBundle(dist), /simulation worker/);
    rmSync(join(dist, 'assets/main.js'));
    assert.throws(() => measureBundle(dist), /Missing built chunk/);
    rmSync(join(dist, '.vite/manifest.json'));
    assert.throws(() => measureBundle(dist), /ENOENT/);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
