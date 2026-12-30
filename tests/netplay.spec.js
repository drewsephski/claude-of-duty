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
