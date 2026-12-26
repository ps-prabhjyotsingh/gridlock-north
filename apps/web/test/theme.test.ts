import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { mapColor } from '../src/theme/design-map-tokens';
import { size, uiColor } from '../src/theme/design-tokens';
import { mapTokens } from '../src/theme/map-tokens';
import { tokens } from '../src/theme/tokens';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const tokensCss = read('../src/theme/design-tokens.css');
const stylesCss = read('../src/styles.css');
const handoff = JSON.parse(read('../../../docs/design/handoff/01-tokens.json')) as {
  typography: { fredoka: { budgetKB: number } };
  motion: { reducedMotion: Record<string, string> };
};

/** The custom properties a stylesheet's first `:root` block declares. */
function rootProperties(css: string): Map<string, string> {
  const block = /:root\s*\{([^}]*)\}/.exec(css)![1]!;
  return new Map(
    [...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((match) => [
      match[1]!,
      match[2]!.trim(),
    ]),
  );
}

const generated = rootProperties(tokensCss);

it.each(Object.entries(mapTokens.color))('map colour %s is valid hex', (_name, colour) => {
  expect(colour).toMatch(/^#[0-9a-f]{6}$/i);
});

it('takes the Street Level colours from the design tokens', () => {
  expect(generated.get('--color-ink')).toBe('#22212b');
  expect(generated.get('--color-accent')).toBe('#2e64e0');
  expect(mapTokens.color.selection.toLowerCase()).toBe(generated.get('--color-accent'));
  // The two colours darkened in design round 3 to pass 4.5:1 on their backgrounds.
  expect(generated.get('--color-warn')).toBe('#966a10');
  expect(generated.get('--color-text-faint')).toBe('#706c7c');
  expect(generated.get('--color-map-background')).toBe(mapColor.day.background.toLowerCase());
});

it('gives the stylesheets every interface token, with units', () => {
  expect(generated.get('--space-2xl')).toBe('16px');
  expect(generated.get('--radius-sheet')).toBe('26px');
  expect(generated.get('--radius-bubble')).toBe('20px 20px 20px 6px');
  expect(generated.get('--border-control')).toBe('2px');
  expect(generated.get('--elevation-card')).toBe('0 4px 0 #22212b');
  expect(generated.get('--type-card-title-size')).toBe('22px');
  expect(generated.get('--type-card-title-weight')).toBe('600');
  expect(generated.get('--type-card-title-family')).toBe('var(--font-display)');
  expect(generated.get('--type-caps-label-letter-spacing')).toBe('1px');
  expect(generated.get('--motion-panel')).toBe('180ms');
  expect(generated.get('--motion-chip-hold')).toBe('8000ms');
  expect(generated.get('--ease-standard')).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)');
  // What B26 and B27 build with.
  expect(generated.get('--size-hud-chip-phone')).toBe('44px');
  expect(generated.get('--size-speed-button-w')).toBe('44px');
  expect(generated.get('--size-bar-phone')).toBe('60px');
  expect(generated.get('--size-panel-width-desk')).toBe('420px');
  expect(generated.get('--size-sheet-max-height-phone')).toBe('720px');
  expect(generated.get('--size-meter-phone-w')).toBe('52px');
  expect(generated.get('--size-meter-phone-h')).toBe('12px');
  expect(generated.get('--size-tool-tile-desktop-w')).toBe('74px');
  for (const [name, value] of generated) {
    expect(value, name).not.toMatch(/null|undefined|\[object/);
  }
});

it('keeps the map palette and the interface tokens out of the first download’s JavaScript', () => {
  // The entry chunk imports tokens.ts: it may hold only what JavaScript needs.
  expect(Object.keys(tokens)).toEqual(['editor']);
  expect(read('../src/theme/tokens.ts')).not.toMatch(/from '[^']*map-tokens'/);
  expect(read('../src/main.tsx')).toContain("import './theme/design-tokens.css'");
  expect(tokens.editor.touchTargetPoints).toBe(size.touchTarget);
  expect(mapTokens.color.road).toBe(mapColor.day.road.arterial);
});

/** WCAG 2 contrast ratio of two hex colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((at) => {
      const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

it.each([
  ['ink', 'surface'],
  ['ink', 'surfaceWarm'],
  ['textMuted', 'surface'],
  ['textMuted', 'surfaceWarm'],
  ['textFaint', 'surface'],
  ['onColor', 'accent'],
  ['onColor', 'good'],
  ['onColor', 'alarm'],
  ['onColor', 'warn'],
  ['alarmInk', 'alarmTint'],
  ['accent', 'surface'],
] as const)('text in %s on %s passes 4.5:1', (text, background) => {
  expect(contrast(uiColor[text], uiColor[background])).toBeGreaterThanOrEqual(4.5);
});

it('uses Fredoka for display type and the system font for body text', () => {
  const display = generated.get('--font-display')!;
  const body = generated.get('--font-body')!;
  expect(display).toMatch(/^Fredoka, 'Fredoka Fallback', system-ui/);
  expect(body).toMatch(/^system-ui/);
  expect(body).not.toContain('Fredoka');
  expect(`${display}${body}`).not.toContain('Inter');
  // The fallback face is generated from the handoff's metrics, not written by hand.
  expect(tokensCss).toMatch(
    /@font-face\s*\{\s*font-family: 'Fredoka Fallback';\s*src: local\('Arial'\);\s*size-adjust: 98%;\s*ascent-override: 97%;\s*descent-override: 24%;/,
  );
  expect(stylesCss).not.toContain('Fredoka Fallback');
});

it('serves its own font, within the handoff’s size limit, and asks no font service', () => {
  const html = read('../index.html');
  const font = readFileSync(
    fileURLToPath(new URL('../src/theme/fonts/fredoka-latin-600.woff2', import.meta.url)),
  );
  expect(font.byteLength).toBeLessThanOrEqual(handoff.typography.fredoka.budgetKB * 1000);
  expect(stylesCss).toContain("url('./theme/fonts/fredoka-latin-600.woff2')");
  expect(stylesCss).toMatch(/font-weight: 600;\s*font-display: swap;/);
  expect(html).toContain('rel="preload"');
  expect(html).toContain('/src/theme/fonts/fredoka-latin-600.woff2');
  expect(`${stylesCss}${tokensCss}${html}`).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
});

/**
 * The declarations of every rule in `css` one of whose selectors is
 * `selector` (or starts with it, when `selector` ends in "("), outside the
 * reduced-motion block.
 */
function rule(css: string, selector: string): string {
  const plain = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@media \(prefers-reduced-motion: reduce\)[\s\S]*$/, '');
  const bodies: string[] = [];
  for (const [, selectors, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = selectors!.split(/,(?![^(]*\))/).map((item) => item.trim());
    const found = list.some((item) =>
      selector.endsWith('(') ? item.startsWith(selector) : item === selector,
    );
    if (found) bodies.push(body!);
  }
  if (bodies.length === 0) throw new Error(`No rule for ${selector}`);
  return bodies.join('\n');
}

it('gives controls the shared states: border and shadow, a press that sinks, a quiet disabled', () => {
  const button = rule(stylesCss, 'button');
  expect(button).toContain('border: var(--border-control) solid var(--color-ink)');
  expect(button).toContain('box-shadow: var(--elevation-chip)');
  const local = rootProperties(stylesCss);
  // Pressed: the content moves down 3 pt, into the shadow, which goes; 80 ms.
  expect(local.get('--press-depth')).toBe('3px');
  expect(generated.get('--elevation-chip')).toBe('0 3px 0 #22212b');
  expect(local.get('--motion-press')).toBe('80ms');
  const pressed = rule(stylesCss, 'button:active:not(:disabled)');
  expect(pressed).toContain('transform: translateY(var(--press-depth))');
  expect(pressed).toContain('box-shadow: none');
  const disabled = rule(stylesCss, 'button:disabled');
  expect(disabled).toContain('color: var(--color-disabled)');
  expect(disabled).toContain('border-color: var(--color-border-soft)');
  expect(disabled).toContain('box-shadow: none');
  expect(rule(stylesCss, 'button:hover:not(')).toContain('background: var(--color-surface-warm)');
});

it('rings keyboard focus in accent: 3 pt, a 2 pt gap, lighter on dark fills, on every control', () => {
  const local = rootProperties(stylesCss);
  expect(local.get('--focus-ring')).toBe('3px');
  expect(local.get('--focus-gap')).toBe('2px');
  const selectors = /([^{}]*canvas:focus-visible)\s*\{([^}]*)\}/.exec(stylesCss)!;
  for (const control of ['button', 'select', 'input', 'textarea', 'canvas']) {
    expect(selectors[1]).toContain(`${control}:focus-visible`);
  }
  expect(selectors[2]).toContain('outline: var(--focus-ring) solid var(--color-accent)');
  expect(selectors[2]).toContain('outline-offset: var(--focus-gap)');
  expect(rule(stylesCss, "button[aria-pressed='true']:focus-visible")).toContain(
    'outline-color: var(--color-accent-ring)',
  );
});

/** The custom properties a stylesheet redefines for players who ask for less motion. */
function reducedProperties(css: string): Map<string, string> {
  const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\n\})/.exec(css)![1]!;
  return rootProperties(block);
}

it('redefines every motion duration for reduced motion, from the handoff', () => {
  // Generated: one property per entry in the handoff's motion.reducedMotion,
  // its figure in milliseconds where it gives one and none at all otherwise.
  const fromHandoff = reducedProperties(tokensCss);
  const kebab = (name: string): string => name.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
  const expected = Object.entries(handoff.motion.reducedMotion).map(([key, text]) => {
    const figure = /(\d+)\s*ms/.exec(text);
    return [`--motion-${kebab(key)}`, figure ? `${figure[1]}ms` : '0ms'];
  });
  expect([...fromHandoff]).toEqual(expected);
  expect(fromHandoff.get('--motion-panel')).toBe('120ms');
  expect(fromHandoff.get('--motion-gus-hop')).toBe('0ms');
  expect(fromHandoff.size).toBe(6);
  // By hand, in styles.css: only what the handoff gives as prose.
  const byHand = reducedProperties(stylesCss);
  expect([...byHand]).toEqual([
    ['--motion-press', '0ms'],
    ['--motion-micro', '0ms'],
    ['--motion-chip', '120ms'],
  ]);
  expect([...byHand.keys()].filter((name) => fromHandoff.has(name))).toEqual([]);
  // Both come after the tokens they override: the generated block follows the
  // generated :root, and styles.css loads after design-tokens.css.
  expect(tokensCss.indexOf('prefers-reduced-motion')).toBeGreaterThan(tokensCss.indexOf(':root'));
  const main = read('../src/main.tsx');
  expect(main.indexOf('design-tokens.css')).toBeLessThan(main.indexOf('styles.css'));
});

it('names only custom properties that exist', () => {
  const known = new Set([...generated.keys(), ...rootProperties(stylesCss).keys()]);
  const used = new Set([...stylesCss.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]!));
  expect([...used].filter((name) => !known.has(name))).toEqual([]);
});
