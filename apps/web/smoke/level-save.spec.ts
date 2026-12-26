import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { en } from './words';
import {
  buildButton,
  drawAcross,
  mapCentre,
  pageAt,
  pickTool,
  quoteButton,
  showPoint,
  tray,
} from './helpers';

type At = { x: number; y: number };

// A level's progress across a reload (save/level-save.ts): its edits are kept
// on the device and played again, so the roads and the money spent come back
// together. Each test gets a fresh browser context, so IndexedDB starts empty.

const address = '/?smoke=1&autosave=1&level=test-finish';
const briefOf = (page: Page) =>
  page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
const startOf = (page: Page) =>
  briefOf(page).getByRole('button', { name: en['brief.start'], exact: true });
const startOverOf = (page: Page) =>
  briefOf(page).getByRole('button', { name: en['toast.startOver'] });
const hostOf = (page: Page) => page.locator('[data-node-count]');
const moneyOf = (page: Page) => page.locator('[data-money]');
const left = (amount: number) =>
  en['brief.budgetLeft'].replace('{amount}', amount.toLocaleString('en-US'));
const full = en['brief.budget'].replace('{amount}', '2,500,000');
const pause = (page: Page) => page.getByRole('button', { name: en['time.pause'], exact: true });

/** Done: the tray and the tool's panel close. */
async function done(page: Page) {
  await buildButton(page).click();
  await expect(tray(page)).toHaveCount(0);
}

/** As the B8 case: a road north–south across the one east of the centre junction (`centre`, on the map). */
async function buildRoad(page: Page, context: BrowserContext, isMobile: boolean, centre: At) {
  const changes = Number((await hostOf(page).getAttribute('data-map-changes')) ?? 0);
  await pickTool(page, 'roads');
  await drawAcross(page, context, isMobile, centre);
  await quoteButton(page).click();
  await expect(hostOf(page)).toHaveAttribute('data-map-changes', String(changes + 1));
  await done(page);
}

/** A second edit that needs the first: a fix at the junction the new road made. */
async function stopSigns(page: Page, isMobile: boolean, centre: At) {
  const changes = Number((await hostOf(page).getAttribute('data-map-changes')) ?? 0);
  await pickTool(page, 'junctions');
  const crossing = { x: centre.x + 90, y: centre.y };
  await showPoint(page, crossing);
  const { x, y } = await pageAt(page, crossing);
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  // The Junctions tool's presets are the card's priced fix tiles: the first
  // one there (a junction with no control is offered lights first).
  const fix = page.getByRole('complementary').locator('.fix-tile').first();
  await expect(fix).toBeEnabled();
  await fix.click();
  await quoteButton(page).click();
  await expect(hostOf(page)).toHaveAttribute('data-map-changes', String(changes + 1));
  await done(page);
}

/** The level's saved record in the browser's storage (null when there is none), changed by `change` first if given. */
async function savedRecord(page: Page, change?: 'unreadable' | 'refused') {
  return page.evaluate(async (how) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gridlock-north');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('no storage'));
    });
    const run = <T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction('saves', mode);
        const request = ask(transaction.objectStore('saves'));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error ?? new Error('storage failed'));
      });
    const keys = (await run('readonly', (store) => store.getAllKeys())) as string[];
    const key = keys.find((name) => name.startsWith('level:'));
    if (!key) return null;
    const record = (await run('readonly', (store) => store.get(key))) as {
      revision: number;
      batches: unknown[][];
    };
    if (how) {
      record.batches[0] =
        how === 'unreadable'
          ? // No such operation: the worker can't read the batch at all.
            [{ op: 'paint', colour: 'red' }]
          : // A real operation on a road the level doesn't have: the worker refuses it.
            [{ op: 'removeRoad', roadId: 'no-such-road' }];
      await run('readwrite', (store) => store.put(record, key));
    }
    return { revision: record.revision, batches: record.batches.length };
  }, change);
}

test('a level keeps its roads and the money spent across a reload, and Start over gives both back @core', async ({
  page,
  context,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.goto(address);
  const brief = briefOf(page);
  const start = startOf(page);
  const startOver = startOverOf(page);
  const host = hostOf(page);
  const money = moneyOf(page);

  // A first visit: nothing to bring back.
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await expect(brief.getByText(full)).toBeVisible();
  await expect(brief.getByText(en['brief.restored'])).toHaveCount(0);
  await expect(startOver).toHaveCount(0);
  const centre = await mapCentre(page);
  const original = Number(await host.getAttribute('data-node-count'));
  await start.click();
  await pause(page).click();

  // A road built and undone leaves nothing to bring back.
  await buildRoad(page, context, isMobile, centre);
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  await page.getByRole('button', { name: en['bar.undo'], exact: true }).click();
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await expect(money).toHaveAttribute('data-money', '2500000');
  await page.reload();
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await expect(brief.getByText(full)).toBeVisible();
  await expect(brief.getByText(en['brief.restored'])).toHaveCount(0);
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await start.click();

  // A road built and kept, then stop signs at the junction it made (an edit
  // that only fits once the road is back). After a reload the brief says the
  // roads are back, with the money that was left, and both edits were played
  // again behind it, in order.
  await buildRoad(page, context, isMobile, centre);
  await stopSigns(page, isMobile, centre);
  const remaining = Number(await money.getAttribute('data-money'));
  expect(remaining).toBeLessThan(2_500_000);
  await page.reload();
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await expect(brief.getByText(en['brief.restored'])).toBeVisible();
  await expect(brief.getByText(left(remaining))).toBeVisible();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  await expect(host).toHaveAttribute('data-map-changes', '2');
  await expect(startOver).toBeVisible();
  await start.click();
  await expect(money).toHaveAttribute('data-money', String(remaining));

  // Playing the edits again doesn't save them twice: another reload costs nothing more.
  await page.reload();
  await expect(brief.getByText(left(remaining))).toBeVisible({ timeout: 90_000 });
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  expect(await savedRecord(page)).toMatchObject({ batches: 2 });

  // Start over asks first: it can't be undone. "Keep my roads" (and Escape) keeps them.
  const asking = page.getByRole('dialog', { name: en['startOver.title'] });
  await startOver.click();
  await expect(asking.getByText(en['startOver.body.level'])).toBeVisible();
  await expect(asking.getByRole('button', { name: en['startOver.keep'] })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(asking).toHaveCount(0);
  await expect(brief.getByText(left(remaining))).toBeVisible();
  expect(await savedRecord(page)).toMatchObject({ batches: 2 });

  // Start over: the level as it ships, with all its money, and it stays that way.
  await startOver.click();
  await asking.getByRole('button', { name: en['toast.startOver'] }).click();
  await expect(brief.getByText(full)).toBeVisible({ timeout: 90_000 });
  await expect(brief.getByText(en['brief.restored'])).toHaveCount(0);
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await page.reload();
  await expect(brief.getByText(full)).toBeVisible({ timeout: 90_000 });
  await expect(host).toHaveAttribute('data-node-count', String(original));
  expect(await savedRecord(page)).toBeNull();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a save that can’t be played again is dropped, and the level opens as it ships', async ({
  page,
  context,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.goto(address);
  const brief = briefOf(page);
  await expect(brief).toBeVisible({ timeout: 90_000 });
  const centre = await mapCentre(page);
  const original = Number(await hostOf(page).getAttribute('data-node-count'));

  for (const damage of ['unreadable', 'refused'] as const) {
    await startOf(page).click();
    await pause(page).click();
    await buildRoad(page, context, isMobile, centre);
    await stopSigns(page, isMobile, centre);
    // The first batch no longer makes sense; the second still would, on its own.
    expect(await savedRecord(page, damage)).toMatchObject({ batches: 2 });
    await page.reload();
    // No half-built town, no money missing, nothing left in storage, and no error shown.
    await expect(brief.getByText(full)).toBeVisible({ timeout: 90_000 });
    await expect(brief.getByText(en['brief.restored'])).toHaveCount(0);
    await expect(hostOf(page)).toHaveAttribute('data-node-count', String(original));
    await expect.poll(() => savedRecord(page)).toBeNull();
    await expect(page.getByRole('alert')).toHaveCount(0);
  }
});

test('a level open in two tabs is saved by one of them, and the other says so', async ({
  page,
  context,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.goto(address);
  await expect(briefOf(page)).toBeVisible({ timeout: 90_000 });
  const centre = await mapCentre(page);
  const other = await context.newPage();
  await other.goto(address);
  await expect(briefOf(other)).toBeVisible({ timeout: 90_000 });

  // The first tab builds: saved.
  await page.bringToFront();
  await startOf(page).click();
  await pause(page).click();
  await buildRoad(page, context, isMobile, centre);
  await expect.poll(() => savedRecord(page)).toMatchObject({ batches: 1, revision: 1 });
  await expect(page.getByText(en['save.trouble.elsewhere'])).toHaveCount(0);

  // The second tab, opened before that, builds too: it is told its work isn't saved,
  // and what the first tab saved is still there.
  await other.bringToFront();
  await startOf(other).click();
  await pause(other).click();
  await buildRoad(other, context, isMobile, centre);
  const notice = other.getByText(en['save.trouble.elsewhere']);
  await expect(notice).toBeVisible();
  expect(await savedRecord(other)).toMatchObject({ batches: 1, revision: 1 });
  await other.getByRole('button', { name: en['save.dismiss'] }).click();
  await expect(notice).toHaveCount(0);
});

test('a run that has ended comes back as a fresh run, with its roads and what was spent', async ({
  page,
  context,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.goto(address);
  const brief = briefOf(page);
  await expect(brief).toBeVisible({ timeout: 90_000 });
  const centre = await mapCentre(page);
  const original = Number(await hostOf(page).getAttribute('data-node-count'));
  await startOf(page).click();
  await pause(page).click();
  await buildRoad(page, context, isMobile, centre);
  const remaining = Number(await moneyOf(page).getAttribute('data-money'));
  // The short test level finishes after 1,200 ticks.
  await page.evaluate(() => window.gridlockTest!.step(1300));
  const canvas = page.locator('.map-canvas');
  await expect(canvas).toHaveAttribute('data-run-ended', 'finished');
  await expect(page.getByRole('dialog', { name: en['result.finished.title'] })).toBeVisible();

  await page.reload();
  // Not the result of the old run: the brief of a new one, on the town as built.
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await expect(brief.getByText(en['brief.restored'])).toBeVisible();
  await expect(brief.getByText(left(remaining))).toBeVisible();
  await expect(canvas).toHaveAttribute('data-run-ended', '');
  await expect(hostOf(page)).toHaveAttribute('data-node-count', String(original + 3));
  await startOf(page).click();
  await expect(pause(page)).toBeEnabled();
  await expect(buildButton(page)).toBeEnabled();
});

test('nothing can be played, built or rewound until the level has opened', async ({ page }) => {
  // The sim's worker is held back: the page has its controls, but no level yet.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/sim.worker-*.js', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto(address);
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.locator('.loading-veil')).toBeVisible();
    await expect(pause(page)).toBeDisabled();
    await expect(buildButton(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: en['hud.menu'], exact: true })).toBeDisabled();
    // The keys for Build, a tool, the speed and pause do nothing either.
    await page.keyboard.press('b');
    await page.keyboard.press('1');
    await page.keyboard.press(']');
    await page.keyboard.press('Space');
    await expect(tray(page)).toHaveCount(0);
    await expect(page.getByRole('complementary')).toHaveCount(0);
  } finally {
    release();
  }
  await expect(briefOf(page)).toBeVisible({ timeout: 90_000 });
  await startOf(page).click();
  await expect(pause(page)).toBeEnabled();
  await expect(buildButton(page)).toBeEnabled();
});
