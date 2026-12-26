import { expect, test } from '@playwright/test';
import { en } from './words';
import { toolLabel, toolNames } from '../src/ToolIcon';
import { buildButton, openBuild, tray } from './helpers';

test('shell paints while the canvas chunk is held back', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/MapCanvas-*.js', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto('/?smoke=1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('banner')).toBeVisible();
    // The play bar is there, with nothing to play or build on yet.
    await expect(page.locator('.play-bar')).toBeVisible();
    await expect(buildButton(page)).toBeDisabled();
    await expect(page.locator('.map-loading')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    // The loading veil is part of the shell: it says what is happening from the first paint.
    const veil = page.locator('.loading-veil');
    await expect(veil).toBeVisible();
    await expect(veil.getByText(en['loading.roads'])).toBeVisible();
    await expect(veil.locator('strong')).toHaveText(en['loading.titlePlain']);
    await expect(veil.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
  } finally {
    release();
  }
  await expect(page.locator('canvas')).toBeVisible();
  // Once the map is ready the veil is gone.
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  await expect(page.locator('.loading-veil')).toHaveCount(0);
});

test('benchmark still runs through the lazy canvas', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?bench=1');
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: en['time.pause'], exact: true })).toBeDisabled();
  await expect(page.getByText(en['bench.title'], { exact: true })).toBeVisible({ timeout: 75_000 });
  await expect(page.getByRole('button', { name: en['bench.copy'] })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('title is present before scripts run', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(baseURL!);
    await expect(page).toHaveTitle(en['app.title']);
  } finally {
    await context.close();
  }
});

test('the Build tray fits every screen: each tool has an icon, a name in one line and a touch target @core', async ({
  page,
}) => {
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  await openBuild(page);
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 834, height: 1112 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const size = `${viewport.width} \u00d7 ${viewport.height}`;
    const tiles = tray(page).locator('.tool-tile');
    await expect(tiles).toHaveCount(toolNames.length);
    for (const [index, tool] of toolNames.entries()) {
      const name = en[toolLabel[tool] as keyof typeof en];
      const tile = tiles.nth(index);
      await expect(tile).toHaveAccessibleName(name);
      await expect(tile.locator('svg[aria-hidden="true"] path')).toHaveAttribute('d', /\S+/);
      await expect(tile.locator('.tool-name')).toHaveText(name);
    }
    // Upright, the tray has its heading; on its side or on a desk it is one row.
    const upright = viewport.width < viewport.height;
    await expect(tray(page).locator('.tray-title')).toBeVisible({ visible: upright });
    // A desk shows the tools' number keys.
    const desk = viewport.width >= 1024 && viewport.height >= 500;
    await expect(tray(page).locator('kbd').first()).toBeVisible({ visible: desk });

    const boxes = await tray(page).evaluate((element) => {
      const box = (item: Element) => {
        const { left, right, top, bottom, width, height } = item.getBoundingClientRect();
        return { left, right, top, bottom, width, height };
      };
      const lines = (item: Element) => {
        const range = document.createRange();
        range.selectNodeContents(item);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      };
      const bar = document.querySelector('.play-bar')!;
      const hud = document.querySelector('.hud')!;
      const pin = element.querySelector('.tray-pin')!;
      return {
        tray: box(element),
        bar: box(bar),
        hud: box(hud),
        pin: box(pin),
        // Pin's target is its 34-point pill and the margin around it that takes taps.
        pinTarget: parseFloat(getComputedStyle(pin, '::after').height),
        tiles: [...element.querySelectorAll('.tool-tile')].map(box),
        names: [...element.querySelectorAll('.tool-name')].map((name) => ({
          ...box(name),
          lines: lines(name),
        })),
        screen: innerWidth,
      };
    });
    // The tray is on screen, under the chips and right above the play bar.
    expect(boxes.tray.left, size).toBeGreaterThanOrEqual(0);
    expect(boxes.tray.right, size).toBeLessThanOrEqual(boxes.screen);
    expect(boxes.tray.top, size).toBeGreaterThanOrEqual(boxes.hud.bottom);
    expect(boxes.tray.bottom, size).toBeLessThanOrEqual(boxes.bar.top);
    expect(boxes.pin.width, size).toBeGreaterThanOrEqual(44);
    expect(boxes.pinTarget, size).toBeGreaterThanOrEqual(44);
    for (const [index, tile] of boxes.tiles.entries()) {
      const label = `${size}: ${toolNames[index]}`;
      expect(tile.width, label).toBeGreaterThanOrEqual(44);
      expect(tile.height, label).toBeGreaterThanOrEqual(44);
      expect(tile.left, label).toBeGreaterThanOrEqual(boxes.tray.left);
      expect(tile.right, label).toBeLessThanOrEqual(boxes.tray.right);
      // A name is one line, inside the tray, and clear of the next tile's name.
      const name = boxes.names[index]!;
      expect(name.lines, label).toBe(1);
      expect(name.left, label).toBeGreaterThanOrEqual(boxes.tray.left);
      expect(name.right, label).toBeLessThanOrEqual(boxes.tray.right);
      const next = boxes.names[index + 1];
      if (next) expect(name.right, label).toBeLessThan(next.left);
    }
  }
});
