import { test, expect } from '@playwright/test';
import { Scene, Vector3 } from 'three';
import { buildDuel } from '../src/world/Duel.js';
import { MapGenerator } from '../src/world/MapGenerator.js';
import { SeededRandom } from '../src/core/SeededRandom.js';
import { boot } from './helpers.js';

test('duel confines both players, respawns the rival, ends at seven and restores street rules', async ({ page }) => {
  const session = await boot(page);
  await page.locator('[data-mode="2"]').click();
  await page.locator('.deploy').click();
  expect(await page.evaluate(() => {
    const g = window.__game;
    const rival = g.director.characters[0];
    const gate = g.player.position.clone().set(0, 1.5, 11);
    const blocked = g.world.bvh.occluded(gate, gate.clone().setZ(15));
    return [g.state, g.director.agents.length, g.match.scoreLimit, g.match.timeLimit, blocked,
      g.director.nav === g.world.duel.nav, g.hud.radar.nav === g.nav,
      g.player.position.distanceTo(rival.position) > 15];
  })).toEqual(['playing', 1, 7, 300, true, true, true, true]);
  expect(await page.evaluate(() => {
    const g = window.__game, bot = g.director.characters[0];
    for (let i = 1; i <= 7; i++) {
      bot.kill({ source: g.playerTarget });
      if (g.match.scores.A !== i || bot.alive) return 'score';
      if (i === 7) break;
      for (let tick = 0; tick < 365; tick++) g.director.update(1 / 120);
      const { x, z } = bot.position;
      if (!bot.alive || !g.nav.isWalkableAt(x, z) || Math.abs(x) > 10 || z <= -26 || z >= 13 ||
          bot.position.distanceTo(g.player.position) < 12) return 'spawn';
    }
    return g.state;
  })).toBe('ended');
  await page.locator('#board-again').click();
  expect(await page.evaluate(() => {
    const g = window.__game;
    return [g.match.scores.A, g.director.agents.length, g.director._respawnQueue.length];
  })).toEqual([0, 1, 0]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('q');
  await page.locator('[data-mode="0"]').click();
  await page.locator('.deploy').click();
  expect(await page.evaluate(() => {
    const g = window.__game;
    return [g.world.duel.mesh.visible, g.player.controller.bvh === g.world.streetBvh,
      g.nav === g.streetNav, g.match.scoreLimit, g.director.agents.length,
      g.director.agents.every(a => a.skill >= .11 && a.skill <= .22)];
  })).toEqual([false, true, true, 30, 6, true]);
  session.assertClean();
});

test('opening duel spawns have cover and a connected route', () => {
  const { soup } = new MapGenerator().generate();
  const arena = buildDuel({ soup, scene: new Scene(), meshes: [] });
  const rng = new SeededRandom(71);
  const eye = new Vector3(), target = new Vector3();
  for (let i = 0; i < 64; i++) {
    const bot = arena.spawn(rng, null);
    eye.copy(bot).y += 1.55;
    const player = arena.spawn(rng, { alive: true, position: bot, getEyePosition: v => v.copy(eye) });
    target.copy(player).y += 1.55;
    expect(player.distanceTo(bot)).toBeGreaterThan(14);
    expect(arena.bvh.occluded(eye, target)).toBe(true);
    expect(arena.nav.findPath(bot.x, bot.z, player.x, player.z)).not.toBeNull();
  }
});
