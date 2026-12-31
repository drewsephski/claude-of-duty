import { test, expect } from '@playwright/test';
import { Vector3 } from 'three';
import { Weapon } from '../src/weapons/Weapon.js';
import { ARSENAL } from '../src/weapons/Arsenal.js';
import { OnlineDuel } from '../src/net/OnlineDuel.js';
import { packPose, unpackPose, POSE_BYTES } from '../src/net/PosePacket.js';
import { boot } from './helpers.js';

const shotgun = ARSENAL.find(gun => gun.id === 'shotgun');

function discharge(stanceBlend, adsBlend = 0, gap = null) {
  let kick, impulse, aims = 0;
  const rays = [];
  const spring = { nudge() {} };
  const player = {
    stanceBlend, adsBlend, controller: { grounded: true }, speedNorm: 0,
    pitchKick: spring, yawKick: spring, rollKick: spring,
    aimOrigin: out => out.set(0, 1.6, 0),
    forward(out) { aims++; return out.set(0, 0, -1); },
    addRecoil(pitch) { kick = pitch; }
  };
  const weapon = new Weapon({
    player, viewModel: { applyRecoil(value) { impulse = value; } },
    combat: { fireBullet({ direction }) { rays.push(direction.clone()); }, spawnMuzzleFlash() {}, ejectCasing() {} }
  });
  if (gap === null) weapon.equip(shotgun);
  else {
    weapon.shotIndex = 5;
    weapon.lastShotTime = 1 - gap;
  }
  const spread = weapon.currentSpread();
  weapon.fire(1);
  return { rays, kick, impulse, aims, spread, ammo: weapon.ammo };
}

test('one shotgun trigger uses one aim basis and covers equal areas of the hip and ADS cones', () => {
  for (const ads of [0, 1]) {
    const shot = discharge(.5, ads);
    expect(shot.rays).toEqual(discharge(.5, ads).rays);
    expect(shot.aims).toBe(1);
    expect(shot.ammo).toBe(shotgun.magSize - 1);
    expect(shot.rays).toHaveLength(shotgun.pellets);
    for (const [i, ray] of shot.rays.entries()) {
      expect(ray.length()).toBeCloseTo(1, 8);
      expect(ray.z).toBeLessThan(0);
      const r = Math.hypot(ray.x, ray.y) / (-ray.z * shot.spread);
      expect(Math.floor(r * r * shotgun.pellets)).toBe(i);
    }
  }
});

test('the recoil discount follows the stance spring and cannot overshoot', () => {
  const standing = discharge(0).kick;
  expect(standing).toBeGreaterThan(0);
  expect(discharge(.5).kick).toBeCloseTo(standing * .91, 9);
  expect(discharge(1).kick).toBeCloseTo(standing * .82, 9);
  expect(discharge(1.05).kick).toBe(discharge(1).kick);
});

test('recoil settles progressively after a burst without changing held-fire cadence', () => {
  const kick = gap => discharge(0, 0, gap).kick;
  expect(kick(.08)).toBe(kick(.12));
  expect(kick(.12)).toBeGreaterThan(kick(.23));
  expect(kick(.23)).toBeGreaterThan(kick(.32));
  expect(kick(.32)).toBe(kick(.5));
});

test('the weapon follows horizontal camera recoil across stance and ADS changes', () => {
  const base = discharge(0);
  expect(Math.abs(base.impulse.yaw)).toBeGreaterThan(0);
  for (const shot of [discharge(.5), discharge(1, 1)]) {
    for (const axis of ['yaw', 'lateral']) {
      expect(shot.impulse[axis] / base.impulse[axis]).toBeCloseTo(shot.kick / base.kick, 8);
    }
  }
});

test('pellets share the trigger freshness decision and the next trigger checks age again', () => {
  const packets = [];
  let reads = 0;
  const duel = Object.assign(Object.create(OnlineDuel.prototype), {
    game: { weapon: { spec: shotgun, totalShots: 1 }, player: {}, match: { elapsed: 10 } },
    viewStamp: 9.99, viewLife: 1, localLife: 1, remoteLife: 2, rival: { alive: true },
    motion: { latest: 8 }, seen: 7.99, firedAt: new Float64Array(64),
    room: { send: data => packets.push(data) },
    poseAge: () => ++reads === 1 ? .199 : .201
  });
  const eye = new Vector3(), ray = new Vector3(0, 0, -1);
  for (let i = 0; i < shotgun.pellets; i++) duel.fire(eye, ray, i);
  expect(packets.map(p => p.seen)).toEqual(Array(shotgun.pellets).fill(7.99));
  duel.game.weapon.totalShots++;
  duel.fire(eye, ray, 0);
  expect(packets.at(-1).seen).toBe(-1);
  expect(reads).toBe(2);
});

test('a reused movement packet overwrites flags and clocks without changing earlier wire snapshots', () => {
  const view = new DataView(new ArrayBuffer(POSE_BYTES));
  const pose = { life: 1, stamp: 3.01, p: [0, 0, 0], v: [0, 0, 1], yaw: 1, pitch: 0,
    lean: .5, reload: -1, time: 299, surface: 3, grounded: true, aiming: true, crouch: true };
  const sent = packPose(pose, 1, view).slice(0);
  const next = { ...pose, life: 2, stamp: 4.2, aiming: false, crouch: false, p: [1, 0, 2] };
  expect(packPose(next, 2, view)).toBe(view.buffer);
  expect(unpackPose(sent, 1)).toMatchObject(pose);
  expect(unpackPose(view.buffer, 2)).toMatchObject(next);
  expect(unpackPose(view.buffer, 1)).toBeNull();
});

test('uploaded district keeps culling bounds and updates transforms only once per frame', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3&dynres=0');
  const result = await page.evaluate(() => {
    const game = window.__game;
    game.loop.stop();
    const { scene, meshes, contacts } = game.world;
    const update = scene.updateMatrixWorld;
    const gl = game.renderer.getContext();
    const create = gl.createVertexArray;
    let updates = 0, bindings = 0;
    gl.createVertexArray = function() {
      bindings++;
      return create.call(this);
    };
    scene.updateMatrixWorld = function(force) {
      updates++;
      return update.call(this, force);
    };
    try {
      for (let i = 0; i < 4; i++) {
        game.player.yaw += Math.PI / 2;
        game._render(1 / 60, .5);
      }
    } finally {
      scene.updateMatrixWorld = update;
      gl.createVertexArray = create;
    }
    return {
      updates, bindings, uploaded: meshes.length > 100 && meshes.every(({ geometry: g }) =>
        g.boundingBox && g.boundingSphere && g.index.count && !g.index.array &&
        !g.attributes.position.array && !g.attributes.normal.array),
      pixelsReleased: contacts.image.data === null, draws: game.graph.stats.drawCalls
    };
  });
  expect(result).toMatchObject({ updates: 4, bindings: 0, uploaded: true, pixelsReleased: true });
  expect(result.draws).toBeGreaterThan(5);
  session.assertClean();
});
