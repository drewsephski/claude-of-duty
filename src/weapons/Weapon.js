import { tickDown } from '../core/Time.js';
import { CARBINE, MAG_IN, MAG_OUT } from './Arsenal.js';
import * as THREE from 'three';
import { SeededRandom } from '../core/SeededRandom.js';

/**
 * Shared fire control for the primary weapons.
 *
 * The recoil pattern is a fixed, learnable curve — the same magazine dumped
 * twice climbs the same way — while spread is a separate, state-driven cone
 * that only opens when the player does something that should cost accuracy.
 * First shot from a settled stance is exact.
 */

export const FIRE_MODE = { AUTO: 0, BURST: 1, SEMI: 2 };
export const FIRE_MODE_NAME = ['AUTO', 'BURST', 'SEMI'];

/** Deterministic recoil: a rising trunk with a signed horizontal drift. */
function buildRecoilPattern(seed, count) {
  const rng = new SeededRandom(seed);
  const pattern = [];
  let x = 0;
  let drift = 0;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    // vertical climbs fast for the first 6 rounds then tapers
    const vertical = 0.0090 * (1 - Math.exp(-i * 0.55)) + 0.0016 + t * 0.0010;
    // horizontal wanders in long strokes rather than jittering per shot
    if (i % 4 === 0) drift = (rng.next() * 2 - 1) * 0.0034 + (i > 8 ? 0.0016 : 0);
    x = x * 0.62 + drift * 0.38;
    const horizontal = x + Math.sin(i * 0.42) * 0.0009 * Math.min(1, i / 5);
    pattern.push([vertical, horizontal]);
  }
  return pattern;
}

export class Weapon {
  constructor({ audio, viewModel, player, combat, owner = player, seed = 0x1f0a }) {
    this.seed = seed;
    this.audio = audio;
    this.vm = viewModel;
    this.player = player;
    this.owner = owner;
    this.onFire = null;
    this.onRound = null;
    this.aimCamera = null;
    this.combat = combat;

    this.equip(CARBINE);
  }

  equip(spec) {
    this.spec = spec;
    this.pattern = buildRecoilPattern(this.seed, spec.magSize + 4);
    this.rng = new SeededRandom(this.seed ^ 0x77);
    this.fireMode = spec.semiOnly ? FIRE_MODE.SEMI : FIRE_MODE.AUTO;
    this.totalShots = 0;
    this.hits = 0;
    this.reset();
  }

  reset() {
    this.vm.action = null;

    this.ammo = this.spec.magSize;
    this.reserve = this.spec.reserve;
    this.chambered = true;

    this.shotIndex = 0;
    this.fireTimer = 0;
    this.aimCamera = null;
    this.clearTrigger();
    this.shellDelay = 0;

    this.burstRemaining = 0;
    this.reloading = false;
    this.reloadTimer = 0;
    this.reloadType = null;
    this.spread = 0;
    this.lastShotTime = -99;
    this.boltLocked = false;
    this.heat = 0;
  }

  get reloadProgress() { return this.reloading ? 1 - this.reloadTimer / this._reloadTotal : 0; }
  get magEmpty() { return this.ammo <= 0; }
  get shotInterval() { return 60 / this.spec.rpm; }

  cycleFireMode() {
    if (this.spec.semiOnly) return FIRE_MODE_NAME[this.fireMode];
    // A selector change cancels the old burst. Otherwise its remaining
    // rounds can block sprint and fire when the selector cycles back.
    this.burstRemaining = this.bufferTime = 0;
    this.player.wantsFire = this.triggerHeld;
    this.fireMode = (this.fireMode + 1) % 3;
    this.audio?.playSelector(this.player.eye);
    return FIRE_MODE_NAME[this.fireMode];
  }

  clearTrigger() {
    this.triggerHeld = this.triggerPulled = this.player.wantsFire = false;
    this.bufferTime = this.raiseTime = this.lookX = this.lookY = 0;
    this.burstRemaining = 0;
  }

  setTrigger(down, pressed = down && !this.triggerHeld, look = null) {
    this.triggerHeld = down;
    if (pressed) {
      this.triggerPulled = true;
      this.lookX = look ? look.x * this.player.lookScale : 0;
      this.lookY = look ? look.y * this.player.lookScale : 0;
      if (this.player.sprinting) this.raiseTime = .075;
    }
    this.player.wantsFire = down || this.bufferTime > 0 || this.burstRemaining > 0;
  }

  // Multiple simulation ticks can run before one presentation. A buffered
  // press keeps its pre-click look until the shot or the new view consumes it.
  setAimCamera(camera) {
    this.aimCamera = camera;
    this.lookX = this.lookY = 0;
  }

  canFire() {
    return !this.reloading && this.ammo > 0 && this.fireTimer <= 0
      && !this.player.sprinting && this.player.alive;
  }

  startReload() {
    if (this.reloading || this.ammo >= this.spec.magSize || this.reserve <= 0) return false;
    this.burstRemaining = 0;
    this.reloading = true;
    this.reloadType = this.ammo <= 0 ? 'empty' : 'tactical';
    this.reloadTimer = this.reloadType === 'empty' ? this.spec.reloadEmpty : this.spec.reloadTactical;
    this._reloadTotal = this.reloadTimer;
    this._magOut = false;
    this._magIn = false;
    this._charged = this.reloadType !== 'empty';
    this.audio?.playReloadStart(this.player.eye, this.reloadType);
    this._playReloadAnim();
    return true;
  }

  _playReloadAnim() {
    const empty = this.reloadType === 'empty';
    const dur = this._reloadTotal;
    this.vm.startAction('reload', dur, (t, p, r, vm) => {
      // Raise the receiver and roll the magazine well toward the support hand.
      const { smoothstep } = THREE.MathUtils;
      const lift = smoothstep(t, 0, .22) * (1 - smoothstep(t, .67, .97));
      const roll = smoothstep(t, .03, .31) * (1 - smoothstep(t, .56, .94));
      // The loading hand pushes up against the receiver as the catch
      // engages, then the shoulder absorbs the motion.
      const seat = smoothstep(t, MAG_IN - .055, MAG_IN) * (1 - smoothstep(t, MAG_IN, MAG_IN + .10));
      p.y += .014 * seat;
      r.x -= .043 * seat;
      r.z += .032 * seat;
      p.x -= 0.05 * lift;
      p.y += 0.068 * lift;
      p.z += 0.03 * lift;
      r.x += 0.15 * lift;
      r.y += 0.55 * roll;
      r.z -= 0.55 * roll;

      if (empty) {
        // charging handle yank at the tail of the animation
        const c = THREE.MathUtils.clamp((t - 0.74) / 0.16, 0, 1);
        vm.chSpring.value = Math.sin(c * Math.PI);
        if (t > 0.86) vm.boltSpring.target = 0;
        const shake = Math.exp(-Math.pow((t - 0.80) * 22.0, 2.0));
        p.x -= 0.02 * shake;
        r.z += 0.10 * shake;
      }
    });
  }

  update(dt, time, viewReady = true) {
    if (this.shellDelay > 0) {
      this.shellDelay = tickDown(this.shellDelay, dt);
      if (this.shellDelay <= 0) {
        this.audio?.playChargingHandle(this.player.eye);
        this.combat.ejectCasing(this.vm.ejectWorld, this.vm.ejectDirWorld, this.player.velocity, true);
      }
    }
    this.fireTimer = this.fireTimer > 0 ? tickDown(this.fireTimer, dt) : 0;
    this.spread = Math.max(0, this.spread - this.spec.spreadDecay * this.spread * dt);
    this.heat = Math.max(0, this.heat - dt * 0.45);

    // A fresh press can interrupt a tactical reload until the mag drops.
    // Consume later presses so a released trigger cannot fire on completion.
    if (this.reloading && this.triggerPulled && !this._magOut && this.ammo > 0 && this.player.alive) {
      this.reloading = false;
      this.vm.cancelAction();
    }
    if (this.reloading) {
      this.bufferTime = this.raiseTime = 0;
      this.triggerPulled = false;
      this.reloadTimer = tickDown(this.reloadTimer, dt);
      const progress = this.reloadProgress;
      if (!this._magOut && progress >= MAG_OUT) {
        this._magOut = true;
        if (this.spec.id !== 'shotgun') {
          this.audio?.playMagOut(this.player.eye);
          this.combat?.dropMagazine(this.vm);
        }
      }
      if (!this._magIn && progress >= MAG_IN) {
        this._magIn = true;
        this.audio?.playMagIn(this.player.eye);
      }
      if (!this._charged && progress > 0.84) {
        this._charged = true;
        this.audio?.playChargingHandle(this.player.eye);
      }
      if (this.reloadTimer <= 0) this._finishReload();
      return;
    }

    // A brief tap while bringing the rifle up or just before the next
    // legal round should survive the cooldown. Never bank a whole queue.
    this.raiseTime = Math.max(0, tickDown(this.raiseTime, dt));
    this.bufferTime = Math.max(0, tickDown(this.bufferTime, dt));
    // The shotgun and sniper rifle have long cycles. Allow a single
    // late tap without changing the cadence of held automatic fire.
    if (this.triggerPulled) this.bufferTime = this.raiseTime + (this.spec.semiOnly ? .083 : .05);
    this.triggerPulled = false;
    // A skipped interval or respawn can invalidate the submitted eye.
    // Keep advancing cooldowns and the normal single-tap buffer, but
    // don't spend a round before a new camera has been presented.
    if (!viewReady || this.player.sprinting || this.raiseTime > 0 || !this.player.alive) return;

    let wantShot = false;
    if (this.fireMode === FIRE_MODE.AUTO) {
      wantShot = this.triggerHeld || this.bufferTime > 0;
    } else if (this.fireMode === FIRE_MODE.SEMI) {
      wantShot = this.bufferTime > 0;
    } else {
      // Commit a three-round burst only when the first shot is legal.
      // An early tap can expire while waiting for the previous cooldown.
      if (this.burstRemaining > 0) this.bufferTime = 0;
      wantShot = this.burstRemaining > 0 || this.bufferTime > 0;
    }
    if (wantShot && this.canFire()) {
      this.bufferTime = 0;
      this.fire(time);
      if (this.fireMode === FIRE_MODE.BURST) this.burstRemaining = (this.burstRemaining || 3) - 1;
    } else if (wantShot && this.ammo <= 0 && this.fireTimer <= 0 && !this.reloading) {
      this.bufferTime = 0;
      this.fireTimer = 0.22;
      this.audio?.playDryFire(this.player.eye);
      this.boltLocked = true;
      this.burstRemaining = 0;
    }
  }

  _finishReload() {
    const need = this.spec.magSize - this.ammo;
    const take = Math.min(need, this.reserve);
    this.ammo += take;
    this.reserve -= take;
    if (this.vm.action?.name === 'reload') this.vm.cancelAction();
    this.reloading = false;
    this.boltLocked = false;
    this.shotIndex = 0;
    this.spread = 0;
  }

  fire(time) {
    this.ammo--;
    this.totalShots++;
    // Carry substep error through sustained fire, without banking idle time.
    this.fireTimer += this.shotInterval;
    // The shoulder settles progressively between bursts. Keep the exact
    // pattern for held fire and fully reset before a slow weapon cycles.
    this.shotIndex *= 1 - THREE.MathUtils.smoothstep(time - this.lastShotTime, .125, .32);
    this.lastShotTime = time;
    this.player.timeSinceFire = 0;
    this.heat = Math.min(1, this.heat + 0.055);
    if (this.ammo <= 0) this.boltLocked = true;

    const idx = Math.min(this.shotIndex, this.pattern.length - 1);
    const lower = Math.floor(idx);
    const a = this.pattern[lower], b = this.pattern[Math.ceil(idx)];
    const vert = THREE.MathUtils.lerp(a[0], b[0], idx - lower);
    const horiz = THREE.MathUtils.lerp(a[1], b[1], idx - lower);
    this.shotIndex++;

    // stance and stability scale how much of the pattern reaches the view
    const adsScale = 1 - this.player.adsBlend * 0.30;
    const crouchScale = THREE.MathUtils.lerp(1, .82, this.stance);
    const moveScale = 1 + Math.min(this.player.speedNorm, 1) * 0.28;
    const kick = adsScale * crouchScale * moveScale * this.spec.recoil;

    // Resolve the shot before its kick moves the point of aim.
    this.onFire?.();
    const origin = this.player.aimOrigin(_origin);
    const spread = this.currentSpread();
    this._aimBasis();
    const rotation = this.spec.pellets > 1 ? this.rng.next() * Math.PI * 2 : 0;
    for (let i = 0; i < this.spec.pellets; i++) {
      const direction = this._shotDirection(spread, i, rotation);
      const history = this.onRound?.(origin, direction, i);
      this.combat.fireBullet({
        origin, direction, history, owner: this.owner,
        team: this.player.team, damage: this.spec.damage, spec: this.spec,
        muzzle: this.vm.muzzleWorld, viewModel: this.vm, firstPerson: true
      });
    }
    this.lookX = this.lookY = 0;
    this.player.addRecoil(vert * kick, horiz * kick, 0.68);
    this.player.pitchKick.nudge(vert * kick * 5.5);
    this.player.yawKick.nudge(horiz * kick * 4.0);
    this.player.rollKick.nudge(-horiz * kick * 8.0);

    this.vm.applyRecoil({
      back: 0.030 * kick,
      rise: 0.11 * kick,
      yaw: horiz * kick * 1.6,
      roll: 0.03 * kick,
      lateral: -horiz * kick * 0.9
    });

    // spread grows per shot and with movement state
    this.spread = Math.min(this.spec.spreadMax, this.spread + this.spec.spreadPerShot);

    this.audio?.playShot(this.player.eye, {
      heat: this.heat, indoors: this.combat.indoorFactor, pitch: this.spec.pitch
    });
    this.combat.spawnMuzzleFlash(this.vm.muzzleWorld, this.vm.sightAxis, true);
    // The pump unlocks after recoil. Eject on the rearward stroke.
    if (this.spec.id === 'shotgun') this.shellDelay = .18;
    else this.combat.ejectCasing(this.vm.ejectWorld, this.vm.ejectDirWorld, this.player.velocity);
  }

  get stance() { return THREE.MathUtils.clamp(this.player.stanceBlend, 0, 1); }

  /** Current aim cone, in radians. */
  currentSpread() {
    const p = this.player;
    let s = THREE.MathUtils.lerp(this.spec.spreadBase, this.spec.spreadAds, p.adsBlend);
    s += this.spec.spreadMove * p.speedNorm * (1 - p.adsBlend * 0.55);
    // Ground contact can flicker on steps. A jump still opens the cone
    // immediately, while stepping off an edge opens it over the first 75 ms.
    if (!p.controller.grounded) {
      const air = p.velocity.y > 1 ? 1 : THREE.MathUtils.smoothstep(p.airborneFor, 1 / 120, .075);
      s += air * this.spec.spreadAir * (1 - p.adsBlend * .35);
    }
    // The accuracy bonus follows the same spring as the capsule and sights.
    s *= THREE.MathUtils.lerp(1, this.spec.spreadCrouch, this.stance);
    s += this.spread * (1 - p.adsBlend * 0.35);
    return Math.min(s, this.spec.spreadMax * 2);
  }

  _aimBasis() {
    // Use the displayed breathing, lean and recoil in every game mode.
    // Apply the pre-click part of an unpresented flick to this ray only.
    const dir = this.aimCamera
      ? _axis.set(0, 0, -1).applyQuaternion(this.aimCamera.quaternion)
      : this.player.forward(_axis);
    if (this.lookX || this.lookY) {
      const yaw = Math.atan2(-dir.x, -dir.z) - this.lookX;
      const pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))
        - this.lookY, -Math.PI / 2 + .015, Math.PI / 2 - .015);
      dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    }
    _right.set(dir.z, 0, -dir.x);
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
    _right.normalize();
    _up.crossVectors(_right, dir).normalize();
  }

  _shotDirection(spread, pellet, rotation) {
    const dir = _dir.copy(_axis);
    if (spread > 1e-5) {
      // One sample per equal-area ring. Rotate the whole pattern per
      // trigger and jitter the golden-angle spacing to avoid a fixed star.
      // A single projectile keeps the original uniform disc and RNG order.
      const count = this.spec.pellets;
      const a = count === 1 ? this.rng.next() * Math.PI * 2
        : rotation + pellet * GOLDEN_ANGLE + (this.rng.next() - .5) * .7;
      const r = Math.sqrt((pellet + this.rng.next()) / count) * spread;
      dir.addScaledVector(_right, Math.cos(a) * r);
      dir.addScaledVector(_up, Math.sin(a) * r);
      dir.normalize();
    }
    return dir;
  }

  hudState(out = { name: '', ammo: 0, magSize: 0, reserve: 0, mode: '', reloading: false, reloadProgress: 0, spread: 0 }) {
    out.name = this.spec.name;
    out.ammo = this.ammo;
    out.magSize = this.spec.magSize;
    out.reserve = this.reserve;
    out.mode = FIRE_MODE_NAME[this.fireMode];
    out.reloading = this.reloading;
    out.reloadProgress = this.reloadProgress;
    out.spread = this.currentSpread();
    return out;
  }
}

const _origin = new THREE.Vector3();
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const _axis = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
export { CARBINE };
