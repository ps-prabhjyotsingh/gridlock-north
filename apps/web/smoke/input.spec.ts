import { expect, test, type Page } from '@playwright/test';
import { en } from './words';
import type { TestHook } from '../src/test-hook';
import { fullControls, pageAt, quoteButton, settledBox, toolTile, tray, worldAt } from './helpers';

// B15 input (decisions 69–70): number keys, arrow keys, the more-options menu
// by right-click and by long press, and the hover tooltip.

type Hook = { gridlockTest: TestHook };

/** The smoke map's centre junction and the middle of the road east of it, in page points. */
async function places(page: Page) {
  const box = (await page.locator('canvas').boundingBox())!;
  // As the B8 case: the centre is a junction, and roads run 180 m to the next ones.
  const zoom = Math.min(box.width, box.height) / 540;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return { centre, road: { x: centre.x + 90 * zoom, y: centre.y } };
}

/** Where a map point is on the page once the open panel has settled (it moves the map). */
async function pageOf(page: Page, world: { x: number; y: number }) {
  await settledBox(page);
  return pageAt(page, world);
}

async function openMap(page: Page) {
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-node-count]')).toBeVisible();
  await page.waitForFunction(() => 'gridlockTest' in window);
}

test('B15 number keys pick tools and arrow keys pan', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard input is for desktops');
  await openMap(page);
  // Pan first, before any panel opens: a panel sliding away widens the map
  // and moves the camera, which CI's slow runner did mid-check (job 6161).
  const origin = () =>
    page.evaluate(() => (window as unknown as Hook).gridlockTest.screenPoint(0, 0));
  const before = await origin();
  await page.keyboard.press('ArrowRight');
  expect((await origin()).x).toBeCloseTo(before.x - 80, 0);
  await page.keyboard.press('Shift+ArrowDown');
  expect((await origin()).y).toBeCloseTo(before.y - 320, 0);

  // + and − zoom about the middle of the map: four presses double it, and
  // the place in the middle stays in the middle.
  const view = () =>
    page.evaluate(() => {
      const hook = (window as unknown as Hook).gridlockTest;
      const [from, east] = [hook.screenPoint(0, 0), hook.screenPoint(1, 0)];
      return { x: from.x, y: from.y, scale: east.x - from.x };
    });
  const box = (await page.locator('canvas').boundingBox())!;
  const middle = (camera: { x: number; y: number; scale: number }) => ({
    x: (box.width / 2 - camera.x) / camera.scale,
    y: (box.height / 2 - camera.y) / camera.scale,
  });
  const start = await view();
  for (let k = 0; k < 4; k++) await page.keyboard.press('+');
  const near = await view();
  expect(near.scale / start.scale).toBeCloseTo(2, 2);
  expect(middle(near).x).toBeCloseTo(middle(start).x, 0);
  expect(middle(near).y).toBeCloseTo(middle(start).y, 0);
  for (let k = 0; k < 4; k++) await page.keyboard.press('-');
  expect((await view()).scale / start.scale).toBeCloseTo(1, 2);
  // = is + without Shift. With Ctrl or Cmd, + and − are the browser's own zoom: the map leaves them alone.
  await page.keyboard.press('=');
  expect((await view()).scale / start.scale).toBeCloseTo(2 ** 0.25, 2);
  await page.keyboard.press('-');
  await page.keyboard.press('Control+=');
  await page.keyboard.press('Meta+-');
  expect((await view()).scale / start.scale).toBeCloseTo(1, 2);

  // A tool's number opens Build with the tool in hand; the same number puts
  // the tool down and leaves the tray open.
  await expect(tray(page)).toHaveCount(0);
  await page.keyboard.press('2');
  await expect(toolTile(page, 'lanes')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('2');
  await expect(toolTile(page, 'lanes')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('1');
  await expect(toolTile(page, 'roads')).toHaveAttribute('aria-pressed', 'true');
  // A field keeps its own keys: with the card's list of lane counts focused, + doesn't zoom.
  await fullControls(page).click();
  await settledBox(page);
  const settled = await view();
  await page.getByRole('complementary').getByRole('combobox').first().focus();
  await page.keyboard.press('+');
  expect((await view()).scale).toBeCloseTo(settled.scale, 5);
  await page.locator('canvas').focus();
  await page.keyboard.press('1');
  await expect(toolTile(page, 'roads')).toHaveAttribute('aria-pressed', 'false');

  // Zooming stops at the map's limits, out and in.
  for (let k = 0; k < 40; k++) await page.keyboard.press('-');
  const far = await view();
  expect(far.scale).toBeLessThan(start.scale);
  await page.keyboard.press('-');
  expect((await view()).scale).toBeCloseTo(far.scale, 5);
  for (let k = 0; k < 60; k++) await page.keyboard.press('+');
  const close = await view();
  expect(close.scale).toBeGreaterThan(start.scale * 4);
  await page.keyboard.press('+');
  expect((await view()).scale).toBeCloseTo(close.scale, 5);
});

test('B15 right-click opens more options for a road; Add a lane quotes in the Lanes tool', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'right-click is a mouse input; the phone test long-presses');
  await openMap(page);
  const host = page.locator('[data-node-count]');
  const road = await worldAt(page, (await places(page)).road);
  const rightClick = async () => {
    const at = await pageOf(page, road);
    await page.mouse.click(at.x, at.y, { button: 'right' });
  };
  const lanesTool = toolTile(page, 'lanes');
  // Escape closes only the menu: the open tool stays open (Codex, !66).
  await page.keyboard.press('2');
  await expect(lanesTool).toHaveAttribute('aria-pressed', 'true');
  await rightClick();
  const menu = page.getByRole('menu', { name: en['more.label'] });
  await expect(menu.getByRole('menuitem', { name: en['roads.remove'] })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(lanesTool).toHaveAttribute('aria-pressed', 'true');

  // Details shows the road with no removal started.
  await rightClick();
  await menu.getByRole('menuitem', { name: en['more.details'], exact: true }).click();
  await expect(lanesTool).toHaveAttribute('aria-pressed', 'false');
  const panel = page.getByRole('complementary');
  await expect(panel.getByRole('button', { name: en['roads.remove'], exact: true })).toBeVisible();
  await expect(panel.getByRole('status')).toHaveCount(0);

  // "Remove road" in the menu prices the removal at once; Escape drops the price and keeps the card.
  await rightClick();
  await menu.getByRole('menuitem', { name: en['roads.remove'], exact: true }).click();
  await expect(quoteButton(page)).toHaveText(/^Remove it · get \$[\d,]+ back$/);
  await page.keyboard.press('Escape');
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(panel).toBeVisible();

  await rightClick();
  await menu.getByRole('menuitem', { name: en['lanes.add'], exact: true }).click();
  await expect(lanesTool).toHaveAttribute('aria-pressed', 'true');
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
});

test('B15 a long press opens more options for a junction; Roundabout quotes in its tool', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(!isMobile, 'a long press is a touch input');
  await openMap(page);
  const host = page.locator('[data-node-count]');
  const { centre } = await places(page);
  const session = await context.newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ ...centre, id: 1 }],
  });
  await page.waitForTimeout(800);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
  const menu = page.getByRole('menu', { name: en['more.label'] });
  await menu
    .getByRole('menuitem', { name: en['intersections.preset.roundabout'], exact: true })
    .click();
  // The menu's action opens Build with its tool in hand.
  await expect(toolTile(page, 'junctions')).toHaveAttribute('aria-pressed', 'true');
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
});

test('B15 hovering a road shows what it is', async ({ page, isMobile }) => {
  test.skip(isMobile, 'hover is a mouse input');
  await openMap(page);
  const { road } = await places(page);
  await page.mouse.move(road.x - 2, road.y);
  await page.mouse.move(road.x, road.y);
  await expect(page.getByRole('tooltip')).toHaveText(/km\/h/);
  await page.mouse.move(road.x, road.y + 60);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});
