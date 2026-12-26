import { expect, type BrowserContext, type Page } from '@playwright/test';
import { en } from './words';
import type { TestHook } from '../src/test-hook';

export type TrayTool = 'roads' | 'lanes' | 'junctions' | 'lights' | 'zones' | 'crossings' | 'rules';

/** The Build button in the play bar: "Build", or "Done" while the tray is open. */
export const buildButton = (page: Page) => page.locator('.build-button');

/** The Build tray, there while Build is open. */
export const tray = (page: Page) => page.getByRole('navigation', { name: en['tools.label'] });

/** A tool's tile in the Build tray. */
export const toolTile = (page: Page, tool: TrayTool) =>
  tray(page).getByRole('button', { name: en[`tools.${tool}`], exact: true });

/** The card: what was tapped, or the tool in hand. */
export const card = (page: Page) => page.getByRole('complementary');

/** The button at a card's foot that builds what is priced: "Build it · $40,000". */
export const quoteButton = (page: Page) => page.locator('.quote-button');

/** A card's Presets and Full controls segments; the one in use is pressed. */
export const presets = (page: Page) =>
  card(page).getByRole('button', { name: en['editor.presets'], exact: true });
export const fullControls = (page: Page) =>
  card(page).getByRole('button', { name: en['editor.full'], exact: true });

/** A junction card's fix tiles ("Traffic light", with its price); one of them by its name. */
export const fixTiles = (page: Page) => card(page).locator('.fix-tile');
export const fixTile = (page: Page, name: string) =>
  fixTiles(page).filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });

/**
 * Open Build, if it is closed. The tray starts pinned (it stays open, with
 * the tool in hand, through one build after another); `pin: false` unpins
 * it, so it closes after the next build.
 */
export async function openBuild(page: Page, { pin }: { pin?: boolean } = {}) {
  if ((await buildButton(page).getAttribute('aria-expanded')) !== 'true') {
    await buildButton(page).click();
  }
  await expect(tray(page)).toBeVisible();
  const pinButton = tray(page).locator('.tray-pin');
  if (pin !== undefined && (await pinButton.getAttribute('aria-pressed')) !== String(pin)) {
    await pinButton.click();
  }
}

/** Open Build if it is closed and take a tool from the tray (a tool already in hand stays). */
export async function pickTool(page: Page, tool: TrayTool, options: { pin?: boolean } = {}) {
  await openBuild(page, options);
  const tile = toolTile(page, tool);
  if ((await tile.getAttribute('aria-pressed')) !== 'true') await tile.click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
}

/**
 * How much of the canvas is covered, in CSS pixels: at its top by the chips,
 * and at its bottom by whatever is over it there (the play bar, the Build
 * tray, a card that floats over the map).
 */
const clearOf = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('canvas')!.getBoundingClientRect();
    const hud = document.querySelector('.hud')!.getBoundingClientRect();
    const tops = ['.play-bar', '.play-dock .build-tray', '.context-panel'].flatMap((selector) => {
      const element = document.querySelector(selector);
      if (!element || getComputedStyle(element).visibility === 'hidden') return [];
      const box = element.getBoundingClientRect();
      // Shown, and over the map rather than beside it.
      return box.width > 0 && box.left < canvas.right ? [box.top] : [];
    });
    return {
      top: Math.max(0, hud.bottom - canvas.top),
      bottom: Math.max(0, canvas.bottom - Math.min(canvas.bottom, ...tops)),
    };
  });

/**
 * Show the whole map in the part of the canvas nothing covers. Tests that
 * aim at map points need them where a tap reaches the map.
 */
export async function fitClear(page: Page) {
  const clear = await clearOf(page);
  await page.evaluate((inset) => (window as unknown as Hooked).gridlockTest.fit(inset), clear);
}

/** Move the map, at the zoom it has, to put a map point in the middle of the part nothing covers. */
export async function showPoint(page: Page, world: At) {
  const clear = await clearOf(page);
  await page.evaluate(
    ({ x, y, inset }) => (window as unknown as Hooked).gridlockTest.show(x, y, inset),
    { ...world, inset: clear },
  );
}

/** The map point in the middle of the canvas: on the smoke maps as they open, the centre junction. */
export async function mapCentre(page: Page): Promise<At> {
  const box = (await page.locator('canvas').boundingBox())!;
  return worldAt(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

/**
 * With the Roads tool in hand, draw a road north–south across the road east
 * of `centre` (the B8 case: 90 m along it, well away from its ends, 65 m to
 * each side), with that place first brought clear of the card. Answers where
 * the two roads cross, as a map point: building there adds three junctions.
 */
export async function drawAcross(
  page: Page,
  context: BrowserContext,
  isMobile: boolean,
  centre: At,
): Promise<At> {
  const crossing = { x: centre.x + 90, y: centre.y };
  await settledBox(page);
  await showPoint(page, crossing);
  await drag(
    page,
    context,
    isMobile,
    await pageAt(page, { x: crossing.x, y: crossing.y - 65 }),
    await pageAt(page, { x: crossing.x, y: crossing.y + 65 }),
  );
  return crossing;
}

/**
 * The card's box once it has finished arriving: it slides up from the bottom
 * of the map, or in from the right, and read mid-slide it is somewhere else.
 */
export async function settledCard(page: Page) {
  await expect(card(page)).toBeVisible();
  await card(page).evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  return (await card(page).boundingBox())!;
}

/**
 * The canvas box once a card has opened and the layout has settled. On a
 * desk the card slides in from the right and narrows the canvas; read too
 * early, taps land a panel's half-width off (the junction instead of the
 * road beside it).
 */
export async function settledBox(page: Page) {
  await settledCard(page);
  return settledCanvas(page);
}

/** The canvas box once it has stopped changing (a panel opening or closing resizes the map). */
export async function settledCanvas(page: Page) {
  const canvas = page.locator('canvas');
  // The canvas follows the room it is given a frame late: a ResizeObserver
  // resizes it and re-aims the camera. On a slow runner that frame can take
  // longer than two looks at the box, so "unchanged" alone is not "settled":
  // the canvas must also fill its room.
  const room = page.locator('.map-canvas');
  let last = '';
  await expect
    .poll(
      async () => {
        const [box, space] = await Promise.all([canvas.boundingBox(), room.boundingBox()]);
        const now = JSON.stringify(box);
        const settled =
          now === last &&
          !!box &&
          !!space &&
          Math.abs(box.width - space.width) < 1 &&
          Math.abs(box.height - space.height) < 1;
        last = now;
        return settled;
      },
      { intervals: [150] },
    )
    .toBe(true);
  return (await canvas.boundingBox())!;
}

/**
 * Wait two animation frames: what the last sim frame brought (incidents, the
 * clock) has been committed and drawn. A fixed wait is not enough on a slow
 * runner, where a frame can take longer than 100 ms.
 */
export async function framesDrawn(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

type At = { x: number; y: number };
type Hooked = { gridlockTest: TestHook };

/** The map point under a page point, through the test hook's camera. */
export async function worldAt(page: Page, at: At): Promise<At> {
  const box = (await page.locator('canvas').boundingBox())!;
  const [origin, east] = await page.evaluate(() => {
    const hook = (window as unknown as Hooked).gridlockTest;
    return [hook.screenPoint(0, 0), hook.screenPoint(1, 0)];
  });
  const scale = east!.x - origin!.x;
  return { x: (at.x - box.x - origin!.x) / scale, y: (at.y - box.y - origin!.y) / scale };
}

/** Where a map point is on the page now. */
export async function pageAt(page: Page, world: At): Promise<At> {
  const box = (await page.locator('canvas').boundingBox())!;
  const point = await page.evaluate(
    ({ x, y }) => (window as unknown as Hooked).gridlockTest.screenPoint(x, y),
    world,
  );
  return { x: box.x + point.x, y: box.y + point.y };
}

/** Drag from `start` to `end` (page coordinates) by touch on phones and by mouse elsewhere. */
export async function drag(
  page: Page,
  context: BrowserContext,
  isMobile: boolean,
  start: At,
  end: At,
) {
  if (isMobile) {
    const session = await context.newCDPSession(page);
    const moveTo = (step: number) =>
      session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: start.x + ((end.x - start.x) * step) / 8,
            y: start.y + ((end.y - start.y) * step) / 8,
            id: 1,
          },
        ],
      });
    // Send the first move right behind the touch, without waiting for the
    // touch's acknowledgement: on CI's loaded runner that took over 500 ms,
    // so the page saw a finger held still and opened a long press (B15).
    await Promise.all([
      session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...start, id: 1 }],
      }),
      moveTo(1),
    ]);
    for (let step = 2; step <= 8; step++) await moveTo(step);
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await page.mouse.up();
  }
}

/** A finger held still at `at` (page coordinates) for `ms`, then lifted: a long press. */
export async function hold(page: Page, context: BrowserContext, at: At, ms = 800) {
  const session = await context.newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ ...at, id: 1 }],
  });
  await page.waitForTimeout(ms);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}
