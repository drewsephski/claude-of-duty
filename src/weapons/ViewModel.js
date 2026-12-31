import { ARSENAL, MAG_IN, MAG_OUT } from './Arsenal.js';
import * as THREE from 'three';
import { GeometryBuilder } from '../world/GeometryBuilder.js';
import {
  buildPrimary, pumpStroke, MUZZLE_Z, buildHands, buildAction, buildMagazine,
  buildGrenadeHand, WEAPON_ANCHORS
} from './WeaponGeometry.js';
import { Spring, Spring3, damp } from '../core/Spring.js';
import { Settings } from '../core/Settings.js';
import { RETICLE_FRAG, RETICLE_VERT, GLASS_FRAG } from '../render/shaders/optic.glsl.js';

/**
 * The first-person weapon rig.
 *
 * Nothing here is keyframed to a clock and then blended: every pose is a target
 * that springs chase, and the scripted actions (reload, inspect) only move
 * those targets. That is what makes the gun feel attached to a body instead of
 * playing an animation at you.
 */

/**
 * Viewmodel scale. A carbine held the way a person actually holds one puts the
 * buttplate behind the eye, and you spend the match looking at the inside of a
 * stock. Every shooter solves this the same way: shrink the gun and push it
 * forward until the whole silhouette clears the near plane.
 */
const VM_SCALE = 0.86;
const STOCK_BACK = 0.375 * VM_SCALE;   // buttplate, behind the receiver origin
const SIGHT_UP = WEAPON_ANCHORS.sightAxisOffsetY * VM_SCALE;

/**
 * Poses are the weapon origin — the receiver centre, on the bore line — in eye
 * space. `z` is chosen so the buttplate stays in front of the camera in every
 * pose but the deepest sprint carry.
 */
const POSE = {
  hip:    { p: [0.118, -0.125, -0.484], r: [0.015, 0.055, -0.075] },
  // ADS drops the bore by exactly the sight height, which puts the red dot on
  // the camera axis without a magic number.
  ads:    { p: [0.000, -SIGHT_UP, -0.400], r: [0.000, 0.000, 0.000] },
  sprint: { p: [0.146, -0.186, -0.430], r: [0.320, -0.520, 0.460] },
  low:    { p: [0.126, -0.226, -0.470], r: [0.620, -0.180, 0.130] },
  crouch: { p: [0.11, -0.116, -0.495], r: [0.010, 0.05, -0.065] },
  // Rifle dropped to the hip while the other hand has a grenade in it.
  stow:   { p: [0.150, -0.330, -0.430], r: [0.880, -0.300, 0.220] }
};

/**
 * The grenade arm, as positions and rotations of the hand in eye space. It
 * comes up from under the frame, winds back as the throw charges, and whips
 * through `release` on the way out.
 */
const GRENADE_POSE = {
  down:    { p: [0.300, -0.520, -0.360], r: [0.90, -0.30, 0.10] },
  ready:   { p: [0.235, -0.180, -0.395], r: [0.16, -0.34, 0.05] },
  wound:   { p: [0.315, -0.120, -0.250], r: [-0.30, -0.60, 0.28] },
  release: { p: [0.055, 0.055, -0.620], r: [-0.55, 0.10, -0.22] }
};

export class ViewModel {
  constructor(materialFactory, prevViewProjection) {
    this.factory = materialFactory;
    this.root = new THREE.Group();
    this.root.name = 'viewmodel';
    this.root.matrixAutoUpdate = false;

    this.transparent = new THREE.Group();
    this.transparent.matrixAutoUpdate = false;

    // Each mesh moves on its own, and the velocity pass needs a previous world
    // matrix per mesh, so each one gets its own material. The expensive
    // uniforms — texture arrays and lighting — are shared by reference.
    const vmMaterial = (name) =>
      materialFactory.createViewmodel(name, prevViewProjection, { detailStrength: 1.6 });

    this.models = new Map();
    const part = name => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), vmMaterial(name));
      mesh.frustumCulled = false;
      return mesh;
    };
    this.bodyMesh = part('vm-body');
    this.supportHand = part('vm-hand');
    this.magazine = part('vm-mag');

    // ---- moving parts
    this.chargingHandle = part('vm-ch');
    this.bolt = part('vm-bolt');

    const grenGeo = new GeometryBuilder(null, 'vm-grenade');
    buildGrenadeHand(grenGeo);
    this.grenadeMesh = new THREE.Mesh(grenGeo.build(), vmMaterial('vm-grenade'));
    this.grenadeMesh.frustumCulled = false;
    this.grenadeMesh.visible = false;
    this.grenadeArm = new THREE.Group();
    this.grenadeArm.add(this.grenadeMesh);
    this.root.add(this.grenadeArm);

    this._velocityMeshes = [this.bodyMesh, this.chargingHandle, this.bolt, this.supportHand, this.magazine, this.grenadeMesh];
    this._prevWorld = this._velocityMeshes.map(() => new THREE.Matrix4());
    this._historyValid = false;

    this.weapon = new THREE.Group();
    this.weapon.add(this.bodyMesh, this.chargingHandle, this.bolt, this.supportHand, this.magazine);
    this.weapon.scale.setScalar(VM_SCALE);
    this.root.add(this.weapon);

    this._buildOptic();
    this.parts = [this.bodyMesh, this.supportHand, this.magazine, this.chargingHandle, this.bolt];
    this.equip('carbine');

    // ---- animation state
    this.posSpring = new Spring3(30, 0.90);
    this.rotSpring = new Spring3(26, 0.92);
    this.swaySpring = new Spring3(13, 0.62);
    this.recoilPos = new Spring3(34, 0.52);
    this.recoilRot = new Spring3(30, 0.48);
    this.boltSpring = new Spring(0, 90, 0.9);
    this.chSpring = new Spring(0, 55, 0.85);

    this.adsBlend = 0;
    this.lowerBlend = 0;
    this.sprintBlend = 0;
    this.grenadeBlend = 0;
    this.breathPhase = 0;
    this.exertion = 0;
    this.carrySpeed = 0;

    this.action = null;        // { name, t, duration, steps }
    this.actionTime = 0;
    this.muzzleWorld = new THREE.Vector3();
    this.ejectWorld = new THREE.Vector3();
    this.ejectDirWorld = new THREE.Vector3();
    this.sightAxis = new THREE.Vector3();
    this.turnRate = new THREE.Vector2();

    this.resetMotion();
  }

  resetMotion() {
    this.turnRate.set(0, 0);
    this.swaySpring.set(0, 0, 0);
    this.recoilPos.set(0, 0, 0);
    this.recoilRot.set(0, 0, 0);
    this.boltSpring.set(0);
    this.chSpring.set(0);
    this.adsBlend = this.lowerBlend = this.sprintBlend = this.grenadeBlend = 0;
    this.posSpring.set(POSE.hip.p[0], POSE.hip.p[1], POSE.hip.p[2]);
    this.rotSpring.set(POSE.hip.r[0], POSE.hip.r[1], POSE.hip.r[2]);
  }

  // Keep all five loadouts resident. Building meshes in equip() used to
  // block a frame while importing, triangulating and uploading a receiver.
  model(id) {
    if (this.models.has(id)) return this.models.get(id);
    const body = new GeometryBuilder(null, 'vm-body');
    buildPrimary(body, id);
    const hand = new GeometryBuilder(null, 'vm-hand');
    const mag = new GeometryBuilder(null, 'vm-mag');
    buildHands(body, id, hand);
    buildMagazine(mag, id);
    const bolt = new GeometryBuilder(null, 'vm-bolt');
    const charger = new GeometryBuilder(null, 'vm-ch');
    buildAction(bolt, charger, id);
    const model = [body, hand, mag, charger, bolt].map(b => b.build());
    this.models.set(id, model);
    return model;
  }

  warmGeometry() {
    return ARSENAL.flatMap(gun => this.model(gun.id)).filter(geo => geo.index.count > 0);
  }

  equip(id) {
    if (id === this.primary) return;
    const model = this.model(id);
    this.primary = id;
    this.pumpTime = 1;
    for (let i = 0; i < this.parts.length; i++) {
      this.parts[i].geometry = model[i];
      this.parts[i].visible = model[i].index.count > 0;
    }
    this.opticGroup.visible = id !== 'sniper';
    this._historyValid = false;
  }

  _buildOptic() {
    // The reticle plane sits inside the optic housing. It is not a sprite: the
    // shader solves for the angle between the eye ray and the sight axis, so
    // the dot stays parked on target however the head moves. A real collimator.
    const win = WEAPON_ANCHORS.sightWindow;
    // Sized to clear the inside of the housing tube; any larger and the lens
    // pokes through the side walls.
    const geo = new THREE.PlaneGeometry(0.032, 0.032);

    this.reticleMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: RETICLE_VERT,
      fragmentShader: RETICLE_FRAG,
      uniforms: {
        uSightOrigin: { value: new THREE.Vector3() },
        uSightAxis: { value: new THREE.Vector3(0, 0, -1) },
        uSightRight: { value: new THREE.Vector3(1, 0, 0) },
        uSightUp: { value: new THREE.Vector3(0, 1, 0) },
        uCameraPos: { value: new THREE.Vector3() },
        uColor: { value: new THREE.Vector3(1.0, 0.16, 0.10) },
        uBrightness: { value: 1.0 },
        uDotAngle: { value: 0.00087 },      // 3 MOA at unity magnification
        uWindowRadius: { value: 0.0132 }
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });

    this.glassMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: RETICLE_VERT,
      fragmentShader: GLASS_FRAG,
      uniforms: {
        uCameraPos: { value: new THREE.Vector3() },
        uSightAxis: { value: new THREE.Vector3(0, 0, -1) },
        uSunDirection: this.factory.lightUniforms.uSunDirection,
        uSunColor: this.factory.lightUniforms.uSunColor,
        uHorizonColor: this.factory.lightUniforms.uHorizonColor,
        uZenithColor: this.factory.lightUniforms.uZenithColor,
        uTint: { value: new THREE.Vector3(0.24, 0.34, 0.46) },
        uWindowRadius: { value: 0.0142 },
        uSightOrigin: { value: new THREE.Vector3() }
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });

    this.glass = new THREE.Mesh(geo, this.glassMaterial);
    this.glass.position.set(win.x, win.y, win.z - 0.028);
    this.glass.frustumCulled = false;

    this.reticle = new THREE.Mesh(geo, this.reticleMaterial);
    this.reticle.position.set(win.x, win.y, win.z - 0.0265);
    this.reticle.frustumCulled = false;

    // The glass and the dot are blended, so they belong in the forward pass
    // after lighting — not in the MRT prepass, which they cannot write. They
    // ride the weapon transform by copying its world matrix each frame.
    this.opticGroup = new THREE.Group();
    this.opticGroup.matrixAutoUpdate = false;
    this.opticGroup.add(this.glass, this.reticle);
    this.transparent.add(this.opticGroup);
  }

  /** Kick the whole rig; called by the weapon on each shot. */
  applyRecoil({ back = 0.030, rise = 0.11, yaw = 0.02, roll = 0.03, lateral = 0.004 } = {}) {
    const adsScale = 1 - this.adsBlend * 0.42;
    this.recoilPos.nudge(lateral * adsScale, back * 0.30 * adsScale, back * 18.0 * adsScale);
    this.recoilRot.nudge(-rise * 16.0 * adsScale, yaw * 10.0 * adsScale, roll * 12.0 * adsScale);
    if (this.primary === 'shotgun') this.pumpTime = 0;
    this.boltSpring.value = 1;
    this.boltSpring.velocity = 0;
  }

  startAction(name, duration, steps) {
    this.action = { name, duration, steps };
    this.actionTime = 0;
  }

  cancelAction() { this.action = null; }

  get busy() { return this.action !== null; }

  /**
   * Place the grenade arm for this frame.
   *
   * Three blends stacked in order: how far it has come up, how far the throw is
   * charged, and how far through the throw it is. The throw curve is eased so
   * the wind-up is unhurried and the release is not — a linear swing looks like
   * the arm is being dragged rather than swung.
   */
  _poseGrenadeArm(grenade, bobX, bobY, leanX) {
    const raise = grenade ? grenade.raiseBlend : 0;
    this.grenadeMesh.visible = raise > 0.001;
    if (!this.grenadeMesh.visible) return;

    const set = (v, key, which) => v.set(
      GRENADE_POSE[key][which][0], GRENADE_POSE[key][which][1], GRENADE_POSE[key][which][2]
    );

    set(_p, 'down', 'p'); set(_r, 'down', 'r');
    set(_p2, 'ready', 'p'); set(_r2, 'ready', 'r');
    _p.lerp(_p2, raise);
    _r.lerp(_r2, raise);

    const charge = grenade.charge;
    if (charge > 0) {
      set(_p2, 'wound', 'p'); set(_r2, 'wound', 'r');
      _p.lerp(_p2, charge);
      _r.lerp(_r2, charge);
    }

    const t = grenade.throwBlend;
    if (t > 0) {
      // Fast out of the wind-up, then settling back — the arm overshoots and
      // returns rather than stopping dead at full extension.
      const swing = Math.sin(Math.min(1, t * 1.9) * Math.PI * 0.5) * (1 - Math.max(0, t - 0.55) / 0.45);
      set(_p2, 'release', 'p'); set(_r2, 'release', 'r');
      _p.lerp(_p2, swing);
      _r.lerp(_r2, swing);
    }

    this.grenadeArm.position.copy(_p);
    this.grenadeArm.position.x += this.swaySpring.value.x * 0.7 + bobX * 1.3 + leanX;
    this.grenadeArm.position.y += this.swaySpring.value.y * 0.7 + bobY * 1.3;
    _euler.set(_r.x, _r.y, _r.z, 'YXZ');
    this.grenadeArm.quaternion.setFromEuler(_euler);
  }

  _poseMagazine(t) {
    const { smoothstep } = THREE.MathUtils;
    const pistol = this.primary === 'pistol';
    // At release the spent mag becomes a world prop. Bring the replacement
    // up from below frame and seat it on the same tick as the audio cue.
    const drop = t < MAG_OUT ? 0.045 * smoothstep(t, 0.18, MAG_OUT)
      : 0.25 * (1 - smoothstep(t, 0.40, MAG_IN));
    this.magazine.visible = t < MAG_OUT || t >= 0.40;
    this.magazine.position.set(-drop * 0.18, -drop, pistol ? 0.29 * drop : 0);
    const reach = smoothstep(t, 0.08, 0.22) * (1 - smoothstep(t, MAG_IN, 0.85));
    const travel = pistol ? 0.065 : this.primary === 'smg' ? 0.117 : this.primary === 'carbine' ? 0.21 : 0.175;
    const lower = 0.25 * smoothstep(t, 0.22, 0.36) * (1 - smoothstep(t, 0.40, MAG_IN));
    this.supportHand.position.set(-0.02 * reach - lower * 0.18,
      -0.08 * reach - lower, travel * reach + (pistol ? 0.29 * lower : 0));
    if (this.primary === 'shotgun') {
      // The shell is only visible between the hand returning and insertion.
      const insert = smoothstep(t, .40, MAG_IN);
      this.magazine.visible = t >= .40 && t < MAG_IN;
      this.magazine.position.set(-.007, -.036 - lower, .065 - .055 * insert);
      this.supportHand.position.set(-.022 * reach, -.045 * reach - lower, (.267 - .055 * insert) * reach);
    }
    // Arc the wrist out around the magwell, then straighten the new
    // magazine before contact. Keep both transforms neutral while aimed.
    const turn = lower * (pistol ? .36 : .69);
    this.supportHand.rotation.z = turn;
    this.magazine.rotation.z = this.primary === 'shotgun' ? 0 : turn;
    this.supportHand.visible = !this.grenadeMesh.visible;
  }

  update(dt, ctx) {
    const {
      camera, player, weapon, lookDelta, wallProximity, grenade
    } = ctx;

    // ---------------------------------------------------------- pose blend
    this.adsBlend = player.adsBlend;
    // Momentum outlasts the 75 ms sprint-to-fire gate. Keep the gait
    // speed-driven, but let trigger / sight intent lift the receiver.
    const ready = player.wantsFire || player.wantsAds || player.timeSinceFire < .16;
    const raising = ready && this.sprintBlend > .001 && !this.action &&
      !grenade?.raiseBlend && this.lowerBlend < .05 && wallProximity < .05;
    const sprintPose = ready ? 0 : player.sprintNorm * (1 - player.adsBlend);
    this.sprintBlend = damp(this.sprintBlend, sprintPose, raising ? 65 : 12, dt);
    this.lowerBlend = damp(this.lowerBlend, wallProximity, 16, dt);

    const stance = THREE.MathUtils.clamp(player.stanceBlend, 0, 1);
    _p.fromArray(POSE.hip.p).lerp(_p2.fromArray(POSE.crouch.p), stance);
    _r.fromArray(POSE.hip.r).lerp(_r2.fromArray(POSE.crouch.r), stance);

    _p2.set(POSE.ads.p[0], POSE.ads.p[1], POSE.ads.p[2]);
    _r2.set(POSE.ads.r[0], POSE.ads.r[1], POSE.ads.r[2]);
    _p.lerp(_p2, this.adsBlend);
    _r.lerp(_r2, this.adsBlend);

    _p2.set(POSE.sprint.p[0], POSE.sprint.p[1], POSE.sprint.p[2]);
    _r2.set(POSE.sprint.r[0], POSE.sprint.r[1], POSE.sprint.r[2]);
    _p.lerp(_p2, this.sprintBlend);
    _r.lerp(_r2, this.sprintBlend);

    _p2.set(POSE.low.p[0], POSE.low.p[1], POSE.low.p[2]);
    _r2.set(POSE.low.r[0], POSE.low.r[1], POSE.low.r[2]);
    _p.lerp(_p2, this.lowerBlend);
    _r.lerp(_r2, this.lowerBlend);

    // A grenade in the other hand drops the rifle to the hip; it is applied
    // last so it wins over every other pose.
    this.grenadeBlend = grenade ? grenade.raiseBlend : 0;
    _p2.set(POSE.stow.p[0], POSE.stow.p[1], POSE.stow.p[2]);
    _r2.set(POSE.stow.r[0], POSE.stow.r[1], POSE.stow.r[2]);
    _p.lerp(_p2, this.grenadeBlend);
    _r.lerp(_r2, this.grenadeBlend);

    // scripted actions displace the target pose rather than replacing it
    if (this.action) {
      this.actionTime = this.action.name === 'reload'
        ? weapon.reloadProgress * this.action.duration
        : this.actionTime + dt;
      const t = Math.min(1, this.actionTime / this.action.duration);
      this.action.steps(t, _p, _r, this);
      if (this.actionTime >= this.action.duration) {
        this.action.onComplete?.();
        this.action = null;
      }
    }

    this.posSpring.target.copy(_p);
    this.rotSpring.target.copy(_r);
    // Resolve the short lift at up to 120 Hz even on a slower display.
    // Normal aiming, recoil and scripted actions retain their own response.
    const steps = raising ? Math.min(8, Math.max(1, Math.ceil(dt * 120))) : 1;
    for (let i = 0; i < steps; i++) {
      this.posSpring.update(dt / steps, raising ? 110 : undefined);
      this.rotSpring.update(dt / steps, raising ? 110 : undefined);
    }

    // ------------------------------------------------------------- inertia
    // The gun lags the aim. Fast flicks throw it wide, then it settles.
    const freedom = (1 - this.adsBlend) * Settings.cameraShake;
    // Pointer deltas accumulate between frames. Smooth angular velocity
    // in radians per second so a pan feels the same at 60 and 120 Hz.
    const invDt = 1 / Math.max(dt, .001);
    const turn = this.turnRate;
    turn.x = damp(turn.x, THREE.MathUtils.clamp(lookDelta.x * invDt, -3, 3), 32, dt);
    turn.y = damp(turn.y, THREE.MathUtils.clamp(lookDelta.y * invDt, -3, 3), 32, dt);
    const lagX = THREE.MathUtils.clamp(-turn.x * .018, -.024, .024);
    const lagY = THREE.MathUtils.clamp(turn.y * .015, -.02, .02);

    // ------------------------------------------------------------ movement
    // Same gait the eye rig uses, blended rather than stepped, so the weapon
    // and the head never disagree about where in the stride they are.
    const speed = player.speedNorm;
    const settled = 1 - THREE.MathUtils.clamp(player.airborneFor / 0.15, 0, 1);
    // The weapon trails the footfalls without drifting out of phase
    // when a jump, menu or weapon change interrupts the walk cycle.
    const phase = player.bobPhase - .32;
    const lateral = player.velocity.x * Math.cos(player.yaw) - player.velocity.z * Math.sin(player.yaw);
    const strafe = THREE.MathUtils.clamp(lateral / 5, -1, 1) * freedom;
    const landing = THREE.MathUtils.clamp(player.landDip.value, -.65, .25) * freedom;
    this.swaySpring.target.set(lagX * freedom - strafe * .012, lagY * freedom + landing * .039, strafe * .045);
    this.swaySpring.update(dt);
    const bobAmt = player.bobStrength * settled
      * (1 - this.adsBlend * 0.82) * Settings.cameraShake;

    const bobX = Math.sin(phase) * 0.0155 * bobAmt;
    // Matches the eye rig: a plain cosine at twice stride rate, no corners.
    const bobY = Math.cos(phase * 2) * -0.0068 * bobAmt;
    const bobRoll = Math.sin(phase + 0.6) * 0.030 * bobAmt;
    const bobPitch = Math.sin(phase * 2) * 0.018 * bobAmt;

    // Shoulders catch up to a change of pace. Breathing recovers more
    // slowly after sprinting, with a short inhale and a longer exhale.
    this.carrySpeed = damp(this.carrySpeed, speed, 9, dt);
    const load = (speed - this.carrySpeed) * freedom * settled;
    this.exertion = damp(this.exertion, player.sprintNorm, player.sprintNorm > this.exertion ? 1.4 : .53, dt);
    this.breathPhase += dt * (1.35 + this.exertion * 1.55);
    const breath = this.breathPhase;
    const idle = (1 - Math.min(speed, 1)) * (1 + this.exertion * .8) * freedom;
    const breathX = Math.sin(breath * .67) * .0022 * idle;
    const breathY = (Math.sin(breath) + .19 * Math.sin(breath * 2)) * .0026 * idle;
    const breathRot = Math.sin(breath * .54 + 1.9) * .008 * idle;

    // Vertical velocity throws the weapon on jumps and landings. Faded in with
    // the same airborne ramp the bob uses, so a kerb does not snap it.
    const airY = THREE.MathUtils.clamp(-player.velocity.y * 0.0045, -0.03, 0.03) * (1 - settled);

    // The weapon lives in camera space, so the camera's lean roll does not tip
    // it on screen — the world rotates around a weapon that stays put. A little
    // roll back the other way, plus a drift away from the lean, reads as the
    // shoulder trailing the head rather than the arms being welded to the view.
    //
    // All of it faded out by aim: sights only work when the bore sits on the
    // camera axis, and fourteen millimetres of shoulder drift is enough to
    // push the whole optic window visibly off the crosshair while peeking.
    // Cheek weld beats body language.
    const lean = player.leanBlend * (1 - this.adsBlend);
    const leanX = -lean * 0.014;
    const leanRoll = lean * 0.062;

    this.recoilPos.target.set(0, 0, 0);
    this.recoilRot.target.set(0, 0, 0);
    this.recoilPos.update(dt);
    this.recoilRot.update(dt);

    // --------------------------------------------------------- final compose
    const pos = this.weapon.position;
    pos.copy(this.posSpring.value);
    pos.x += this.swaySpring.value.x + bobX + breathX + leanX + this.recoilPos.value.x;
    pos.y += this.swaySpring.value.y + bobY + breathY + airY + this.recoilPos.value.y;
    pos.z += this.recoilPos.value.z * 0.02 + load * .024;

    _euler.set(
      this.rotSpring.value.x + bobPitch + landing * .058 + this.recoilRot.value.x * 0.02 + breathRot * 0.5 - turn.y * .015 * freedom - load * .037,
      this.rotSpring.value.y + this.recoilRot.value.y * 0.02 + breathRot - turn.x * .018 * freedom,
      this.rotSpring.value.z + bobRoll + this.swaySpring.value.z + leanRoll + this.recoilRot.value.z * 0.02,
      'YXZ'
    );
    this.weapon.quaternion.setFromEuler(_euler);

    this._poseGrenadeArm(grenade, bobX, bobY, leanX);

    // ------------------------------------------------------- moving parts
    this.boltSpring.target = weapon?.boltLocked ? 1 : 0;
    this.boltSpring.update(dt);
    this.chSpring.target = 0;
    this.chSpring.update(dt);
    this.bolt.position.z = this.boltSpring.value * 0.052;
    this.chargingHandle.position.z = this.chSpring.value * 0.070;

    this._poseMagazine(weapon.reloadProgress);
    if (this.primary === 'shotgun') {
      // Let recoil settle before unlocking, then drive the fore-end home.
      this.pumpTime += dt;
      const stroke = pumpStroke(this.pumpTime);
      this.bolt.position.z = stroke;
      this.supportHand.position.z += stroke;
    }

    // ------------------------------------------------------------- anchors
    this.root.matrix.copy(camera.matrixWorld);
    this.root.matrixWorldNeedsUpdate = true;
    this.root.updateMatrixWorld(true);

    this.opticGroup.matrix.copy(this.weapon.matrixWorld);
    this.transparent.updateMatrixWorld(true);

    // Velocity history, published after the pose is final. Without this the
    // gun reprojects against an identity matrix and smears over the screen.
    for (let i = 0; i < this._velocityMeshes.length; i++) {
      const mesh = this._velocityMeshes[i];
      const prev = this._prevWorld[i];
      if (!this._historyValid) prev.copy(mesh.matrixWorld);
      mesh.material.uniforms.uPrevModelMatrix.value.copy(prev);
      prev.copy(mesh.matrixWorld);
    }
    this._historyValid = true;

    this.muzzleWorld.set(0, 0, MUZZLE_Z[this.primary]).applyMatrix4(this.weapon.matrixWorld);
    this.ejectWorld.copy(WEAPON_ANCHORS.ejectionPort).applyMatrix4(this.weapon.matrixWorld);
    _v.set(1, 0.45, 0.12).normalize();
    this.ejectDirWorld.copy(_v).transformDirection(this.weapon.matrixWorld);

    // optic uniforms live in world space so the collimation is exact
    const rm = this.reticleMaterial.uniforms;
    const gm = this.glassMaterial.uniforms;
    _sightOrigin.copy(WEAPON_ANCHORS.sightWindow).applyMatrix4(this.weapon.matrixWorld);
    _sightAxis.set(0, 0, -1).transformDirection(this.weapon.matrixWorld);
    this.sightAxis.copy(_sightAxis);
    rm.uSightOrigin.value.copy(_sightOrigin);
    rm.uSightAxis.value.copy(_sightAxis);
    rm.uSightRight.value.set(1, 0, 0).transformDirection(this.weapon.matrixWorld);
    rm.uSightUp.value.set(0, 1, 0).transformDirection(this.weapon.matrixWorld);
    rm.uCameraPos.value.copy(camera.position);
    rm.uBrightness.value = 0.85 + this.adsBlend * 0.55;
    gm.uCameraPos.value.copy(camera.position);
    gm.uSightAxis.value.copy(_sightAxis);
    gm.uSightOrigin.value.copy(_sightOrigin);
  }

  dispose() {
    for (const model of this.models.values()) {
      for (const geometry of model) geometry.dispose();
    }
    this.models.clear();
    this.grenadeMesh.geometry.dispose();
    this.glass.geometry.dispose();
    this.reticleMaterial.dispose();
    this.glassMaterial.dispose();
  }
}

const _p = new THREE.Vector3();
const _r = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _r2 = new THREE.Vector3();
const _v = new THREE.Vector3();
const _euler = new THREE.Euler();
const _sightOrigin = new THREE.Vector3();
const _sightAxis = new THREE.Vector3();
export { POSE };
