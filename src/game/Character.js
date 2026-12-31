import { inverseBind } from '../assets/FieldModels.js';
import * as THREE from 'three';
import { SeededRandom } from '../core/SeededRandom.js';
import { CharacterRig } from './CharacterRig.js';
import { buildSoldier, BONE, BONE_COUNT } from './CharacterGeometry.js';
import { Ragdoll, RD } from '../physics/Ragdoll.js';
import { RayHit } from '../physics/BVH.js';

/**
 * One AI soldier: rig, hitboxes, health and the mesh that draws it.
 *
 * The geometry is shared per team and the pose lives entirely in the bone
 * uniform, so adding a combatant costs one draw call and no extra memory.
 */

const HITBOX_DEFS = [
  { name: 'head', bone: BONE.HEAD, zone: 'head', a: RD.NECK, b: RD.HEAD, radius: 0.115, extend: 0.05 },
  { name: 'chest', bone: BONE.CHEST, zone: 'body', a: RD.CHEST, b: RD.NECK, radius: 0.20 },
  { name: 'abdomen', bone: BONE.PELVIS, zone: 'body', a: RD.PELVIS, b: RD.CHEST, radius: 0.185 },
  { name: 'upperarm_l', bone: BONE.UPPERARM_L, zone: 'limb', a: RD.SHOULDER_L, b: RD.ELBOW_L, radius: 0.075 },
  { name: 'forearm_l', bone: BONE.FOREARM_L, zone: 'limb', a: RD.ELBOW_L, b: RD.HAND_L, radius: 0.062 },
  { name: 'upperarm_r', bone: BONE.UPPERARM_R, zone: 'limb', a: RD.SHOULDER_R, b: RD.ELBOW_R, radius: 0.075 },
  { name: 'forearm_r', bone: BONE.FOREARM_R, zone: 'limb', a: RD.ELBOW_R, b: RD.HAND_R, radius: 0.062 },
  { name: 'thigh_l', bone: BONE.THIGH_L, zone: 'limb', a: RD.HIP_L, b: RD.KNEE_L, radius: 0.098 },
  { name: 'shin_l', bone: BONE.SHIN_L, zone: 'limb', a: RD.KNEE_L, b: RD.FOOT_L, radius: 0.078 },
  { name: 'thigh_r', bone: BONE.THIGH_R, zone: 'limb', a: RD.HIP_R, b: RD.KNEE_R, radius: 0.098 },
  { name: 'shin_r', bone: BONE.SHIN_R, zone: 'limb', a: RD.KNEE_R, b: RD.FOOT_R, radius: 0.078 }
];

// The visible body and the host's first-person rewind use the same anatomy.
export function createHitboxes() {
  return HITBOX_DEFS.map((d) => ({
    name: d.name, zone: d.zone, radius: d.radius,
    a: new THREE.Vector3(), b: new THREE.Vector3(), def: d
  }));
}

export function poseHitboxes(hitboxes, J) {
  for (const hb of hitboxes) {
    hb.a.copy(J[hb.def.a]);
    hb.b.copy(J[hb.def.b]);
    if (hb.def.extend) {
      _dir.subVectors(hb.b, hb.a);
      if (_dir.lengthSq() > 1e-8) hb.b.addScaledVector(_dir.normalize(), hb.def.extend);
    }
  }
}

const _inverse = new THREE.Matrix4();
const _local = new THREE.Vector3();
const _geometryCache = new Map();

export function soldierGeometry(team, variant, weaponId = null) {
  const key = `${team}:${variant}:${weaponId}`;
  let geo = _geometryCache.get(key);
  if (!geo) {
    // Cosmetic cache hits must never advance a bot's gameplay RNG.
    const seed = 131 + variant * 31 + team.charCodeAt(0);
    geo = {
      near: buildSoldier(team, variant, new SeededRandom(seed), false, weaponId),
      far: buildSoldier(team, variant, new SeededRandom(seed), true, weaponId)
    };
    _geometryCache.set(key, geo);
  }
  return geo;
}

export class Character {
  constructor({ id, team, variant, factory, bvh, prevViewProjection, shadowSystem }) {
    this.id = id;
    this.team = team;
    this.alive = true;
    this.onDamaged = this.onNearMiss = this.onKilled = null;
    this.health = 100;
    this.maxHealth = 100;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    /** Centre of the broad-phase sphere; the body, not the feet. */
    this.boundsCenter = new THREE.Vector3();
    this.previousHead = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.stance = 'stand';
    this.aiming = true;
    this.boundsRadius = 1.15;
    this.hitFlash = 0;
    this.deathTime = -1;
    this.lastDamageFrom = null;

    this.rig = new CharacterRig((x, z) => this._groundAt(x, z));
    this.ragdoll = new Ragdoll(bvh);
    this.bvh = bvh;

    this.hitboxes = createHitboxes();

    this.variant = variant ?? 0;
    this.models = soldierGeometry(team, this.variant);
    this.material = factory.createCharacter(prevViewProjection);
    this.mesh = new THREE.Mesh(this.models.near, this.material);
    // Bones produce world positions. Each instance needs its own bounds,
    // independent of the shared geometry in bind space.
    this.mesh.boundingSphere = new THREE.Sphere(this.boundsCenter, 1.5);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 2;

    this._prevBones = [];
    for (let i = 0; i < BONE_COUNT; i++) this._prevBones.push(new THREE.Matrix4());
    this._bones = this._prevBones.map(() => new THREE.Matrix4());
    this._lastTick = this._bones.map(() => new THREE.Matrix4());
    this._display = this._bones.map(() => new THREE.Matrix4());
    this.material.uniforms.uBones.value = this._bones;
    this.material.uniforms.uPrevBones.value = this._prevBones;
    if (shadowSystem) {
      this.shadowMaterial = shadowSystem.createSkinnedMaterial(this.material.uniforms.uBones);
      this.mesh.userData.shadowMaterial = this.shadowMaterial;
      this.mesh.userData.shadowProxy = this.models.far;
    }
  }

  equip(weaponId) {
    this.models = soldierGeometry(this.team, this.variant, weaponId);
    this.mesh.geometry = this.models.near;
    this.mesh.userData.shadowProxy = this.models.far;
    this.rig.weaponId = weaponId;
  }

  spawn(position, yaw) {
    this.position.copy(position);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.health = this.maxHealth;
    this.alive = true;
    this.deathTime = -1;
    this.hitFlash = 0;
    this.ragdoll.deactivate();
    this.bledOut = false;
    this.material.uniforms.uWound.value.w = -1;
    this.mesh.visible = true;
    this.rig.reset();
    // A render can precede the first physics tick, especially on a restart.
    // Seed the palette, motion history and hitboxes at the spawn point.
    this._poseHistory = false;
    this.update(0, { yaw, pitch: 0, stance: 'stand', aiming: true });
  }

  applyDamage(amount, info) {
    if (!this.alive) return false;
    this.health -= amount;
    this.hitFlash = Math.min(1, this.hitFlash + 0.55);
    this.lastDamageFrom = info.source ?? null;
    this.onDamaged?.(amount, info);

    if (info.point && info.part) {
      // Keep the stain fixed to the struck limb as the pose changes.
      const index = HITBOX_DEFS.find(hit => hit.name === info.part)?.bone;
      if (index !== undefined) {
        _local.copy(info.point).applyMatrix4(_inverse.copy(this._bones[index]).invert());
        this.material.uniforms.uWound.value.set(_local.x, _local.y, _local.z, index);
      }
    }
    if (info.direction) {
      this.rig.addHitReaction(info.direction.x, info.direction.z, Math.min(0.35, amount * 0.006));
    }
    if (this.health <= 0) {
      this.kill(info);
      return true;
    }
    return false;
  }

  kill(info) {
    if (!this.alive) return;
    this.alive = false;
    this.deathTime = 0;
    const impulse = _impulse.set(0, 0, 0);
    if (info?.direction) {
      impulse.copy(info.direction).multiplyScalar(info.impulse ?? 4);
      impulse.y += info.zone === 'head' ? 0.38 : 0.15;
    }
    this.ragdoll.activate(
      (index, out) => this.rig.getJoint(index, out),
      this.velocity,
      info?.point ?? this.position,
      impulse
    );
    this.onKilled?.(info);
  }

  /**
   * @param dt seconds
   * @param {object} [control] Movement, aim and stance from the AI
   */
  update(dt, control) {
    this.hitFlash = Math.max(0, this.hitFlash - dt * 3.2);
    this.material.uniforms.uHitFlash.value = this.hitFlash * this.hitFlash;

    if (this.alive) {
      this.yaw = control.yaw;
      this.pitch = control.pitch;
      this.stance = control.stance;
      this.aiming = control.aiming;
      this.previousHead.copy(this.rig.joints[RD.HEAD]);
      this.rig.root.copy(this.position);

      this.rig.update(dt, {
        velocity: this.velocity,
        yaw: this.yaw,
        pitch: this.pitch,
        stance: this.stance,
        aiming: this.aiming,
        peek: control.peek,
        grounded: control.grounded, sliding: control.sliding, sprinting: control.sprinting,
        reloadPhase: control.reloadPhase
      });
    } else {
      this.deathTime += dt;
      this.ragdoll.step(dt);
      this.rig.setFromRagdoll(this.ragdoll);
      this.position.copy(this.rig.joints[RD.PELVIS]);
      // Bodies stay as cover and scenery; they only fade out very late.
      if (this.deathTime > 45) this.mesh.visible = false;
    }

    const scratch = this._lastTick;
    this._lastTick = this._bones;
    this._bones = scratch;
    this.material.uniforms.uBones.value = this._bones;
    for (let i = 0; i < BONE_COUNT; i++) {
      this._bones[i].multiplyMatrices(this.rig.matrices[i], inverseBind[i]);
    }

    // On the first pose after a spawn there is no history, and an identity
    // previous pose would smear the whole body across the motion buffer.
    if (this._poseHistory === false) {
      this.previousHead.copy(this.rig.joints[RD.HEAD]);
      for (let i = 0; i < BONE_COUNT; i++) this._lastTick[i].copy(this._bones[i]);
      this.commitPose();
      this._poseHistory = true;
    }

    this._updateHitboxes();
  }

  selectDetail(camera) {
    // Projected size keeps scoped opponents detailed. Hysteresis prevents
    // rapid switching when the player stands on the transition distance.
    const distanceSq = camera.position.distanceToSquared(this.boundsCenter);
    const limit = this.mesh.geometry === this.models.near ? 21 : 18;
    const threshold = limit * camera.projectionMatrix.elements[5];
    this.mesh.geometry = distanceSq > threshold * threshold ? this.models.far : this.models.near;
  }

  // Sample the same two 120 Hz ticks as the camera. Interpolate skinned
  // vertex positions by blending their transforms, including for shadows.
  // Keep the simulation matrices untouched for hit tests and wound placement.
  interpolatePose(alpha) {
    for (let i = 0; i < BONE_COUNT; i++) {
      const from = this._lastTick[i].elements, to = this._bones[i].elements;
      const out = this._display[i].elements;
      for (let k = 0; k < 16; k++) out[k] = from[k] + alpha * (to[k] - from[k]);
    }
    this.material.uniforms.uBones.value = this._display;
  }

  // Motion vectors compare displayed frames, even when a frame spans
  // several simulation steps or none at all.
  commitPose() {
    const displayed = this.material.uniforms.uBones.value;
    for (let i = 0; i < BONE_COUNT; i++) this._prevBones[i].copy(displayed[i]);
  }

  _groundAt(x, z) {
    _rayOrigin.set(x, this.position.y + .26, z);
    const hit = this.bvh.raycast(_rayOrigin, _down, .55, _groundHit);
    return hit.hit ? hit.point.y : this.position.y;
  }

  _updateHitboxes() {
    poseHitboxes(this.hitboxes, this.rig.joints);

    // Bounding sphere for the broad phase, derived from the hitboxes it is
    // meant to bound.
    //
    // It used to be a fixed 1.15m radius centred on `position` — which is the
    // root, on the ground. A standing soldier is 1.8m tall, so a level shot at
    // chest or head height passes about 1.3m from that centre and was rejected
    // before a single capsule was tested. Torso and head shots were being
    // discarded by the cheap early-out; what still connected were rounds that
    // spread low enough to pass near the feet. Centring it on the body and
    // sizing it to reach every capsule end is the whole fix.
    _min.set(Infinity, Infinity, Infinity);
    _max.set(-Infinity, -Infinity, -Infinity);
    for (const hb of this.hitboxes) {
      _min.min(hb.a).min(hb.b);
      _max.max(hb.a).max(hb.b);
    }
    this.boundsCenter.addVectors(_min, _max).multiplyScalar(0.5);
    // Half the diagonal reaches every endpoint; the fattest capsule radius
    // covers the flesh hanging off them.
    this.boundsRadius = _max.distanceTo(_min) * 0.5 + 0.21;
    this.mesh.boundingSphere.radius = this.boundsRadius + .6;
  }

  /** Eye position used by AI line-of-sight and by the audio listener. */
  // Visibility queries use the live tick. HUD markers follow the same
  // interpolated head as the displayed mesh.
  getEyePosition(out, alpha = 1) {
    const head = this.rig.joints[RD.HEAD];
    return alpha === 1 ? out.copy(head) : out.lerpVectors(this.previousHead, head, alpha);
  }

  dispose() {
    this.material.dispose();
    this.shadowMaterial?.dispose();
  }
}

export function disposeSharedCharacterGeometry() {
  for (const { near, far } of _geometryCache.values()) {
    near.dispose();
    far.dispose();
  }
  _geometryCache.clear();
}

const _impulse = new THREE.Vector3();
const _rayOrigin = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);
const _dir = new THREE.Vector3();
const _min = new THREE.Vector3();
const _max = new THREE.Vector3();
const _groundHit = new RayHit();
