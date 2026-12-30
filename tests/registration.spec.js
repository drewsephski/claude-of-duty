import { test, expect } from '@playwright/test';
import { Vector3 } from 'three';
import { Combat, rayCapsule } from '../src/combat/Combat.js';
import { Match } from '../src/game/Match.js';
import { CharacterRig } from '../src/game/CharacterRig.js';
import { createHitboxes, poseHitboxes } from '../src/game/Character.js';
import { HitHistory } from '../src/net/HitHistory.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { RD } from '../src/physics/Ragdoll.js';

const rest = { yaw: 0, pitch: 0, stance: 'stand', aiming: true, velocity: new Vector3() };

test('rewind interpolates the rig between ticks, ignoring the current broad phase', () => {
  const rig = new CharacterRig();
  const target = { alive: true, hitboxes: createHitboxes(), boundsRadius: 1, position: new Vector3(5, 1, 0) };
  const history = new HitHistory(target);
  for (const [x, time] of [[-.25, 1], [.25, 1.01]]) {
    rig.root.x = x;
    rig.update(1/120, rest);
    poseHitboxes(target.hitboxes, rig.joints);
    history.record(time, 1);
  }
  const pose = history.at(1.005, 1.08, 1, 45);
  const head = pose.hitboxes[0];
  expect(head.a.x).toBeCloseTo(0, 2);
  const hit = Combat.prototype._raycastCharacters.call({ characters: [target] },
    new Vector3(0, head.b.y, 3), new Vector3(0, 0, -1), 10, null, pose);
  expect(hit.zone).toBe('head');
  const displayed = history.present(.25);
  expect(displayed.hitboxes[0].a.x).toBeCloseTo(-.125, 2);
  history.record(1.02, 2);
  expect(displayed.hitboxes[0].a.x).toBeCloseTo(-.125, 2);
  expect(history.at(1.005, 1.08, 2, 45)).toBeNull();
  expect(history.present(.25).hitboxes[0].a.x).toBeCloseTo(.25, 2);
});

test('a penetrating bullet damages one player only once and can continue into another', () => {
  const target = distances => ({
    alive: true, hits: 0,
    hitboxes: distances.map(z => ({
      a: new Vector3(0, 0, z), b: new Vector3(0, 1, z), zone: 'body', radius: .07
    })),
    applyDamage() { this.hits++; return false; }
  });
  const front = target([2, 1.6]), back = target([0]);
  const combat = Object.assign(Object.create(Combat.prototype), {
    shotsFired: 0, characters: [front, back], _struck: new Set(),
    bvh: { raycast: () => ({ hit: false }) }, _spawnTracer() {}, _bloodImpact() {}
  });
  const shot = { origin: new Vector3(0, .5, 4), direction: new Vector3(0, 0, -1), damage: 20 };
  combat.fireBullet(shot);
  expect([front.hits, back.hits]).toEqual([1, 1]);
  combat.fireBullet(shot);
  expect([front.hits, back.hits]).toEqual([2, 2]);
});

test('axis-parallel traces use the nearest cap in both directions', () => {
  const a = new Vector3(), b = new Vector3(0, 1, 0);
  expect(rayCapsule(new Vector3(0, -2, 0), b, a, b, .1, 5)).toBeCloseTo(1.9);
  expect(rayCapsule(new Vector3(0, 3, 0), b.clone().negate(), a, b, .1, 5)).toBeCloseTo(1.9);
  expect(rayCapsule(new Vector3(0, -2, 0), b, a, a, .1, 5)).toBeCloseTo(1.9);
});

test('confirmations arriving after a burst count each trigger once', () => {
  const match = new Match();
  const player = match.registerPlayer(0, { name: 'YOU', team: 'A' });
  for (let i = 0; i < 4; i++) match.registerShot(0);
  for (const number of [1, 1, 2, 2, 4, 4, 5]) match.registerHit(0, number);
  expect(player.hits).toBe(3);
});

test('remote velocity eases a stop without moving past cover', () => {
  const buffer = new MotionBuffer();
  const frame = { yaw: 0, pitch: 0, reload: -1, lean: 0 };
  buffer.push({ ...frame, stamp: 0, p: [0,0,0], v: [9,0,0] }, 0);
  buffer.push({ ...frame, stamp: .05, p: [.2,0,0], v: [0,0,0] }, .05);
  const steps = Array.from({ length: 12 }, () => buffer.sample(.005).position.x);
  expect(steps[4]).toBeGreaterThan(.12);
  expect(steps.at(-1)).toBe(.2);
  expect(steps).toEqual([...steps].sort((a,b) => a-b));
});

test('a jumping rival tucks a knee, compresses on landing and extends a boot in a slide', () => {
  const rig = new CharacterRig();
  const tick = (count, action) => {
    for (let i = 0; i < count; i++) rig.update(1/120, { ...rest, ...action });
  };
  tick(25, { grounded: false, velocity: new Vector3(0, -6, 0) });
  expect(rig.joints[RD.FOOT_L].y).toBeGreaterThan(.23);
  tick(10, { grounded: true });
  expect(rig.joints[RD.PELVIS].y).toBeLessThan(.83);
  tick(45, { sliding: true, stance: 'crouch', velocity: new Vector3(0, 0, -5) });
  expect(rig.joints[RD.FOOT_R].z).toBeLessThan(-.6);
  expect(rig.matrices.every(m => m.elements.every(Number.isFinite))).toBe(true);
});
