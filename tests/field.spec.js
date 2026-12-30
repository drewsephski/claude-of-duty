import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test('field radar tracks shots, sweeps on a streak and clears on replay', async ({ page }) => {
  const session = await boot(page, '?auto=1');
  const contacts = await page.evaluate(() => {
    window.__harness.freezeAI();
    const { director, playerTarget, hud, match } = window.__game;
    const enemies = director.characters;
    const first = enemies[0];
    director.onAgentFire(first.id, first.position);
    const pinged = hud.radar.contacts.has(first.id);
    first.kill({ source: playerTarget });
    const cleared = !hud.radar.contacts.has(first.id);
    enemies[1].kill({ source: playerTarget });
    const before = hud.radar.reconUntil;
    enemies[2].kill({ source: playerTarget });
    return { pinged, cleared, before, duration: hud.radar.reconUntil - match.elapsed };
  });
  expect(contacts).toEqual({ pinged: true, cleared: true, before: 0, duration: 12 });
  await expect(page.locator('#radar')).toContainText('RECON');
  expect(await page.evaluate(() => window.__game.hud.radar.contacts.size)).toBe(3);

  const board = page.locator('#scoreboard');
  await page.keyboard.down('Tab');
  await expect(board).toBeVisible();
  await expect(board).toContainText('Best streak 3');
  await expect(board.locator('#board-again')).toHaveCount(0);
  await page.keyboard.up('Tab');
  await expect(board).toBeHidden();
  await page.evaluate(() => { window.__game.match.update(13); });
  await expect(page.locator('#radar')).not.toContainText('RECON');
  expect(await page.evaluate(() => window.__game.hud.radar.contacts.size)).toBe(0);

  await page.evaluate(() => {
    window.__harness.freezeAI(false);
    const { match, hud } = window.__game;
    hud.radar.recon(match.elapsed);
    match.scores.B = match.scores.A;
    match.update(match.timeLeft);
  });
  await expect(board).toContainText('Draw');
  await page.locator('#board-again').click();
  await expect(board).toBeHidden();
  expect(await page.evaluate(() => window.__game.hud.radar.reconUntil)).toBe(0);
  session.assertClean();
});

test('field reload cancels before release and locks until the magazine seats', async ({ page }) => {
  const session = await boot(page, '?auto=1');
  const result = await page.evaluate(async () => {
    window.__harness.freezeAI();
    const { weapon, viewModel, time, combat } = window.__game;
    weapon.ammo = 5;
    weapon.startReload();
    weapon.setTrigger(true);
    weapon.update(1/120, time);
    weapon.setTrigger(false);
    const interrupted = [weapon.ammo, weapon.reloading, viewModel.busy, combat._magBodies.length];

    weapon.startReload();
    weapon.update(weapon.spec.reloadTactical * 0.32, time);
    weapon.setTrigger(true);
    weapon.update(1/120, time);
    weapon.setTrigger(false);
    const locked = [weapon.ammo, weapon.reloading, combat._magBodies.length];
    // Sample the first rendered frame after release. A round trip to the
    // test runner can take longer than the gap between magazines.
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { interrupted, locked, magazineVisible: viewModel.magazine.visible };
  });
  expect(result.interrupted).toEqual([4, false, false, 0]);
  expect(result.locked).toEqual([4, true, 1]);
  expect(result.magazineVisible).toBe(false);
  await page.waitForFunction(() => !window.__game.weapon.reloading && window.__game.viewModel.magazine.visible);
  expect(await page.evaluate(() => {
    const { weapon, viewModel } = window.__game;
    return [weapon.ammo, weapon.reserve, weapon.totalShots, viewModel.magazine.position.length()];
  })).toEqual([30, 184, 1, 0]);
  session.assertClean();
});

test('field results count the final hit, including opposing headshots', async ({ page }) => {
  const session = await boot(page, '?auto=1');
  await page.evaluate(() => {
    const { match, player, playerTarget, director } = window.__game;
    const shooter = director.characters[0];
    player.spawnProtect = 0;
    match.scoreLimit = 1;
    director.onAgentFire(shooter.id, shooter.position);
    director.onAgentFire(shooter.id, shooter.position);
    playerTarget.applyDamage(150, { source: shooter, zone: 'head', point: player.eye });
  });
  const winner = page.locator('#scoreboard .team-b').first();
  await expect(winner.locator('td').nth(4)).toHaveText('1');
  await expect(winner.locator('td').last()).toHaveText('50%');
  session.assertClean();
});

test('field radar can be hidden before deployment', async ({ page }) => {
  const session = await boot(page);
  await page.locator('.loadout .options').click();
  await page.getByRole('switch', { name: 'Show radar' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.locator('.loadout .deploy').click();
  session.assertClean();
  await expect(page.locator('#hud')).toHaveClass(/visible/);
  await expect(page.locator('#radar')).toBeHidden();
  session.assertClean();
});
