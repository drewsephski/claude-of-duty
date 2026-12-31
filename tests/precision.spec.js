import { test, expect } from '@playwright/test';
import { mock } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { GameLoop } from '../src/core/GameLoop.js';
import { tickDown } from '../src/core/Time.js';
import { HitHistory } from '../src/net/HitHistory.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { OnlineDuel } from '../src/net/OnlineDuel.js';
import { validOrigin, movementPath } from '../src/net/DuelValidation.js';
import { ARSENAL } from '../src/weapons/Arsenal.js';
import { Weapon } from '../src/weapons/Weapon.js';
import { RigidWorld } from '../src/physics/RigidWorld.js';
import { InstancedBatch, casingGeometry } from '../src/fx/InstancedBatch.js';
import { replayRecovery } from '../tools/recovery.mjs';

const dt = 1/120;
const around = [-1e-6, 0, 1e-6];
const open = { occluded: () => false };
function advance(t, ticks) {
  for (let i = 0; i < ticks; i++) t += dt;
  return t;
}
const starts = [1, 4, 5, 10, 128, 299].map(seconds => advance(0, seconds * 120));
const pose = (stamp, x) => ({ type: 'pose', stamp, life: 1, p: [x,0,-18], v: [8,0,0],
  pitch: 0, yaw: 0, lean: 0, grounded: true, crouch: false, aiming: true, reload: -1, surface: 0 });

test('accumulated 12-tick gaps are always interpolable, longer gaps have no synthetic stamps', () => {
  for (const start of starts) for (const offset of around) {
    const b = new MotionBuffer();
    b.push(pose(start,0), start);
    b.sample(.1);
    const t = advance(start,12) + offset;
    b.push(pose(t,.8), t);
    let unavailable = 0;
    for (let i = 0; i < 12; i++) {
      const sample = b.sample(dt);
      if (sample.sourceStamp < 0) unavailable++;
      else if (offset > 0) expect(sample.sourceStamp).toBeGreaterThanOrEqual(t);
    }
    expect(unavailable > 0, start + ' + ' + offset).toBe(offset > 0);
  }
  expect(replayRecovery(.125).realMs).toBeLessThan(90);
});

test('rewind, history gaps, pathfinding and life boundaries are stable to a microsecond', () => {
  for (const start of starts) for (const offset of around) {
    const h = new HitHistory({}, []);
    h.record(start, 7);
    h.record(advance(start, 2) + offset, 7);
    expect(!!h.at(start + dt, start + .05, 7, 150)).toBe(offset <= 0);
    expect(!!h.at(start, advance(start,30) + offset, 7, 500)).toBe(offset <= 0);
    expect(h.at(start, start, 8, 150)).toBeNull();
    const world = { bvh: { occluded: (a,b) => a.x === 0 && b.x === 1 },
      duel: { nav: { findPath: () => [new Vector3(.5,0,.08)] } } };
    expect(movementPath(world,new Vector3(),new Vector3(1,0,0),start + .07 + offset - start) !== false)
      .toBe(offset >= 0);
    let protection = 1.25 + offset;
    for (let i = 0; i < 150; i++) protection = tickDown(protection, dt);
    expect(protection > 0).toBe(offset > 0);
  }
});

function authority(stamp, gun = ARSENAL[0]) {
  const rays = [];
  const history = new HitHistory({}, []);
  history.record(stamp, 1);
  const duel = Object.assign(Object.create(OnlineDuel.prototype), {
    host: true, history, poses: [], motion: new MotionBuffer(), shotNumber: 0, nextShot: 0,
    localLife: 1, remoteLife: 1, poseStart: 0, countdown: 0, loadout: gun,
    metrics: { rejected: {}, received: 0, maxCorrection: 0 }, position: new Vector3(0,0,-18),
    nextPosition: new Vector3(), eye: new Vector3(), direction: new Vector3(), shotOrigin: new Vector3(),
    room: { ping: 150, round: 1, remoteReady: 1 },
    rival: { alive: true, rig: { getMuzzle() {}, addRecoil() {} } },
    game: { match: { elapsed: stamp }, player: { alive: true }, world: { bvh: open },
      combat: { spawnMuzzleFlash() {}, fireBullet(ray) { rays.push(ray.history.stamp); } },
      audio: { playGunshot() {} }, director: { onAgentFire() {} } }
  });
  return { duel, rays, packet: { type: 'shot', gun: gun.id, shot: 1, pellet: 0, life: 1, seenLife: 1,
    stamp, seen: stamp, view: stamp, p: [0,1.62,-18], d: [0,0,-1] } };
}

test('the firing clock controls cadence and freshness, all pellets share one valid eye time', () => {
  for (const start of starts) for (const offset of around) {
    const { duel, rays, packet } = authority(start, ARSENAL.find(g => g.id === 'shotgun'));
    duel.receive(pose(start,0));
    duel.nextShot = start;
    duel.receive({ ...packet, stamp: start + offset, view: start - .05 });
    expect(rays.length).toBe(offset < 0 ? 0 : 1);
    if (offset < 0) continue;
    duel.receive({ ...packet, stamp: start + offset, pellet: 1 });
    expect(duel.metrics.rejected.pellet).toBe(1);
    duel.receive({ ...packet, stamp: start + offset, view: start - .05, pellet: 1 });
    expect(rays.length).toBe(2);
  }
  for (const start of starts) for (const offset of around) {
    const { duel, rays, packet } = authority(start);
    duel.receive(pose(start,0));
    duel.poseAge = () => start + .21 + offset - start;
    duel.receive(packet);
    expect(rays.length).toBe(offset > 0 ? 0 : 1);
    const eye = new Vector3(0,1.55,-18);
    expect(validOrigin(eye, start + .1 + offset, duel.poses, duel.position, open, start)).toBe(offset <= 0);
  }
});

test('a moving camera survives either channel order through Player, Weapon, host poses and rewind', async () => {
  // Settings reads location at module initialization in the browser.
  const original = globalThis.location;
  globalThis.location = { search: '' };
  try {
    const { Player } = await import('../src/game/Player.js');
    for (const late of [true,false]) for (const lean of [0,-1,1]) {
      const player = new Player({ bvh: open }, {}, null);
      player.spawn(new Vector3(0,0,-18));
      player.lean = player.leanBlend = lean;
      player.velocity.x = 8;
      player.adsBlend = 1;
      player.position.x = 8 * dt;
      player.updateView(1/30,.5,4);
      const camera = new PerspectiveCamera();
      player.applyToCamera(camera);
      const combat = { fireBullet() {}, spawnMuzzleFlash() {}, ejectCasing() {} };
      const weapon = new Weapon({ player, combat, viewModel: { applyRecoil() {} } });
      weapon.setAimCamera(camera);
      const packets = [];
      const guest = Object.assign(Object.create(OnlineDuel.prototype), {
        game: { player, weapon, loop: { fixedDt: dt }, match: { elapsed: 4 + dt/2 } },
        room: { send: p => packets.push(p) }, localLife: 1, remoteLife: 1, rival: { alive:true },
        firedAt: new Float64Array(64), protection: { hidden:true, style:{ setProperty() {} } },
        countdown: 0, motion: { cursor: 4, sourceStamp: 4, latest: 4 }, previousCursor: 4, poseAge: () => 0
      });
      guest.present(.5);
      guest.game.match.elapsed = 4.075;
      player.position.x = .6 + 4*dt;
      weapon.onRound = (...args) => guest.fire(...args);
      weapon.setTrigger(true);
      weapon.update(dt, 4.075);
      expect(packets).toHaveLength(1);
      const [shot] = packets;
      expect(shot.view).toBeCloseTo(4,10);
      expect(shot.stamp).toBe(4.075);
      expect(shot.p).toEqual(camera.position.toArray());
      const { duel, rays } = authority(4, weapon.spec);
      duel.game.match.elapsed = 4.14;
      duel.receive(pose(4-dt/2,0));
      duel.receive(pose(4+dt/2,8*dt));
      const latest = pose(4.075, .6 + 4*dt);
      if (!late) duel.receive(latest);
      duel.receive(shot);
      if (late) duel.receive(latest);
      duel.receive(shot);
      expect(rays).toEqual([4]);
      expect(duel.metrics.rejected.duplicate).toBe(1);
    }
  } finally {
    if (original === undefined) delete globalThis.location;
    else globalThis.location = original;
  }
});

test('cover, missing shooter history and invalid eye times cannot authorize damage', () => {
  for (const change of [{view: NaN}, {view:null}, {view:4.01}, {view:3.89}, {p:[.57,1.5,-18]}]) {
    const { duel, rays, packet } = authority(4);
    duel.receive(pose(4,0));
    duel.receive({...packet,...change});
    expect(rays).toEqual([]);
  }
  const { duel, rays, packet } = authority(4);
  duel.receive(packet);
  duel.receive(pose(3.98,0));
  duel.receive(pose(4.02,.2));
  duel.game.world.bvh = { occluded: () => true };
  duel.receive(packet);
  expect(rays).toEqual([]);
  expect(duel.metrics.rejected.origin).toBe(2);
});

test('a fresh rigid body never blends with its last occupant, then follows the camera alpha', () => {
  const batch = new InstancedBatch(casingGeometry(), {}, 1);
  const body = new RigidWorld(null,1).spawn();
  body.position.x = 4;
  body.prevPosition.x = -8;
  const props = [body.userData = { body, tint: [1,1,1] }];
  batch.sync(props,.25);
  expect(batch.mesh.instanceMatrix.array[12]).toBe(4);
  body.lifetime = dt;
  body.prevPosition.x = 3;
  batch.sync(props,.25);
  expect(batch.mesh.instanceMatrix.array[12]).toBe(3.25);
  body.sleeping = true;
  batch.sync(props,.25);
  expect(batch.mesh.instanceMatrix.array[12]).toBe(4);
  batch.dispose();
});

test('timer phase cannot starve a 30, 45 or 60 Hz render loop of unique 60 Hz poses', () => {
  let now = 0;
  const clock = mock.method(performance, 'now', () => now);
  try {
    for (const hz of [30,45,60]) for (const offset of [0,3,7,13,15]) {
      const { duel } = authority(0);
      const { game, room } = duel;
      const sent = [], times = [];
      const loop = new GameLoop({ update: seconds => { game.match.elapsed += seconds; }, render() {} });
      loop.smoothedFrameMs = 1000/hz;
      loop.running = true;
      Object.assign(game, { state:'playing', loop, input: { endFrame() {} }, weapon:{},
        player: { alive:true, position:new Vector3(), velocity:new Vector3(), controller:{} } });
      Object.assign(room, { motion:{ readyState:'open' }, binaryMotion:true,
        sendPose(packet) { sent.push(packet.stamp); times.push(now); } });
      duel.lastSent = duel.lastSendTime = -1;
      duel.nextSendTime = 0;
      let timer = offset, render = 1000/hz;
      while (Math.min(timer,render) < 3000) {
        if (timer < render) {
          now = timer;
          duel.service(now);
          timer += duel.pulseDelay(now);
        } else {
          now = loop._lastFrame = render;
          loop._advance(now);
          duel.sendPose();
          render += 1000/hz;
        }
      }
      expect(sent.length).toBeGreaterThanOrEqual(179);
      expect(sent.length).toBeLessThanOrEqual(181);
      expect(new Set(sent).size).toBe(sent.length);
      expect(Math.min(...times.slice(1).map((t,i) => t-times[i]))).toBeGreaterThanOrEqual(9.999);
      expect(game.match.elapsed).toBeCloseTo(loop.elapsed,8);
    }
  } finally { clock.mock.restore(); }
});

test('a skip before catch-up cannot spend a round from a discarded eye or bank a stale tap', () => {
  for (const ticks of [5, 15]) {
    const player = { alive:true, sprinting:false };
    const weapon = new Weapon({ player, viewModel:{}, combat:{} });
    const duel = Object.assign(Object.create(OnlineDuel.prototype), {
      game: { player, weapon, loop: { fixedDt: dt }, match: { elapsed: 4, timeLeft: 200 } },
      room: { remoteReady: 1, round: 1 }, countdown: 0, localLife: 2,
      protection: { hidden:true }, rival: { alive:false }
    });
    const shots = [];
    weapon.fire = () => shots.push(duel.viewStamp);
    duel.present(.5);
    expect(duel.hasFreshView()).toBe(true);
    duel.skip(.025);
    expect(duel.hasFreshView()).toBe(false);
    const step = () => {
      duel.game.match.elapsed += dt;
      weapon.update(dt, duel.game.match.elapsed, duel.hasFreshView());
    };
    weapon.setTrigger(true, true);
    step();
    weapon.setTrigger(false);
    for (let i = 1; i < ticks; i++) step();
    expect(shots).toEqual([]);
    duel.present(.5);
    for (let i = 0; i < 5; i++) step();
    expect(shots).toEqual(ticks === 5 ? [duel.viewStamp] : []);
  }
});

test('sprint-to-fire starts exactly on tick nine and never repeats a released tap', () => {
  const weapon = new Weapon({ player: { alive:true, sprinting:true }, viewModel:{}, combat:{} });
  const shots = [];
  weapon.fire = t => shots.push(t);
  weapon.setTrigger(true,true);
  weapon.player.sprinting = false;
  for (let i=1; i<=24; i++) {
    if (i === 2) weapon.setTrigger(false);
    weapon.update(dt,i);
  }
  expect(shots).toEqual([9]);
});

test('pose send deadlines have the same early allowance at different clock phases', () => {
  for (const t of starts) for (const offset of around) {
    const { duel } = authority(t);
    duel.lastSent = t;
    duel.lastSendTime = t*1000;
    const period = 1000/60;
    duel.nextSendTime = duel.lastSendTime + period;
    expect(duel.poseDue(t*1000 + period*.76 + offset*1000,period)).toBe(offset >= 0);
  }
});

test('late movement or history cannot revive pellets from a rejected trigger', () => {
  for (const reason of ['stale-shooter', 'history']) {
    const { duel, packet, rays } = authority(2, ARSENAL.find(g => g.id === 'shotgun'));
    duel.receive(pose(2, 0));
    if (reason === 'history') duel.history.count = 0;
    else duel.poseArrival -= .4;
    duel.receive(packet);
    expect(duel.metrics.rejected[reason]).toBe(1);
    duel.poseArrival = performance.now() / 1000;
    duel.history.record(2, 1);
    duel.receive({ ...packet, pellet: 1 });
    expect(rays).toEqual([]);
    expect(duel.metrics.rejected.pellet).toBe(1);
  }
});
