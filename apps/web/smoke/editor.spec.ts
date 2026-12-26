import { expect, test } from '@playwright/test';
import { en } from './words';
import {
  buildButton,
  drag,
  drawAcross,
  fixTile,
  fixTiles,
  fullControls,
  mapCentre,
  openBuild,
  pageAt,
  pickTool,
  presets,
  quoteButton,
  settledBox,
  settledCanvas,
  settledCard,
  toolTile,
  tray,
} from './helpers';

// These walk through a card step by step, twenty or thirty presses each. CI's
// loaded runner takes seconds over each press (smoke tests run 15 to 25 times
// slower there), so they get more than its default 150 s.
test.describe.configure({ timeout: process.env.CI ? 400_000 : 30_000 });

test('B11 quotes signal presets and phase changes, cancels and confirms @core', async ({
  page,
  context,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  // The tray starts pinned: it, the tool and its panel stay through one build after another.
  await pickTool(page, 'lights');
  await expect(tray(page).locator('.tray-pin')).toHaveAttribute('aria-pressed', 'true');
  const panel = page.getByRole('complementary');
  await expect(panel.getByText(en['signals.hint'])).toBeVisible();
  const box = await settledBox(page);
  const canvas = page.locator('canvas');
  const position = { x: box.width / 2, y: box.height / 2 };
  if (isMobile) await canvas.tap({ position });
  else await canvas.click({ position });
  await expect(presets(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'false');
  await panel.getByRole('button', { name: en['signals.preset.main'], exact: true }).click();
  const build = quoteButton(page);
  await expect(build).toBeEnabled();
  // The price is on the button, and said in a sentence for a screen reader.
  await expect(build).toHaveText(/^Build it · (\$[\d,]+|free)$/);
  await expect(panel.getByRole('status')).toContainText('$');
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(build).toHaveCount(0);
  await expect(host).not.toHaveAttribute('data-map-changes');
  await panel.getByRole('button', { name: en['signals.preset.main'], exact: true }).click();
  await build.click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await expect(
    panel.getByRole('button', { name: en['signals.preset.main'], exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: en['signals.preset.left'], exact: true }).click();
  await build.click();
  await expect(host).toHaveAttribute('data-map-changes', '2');
  await fullControls(page).click();
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');

  // The cycle, phase by phase: three now, the first open. One is the new
  // left-turn arrow (it leads the main road's own phase), named for what it lets go.
  const phases = panel.locator('.phase');
  const head = (index: number) => phases.nth(index).locator('.phase-head');
  const cycle = panel.locator('.cycle-line strong');
  await expect(phases).toHaveCount(3);
  await expect(head(0)).toHaveAttribute('aria-expanded', 'true');
  await expect(phases.filter({ hasText: 'left arrow' })).toHaveCount(1);
  const arrow = await phases.evaluateAll((rows) =>
    rows.findIndex((row) => row.textContent.includes('left arrow')),
  );
  await expect(head(arrow)).toContainText('8 · 3 · 1 s');
  await expect(cycle).toHaveText(/^\d+ s$/);
  const seconds = Number.parseInt(await cycle.innerText(), 10);
  // One phase is open at a time: the arrow's opens in place of the first.
  const other = arrow === 0 ? 1 : 0;
  await head(arrow).click();
  await expect(head(arrow)).toHaveAttribute('aria-expanded', 'true');
  await expect(head(other)).toHaveAttribute('aria-expanded', 'false');
  // A stepper for each of the open phase's times: a second a press, within the limits.
  const green = panel.getByRole('group', { name: en['signals.greenS'], exact: true });
  await expect(green).toHaveCount(1);
  const value = green.locator('.stepper-value');
  const less = green.getByRole('button', { name: `${en['signals.greenS']}: less`, exact: true });
  await expect(value).toHaveText('8 s');
  await green.getByRole('button', { name: `${en['signals.greenS']}: more`, exact: true }).click();
  await expect(value).toHaveText('9 s');
  await expect(head(arrow)).toContainText('9 · 3 · 1 s');
  await expect(cycle).toHaveText(`${seconds + 1} s`);
  await expect(build).toBeEnabled();
  for (let k = 0; k < 4; k++) await less.click();
  // Five seconds is the shortest green: the stepper stops there.
  await expect(value).toHaveText('5 s');
  await expect(less).toBeDisabled();
  await expect(build).toBeEnabled();
  // A plan that can't be built (a phase with nothing on green): the refusal says why, and the button is off.
  const lit = phases.nth(arrow).locator('.lane-cell[aria-pressed="true"]');
  const arrows = await lit.count();
  expect(arrows).toBeGreaterThan(0);
  for (let k = 0; k < arrows; k++) await lit.first().click();
  await expect(panel.getByRole('status')).toHaveText(
    `${en['refused.title']} ${en['signals.invalid']}`,
  );
  await expect(build).toBeDisabled();
  await expect(build).toHaveText(en['quote.plain']);
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(value).toHaveText('8 s');
  await expect(cycle).toHaveText(`${seconds} s`);

  // Panning with either input must not change the selected signal or build a
  // plan. The drag is on the map above the card: on a phone the card covers
  // the map's lower part, and nearly all of it under Full controls, so Presets first.
  await presets(page).click();
  const settled = await settledBox(page);
  const hud = (await page.locator('.hud').boundingBox())!;
  const y = hud.y + hud.height + 40;
  await drag(
    page,
    context,
    isMobile,
    { x: settled.x + settled.width / 2, y },
    { x: settled.x + settled.width / 2 + 30, y },
  );
  await expect(host).toHaveAttribute('data-map-changes', '2');
  await expect(phases).toHaveCount(3);
});

test('B10 quotes junction controls, cancels, confirms and pauses without road edits', async ({
  page,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  await pickTool(page, 'junctions');
  await expect(page.getByRole('button', { name: en['time.pause'], exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const canvas = page.locator('canvas');
  const box = await settledBox(page);
  const position = { x: box.width / 2, y: box.height / 2 };
  if (isMobile) await canvas.tap({ position });
  else await canvas.click({ position });
  const panel = page.getByRole('complementary');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: en['roads.remove'] })).toHaveCount(0);
  // The tool's presets are the junction's fix tiles, each with its price.
  const stop = fixTile(page, en['intersections.preset.stop']);
  await expect(stop).toContainText('$');
  await stop.click();
  await expect(stop).toHaveAttribute('aria-pressed', 'true');
  await expect(quoteButton(page)).toBeEnabled();
  await expect(panel.getByRole('status')).toContainText('$');
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(stop).toHaveAttribute('aria-pressed', 'false');
  // The host gains the attribute with the first change.
  await expect(host).not.toHaveAttribute('data-map-changes');
  await stop.click();
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  // The card's header says what the junction has now.
  await expect(panel.locator('.card-sub')).toContainText(en['editor.control.all_way_stop']);
  // F swaps Presets and Full controls while the card has the focus.
  await panel.locator('.card-head h2').focus();
  await page.keyboard.press('f');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('f');
  await expect(presets(page)).toHaveAttribute('aria-pressed', 'true');
  await fullControls(page).click();
  await panel.getByRole('button', { name: en['intersections.control.none'], exact: true }).click();
  await expect(quoteButton(page)).toBeEnabled();
});

test('add a left turn bay by touch or mouse, quote and build @core', async ({ page, isMobile }) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  const canvas = page.locator('canvas');
  const initial = (await canvas.boundingBox())!;
  await pickTool(page, 'lanes');
  const box = await settledBox(page);
  const zoom = Math.min(initial.width, initial.height) / 540;
  const point = { x: box.width / 2 + 70 * zoom, y: box.height / 2 + 2 * zoom };
  if (isMobile) await canvas.tap({ position: point });
  else await canvas.click({ position: point });
  const panel = page.getByRole('complementary');
  const cost = en['roads.cost'].split('{amount}')[0]!;
  // The card shows one direction: to begin with, the lanes arriving at the
  // junction nearest the tap. Here that is the centre, to the west.
  const way = (compass: 'east' | 'west') =>
    panel.getByRole('button', { name: en[`editor.direction.${compass}`], exact: true });
  await expect(way('west')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: en['lanes.addTurn'], exact: true }).click();
  await page.getByRole('button', { name: en['lanes.bay.left'], exact: true }).click();
  // The card's own status (Gus has one of his own on the page).
  await expect(panel.getByRole('status')).toContainText(cost);
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await expect(page.getByText('Lane 1: Left · Turn bay: 30 m', { exact: true })).toBeVisible();
  // The other direction is as it was.
  await way('east').click();
  await expect(panel.locator('.lanes-list li')).toHaveText([
    'Lane 1: Left, Straight ahead, Right · Full length',
  ]);
  await way('west').click();

  // Full controls: a row for each lane, a toggle for each way it lets traffic go.
  await fullControls(page).click();
  const cell = (lane: string, turn: string) =>
    panel.getByRole('button', { name: `${lane}: ${turn}`, exact: true });
  const bay = en['lanes.bay.left'];
  await expect(cell(bay, 'Left')).toHaveAttribute('aria-pressed', 'true');
  // A lane keeps at least one way to go: the bay's only arrow can't be turned
  // off, and says why (it stays reachable by keyboard).
  await expect(cell(bay, 'Left')).toHaveAttribute('aria-disabled', 'true');
  await expect(cell(bay, 'Left')).toHaveAccessibleDescription(en['lanes.keepOne']);
  await cell(bay, 'Left').click({ force: true });
  await expect(cell(bay, 'Left')).toHaveAttribute('aria-pressed', 'true');
  // With the bay beside it, the lane on the sim's defaults gives up the left turn.
  await expect(cell('Lane 1', 'Left')).toHaveAttribute('aria-pressed', 'false');
  await expect(cell('Lane 1', 'Straight ahead')).toHaveAttribute('aria-pressed', 'true');
  await expect(cell('Lane 1', 'Right')).toHaveAttribute('aria-pressed', 'true');
  await cell('Lane 1', 'Left').click();
  await expect(cell('Lane 1', 'Left')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('status')).toContainText(/\$|free/i);
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(cell('Lane 1', 'Left')).toHaveAttribute('aria-pressed', 'false');

  // The bay's length is a stepper, a metre a step, that says how many cars fit.
  const length = panel.getByRole('group', { name: `${bay} length`, exact: true });
  const more = length.getByRole('button', { name: `${bay} length: more`, exact: true });
  const value = length.locator('.stepper-value');
  await expect(value).toHaveText('30 m · fits 4 cars');
  await more.click();
  await expect(value).toHaveText('31 m · fits 4 cars');
  await expect(panel.getByRole('status')).toContainText(cost);
  if (!isMobile) {
    // With the stepper focused, the arrow keys step it (and don't pan the map); Shift takes five.
    await more.focus();
    await page.keyboard.press('ArrowRight');
    await expect(value).toHaveText('32 m · fits 4 cars');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(value).toHaveText('27 m · fits 4 cars');
    // At the shortest bay a press changes nothing, and still doesn't pan the map.
    for (let k = 0; k < 4; k++) await page.keyboard.press('Shift+ArrowLeft');
    await expect(value).toHaveText('10 m · fits 1 car');
    const camera = () => page.evaluate(() => window.gridlockTest!.screenPoint(0, 0));
    const before = await camera();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    expect(await camera()).toEqual(before);
  }
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(value).toHaveText('30 m · fits 4 cars');
  await expect(host).toHaveAttribute('data-map-changes', '1');
});

test('an edit the sim refuses says so in the card, and with a tag on the map where it breaks the rule', async ({
  page,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  const canvas = page.locator('canvas');
  const initial = (await canvas.boundingBox())!;
  await pickTool(page, 'lanes');
  const box = await settledBox(page);
  const zoom = Math.min(initial.width, initial.height) / 540;
  const point = { x: box.width / 2 + 70 * zoom, y: box.height / 2 + 2 * zoom };
  if (isMobile) await canvas.tap({ position: point });
  else await canvas.click({ position: point });
  const panel = page.getByRole('complementary');
  const tag = page.locator('.refusal-tag');
  // A turn bay, built; then made as long as the road, which leaves no room for its taper.
  await page.getByRole('button', { name: en['lanes.addTurn'], exact: true }).click();
  await page.getByRole('button', { name: en['lanes.bay.left'], exact: true }).click();
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await fullControls(page).click();
  const bay = en['lanes.bay.left'];
  const more = panel.getByRole('button', { name: `${bay} length: more`, exact: true });
  // No tag while there is nothing to refuse.
  await expect(tag).toHaveCount(0);
  // The stepper stops at the road's length: 180 m here, thirty Shift-presses (5 m each) on.
  for (let presses = 0; presses < 40 && (await more.isEnabled()); presses++) {
    await more.click({ modifiers: ['Shift'] });
  }
  await expect(more).toBeDisabled();
  // The card says it can't be built and why, and the price button is off.
  await expect(panel.getByRole('status')).toHaveText(
    `${en['refused.title']} ${en['edit.rejected.road_too_short']}`,
  );
  await expect(quoteButton(page)).toBeDisabled();
  await expect(quoteButton(page)).toHaveText(en['quote.plain']);
  // On the map, a tag with the reason in a word or two, on the road it is about.
  await expect(tag).toHaveText(en['refused.tag.road_too_short']);
  const map = (await canvas.boundingBox())!;
  const pill = (await tag.locator('span').boundingBox())!;
  expect(pill.x + pill.width / 2).toBeGreaterThan(map.x);
  expect(pill.x + pill.width / 2).toBeLessThan(map.x + map.width);
  // Shorter, with room for the taper before it, it fits again: the tag goes, and the price comes back.
  const less = panel.getByRole('button', { name: `${bay} length: less`, exact: true });
  for (let presses = 0; presses < 34; presses++) {
    await less.click({ modifiers: ['Shift'] });
    await expect(quoteButton(page)).not.toHaveAttribute('data-state', 'checking');
    if (await quoteButton(page).isEnabled()) break;
  }
  await expect(quoteButton(page)).toBeEnabled();
  await expect(tag).toHaveCount(0);
  // Cancel leaves the bay as it was built.
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(tag).toHaveCount(0);
  await expect(host).toHaveAttribute('data-map-changes', '1');
});

test('draw across a road, quote, build and select the new junction @core', async ({
  page,
  context,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  const originalNodes = Number(await host.getAttribute('data-node-count'));
  // The spike's centre is a junction.
  const centre = await mapCentre(page);
  // Unpinned, for a single build.
  await pickTool(page, 'roads', { pin: false });
  // Draw north–south halfway along the road east of the centre, crossing
  // that road away from its existing ends.
  const crossing = await drawAcross(page, context, isMobile, centre);
  await expect(page.getByRole('complementary').getByRole('status')).toContainText(
    en['roads.cost'].split('{amount}')[0]!,
  );
  const build = quoteButton(page);
  await expect(build).toBeEnabled();
  await build.click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await expect(host).toHaveAttribute('data-node-count', String(originalNodes + 3));
  // Not pinned: with the road built the tray and the tool's panel close, the
  // game plays on at the speed it had, and the keyboard is back on Build.
  await expect(tray(page)).toHaveCount(0);
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(buildButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(buildButton(page)).toBeFocused();
  await expect(
    page.getByRole('button', { name: en['time.speedLabel'].replace('{speed}', '1') }),
  ).toHaveAttribute('aria-pressed', 'true');
  await settledCanvas(page);
  const junction = await pageAt(page, crossing);
  if (isMobile) await page.touchscreen.tap(junction.x, junction.y);
  else await page.mouse.click(junction.x, junction.y);
  const panel = page.getByRole('complementary');
  await expect(panel.getByRole('heading')).toHaveText(en['editor.node']);
  // The card never hides what it is about: on a phone, where it covers the
  // bottom of the map, the map moves to keep the tapped junction above it.
  await settledCanvas(page);
  const shown = await pageAt(page, crossing);
  const sheet = (await panel.boundingBox())!;
  const hud = (await page.locator('.hud').boundingBox())!;
  expect(shown.y).toBeGreaterThan(hud.y + hud.height);
  if (isMobile) expect(shown.y).toBeLessThan(sheet.y);
});

test('Done pressed while a build is on its way closes Build once the sim answers', async ({
  page,
  context,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  const centre = await mapCentre(page);
  // Pinned (as it starts): only Done closes the tray.
  await pickTool(page, 'roads');
  await drawAcross(page, context, isMobile, centre);
  await expect(quoteButton(page)).toBeEnabled();
  // "Build it", then Done straight away, before the sim has answered.
  const wasBusy = await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>('.quote-button')!.click();
    // Let React show the edit as on its way (the tiles wait), then press Done.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const busy = document.querySelector<HTMLButtonElement>('.build-tray .tool-tile')!.disabled;
    document.querySelector<HTMLButtonElement>('.build-button')!.click();
    return busy;
  });
  expect(wasBusy).toBe(true);
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await expect(tray(page)).toHaveCount(0);
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(buildButton(page)).toHaveAttribute('aria-expanded', 'false');
});

test('a tapped road opens its card: a sheet over the map on a phone, a panel beside it on a desk', async ({
  page,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  const host = page.locator('[data-node-count]');
  const canvas = page.locator('canvas');
  const box = (await canvas.boundingBox())!;
  // A place on the road east of the centre junction with no car near it: a
  // car is picked before the road under it, and cars are drawn at least 9 points long.
  const cars = await page.evaluate(() => window.gridlockTest!.agents());
  const reach = Math.min(box.width, box.height);
  const point = [4, 3, 5, 2.5, 5.5]
    .map((share) => ({ x: box.width / 2 + (reach * share) / 24, y: box.height / 2 }))
    .find((at) => cars.every((car) => Math.hypot(car.x - at.x, car.y - at.y) > 40)) ?? {
    x: box.width / 2 + reach / 6,
    y: box.height / 2,
  };
  if (isMobile) await canvas.tap({ position: point });
  else await canvas.click({ position: point });
  const panel = page.getByRole('complementary');
  const title = panel.getByRole('heading');
  await expect(title).toHaveText(en['editor.road']);
  // The card's title has the focus, for a screen reader to start from.
  await expect(title).toBeFocused();
  await expect(panel.getByText(en['editor.lanes'], { exact: true })).toBeVisible();
  await expect(panel.getByText(en['editor.speed'], { exact: true })).toBeVisible();
  // A tap prices nothing, and there is nothing to set: no quote row, no Presets / Full controls.
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect(fullControls(page)).toHaveCount(0);

  const bounds = await settledCard(page);
  const map = await settledCanvas(page);
  const hud = (await page.locator('.hud').boundingBox())!;
  const bar = page.locator('.play-bar');
  if (isMobile) {
    // A sheet over the bottom of the map, 10 points in from the screen's
    // edges and under the chips. The map keeps its size; the play bar gives
    // the sheet its place.
    expect(map.height).toBeCloseTo(box.height, 0);
    expect(bounds.x).toBeCloseTo(10, 0);
    expect(bounds.width).toBeCloseTo(box.width - 20, 0);
    expect(bounds.y).toBeGreaterThanOrEqual(hud.y + hud.height);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(box.height - 10 + 0.5);
    await expect(bar).toBeHidden();
  } else {
    // A panel the height of the screen beside the map, which shrinks; the bar stays.
    expect(bounds.x).toBeCloseTo(map.x + map.width, 0);
    expect(bounds.width).toBe(420);
    expect(bounds.y).toBeCloseTo(map.y, 0);
    expect(bounds.height).toBeCloseTo(box.height, 0);
    await expect(bar).toBeVisible();
    const barBox = (await bar.boundingBox())!;
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(bounds.x);
  }

  // "Remove road" prices the removal: the refund is on the button. Escape
  // drops the price first, and the card with the next press.
  await panel.getByRole('button', { name: en['roads.remove'], exact: true }).click();
  await expect(quoteButton(page)).toBeEnabled();
  await expect(quoteButton(page)).toHaveText(/^Remove it · get \$[\d,]+ back$/);
  await expect(panel.getByRole('status')).toContainText(en['roads.refund'].split('{amount}')[0]!);
  await expect(panel.getByRole('button', { name: en['roads.remove'], exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(host).not.toHaveAttribute('data-map-changes');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(canvas).toBeFocused();
  await expect(bar).toBeVisible();
});

test('Presets and Full controls: a switch in a tool card, by click or F, remembered between tools', async ({
  page,
}) => {
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  const panel = page.getByRole('complementary');
  // By keyboard: Build opens the tray, and a tile its tool.
  await buildButton(page).focus();
  await page.keyboard.press('Enter');
  const roads = toolTile(page, 'roads');
  await roads.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading')).toHaveText(en['tools.roads']);
  await expect(presets(page)).toHaveAttribute('aria-pressed', 'true');
  // Presets: the kinds of road as chips, and nothing more to set.
  const big = panel.getByRole('button', { name: en['editor.class.arterial'], exact: true });
  await big.click();
  await expect(big).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText('2 lanes each way · 60 km/h')).toBeVisible();
  await expect(panel.getByLabel(en['editor.lanes'])).toHaveCount(0);
  // Full controls: the number of lanes and one way as well.
  await fullControls(page).click();
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');
  await panel.getByLabel(en['editor.lanes']).selectOption('3');
  await panel.getByRole('switch', { name: en['roads.oneWay'] }).click();
  await expect(panel.getByText('3 lanes, one way · 60 km/h')).toBeVisible();
  // F does nothing with the focus outside the card (WCAG 2.1.4)...
  await page.locator('canvas').focus();
  await page.keyboard.press('f');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');
  // ...and inside it goes back to Presets, and the road is the preset's again.
  await panel.locator('.card-head h2').focus();
  await page.keyboard.press('f');
  await expect(presets(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText('2 lanes each way · 60 km/h')).toBeVisible();
  await page.keyboard.press('f');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');

  // The choice is kept when the tool is put down and taken up again, and for another tool.
  await panel.getByRole('button', { name: en['editor.close'] }).click();
  await expect(panel).toHaveCount(0);
  // Close leaves the tray open, with focus back on the tile.
  await expect(roads).toBeFocused();
  await expect(roads).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Enter');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');
  // Escape closes the card, then the tray, and focus goes to Build rather than nowhere.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(tray(page)).toHaveCount(0);
  await expect(buildButton(page)).toBeFocused();
});

test('Build pauses, Done goes back to the speed before, and a speed picked by hand stays', async ({
  page,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  const pause = page.getByRole('button', { name: en['time.pause'], exact: true });
  const double = page.getByRole('button', { name: en['time.speedLabel'].replace('{speed}', '2') });
  const build = buildButton(page);
  const panel = page.getByRole('complementary');
  await expect(build).toHaveText(new RegExp(`^${en['bar.build']}`));
  await double.click();

  // Build: the tray opens with no tool in hand, the game pauses, and the button reads "Done".
  await build.click();
  await expect(tray(page)).toBeVisible();
  await expect(build).toHaveAttribute('aria-expanded', 'true');
  await expect(build).toContainText(en[isMobile ? 'bar.done' : 'bar.doneDesktop']);
  await expect(tray(page).locator('.tool-tile[aria-pressed="true"]')).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await expect(build).toHaveAttribute('aria-controls', (await tray(page).getAttribute('id'))!);
  // The tools not built yet are shown, and off: still reachable by keyboard,
  // saying why, and a press does nothing.
  for (const tool of ['zones', 'crossings', 'rules'] as const) {
    await expect(toolTile(page, tool)).toHaveAttribute('aria-disabled', 'true');
    await expect(toolTile(page, tool)).toHaveAccessibleDescription(en['tools.notYet']);
    await toolTile(page, tool).click({ force: true });
    await expect(toolTile(page, tool)).toHaveAttribute('aria-pressed', 'false');
    await expect(panel).toHaveCount(0);
  }
  // Done: the tray closes and the game goes back to 2×.
  await build.click();
  await expect(tray(page)).toHaveCount(0);
  await expect(build).toHaveAttribute('aria-expanded', 'false');
  await expect(double).toHaveAttribute('aria-pressed', 'true');

  // A tile picks its tool; the same tile puts it down, and the tray stays, still paused.
  await build.click();
  await toolTile(page, 'roads').click();
  await expect(toolTile(page, 'roads')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('heading')).toHaveText(en['tools.roads']);
  await toolTile(page, 'lights').click();
  await expect(toolTile(page, 'roads')).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByRole('heading')).toHaveText(en['tools.lights']);
  await toolTile(page, 'lights').click();
  await expect(panel).toHaveCount(0);
  await expect(tray(page)).toBeVisible();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');

  // Pin starts on. It is a switch that stays as it was set when the tray is opened again.
  const pin = tray(page).locator('.tray-pin');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(pin).toHaveText(en['tools.pinned']);
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(pin).toHaveText(en['tools.pin']);
  await build.click();
  await expect(double).toHaveAttribute('aria-pressed', 'true');
  await build.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');

  // A speed picked by hand while Build is open is the player's choice: Done leaves it.
  await pause.click();
  await build.click();
  await expect(tray(page)).toHaveCount(0);
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  // Space goes back to the last speed that ran.
  await page.locator('canvas').focus();
  await page.keyboard.press('Space');
  await expect(double).toHaveAttribute('aria-pressed', 'true');
});

test('keys: B opens and closes Build, 1 to 4 pick tools, and Escape closes one thing at a time', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'a phone has no keyboard');
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  const pause = page.getByRole('button', { name: en['time.pause'], exact: true });
  const single = page.getByRole('button', { name: en['time.speedLabel'].replace('{speed}', '1') });
  const panel = page.getByRole('complementary');
  await page.locator('canvas').focus();
  // The keys are on show: B on Build, and 1 to 7 on the tiles.
  await expect(buildButton(page).locator('kbd')).toHaveText(en['bar.buildKey']);

  await page.keyboard.press('b');
  await expect(tray(page)).toBeVisible();
  await expect(tray(page).locator('kbd')).toHaveText(['1', '2', '3', '4', '5', '6', '7']);
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('b');
  await expect(tray(page)).toHaveCount(0);
  await expect(single).toHaveAttribute('aria-pressed', 'true');

  // A tool's number opens Build with that tool in hand.
  await page.keyboard.press('3');
  await expect(toolTile(page, 'junctions')).toHaveAttribute('aria-pressed', 'true');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('4');
  await expect(toolTile(page, 'lights')).toHaveAttribute('aria-pressed', 'true');
  // The number of a tool not built yet does nothing.
  await page.keyboard.press('5');
  await page.keyboard.press('7');
  await expect(toolTile(page, 'lights')).toHaveAttribute('aria-pressed', 'true');

  // Escape: first the tool's panel, then the tray; the game then plays again.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(tray(page)).toBeVisible();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(tray(page)).toHaveCount(0);
  await expect(single).toHaveAttribute('aria-pressed', 'true');

  // With a tool in hand, B closes Build and puts the tool down.
  await openBuild(page);
  await toolTile(page, 'lanes').click();
  await page.locator('canvas').focus();
  await page.keyboard.press('b');
  await expect(tray(page)).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(single).toHaveAttribute('aria-pressed', 'true');
});

test('a tapped junction offers priced fixes: picking one pauses and prices it, and it is built from the card @core', async ({
  page,
  isMobile,
}) => {
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  // The speed buttons, by their place in the bar: a phone's card hides the bar
  // (and so its buttons' names) until the player builds, and the speed is still theirs to read.
  const pause = page.locator('.speed[data-speed="0"]');
  const speed = (times: 1 | 2) => page.locator(`.speed[data-speed="${times}"]`);
  const canvas = page.locator('canvas');
  const box = (await canvas.boundingBox())!;
  const position = { x: box.width / 2, y: box.height / 2 };
  // The centre junction has traffic lights.
  if (isMobile) await canvas.tap({ position });
  else await canvas.click({ position });
  const panel = page.getByRole('complementary');
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(en['editor.node']);
  await expect(panel.locator('.card-sub')).toHaveText(en['editor.control.signal']);

  // Three general fixes, each with its price, and none for what is there already.
  await expect(panel.getByRole('heading', { name: en['corner.generalFixes'] })).toBeVisible();
  await expect(fixTiles(page)).toHaveCount(3);
  await expect(fixTiles(page).filter({ hasText: /\$[\d,]+|Free/ })).toHaveCount(3);
  await expect(fixTile(page, en['intersections.preset.signal'])).toHaveCount(0);
  // Looking costs nothing and stops nothing: no quote, no tool, the game still playing.
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(tray(page)).toHaveCount(0);
  await expect(speed(1)).toHaveAttribute('aria-pressed', 'true');

  // Picking a fix pauses the game and prices it below, at the tile's price.
  const stop = fixTile(page, en['intersections.preset.stop']);
  const price = (await stop.locator('.fix-price').innerText()).trim();
  await stop.click();
  await expect(stop).toHaveAttribute('aria-pressed', 'true');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await expect(quoteButton(page)).toBeEnabled();
  // The same amount as the tile's, whether it costs or gives money back.
  const amount = price.match(/\$[\d,]+|Free/i)![0];
  await expect(quoteButton(page)).toContainText(amount.toLowerCase() === 'free' ? 'free' : amount);
  // Cancel: nothing built, and the game plays on at the speed it had.
  await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
  await expect(stop).toHaveAttribute('aria-pressed', 'false');
  await expect(speed(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(host).not.toHaveAttribute('data-map-changes');

  // Build it: the junction changes, its card stays and says so, and the game plays on.
  await stop.click();
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-map-changes', '1');
  await expect(panel.locator('.card-sub')).toHaveText(/stop/i);
  await expect(quoteButton(page)).toHaveCount(0);
  await expect(speed(1)).toHaveAttribute('aria-pressed', 'true');
  // The fixes follow the junction as it now is: lights are on offer again, a stop sign is not.
  const lights = fixTile(page, en['intersections.preset.signal']);
  await expect(lights).toContainText('$');
  await expect(fixTile(page, en['intersections.preset.stop'])).toHaveCount(0);

  if (!isMobile) {
    // A speed the player picks while a fix is priced is theirs: Cancel leaves it. (A phone's
    // card covers the play bar until the player builds.)
    await lights.click();
    await expect(pause).toHaveAttribute('aria-pressed', 'true');
    await speed(2).click();
    await panel.getByRole('button', { name: en['roads.cancel'], exact: true }).click();
    await expect(speed(2)).toHaveAttribute('aria-pressed', 'true');
  }

  // A fix picked while the game plays, then "Full controls ›": Build opens
  // and takes the fix's pause over, so Done goes back to the speed from before.
  const playing = isMobile ? 1 : 2;
  await expect(speed(playing)).toHaveAttribute('aria-pressed', 'true');
  await lights.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');

  // "Full controls ›" opens the junction's tool with everything to set, and Build with it.
  await panel.getByRole('button', { name: en['corner.setUp.full'], exact: true }).click();
  await expect(toolTile(page, 'junctions')).toHaveAttribute('aria-pressed', 'true');
  await expect(fullControls(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await expect(
    panel.getByRole('button', { name: en['intersections.control.none'], exact: true }),
  ).toBeVisible();
  // Back on Presets, the tool shows the same tiles.
  await presets(page).click();
  await expect(fixTiles(page)).toHaveCount(3);
  await buildButton(page).click();
  await expect(tray(page)).toHaveCount(0);
  await expect(speed(playing)).toHaveAttribute('aria-pressed', 'true');
});

test('a fix still being priced when the run is rewound goes with it, and the new run stays paused', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone's card covers the play bar and its menu");
  // A level: it has a start to rewind to.
  await page.goto('/?smoke=1&level=test-finish');
  await page.getByRole('button', { name: en['brief.start'] }).click({ timeout: 90_000 });
  await expect(page.locator('.speed[data-speed="1"]')).toHaveAttribute('aria-pressed', 'true');
  const canvas = page.locator('canvas');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const fix = fixTiles(page).first();
  await expect(fix).toBeEnabled();
  await fix.click();
  await expect(quoteButton(page)).toBeEnabled();
  await expect(page.locator('.speed[data-speed="0"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: en['hud.menu'], exact: true }).click();
  await page.getByRole('button', { name: /^Rewind to \d+:\d\d [AP]M$/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: en['rewind.confirm'] }).click();
  await expect(quoteButton(page)).toHaveCount(0);
  // The new run waits at its start; the fix's old speed doesn't come back.
  await expect(page.locator('.speed[data-speed="0"]')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(500);
  await expect(page.locator('.speed[data-speed="0"]')).toHaveAttribute('aria-pressed', 'true');
});

test('drag and pinch never select', async ({ page, context }) => {
  await page.goto('/?smoke=1');
  await expect(page.locator('[data-sim-tick]')).toBeVisible();
  const box = (await page.locator('canvas').boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('complementary')).toHaveCount(0);
  const session = await context.newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: x - 40, y, id: 1 },
      { x: x + 40, y, id: 2 },
    ],
  });
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { x: x - 70, y, id: 1 },
      { x: x + 70, y, id: 2 },
    ],
  });
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
  await expect(page.getByRole('complementary')).toHaveCount(0);
});
