import { test, expect } from '@playwright/test';
import { Vector3 } from 'three';
import { NavGrid } from '../src/ai/NavGrid.js';
import { boot } from './helpers.js';

test('shortcuts and direct strafes cannot cut a blocked diagonal', () => {
  const nav = new NavGrid(null, { min: new Vector3(), max: new Vector3(4, 0, 4) });
  nav.walkable.fill(1);
  nav.clearance.fill(1);
  const a = new Vector3(.3, 0, .3), b = new Vector3(1, 0, 1);
  expect(nav.canWalkDirect(a, b)).toBe(true);
  nav.walkable[1] = 0;
  expect(nav.canWalkDirect(a, b)).toBe(false);
  expect(nav.canWalkDirect(b, a)).toBe(false);
  expect(nav.canWalkDirect(a, new Vector3(12, 0, -2))).toBe(false);
});

test('a tap during a flick uses only pre-click motion, with ADS, crouch and strafe held', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3');
  const result = await page.evaluate(() => {
    const g = window.__game;
    const { player, weapon, input, camera, loop } = g;
    loop.stop();
    const dt = 1 / 120;
    player.spawnProtect = 100;
    g._render(dt, 1);
    const view = camera.getWorldDirection(camera.position.clone());
    const start = Math.atan2(-view.x, -view.z);
    const shots = [];
    weapon.currentSpread = () => 0;
    weapon.onRound = (_, d) => { shots.push(Math.atan2(-d.x, -d.z)); };
    input.inject({ button: 2, down: true });
    input.inject({ key: 'KeyC', down: true });
    input.inject({ key: 'KeyD', down: true });
    input.inject({ look: { x: 50 } });
    input.inject({ button: 0, down: true });
    const flick = input.fireLook.x;
    const expected = start - flick * player.lookScale;
    input.inject({ button: 0, down: false });
    input.inject({ look: { x: 100 } });
    g._fixedUpdate(dt);
    const yaw = player.yaw;
    const end = yaw - 3 * flick * player.lookScale;
    g._render(dt, 1);
    g._render(dt, 1);
    const after = player.yaw;
    for (let i = 0; i < 24; i++) g._fixedUpdate(dt);
    return { expected, shots, after, end, ads: player.wantsAds, crouched: player.crouched };
  });
  expect(result.shots).toHaveLength(1);
  expect(Math.sin(result.shots[0] - result.expected)).toBeCloseTo(0, 6);
  expect(result.after).toBeCloseTo(result.end, 6);
  expect(result.ads && result.crouched).toBe(true);
  session.assertClean();
});

test('substep preparation, sprint taps, bot corners and cached-page restoration', async ({ page }) => {
  const session = await boot(page, '?auto=1');
  const result = await page.evaluate(() => {
    const g = window.__game;
    const { loop, input, player, weapon } = g;
    loop.stop();
    loop.accumulator = 0;
    loop.running = true;
    loop._last = 100;
    loop._tick(127);
    loop.stop();
    const cpu = g.frameStats.cpu;
    const bot = g.director.agents[0];
    const p = bot.controller.position;
    bot.path = [p.clone(), p.clone().setX(p.x + 3)];
    bot.pathIndex = 0;
    bot._desiredMove.set(0, 0, 0);
    bot._separation.set(0, 0, 0);
    bot.controller.velocity.set(0, 0, 0);
    bot.controller.move = () => {};
    bot._move(1 / 120);
    const forward = bot.controller.velocity.x;
    player.sprinting = true;
    input.inject({ button: 0, down: true });
    input.inject({ button: 0, down: false });
    const rounds = weapon.ammo;
    for (let i = 0; i < 5; i++) g._fixedUpdate(1 / 120);
    const immediate = rounds - weapon.ammo;
    for (let i = 0; i < 24; i++) g._fixedUpdate(1 / 120);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    return { cpu, steps: loop.steps, sim: loop.simulationMs, immediate, forward,
      fired: rounds - weapon.ammo, state: g.state, lost: g.renderer.getContext().isContextLost() };
  });
  expect(result.steps).toBe(3);
  expect(result.cpu).toBeGreaterThanOrEqual(result.sim);
  expect(result.forward).toBeGreaterThan(0);
  expect(result.immediate).toBe(0);
  expect(result.fired).toBe(1);
  expect(result.state).toBe('paused');
  expect(result.lost).toBe(false);
  session.assertClean();
});

test('competitive mode restores custom settings and graphics loss offers recovery', async ({ page }) => {
  const session = await boot(page, '?quality=2&grain=0.6&dynres=1');
  await page.evaluate(() => window.__game.menu.toggleSettings(true));
  const preset = page.getByRole('switch', { name: 'Competitive' });
  const quality = () => page.evaluate(() => {
    const { graph, quality } = window.__game;
    return [quality.level, quality.bloom, graph.renderScale, graph.compositePass.uniforms.uGrain.value];
  });
  const initial = await quality();
  await preset.click();
  expect(await quality()).toEqual([3, false, 1, 0]);
  await expect(page.getByRole('switch', { name: 'Dynamic resolution' })).toHaveCount(0);
  await preset.click();
  expect(await quality()).toEqual(initial);
  await expect(page.getByRole('switch', { name: 'Dynamic resolution' })).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(() => {
    const g = window.__game;
    g.menu.toggleSettings(false);
    g.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  });
  await expect(page.getByRole('button', { name: 'Reload game' })).toBeFocused();
  session.assertClean();
});

test('camera cuts and zero-step frames keep the pending ray, with bounded hip sway and no residual on spawn', async ({ page }) => {
  const session = await boot(page, '?auto=1');
  const result = await page.evaluate(() => {
    const g = window.__game;
    const h = window.__harness;
    const { weapon, viewModel, player, input, camera, loop } = g;
    loop.stop();
    g._render(1/60, 1);
    const point = player.eye.clone();
    point.z -= 20;
    h.aimAt(point.x, point.y, point.z);
    const cut = camera.getWorldDirection(point).z;
    weapon.currentSpread = () => 0;
    let shot;
    weapon.onRound = (_, dir) => { shot = Math.atan2(-dir.x, -dir.z); };
    h.look(20, 0);
    h.fire(true);
    h.fire(false);
    h.look(50, 0);
    // rAF rendered without a simulation step. The click is still pending.
    g._render(1 / 240, 1);
    const turn = viewModel.turnRate.x;
    const view = camera.getWorldDirection(point);
    const expected = Math.atan2(-view.x, -view.z) + 50 * .0022 * window.__settings.data.sensitivity;
    g._fixedUpdate(1/120);
    const target = viewModel.swaySpring.target.x;
    const before = g.hud.damageArrows.length;
    g.hud.showDamageDirection(.04, 0);
    g.hud.showDamageDirection(-.04, 0);
    const arrows = g.hud.damageArrows.length - before;
    g._respawnPlayer();
    return { cut, turn, shot, expected, target, arrows, after: viewModel.turnRate.x };
  });
  expect(result.cut).toBeCloseTo(-1);
  expect(result.shot).toBeCloseTo(result.expected, 5);
  expect(result.turn).toBeGreaterThan(.2);
  expect(result.target).toBeLessThan(0);
  expect(result.target).toBeGreaterThanOrEqual(-.024);
  expect(result.arrows).toBe(1);
  expect(result.after).toBe(0);
  session.assertClean();
});

test('a flick survives a cooldown tick and is consumed once by the shot or view', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3');
  const result = await page.evaluate(() => {
    const g = window.__game;
    const { loop, input, player, weapon, camera } = g;
    loop.stop();
    player.spawnProtect = 100;
    const dt = 1 / 120;
    const direction = camera.position.clone();
    const yaw = d => Math.atan2(-d.x, -d.z);
    const shots = [], targets = [];
    weapon.currentSpread = () => 0;
    weapon.onRound = (_, d) => { shots.push(yaw(d)); };
    for (const present of [false, true]) {
      g._render(dt, 1);
      weapon.fireTimer = dt * 1.5;
      input.inject({ look: { x: 60 } });
      input.inject({ button: 0, down: true });
      const press = yaw(camera.getWorldDirection(direction)) - input.fireLook.x * player.lookScale;
      input.inject({ button: 0, down: false });
      g._fixedUpdate(dt);
      if (present) g._render(dt, 1);
      targets.push(present ? yaw(camera.getWorldDirection(direction)) : press);
      g._fixedUpdate(dt);
    }
    return { shots, targets, remaining: weapon.lookX };
  });
  expect(result.shots).toHaveLength(2);
  result.shots.forEach((shot, i) => expect(Math.sin(shot - result.targets[i])).toBeCloseTo(0, 6));
  expect(result.remaining).toBe(0);
  session.assertClean();
});
