import { expect, test, type Page } from '@playwright/test';
import { drawAcross, mapCentre, pickTool, quoteButton } from './helpers';
import { en } from './words';

// The town between the streets (B28) is made up for drawing, and it makes
// way for roads: a road built through a block must not run under its roofs.

const town = (page: Page) => page.evaluate(() => window.gridlockTest!.scenery());

test('a road built through the shops clears the buildings and parked cars in its way, and undo brings them back', async ({
  page,
  context,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.goto('/?smoke=1&level=elmvale');
  const brief = page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await brief.getByRole('button', { name: en['brief.start'], exact: true }).click();
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  const host = page.locator('[data-node-count]');
  // The town as it opens: houses, shops, cars in the shops' lots, trees.
  const before = await town(page);
  expect(before.buildings).toBeGreaterThan(100);
  expect(before.cars).toBeGreaterThan(20);
  expect(before.trees).toBeGreaterThan(500);

  // A road north to south across the main road, 90 m east of the main
  // crossing: through the shops on both sides of it, and their lots.
  const centre = await mapCentre(page);
  await pickTool(page, 'roads');
  await drawAcross(page, context, isMobile, centre);
  await expect(quoteButton(page)).toBeEnabled();
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  const after = await town(page);
  // Shops and parked cars in its way are gone; the rest of the town stands.
  expect(after.buildings).toBeLessThan(before.buildings);
  expect(after.buildings).toBeGreaterThan(before.buildings - 12);
  expect(after.cars).toBeLessThan(before.cars);
  // Street trees: some gone where the new junction is, new ones along the new road.
  expect(after.trees).not.toBe(before.trees);

  // Undo takes the road away, and the town is as it was.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(host).toHaveAttribute('data-map-changes', '2');
  expect(await town(page)).toEqual(before);
});
