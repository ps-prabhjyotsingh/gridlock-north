import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { en } from './words';
import { drawAcross, mapCentre, pickTool, quoteButton } from './helpers';

// Each test gets a fresh browser context, so IndexedDB starts empty.

/** Open the smoke map with autosave on, build the B8 case's road, and answer the junction count before it. */
async function buildRoad(page: Page, context: BrowserContext, isMobile: boolean) {
  await page.goto('/?smoke=1&autosave=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  const original = Number(await host.getAttribute('data-node-count'));
  const centre = await mapCentre(page);
  await pickTool(page, 'roads');
  // As the B8 case: north–south across the road east of the centre junction.
  await drawAcross(page, context, isMobile, centre);
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  return { host, original };
}

const restored = (page: Page) => page.getByRole('status').filter({ hasText: en['toast.restored'] });

test('B13 restores a built town after a reload, and Start over brings back the map', async ({
  page,
  context,
  isMobile,
}) => {
  const { host, original } = await buildRoad(page, context, isMobile);
  // Saved about a second after the edit.
  await page.waitForTimeout(1500);

  await page.reload();
  await expect(restored(page)).toBeVisible();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));

  // Start over asks first: keeping the town keeps it, and only the second press throws it away.
  const asking = page.getByRole('dialog', { name: en['startOver.title'] });
  await page.getByRole('button', { name: en['toast.startOver'], exact: true }).click();
  await expect(asking.getByText(en['startOver.body.town'])).toBeVisible();
  await asking.getByRole('button', { name: en['startOver.keep'] }).click();
  await expect(asking).toHaveCount(0);
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  await page.getByRole('button', { name: en['toast.startOver'], exact: true }).click();
  await asking.getByRole('button', { name: en['toast.startOver'], exact: true }).click();
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await expect(page.getByText(en['toast.restored'], { exact: true })).toHaveCount(0);
});

test('B13 keeps a change even when the page is reloaded at once (Codex, !60)', async ({
  page,
  context,
  isMobile,
}) => {
  const { host, original } = await buildRoad(page, context, isMobile);
  // No wait: with a one-second save delay this lost the town.
  await page.reload();
  await expect(restored(page)).toBeVisible();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
});

test('B13 falls back to the shipped map when the worker refuses a saved town (Codex, !60)', async ({
  page,
  context,
  isMobile,
}) => {
  const { host, original } = await buildRoad(page, context, isMobile);
  await page.waitForTimeout(1500);
  // Break the saved town: a road now runs to a junction that doesn't exist.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('gridlock-north');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction('saves', 'readwrite').objectStore('saves');
          const cursor = store.openCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return resolve();
            const save = entry.value as { network: { roads: { toNodeId: string }[] } };
            save.network.roads[0]!.toNodeId = 'nowhere';
            entry.update(save).onsuccess = () => resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(restored(page)).toHaveCount(0);
  // The second worker's load took the loading veil away, and the map runs.
  await expect(page.locator('.loading-veil')).toHaveCount(0);
  await expect(page.locator('.map-canvas')).toHaveAttribute('data-sim-tick', /^\d+$/);
  // The refused save is forgotten.
  await page.reload();
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await expect(restored(page)).toHaveCount(0);
});
