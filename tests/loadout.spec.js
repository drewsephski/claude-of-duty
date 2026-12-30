import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test('keyboard-only tower round has cover, accurate scoring and a clean return to street play', async ({ page }) => {
  const session = await boot(page);
  await page.keyboard.press('Digit4');
  await page.keyboard.press('m');
  await page.keyboard.press('i');
  await page.keyboard.press('i');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__game.match.elapsed > 0.1);
  const opening = await page.evaluate(() => {
    const g = window.__game;
    g.player.spawnProtect = 1e6;
    return [g.input.keyboardActive, g.input.locked, g.player.position.y, g.weapon.spec.id,
      g.director.agents.length, g.match.scoreLimit, g.match.timeLimit];
  });
  expect(opening).toEqual([true, false, expect.any(Number), 'sniper', 3, 12, 300]);
  expect(opening[2]).toBeGreaterThan(15);
  await page.keyboard.down('c');
  await page.waitForFunction(() => window.__game.player.crouched);
  await page.evaluate(() => window.__harness.wait(0.8));
  expect(await page.evaluate(() => {
    const g = window.__game;
    return g.director.characters.every(c => g.world.bvh.occluded(g.player.eye, c.rig.joints[0]));
  })).toBe(true);
  await page.keyboard.up('c');
  await page.waitForFunction(() => !window.__game.player.crouched);
  await page.keyboard.press('z');
  await expect(page.locator('#scope')).toBeVisible();
  await page.evaluate(async () => {
    const g = window.__game;
    const a = g.director.agents[0];
    a.coverTime = 0;
    a.tracking = 0;
    await window.__harness.wait(0.55);
    const head = a.character.rig.joints[0];
    window.__harness.aimAt(head.x, head.y, head.z);
  });
  await page.keyboard.press('x');
  await page.waitForFunction(() => window.__game.weapon.ammo === 4);
  expect(await page.evaluate(() => {
    const g = window.__game;
    const me = g.match.localPlayer();
    return [g.match.scores.A, me.kills, me.shots, me.hits, g.director.agents[0].alive];
  })).toEqual([1, 1, 1, 1, false]);
  await page.waitForFunction(() => window.__game.director.characters[0].bledOut);
  expect(await page.evaluate(() => window.__game.director.characters[0].material.uniforms.uWound.value.w)).toBeGreaterThanOrEqual(0);
  const yaw = await page.evaluate(() => {
    const g = window.__game;
    // A tap can begin and end between two simulation steps.
    const before = g.player.yaw;
    g.input.inject({ key: 'ArrowLeft', down: true });
    g.input.inject({ key: 'ArrowLeft', down: false });
    g._fixedUpdate(1 / 120);
    return [before, g.player.yaw];
  });
  expect(yaw[1]).toBeGreaterThan(yaw[0]);
  await page.keyboard.down('ArrowRight');
  await page.evaluate(() => window.__harness.wait(0.23));
  await page.keyboard.up('ArrowRight');
  expect(await page.evaluate(() => window.__game.player.yaw)).toBeLessThan(yaw[1]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('q');
  await page.keyboard.press('m'); // towers to duel
  await page.keyboard.press('m'); // duel to street
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => {
    const g = window.__game;
    return [g.weapon.spec.id, g.match.scoreLimit, g.director.agents.length,
      g.world.towers.mesh.visible, g.combat.bvh === g.world.streetBvh, g.director._respawnQueue.length];
  })).toEqual(['pistol', 30, 6, false, true, 0]);
  session.assertClean();
});

test('trackpad shortcuts fire all weapons, mouse retains its normal bindings', async ({ page }) => {
  const session = await boot(page);
  await page.keyboard.press('i');
  for (const [index, id, capacity, pellets] of [
    [1, 'carbine', 30, 1], [2, 'sniper', 5, 1], [3, 'smg', 36, 1],
    [4, 'pistol', 20, 1], [5, 'shotgun', 8, 9]
  ]) {
    await page.keyboard.press('Digit' + index);
    await page.keyboard.press('Enter');
    const result = await page.evaluate(() => {
      const g = window.__game;
      const before = g.combat.shotsFired;
      g.input.inject({ key: 'KeyX', down: true });
      g._fixedUpdate(1 / 120);
      g.input.inject({ key: 'KeyX', down: false });
      return [g.weapon.spec.id, g.viewModel.primary, g.weapon.ammo, g.combat.shotsFired - before, g.match.localPlayer().shots];
    });
    expect(result).toEqual([id, id, capacity - 1, pellets, 1]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('q');
  }
  await page.locator('[data-device="mouse"]').click();
  await page.locator('.deploy').click();
  await page.keyboard.press('x');
  await page.keyboard.press('z');
  await page.evaluate(() => window.__harness.wait(0.25));
  expect(await page.evaluate(() => {
    const g = window.__game;
    return [g.weapon.ammo, g.player.wantsAds, g.input.keyboardActive];
  })).toEqual([8, false, false]);
  session.assertClean();
});

test('right mouse holds the scope in every input mode, including with a custom aim key', async ({ page }) => {
  const session = await boot(page);
  const scope = page.locator('#scope');
  await page.keyboard.press('m');
  for (const mode of ['keyboard', 'trackpad', 'mouse']) {
    await page.locator('[data-device="' + mode + '"]').click();
    if (mode === 'mouse') await page.evaluate(() => { window.__settings.data.keybinds.aim = 'KeyY'; });
    await page.locator('.deploy').click();
    await page.evaluate(() => { window.__game.player.spawnProtect = 100; });
    await page.mouse.move(640, 360);
    await page.mouse.down({ button: 'right' });
    await expect(scope).toBeVisible();
    if (mode === 'keyboard') {
      const yaw = await page.evaluate(() => window.__game.player.yaw);
      await page.mouse.move(670, 360);
      await page.waitForFunction(before => window.__game.player.yaw !== before, yaw);
      await page.mouse.click(670, 360);
      await page.waitForFunction(() => window.__game.weapon.ammo === 4);
      await expect(scope).toBeVisible();
    }
    await page.mouse.up({ button: 'right' });
    await expect(scope).toBeHidden();
    if (mode === 'trackpad') {
      await page.keyboard.press('z');
      await expect(scope).toBeVisible();
      await page.mouse.click(640, 360, { button: 'right' });
      await expect(scope).toBeHidden();
    }
    await page.keyboard.press('Escape');
    await page.locator('#scene').dispatchEvent('mousedown', { button: 2 });
    expect(await page.evaluate(() => window.__game.input.action('aim'))).toBe(false);
    await page.keyboard.press('q');
  }
  session.assertClean();
});

test('Mac Command holds the scope on both laptop inputs and leaves mouse aim alone', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }));
  const session = await boot(page);
  const scope = page.locator('#scope');
  await page.keyboard.press('m');
  for (const [mode, command] of [['keyboard', 'MetaLeft'], ['trackpad', 'MetaRight']]) {
    await page.locator('[data-device="' + mode + '"]').click();
    await expect(page.locator('.guide')).toContainText('⌘Hold aim');
    await page.locator('.deploy').click();
    await page.evaluate(() => { window.__game.player.spawnProtect = 100; });
    await page.keyboard.down(command);
    await expect(scope).toBeVisible();
    await page.keyboard.press('x');
    await page.waitForFunction(() => window.__game.weapon.ammo === 4);
    await page.waitForFunction(() => window.__game.weapon.fireTimer <= 0);
    await page.keyboard.press('x');
    await page.waitForFunction(() => window.__game.weapon.ammo === 3);
    await expect(scope).toBeVisible();
    await page.keyboard.up(command);
    await expect(scope).toBeHidden();
    await page.keyboard.press('z');
    await expect(scope).toBeVisible();
    await page.keyboard.down(command);
    await page.keyboard.up(command);
    await expect(scope).toBeHidden();
    await page.keyboard.press('Escape');
    await page.keyboard.press('q');
  }
  await page.locator('[data-device="mouse"]').click();
  await expect(page.locator('.guide')).not.toContainText('⌘');
  await page.locator('.deploy').click();
  await page.keyboard.down('MetaLeft');
  await page.evaluate(() => window.__harness.wait(0.4));
  await expect(scope).toBeHidden();
  await page.keyboard.up('MetaLeft');
  session.assertClean();
});

test('Mac scoped crouch works with quick taps and missing C releases', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }));
  const session = await boot(page);
  const scope = page.locator('#scope');
  await page.keyboard.press('m');
  for (const [mode, command] of [['keyboard', 'MetaLeft'], ['trackpad', 'MetaRight']]) {
    await page.locator('[data-device="' + mode + '"]').click();
    await page.locator('.deploy').click();
    await page.evaluate(() => { window.__game.player.spawnProtect = 100; });
    await page.keyboard.down(command);
    await expect(scope).toBeVisible();
    await page.keyboard.press('c');
    await page.waitForFunction(() => window.__game.player.stanceBlend > 0.99);
    expect(await page.evaluate(() => {
      const g = window.__game;
      const head = g.playerTarget.hitboxes[0];
      const top = head.b.clone();
      top.y += head.radius;
      return g.director.characters.every(c => g.world.bvh.occluded(c.rig.joints[0], top)
        && g.world.bvh.occluded(c.rig.joints[0], g.player.eye));
    })).toBe(true);
    await expect(scope).toBeVisible();
    await page.keyboard.press('c');
    await page.waitForFunction(() => window.__game.player.stanceBlend < 0.01);
    // Some Mac browsers send keydown only until Command is released.
    const pressC = (repeat = false) => page.evaluate(repeat => {
      const event = new KeyboardEvent('keydown', { code: 'KeyC', key: 'c', metaKey: true, cancelable: true, repeat });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }, repeat);
    // Headless trackpad mode skips pointer lock, so only keyboard mode
    // captures browser shortcuts in this test.
    expect(await pressC()).toBe(mode === 'keyboard');
    await pressC(true);
    await page.waitForFunction(() => window.__game.player.crouched);
    await pressC();
    await page.waitForFunction(() => !window.__game.player.crouched);
    await expect(scope).toBeVisible();
    await pressC();
    await page.waitForFunction(() => window.__game.player.crouched);
    await page.keyboard.up(command);
    await expect(scope).toBeHidden();
    await page.waitForFunction(() => !window.__game.player.crouched);
    await page.keyboard.press('z');
    await expect(scope).toBeVisible();
    await page.keyboard.down('c');
    await page.waitForFunction(() => window.__game.player.crouched);
    await page.keyboard.up('c');
    await page.waitForFunction(() => !window.__game.player.crouched);
    await expect(scope).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('q');
  }
  session.assertClean();
});
