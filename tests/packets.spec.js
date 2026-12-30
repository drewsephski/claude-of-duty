import { test, expect } from '@playwright/test';
import { packPose, unpackPose } from '../src/net/PosePacket.js';

test('movement preserves the rewind clock, animation and pose across rooms', () => {
  const pose = {
    type: 'pose', round: 8, life: 3, stamp: 187 + 1/120, surface: 7,
    grounded: true, sliding: true, crouch: true, sprinting: false, aiming: false,
    p: [1.125,.5,-8], v: [-1.5,0,7], yaw: 1.5, pitch: -.25, lean: -.75, reload: .5, time: 112.25
  };
  const packet = packPose(pose, pose.round);
  expect(packet.byteLength).toBe(60);
  expect(unpackPose(packet, 8)).toEqual(pose);
  expect(unpackPose(packet, 9)).toBeNull();
  expect(unpackPose(packet.slice(1), 8)).toBeNull();
  new DataView(packet).setUint8(7, 255);
  expect(unpackPose(packet, 8)).toBeNull();
});

test('a host rejects replayed shots and mismatched pellets without dropping a valid burst', async () => {
  const { OnlineDuel } = await import('../src/net/OnlineDuel.js');
  const { ARSENAL } = await import('../src/weapons/Arsenal.js');
  const { Vector3 } = await import('three');
  const gun = ARSENAL.find(g => g.id === 'shotgun');
  const duel = Object.create(OnlineDuel.prototype);
  let hits = 0;
  Object.assign(duel, {
    host: true, poseArrival: performance.now() / 1000, metrics: { rejected: {} }, poses: [], room: { ping: 25 }, history: { at: () => ({}) }, motion: { latest: 2 }, localLife: 1, shotNumber: 0, nextShot: 0,
    loadout: gun, eye: new Vector3(), direction: new Vector3(), shotOrigin: new Vector3(),
    position: new Vector3(), rival: { rig: { getMuzzle() {}, addRecoil() {} } },
    game: {
      world: { bvh: { occluded: () => false } }, match: { elapsed: 2 }, director: { onAgentFire() {} }, audio: { playGunshot() {} },
      combat: { spawnMuzzleFlash() {}, fireBullet() { hits++; } }
    }
  });
  const first = { gun: gun.id, shot: 1, pellet: 0, stamp: 2, seen: 1.93, seenLife: 1,
    p: [0,1.5,0], d: [0,0,1] };
  duel.receiveShot({ ...first, seen: 3 });
  duel.receiveShot({ ...first, stamp: .1 });
  expect(hits).toBe(0);
  duel.receiveShot(first);
  duel.receiveShot(first);
  duel.receiveShot({ ...first, pellet: 1, p: [1,1.5,0] });
  duel.receiveShot({ ...first, pellet: 1, shot: 2 });
  duel.receiveShot({ ...first, pellet: 1, seenLife: 2 });
  expect(hits).toBe(1);
  for (let pellet = 1; pellet < gun.pellets; pellet++) duel.receiveShot({ ...first, pellet });
  expect(hits).toBe(gun.pellets);
  duel.receiveShot({ ...first, shot: 2, stamp: 2.7, seen: 1.2 });
  expect(hits).toBe(gun.pellets);
  duel.motion.latest = 3.4;
  duel.history.at = () => null;
  duel.receiveShot({ ...first, shot: 3, stamp: 3.4 });
  expect(duel.shotNumber).toBe(3);
  expect(duel.metrics.rejected.history).toBe(1);
  duel.motion.latest = 4.1;
  duel.history.at = () => ({});
  duel.poseArrival -= .4;
  duel.receiveShot({ ...first, shot: 4, stamp: 4.1 });
  expect(duel.metrics.rejected['stale-shooter']).toBe(1);
  expect(hits).toBe(gun.pellets);
});
