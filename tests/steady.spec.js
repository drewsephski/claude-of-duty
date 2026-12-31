import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';
import { GameLoop } from '../src/core/GameLoop.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { GeometryBuilder } from '../src/world/GeometryBuilder.js';

test('wall time includes suspension while physics stays bounded and timer ticks cannot repeat', () => {
  let ticks = 0, skipped = 0;
  const loop = new GameLoop({ update: () => ticks++, maxSubSteps: 5,
    skip: seconds => { skipped += seconds; }, render() {} });
  loop.running = true;
  expect(loop.service(20)).toBe(true);
  expect(loop._advance(16)).toBe(0);
  expect(loop._advance(2500)).toBe(5);
  expect(ticks).toBe(7);
  expect(loop.wallElapsed).toBeCloseTo(2.5);
  expect(loop.elapsed + skipped + loop.accumulator).toBeCloseTo(loop.wallElapsed, 8);
  expect(loop.discarded).toBe(skipped);
});

test('manual recoil compensation cannot bank a second downward correction', async ({ page }) => {
  const session = await boot(page, '?auto=1');
  const result = await page.evaluate(() => {
    const { player, loop } = window.__game;
    loop.stop();
    player.yaw = player.pitch = 0;
    player.viewRecoil.set(0, 0);
    player.addRecoil(.1, -.03, .75);
    player.look(-.03 / player.lookScale, .1 / player.lookScale);
    return [player.viewRecoil.length(), player.pitch, player.yaw];
  });
  for (const value of result) expect(value).toBeCloseTo(0);
  session.assertClean();
});

test('static packing retains fractional terrain, HDR tint and negative normal components', () => {
  const builder = new GeometryBuilder();
  builder._pushVertex(1, 2, 3, 0, -.6, .8, 30.125, -18, -1.375, [1.42,.4,1], .25);
  const { attributes: a } = builder.build(true);
  expect(a.aLayer.getX(0)).toBe(-1.375);
  expect(a.aFinish.getX(0) / 128).toBeCloseTo(1.42, 2);
  expect(a.aFinish.getZ(0)).toBe(128);
  expect(a.aFinish.getW(0) / 255).toBeCloseTo(.25, 2);
  expect(a.aFinish.array.byteLength).toBe(4);
  expect(a.normal.getY(0)).toBeCloseTo(-.6, 4);
  expect(a.uv.getX(0)).toBe(30.125);
});

test('recovery never labels a synthetic pose as a real rewind sample', () => {
  const motion = new MotionBuffer();
  const pose = stamp => ({ stamp, p: [8 * stamp, 0, 0], yaw: 0, pitch: 0, lean: 0, reload: -1 });
  motion.push(pose(1), 1);
  motion.sample(.8);
  let resumed = Infinity, last = 8;
  for (let i = 0; i < 180; i++) {
    const now = 1.8 + i / 120;
    if (!(i % 2)) motion.push(pose(now), now);
    const frame = motion.sample(1/120);
    expect(frame.position.x - last).toBeLessThan(.16);
    last = frame.position.x;
    if (frame.cursor < 1.8) expect(frame.sourceStamp).toBe(-1);
    else {
      expect(frame.position.x).toBeCloseTo(frame.sourceStamp * 8, 4);
      if (now - frame.sourceStamp < .21) resumed = Math.min(resumed, i / 120);
    }
  }
  expect(resumed).toBeLessThan(.6);
});

test('a frozen target cannot take a host hit, and a new anchor restores eligibility', async () => {
  const { OnlineDuel } = await import('../src/net/OnlineDuel.js');
  const { Vector3 } = await import('three');
  const duel = Object.create(OnlineDuel.prototype);
  const sent = [];
  Object.assign(duel, {
    host: true, rival: { alive: true }, game: { player: {}, match: { elapsed: 5 }, weapon: { totalShots: 1, spec: { id: 'rifle' } } },
    localLife: 1, viewLife: 1, viewStamp: 5 - 1/60,
    metrics: { rejected: {} }, motion: { latest: 5 }, poseArrival: performance.now()/1000 - .4,
    room: { send: packet => sent.push(packet) }, firedAt: new Float64Array(64), seen: 4.95, presented: {}
  });
  const fire = () => duel.fire(new Vector3(), new Vector3(0, 0, -1), 0);
  expect(fire()).toBeNull();
  expect(sent[0].seen).toBe(-1);
  expect(duel.metrics.rejected['stale-target']).toBe(1);
  duel.poseArrival = performance.now() / 1000;
  expect(fire()).toBe(duel.presented);
  expect(sent[1].seen).toBe(4.95);
  // A fresh target cannot make a previous-life camera eligible.
  duel.localLife++;
  expect(fire()).toBeNull();
  expect(sent[2].seen).toBe(-1);
  expect(duel.metrics.rejected['stale-view']).toBe(1);
});

test('reliable shots rewind real samples across asymmetric links but never invent a missing pose', async () => {
  const { HitHistory } = await import('../src/net/HitHistory.js');
  const { Vector3 } = await import('three');
  for (const [rtt, loss] of [[20,1], [50,2], [100,3], [150,5]]) {
    const a = new Vector3();
    const history = new HitHistory({ hitboxes: [{ a, b: a }] });
    const motion = new MotionBuffer(), stream = [], shots = [];
    let confirmed = 0, invalid = 0, reordered = 0, maxError = 0;
    // 60 Hz unreliable, jittered forward path with 800 ms black-out.
    for (let i = 0; i < 600; i++) {
      if ((i * 47 + 17) % 100 < loss || (i >= 180 && i < 228)) continue;
      const stamp = i/60;
      const jitter = i % 9 === 0 ? .027 : .004 * Math.sin(i * 1.7);
      stream.push({ stamp, at: stamp + .00035 * rtt + jitter });
    }
    stream.sort((x,y) => x.at - y.at);
    for (let tick = 0; tick < 1200; tick++) {
      const now = tick/120;
      a.x = 8 * now;
      history.record(now, 1);
      while (stream.length && stream[0].at <= now) {
        const { stamp, at } = stream.shift();
        if (!motion.push({ stamp, p: [stamp * 8,0,0], yaw: 0, pitch: 0, lean: 0, reload: -1 }, at)) reordered++;
      }
      const pose = motion.sample(1/120);
      if (pose && !(tick % 12)) shots.push({ at: now + .00065 * rtt, seen: pose.sourceStamp, x: pose.position.x });
      while (shots.length && shots[0].at <= now) {
        const { seen, x } = shots.shift();
        const result = history.at(seen, now, 1, rtt);
        if (!result) { invalid++; continue; }
        confirmed++;
        maxError = Math.max(maxError, Math.abs(result.hitboxes[0].a.x - x));
      }
    }
    expect(reordered).toBeGreaterThan(40);
    expect(confirmed).toBeGreaterThan(60);
    expect(invalid).toBeGreaterThanOrEqual(8);
    expect(maxError).toBeLessThan(.00001);
  }
});


test('queued movement cannot refresh stale hitboxes or block the current anchor', async () => {
  const { OnlineDuel } = await import('../src/net/OnlineDuel.js');
  const motion = new MotionBuffer();
  const pose = stamp => ({ stamp, p: [0,0,0], yaw: 0, pitch: 0, lean: 0, reload: -1 });
  motion.push(pose(1), 10);
  motion.push(pose(1.02), 12);
  const duel = Object.assign(Object.create(OnlineDuel.prototype), { motion, poseArrival: 12 });
  expect(duel.poseAge(12)).toBeCloseTo(1.98);
  expect(motion.plausible(3, 12)).toBe(true);
  expect(motion.plausible(3.46, 12)).toBe(false);
  motion.push(pose(3), 12);
  expect(duel.poseAge(12)).toBeCloseTo(0);
  motion.clear();
  expect(duel.poseAge(12)).toBe(Infinity);
});

test('close-detail surfaces occupy only the high-resolution array and masks stay single-channel', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3&dynres=0');
  const result = await page.evaluate(() => {
    const { world, renderer, materialLibrary, director, viewModel } = window.__game;
    const gl = renderer.getContext();
    const previous = renderer.getRenderTarget();
    try {
      const attachments = materialLibrary._targets.map(target => {
        renderer.setRenderTarget(target, 0);
        const bits = ['RED','GREEN','BLUE','ALPHA'].map(channel =>
          gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0,
            gl['FRAMEBUFFER_ATTACHMENT_' + channel + '_SIZE']));
        return [target.width, target.depth, ...bits];
      });
      const immutable = [
        ...world.meshes.map(mesh => mesh.geometry), ...viewModel.warmGeometry(),
        ...director.characters.flatMap(c => [c.models.near,c.models.far])
      ];
      const retained = immutable.some(geometry => ['uv','aTint','aLayer','aWear','aFinish','aShelter','aBone','aBlend']
        .some(name => geometry.attributes[name]?.array));
      return { attachments, retained, builders: !!world.data.batches };
    } finally {
      renderer.setRenderTarget(previous);
    }
  });
  expect(result).toEqual({
    attachments: [[512,38,8,8,8,8], [512,38,8,8,8,8], [768,3,8,0,0,0], [768,10,8,8,8,8], [256,26,8,8,8,8]],
    retained: false, builders: false
  });
  session.assertClean();
});

test('30 Hz rendering services 60 distinct poses with no duplicate simulation or catch-up burst', async () => {
  const { OnlineDuel } = await import('../src/net/OnlineDuel.js');
  const { mock } = await import('node:test');
  const { Vector3 } = await import('three');
  let clock = 0;
  const now = mock.method(performance, 'now', () => clock);
  try {
    const sent = [];
    const duel = Object.create(OnlineDuel.prototype);
    const match = { elapsed: 0 };
    const loop = new GameLoop({ update: dt => { match.elapsed += dt; }, render() {} });
    loop.smoothedFrameMs = 1000/30;
    loop.running = true;
    Object.assign(duel, {
      countdown: 0, lastSendTime: -1, lastSent: -1, metrics: { sent: 0, serviced: 0 },
      room: { binaryMotion: true, motion: { readyState: 'open' }, sendPose: pose => sent.push(pose.stamp) },
      game: { loop, match, state: 'playing', input: { endFrame() {} }, weapon: {},
        player: { alive: true, controller: {}, position: new Vector3(), velocity: new Vector3() } }
    });
    for (let i = 1; i <= 60; i++) {
      clock = i * 1000/60;
      if (i % 2) duel.service(clock);
      else {
        loop._advance(clock);
        duel.sendPose();
      }
      duel.service(clock);
    }
    expect(match.elapsed).toBeCloseTo(1, 8);
    expect(duel.metrics.serviced).toBe(30);
    expect(new Set(sent).size).toBe(60);
    clock += 500;
    duel.service(clock);
    duel.sendPose();
    expect(sent.length).toBe(61);
  } finally {
    now.mock.restore();
  }
});
