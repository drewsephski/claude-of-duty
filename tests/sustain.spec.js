import { test, expect } from '@playwright/test';
import { mock } from 'node:test';
import { Vector3 } from 'three';
import { DECAL, DecalSystem } from '../src/fx/Decals.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { HitHistory } from '../src/net/HitHistory.js';
import { OnlineDuel } from '../src/net/OnlineDuel.js';
import { Weapon, FIRE_MODE } from '../src/weapons/Weapon.js';
import { ARSENAL } from '../src/weapons/Arsenal.js';

test('stable impacts stop uploading and the draw range tracks occupied slots', () => {
  const marks = new DecalSystem({}, 8);
  const add = (kind, life) => marks.add(new Vector3(), new Vector3(0,1,0), kind, .1, { life });
  add(DECAL.HOLE_HARD, 10);
  expect(marks.geometry.drawRange.count).toBe(6);
  const initial = marks.aDecal.version;
  for (let i = 0; i < 120; i++) marks.update(1/120);
  expect(marks.aDecal.version).toBe(initial);
  add(DECAL.SCORCH, 1);
  marks.update(.8);
  expect(marks.decal[18]).toBeCloseTo(.8);
  marks.update(.3);
  expect(marks.geometry.drawRange.count).toBe(6);
  add(DECAL.POOL, 45);
  marks.update(11);
  const settled = marks.aDecal.version;
  marks.update(1);
  expect(marks.aDecal.version).toBe(settled);
  marks.budget = 1;
  add(DECAL.HOLE_METAL, .1);
  expect(marks.geometry.drawRange.count).toBe(6);
  marks.update(.11);
  expect(marks.geometry.drawRange.count).toBe(0);
  marks.dispose();
});

function triggerFixture() {
  const weapon = new Weapon({ player: { alive: true }, viewModel: {}, combat: {} });
  let tick = 0;
  const shots = [];
  weapon.fire = () => {
    shots.push(tick);
    weapon.fireTimer += weapon.shotInterval;
    weapon.ammo--;
  };
  function advance(steps, tap = false) {
    for (let i = 0; i < steps; i++) {
      weapon.setTrigger(tap && !i);
      weapon.update(1/120, ++tick / 120);
    }
  }
  return { weapon, shots, advance };
}

test('changing the selector cannot strand sprint or replay a cancelled burst', () => {
  const { weapon, shots, advance } = triggerFixture();
  weapon.cycleFireMode();
  advance(2, true);
  expect(weapon.burstRemaining).toBe(2);
  weapon.cycleFireMode();
  advance(2);
  expect(weapon.player.wantsFire).toBe(false);
  weapon.cycleFireMode();
  weapon.cycleFireMode();
  expect(weapon.fireMode).toBe(FIRE_MODE.BURST);
  advance(40);
  expect(shots).toHaveLength(1);
  advance(40, true);
  expect(shots).toHaveLength(4);
});

for (const id of ['shotgun', 'sniper']) {
  test(`a late ${id} tap fires once and premature taps expire`, () => {
    const { weapon, shots, advance } = triggerFixture();
    weapon.equip(ARSENAL.find(g => g.id === id));
    weapon.fireTimer = .07;
    advance(60, true);
    expect(shots).toEqual([9]);
    weapon.fireTimer = .20;
    advance(60, true);
    expect(shots).toEqual([9]);
  });
}

test('a premature burst tap expires instead of starting a delayed burst', () => {
  const { weapon, shots, advance } = triggerFixture();
  weapon.equip(ARSENAL[0]);
  weapon.cycleFireMode();
  weapon.fireTimer = .20;
  advance(60, true);
  expect(shots).toHaveLength(0);
});

test('uneven 60 Hz callbacks keep movement cadence without duplicate or backlogged poses', () => {
  let now = 0;
  const timer = mock.method(performance, 'now', () => now);
  try {
    const stamps = [], times = [];
    const duel = Object.assign(Object.create(OnlineDuel.prototype), {
      countdown: 0, lastSendTime: -1, lastSent: -1, metrics: { sent: 0 },
      room: { binaryMotion: true, motion: { readyState: 'open' },
        sendPose(pose) { stamps.push(pose.stamp); times.push(now); } },
      game: { match: {}, weapon: {}, player: {
        alive: true, controller: {}, position: new Vector3(), velocity: new Vector3()
      } }
    });
    function frame(dt) {
      now += dt;
      duel.game.match.elapsed = Math.floor(now * .12) / 120;
      duel.sendPose();
      duel.sendPose();
    }
    for (let i = 0; i < 600; i++) frame(i % 3 === 0 ? 16 : 17);
    expect(new Set(stamps).size).toBe(600);
    expect(stamps).toHaveLength(600);
    expect(Math.max(...times.slice(1).map((t,i) => t - times[i]))).toBe(17);
    frame(500);
    frame(1);
    expect(stamps).toHaveLength(601);
    duel.room.binaryMotion = false;
    for (let i = 0; i < 1000; i++) frame(1);
    expect(stamps.length - 601).toBeGreaterThanOrEqual(39);
    expect(stamps.length - 601).toBeLessThanOrEqual(41);
  } finally {
    timer.mock.restore();
  }
});

const idle = { yaw: 0, pitch: 0, lean: 0, grounded: true, reload: -1, p: [0,0,0], v: [0,0,0] };

test('150 ms links can rewind a recorded guest view without relaxing faster links or filling gaps', () => {
  const a = new Vector3();
  const history = new HitHistory({ hitboxes: [{ a, b: a }] });
  const partial = new HitHistory({ hitboxes: [{ a, b: a }] });
  for (let tick = 0; tick < 32; tick++) {
    const stamp = 2 + (tick - 31)/120;
    a.x = 6 * stamp;
    history.record(stamp, 1);
    if (tick < 2 || tick > 4) partial.record(stamp, 1);
  }
  const seen = 2 - .236;
  expect(history.at(seen, 2, 1, 150).hitboxes[0].a.x).toBeCloseTo(6 * seen, 6);
  expect(history.at(seen, 2, 1, 100)).toBeNull();
  expect(history.at(seen, 2, 1, undefined)).toBeNull();
  expect(history.at(seen, 2, 2, 150)).toBeNull();
  expect(history.at(2 - .253, 2, 1, 900)).toBeNull();
  expect(partial.at(seen, 2, 1, 150)).toBeNull();
});

test('identical resting poses resume at the true stamp without artificial rewind', () => {
  for (const changed of [false, true]) {
    const motion = new MotionBuffer();
    motion.push({ ...idle, yaw: Math.fround(.7), stamp: 1 }, 1);
    motion.sample(.8);
    motion.push({ ...idle, yaw: .7, stamp: 1.8, pitch: changed ? .6 : 0 }, 1.8);
    expect(motion.sourceStamp).toBe(changed ? 1 : -1);
    expect(motion.sample(1/120).sourceStamp).toBe(changed ? -1 : 1.8);
  }
});

test('a long outage respects the validated corner and drains without a second reset', () => {
  const motion = new MotionBuffer();
  motion.push({ ...idle, stamp: 1 }, 1);
  motion.sample(2);
  motion.push({ ...idle, stamp: 3, p: [8,0,8] }, 3, [new Vector3(8,0,0)]);
  const previous = new Vector3();
  let maxStep = 0, resumed = false;
  for (let i = 1; i <= 480; i++) {
    const stamp = 3 + i/120;
    if (!(i%2)) motion.push({ ...idle, stamp, p: [8,0,8 + (stamp-3)*2] }, stamp);
    const { position, sourceStamp } = motion.sample(1/120);
    if (position.z > .001 && position.x < 7.999) throw new Error('Crossed cover');
    maxStep = Math.max(maxStep, previous.distanceTo(position));
    previous.copy(position);
    if (resumed && sourceStamp < 0) throw new Error('Restarted the correction');
    if (sourceStamp >= 3) resumed = true;
  }
  expect(maxStep).toBeLessThan(.16);
  expect(motion.latest - motion.sourceStamp).toBeLessThan(.05);
});

test('a full movement queue preserves the playing segment until space is available', () => {
  const motion = new MotionBuffer();
  motion.push({ ...idle, stamp: 1 }, 1);
  motion.sample(1/120);
  const push = i => motion.push({ ...idle, stamp: 1 + i/1000, p: [i/200,0,0] }, 1.15);
  for (let i = 1; i < 128; i++) expect(push(i)).toBe(true);
  expect(push(128)).toBe(false);
  expect(motion.latest).toBeCloseTo(1.127, 6);
  expect(motion.frames[0].stamp).toBe(1);
  const next = motion.sample(1/120);
  expect(next.position.x).toBeLessThan(.06);
  expect(push(129)).toBe(true);
});
