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

test('the host resolves a last burst once and splits local, dead and prior-life rejections', async () => {
  const { OnlineDuel } = await import('../src/net/OnlineDuel.js');
  const { ARSENAL } = await import('../src/weapons/Arsenal.js');
  const { Vector3 } = await import('three');
  const gun = ARSENAL.find(g => g.id === 'carbine');
  const host = Object.create(OnlineDuel.prototype);
  const metrics = { rejected: {}, localRejected: {}, incomingRejected: {} };
  const player = { alive: true };
  let traces = 0;
  Object.assign(host, {
    host: true, metrics, poses: [], room: { round: 3, remoteReady: 3, ping: 50, send() {} },
    poseArrival: performance.now()/1000, history: { at: () => ({}) }, motion: { latest: 2 },
    localLife: 1, remoteLife: 2, shotNumber: 0, nextShot: 0, countdown: 0,
    firedAt: new Float64Array(64), loadout: gun, eye: new Vector3(), direction: new Vector3(),
    shotOrigin: new Vector3(), position: new Vector3(),
    rival: { alive: true, rig: { getMuzzle() {}, addRecoil() {} } },
    game: { player, weapon: { spec: gun, totalShots: 1 }, match: { elapsed: 2.1 },
      world: { bvh: { occluded: () => false } }, director: { onAgentFire() {} }, audio: { playGunshot() {} },
      combat: { spawnMuzzleFlash() {}, fireBullet() { traces++; player.alive = false; } } }
  });
  const attack = { life: 2, type: 'shot', gun: gun.id, shot: 1, pellet: 0, stamp: 2,
    seen: 2, seenLife: 1, p: [0,1.5,0], d: [0,0,1] };
  host.receive({ ...attack, life: 1 });
  host.receive(attack);
  host.receive({ ...attack, shot: 2, stamp: 2.01 });
  host.receive({ ...attack, shot: 3, stamp: 2.15 });
  host.rival.alive = false;
  host.receive({ ...attack, shot: 4, stamp: 2.3 });
  expect(host.fire(new Vector3(),new Vector3(0,0,1),0)).toBeNull();
  expect(traces).toBe(1);
  expect(metrics.incomingRejected).toEqual({ 'shooter-life': 1, cadence: 1, 'target-dead': 1, 'shooter-dead': 1 });
  expect(metrics.localRejected).toEqual({ 'target-dead': 1 });
});
