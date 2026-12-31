import { test, expect } from '@playwright/test';
import { Vector3 } from 'three';
import { boot } from './helpers.js';
import { Combat } from '../src/combat/Combat.js';
import { InstancedBatch, casingGeometry } from '../src/fx/InstancedBatch.js';
import { RigidWorld } from '../src/physics/RigidWorld.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { HitHistory } from '../src/net/HitHistory.js';
import { CharacterRig } from '../src/game/CharacterRig.js';
import { createHitboxes, poseHitboxes } from '../src/game/Character.js';
import { replayLink, replayRecovery } from '../tools/recovery.mjs';
import { summarizeDuel } from '../tools/duel-scenario.mjs';
import { stats } from '../tools/measurement.mjs';

test('pool reuse cannot strand props, reanimate old slots or dirty sleeping transforms', () => {
  const world = new RigidWorld(null, 2);
  const batch = new InstancedBatch(casingGeometry(), {}, 2);
  const props = [];
  function add(x) {
    const body = world.spawnOrRecycle();
    body.position.set(x, 0, 0);
    body.sleeping = true;
    body.userData = { body, tint: [x,0,0] };
    props.push(body.userData);
    return body;
  }
  const old = add(1), retained = add(2);
  batch.sync(props);
  expect(batch.mesh.visible).toBe(true);
  const version = batch.mesh.instanceMatrix.version;
  batch.sync(props);
  expect(batch.mesh.instanceMatrix.version).toBe(version);
  world.remove(old);
  expect(add(3)).toBe(old);
  batch.sync(props);
  expect(props.map(prop => prop.tint[0])).toEqual([2,3]);
  expect(batch.mesh.instanceMatrix.array[12]).toBe(2);
  expect(batch.mesh.instanceMatrix.array[28]).toBe(3);
  world.remove(retained);
  batch.sync(props);
  expect(batch.mesh.count).toBe(1);
  expect(batch.tints[0]).toBe(3);
  expect(batch.mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
  world.remove(old);
  batch.sync(props);
  expect(batch.mesh.visible).toBe(false);
  batch.dispose();
});

test('recovery respects displayed step budgets and returns to live play in under 700 ms', () => {
  const { peakCm, realMs, freshMs, under100Ms } = replayRecovery();
  expect(peakCm[120]).toBeLessThan(15);
  expect(peakCm[60]).toBeLessThan(29);
  expect(peakCm[30]).toBeLessThan(58);
  expect(realMs).toBeLessThan(400);
  expect(freshMs).toBeLessThan(530);
  expect(under100Ms).toBeLessThan(700);
});

test('a short missing interval cannot authorize hits or extrapolate through cover', () => {
  const b = new MotionBuffer();
  const pose = stamp => ({ stamp, p: [8*stamp,0,0], v: [8,0,0], yaw: 0, pitch: 0, lean: 0, reload: -1 });
  b.push(pose(0),0);
  b.push(pose(.02),.02);
  b.sample(.012);
  b.sample(.012);
  expect(b.velocity.x).toBeGreaterThan(0);
  b.sample(.25);
  expect(b.velocity.x).toBeLessThan(.01);
  expect(b.position.x).toBe(.16);
  b.push(pose(.20),.30);
  expect(b.sample(1/120).sourceStamp).toBe(-1);
  expect(b.sample(.25).sourceStamp).toBe(.20);
});

test('rewound head and body follow strafe reversals, crouch, slide, jump and cover', () => {
  const rig = new CharacterRig();
  const target = { alive: true, hitboxes: createHitboxes(), applyDamage(_,info) { zones.push(info.zone); } };
  const history = new HitHistory(target);
  const zones = [];
  // A hard wall halfway down the lane covers only its left side.
  const combat = Object.assign(Object.create(Combat.prototype), {
    shotsFired: 0, characters: [target], _struck: new Set(), rng: { next: () => 1 },
    bvh: { raycast: origin => origin.x < 0 && origin.z > 1
      ? { hit: true, t: 1, normal: new Vector3(0,0,1), surface: 0 } : { hit: false } },
    _findExit() {}, _surfaceImpact() {}, _spawnTracer() {}, _bloodImpact() {}
  });
  for (let i = 0; i < 180; i++) {
    const t = i / 120, phase = i % 60;
    rig.root.set((Math.abs(phase - 30) - 15) / 12, i >= 120 ? .65 : 0, 0);
    rig.update(1/120, { yaw: 0, pitch: 0, aiming: true, stance: i < 60 ? 'stand' : 'crouch',
      sliding: i >= 90 && i < 120, grounded: i < 120, velocity: new Vector3(phase < 30 ? -10 : 10,0,0) });
    poseHitboxes(target.hitboxes, rig.joints);
    history.record(t, 1);
    if (phase !== 10 && phase !== 40) continue;
    const pose = history.at(t - 10/120, t, 1, 80);
    for (const [index, zone] of [[0,'head'], [2,'body']]) {
      const hb = pose.hitboxes[index];
      const point = index ? hb.a.clone().lerp(hb.b,.55) : hb.b.clone();
      zones.length = 0;
      combat.fireBullet({ origin: point.add(new Vector3(0,0,3)), direction: new Vector3(0,0,-1),
        damage: 10, history: pose });
      expect(zones, 'tick ' + i + ' ' + zone).toEqual(phase === 10 ? [zone] : []);
    }
  }
});

test('duel report keeps repeated and unmatched presentations and separates transport from confirmations', () => {
  const peer = () => ({ duel: { sends: [[1,100,1],[1.02,120,1]], seconds: .2, activeMs: 100,
    dropped: 1, refused: 0, arrivals: [[1,124]], outgoing: [['1/1',125]], incoming: [['1/1',155]],
    displayed: [[1,140,1,false],[1,250,1,true],[1.01,270,2,false]],
    confirmations: [20,180], rewindAges: [150,290], liveRewindAges: [150], frameToShot: [], player: {} } });
  const samples = [peer(),peer()];
  summarizeDuel(samples,stats);
  const a = samples[0].duel;
  expect([a.activeHz,a.poseHz,a.lossFraction,a.unmatched]).toEqual([20,10,.5,1]);
  expect([a.motionMs.p95,a.includingHeldMs.p95,a.heldMs.p95]).toEqual([40,150,150]);
  expect([a.rewindMs.p95,a.liveRewindMs.p95]).toEqual([290,150]);
  expect([a.networkMs.p50,a.reliableMs.p50,a.confirmMs.p99]).toEqual([24,30,180]);
});

test('world submits grenades, magazines and casings after repeated physics expiry', async ({ page }) => {
  const session = await boot(page,'?auto=1');
  const result = await page.evaluate(() => {
    const g = window.__game, c = g.combat;
    g.loop.stop();
    const position = g.player.eye, velocity = position.clone().set(0,0,-1);
    for (let i = 0; i < 2*c.casings.capacity; i++) {
      c.ejectCasing(position,velocity);
      c.update(1/120,g.time,g.camera);
      g.rigid.remove(c._casingBodies[0].body);
      c.update(1/120,g.time,g.camera);
    }
    c.ejectCasing(position,velocity);
    c.dropMagazine(g.viewModel);
    c.throwGrenade({ position, velocity, owner: g.playerTarget, team: 'A' });
    c.update(1/120,g.time,g.camera);
    const batches = [c.casings,c.mags,c.grenadeBatch];
    const drawn = new Set();
    for (const b of batches) b.mesh.onAfterRender = () => drawn.add(b);
    g._render(1/60,1);
    const counts = batches.map(b => b.mesh.count);
    c.clear();
    return [drawn.size, counts, batches.map(b => b.mesh.count)];
  });
  expect(result).toEqual([3,[1,1,1],[0,0,0]]);
  session.assertClean();
});

test('reordered movement at 150 ms RTT keeps fresh 30 and 60 Hz views on both asymmetric routes', () => {
  for (const split of [.35,.65]) for (const rate of [30,60]) {
    const replay = replayLink({ rtt: 150, jitter: 15, loss: 5, split, rate });
    expect(replay.ages.length).toBe(59 * rate - 1);
    expect(replay.reordered).toBeGreaterThan(800);
    expect(replay.held + replay.unavailable).toBe(0);
    expect(stats(replay.ages).p95).toBeLessThan(rate === 60 ? 230 : 245);
  }
});

test('a hidden radar still updates competitive link information and recovery status', async ({ page }) => {
  const session = await boot(page,'?auto=1');
  const labels = await page.evaluate(() => {
    const g = window.__game, radar = g.hud.radar;
    g.loop.stop();
    radar.el.hidden = true;
    const peer = { room: { ping: 39, loss: .02 }, motion: { jitter: .006, sourceStamp: 1 },
      rival: { alive: true }, poseAge: () => .05, countdown: 0 };
    radar.update(g.player,[],false,100,peer);
    const healthy = radar.performanceLabel;
    peer.motion.sourceStamp = -1;
    radar.update(g.player,[],false,101,peer);
    return [healthy, radar.performanceLabel, radar.unstable];
  });
  expect(labels).toEqual(['Ping 39 ms   Jitter 6 ms   Loss 2%', 'Syncing movement…', true]);
  session.assertClean();
});
