import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  DROPPED,
  LEGEND_STEPS,
  MODULES,
  PROPERTIES,
  SOURCE,
  cleaned,
  generateAll,
  generateModule,
  generateStylesheet,
  properties,
  reducedMotion,
} from './sync-design-tokens.mjs';

const handoff = readFileSync(SOURCE, 'utf8');

test('the generated token files match the handoff tokens', async () => {
  for (const [target, text] of await generateAll(handoff)) {
    assert.equal(
      readFileSync(target, 'utf8'),
      text,
      `${basename(target)}: run \`pnpm --filter @gridlock/web tokens\` after changing docs/design/handoff/01-tokens.json`,
    );
  }
});

/** Every leaf of `value` as a dotted path. */
function leaves(value, path = '') {
  if (value === null || typeof value !== 'object') return [path];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, path ? `${path}.${key}` : key),
  );
}

const covers = (prefix, path) => path === prefix || path.startsWith(`${prefix}.`);

test('every value in the handoff lands in exactly one module, and nothing is dropped unnamed', () => {
  const raw = JSON.parse(handoff);
  const exported = MODULES.flatMap((module) => module.exports.map(([, path]) => path));
  for (const path of leaves(raw)) {
    const note = path.split('.').some((key) => key.startsWith('_'));
    const dropped = Object.keys(DROPPED).filter((prefix) => covers(prefix, path));
    const homes = exported.filter((prefix) => covers(prefix, path));
    // The fallback face is the one runtime value that lives only in the stylesheet.
    const fallback = covers('typography.fredoka.fallbackMetrics', path);
    if (note || dropped.length > 0) continue;
    assert.equal(homes.length, 1, `${path} is in ${homes.length} modules`);
    if (fallback) continue;
  }
  // Each dropped path is real, and has a stated reason.
  for (const [path, reason] of Object.entries(DROPPED)) {
    assert.ok(
      leaves(raw).some((leaf) => covers(path, leaf)),
      `${path} is not in the handoff`,
    );
    assert.ok(reason.length > 10, path);
  }
});

test('every interface value becomes a custom property', () => {
  const tokens = cleaned(handoff);
  const names = properties(handoff).map(([name]) => name);
  assert.equal(new Set(names).size, names.length, 'a property is declared twice');
  const at = (path) => path.split('.').reduce((value, key) => value[key], tokens);
  for (const [prefix, path] of PROPERTIES) {
    // Arrays of radii collapse into one shorthand; everything else is one property per value.
    const count = leaves(at(path)).filter((leaf) => {
      const value = leaf.split('.').reduce((v, key) => v?.[key], at(path));
      return value !== null;
    }).length;
    const declared = names.filter(
      (name) => name === `--${prefix}` || name.startsWith(`--${prefix}-`),
    );
    const collapsed = prefix === 'radius' ? at(path).bubble.length - 1 : 0;
    // The map colours in the stylesheet: the background, and the legend's four traffic colours.
    const extra = prefix === 'color' ? 1 + LEGEND_STEPS.length : 0;
    assert.equal(declared.length, count - collapsed + extra, `--${prefix}-*`);
  }
});

test('notes stay out, and the fallback face comes from the handoff’s metrics', async () => {
  const sample = JSON.stringify({
    $schema: 'note',
    checks: { any: 1 },
    color: {
      ui: { ink: '#22212B', warnChanged: 'a note' },
      congestion: {},
      signal: {},
      vehicle: {},
      overlay: {},
      map: { day: { ground: '#DFE2CC', background: '#E4E1D4', _note: 'x' } },
    },
    space: { _unit: 'pt', xs: 4 },
    radius: { bubble: [20, 20, 20, 6] },
    border: {},
    elevation: {},
    typography: {
      family: { display: 'Fredoka, system-ui, sans-serif', body: 'system-ui' },
      fredoka: {
        file: '/fonts/x.woff2',
        fallbackMetrics: {
          family: 'Fredoka Fallback',
          src: 'local("Arial")',
          sizeAdjust: '91%',
          ascentOverride: '97%',
          descentOverride: '24%',
        },
      },
      styles: { button: { family: 'display', size: 16, weight: 600, lineHeight: 1 } },
    },
    motion: {
      reducedMotion: { panel: 'fade 90ms', gusHop: 'none (pose swap only)' },
      duration: { panel: 180, gusHop: 240 },
      easing: {},
    },
    size: { toolTile: { phone: [null, 56], desktop: [74, 66] } },
    editor: { dragThreshold: 6, longPressMs: 500 },
    map: { taper: { length: 20 } },
  });
  const [ui, map] = await Promise.all(MODULES.map((module) => generateModule(sample, module)));
  const css = await generateStylesheet(sample);
  for (const kept of ["ink: '#22212B'", 'xs: 4', 'panel: 180']) assert.ok(ui.includes(kept), kept);
  for (const kept of ["ground: '#DFE2CC'", 'length: 20']) assert.ok(map.includes(kept), kept);
  for (const dropped of ['note', '_unit', 'x.woff2', 'checks']) {
    assert.ok(!`${ui}${map}${css}`.includes(dropped), dropped);
  }
  // Editing thresholds are one constant each, so unused ones leave the bundle.
  assert.ok(ui.includes('export const editorDragThreshold = 6;'));
  assert.ok(ui.includes('export const editorLongPressMs = 500;'));
  assert.ok(!ui.includes('export const editor ='));
  // Reduced-motion timings are for the stylesheet, from the handoff's own words.
  assert.ok(!ui.includes('reducedMotion'));
  assert.deepEqual(reducedMotion(sample), [
    ['--motion-panel', '90ms'],
    ['--motion-gus-hop', '0ms'],
  ]);
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{\s*--motion-panel: 90ms;\s*--motion-gus-hop: 0ms;\s*\}\s*\}/,
  );
  // The map's palette must not ride in the interface module, which the first download imports.
  assert.ok(!ui.includes('ground'));
  for (const line of [
    '--color-ink: #22212b;',
    '--space-xs: 4px;',
    '--radius-bubble: 20px 20px 20px 6px;',
    "--font-display: Fredoka, 'Fredoka Fallback', system-ui, sans-serif;",
    '--type-button-family: var(--font-display);',
    '--type-button-size: 16px;',
    '--type-button-weight: 600;',
    '--type-button-line-height: 1;',
    '--motion-panel: 180ms;',
    '--size-tool-tile-phone-h: 56px;',
    '--size-tool-tile-desktop-w: 74px;',
    '--size-tool-tile-desktop-h: 66px;',
    '--color-map-background: #e4e1d4;',
    'size-adjust: 91%;',
  ]) {
    assert.ok(css.includes(line), line);
  }
  assert.ok(!css.includes('tool-tile-phone-w'), 'a missing value declares nothing');
});

test('a changed reduced-motion note changes the stylesheet', async () => {
  const raw = JSON.parse(handoff);
  raw.motion.reducedMotion.gusHop = 'fade 60ms';
  const css = await generateStylesheet(JSON.stringify(raw));
  assert.ok(css.includes('--motion-gus-hop: 60ms;'));
  assert.notEqual(css, await generateStylesheet(handoff));
});
