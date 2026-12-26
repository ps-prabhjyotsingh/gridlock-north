import { expect, test } from '@playwright/test';
import { en } from './words';
import {
  buildButton,
  drawAcross,
  hold,
  mapCentre,
  openBuild,
  pickTool,
  quoteButton,
  tray,
} from './helpers';

test('B12 undoes and redoes an edit by button and by keyboard, refunding it in full @core', async ({
  page,
  context,
  isMobile,
}) => {
  // A long walk through undo and redo: room for CI's loaded runner.
  test.setTimeout(process.env.CI ? 400_000 : 30_000);
  await page.goto('/?smoke=1');
  const host = page.locator('[data-node-count]');
  await expect(host).toBeVisible();
  const original = Number(await host.getAttribute('data-node-count'));
  const undo = page.getByRole('button', { name: en['bar.undo'], exact: true });
  // The play bar has Redo on wide screens only; everywhere, it is in the ⋯ menu.
  const menu = page.getByRole('button', { name: en['hud.menu'], exact: true });
  const list = page.getByRole('group', { name: en['hud.menu'], exact: true });
  await expect(undo).toBeDisabled();
  if (isMobile) {
    await expect(page.getByRole('button', { name: en['bar.redo'], exact: true })).toHaveCount(0);
  } else {
    await expect(page.getByRole('button', { name: en['bar.redo'], exact: true })).toBeDisabled();
  }
  await menu.click();
  await expect(list.getByRole('button', { name: en['menu.redoNothing'] })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);

  // As the B8 case: a road north–south across the one east of the centre junction.
  const centre = await mapCentre(page);
  await pickTool(page, 'roads');
  await drawAcross(page, context, isMobile, centre);
  await quoteButton(page).click();
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));

  await undo.click();
  await expect(host).toHaveAttribute('data-node-count', String(original));
  await expect(page.getByRole('status').filter({ hasText: /back$/ })).toBeVisible();
  await expect(undo).toBeDisabled();
  if (isMobile) {
    await menu.click();
    await list.getByRole('button', { name: en['bar.redo'], exact: true }).click();
    await expect(list).toHaveCount(0);
  } else {
    await page.getByRole('button', { name: en['bar.redo'], exact: true }).click();
  }
  await expect(host).toHaveAttribute('data-node-count', String(original + 3));

  if (isMobile) {
    // On a phone a finger held on Undo redoes; lifting it doesn't then undo.
    await undo.click();
    await expect(host).toHaveAttribute('data-node-count', String(original));
    const button = (await undo.boundingBox())!;
    await hold(page, context, {
      x: button.x + button.width / 2,
      y: button.y + button.height / 2,
    });
    await expect(host).toHaveAttribute('data-node-count', String(original + 3));
    await expect(page.getByRole('status').filter({ hasText: /^Redone/ })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(host).toHaveAttribute('data-node-count', String(original + 3));
  }

  if (!isMobile) {
    await page.keyboard.press('ControlOrMeta+z');
    await expect(host).toHaveAttribute('data-node-count', String(original));
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(host).toHaveAttribute('data-node-count', String(original + 3));

    // On a map too narrow for the legend beside the play bar, the legend sits
    // above the bar, and clear of the toast that comes up there.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('complementary')).toHaveCount(0);
    await buildButton(page).click();
    await expect(tray(page)).toHaveCount(0);
    await page.setViewportSize({ width: 900, height: 800 });
    await page.keyboard.press('ControlOrMeta+z');
    const toast = page.getByRole('status').filter({ hasText: /back$/ });
    const legend = page.getByRole('button', { name: en['menu.trafficColours'], exact: true });
    await expect(toast).toBeVisible();
    await expect(legend).toBeVisible();
    const [a, b] = [(await toast.boundingBox())!, (await legend.boundingBox())!];
    const apart =
      a.y + a.height <= b.y ||
      b.y + b.height <= a.y ||
      a.x + a.width <= b.x ||
      b.x + b.width <= a.x;
    expect(apart, 'the toast and the legend do not overlap').toBe(true);

    // With Build open, the toast and the legend sit above the tray, not under it.
    // Undo and Redo are not builds: the tray stays open through them.
    await openBuild(page);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    const redone = page.getByRole('status').filter({ hasText: /^Redone/ });
    await expect(redone).toBeVisible();
    await expect(tray(page)).toBeVisible();
    const [sheet, pill, key] = [
      (await tray(page).boundingBox())!,
      (await redone.boundingBox())!,
      (await legend.boundingBox())!,
    ];
    expect(pill.y + pill.height).toBeLessThanOrEqual(sheet.y);
    expect(key.y + key.height).toBeLessThanOrEqual(pill.y);
  }
});
