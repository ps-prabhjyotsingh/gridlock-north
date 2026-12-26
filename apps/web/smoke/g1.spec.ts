import { expect, test, type Page } from '@playwright/test';
import { en } from './words';
import type { TestHook } from '../src/test-hook';
import {
  buildButton,
  drag,
  fitClear,
  fixTile,
  pageAt,
  pickTool,
  quoteButton,
  settledBox,
  tray,
  type TrayTool,
} from './helpers';

// Gate G1 (B16, decisions 64–66): build a small town on the blank lot by touch
// (phone) and by mouse (desktop), run it at 4× and check cars finish trips;
// on desktop run the whole 7:00–9:30 rush and check the same seed gives the
// same result twice.

type Hook = { gridlockTest: TestHook };

/** Map point (x, y) in page coordinates, from the page's own camera. */
const at = (page: Page, x: number, y: number) => pageAt(page, { x, y });

/**
 * Tap a map point. The lot is fitted into the clear part of the map first:
 * a card grows and shrinks with what it shows, and the map moves to keep a
 * tapped junction in view, so the point may have gone under a card or a chip.
 */
async function tap(page: Page, isMobile: boolean, x: number, y: number) {
  await fitClear(page);
  const point = await at(page, x, y);
  if (isMobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

/** Confirm the quoted edit and wait for the map to change. */
async function build(page: Page) {
  const host = page.locator('[data-node-count]');
  const before = Number((await host.getAttribute('data-map-changes')) ?? 0);
  const button = quoteButton(page);
  await expect(button).toBeEnabled();
  await button.click();
  await expect(host).toHaveAttribute('data-map-changes', String(before + 1));
}

/**
 * Take a tool from the Build tray (pinned, as it starts, so it stays through
 * every build), wait for its panel to finish opening, and show the whole lot
 * in the part of the map the tray and the bar leave clear.
 */
async function tool(page: Page, name: TrayTool) {
  await pickTool(page, name);
  await settledBox(page);
  await fitClear(page);
}

test('G1: build a small town by touch or mouse and run it at 4×', async ({
  page,
  context,
  isMobile,
}) => {
  // CI's loaded runner can't hold 4× on the phone (three times the pixels):
  // in job 6026 its 15 game minutes took more than 90 s, so give it room there.
  const slowPhone = isMobile && !!process.env.CI;
  test.setTimeout(slowPhone ? 360_000 : isMobile ? 120_000 : 360_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?smoke=1&map=blank');
  await expect(page.locator('[data-node-count]')).toHaveAttribute('data-node-count', '2');
  await page.waitForFunction(() => 'gridlockTest' in window);

  // A street grid over the lot at 180 m blocks, short of the main road along y = 640.
  await tool(page, 'roads');
  const grid = page.getByRole('button', {
    name: en['roads.grid'].replace('{size}', '180'),
    exact: true,
  });
  await grid.click();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await fitClear(page);
  await drag(page, context, isMobile, await at(page, 40, 40), await at(page, 580, 400));
  await build(page);
  // Each north–south street joined down to the main road: Grid off, one road at a time.
  await grid.click();
  await expect(grid).toHaveAttribute('aria-pressed', 'false');
  await fitClear(page);
  for (const x of [40, 220, 400, 580]) {
    await drag(page, context, isMobile, await at(page, x, 400), await at(page, x, 640));
    await build(page);
  }

  // Traffic lights where a street meets the main road, and a roundabout inside the grid.
  await tool(page, 'junctions');
  await tap(page, isMobile, 400, 640);
  await fixTile(page, en['intersections.preset.signal']).click();
  await build(page);
  await tap(page, isMobile, 220, 220);
  await fixTile(page, en['intersections.preset.roundabout']).click();
  await build(page);

  // A left-turn bay on the main road into the lights.
  await tool(page, 'lanes');
  await tap(page, isMobile, 470, 641);
  await page.getByRole('button', { name: en['lanes.addTurn'], exact: true }).click();
  await page.getByRole('button', { name: en['lanes.bay.left'], exact: true }).click();
  await build(page);
  // Done: the tray and the tool's panel close. Then run.
  await buildButton(page).click();
  await expect(tray(page)).toHaveCount(0);
  await expect(page.getByRole('complementary')).toHaveCount(0);

  // Run at 4×: the whole rush on desktop, 15 game minutes on the phone.
  await page
    .getByRole('button', { name: en['time.speedLabel'].replace('{speed}', '4'), exact: true })
    .click();
  const clock = page.locator('.clock strong');
  const until = isMobile ? 7.25 * 3600 : 9.5 * 3600;
  await expect
    .poll(async () => Number(await clock.getAttribute('data-clock-s')), {
      timeout: isMobile && !slowPhone ? 90_000 : 300_000,
      intervals: [2000],
    })
    .toBeGreaterThanOrEqual(until);
  const departed = await page.evaluate(() => (window as unknown as Hook).gridlockTest.departed());
  expect(departed).toBeGreaterThan(isMobile ? 0 : 50);

  if (!isMobile) {
    // The same seed on the same edited map gives the same run twice.
    await page.getByRole('button', { name: en['time.pause'], exact: true }).click();
    const run = () =>
      page.evaluate(async () => {
        const hook = (window as unknown as Hook).gridlockTest;
        const start = await hook.rewind();
        return { start, ...(await hook.step(3000)) };
      });
    const first = await run();
    // The hash is of the frame 3,000 ticks into the run, not the rewind's own frame.
    expect(first.tick).toBe(first.start + 3000);
    const second = await run();
    expect(second).toEqual(first);
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});
