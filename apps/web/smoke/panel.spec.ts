import { expect, test, type Page } from '@playwright/test';
import { buildButton, pickTool, toolTile, tray } from './helpers';
import { en } from './words';

// The panel for a tool or a tapped road or junction is its own download,
// fetched once the map is up. These cover that download: that it starts
// before anything is tapped, that a tool pressed before it has arrived waits
// for it, and that a download that fails is said so and leaves the game
// running, with a reload to get the panel back.

const chunk = '**/assets/ContextPanel-*.js';
const roadsTool = (page: Page) => toolTile(page, 'roads');
const panel = (page: Page) => page.getByRole('complementary');
const failure = (page: Page) => page.getByRole('alert');

test('the panel is fetched as soon as the map is up, before anything is tapped', async ({
  page,
}) => {
  const fetched = page.waitForResponse(chunk);
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  expect((await fetched).ok()).toBe(true);
  await expect(panel(page)).toHaveCount(0);
});

test('a tool pressed before the panel has arrived waits for it, and Close has the focus when it comes', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(chunk, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto('/?smoke=1');
    await expect(page.locator('[data-sim-tick]')).toBeVisible();
    await pickTool(page, 'roads');
    // The tool is in hand and the game has paused for it; its panel is not here yet.
    await expect(page.getByRole('button', { name: en['time.pause'], exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(panel(page)).toHaveCount(0);
    await expect(failure(page)).toHaveCount(0);
  } finally {
    release();
  }
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(en['tools.roads']);
  // A card gives its title the focus as it opens (05-interactions.md).
  await expect(panel(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(failure(page)).toHaveCount(0);
});

test('a panel that fails to download says so, can be put aside, and comes back with a reload', async ({
  page,
  isMobile,
}) => {
  let failing = true;
  await page.route(chunk, (route) => (failing ? route.abort() : route.continue()));
  await page.goto('/?smoke=1');
  const map = page.locator('[data-sim-tick]');
  await expect(map).toBeVisible();

  await pickTool(page, 'roads');
  await expect(failure(page)).toContainText(en['panel.failed']);
  const reload = failure(page).getByRole('button', { name: en['loading.reload'] });
  await expect(reload).toBeFocused();
  // The rest of the game is still here.
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByRole('banner')).toBeVisible();

  // Close puts the tool down; Build stays open, as it does when any panel
  // closes, and Done sets the game going again.
  await failure(page).getByRole('button', { name: en['editor.close'] }).click();
  await expect(failure(page)).toHaveCount(0);
  await expect(roadsTool(page)).toHaveAttribute('aria-pressed', 'false');
  await buildButton(page).click();
  await expect(tray(page)).toHaveCount(0);
  const before = Number(await map.getAttribute('data-sim-tick'));
  await expect
    .poll(async () => Number(await map.getAttribute('data-sim-tick')))
    .toBeGreaterThan(before);

  // A tap on the map needs the panel too, and says the same.
  const canvas = page.locator('canvas');
  // The map takes back the room the panel had; the tap waits for that.
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await canvas.boundingBox());
        const settled = now === last;
        last = now;
        return settled;
      },
      { intervals: [150] },
    )
    .toBe(true);
  const box = (await canvas.boundingBox())!;
  const position = { x: box.width / 2, y: box.height / 2 };
  if (isMobile) await canvas.tap({ position });
  else await canvas.click({ position });
  await expect(failure(page)).toContainText(en['panel.failed']);

  // The connection is back: a reload fetches the panel, and the tool opens it.
  failing = false;
  await reload.click();
  await expect(map).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
  await pickTool(page, 'roads');
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(en['tools.roads']);
  await expect(panel(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(failure(page)).toHaveCount(0);
});
