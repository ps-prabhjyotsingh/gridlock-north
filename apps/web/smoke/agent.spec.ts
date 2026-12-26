import { expect, test, type Page } from '@playwright/test';
import { en } from './words';
import {
  buildButton,
  card,
  mapCentre,
  pageAt,
  pickTool,
  quoteButton,
  settledCanvas,
  settledCard,
  tray,
} from './helpers';

// Tap a car to see what it is doing and why (B19, built as a card in B27):
// the sim's own answer for that car, asked again each second.

/** A car standing still, where a tap reaches the map: clear of the chips, the bar and the map's edges. */
async function stoppedCar(page: Page) {
  const box = await settledCanvas(page);
  const hud = (await page.locator('.hud').boundingBox())!;
  const bar = (await page.locator('.play-bar').boundingBox())!;
  const cars = await page.evaluate(() => window.gridlockTest!.agents());
  const car = cars
    .filter(
      (item) =>
        item.speed < 0.1 &&
        item.x > 40 &&
        item.x < box.width - 40 &&
        item.y > hud.y + hud.height + 30 - box.y &&
        item.y < bar.y - 30 - box.y,
    )
    .sort((a, b) => a.id - b.id)[0];
  expect(car, `a stopped car among ${cars.length} on the map`).toBeTruthy();
  return { x: box.x + car!.x, y: box.y + car!.y };
}

test('a tapped car opens its card, a tool in hand takes the tap instead, and Escape closes it @core', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 60_000);
  await page.goto('/?smoke=1&level=test-jam');
  const brief = page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await brief.getByRole('button', { name: en['brief.start'] }).click();
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  // 300 cars on nine short blocks: by now many stand in queues.
  await page.evaluate(() => window.gridlockTest!.step(1500));
  const tap = (at: { x: number; y: number }) =>
    isMobile ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y);
  const title = card(page).getByRole('heading', { level: 2 });
  const doing = card(page).locator('.agent-doing');
  const activities = Object.entries(en)
    .filter(([key]) => key.startsWith('agent.activity.'))
    .map(([, words]) => words);

  // The car is picked before the road it stands on: the card is the car's.
  const car = await stoppedCar(page);
  await tap(car);
  await expect(title).toHaveText(en['agent.kind.car']);
  // What it is doing, in a sentence that starts with one of the activities and ends with a stop.
  await expect(doing).toHaveText(/\.$/);
  const sentence = await doing.innerText();
  expect(activities.some((words) => sentence.startsWith(words))).toBe(true);
  // It has been standing: the card says for how long.
  await expect(card(page).getByText(/^Stopped \d+:\d\d$/)).toBeVisible();
  // Looking at a car changes nothing: no price, no tools.
  await expect(card(page).locator('.quote-button')).toHaveCount(0);
  await expect(card(page).locator('.fix-tile')).toHaveCount(0);

  // "Show me": the one it waits for gets the card, if there is one.
  const show = card(page).getByRole('button', { name: en['agent.showWho'], exact: true });
  if (await show.count()) {
    await show.click();
    await expect(doing).toHaveText(/\.$/);
    await expect(title).toBeVisible();
    // The card is another car's now: its title has the focus, not the page.
    await expect(title).toBeFocused();
  }

  // Escape closes the card.
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);

  // With a tool in hand a tap is the tool's: the same place gives the Junctions
  // tool's card (a junction's, or its hint), not a car's.
  await pickTool(page, 'junctions');
  await settledCard(page);
  const again = await stoppedCar(page);
  await tap(again);
  await expect(title).not.toHaveText(en['agent.kind.car']);
  await expect(doing).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  if (await tray(page).count()) await buildButton(page).click();
  await expect(tray(page)).toHaveCount(0);

  // After the run ends the cars can still be asked about.
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a card whose car leaves the map says it has gone, and Close closes it', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 60_000);
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  const centre = await mapCentre(page);
  const tap = (at: { x: number; y: number }) =>
    isMobile ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y);
  const title = card(page).getByRole('heading', { level: 2 });

  // The smoke town's cars drive round for ever, so one is taken off the map
  // the other way a car leaves it: its road is removed under it. With the
  // car's card open that can only be a redo, so the removal is made first and
  // undone. The road is the one east of the centre junction.
  await tap(await pageAt(page, { x: centre.x + 90, y: centre.y }));
  await expect(title).toHaveText(en['editor.road']);
  await card(page).getByRole('button', { name: en['roads.remove'], exact: true }).click();
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(host).toHaveAttribute('data-map-changes', '2');

  // The game runs on, ten seconds at a time, until a car is on that road,
  // well clear of the junctions at its ends (a tap near one is the junction's).
  const from = await pageAt(page, { x: centre.x + 40, y: centre.y });
  const to = await pageAt(page, { x: centre.x + 140, y: centre.y });
  const box = (await page.locator('canvas').boundingBox())!;
  const near = ((to.x - from.x) / 100) * 8;
  let car: { x: number; y: number } | undefined;
  for (let rounds = 0; rounds < 120 && !car; rounds++) {
    await page.evaluate(() => window.gridlockTest!.step(100));
    car = (await page.evaluate(() => window.gridlockTest!.agents()))
      .map((item) => ({ id: item.id, x: box.x + item.x, y: box.y + item.y }))
      .filter((item) => item.x > from.x && item.x < to.x && Math.abs(item.y - from.y) < near)
      .sort((a, b) => a.id - b.id)[0];
  }
  expect(car, 'a car on the road east of the centre').toBeTruthy();
  await tap(car!);
  await expect(title).toHaveText(en['agent.kind.car']);
  // The sim's first answer is in: what the car is doing, and no rows standing in for it.
  await expect(card(page).locator('.agent-doing')).toHaveText(/\.$/);
  await expect(card(page).locator('.card-skeleton')).toHaveCount(0);

  // Redo takes the road away again, and the car with it. The card stays, and says so.
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(host).toHaveAttribute('data-map-changes', '3');
  const ended = card(page).locator('.card-ended');
  await expect(ended.getByRole('status')).toHaveText(en['agent.gone']);
  // The card is still the car's, with nothing left on it but the way out.
  await expect(title).toHaveText(en['agent.kind.car']);
  await expect(card(page).locator('.agent-doing')).toHaveCount(0);
  await ended.getByRole('button', { name: en['editor.close'], exact: true }).click();
  await expect(card(page)).toHaveCount(0);
});
