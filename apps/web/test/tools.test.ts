import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ToolIcon, builtTools, toolLabel, toolNames } from '../src/ToolIcon';
import { BuildTray } from '../src/hud/BuildTray';
import { t } from '../src/i18n';

const noop = () => undefined;
const tilesOf = (markup: string) =>
  [...markup.matchAll(/<button class="tool-tile"[^>]*>/g)].map(([tile]) => tile);
/** Pin's opening tag and its word, which follows its icon. */
const pinOf = (markup: string) =>
  /(<button class="tray-pin"[^>]*>)<svg.*?<\/svg>([^<]*)</.exec(markup)!;

it('provides seven distinct decorative icons and short translated names', () => {
  const icons = toolNames.map((tool) => {
    const markup = renderToStaticMarkup(createElement(ToolIcon, { tool }));
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('stroke="currentColor"');
    expect(markup).toContain('<path d="M');
    // One short word: a tile on a phone is about 46 points wide.
    expect(t(toolLabel[tool])).toMatch(/^[A-Za-z]{1,10}$/);
    return markup;
  });
  expect(new Set(icons).size).toBe(7);
  expect(new Set(toolNames.map((tool) => t(toolLabel[tool]))).size).toBe(7);
});

it('lays the tray out in key order, with the tools not built yet shown and off', () => {
  const markup = renderToStaticMarkup(
    createElement(BuildTray, {
      tool: 'lanes',
      pinned: true,
      busy: false,
      onTool: noop,
      onPin: noop,
    }),
  );
  const tiles = tilesOf(markup);
  expect(tiles).toHaveLength(7);
  toolNames.forEach((tool, index) => {
    const tile = tiles[index]!;
    const built = (builtTools as readonly string[]).includes(tool);
    expect(tile).toContain(`aria-label="${t(toolLabel[tool])}"`);
    // Off but focusable, with a description that says why.
    expect(tile.includes('disabled=""')).toBe(false);
    expect(tile.includes('aria-disabled="true"')).toBe(!built);
    expect(tile.includes('aria-describedby=')).toBe(!built);
    expect(tile.includes(`title="${t('tools.notYet')}"`)).toBe(!built);
    expect(tile).toContain(`aria-pressed="${tool === 'lanes'}"`);
  });
  // The number keys follow the tiles: 1 to 7.
  expect([...markup.matchAll(/<kbd[^>]*>(\d)<\/kbd>/g)].map(([, key]) => key)).toEqual(
    toolNames.map((_, index) => String(index + 1)),
  );
  const pin = pinOf(markup);
  expect(pin[1]).toContain('aria-pressed="true"');
  expect(pin[2]).toBe(t('tools.pinned'));
});

it('holds every tool while an edit is on its way', () => {
  const markup = renderToStaticMarkup(
    createElement(BuildTray, { tool: null, pinned: false, busy: true, onTool: noop, onPin: noop }),
  );
  // The built ones wait; the rest stay off as always.
  expect(
    tilesOf(markup).every(
      (tile) => tile.includes('disabled=""') || tile.includes('aria-disabled="true"'),
    ),
  ).toBe(true);
  // The description the tools not built yet point at is in the tray.
  expect(markup).toContain(`class="sr-only">${t('tools.notYet')}</span>`);
  expect(pinOf(markup)[2]).toBe(t('tools.pin'));
});
