import { expect, test, type Page } from '@playwright/test';
import { en } from './words';
import { fixTiles, mapCentre, pageAt, quoteButton, showPoint } from './helpers';

// The result chip (B30; 03-components.md › Result chip, 07-flows.md story 1):
// after an edit it offers a replay; on the replay it compares trips through
// the junction edited with the run before. The states themselves are
// tested in test/compare-runs.test.ts; here, that the sim's minutes, the
// edit and the replay reach the chip in a real browser.
//
// The short run that finishes (level-map.ts): a game minute is 600 ticks.

const step = (page: Page, ticks: number) =>
  page.evaluate((n) => window.gridlockTest!.step(n).then((result) => result.tick), ticks);
const pauseButton = (page: Page) =>
  page.getByRole('button', { name: en['time.pause'], exact: true });
const chip = (page: Page) => page.locator('.result-chip-slot');

test('an edit offers a replay, and the replay compares the junction with the run before @core', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 300_000 : 90_000);
  await page.goto('/?smoke=1&level=test-finish');
  const start = page.getByRole('button', { name: en['brief.start'] });
  await expect(start).toBeVisible({ timeout: 90_000 });
  // The map's centre junction, as the map opens.
  const centre = await mapCentre(page);
  await start.click();
  await pauseButton(page).click();
  // No edit yet: no chip.
  await step(page, 650);
  await expect(chip(page)).toHaveCount(0);

  // A fix at the centre junction.
  await showPoint(page, centre);
  const at = await pageAt(page, centre);
  if (isMobile) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  const fix = fixTiles(page).first();
  await expect(fix).toBeEnabled();
  await fix.click();
  await expect(quoteButton(page)).toBeEnabled();
  await quoteButton(page).click();
  await expect(page.locator('[data-map-changes="1"]')).toBeVisible();

  // Nothing to compare yet: the chip offers a replay.
  await expect(chip(page)).toHaveAttribute('data-kind', 'first');
  await expect(chip(page).locator('.result-chip strong')).toHaveText(en['chip.first.title']);
  // A screen reader hears it once, from the chip's status.
  await expect(chip(page).getByRole('status')).toHaveText(en['chip.first.title']);
  const replay = chip(page).getByRole('button', { name: en['chip.first.replay'], exact: true });
  // A phone's card covers the map's top: close it first, as a player would.
  if (isMobile) await page.keyboard.press('Escape');
  await replay.click();

  // The replay plays from the start at once; a whole minute in, the chip compares.
  await expect(page.locator('.speed[data-speed="1"]')).toHaveAttribute('aria-pressed', 'true');
  await pauseButton(page).click();
  await step(page, 650);
  await expect(chip(page)).toHaveAttribute('data-kind', /^(few|better|worse|same)$/);
  // It shrinks to its icon after 8 s, and opens again on a tap.
  const pill = chip(page).locator('.result-chip-pill');
  await expect(pill).toBeVisible({ timeout: 12_000 });
  await pill.click();
  await expect(chip(page).locator('.result-chip')).toBeVisible();
});
