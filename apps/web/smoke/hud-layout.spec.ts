import { expect, test, type Page } from '@playwright/test';
import { en } from './words';
import {
  buildButton,
  drawAcross,
  fullControls,
  mapCentre,
  openBuild,
  pageAt,
  pickTool,
  quoteButton,
  settledBox,
  settledCard,
  showPoint,
  toolTile,
  tray,
} from './helpers';

// The HUD's chips and the play bar at the sizes in 04-screens.md and at the
// awkward ones between, with the game paused (the clock chip at its widest)
// and with a panel open beside or below the map. Whatever room the map is
// left with, every chip and the bar stays inside it, nothing overlaps, and
// every target is at least 44 points.

type Box = { name: string; x: number; y: number; width: number; height: number };

/**
 * The map's box, and the boxes of the visible chips, the play bar, the Build
 * tray (when it is open over the map) and the legend; and the Build tools'
 * tiles on screen, wherever they are (a landscape phone has them in the panel).
 */
const measure = (page: Page): Promise<{ map: Box; parts: Box[]; tiles: Box[] }> =>
  page.evaluate(() => {
    const box = (name: string, selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return [];
      const { x, y, width, height } = element.getBoundingClientRect();
      // `display: none` gives an empty box; `visibility: hidden` keeps its box and shows nothing
      // (the legend, and on a phone the play bar, step aside for a card over the map).
      const shown = width > 0 && height > 0 && getComputedStyle(element).visibility !== 'hidden';
      return shown ? [{ name, x, y, width, height }] : [];
    };
    const parts: [string, string][] = [
      ['stars', '.stars-button'],
      ['gridlock', '.gridlock-chip'],
      ['money', '.money-chip'],
      ['clock', '.clock'],
      ['menu', '.menu-button'],
      ['bar', '.play-bar'],
      ['tray', '.play-dock .build-tray'],
      ['legend', '.legend'],
    ];
    const map = box('map', 'main.map-area')[0]!;
    // A card is one of the parts where it floats over the map; beside the map it is not on it.
    const card = box('card', '.context-panel').filter((item) => item.x < map.x + map.width);
    return {
      map,
      parts: [...parts.flatMap(([name, selector]) => box(name, selector)), ...card],
      tiles: [...document.querySelectorAll('.tool-tile')].flatMap((tile, index) => {
        const { x, y, width, height } = tile.getBoundingClientRect();
        return width > 0 && height > 0 ? [{ name: `tile ${index % 7}`, x, y, width, height }] : [];
      }),
    };
  });

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

/**
 * Everything is inside the map, apart and big enough; answers the map's box.
 * With Build open (`building`), its seven tools are on screen as 44-point
 * targets, in the tray over the map or in the panel.
 */
async function sound(page: Page, label: string, building = false): Promise<Box> {
  const { map, parts, tiles } = await measure(page);
  const names = parts.map((part) => part.name);
  for (const needed of ['stars', 'gridlock', 'money', 'clock', 'menu', 'bar']) {
    expect(names, `${label}: ${needed} is shown`).toContain(needed);
  }
  expect(tiles.length, `${label}: the Build tools on screen`).toBe(building ? 7 : 0);
  for (const tile of tiles) {
    expect(tile.width, `${label}: ${tile.name} is 44 points wide`).toBeGreaterThanOrEqual(44);
    expect(tile.height, `${label}: ${tile.name} is 44 points tall`).toBeGreaterThanOrEqual(44);
    expect(tile.x, `${label}: ${tile.name} is on screen`).toBeGreaterThanOrEqual(0);
  }
  for (const part of parts) {
    const inside = (edge: string) => `${label}: ${part.name}'s ${edge} is inside the map`;
    expect(part.x, inside('left')).toBeGreaterThanOrEqual(map.x - 0.5);
    expect(part.x + part.width, inside('right')).toBeLessThanOrEqual(map.x + map.width + 0.5);
    expect(part.y, inside('top')).toBeGreaterThanOrEqual(map.y - 0.5);
    expect(part.y + part.height, inside('bottom')).toBeLessThanOrEqual(map.y + map.height + 0.5);
    expect(part.height, `${label}: ${part.name} is a 44-point target`).toBeGreaterThanOrEqual(44);
  }
  for (const [k, a] of parts.entries()) {
    for (const b of parts.slice(k + 1)) {
      expect(overlap(a, b), `${label}: ${a.name} and ${b.name} overlap`).toBe(false);
    }
  }
  return map;
}

test('the chips and the play bar fit the map at every size, with and without a panel', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'one browser sets every size itself');
  // Sixteen sizes, each closed, with Build open and with a tool in hand: a
  // few seconds here, and several minutes on CI's loaded runner (the test
  // took 1.8 minutes there with a third of these states).
  test.setTimeout(process.env.CI ? 900_000 : 90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?smoke=1&level=test-finish');
  const brief = page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await brief.getByRole('button', { name: en['brief.start'] }).click();
  // Paused: the clock chip carries its pause mark, and is at its widest.
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  await expect(page.locator('.clock')).toHaveAttribute('data-paused', 'true');
  const shown = (selector: string) => page.locator(selector).isVisible();

  /**
   * The forms the HUD and the bar take follow the map's width, not the
   * screen's. The legend steps aside for a card that floats over the map.
   */
  const forms = async (
    map: Box,
    width: number,
    height: number,
    label: string,
    floatingCard = false,
  ) => {
    const desk = width >= 1024 && height >= 500;
    const wide = desk && map.width >= 760;
    expect(await shown('.chip-label'), `${label}: the wide HUD`).toBe(wide);
    expect(await shown('.money-full'), `${label}: money in full`).toBe(wide);
    expect(await shown('.money-tiny'), `${label}: money without decimals`).toBe(map.width < 360);
    expect(await shown('.speed[data-speed="2"]'), `${label}: the 2× speed`).toBe(map.width >= 360);
    expect(await shown('.speed[data-speed="4"]'), `${label}: the 4× speed`).toBe(map.width >= 300);
    expect(await shown('.icon-button.redo'), `${label}: Redo in the bar`).toBe(desk);
    expect(await shown('.legend'), `${label}: the legend`).toBe(
      map.width >= 600 && height >= 500 && !floatingCard,
    );
  };

  for (const [width, height] of [
    // Phones, upright.
    [320, 568],
    [360, 740],
    [375, 667],
    [390, 844],
    [400, 800],
    // Phones and small windows on their side: a panel takes a column of its own.
    [568, 320],
    [600, 400],
    [768, 500],
    [844, 390],
    // Tablets, upright.
    [600, 900],
    [768, 1024],
    [834, 1194],
    // Desks.
    [1023, 768],
    [1024, 768],
    [1100, 800],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    const size = `${width} × ${height}`;
    await forms(await sound(page, size), width, height, size);
    // Build open: the tray sits between the chips and the play bar.
    await openBuild(page);
    const withTray = `${size}, Build open`;
    await forms(await sound(page, withTray, true), width, height, withTray);
    // A tool in hand: its card. On a desk it is beside the map, and the tray
    // stays over the map. Everywhere else the tools are in the card: a sheet
    // over the map on phones and tablets (it is one of the parts `sound`
    // checks: inside the map, under the chips, above the bar), and a panel
    // beside the map on a landscape phone.
    await toolTile(page, 'roads').click();
    const card = page.getByRole('complementary');
    const box = await settledBox(page).then(() => settledCard(page));
    const withPanel = `${size}, card open`;
    const map = await sound(page, withPanel, true);
    const desk = width >= 1024 && height >= 500;
    const beside = desk || (width > height && height < 500);
    await forms(map, width, height, withPanel, !beside);
    await expect(page.locator('.play-dock .build-tray')).toBeVisible({ visible: desk });
    await expect(page.locator('.context-panel .build-tray')).toBeVisible({ visible: !desk });
    if (beside) expect(box.x, `${withPanel}: beside the map`).toBeCloseTo(map.x + map.width, 0);
    else expect(box.x + box.width, `${withPanel}: over the map`).toBeLessThanOrEqual(map.width);
    // The card's own controls are in reach: Close, and Pin where the tools are in the card.
    await expect(card.getByRole('button', { name: en['editor.close'] })).toBeInViewport();
    if (!desk) await expect(tray(page).locator('.tray-pin')).toBeInViewport();
    await toolTile(page, 'roads').click();
    await expect(page.getByRole('complementary')).toHaveCount(0);
    await buildButton(page).click();
    await expect(tray(page)).toHaveCount(0);
  }
});

test('on the shortest landscape phone a card keeps Close and its quote row in reach', async ({
  page,
  context,
  isMobile,
}) => {
  // A page load, a drawn road and a quote: room for CI's slow runner.
  test.setTimeout(process.env.CI ? 400_000 : 60_000);
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  const centre = await mapCentre(page);
  await pickTool(page, 'roads');
  await drawAcross(page, context, isMobile, centre);
  const card = page.getByRole('complementary');
  await expect(quoteButton(page)).toBeEnabled();
  // Both ends of the card are on screen together, however much is between.
  await expect(card.getByRole('button', { name: en['editor.close'] })).toBeInViewport();
  await expect(quoteButton(page)).toBeInViewport();
  await expect(
    card.getByRole('button', { name: en['roads.cancel'], exact: true }),
  ).toBeInViewport();
  // What is between can be scrolled to: Full controls, and the last of the body.
  await fullControls(page).scrollIntoViewIfNeeded();
  await expect(fullControls(page)).toBeInViewport();
  await fullControls(page).click();
  await card.locator('.card-body > :last-child').scrollIntoViewIfNeeded();
  await expect(card.locator('.card-body > :last-child')).toBeInViewport();
  await expect(quoteButton(page)).toBeInViewport();
});

test('the lanes table fits the narrowest cards: a 320 phone and a landscape phone’s panel', async ({
  page,
  isMobile,
}) => {
  // Two page loads, each with a lane card: it took 2.7 minutes on CI's runner.
  test.setTimeout(process.env.CI ? 600_000 : 90_000);
  for (const [width, height] of [
    [320, 568],
    [568, 320],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/?smoke=1');
    await expect(page.locator('[data-sim-tick]')).toBeVisible();
    const centre = await mapCentre(page);
    await pickTool(page, 'lanes');
    // Aim once the tool's card has arrived and the map has made room for it:
    // aimed mid-slide on CI's runner, the tap missed the road (pipeline 1664).
    await settledBox(page);
    // The road east of the centre junction, a little south of its line.
    const road = { x: centre.x + 70, y: centre.y + 2 };
    await showPoint(page, road);
    const at = await pageAt(page, road);
    if (isMobile) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await fullControls(page).click();
    const table = page.locator('.lanes-grid');
    await table.scrollIntoViewIfNeeded();
    const size = `${width} × ${height}`;
    // Nothing reaches past the card, and no cell runs into the next.
    const fit = await table.evaluate((element) => {
      const body = element.closest('.card-body') ?? element.parentElement!;
      const room = body.getBoundingClientRect();
      const rows = [...element.querySelectorAll('tbody tr')].map((row) =>
        [...row.children].map((cell) => cell.getBoundingClientRect()),
      );
      return {
        inside: element.getBoundingClientRect().right <= room.right + 0.5,
        apart: rows.every((cells) =>
          cells.every((cell, k) => k === 0 || cells[k - 1]!.right <= cell.left + 0.5),
        ),
        targets: [...element.querySelectorAll('button')].every(
          (button) => button.getBoundingClientRect().width >= 44,
        ),
      };
    });
    expect(fit.inside, `${size}: inside the card`).toBe(true);
    expect(fit.apart, `${size}: cells apart`).toBe(true);
    expect(fit.targets, `${size}: 44-point toggles`).toBe(true);
  }
});
