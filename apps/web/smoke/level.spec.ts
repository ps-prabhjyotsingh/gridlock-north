import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { en } from './words';
import { PIN_LIFT_POINTS, pinColor, pinMarkColor, type PinKind } from '../src/rendering/pins';
import { size } from '../src/theme/design-tokens';
import {
  buildButton,
  drawAcross,
  fixTiles,
  fullControls,
  mapCentre,
  pageAt,
  pickTool,
  quoteButton,
  showPoint,
  toolTile,
  tray,
  worldAt,
} from './helpers';

// A run through the HUD (C15's run status): the brief, the goals, the
// gridlock meter, how a run ends, and another try.
//
// The first level itself (A29) is only opened and started here: playing its
// whole rush hour of about 700 cars is the sim's own test (levels.test.ts),
// and far too slow for CI's browser. How a run ends is tested on two short
// runs that smoke tests can ask for (see level-map.ts): one finishes after
// 1,200 ticks, one locks up within a few thousand ticks of 300 cars.

const canvasHost = (page: Page) => page.locator('.map-canvas');
const tick = async (page: Page) => Number(await canvasHost(page).getAttribute('data-sim-tick'));
const step = (page: Page, ticks: number) =>
  page.evaluate((n) => window.gridlockTest!.step(n).then((result) => result.tick), ticks);
const speedButton = (page: Page, speed: 1 | 2 | 4) =>
  page.getByRole('button', {
    name: en['time.speedLabel'].replace('{speed}', String(speed)),
    exact: true,
  });
const pauseButton = (page: Page) =>
  page.getByRole('button', { name: en['time.pause'], exact: true });
const briefOf = (page: Page) =>
  page.getByRole('dialog', { name: en['scenario.elmvaleRush.title'] });
const menuButton = (page: Page) => page.getByRole('button', { name: en['hud.menu'], exact: true });
const menuList = (page: Page) => page.getByRole('group', { name: en['hud.menu'], exact: true });
/** The ⋯ menu's Rewind row; a level's rush starts at 7:00, the test grids' at midnight. */
const rewindRow = (page: Page) => page.getByRole('button', { name: /^Rewind to \d+:\d\d [AP]M$/ });

/** The clock in the worker stands still for half a second (once the run has loaded and sent a frame). */
async function standsStill(page: Page) {
  await expect(canvasHost(page)).toHaveAttribute('data-sim-tick', /^\d+$/, { timeout: 90_000 });
  // A frame the worker sent before it was paused may still be on its way.
  await page.waitForTimeout(250);
  const before = await tick(page);
  await page.waitForTimeout(500);
  expect(await tick(page)).toBe(before);
}

test('the front page is the first level, its brief with a short how-to-play @core', async ({
  page,
}) => {
  test.setTimeout(process.env.CI ? 300_000 : 90_000);
  // The game's own address, as a tester gets it: no flags.
  await page.goto('/');
  const brief = briefOf(page);
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await expect(brief.getByRole('heading', { name: en['brief.how'] })).toBeVisible();
  await expect(brief.locator('.brief-how li')).toHaveText([
    en['brief.how.watch'],
    en['brief.how.build'],
    en['brief.how.win'],
  ]);
  await expect(brief.getByRole('button', { name: en['brief.start'] })).toBeFocused();
});

test('the first level waits behind its brief, takes no keys there, and starts at 1× @core', async ({
  page,
  isMobile,
}) => {
  await page.goto('/?smoke=1&level=elmvale');
  const brief = briefOf(page);
  await expect(brief).toBeVisible({ timeout: 90_000 });
  for (const goal of ['trips', 'calm', 'thrift'] as const) {
    await expect(brief.getByText(en[`goal.elmvaleRush.${goal}`])).toBeVisible();
  }
  await expect(brief.getByText('$2,500,000')).toBeVisible();
  await expect(brief.getByRole('button', { name: en['brief.start'] })).toBeFocused();

  // Behind the brief nothing runs and nothing can be reached: not by the
  // clock, and not by the keys that pick a tool, change the speed or unpause.
  for (const part of ['main', '.hud', '.play-dock']) {
    await expect(page.locator(part)).toHaveAttribute('inert', '');
  }
  await standsStill(page);
  /** Where the map's origin is on screen, and its scale: the camera. */
  const camera = () =>
    page.evaluate(() => {
      const hook = window.gridlockTest!;
      const [from, east] = [hook.screenPoint(0, 0), hook.screenPoint(1, 0)];
      return [from.x, from.y, east.x - from.x];
    });
  const view = await camera();
  await page.keyboard.press('1');
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('1');
  await page.keyboard.press('b');
  await page.keyboard.press('Space');
  await page.keyboard.press(']');
  // The map doesn't pan or zoom behind the brief either.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await page.keyboard.press('Escape');
  expect(await camera()).toEqual(view);
  await expect(brief).toBeVisible();
  await expect(page.locator('.build-tray')).toHaveCount(0);
  await expect(page.locator('.time-controls button').first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.clock')).toHaveAttribute('data-paused', 'true');
  await standsStill(page);

  // Start: the brief goes, and the rush runs at 1× by the clock, with no test hook.
  const before = await tick(page);
  await brief.getByRole('button', { name: en['brief.start'] }).click();
  await expect(brief).toHaveCount(0);
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(speedButton(page, 1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.clock')).not.toHaveAttribute('data-paused', 'true');
  await expect.poll(() => tick(page), { timeout: 60_000 }).toBeGreaterThan(before);

  // The HUD: the money (in full on a wide screen, short on a phone), an empty
  // meter, and the goals behind the stars.
  const money = page.locator('[data-money]');
  await expect(money).toHaveAttribute('data-money', '2500000');
  await expect(money.getByText(isMobile ? '$2.5M' : '$2,500,000', { exact: true })).toBeVisible();
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '0');
  // Escape closes the goals and only them: the tool open behind stays open.
  await pickTool(page, 'roads');
  const roads = toolTile(page, 'roads');
  await page.getByRole('button', { name: /^Goals: \d of 3 goal stars$/ }).click();
  const goals = page.getByRole('region', { name: en['goals.list'] });
  await expect(goals.getByRole('listitem')).toHaveCount(3);
  await expect(goals.getByText('$0 spent')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(goals).toHaveCount(0);
  await expect(roads).toHaveAttribute('aria-pressed', 'true');
  // Then one thing per press: the tool's panel, then the Build tray, and the rush plays on.
  await page.keyboard.press('Escape');
  await expect(roads).toHaveAttribute('aria-pressed', 'false');
  await expect(tray(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tray(page)).toHaveCount(0);
  await expect(speedButton(page, 1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a run that locks up pins its worst junctions, warns, ends, and locks the controls until another try', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(process.env.CI ? 300_000 : 60_000);
  await page.goto('/?smoke=1&level=test-jam');
  const canvas = canvasHost(page);
  const map = page.locator('canvas');
  const panel = page.getByRole('complementary');
  const brief = briefOf(page);
  await expect(brief).toBeVisible({ timeout: 90_000 });
  await brief.getByRole('button', { name: en['brief.start'] }).click();
  await pauseButton(page).click();
  const tapAt = async (position: { x: number; y: number }) => {
    if (isMobile) await map.tap({ position });
    else await map.click({ position });
  };
  const firstPin = async () => (await page.evaluate(() => window.gridlockTest!.pins()))[0];
  /** Tap the first pinned junction; false if nothing is pinned. */
  const tapPin = async () => {
    const pin = await firstPin();
    if (pin) await tapAt({ x: pin.x, y: pin.y });
    return pin !== undefined;
  };
  /**
   * How much of a pin's middle (inside its outline) is in its own colour and
   * in its pictogram's, on the canvas as drawn: `near` a colour, as edges blend.
   */
  const pinPaint = async (pin: { kind: string; x: number; y: number }) => {
    const box = (await map.boundingBox())!;
    const half = Math.round(size.pin * 0.3);
    const shot = await page.screenshot({
      clip: {
        x: box.x + pin.x - half,
        y: box.y + pin.y - PIN_LIFT_POINTS - half,
        width: 2 * half,
        height: 2 * half,
      },
      scale: 'css',
    });
    const { data } = PNG.sync.read(shot);
    const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
    const fill = rgb(pinColor(pin.kind as PinKind));
    const mark = rgb(pinMarkColor(pin.kind as PinKind));
    const near = (at: number, colour: number[]) =>
      colour.every((channel, k) => Math.abs(data[at + k]! - channel) <= 40);
    let filled = 0;
    let marked = 0;
    for (let at = 0; at < data.length; at += 4) {
      if (near(at, fill)) filled++;
      else if (near(at, mark)) marked++;
    }
    return { filled, marked };
  };
  const spots = page.getByRole('navigation', { name: en['pins.label'] }).getByRole('button');

  // 300 cars on nine short blocks: junctions get pinned, the meter climbs, a
  // warning shows, and the town locks up.
  let warned = false;
  let pinned = false;
  for (let k = 0; k < 30 && !(pinned && warned); k++) {
    if ((await canvas.getAttribute('data-run-ended')) !== '') break;
    await step(page, 200);
    const pin = pinned ? undefined : await firstPin();
    if (pin) {
      pinned = true;
      await expect(canvas).toHaveAttribute(
        'data-hint-pins',
        /^\S+:(busy|spillback|leftTurnStarved|longRed)/,
      );
      // The pin is drawn where the test hook says it is: a disc in its
      // colour, with a pictogram that stands out on it.
      await expect
        .poll(async () => (await pinPaint(pin)).filled, { timeout: 10_000 })
        .toBeGreaterThan(100);
      expect((await pinPaint(pin)).marked).toBeGreaterThan(8);
      // By touch or mouse: the pin's junction opens with what the sim says of
      // it: how bad it is, who waits, and why.
      await tapAt({ x: pin.x, y: pin.y });
      await expect(panel.getByRole('heading', { level: 2 })).toHaveText(en['editor.node']);
      await expect(panel.locator('.why-state')).toHaveText(/^(Jammed|Slow)$/);
      await expect(panel.locator('.why-tags')).toContainText(/\d+ waiting/);
      await expect(panel.locator('.why-box')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      // By keyboard: after the map comes each pin in words, out of sight
      // until it has the focus, and Enter opens its junction.
      await expect(spots.first()).toHaveAccessibleName(
        /^(Busy corner|Left turns can't get through|A queue is backing up|Long wait for a green light)( at .+)?$/,
      );
      await map.focus();
      await page.keyboard.press('Tab');
      await expect(spots.first()).toBeFocused();
      expect((await spots.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.keyboard.press('Enter');
      await expect(panel.getByRole('heading', { level: 2 })).toHaveText(en['editor.node']);
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
    }
    const gridlock = Number(await canvas.getAttribute('data-gridlock'));
    if (!warned && gridlock >= 0.5 && gridlock < 1) {
      warned = true;
      const name = gridlock >= 0.85 ? 'gridlockNear' : 'gridlockHalf';
      // The banner's own title, word for word: Gus's pointer begins with the same words.
      await expect(page.getByText(en[`banner.${name}.title`], { exact: true })).toBeVisible();
    }
  }
  expect(pinned).toBe(true);
  expect(warned).toBe(true);

  // The run ends while an edit is on its way to the sim: the worker is told
  // to run on (to the lock-up) and only then to build, so it ends the run
  // first and refuses the edit. The tool is put down all the same, at once.
  // The pinned junction, on the map: the tool's card may move the map or sit
  // over the pin, so it is brought clear of the card before it is tapped.
  const pin = (await firstPin())!;
  const mapBox = (await map.boundingBox())!;
  const pinWorld = await worldAt(page, { x: mapBox.x + pin.x, y: mapBox.y + pin.y });
  await pickTool(page, 'junctions');
  await showPoint(page, pinWorld);
  const at = await pageAt(page, pinWorld);
  if (isMobile) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  // Any fix will do (the Junctions tool's presets are the card's fix tiles).
  await expect(fixTiles(page).first()).toBeEnabled();
  await fixTiles(page).first().click();
  await expect(quoteButton(page)).toBeEnabled();
  await page.evaluate(async () => {
    const ran = window.gridlockTest!.step(6000);
    document.querySelector<HTMLButtonElement>('.quote-button')!.click();
    await ran;
  });
  await expect(canvas).toHaveAttribute('data-run-ended', 'gridlock');
  // Build closes with it, though the edit was still on its way.
  await expect(tray(page)).toHaveCount(0);
  await expect(buildButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveCount(0);
  await expect(canvas).not.toHaveAttribute('data-map-changes');
  const result = page.getByRole('dialog', { name: en['result.gridlock.title'] });
  await expect(result).toBeVisible();
  await expect(page.locator('.gridlock-meter')).toHaveAttribute('aria-valuenow', '100');

  // Escape looks at the town. The run is over: no time controls, no building, no undo.
  await page.keyboard.press('Escape');
  await expect(result).toHaveCount(0);
  await expect(page.getByText(en['result.over'])).toBeVisible();
  await expect(pauseButton(page)).toBeDisabled();
  await expect(speedButton(page, 1)).toBeDisabled();
  await expect(buildButton(page)).toBeDisabled();
  await page.keyboard.press('1');
  await page.keyboard.press('b');
  await page.keyboard.press(']');
  await expect(tray(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: en['bar.undo'], exact: true })).toBeDisabled();
  // The town can still be looked into: a pinned junction opens, to read and not to change.
  expect(await tapPin()).toBe(true);
  await expect(panel.locator('.why-tags')).toContainText(/\d+ waiting/);
  await expect(panel.getByText(en['editor.readOnly'])).toBeVisible();
  await expect(fullControls(page)).toHaveCount(0);
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(panel.getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // Rewind, in the ⋯ menu, is another try, and has nothing to ask about: a
  // fresh run, paused, with the controls back.
  await menuButton(page).click();
  await rewindRow(page).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-run-ended', '');
  await expect(page.getByText(en['result.over'])).toHaveCount(0);
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '0');
  await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(buildButton(page)).toBeEnabled();
  // A new run has nothing pinned yet, on the map or in words.
  await expect(canvas).toHaveAttribute('data-hint-pins', '');
  await expect(spots).toHaveCount(0);
  expect(await firstPin()).toBeUndefined();
  await standsStill(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a run that finishes shows its stars, takes no edit of any kind, and can be tried again and rewound @core', async ({
  page,
  context,
  isMobile,
}) => {
  // A long walk through one short run: room for CI's slow runner.
  test.setTimeout(process.env.CI ? 400_000 : 90_000);
  await page.goto('/?smoke=1&level=test-finish');
  const canvas = canvasHost(page);
  const brief = briefOf(page);
  await expect(brief).toBeVisible({ timeout: 90_000 });
  // The map's centre junction, and a place 90 m along the road east of it.
  const centre = await mapCentre(page);
  const onRoad = { x: centre.x + 90, y: centre.y };
  await brief.getByRole('button', { name: en['brief.start'] }).click();
  await pauseButton(page).click();
  const host = page.locator('[data-node-count]');
  const original = Number(await host.getAttribute('data-node-count'));
  const money = page.locator('[data-money]');
  const panel = page.getByRole('complementary');
  const roads = toolTile(page, 'roads');
  const undo = page.getByRole('button', { name: en['bar.undo'], exact: true });
  const stars = page.getByRole('button', { name: /^Goals: \d of 2 goal stars$/ });
  const goals = page.getByRole('region', { name: en['goals.list'] });
  /** A tap on the road east of the centre junction, brought clear of the chips and the bar first. */
  const tapRoad = async () => {
    await showPoint(page, onRoad);
    const at = await pageAt(page, onRoad);
    if (isMobile) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
  };
  // Redo: a button in the play bar on wide screens; on a phone, a row in the ⋯ menu.
  const redoInBar = page.getByRole('button', { name: en['bar.redo'], exact: true });
  const redoIs = async (on: boolean) => {
    if (!isMobile) return on ? expect(redoInBar).toBeEnabled() : expect(redoInBar).toBeDisabled();
    await menuButton(page).click();
    const row = menuList(page).getByRole('button', {
      name: en[on ? 'bar.redo' : 'menu.redoNothing'],
      exact: true,
    });
    await (on ? expect(row).toBeEnabled() : expect(row).toBeDisabled());
    await page.keyboard.press('Escape');
    await expect(menuList(page)).toHaveCount(0);
  };
  const redoNow = async () => {
    if (!isMobile) return redoInBar.click();
    await menuButton(page).click();
    await menuList(page).getByRole('button', { name: en['bar.redo'], exact: true }).click();
  };

  // While the run is on, a tap on a road opens its details.
  await tapRoad();
  await expect(panel.getByRole('heading')).toHaveText(en['editor.road']);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // Build a road and undo it, so there is something to redo (as the B8 case:
  // a road north–south across the one east of the centre junction). The tray
  // starts pinned, so the tool is still in hand when the run ends below.
  await pickTool(page, 'roads');
  await drawAcross(page, context, isMobile, centre);
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  await expect
    .poll(async () => Number(await money.getAttribute('data-money')))
    .toBeLessThan(2_500_000);
  await undo.click();
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await expect(money).toHaveAttribute('data-money', '2500000');
  await redoIs(true);

  // The run ends with the Roads tool still open and the goals showing.
  await expect(roads).toHaveAttribute('aria-pressed', 'true');
  await stars.click();
  await expect(goals).toBeVisible();
  // Two minutes of 20 cars on the small grid: both goals met.
  await step(page, 1200);
  await expect(canvas).toHaveAttribute('data-run-ended', 'finished');
  const result = page.getByRole('dialog', { name: en['result.finished.title'] });
  await expect(result).toBeVisible();
  await expect(result.getByRole('img', { name: '2 of 2 goal stars' })).toBeVisible();
  await expect(result.getByText('You earned 2 of 2 stars.')).toBeVisible();
  await expect(result.getByRole('listitem')).toHaveCount(2);
  await expect(result.getByRole('button', { name: en['result.again'] })).toBeFocused();

  // Tab never leaves the dialog for the game behind it.
  for (let k = 0; k < 5; k++) {
    await page.keyboard.press(k === 3 ? 'Shift+Tab' : 'Tab');
    const inside = await page.evaluate(() => {
      const focused = document.activeElement;
      return !focused || focused === document.body || focused.closest('[role="dialog"]') !== null;
    });
    expect(inside).toBe(true);
  }

  // One Escape, one thing: first the goals, which were open first; then the result.
  await page.keyboard.press('Escape');
  await expect(goals).toHaveCount(0);
  await expect(result).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(result).toHaveCount(0);
  await expect(page.getByText(en['result.over'])).toBeVisible();
  // Focus is back where it was before the result came up.
  await expect(stars).toBeFocused();

  // The run is over, and nothing edits the town: the tool was put down and
  // the Build tray closed, pinned or not; Build, Undo and Redo are off, and
  // neither a right-click nor a key opens anything. A tap still shows a
  // road's details, to read and not to change: no Remove, no controls, only
  // Close.
  await expect(tray(page)).toHaveCount(0);
  await expect(buildButton(page)).toBeDisabled();
  await expect(panel).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await redoIs(false);
  await tapRoad();
  await expect(panel.getByRole('heading')).toHaveText(en['editor.road']);
  await expect(panel.getByText(en['editor.readOnly'])).toBeVisible();
  await expect(panel.getByRole('button', { name: en['roads.remove'] })).toHaveCount(0);
  await expect(fullControls(page)).toHaveCount(0);
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(panel.getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  if (!isMobile) {
    const at = await pageAt(page, onRoad);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(page.getByRole('menu', { name: en['more.label'] })).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.keyboard.press('1');
    await page.keyboard.press('b');
    await expect(tray(page)).toHaveCount(0);
  }
  await expect(panel).toHaveCount(0);
  await expect(host).toHaveAttribute('data-node-count', String(original));

  // Try again: a fresh run, paused, with the money untouched.
  await page.getByRole('button', { name: en['result.again'] }).click();
  await expect(canvas).toHaveAttribute('data-run-ended', '');
  await expect(page.getByText(en['result.over'])).toHaveCount(0);
  await expect(money).toHaveAttribute('data-money', '2500000');
  await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'true');
  await standsStill(page);
  const start = await tick(page);

  // Edits are taken again, and cost money: Redo builds the road.
  await redoNow();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  await expect
    .poll(async () => Number(await money.getAttribute('data-money')))
    .toBeLessThan(2_500_000);
  await tapRoad();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');

  // And the new run plays.
  await speedButton(page, 1).click();
  await expect.poll(() => tick(page), { timeout: 60_000 }).toBeGreaterThan(start);

  // Rewind is in the ⋯ menu and asks first, with the game paused. Escape keeps playing.
  const question = page.getByRole('dialog', { name: en['rewind.title'] });
  await menuButton(page).click();
  await rewindRow(page).click();
  await expect(question).toBeVisible();
  await expect(question.getByRole('button', { name: en['rewind.keep'] })).toBeFocused();
  await expect(page.locator('.clock')).toHaveAttribute('data-paused', 'true');
  await standsStill(page);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(speedButton(page, 1)).toHaveAttribute('aria-pressed', 'true');
  // Focus is back on the menu button, which opened the question.
  await expect(menuButton(page)).toBeFocused();
  const kept = await tick(page);
  await expect.poll(() => tick(page), { timeout: 60_000 }).toBeGreaterThan(kept);

  // Asked while paused by hand, Keep playing leaves the game paused.
  await pauseButton(page).click();
  await menuButton(page).click();
  await rewindRow(page).click();
  await question.getByRole('button', { name: en['rewind.keep'] }).click();
  await expect(question).toHaveCount(0);
  await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'true');
  await standsStill(page);
  // Asked while Build has paused the game, Keep playing leaves Build and its
  // tool open and the game waiting; Done goes back to 1×.
  await speedButton(page, 1).click();
  await pickTool(page, 'roads');
  await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'true');
  await menuButton(page).click();
  await rewindRow(page).click();
  await question.getByRole('button', { name: en['rewind.keep'] }).click();
  await expect(question).toHaveCount(0);
  await expect(roads).toHaveAttribute('aria-pressed', 'true');
  await standsStill(page);
  await buildButton(page).click();
  await expect(tray(page)).toHaveCount(0);
  await expect(speedButton(page, 1)).toHaveAttribute('aria-pressed', 'true');

  // Rewind: the rush starts over, paused, with the road and the money spent kept.
  await menuButton(page).click();
  await rewindRow(page).click();
  await question.getByRole('button', { name: en['rewind.confirm'], exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas).toHaveAttribute('data-sim-tick', String(start));
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  expect(Number(await money.getAttribute('data-money'))).toBeLessThan(2_500_000);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
