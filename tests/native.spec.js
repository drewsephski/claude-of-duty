import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test.use({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 });

test('native uses physical pixels at boot, on resize and after a quality change', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3&dynres=0');
  const size = () => page.evaluate(() => {
    const { canvas, graph, renderer } = window.__game;
    const gl = renderer.getContext();
    const viewport = gl.getParameter(gl.VIEWPORT);
    return [canvas.width, canvas.height, graph.renderWidth, graph.renderHeight, ...viewport];
  });
  expect(await size()).toEqual([1440, 900, 1440, 900, 0, 0, 1440, 900]);
  await page.setViewportSize({ width: 800, height: 500 });
  await expect.poll(size).toEqual([1600, 1000, 1600, 1000, 0, 0, 1600, 1000]);
  await page.evaluate(() => window.__harness.setQuality('low'));
  await expect.poll(size).toEqual([800, 500, 576, 360, 0, 0, 800, 500]);
  await page.evaluate(() => window.__harness.setQuality('high'));
  await expect.poll(size).toEqual([1600, 1000, 1600, 1000, 0, 0, 1600, 1000]);
  session.assertClean();
});

test('shotgun pump and supporting hand travel together and return to battery', async ({ page }) => {
  const session = await boot(page);
  await page.keyboard.press('i');
  await page.keyboard.press('Digit5');
  await page.keyboard.press('Enter');
  const result = await page.evaluate(() => {
    const g = window.__game;
    const vm = g.viewModel;
    const start = g.combat._casingBodies.length;
    const casings = [];
    const tick = dt => {
      g.weapon.update(dt, g.time);
      casings.push(g.combat._casingBodies.length - start);
      vm.update(dt, {
        camera: g.vmCamera, player: g.player, weapon: g.weapon,
        lookDelta: { x: 0, y: 0 }, wallProximity: 0, grenade: g.grenades
      });
      return [vm.bolt.position.z, vm.supportHand.position.z, vm.magazine.visible];
    };
    g.weapon.fire(g.time);
    const travel = [tick(.04), tick(.17), tick(.2)];
    vm.equip('pistol');
    return { travel, casings, actionVisible: vm.bolt.visible || vm.chargingHandle.visible };
  });
  expect(result.travel).toEqual([[0, 0, false], [.093, .093, false], [0, 0, false]]);
  expect(result.casings).toEqual([0, 1, 1]);
  expect(result.actionVisible).toBe(false);
  session.assertClean();
});
