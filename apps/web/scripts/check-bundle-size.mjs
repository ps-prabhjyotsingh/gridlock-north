import { readFileSync, readdirSync } from 'node:fs';
import { resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function measureBundle(dist) {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8'));
  const sizes = {};
  function walk(directory) {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, item.name);
      if (item.isDirectory()) walk(path);
      else if (/\.(?:js|css)$/.test(item.name)) {
        sizes[relative(dist, path).replaceAll('\\', '/')] = gzipSync(readFileSync(path)).length;
      }
    }
  }
  walk(dist);
  const shell = new Set();
  const visited = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk || !(chunk.file in sizes)) throw new Error(`Missing built chunk: ${key}`);
    shell.add(chunk.file);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  if (!manifest['index.html']?.isEntry) throw new Error('Missing HTML entry in build manifest');
  visit('index.html');
  // Include static JS dependencies so extracting a vendor chunk cannot evade the shell budget.
  const workers = Object.keys(sizes).filter((file) => /\/sim\.worker-[^/]+\.js$/.test(file));
  const lazy = Object.keys(sizes).filter(
    (file) => file.endsWith('.js') && !shell.has(file) && !workers.includes(file),
  );
  if (workers.length !== 1) throw new Error('Expected one separate simulation worker chunk');
  if (
    !lazy.length ||
    !manifest['src/MapCanvas.tsx']?.isDynamicEntry ||
    shell.has(manifest['src/MapCanvas.tsx'].file)
  ) {
    throw new Error('Expected a lazy canvas outside the shell');
  }
  return {
    sizes,
    metrics: {
      entry: [...shell].reduce((sum, file) => sum + sizes[file], 0),
      largestLazy: Math.max(...lazy.map((file) => sizes[file])),
      worker: sizes[workers[0]],
      total: Object.values(sizes).reduce((sum, size) => sum + size, 0),
    },
  };
}

export function checkBudgets(metrics, budgets) {
  const failures = [];
  for (const [name, size] of Object.entries(metrics)) {
    const budget = budgets[name];
    if (!Number.isSafeInteger(budget) || budget <= 0) throw new Error(`Invalid budget: ${name}`);
    if (size > budget) failures.push(`${name}: ${size} exceeds ${budget} gzipped bytes`);
  }
  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { sizes, metrics } = measureBundle(resolve(web, 'dist'));
    const budgets = JSON.parse(readFileSync(resolve(web, 'bundle-budgets.json'), 'utf8'));
    for (const [file, size] of Object.entries(sizes).sort())
      console.log(`${file}: ${size} gzip bytes`);
    for (const [name, size] of Object.entries(metrics))
      console.log(`${name}: ${size} / ${budgets[name]} gzip bytes`);
    const failures = checkBudgets(metrics, budgets);
    if (failures.length) throw new Error(failures.join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
