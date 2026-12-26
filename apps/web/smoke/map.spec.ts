import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { mapTokens } from '../src/theme/map-tokens';

test('map draws and simulation advances without browser errors @core', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  const response = await page.goto('/?smoke=1');
  expect(response?.ok()).toBe(true);
  const map = page.locator('[data-sim-tick]');
  await expect(map).toHaveAttribute('data-sim-tick', /^\d+$/);
  const initialTick = Number(await map.getAttribute('data-sim-tick'));
  // Real time exercises the worker timer and rendering together.
  await page.waitForTimeout(2000);
  expect(Number(await map.getAttribute('data-sim-tick'))).toBeGreaterThan(initialTick);

  // The smoke scenario renders a small fleet so SwiftShader can capture a map
  // crop reliably. Its odd node count puts the map centre on an intersection.
  await page.keyboard.press('Space');
  await expect(page.locator('.time-controls button').first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const canvas = map.locator('canvas');
  // The smoke town's roads are all main roads (collectors), each class in its own grey.
  const road = Number.parseInt(mapTokens.color.roadCollector.slice(1), 16);
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const size = Math.min(256, box!.width, box!.height);
  const screenshotStarted = performance.now();
  const screenshot = await page.screenshot({
    clip: {
      x: box!.x + (box!.width - size) / 2,
      y: box!.y + (box!.height - size) / 2,
      width: size,
      height: size,
    },
    scale: 'css',
  });
  console.log(
    `[smoke] map crop screenshot: ${Math.round(performance.now() - screenshotStarted)}ms`,
  );
  const { data } = PNG.sync.read(screenshot);
  let roadPixels = 0;
  let otherPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const rgb = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    if (rgb === road) roadPixels++;
    else otherPixels++;
  }
  expect(roadPixels).toBeGreaterThan(100);
  expect(otherPixels).toBeGreaterThan(100);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});
