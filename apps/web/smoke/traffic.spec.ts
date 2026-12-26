import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { en } from './words';
import { mapTokens } from '../src/theme/map-tokens';

const steps = [
  mapTokens.color.trafficFree,
  mapTokens.color.trafficSlow,
  mapTokens.color.trafficCrawl,
  mapTokens.color.trafficStopped,
].map((hex) => Number.parseInt(hex.slice(1), 16));

/** Pixels in a centre crop of the map that carry a congestion colour (allowing for antialiasing). */
async function colouredPixels(page: Page): Promise<number> {
  const box = (await page.locator('canvas').boundingBox())!;
  const size = Math.min(320, box.width, box.height);
  const { data } = PNG.sync.read(
    await page.screenshot({
      clip: {
        x: box.x + (box.width - size) / 2,
        y: box.y + (box.height - size) / 2,
        width: size,
        height: size,
      },
      scale: 'css',
    }),
  );
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    const near = steps.some(
      (rgb) =>
        Math.abs(data[i]! - (rgb >> 16)) +
          Math.abs(data[i + 1]! - ((rgb >> 8) & 0xff)) +
          Math.abs(data[i + 2]! - (rgb & 0xff)) <
        24,
    );
    if (near) count++;
  }
  return count;
}

/**
 * Wait until the bands colour some lanes. Cheap, unlike a screenshot of the
 * live map, which takes 10–17 s on CI's loaded software renderer: polling
 * screenshots alone ran out of time before the first congestion refresh.
 */
async function bandsDrawn(page: Page, lanes = 1) {
  const canvas = page.locator('canvas');
  await expect
    .poll(async () => Number((await canvas.getAttribute('data-congestion-lanes')) ?? 0), {
      timeout: 30_000,
    })
    .toBeGreaterThanOrEqual(lanes);
}

/** Pixel checks with room for CI's slow screenshots. */
const slowPoll = { timeout: 60_000, intervals: [1_000] };

test('B14 shows the game clock and traffic colours, which the Traffic toggle hides', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(180_000);
  await page.goto('/?smoke=1');
  // The smoke run's clock is real time, so only check the format here.
  await expect(page.locator('.clock strong')).toHaveText(/^(1[0-2]|[1-9]):[0-5]\d (AM|PM)$/);
  // The switch in the ⋯ menu, on every size of screen.
  const menu = page.getByRole('button', { name: en['hud.menu'], exact: true });
  const toggle = page.getByRole('switch', { name: en['menu.trafficColours'], exact: true });
  const flip = async (on: boolean) => {
    await menu.click();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', String(on));
    // Close the menu, so it is not in the way of the pixels.
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveCount(0);
  };
  // Lanes cars have used in the last 30 s get coloured; enough of them that
  // some cross the centre crop.
  await bandsDrawn(page, 8);
  await expect.poll(() => colouredPixels(page), slowPoll).toBeGreaterThan(40);
  await flip(false);
  await expect.poll(() => colouredPixels(page), slowPoll).toBeLessThan(10);
  // Wide screens also have the legend, which is the same switch; so is the T key.
  const legend = page.getByRole('button', { name: en['menu.trafficColours'], exact: true });
  if (isMobile) {
    await expect(legend).toHaveCount(0);
    await flip(true);
  } else {
    await expect(legend).toHaveAttribute('aria-pressed', 'false');
    await expect(legend).toHaveText(en['legend.off']);
    await legend.click();
    await expect(legend).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('t');
    await expect(legend).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('t');
  }
  await expect.poll(() => colouredPixels(page), slowPoll).toBeGreaterThan(40);
});

test('B14 redraws the bands for a zoom while paused (Codex, !59)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the wheel zooms on desktop; the redraw path is the same');
  await page.goto('/?smoke=1');
  await bandsDrawn(page);
  await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
  const canvas = page.locator('canvas');
  const width = async () => Number(await canvas.getAttribute('data-congestion-width'));
  const before = await width();
  // As the town opens, the bands are wider than their 1.1 m to stay 4 points on screen.
  expect(before).toBeGreaterThan(1.1);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
  // No frames arrive while paused; the bands still narrow to fit the closer view.
  await expect.poll(width).toBeLessThan(before);
});
