import { expect, test } from '@playwright/test';
import { card, framesDrawn } from './helpers';
import { en } from './words';

// Gus and the incident list (B19, B20, built in B29): what happened on the
// roads this run, why, and where. The test town is the demo town with half
// its drivers chaos drivers (`?map=chaos`): levels have none yet.

test('Gus opens the incident list: what happened, why, and where on the map', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 400_000 : 60_000);
  await page.goto('/?smoke=1&map=chaos');
  await expect(page.locator('[data-node-count]')).toBeVisible();
  // He arrives a moment after the map, with his drawing.
  const gus = page.locator('.gus-button');
  const heard = page.locator('.gus-button + [role="status"]');
  await expect(gus).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  const size = (await gus.boundingBox())!;
  expect(size.width).toBeGreaterThanOrEqual(44);
  expect(size.height).toBeGreaterThanOrEqual(44);
  const badge = gus.locator('.gus-badge');
  const title = card(page).getByRole('heading', { level: 2 });

  // Nothing has happened yet: he is calm, with no badge. G opens the list,
  // which says so; Escape closes it.
  await expect(badge).toHaveCount(0);
  await expect(gus).toHaveAccessibleName(en['gus.button']);
  await expect(gus).toHaveAttribute('data-pose', 'calm');
  await expect(gus).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('g');
  await expect(title).toHaveText(en['incident.feed.title']);
  await expect(title).toBeFocused();
  await expect(card(page)).toContainText(en['incident.feed.count'].replace('{count}', '0'));
  await expect(card(page)).toContainText(en['incident.feed.empty']);
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);

  // The game runs on, two seconds (30 game seconds) at a time, until something
  // happens: so it is caught while it goes on. (A breakdown goes on for two
  // game minutes; twenty seconds at a time, one that began early in a step
  // was over before the test looked, depending on where the pause fell.)
  for (let rounds = 0; rounds < 400 && !(await badge.count()); rounds++) {
    await page.evaluate(() => window.gridlockTest!.step(20));
    await framesDrawn(page);
  }
  // His badge counts what is new, and so does his name; a screen reader hears
  // the incident once, in a sentence.
  await expect(badge).toHaveText(/^[1-9]\d*$/);
  const count = Number(await badge.innerText());
  await expect(gus).toHaveAccessibleName(en['gus.buttonNew'].replace('{count}', String(count)));
  await expect(heard).toHaveText(
    /^(Near-miss|Crash|Breakdown|Call) · .+ · \d{1,2}:\d\d (AM|PM)\. [A-Z].+\.$/,
  );

  // And he says so, in a bubble beside him: what it was, where and when, and
  // why, in a sentence. "Show me" goes to the place, and the bubble has done its work.
  const bubble = page.locator('.gus-bubble');
  await expect(bubble).toHaveAttribute('data-line', 'incident');
  await expect(bubble.locator('.gus-tag')).toHaveText(
    /^(Near-miss|Crash|Breakdown|Call) · .+ · \d{1,2}:\d\d (AM|PM)$/,
  );
  await expect(bubble.locator('.gus-text')).toHaveText(/^[A-Z].+\.$/);
  const gusBox = (await gus.boundingBox())!;
  const bubbleBox = (await bubble.boundingBox())!;
  expect(bubbleBox.x).toBeGreaterThanOrEqual(gusBox.x + gusBox.width);
  expect(bubbleBox.x + bubbleBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const from = await page.evaluate(() => window.gridlockTest!.screenPoint(0, 0));
  await bubble.getByRole('button', { name: en['gus.actions.show'], exact: true }).click();
  await expect(bubble).toHaveCount(0);
  await expect
    .poll(async () => {
      const now = await page.evaluate(() => window.gridlockTest!.screenPoint(0, 0));
      return Math.abs(now.x - from.x) + Math.abs(now.y - from.y);
    })
    .toBeGreaterThan(1);

  // His button opens the list: the newest incident first, with what it was,
  // where and when; why, in a sentence; and a row for each thing that followed.
  await gus.click();
  await expect(title).toHaveText(en['incident.feed.title']);
  await expect(title).toBeFocused();
  const incident = card(page).locator('.incident').first();
  const heading = incident.getByRole('heading', { level: 3 });
  await expect(heading).toHaveText(
    /^(Near-miss|Crash|Breakdown|Call) · .+ · \d{1,2}:\d\d (AM|PM)$/,
  );
  // He is alarmed while it goes on; a near-miss is over as it happens (but
  // something before it may still be going on).
  const nearMiss = (await heading.innerText()).startsWith('Near-miss');
  if (!nearMiss) await expect(gus).toHaveAttribute('data-pose', 'alarmed');
  else if ((await card(page).locator('.incident').count()) === 1) {
    await expect(gus).toHaveAttribute('data-pose', 'calm');
  }
  // With the list open, nothing is new any more.
  await expect(badge).toHaveCount(0);
  await expect(incident.locator('.why-box')).toContainText(en['incident.why']);
  await expect(incident.locator('.why-box p')).toHaveText(/^[A-Z].+\.$/);
  await expect(incident.locator('.incident-rows li').first()).toContainText(/\d{1,2}:\d\d (AM|PM)/);
  // Looking at the list changes nothing: no price, no tools.
  await expect(card(page).locator('.quote-button')).toHaveCount(0);

  // "Show on map" goes there: the place comes to the middle of the map the
  // card leaves clear. (From the whole town in view: the bubble's "Show me"
  // had already gone to this place.)
  await page.evaluate(() => window.gridlockTest!.fit());
  const before = await page.evaluate(() => window.gridlockTest!.screenPoint(0, 0));
  await incident.getByRole('button', { name: en['incident.feed.flyTo'], exact: true }).click();
  await expect
    .poll(async () => {
      const now = await page.evaluate(() => window.gridlockTest!.screenPoint(0, 0));
      return Math.abs(now.x - before.x) + Math.abs(now.y - before.y);
    })
    .toBeGreaterThan(1);
  await expect(title).toHaveText(en['incident.feed.title']);

  // G closes the list, and opens it again. Where a card lies over the map
  // (a phone) Gus steps aside while one is open; on a desk he stays.
  await page.keyboard.press('g');
  await expect(card(page)).toHaveCount(0);
  await expect(gus).toBeVisible();
  await page.keyboard.press('g');
  await expect(title).toHaveText(en['incident.feed.title']);
  if (isMobile) await expect(gus).toBeHidden();
  else await expect(gus).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(gus).toBeVisible();
});

test('once a run, Gus points at the first junction that jams', async ({ page }) => {
  test.setTimeout(process.env.CI ? 300_000 : 60_000);
  await page.goto('/?smoke=1&level=test-jam');
  const brief = page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
  await expect(brief).toBeVisible({ timeout: 90_000 });
  const bubble = page.locator('.gus-bubble');
  // Not over the brief, and not before anything has jammed.
  await expect(bubble).toHaveCount(0);
  await brief.getByRole('button', { name: en['brief.start'], exact: true }).click();
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  await expect(bubble).toHaveCount(0);
  // 300 cars on nine short blocks: a junction is soon pinned.
  const pinned = () => page.evaluate(() => window.gridlockTest!.pins().length);
  for (let rounds = 0; rounds < 30 && (await pinned()) === 0; rounds++) {
    await page.evaluate(() => window.gridlockTest!.step(100));
    await page.waitForTimeout(100);
  }
  expect(await pinned()).toBeGreaterThan(0);
  await expect(bubble).toHaveAttribute('data-line', 'firstMinute');
  await expect(bubble.locator('.gus-text')).toHaveText(
    /^Traffic is backing up at .+\. Tap it to see why\.$/,
  );
  // A screen reader hears it once, from his status; the bubble isn't a live region.
  const heard = page.locator('.gus-button + [role="status"]');
  const pointer = await bubble.locator('.gus-text').innerText();
  await expect(heard).toHaveText(pointer);
  await expect(bubble).not.toHaveAttribute('role', 'status');
  // A dialog over the game hides the bubble; kept playing, it comes back, and
  // nothing new is said.
  await page.getByRole('button', { name: en['hud.menu'], exact: true }).click();
  await page.getByRole('button', { name: /^Rewind to \d+:\d\d [AP]M$/ }).click();
  const question = page.getByRole('dialog', { name: en['rewind.title'] });
  await expect(question).toBeVisible();
  await expect(bubble).toHaveCount(0);
  await question.getByRole('button', { name: en['rewind.keep'], exact: true }).click();
  await expect(bubble).toHaveAttribute('data-line', 'firstMinute');
  await expect(heard).toHaveText(pointer);
  // Closed, it stays closed: other junctions jam after this without a word from him.
  await bubble.getByRole('button', { name: en['editor.close'], exact: true }).click();
  await expect(bubble).toHaveCount(0);
  await page.evaluate(() => window.gridlockTest!.step(300));
  await page.waitForTimeout(300);
  await expect(bubble).toHaveCount(0);
});

test('Gus says nothing of the old run once the rush is rewound', async ({ page }) => {
  test.setTimeout(process.env.CI ? 300_000 : 60_000);
  await page.goto('/?smoke=1&level=test-jam');
  const brief = page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await brief.getByRole('button', { name: en['brief.start'], exact: true }).click();
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  const bubble = page.locator('.gus-bubble');
  const pinned = () => page.evaluate(() => window.gridlockTest!.pins().length);
  for (let rounds = 0; rounds < 30 && (await pinned()) === 0; rounds++) {
    await page.evaluate(() => window.gridlockTest!.step(100));
    await page.waitForTimeout(100);
  }
  await expect(bubble).toHaveAttribute('data-line', 'firstMinute');
  // Rewind: the bubble goes at once, before the new run has even loaded.
  await page.getByRole('button', { name: en['hud.menu'], exact: true }).click();
  await page.getByRole('button', { name: /^Rewind to \d+:\d\d [AP]M$/ }).click();
  await page
    .getByRole('dialog', { name: en['rewind.title'] })
    .getByRole('button', { name: en['rewind.confirm'], exact: true })
    .click();
  await expect(bubble).toHaveCount(0);
});
