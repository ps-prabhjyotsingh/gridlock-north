// Turns the design handoff's tokens (docs/design/handoff/01-tokens.json, the
// source of truth) into three files in src/theme:
//
// - design-tokens.css: every interface token as a CSS custom property, plus the
//   metric-matched fallback face for the display font. The stylesheets read
//   these, so the interface's tokens cost no JavaScript.
// - design-tokens.ts: the same interface groups for the little JavaScript that
//   needs a value (editing thresholds, timers).
// - design-map-tokens.ts: the map's palette and sizes, which Pixi reads. It is a
//   module of its own so it loads with the map and not with the first screen.
//
// Run it after the handoff file changes: `pnpm --filter @gridlock/web tokens`.
// A test fails when the files drift from the handoff.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCE = resolve(web, '../../docs/design/handoff/01-tokens.json');

/**
 * Parts of the handoff file that are notes for readers, with why each has no
 * place in the generated files. Keys that start with "_" are notes too.
 */
export const DROPPED = {
  $schema: 'a description of the file',
  checks: 'the contrast and lightness tables; test/theme.test.ts recomputes the contrast',
  'color.ui.warnChanged': 'a note on a past change',
  'typography.fredoka.source': 'how the font file is made; see src/theme/fonts/README.md',
  'typography.fredoka.file': 'the font is bundled from src/theme/fonts and served hashed',
  'typography.fredoka.budgetKB': 'checked by test/theme.test.ts against the handoff file',
  'typography.fredoka.display': 'font-display is set where the face is declared, in styles.css',
  'typography.fredoka.budget': 'a note on the download budget',
  'typography.styles.mapStreetLabel.halo': 'prose; the map renderer draws label halos (B28)',
};

/**
 * The TypeScript files, and for each export the part of the handoff file it
 * holds. An export marked 'leaves' becomes one constant per value
 * (`editorDragThreshold`), so the first download carries only the ones used.
 */
export const MODULES = [
  {
    target: resolve(web, 'src/theme/design-tokens.ts'),
    exports: [
      ['uiColor', 'color.ui', 'Interface colours. They do not change at night.'],
      ['space', 'space', 'Spacing steps, points.'],
      ['radius', 'radius', 'Corner radii, points.'],
      ['border', 'border', 'Border widths, points; borders are ink.'],
      ['elevation', 'elevation', 'Hard offset shadows in ink, no blur.'],
      ['typography', 'typography', 'Font families and text styles; sizes in points.'],
      ['motion', 'motion', 'Durations in milliseconds, and easings.'],
      ['size', 'size', 'Component sizes, points.'],
      ['editor', 'editor', 'Editing thresholds: points, milliseconds and metres.', 'leaves'],
    ],
  },
  {
    target: resolve(web, 'src/theme/design-map-tokens.ts'),
    exports: [
      ['congestionColor', 'color.congestion', 'Congestion steps, day and night (decision 59).'],
      ['signalColor', 'color.signal', 'Signal lamps, stop signs and the far-zoom signal disc.'],
      ['vehicleColor', 'color.vehicle', 'Vehicle bodies, lamps and state colours, day and night.'],
      ['overlayColor', 'color.overlay', 'Selection, previews, pins and emote bubbles.'],
      ['mapColor', 'color.map', 'The toy-town map palette, day and night.'],
      ['mapSize', 'map', 'Map drawing sizes: metres unless the name ends in Px.'],
    ],
  },
];

export const STYLESHEET = resolve(web, 'src/theme/design-tokens.css');

/** The traffic colours the legend shows, as `--color-congestion-*`: the day palette's four steps. */
export const LEGEND_STEPS = ['moving', 'slow', 'crawling', 'stopped'];

/**
 * The custom properties in the stylesheet: a name prefix, the part of the
 * handoff file it comes from, and the unit its numbers take.
 */
export const PROPERTIES = [
  ['color', 'color.ui', ''],
  ['space', 'space', 'px'],
  ['radius', 'radius', 'px'],
  ['border', 'border', 'px'],
  ['elevation', 'elevation', ''],
  ['font', 'typography.family', ''],
  ['type', 'typography.styles', ''],
  ['motion', 'motion.duration', 'ms'],
  ['ease', 'motion.easing', ''],
  ['size', 'size', 'px'],
];

/** Text-style fields that are lengths; the rest (weight, line height, opacity) are plain numbers. */
const TYPE_LENGTHS = new Set(['size', 'desktopSize', 'smallSize', 'letterSpacing']);

function clean(value, path) {
  if (Array.isArray(value)) return value.map((item, i) => clean(item, `${path}.${i}`));
  if (value === null || typeof value !== 'object') return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (key.startsWith('_') || childPath in DROPPED) continue;
    out[key] = clean(child, childPath);
  }
  return out;
}

/** The handoff tokens without their notes. */
export function cleaned(json) {
  return clean(JSON.parse(json), '');
}

function at(tokens, path) {
  return path.split('.').reduce((value, key) => value?.[key], tokens);
}

const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const header = (comment) => [
  `${comment} Generated from docs/design/handoff/01-tokens.json by scripts/sync-design-tokens.mjs.`,
  `${comment} Do not edit by hand: change the handoff file and run \`pnpm --filter @gridlock/web tokens\`.`,
];

/** The text of one TypeScript module for the handoff tokens in `json`. */
export async function generateModule(json, module) {
  const tokens = cleaned(json);
  const parts = [...header('//'), ''];
  for (const [name, path, note, shape] of module.exports) {
    // The fallback face and the reduced-motion timings live in the stylesheet;
    // JavaScript has no use for them.
    const value = { ...at(tokens, path) };
    if (name === 'typography') delete value.fredoka;
    if (name === 'motion') delete value.reducedMotion;
    if (shape === 'leaves') {
      parts.push(`// ${note}`);
      for (const [key, leaf] of Object.entries(value)) {
        const constant = `${name}${key[0].toUpperCase()}${key.slice(1)}`;
        parts.push(`export const ${constant} = ${JSON.stringify(leaf)};`);
      }
      parts.push('');
    } else {
      parts.push(`/** ${note} */`);
      parts.push(`export const ${name} = ${JSON.stringify(value)} as const;`, '');
    }
  }
  const options = await prettier.resolveConfig(module.target);
  return prettier.format(parts.join('\n'), { ...options, parser: 'typescript' });
}

/** Every custom property the stylesheet declares, as [name, value] pairs in order. */
export function properties(json) {
  const tokens = cleaned(json);
  const fallback = at(tokens, 'typography.fredoka.fallbackMetrics');
  const out = [];
  const add = (name, value, unit, key) => {
    // No value: the design leaves it to the layout (a phone tool tile's width).
    if (value === null) return;
    if (Array.isArray(value)) {
      // A corner-radius set is one shorthand; a width and height pair is `-w` and `-h`.
      if (name.startsWith('--radius')) {
        out.push([name, value.map((n) => `${n}px`).join(' ')]);
      } else if (value.length === 2) {
        add(`${name}-w`, value[0], unit, key);
        add(`${name}-h`, value[1], unit, key);
      } else {
        throw new Error(`${name}: an array that is neither a radius set nor a width and height`);
      }
    } else if (value !== null && typeof value === 'object') {
      for (const [child, inner] of Object.entries(value)) {
        add(`${name}-${kebab(child)}`, inner, unit, child);
      }
    } else if (name.startsWith('--type-') && key === 'family') {
      out.push([name, `var(--font-${value})`]);
    } else if (name.startsWith('--type-')) {
      out.push([
        name,
        typeof value === 'number' && TYPE_LENGTHS.has(key) ? `${value}px` : `${value}`,
      ]);
    } else if (name === '--font-display' && fallback) {
      // The fallback face follows the display font, so text barely moves when Fredoka arrives.
      out.push([name, value.replace(/^([^,]+),/, `$1, "${fallback.family}",`)]);
    } else {
      out.push([name, typeof value === 'number' ? `${value}${unit}` : `${value}`]);
    }
  };
  for (const [prefix, path, unit] of PROPERTIES) add(`--${prefix}`, at(tokens, path), unit, '');
  // The one map colour the first screen needs: behind the map, and while it loads.
  out.push(['--color-map-background', at(tokens, 'color.map.day.background')]);
  // And the four traffic colours, for the legend's swatches (B26).
  for (const step of LEGEND_STEPS) {
    out.push([`--color-congestion-${step}`, at(tokens, `color.congestion.day.${step}`)]);
  }
  return out;
}

/**
 * The durations a player who asked for less motion gets, as [name, value]
 * pairs, from the handoff's `motion.reducedMotion`: a figure in milliseconds
 * where it gives one ("fade 120ms"), and none at all otherwise ("none", "cut").
 * How an animation changes shape (a fade where it slid) is each component's
 * own rule; these are the timings they all read.
 */
export function reducedMotion(json) {
  const reduced = at(cleaned(json), 'motion.reducedMotion') ?? {};
  return Object.entries(reduced).map(([key, text]) => {
    const figure = /(\d+)\s*ms/.exec(text);
    return [`--motion-${kebab(key)}`, figure ? `${figure[1]}ms` : '0ms'];
  });
}

/** The text of the stylesheet for the handoff tokens in `json`. */
export async function generateStylesheet(json) {
  const fallback = at(cleaned(json), 'typography.fredoka.fallbackMetrics');
  const parts = [...header('/*').map((line) => `${line} */`), ':root {'];
  for (const [name, value] of properties(json)) parts.push(`  ${name}: ${value};`);
  parts.push('}');
  const reduced = reducedMotion(json);
  if (reduced.length > 0) {
    parts.push(
      '/* Less motion, for players who ask their device for it (05-interactions.md › Motion). */',
      '@media (prefers-reduced-motion: reduce) {',
      '  :root {',
      ...reduced.map(([name, value]) => `    ${name}: ${value};`),
      '  }',
      '}',
    );
  }
  if (fallback) {
    parts.push(
      "/* The display font's stand-in until it loads, resized to its metrics. */",
      '@font-face {',
      `  font-family: "${fallback.family}";`,
      `  src: ${fallback.src};`,
      `  size-adjust: ${fallback.sizeAdjust};`,
      `  ascent-override: ${fallback.ascentOverride};`,
      `  descent-override: ${fallback.descentOverride};`,
      '}',
    );
  }
  const options = await prettier.resolveConfig(STYLESHEET);
  return prettier.format(parts.join('\n'), { ...options, parser: 'css' });
}

/** Every generated file: its path and the text it should hold. */
export async function generateAll(json) {
  const files = await Promise.all(
    MODULES.map(async (module) => [module.target, await generateModule(json, module)]),
  );
  return [...files, [STYLESHEET, await generateStylesheet(json)]];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [target, text] of await generateAll(readFileSync(SOURCE, 'utf8'))) {
    writeFileSync(target, text);
    console.log(`Wrote ${target}`);
  }
}
