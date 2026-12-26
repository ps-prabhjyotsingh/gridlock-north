import { expect, test } from '@playwright/test';
import { en } from './words';

// The loading veil (C14's `loadProgress`), with the worker held back or
// broken: the canvas chunk has arrived, and the level has not.

test('a slow level shows the veil, not its brief, offers Reload after 8 seconds, and veils a later load quietly', async ({
  page,
}) => {
  test.setTimeout(process.env.CI ? 300_000 : 90_000);
  // The page's own clock, so "8 seconds" doesn't take 8 seconds.
  await page.clock.install();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/sim.worker-*.js', async (route) => {
    await gate;
    await route.continue();
  });
  const veil = page.locator('.loading-veil');
  const bar = veil.getByRole('progressbar');
  const brief = page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
  try {
    await page.goto('/?smoke=1&level=elmvale');
    // The map's code is here and its canvas is up; the level is still loading.
    await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 });
    await expect(veil).toBeVisible();
    await expect(veil.locator('strong')).toHaveText(
      en['loading.title'].replace('{town}', en['scenario.elmvaleRush.title']),
    );
    await expect(veil.getByText(en['loading.roads'])).toBeVisible();
    await expect(bar).toHaveAttribute('aria-valuenow', '30');
    // A screen reader is told once, in plain words; the bar and the step line aren't a live region.
    await expect(veil.getByRole('status')).toHaveText(en['loading.titlePlain']);
    // The brief waits: it would cover the veil and put it out of reach.
    await expect(brief).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveAttribute('inert', '');
    // The HUD's chips are above the veil, showing that there is nothing to show yet.
    await expect(page.locator('.clock strong')).toHaveText(en['hud.clock.pending']);
    const onTop = await page.locator('.clock').evaluate((chip) => {
      const { x, y, width, height } = chip.getBoundingClientRect();
      return chip.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    expect(onTop).toBe(true);

    // Eight seconds on, it says so and offers a way out that can be pressed.
    await expect(veil.getByRole('button', { name: en['loading.reload'] })).toHaveCount(0);
    await page.clock.fastForward(8_500);
    await expect(veil.getByText(en['loading.slow']).first()).toBeVisible();
    await expect(veil.getByRole('status')).toHaveText(en['loading.slow']);
    await expect(veil.getByRole('button', { name: en['loading.reload'] })).toBeEnabled();
  } finally {
    release();
  }
  // The worker arrives: the traffic step, then the level is ready and the brief comes up.
  await expect(bar).toHaveAttribute('aria-valuenow', '80', { timeout: 60_000 });
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await expect(veil).toHaveCount(0);

  // A later load (a rewind) has a veil too, which holds back for a moment and
  // tells a screen reader nothing; it is gone when the level is ready again.
  await brief.getByRole('button', { name: en['brief.start'] }).click();
  const rewound = page.evaluate(() => window.gridlockTest!.rewind());
  const later = page.locator('.loading-veil[data-later]');
  await expect(later).toBeAttached();
  // (By selector: the veil is hidden for its first moment, and a role query skips hidden elements.)
  await expect(later.locator('[role="status"]')).toHaveText('');
  await rewound;
  await expect(veil).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a level that cannot open takes the veil away and says so', async ({ page }) => {
  // On CI's loaded runner the page alone can take over a minute to come up:
  // in job 6961 (2026-11-12) this test ran out of its 150 s on the phone.
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.route('**/assets/sim.worker-*.js', (route) => route.abort());
  await page.goto('/?smoke=1');
  await expect(page.getByRole('alert')).toHaveText(en['simulation.error'], {
    timeout: process.env.CI ? 240_000 : 60_000,
  });
  await expect(page.locator('.loading-veil')).toHaveCount(0);
});
