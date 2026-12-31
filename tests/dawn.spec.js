import { test, expect } from '@playwright/test';
import { Vector3 } from 'three';
import { boot } from './helpers.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { LAYER, LAYER_COUNT, COMMON_COUNT, SMALL_COUNT, propSlices } from '../src/world/SurfaceLayout.js';

test('each prop channel maps to one unique physical slice with no holes', () => {
  const common = [], small = [];
  expect(propSlices.length).toBe(LAYER_COUNT - LAYER.SHOTGUN - 1);
  for (const slice of propSlices) {
    if (slice < 0) small.push(-1 - slice, -slice);
    else common.push(slice);
  }
  expect(common).toEqual(Array.from({ length: COMMON_COUNT - LAYER.PISTOL }, (_, i) => LAYER.PISTOL + i));
  expect(small.sort((a, b) => a - b)).toEqual(Array.from({ length: SMALL_COUNT * 2 }, (_, i) => i));
  for (const layer of [LAYER.TRUNK, LAYER.PICKUP, LAYER.OLIVE, LAYER.BUSH, LAYER.GRASS]) {
    expect(propSlices[layer - LAYER.SHOTGUN - 1]).toBeGreaterThanOrEqual(0);
  }
});

function pose(stamp, p, v = [0, 0, 0]) {
  return { stamp, p, v, yaw: 0, pitch: 0, lean: 0, reload: -1, grounded: true };
}

test('delayed first pose follows the validated spawn route without exposing invented rewind times', () => {
  const b = new MotionBuffer();
  const spawn = new Vector3();
  b.clear(spawn);
  spawn.set(10, 0, 0);
  expect(b.push(pose(4, [1, 0, 1]), 10, [new Vector3(1, 0, 0)])).toBe(true);
  expect(b.push(pose(3.99, [0, 0, 0]), 10.01)).toBe(false);
  const last = new Vector3();
  for (let i = 0; i < 20; i++) {
    const { position, sourceStamp } = b.sample(1 / 120);
    expect(position.distanceTo(last)).toBeLessThan(.144);
    if (position.x < 1) expect(position.z).toBe(0);
    if (position.z < 1) expect(sourceStamp).toBe(-1);
    last.copy(position);
  }
  expect(last.toArray()).toEqual([1, 0, 1]);
  expect(b.sourceStamp).toBe(4);
  b.clear();
  b.push(pose(5, [5, 0, 0]), 11);
  expect(b.sample(0).sourceStamp).toBe(5);
});

test('remote turn velocities cannot curve outside the checked path through cover', () => {
  const b = new MotionBuffer();
  b.push(pose(1, [0, 0, 0], [8, 0, 0]), 0);
  b.push(pose(1.05, [.2, 0, .2], [0, 0, 8]), .05);
  let previous = 0;
  for (let i = 0; i < 8; i++) {
    const { x, z } = b.sample(1 / 120).position;
    expect(x).toBeCloseTo(z, 8);
    expect(x).toBeGreaterThanOrEqual(previous);
    previous = x;
  }
  expect(previous).toBe(.2);
});

test('trigger intent lifts the receiver before sprint-to-fire even while momentum persists', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3&dynres=0');
  const rows = await page.evaluate(() => {
    const g = window.__game;
    g.loop.stop();
    const vm = g.viewModel, player = g.player;
    Object.defineProperty(player, 'sprintNorm', { get: () => 1 });
    player.adsBlend = player.stanceBlend = 0;
    player.wantsAds = false;
    player.timeSinceFire = 99;
    const ctx = {
      player, camera: g.vmCamera, weapon: g.weapon,
      lookDelta: { x: 0, y: 0 }, wallProximity: 0, grenade: g.grenades
    };
    return [30, 60, 120].map(hz => {
      vm.resetMotion();
      player.wantsFire = false;
      for (let i = 0; i < hz; i++) vm.update(1 / hz, ctx);
      const yaw = () => Math.abs(vm.rotSpring.value.y - .055) * 180 / Math.PI;
      const carry = yaw();
      player.wantsFire = true;
      for (let i = 0; i < hz / 15; i++) vm.update(1 / hz, ctx);
      const lift = yaw();
      for (let i = 0; i < hz / 5; i++) vm.update(1 / hz, ctx);
      return { hz, carry, lift, settled: yaw() };
    });
  });
  for (const { carry, lift, settled } of rows) {
    expect(carry).toBeGreaterThan(30);
    expect(lift).toBeLessThan(3);
    expect(settled).toBeLessThan(.1);
  }
  session.assertClean();
});

test('fine aim at rest uses fresher poses without borrowing time from a subsequent strafe', () => {
  function replay(turn) {
    const b = new MotionBuffer();
    let age = 0;
    for (let i = 1; i <= 240; i++) {
      const t = i / 60;
      if (i % 13) b.push({ ...pose(t, [0, 0, 0]), yaw: turn * i }, t + .013 * Math.sin(i * .9));
      for (let j = 0; j < 2; j++) {
        b.sample(1 / 120);
        age += b.latest - b.sourceStamp;
      }
    }
    const reserve = b.delay;
    let previous = 0, stamp = b.sourceStamp;
    for (let i = 1; i <= 30; i++) {
      const t = 4 + i / 60;
      b.push(pose(t, [i / 10, 0, 0], [6, 0, 0]), t);
      for (let j = 0; j < 2; j++) {
        const { position, sourceStamp } = b.sample(1 / 120);
        expect(sourceStamp).toBeGreaterThanOrEqual(stamp);
        expect(sourceStamp).toBeLessThanOrEqual(t);
        expect(position.x - previous).toBeLessThan(.08);
        previous = position.x;
        stamp = sourceStamp;
      }
    }
    return { age, reserve };
  }
  const fine = replay(.01), fast = replay(.05);
  expect(fine.age).toBeLessThan(fast.age * .85);
  expect(fine.reserve).toBe(fast.reserve);
});

test('loading warms reusable match assets without starting the audio device or spawning a live squad', async ({ page }) => {
  const session = await boot(page, '?quality=3&dynres=0');
  const result = await page.evaluate(async () => {
    const g = window.__game;
    const { audio, director, graph } = g;
    const device = !!audio.ctx;
    const buffers = audio.bufferCount;
    const pending = audio.prepare();
    const shared = pending === audio.prepare();
    const impulses = await pending;
    const sky = graph.sky;
    const before = director.characters.length;
    g.startMatch();
    await pending;
    return {
      device, shared, before, prepared: buffers > 20 && buffers === audio.bufferCount,
      reverb: audio.reverbFar.buffer === impulses.far && audio.reverbNear.buffer === impulses.near,
      staged: director.characters.length > 0 && director.characters.every(c => g.stagedModels.has(c.models)),
      hidden: !director.characters.includes(g.warmActor),
      horizon: sky.ridgesReady && sky.ridges.height === 1 && sky.ridges.width <= 4096
    };
  });
  expect(result).toEqual({
    device: false, shared: true, before: 0, prepared: true, reverb: true, staged: true, hidden: true, horizon: true
  });
  session.assertClean();
});
