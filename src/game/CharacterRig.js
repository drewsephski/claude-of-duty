import { LEAN_DROP, LEAN_OFFSET } from './Lean.js';
import * as THREE from 'three';
import { BONE, BONE_COUNT, BONE_LENGTH } from './CharacterGeometry.js';
import { Footwork } from './Footwork.js';
import { RD } from '../physics/Ragdoll.js';
import { pumpStroke, RECEIVER_OFFSET } from '../weapons/WeaponGeometry.js';
import { damp } from '../core/Spring.js';

/**
 * Procedural animation rig. There are no clips: every pose is solved each
 * frame from the character's velocity, stance and aim, then the limbs are
 * placed with two-bone IK so the feet land on the ground and both hands stay
 * welded to the carbine.
 *
 * The rig exposes joint positions in the same index order the ragdoll uses, so
 * death is a straight handoff: the solver takes over from the animated pose
 * with no popping.
 */

const JOINT_COUNT = 16;

// Which two joints define each bone's segment, and the extra joint used to
// resolve roll. Bone-local +Y points from `from` toward `to`.
const BONE_JOINTS = [
  [BONE.PELVIS, RD.PELVIS, RD.CHEST],
  [BONE.CHEST, RD.CHEST, RD.NECK],
  [BONE.HEAD, RD.NECK, RD.HEAD],
  [BONE.UPPERARM_L, RD.SHOULDER_L, RD.ELBOW_L],
  [BONE.FOREARM_L, RD.ELBOW_L, RD.HAND_L],
  [BONE.UPPERARM_R, RD.SHOULDER_R, RD.ELBOW_R],
  [BONE.FOREARM_R, RD.ELBOW_R, RD.HAND_R],
  [BONE.THIGH_L, RD.HIP_L, RD.KNEE_L],
  [BONE.SHIN_L, RD.KNEE_L, RD.FOOT_L],
  [BONE.THIGH_R, RD.HIP_R, RD.KNEE_R],
  [BONE.SHIN_R, RD.KNEE_R, RD.FOOT_R]
];

const SHOULDER_X = 0.185;
const HIP_X = 0.105;
const STANCE_HEIGHT = { stand: 0.865, crouch: 0.60, prone: 0.30 };

/** Two-bone IK: place `mid` so the chain root→mid→end has the given lengths. */
function solveIK(root, end, l1, l2, poleDir, out) {
  _d.subVectors(end, root);
  let dist = _d.length();
  const maxReach = (l1 + l2) * 0.999;
  if (dist > maxReach) { dist = maxReach; _d.setLength(maxReach); }
  if (dist < 1e-4) { dist = 1e-4; _d.set(0, -1e-4, 0); }
  _d.multiplyScalar(1 / dist);

  // Distance from root to the projection of the mid joint on the root→end line.
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const hSq = l1 * l1 - a * a;
  const h = hSq > 0 ? Math.sqrt(hSq) : 0;

  // Orthogonalise the pole against the chain so the bend plane is stable.
  _pole.copy(poleDir).addScaledVector(_d, -poleDir.dot(_d));
  if (_pole.lengthSq() < 1e-8) {
    _pole.set(_d.z, 0, -_d.x);
    if (_pole.lengthSq() < 1e-8) _pole.set(1, 0, 0);
  }
  _pole.normalize();

  out.copy(root).addScaledVector(_d, a).addScaledVector(_pole, h);
  return out;
}

export class CharacterRig {
  constructor(groundAt = (x, z) => 0) {
    this.joints = [];
    for (let i = 0; i < JOINT_COUNT; i++) this.joints.push(new THREE.Vector3());
    this.matrices = [];
    for (let i = 0; i < BONE_COUNT; i++) this.matrices.push(new THREE.Matrix4());

    this.weaponId = null;
    this.root = new THREE.Vector3();
    this.feet = [new Footwork(-1), new Footwork(1)];
    this.groundAt = groundAt;
    this._weapon = new THREE.Matrix4();
    this._aimDir = new THREE.Vector3(0, 0, -1);
    this.hitLean = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.yaw = 0;
    this.turnLag = 0;
    this.pitch = 0;
    this.stanceHeight = STANCE_HEIGHT.stand;

    // gait state
    this.cycle = 0;
    this.speed = 0;
    this.air = this.slide = this.sprint = this.landing = this.fallSpeed = 0;
    this.strideScale = 0;
    this.lean = 0;
    this.leanSide = 0;
    this.strafe = 0;
    this.peek = 0;
    this.pumpTime = 1;
    this.pump = 0;
    this.momentumX = 0;
    this.momentumZ = 0;
    this.bobY = 0;
    this.breathPhase = 0;
    this.scanYaw = 0;
    this.torsoTwist = 0;
    this.aimBlend = 1;      // 1 = weapon up at the shoulder, 0 = lowered
    this.fireKick = 0;
    this.magTravel = 0;
    this.reloadPhase = -1;
    this.hitLean.set(0, 0, 0);
    this.strideLength = 1;
    for (const foot of this.feet) foot.reset();
  }

  /**
   * @param dt          seconds
   * @param {object} opts
   * @param opts.velocity   world-space planar velocity
   * @param opts.yaw        facing yaw (radians, 0 = -Z)
   * @param opts.pitch      aim pitch
   * @param opts.stance     'stand' | 'crouch' | 'prone'
   * @param {number} [opts.peek] signed fraction of a full lean
   * @param {boolean} [opts.grounded]
   * @param {boolean} [opts.sliding]
   * @param {boolean} [opts.sprinting]
   * @param opts.aiming     weapon shouldered
   * @param {number} [opts.reloadPhase] fraction of reload, or -1
   */
  update(dt, opts, buildMatrices = true) {
    const vel = opts.velocity;
    const planar = Math.hypot(vel.x, vel.z);
    this.reloadPhase = opts.reloadPhase ?? -1;
    this.speed = damp(this.speed, planar, 12, dt);
    // Absorb quick changes of facing in the shoulders. Spawn snaps and
    // teleports reset the lag, and crossing +/-pi follows the short arc.
    const delta = opts.yaw - this.yaw;
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
    const lag = Math.abs(turn) > .8 ? 0 : THREE.MathUtils.clamp(this.turnLag + turn, -.34, .34);
    this.turnLag = damp(lag, 0, 10, dt);
    this.yaw = opts.yaw;
    this.pitch = damp(this.pitch, opts.pitch, 16, dt);

    const airborne = opts.grounded === false;
    this.air = damp(this.air, airborne ? 1 : 0, 16, dt);
    this.slide = damp(this.slide, opts.sliding ? 1 : 0, 15, dt);
    this.sprint = damp(this.sprint, opts.sprinting ? 1 : 0, 12, dt);
    this.landing = damp(this.landing, 0, 12, dt);
    if (airborne) this.fallSpeed = Math.max(this.fallSpeed, -vel.y);
    else if (this.fallSpeed) {
      this.landing = THREE.MathUtils.smoothstep(this.fallSpeed, 1.5, 6);
      this.fallSpeed = 0;
    }
    const targetHeight = (STANCE_HEIGHT[opts.stance] ?? STANCE_HEIGHT.stand)
      - .17 * this.slide - .22 * this.landing;
    this.stanceHeight = damp(this.stanceHeight, targetHeight, 9, dt);
    this.aimBlend = damp(this.aimBlend, opts.aiming ? 1 : 0.35, 8, dt);

    // Stride length grows with speed the way real gait
    // does: doubling speed lengthens the stride more than it quickens it.
    this.strideLength = .83 + Math.min(this.speed, 6) * .135;
    const freq = this.speed > .05 ? this.speed / this.strideLength : 0;
    const gait = (1 - this.air) * (1 - this.slide);
    this.cycle = (this.cycle + freq * gait * dt) % 1;
    this.strideScale = damp(this.strideScale, Math.min(planar / 5.2, 1) * gait, 7, dt);

    // Body lean into acceleration, and a sideways lean when strafing.
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const fwdSpeed = vel.x * fx + vel.z * fz;
    const sideSpeed = vel.x * -fz + vel.z * fx;
    // Lead a lateral cut with the hips. Keep the sights and held weapon
    // facing the target, with the same articulated pose for host rewind.
    const lateral = sideSpeed / Math.max(3, planar);
    this.strafe = damp(this.strafe, lateral * (1 - this.air), 14, dt);
    // A short velocity history in world space isolates starts, braking and
    // cuts without mistaking a turn in place for lateral acceleration.
    this.momentumX = damp(this.momentumX, vel.x, 6, dt);
    this.momentumZ = damp(this.momentumZ, vel.z, 6, dt);
    const dx = vel.x - this.momentumX, dz = vel.z - this.momentumZ;
    const drive = dx * fx + dz * fz, cut = dz * fx - dx * fz;
    const pitch = THREE.MathUtils.clamp(fwdSpeed * .028 + drive * .04, -.18, .28);
    const bank = THREE.MathUtils.clamp(-sideSpeed * .021 + cut * .065, -.18, .18);
    this.lean = damp(this.lean, pitch, 13, dt);
    this.peek = opts.peek ?? 0;
    this.leanSide = damp(this.leanSide, bank, 12, dt);

    if (this.weaponId === 'shotgun') {
      this.pumpTime += dt;
      this.pump = pumpStroke(this.pumpTime);
    }
    this.fireKick = damp(this.fireKick, 0, 19, dt);
    this.hitLean.multiplyScalar(Math.max(0, 1 - dt * 5));

    this.fallen = false;
    this._solvePose(dt, vel);
    if (buildMatrices) this._buildMatrices();
  }

  addRecoil(amount = 1) {
    this.fireKick = Math.min(1.7, this.fireKick + amount);
    this.pumpTime = 0;
  }
  addHitReaction(dirX, dirZ, amount) {
    this.hitLean.x += dirX * amount;
    this.hitLean.z += dirZ * amount;
  }

  _solvePose(dt, velocity) {
    const J = this.joints;
    const yaw = this.yaw;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    // Same basis the camera uses: yaw rotates the -Z forward axis about +Y.
    const fwd = _fwd.set(-sy, 0, -cy);
    const right = _right.set(cy, 0, -sy);
    const up = _up.set(0, 1, 0);

    const cycle = this.cycle * Math.PI * 2;
    const bounce = (-.048 - Math.cos(cycle * 2) * .029) * this.strideScale;
    const sway = -Math.sin(cycle) * .026 * this.strideScale;
    this.bobY = damp(this.bobY, bounce, 20, dt);

    // ------------------------------------------------------------- torso
    this.breathPhase += dt * (1.57 + this.strideScale * 1.6);
    const breathing = Math.sin(this.breathPhase);
    // A relaxed patrol shifts weight between planted feet and scans the
    // lane. Fade to a steady cheek weld before aiming or reloading.
    const relaxed = (1 - this.aimBlend) * (1 - this.strideScale * .68);
    const balance = relaxed * Math.sin(this.breathPhase * .53);
    const scan = .27 * Math.sin(this.breathPhase * .83) + .11 * Math.sin(this.breathPhase * 1.51);
    this.scanYaw = damp(this.scanYaw, this.reloadPhase >= 0 ? 0 : relaxed * scan, 12, dt);
    const crouch = 1 - THREE.MathUtils.smoothstep(this.stanceHeight, .55, .86);
    const spinePitch = this.lean - .43 * this.slide + .11 * this.landing + .10 * this.aimBlend + .28 * crouch - breathing * .009;
    const peek = this.peek;
    const hipY = this.root.y + this.stanceHeight + this.bobY + breathing * 0.004 - this.fireKick * 0.012;
    _pelvis.copy(this.root)
      .addScaledVector(right, sway + .032 * balance + .075 * peek)
      .addScaledVector(fwd, -.137 * crouch)
      .setY(hipY);
    J[RD.PELVIS].copy(_pelvis);

    // Chest sits above the pelvis, leaning with acceleration and counter-
    // rotating against the stride so the shoulders swing opposite the hips.
    const twistTarget = Math.cos(cycle) * .18 * this.strideScale + this.aimBlend * .27 - this.turnLag * .72;
    this.torsoTwist = damp(this.torsoTwist, twistTarget, 12, dt);
    const spineLen = BONE_LENGTH[BONE.PELVIS];
    _chest.copy(_pelvis)
      .addScaledVector(up, spineLen * Math.cos(spinePitch))
      .addScaledVector(fwd, spineLen * Math.sin(spinePitch))
      .addScaledVector(right, spineLen * Math.sin(this.leanSide) + .175 * peek)
      .addScaledVector(this.hitLean, .14);
    J[RD.CHEST].copy(_chest);

    const neckLen = BONE_LENGTH[BONE.CHEST];
    _neck.copy(_chest)
      .addScaledVector(right, .15 * peek)
      .addScaledVector(up, neckLen * .94 - LEAN_DROP * Math.abs(peek))
      .addScaledVector(fwd, neckLen * (0.20 + this.lean * 0.5));
    J[RD.NECK].copy(_neck);

    // Head tracks the aim pitch but only partially, like a real shooter who
    // keeps their head more level than their weapon.
    const headLen = BONE_LENGTH[BONE.HEAD];
    const headPitch = this.pitch * .55 + .048 * relaxed * breathing;
    J[RD.HEAD].copy(_neck)
      .addScaledVector(right, -headLen * this.leanSide * .45 + (LEAN_OFFSET - .4) * peek)
      .addScaledVector(up, headLen * Math.cos(headPitch))
      .addScaledVector(fwd, -headLen * Math.sin(headPitch) * 0.6 + headLen * 0.10);

    // Shoulders and hips as offsets from their spine joints, twisted.
    const shoulderTwist = this.torsoTwist + .034 * balance;
    const hipTwist = -this.torsoTwist * .6 - this.turnLag - .34 * this.strafe;
    const roll = (.012 * Math.sin(cycle - .32) * this.strideScale + .026 * this.turnLag)
      * (1 - .6 * this.aimBlend) - .11 * this.leanSide - .17 * peek;
    _offset(J[RD.SHOULDER_L], _chest, right, fwd, up, -SHOULDER_X, .15 - roll, shoulderTwist);
    _offset(J[RD.SHOULDER_R], _chest, right, fwd, up, SHOULDER_X, .15 + roll, shoulderTwist);
    _offset(J[RD.HIP_L], _pelvis, right, fwd, up, -HIP_X, 0.0, hipTwist);
    _offset(J[RD.HIP_R], _pelvis, right, fwd, up, HIP_X, 0.0, hipTwist);

    // ------------------------------------------------------------- legs
    const legLen = BONE_LENGTH[BONE.THIGH_L];
    const shinLen = BONE_LENGTH[BONE.SHIN_L];
    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? -1 : 1;
      const hip = s === 0 ? J[RD.HIP_L] : J[RD.HIP_R];
      const knee = s === 0 ? J[RD.KNEE_L] : J[RD.KNEE_R];
      const foot = s === 0 ? J[RD.FOOT_L] : J[RD.FOOT_R];
      this.feet[s].place(foot, this, fwd, right, velocity, dt);
      // Tuck one knee in flight. During a slide lead with the other
      // boot, keeping both soles close to the surface.
      if (this.air > .001 || this.slide > .001) {
        _poleTmp.copy(this.root)
          .addScaledVector(right, sign * .16)
          .addScaledVector(fwd, this.slide * (s ? .68 : .39) + this.air * (s ? -.26 : .18));
        _poleTmp.y += .05 + this.air * (s ? .12 : .24);
        foot.lerp(_poleTmp, Math.max(this.air, this.slide));
        this.feet[s].anchor.copy(foot);
      }
      // Knees point forward and slightly outward.
      _poleTmp.copy(fwd).addScaledVector(right, sign * (.25 + .13 * crouch) + .39 * this.strafe).normalize();
      solveIK(hip, foot, legLen, shinLen, _poleTmp, knee);
    }

    // ------------------------------------------------------------- weapon
    // The carbine is positioned relative to the chest, then both hands are
    // solved onto it. Doing it in this order guarantees the grip never slides.
    const shoulderMid = _shoulderMid.copy(J[RD.SHOULDER_L]).add(J[RD.SHOULDER_R]).multiplyScalar(0.5);
    const aimed = this.aimBlend;
    const t = this.reloadPhase;
    const reload = t < 0 ? 0 : Math.sin(Math.PI * t);
    const { smoothstep } = THREE.MathUtils;
    const reach = smoothstep(t, .03, .22) * (1 - smoothstep(t, .72, .96));
    const draw = smoothstep(t, .24, .43) * (1 - smoothstep(t, .48, .71));
    // Relax the rifle across the chest during patrol. A heavy muzzle lags
    // the supporting shoulder. Settle before the AI can fire or reload.
    const lowReady = (1 - smoothstep(aimed, .35, .76)) * (1 - smoothstep(reload, 0, .45));
    const swing = Math.sin(cycle - .44) * this.strideScale * lowReady;
    const brace = this.fireKick * (.018 + .012 * crouch) + this.landing * .038;
    const pistol = this.weaponId === 'pistol';
    const gunLocal = _gunPos.copy(shoulderMid)
      .addScaledVector(right, THREE.MathUtils.lerp(.13, .062, aimed) - .049 * reload + .023 * swing)
      .addScaledVector(up, THREE.MathUtils.lerp(-.14, .032, aimed) + .048 * reload - brace)
      .addScaledVector(fwd, THREE.MathUtils.lerp(.16, pistol ? .39 : .205, aimed) - this.fireKick * .038);

    // Weapon orientation: yaw with the body, pitch with the aim, plus a small
    // muzzle rise from recoil.
    const gunPitch = this.pitch * THREE.MathUtils.lerp(0.55, 1.0, aimed) + this.fireKick * .052 + reload * .38
      - .12 * this.landing - .1 * this.air - lowReady * (.29 + .18 * this.strideScale) + .038 * swing;
    _aimDir.copy(fwd).multiplyScalar(Math.cos(gunPitch)).addScaledVector(up, Math.sin(gunPitch)).normalize();
    _aimDir.applyAxisAngle(up, lowReady * (.17 + .31 * this.sprint - .46 * this.turnLag) + swing * .095);
    this._aimDir.copy(_aimDir);

    const gunRight = _gunRight.crossVectors(_aimDir, up).normalize();
    gunRight.applyAxisAngle(_aimDir, reload * .67 + lowReady * .19 - .065 * this.strafe + .09 * peek + .23 * this.sprint + .25 * this.slide + swing * .068);
    const gunUp = _gunUp.crossVectors(gunRight, _aimDir).normalize();

    // Hand anchors in weapon space (matching the viewmodel's grip landmarks).
    _handR.copy(gunLocal).addScaledVector(_aimDir, 0.055).addScaledVector(gunUp, -0.085);
    const support = pistol ? -.054 : this.weaponId === 'smg' ? .164 : this.weaponId === 'shotgun' ? .27 : .222;
    const hold = this.weaponId ? RECEIVER_OFFSET + support : .263;
    const well = pistol ? .06 : .145;
    _handL.copy(gunLocal).addScaledVector(_aimDir, THREE.MathUtils.lerp(hold - this.pump, well, reach))
      .addScaledVector(gunUp, (pistol ? -.074 : -.044) - .082 * reach - .16 * draw)
      .addScaledVector(gunRight, -.024 - .083 * draw);
    this.magTravel = draw;
    J[RD.HAND_R].copy(_handR);
    J[RD.HAND_L].copy(_handL);

    const uaLen = BONE_LENGTH[BONE.UPPERARM_L];
    const faLen = BONE_LENGTH[BONE.FOREARM_L];
    // Right elbow tucks down and back; the left flares out under the handguard.
    _poleTmp.copy(right).multiplyScalar(0.9).addScaledVector(up, -1).normalize();
    solveIK(J[RD.SHOULDER_R], J[RD.HAND_R], uaLen, faLen, _poleTmp, J[RD.ELBOW_R]);
    _poleTmp.copy(right).multiplyScalar(-0.55).addScaledVector(up, -1)
      .addScaledVector(fwd, -0.2 * aimed).normalize();
    solveIK(J[RD.SHOULDER_L], J[RD.HAND_L], uaLen, faLen, _poleTmp, J[RD.ELBOW_L]);

    this._weapon.makeBasis(gunRight, gunUp, _negAim.copy(_aimDir).negate());
    this._weapon.setPosition(gunLocal);
  }

  /** Rebuild the pose straight from ragdoll particle positions. */
  setFromRagdoll(ragdoll) {
    this.fallen = true;
    const p = ragdoll.pos;
    for (let i = 0; i < JOINT_COUNT; i++) {
      this.joints[i].set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    }
    // Weapon drops with the right hand, pointing along the forearm.
    _d.subVectors(this.joints[RD.HAND_R], this.joints[RD.ELBOW_R]);
    if (_d.lengthSq() < 1e-8) _d.set(0, -1, 0);
    _d.normalize();
    _gunRight.set(-_d.z, 0, _d.x);
    if (_gunRight.lengthSq() < 1e-6) _gunRight.set(1, 0, 0);
    _gunRight.normalize();
    _gunUp.crossVectors(_gunRight, _d).normalize();
    this._weapon.makeBasis(_gunRight, _gunUp, _negAim.copy(_d).negate());
    this._weapon.setPosition(this.joints[RD.HAND_R]);
    this._buildMatrices();
  }

  _buildMatrices() {
    const J = this.joints;
    // A single non-finite joint would poison every bone downstream and take
    // the uniform upload with it, so the pose is validated before it is used.
    for (let i = 0; i < JOINT_COUNT; i++) {
      const j = J[i];
      if (!Number.isFinite(j.x) || !Number.isFinite(j.y) || !Number.isFinite(j.z)) {
        j.copy(this.root);
        j.y += 1.0;
      }
    }

    const refFwd = _refFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));

    _headRight.set(Math.cos(this.yaw + this.scanYaw), 0, -Math.sin(this.yaw + this.scanYaw));
    // Once the body tips over, derive roll from the shoulder and hip lines.
    // The standing yaw alone becomes singular on a face-down landing.
    _shoulders.subVectors(J[RD.SHOULDER_R], J[RD.SHOULDER_L]).normalize();
    _hips.subVectors(J[RD.HIP_R], J[RD.HIP_L]).normalize();
    for (let k = 0; k < BONE_JOINTS.length; k++) {
      const [bone, from, to] = BONE_JOINTS[k];
      _boneDir.subVectors(J[to], J[from]);
      if (_boneDir.lengthSq() < 1e-10) _boneDir.set(0, 1, 0); else _boneDir.normalize();
      if (bone <= BONE.HEAD) {
        // Keep the eyes downrange while the shoulders twist during a stride.
        let axis = bone === BONE.PELVIS ? _hips : _shoulders;
        if (bone === BONE.HEAD && !this.fallen) axis = _headRight;
        _basisX.copy(axis).addScaledVector(_boneDir, -axis.dot(_boneDir));
      } else {
        _basisX.crossVectors(refFwd, _boneDir);
      }
      if (_basisX.lengthSq() < 1e-8) _basisX.crossVectors(_up.set(0, 1, 0), _boneDir);
      if (_basisX.lengthSq() < 1e-8) _basisX.set(1, 0, 0);
      _basisX.normalize();
      _basisZ.crossVectors(_basisX, _boneDir).normalize();
      this.matrices[bone].makeBasis(_basisX, _boneDir, _basisZ);
      this.matrices[bone].setPosition(J[from]);
    }

    // Hands and feet inherit their parent's frame with the joint as origin.
    _copyFrame(this.matrices[BONE.HAND_L], this.matrices[BONE.FOREARM_L], J[RD.HAND_L]);
    _copyFrame(this.matrices[BONE.HAND_R], this.matrices[BONE.FOREARM_R], J[RD.HAND_R]);
    for (const [foot, shin, joint, index] of FEET) {
      const frame = this.matrices[foot];
      if (this.fallen) frame.multiplyMatrices(this.matrices[shin], _upright);
      else {
        const boot = this.feet[index];
        frame.makeRotationY(boot.yaw).multiply(_ankle.makeRotationX(boot.pitch));
      }
      frame.setPosition(J[joint]);
    }
    this.matrices[BONE.WEAPON].copy(this._weapon);
    const mag = this.matrices[BONE.MAGAZINE].copy(this._weapon);
    if (!this.fallen && this.weaponId === 'shotgun') {
      mag.multiply(_slide.makeTranslation(0, 0, this.pump));
    } else if (!this.fallen && this.magTravel > 0) {
      mag.multiply(_slide.makeTranslation(-.083 * this.magTravel, -.16 * this.magTravel, 0));
    }
  }

  /** World-space muzzle position and direction for AI fire. */
  getMuzzle(outPos, outDir, length = .592) {
    outPos.set(0, 0, -length).applyMatrix4(this._weapon);
    outDir.copy(this._aimDir);
    return outPos;
  }

  getJoint(index, out) { return out.copy(this.joints[index]); }
}

function _offset(out, origin, right, fwd, up, x, y, twist) {
  const c = Math.cos(twist), s = Math.sin(twist);
  const rx = x * c, rz = -x * s;
  out.copy(origin).addScaledVector(right, rx).addScaledVector(fwd, rz).addScaledVector(up, y);
}

function _copyFrame(out, parent, position) {
  out.copy(parent);
  out.setPosition(position);
}

const FEET = [[BONE.FOOT_L, BONE.SHIN_L, RD.FOOT_L, 0], [BONE.FOOT_R, BONE.SHIN_R, RD.FOOT_R, 1]];
const _upright = new THREE.Matrix4().makeRotationZ(Math.PI);
const _ankle = new THREE.Matrix4();
const _slide = new THREE.Matrix4();
const _shoulders = new THREE.Vector3();
const _hips = new THREE.Vector3();
const _d = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _pelvis = new THREE.Vector3();
const _chest = new THREE.Vector3();
const _neck = new THREE.Vector3();
const _poleTmp = new THREE.Vector3();
const _shoulderMid = new THREE.Vector3();
const _gunPos = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _gunRight = new THREE.Vector3();
const _gunUp = new THREE.Vector3();
const _negAim = new THREE.Vector3();
const _handL = new THREE.Vector3();
const _handR = new THREE.Vector3();
const _headRight = new THREE.Vector3();
const _refFwd = new THREE.Vector3();
const _boneDir = new THREE.Vector3();
const _basisX = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
