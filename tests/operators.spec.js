import { test, expect } from '@playwright/test';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { Agent, AI_STATE } from '../src/ai/Agent.js';
import { SeededRandom } from '../src/core/SeededRandom.js';
import { Character, disposeSharedCharacterGeometry } from '../src/game/Character.js';
import { BONE, BONE_COUNT } from '../src/game/CharacterGeometry.js';
import { CharacterRig } from '../src/game/CharacterRig.js';
import { PlayerTarget } from '../src/game/PlayerTarget.js';
import { RD } from '../src/physics/Ragdoll.js';
import { LAYER } from '../src/world/MaterialLibrary.js';
import { MaterialFactory } from '../src/render/Materials.js';

const dt = 1 / 60;
const standing = { yaw: 0, pitch: 0, stance: 'stand', aiming: true, velocity: new Vector3() };

test('a planted boot holds its world contact and settles on uneven ground', () => {
  let probes = 0;
  const rig = new CharacterRig(x => { probes++; return x < 0 ? .09 : 0; });
  const velocity = new Vector3(0, 0, -2.2);
  const foot = rig.joints[RD.FOOT_L];
  let planted, lift = 0, contacts = 0, drift = 0;
  for (let i = 0; i < 180; i++) {
    rig.root.addScaledVector(velocity, dt);
    rig.update(dt, { ...standing, velocity });
    if (i < 60) continue;
    lift = Math.max(lift, foot.y - .133);
    if (rig.cycle < .48) {
      if (planted) drift = Math.max(drift, planted.distanceTo(foot));
      else { planted = foot.clone(); contacts++; }
    } else planted = null;
  }
  expect(contacts).toBeGreaterThan(2);
  expect(drift).toBeLessThan(.001);
  expect(lift).toBeGreaterThan(.08);

  for (let i = 0; i < 90; i++) rig.update(dt, { ...standing, stance: 'crouch' });
  expect(foot.y).toBeCloseTo(.133);
  expect(rig.joints[RD.FOOT_R].y).toBeCloseTo(.043);
  const idleProbes = probes;
  for (let i = 0; i < 60; i++) rig.update(dt, { ...standing, stance: 'crouch' });
  expect(probes).toBe(idleProbes);
  expect(rig.matrices.every(m => m.elements.every(Number.isFinite))).toBe(true);
});

test('the support hand extracts the magazine and seats it before firing', () => {
  const rig = new CharacterRig();
  const mag = rig.matrices[BONE.MAGAZINE], weapon = rig.matrices[BONE.WEAPON];
  const relative = new Matrix4();
  const travel = () => new Vector3().setFromMatrixPosition(relative.copy(weapon).invert().multiply(mag)).length();
  rig.update(dt, standing);
  expect(travel()).toBeCloseTo(0);
  rig.update(dt, { ...standing, aiming: false, reloadPhase: .46 });
  expect(travel()).toBeGreaterThan(.15);
  const grip = new Vector3(0, -.126, -.146).applyMatrix4(mag);
  expect(grip.distanceTo(rig.joints[RD.HAND_L])).toBeLessThan(.04);
  rig.update(dt, { ...standing, reloadPhase: .82 });
  expect(travel()).toBeCloseTo(0);
});

test('taking cover during a reload neither resets nor strands the magazine', () => {
  const agent = new Agent({ character: { health: 35 }, rng: new SeededRandom(23) });
  let starts = 0;
  agent.onReload = () => starts++;
  agent.ammo = 0;
  agent.reserve = 17;
  agent._think(dt, {});
  expect(agent.state).toBe(AI_STATE.RELOAD);
  agent._think(1, {});
  agent.onDamaged({});
  agent.hasCover = true;
  expect(agent.state).toBe(AI_STATE.SEEK_COVER);
  agent._think(1, {});
  expect(agent.ammo).toBe(0);
  agent._think(.4, {});
  expect([agent.ammo, agent.reserve, agent.reloadTimer, starts]).toEqual([17, 0, 0, 1]);
  expect(agent.state).toBe(AI_STATE.SEEK_COVER);
});

test('an opponent tracks a crouched chest and switches to the exposed head behind cover', () => {
  const player = new PlayerTarget({
    alive: true, eye: new Vector3(0, 1.09, -10),
    controller: { position: new Vector3(0, 0, -10), height: 1.21, velocity: new Vector3() }
  });
  player.sync();
  const agent = new Agent({ character: {}, rng: new SeededRandom(7) });
  let barrier = 0;
  agent.canSee = point => point.y > barrier;
  expect(agent.sense(dt, [player])).toBe(true);
  expect(agent.lastSeenAim.y).toBeCloseTo(.77);
  barrier = .95;
  expect(agent.sense(dt, [player])).toBe(true);
  expect(agent.lastSeenAim.y).toBeCloseTo(1.09);
  barrier = 1.2;
  expect(agent.sense(dt, [player])).toBe(false);
});

test('distance geometry preserves the rig, scoped detail and previous rendered pose', () => {
  const factory = new MaterialFactory({}, {});
  const bvh = { raycast: () => ({ hit: false }) };
  const character = new Character({ team: 'B', variant: 3, factory, bvh });
  const camera = new PerspectiveCamera(70, 1, .1, 200);
  const { near, far } = character.models;
  expect(far.index.count).toBeLessThan(near.index.count * .4);
  for (const geometry of [near, far]) {
    expect(new Set(geometry.attributes.aBone.array).size).toBe(BONE_COUNT);
    expect(geometry.attributes.normal.array.every(Number.isFinite)).toBe(true);
    const { aBlend, aBone, aLayer } = geometry.attributes;
    const equipment = new Map();
    for (let i = 0; i < aLayer.count; i++) {
      const layer = aLayer.getX(i);
      if (![LAYER.PACK, LAYER.FLASK, LAYER.TORCH].includes(layer)) continue;
      if (!equipment.has(layer)) equipment.set(layer, new Set());
      equipment.get(layer).add(aBone.getX(i));
    }
    expect(equipment.get(LAYER.PACK)).toEqual(new Set([BONE.CHEST]));
    expect(equipment.get(LAYER.FLASK)).toEqual(geometry === near ? new Set([BONE.PELVIS]) : undefined);
    expect(equipment.get(LAYER.TORCH)).toEqual(geometry === near ? new Set([BONE.WEAPON]) : undefined);
    let blended = 0;
    for (let i = 0; i < aBlend.count; i++) {
      const joint = aBlend.getX(i), weight = aBlend.getY(i);
      if (!weight) continue;
      if (joint >= BONE_COUNT || joint === aBone.getX(i) || weight > 128) {
        throw new Error(`Invalid skin influence on vertex ${i}`);
      }
      blended++;
    }
    expect(blended).toBeGreaterThan(100);
  }
  character.spawn(new Vector3(0, 0, -60), 0);
  const { uBones, uPrevBones } = character.material.uniforms;
  expect(uBones.value[BONE.PELVIS].elements[14]).toBeCloseTo(-60);
  expect(uBones.value.every((matrix, i) => matrix.equals(uPrevBones.value[i]))).toBe(true);
  expect(character.hitboxes[0].a.y).toBeGreaterThan(1);
  character.update(dt, standing);
  character.selectDetail(camera);
  expect(character.mesh.geometry).toBe(far);
  const previous = character.material.uniforms.uPrevBones.value[BONE.PELVIS];
  character.position.x = 1;
  character.update(dt, standing);
  character.update(dt, standing);
  expect(previous.elements[12]).toBe(0);
  character.commitPose();
  expect(previous.elements[12]).toBe(1);
  const previousHead = character.getEyePosition(new Vector3());
  character.position.x = 1.04;
  character.update(dt, standing);
  character.interpolatePose(.25);
  expect(uBones.value[BONE.PELVIS].elements[12]).toBeCloseTo(1.01);
  const marker = character.getEyePosition(new Vector3(), .25);
  expect(marker.distanceTo(previousHead.lerp(character.getEyePosition(new Vector3()), .25))).toBeCloseTo(0);
  expect(previous.elements[12]).toBe(1);
  character.spawn(new Vector3(0, 0, -60), 0);
  character.interpolatePose(.25);
  expect(uBones.value[BONE.PELVIS].elements[12]).toBe(0);
  camera.fov = 15;
  camera.updateProjectionMatrix();
  character.selectDetail(camera);
  expect(character.mesh.geometry).toBe(near);
  expect(character.mesh.boundingSphere.containsPoint(character.rig.joints[RD.HEAD])).toBe(true);
  character.dispose();
  disposeSharedCharacterGeometry();
});


test('the patrol rifle swings with the stride and settles on the sight line before firing', () => {
  const rig = new CharacterRig();
  const velocity = new Vector3(0, 0, -3);
  const aim = () => new Vector3(0, 0, -1).transformDirection(rig.matrices[BONE.WEAPON]);
  const samples = [];
  for (let i = 0; i < 120; i++) {
    rig.root.addScaledVector(velocity, dt);
    rig.update(dt, { ...standing, velocity, aiming: false });
    if (i > 60) samples.push(aim().x);
  }
  expect(aim().y).toBeLessThan(-.2);
  expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(.06);
  for (let i = 0; i < 10; i++) rig.update(dt, standing);
  expect(rig.aimBlend).toBeGreaterThan(.78);
  expect(aim().distanceTo(new Vector3(0, 0, -1))).toBeLessThan(.001);
});

test('crossing the yaw seam eases the shoulders without dragging an aimed rifle off target', () => {
  const rig = new CharacterRig();
  const yaw = -Math.PI + .04;
  for (let i = 0; i < 60; i++) rig.update(dt, { ...standing, yaw: Math.PI - .04 });
  rig.update(dt, { ...standing, yaw });
  expect(rig.turnLag).toBeGreaterThan(.05);
  expect(rig.turnLag).toBeLessThan(.08);
  const muzzle = new Vector3(), forward = new Vector3();
  rig.getMuzzle(muzzle, forward);
  expect(forward.distanceTo(new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)))).toBeLessThan(.001);
  for (let i = 0; i < 40; i++) rig.update(dt, { ...standing, yaw });
  expect(Math.abs(rig.turnLag)).toBeLessThan(.001);
});

test('operators push into a start, brace on braking and regain balance', () => {
  const rig = new CharacterRig();
  const run = { ...standing, velocity: new Vector3(0, 0, -4) };
  for (let i = 0; i < 9; i++) rig.update(dt, run);
  const start = rig.lean;
  for (let i = 0; i < 90; i++) rig.update(dt, run);
  expect(start).toBeGreaterThan(rig.lean + .04);
  for (let i = 0; i < 9; i++) rig.update(dt, standing);
  expect(rig.lean).toBeLessThan(-.04);
  for (let i = 0; i < 90; i++) rig.update(dt, standing);
  expect(rig.lean).toBeCloseTo(0, 3);
});
