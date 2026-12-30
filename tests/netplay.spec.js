import { test, expect } from '@playwright/test';
import { Matrix4, Vector3 } from 'three';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { HitHistory } from '../src/net/HitHistory.js';
import { PlayerTarget } from '../src/game/PlayerTarget.js';
import { Combat } from '../src/combat/Combat.js';
import { BONE, buildSoldier } from '../src/game/CharacterGeometry.js';
import { CharacterRig } from '../src/game/CharacterRig.js';
import { RD } from '../src/physics/Ragdoll.js';
import { SeededRandom } from '../src/core/SeededRandom.js';
import { LAYER } from '../src/world/MaterialLibrary.js';

function pose(stamp, yaw = 0) {
  return { stamp, p: [stamp * 5, 0, -4], yaw, pitch: 0, lean: 0, reload: -1 };
}

test('movement smooths jitter and loss, rejects stale frames and holds at a stall', () => {
  const motion = new MotionBuffer();
  const arrivals = [];
  for (let i = 0; i < 120; i++) {
    if (i % 11 === 8) continue;
    const time = i / 40;
    const latency = .065 + [.018, -.015, .008, .012, -.009][i % 5];
    arrivals.push({ frame: pose(time), arrival: time + latency });
  }
  arrivals.sort((a, b) => a.arrival - b.arrival);
  let x = null, maxStep = 0, stopped = 0;
  for (let tick = 0; tick < 360; tick++) {
    const t = tick / 120;
    while (arrivals.length && arrivals[0].arrival <= t) {
      const { frame, arrival } = arrivals.shift();
      motion.push(frame, arrival);
    }
    const current = motion.sample(1 / 120);
    if (!current) continue;
    // A later packet can arrive first. The first pose has no predecessor.
    const dx = x == null ? 0 : current.position.x - x;
    if (dx < 0) throw new Error('Playback moved backwards');
    if (dx < .001 && tick >= 120) stopped++;
    maxStep = Math.max(maxStep, dx);
    x = current.position.x;
  }
  expect(maxStep).toBeLessThan(.05);
  expect(stopped).toBeLessThan(10);
  expect(x).toBeGreaterThan(13.8);
  expect(motion.push(pose(1), 3)).toBe(false);
  expect(motion.sample(1).position.x).toBeCloseTo(motion.latest * 5);
  motion.clear();
  expect(motion.sample(.01)).toBeNull();
  motion.push(pose(4, Math.PI - .03), 4);
  motion.push(pose(4.04, -Math.PI + .03), 4.04);
  expect(Math.abs(motion.sample(.02).yaw)).toBeCloseTo(Math.PI, 2);
});

test('host traces against a past capsule only within the time and life limits', () => {
  const player = { alive: true, controller: { position: new Vector3(), height: 1.75 } };
  const target = new PlayerTarget(player);
  const history = new HitHistory(target);
  for (let i = 0; i <= 120; i++) {
    player.controller.position.x = (i - 108) * 6 / 120;
    target.sync();
    history.record(i / 120, 2);
  }
  const ray = (sample) => Combat.prototype._raycastCharacters.call({ characters: [target] },
    new Vector3(0, 1.1, 3), new Vector3(0, 0, -1), 10, null, sample);
  expect(ray(null)).toBeNull();
  expect(ray(history.at(.9, 1, 2, 65)).character).toBe(target);
  expect(history.at(.9, 1, 3, 65)).toBeNull();
  expect(history.at(.1, 1, 2, 900).stamp).toBeCloseTo(.8);
  expect(history.at(1.2, 1, 2, 65)).toBeNull();
  expect(ray(null)).toBeNull();
});

test('third-person weapons retain the selected receiver material at both distances', () => {
  const guns = { pistol: LAYER.PISTOL, carbine: LAYER.CARBINE, sniper: LAYER.RIFLE,
    smg: LAYER.CARBINE, shotgun: LAYER.SHOTGUN };
  for (const [id, layer] of Object.entries(guns)) {
    for (const distant of [false, true]) {
      const geometry = buildSoldier('B', 1, new SeededRandom(1), distant, id);
      expect(geometry.attributes.aLayer.array.includes(layer)).toBe(true);
      expect(geometry.attributes.position.array.every(Number.isFinite)).toBe(true);
      geometry.dispose();
    }
  }
});

test('leaning shifts the visible head and damage capsule together while feet stay planted', () => {
  const yaw = Math.PI / 3;
  const target = new PlayerTarget({ yaw, controller: { position: new Vector3(), height: 1.75 } });
  const rig = new CharacterRig();
  const pose = { yaw, pitch: 0, stance: 'stand', aiming: true, velocity: new Vector3() };
  const head = rig.joints[RD.HEAD];
  const hitbox = target.hitboxes[0].a;
  rig.update(1 / 60, pose);
  target.sync();
  const base = head.clone(), capsule = hitbox.clone(), foot = rig.joints[RD.FOOT_L].clone();
  for (const peek of [-1, .5, 1, 0]) {
    rig.update(1 / 60, { ...pose, peek });
    target.sync(peek);
    const delta = head.clone().sub(base);
    expect(delta.distanceTo(hitbox.clone().sub(capsule))).toBeLessThan(.005);
    expect(rig.joints[RD.FOOT_L].distanceTo(foot)).toBeLessThan(.005);
    expect(target.hitboxes[2].a.x).toBe(0);
  }
});

test('the remote support hand follows the shotgun pump through recoil and recovery', () => {
  const rig = new CharacterRig();
  rig.weaponId = 'shotgun';
  const pose = { yaw: 0, pitch: 0, stance: 'stand', aiming: true, velocity: new Vector3() };
  const tick = () => rig.update(1 / 120, pose);
  for (let i = 0; i < 120; i++) tick();
  const slide = rig.matrices[BONE.MAGAZINE];
  const hand = () => rig.joints[RD.HAND_L].clone().applyMatrix4(new Matrix4().copy(slide).invert());
  const grip = hand();
  rig.addRecoil();
  let travel = 0;
  for (let i = 0; i < 60; i++) {
    tick();
    const relative = new Matrix4().copy(rig.matrices[BONE.WEAPON]).invert().multiply(slide);
    travel = Math.max(travel, relative.elements[14]);
    expect(hand().distanceTo(grip)).toBeLessThan(.005);
  }
  expect(travel).toBeCloseTo(.093, 3);
  expect(rig.pump).toBe(0);
});

test('clean 60 Hz movement lowers delay, reserves more after loss and settles again', () => {
  const motion = new MotionBuffer();
  const tick = i => {
    motion.push(pose(i / 60), .045 + i / 60);
    motion.sample(1 / 120);
    motion.sample(1 / 120);
  };
  for (let i = 0; i < 90; i++) tick(i);
  expect(motion.delay).toBeLessThan(.027);
  tick(94);
  expect(motion.delay).toBeGreaterThan(.055);
  for (let i = 95; i < 210; i++) tick(i);
  expect(motion.delay).toBeLessThan(.027);
  expect(motion.latest - motion.cursor).toBeLessThan(.035);
});

test('a short network stall recovers without snapping a moving player', () => {
  const motion = new MotionBuffer();
  motion.push(pose(1), 1.05);
  motion.sample(.3);
  motion.push(pose(1.29), 1.34);
  let x = 5;
  for (let i = 0; i < 20; i++) {
    const point = motion.sample(1/120).position.x;
    expect(point - x).toBeGreaterThanOrEqual(0);
    expect(point - x).toBeLessThan(.13);
    x = point;
  }
  expect(x).toBeCloseTo(6.45);
});

test('a moving peer crosses a 450 ms outage continuously and follows a safe corner', () => {
  const motion = new MotionBuffer();
  motion.push(pose(1), 1.05);
  motion.sample(.4);
  motion.push({ ...pose(1.45), p: [6.5,0,-2.5] }, 1.5, [new Vector3(6.5,0,-4)]);
  let last = motion.position.clone();
  for (let i = 0; i < 36; i++) {
    const { position } = motion.sample(1/120);
    expect(position.distanceTo(last)).toBeLessThan(.18);
    expect(position.x >= 6.499 || position.z <= -3.999).toBe(true);
    last.copy(position);
  }
  expect(last.toArray()).toEqual([6.5,0,-2.5]);
});

test('movement and shot origins respect closed cover and plausible speeds', async () => {
  const { movementPath, validOrigin } = await import('../src/net/DuelValidation.js');
  const start = new Vector3(0,0,0);
  const bvh = { occluded: (a,b) => a.x < .2 && b.x >= .2 && a.z < .5 && b.z < .5 };
  const world = { bvh, duel: { nav: { findPath: () => null } } };
  expect(movementPath(world, start, new Vector3(0,0,5), .05)).toBe(false);
  expect(movementPath(world, start, new Vector3(.4,0,0), .3)).toBe(false);
  expect(movementPath(world, start, new Vector3(0,0,.28), .025)).toBeNull();
  const samples = [{ stamp: 1, p: [0,0,0] }];
  expect(validOrigin(new Vector3(.35,1.5,0), 1, samples, start, bvh)).toBe(false);
  expect(validOrigin(new Vector3(-.35,1.5,0), 1, samples, start, bvh)).toBe(true);
  expect(validOrigin(new Vector3(0,3,0), 1, samples, start, bvh)).toBe(false);
});

test('a burst before the first sample keeps the queued approach to a corner', () => {
  const motion = new MotionBuffer();
  motion.push(pose(1), 1.03);
  motion.push(pose(1.1), 1.13);
  motion.push({ ...pose(1.52), p: [5.5, 0, -1.8] }, 1.55);
  let previous = new Vector3(5, 0, -4);
  for (let i = 0; i < 40; i++) {
    const { position } = motion.sample(1/120);
    expect(position.distanceTo(previous)).toBeLessThan(.15);
    expect(position.x >= 5.499 || position.z <= -3.999).toBe(true);
    previous.copy(position);
  }
  expect(previous.toArray()).toEqual([5.5, 0, -1.8]);
});

test('asymmetric links tolerate reorder, a loss burst and an outage in opposite directions', () => {
  for (const latency of [.018, .132]) {
    const motion = new MotionBuffer();
    const packets = [];
    for (let i = 0; i < 360; i++) {
      if ((i >= 90 && i < 99) || (i >= 180 && i < 216)) continue;
      const time = i / 60;
      packets.push({ frame: pose(time), arrival: time + latency + (i % 7 === 0 ? .043 : 0) });
    }
    packets.sort((a, b) => a.arrival - b.arrival);
    let last = null, stale = 0, maxStep = 0;
    for (let i = 0; i < 800; i++) {
      while (packets.length && packets[0].arrival <= i / 120) {
        const { frame, arrival } = packets.shift();
        if (!motion.push(frame, arrival)) stale++;
      }
      const p = motion.sample(1/120);
      if (!p) continue;
      const x = p.position.x;
      if (last !== null) {
        if (x < last) throw new Error('Reversed remote position');
        maxStep = Math.max(maxStep, x - last);
      }
      last = x;
    }
    expect(maxStep).toBeLessThan(.15);
    expect(stale).toBeGreaterThan(20);
    expect(last).toBeCloseTo(359 / 12);
  }
});

test('continuous packets after a long outage drain the backlog without restarting turns', () => {
  const motion = new MotionBuffer();
  const sprint = stamp => ({ ...pose(stamp, stamp * 1.5), p: [8 * stamp, 0, 0], lean: stamp / 10 });
  motion.push(sprint(1), 1);
  motion.sample(.8);
  let lastX = motion.position.x, yaw = motion.yaw, maxTurn = 0, maxStep = 0;
  for (let i = 0; i < 168; i++) {
    const stamp = 1.8 + i / 120;
    if (i % 2 === 0) motion.push(sprint(stamp), stamp);
    motion.sample(1 / 120);
    maxTurn = Math.max(maxTurn, Math.abs(motion.yaw - yaw));
    maxStep = Math.max(maxStep, motion.position.x - lastX);
    if (motion.position.x < lastX) throw new Error('Backtracking after outage');
    lastX = motion.position.x;
    yaw = motion.yaw;
  }
  expect(maxStep).toBeLessThan(.16);
  expect(maxTurn).toBeLessThan(.04);
  expect(motion.latest - motion.cursor).toBeLessThan(.1);
});

test('recovery starts at the displayed orientation, including across the yaw seam', () => {
  const motion = new MotionBuffer();
  motion.push(pose(1, Math.PI - .2), 1);
  motion.push({ ...pose(1.08, -Math.PI + .2), pitch: .7, lean: 1 }, 1.08);
  motion.sample(.01);
  const { yaw, pitch, lean } = motion;
  motion.push(pose(1.6, -Math.PI + .4), 1.6);
  motion.sample(0);
  expect(motion.yaw).toBeCloseTo(yaw);
  expect(motion.pitch).toBeCloseTo(pitch);
  expect(motion.lean).toBeCloseTo(lean);
});
