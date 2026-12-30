import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test('street reinforcements arrive out of sight and away from the player', async ({ page }) => {
  const run = await boot(page, '?auto=1');
  const result = await page.evaluate(() => {
    const { director, world, player } = window.__game;
    const eye = player.eye.clone();
    let placed = 0, exposed = 0, closest = Infinity;
    for (let i = 0; i < 30; i++) {
      const agent = director.agents[i % director.agents.length];
      if (!director.respawn(agent)) continue;
      placed++;
      closest = Math.min(closest, player.position.distanceTo(agent.position));
      agent.character.getEyePosition(eye);
      if (!world.bvh.occluded(player.eye, eye)) exposed++;
    }
    return { placed, exposed, closest };
  });
  expect(result.placed).toBeGreaterThan(20);
  expect(result.exposed).toBe(0);
  expect(result.closest).toBeGreaterThanOrEqual(22);
  run.assertClean();
});

test('enemy labels follow the visible subject and clear immediately behind cover', async ({ page }) => {
  const run = await boot(page, '?auto=1');
  const result = await page.evaluate(() => {
    const { camera, hud, director } = window.__game;
    const subject = director.characters[0];
    const forward = camera.getWorldDirection(camera.position.clone());
    const actor = {
      alive: true, mesh: subject.mesh, name: 'RIVAL',
      getEyePosition: target => target.copy(camera.position).addScaledVector(forward, 15)
    };
    const visible = () => hud.el.querySelector('.hostile:not([hidden])');
    const draw = blocked => hud.markers.update([actor], camera, { occluded: () => blocked }, false);
    draw(false);
    const label = visible()?.textContent;
    draw(true);
    const blocked = !!visible();
    actor.alive = false;
    draw(false);
    return { label, blocked, dead: !!visible() };
  });
  expect(result).toEqual({ label: 'RIVAL  ·  15 m', blocked: false, dead: false });
  run.assertClean();
});
