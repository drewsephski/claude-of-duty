import { test, expect } from '@playwright/test';
import { boot, snapshot } from './helpers.js';

test('match choices, controls and pause work together at laptop size', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const session = await boot(page);
  const menu = page.locator('.loadout');
  const dialog = page.getByRole('dialog');
  const difficulty = menu.locator('select[name=difficulty]');
  const time = menu.locator('select[name=timeOfDay]');

  await difficulty.selectOption('veteran');
  await time.selectOption('sunset');
  expect(await page.evaluate(() => window.__game.graph.sky.timeOfDay)).toBe('sunset');
  await menu.locator('.options').click();
  await expect(dialog.getByRole('button', { name: 'veteran' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'recruit' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(difficulty).toHaveValue('recruit');

  await menu.locator('.bindings-link').focus();
  await page.keyboard.press('Enter');
  const reload = dialog.getByRole('button', { name: 'Rebind Reload' });
  await reload.click();
  await page.keyboard.press('Escape');
  await expect(reload).toHaveText('R');
  await reload.click();
  await page.keyboard.press('y');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(menu.locator('.guide')).toContainText('YReload');

  await menu.locator('[data-gun="smg"]').click();
  await menu.locator('[data-mode="1"]').click();
  await expect(menu.locator('[data-gun="smg"]')).toBeDisabled();
  await expect(menu.locator('[data-gun="sniper"]')).toHaveAttribute('aria-pressed', 'true');
  await menu.locator('[data-mode="0"]').click();
  await expect(menu.locator('[data-gun="smg"]')).toHaveAttribute('aria-pressed', 'true');
  await menu.locator('[data-device="keyboard"]').click();
  await expect(menu.locator('.guide')).toContainText('XFire');
  await menu.locator('.deploy').click();
  expect((await snapshot(page)).state).toBe('playing');
  expect(await page.evaluate(() => window.__game.weapon.spec.id)).toBe('smg');
  await page.keyboard.press('Escape');
  await page.keyboard.press('o');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  expect((await snapshot(page)).state).toBe('paused');
  await page.keyboard.press('q');
  await expect(menu).toBeVisible();
  await expect(time).toHaveValue('sunset');
  session.assertClean();
});

test('narrow screens can reach settings and deploy without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const session = await boot(page);
  expect(await page.locator('#menu').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.locator('.loadout .options').click();
  const body = page.locator('dialog .body');
  expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.deploy')).toBeInViewport({ ratio: 1 });
  session.assertClean();
});
