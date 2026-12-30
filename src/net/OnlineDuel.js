import * as THREE from 'three';
import { CharacterRig } from '../game/CharacterRig.js';
import { createHitboxes, poseHitboxes } from '../game/Character.js';
import { movementPath, validOrigin } from './DuelValidation.js';
import { MotionBuffer } from './MotionBuffer.js';
import { HitHistory } from './HitHistory.js';
import { SURFACE_NAMES } from '../physics/BVH.js';
import { SeededRandom } from '../core/SeededRandom.js';
import { GRENADE } from '../combat/Combat.js';
import { MUZZLE_Z, RECEIVER_OFFSET } from '../weapons/WeaponGeometry.js';
import { ARSENAL } from '../weapons/Arsenal.js';

function vector(v, limit) {
  return Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= limit);
}
function inArena(p) {
  return vector(p, 28) && Math.abs(p[0]) <= 10.5 && p[2] >= -26.5 && p[2] <= 13.5 && p[1] >= -1 && p[1] <= 5;
}

// Each player drives their own controller. The host traces both weapons
// through the arena, runs damage, and decides respawns and the final score.
export class OnlineDuel {
  constructor(game, room) {
    this.game = game;
    this.room = room;
    this.host = room.host;
    this.rival = game.director.createCharacter('B', 1);
    this.motion = new MotionBuffer();
    this.poses = [];
    this.nextPosition = new THREE.Vector3();
    if (this.host) {
      // Simulate the body seen by the guest without a second mesh or draw.
      this.body = new CharacterRig((x, z) => game.world.groundAt(x, z));
      this.body.weaponId = game.weapon.spec.id;
      this.history = new HitHistory(game.playerTarget, createHitboxes());
      this.remoteTicks = new HitHistory(this.rival, this.rival.hitboxes, 2);
    }
    this.position = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.shotOrigin = new THREE.Vector3();
    this.muzzle = new THREE.Vector3();
    this.barrel = new THREE.Vector3();
    this.direction = new THREE.Vector3();
    this.before = new THREE.Vector3();
    this.nextPose = 0;
    this.countdown = 2;
    this.localLife = this.remoteLife = 0;
    this.grenades = GRENADE.carried;
    this.status = document.createElement('div');
    this.status.id = 'friend-state';
    this.status.setAttribute('role', 'status');
    this.protection = document.createElement('div');
    this.protection.id = 'friend-protection';
    this.protection.hidden = true;
    this.protection.textContent = 'Spawn protection · Ends on attack';
    game.hud.el.append(this.status, this.protection);
    game.combat.previewOnly = !this.host;
    this.rival.onDamaged = (amount, info) => {
      this.remoteRegen = game.player.regenDelay;
      if (this.host) this.sendDamage(false, amount, info);
    };
    this.rival.onKilled = info => {
      this.redeploy = game.match.respawnDelay;
      game.hud.radar.contacts.delete(1);
      game.match.registerKill(info.source === this.rival ? 1 : 0, 1, { headshot: info.zone === 'head' });
    };
    room.round++;
    room.receive = data => this.receive(data);
    const arena = game.world.duel;
    const rng = new SeededRandom(201 + room.round);
    const south = arena.spawn(rng, null);
    const north = arena.spawn(rng, { position: south, alive: true, getEyePosition: v => { v.copy(south).y += 1.55; } });
    this.spawnRival(this.host ? south : north);
    this.start = this.host ? north : south;
    room.send({ type: 'ready', gun: game.weapon.spec.id });
  }

  spawnRival(point) {
    this.position.copy(point);
    this.remoteProtected = 1.25;
    this.remoteRegen = 0;
    this.nextShot = this.nextPellet = this.shotNumber = 0;
    this.nextPose = 0;
    this.motion.clear();
    this.poses.length = 0;
    this.poseStart = this.game.match.elapsed;
    this.poseArrival = performance.now() / 1000;
    this.previousCursor = this.seen = -1;
    this.presented = null;
    this.airTime = 0;
    this.fallSpeed = 0;
    this.stride = 0;
    this.reloadPhase = -1;
    this.rival.spawn(point, Math.atan2(point.x, point.z - this.game.world.duel.center));
    this.rival.spawnProtected = true;
  }

  frozen(dt) {
    let text = '';
    if (this.room.remoteReady !== this.room.round) text = 'Waiting for your friend';
    else if (this.remotePaused) text = 'Friend paused';
    else if (this.countdown > 0) {
      if (!this.loadout) {
        this.loadout = ARSENAL.find(w => w.id === this.room.remoteGun) ?? ARSENAL[0];
        this.rival.equip(this.loadout.id);
        this.game.stageCharacters([this.rival]);
      }
      text = 'First to 7   ·   ' + Math.ceil(this.countdown);
      if (!this.status.dataset.loadout) {
        this.status.dataset.loadout = 'You  /  ' + this.game.weapon.spec.model + '     VS     ' + this.loadout.model + '  /  Friend';
      }
      this.countdown -= dt;
    }
    if (text !== this.status.textContent) {
      this.status.textContent = text;
      if (!text || this.remotePaused) delete this.status.dataset.loadout;
    }
    return !!text;
  }

  sendDamage(local, amount, info) {
    const { game } = this;
    const victim = local ? game.player : this.rival;
    this.room.send({
      shot: local && info.kind !== 'explosion' ? this.shotNumber : undefined,
      type: 'damage', local: !local, hp: Math.max(0, victim.health), amount,
      self: info.source === (local ? game.playerTarget : this.rival),
      direction: info.direction?.toArray(), impulse: info.impulse, part: info.part,
      zone: info.zone, explosion: info.kind === 'explosion', point: info.point?.toArray()
    });
  }

  applyResult(data) {
    const { game, rival } = this;
    const { hp, amount, local, zone, self, explosion } = data;
    if (this.host || !Number.isFinite(hp) || hp < 0 || hp > 100 ||
        !Number.isFinite(amount) || amount <= 0 || amount > 500 || !['head','limb','body'].includes(zone)) return;
    const target = local ? game.playerTarget : rival;
    if (!target.alive) return;
    const source = local === self ? game.playerTarget : rival;
    const point = vector(data.point, 40) ? new THREE.Vector3().fromArray(data.point) : target.position;
    // Use the host's remaining health even across a regeneration tick.
    if (local) {
      game.player.spawnProtect = 0;
      game.player.health = hp + amount;
    } else rival.health = hp + amount;
    const direction = vector(data.direction, 1.01) ? new THREE.Vector3().fromArray(data.direction).normalize() : null;
    const impulse = Number.isFinite(data.impulse) ? THREE.MathUtils.clamp(data.impulse, 0, 7) : 4;
    const part = data.part === 'torso' ? 'chest' : data.part;
    const killed = target.applyDamage(amount, {
      source, point, zone, direction, impulse, part, kind: explosion ? 'explosion' : 'bullet'
    });
    if (!local && !self && !explosion) {
      game.audio.playFleshImpact(point, zone);
      const shot = Number.isSafeInteger(data.shot) && data.shot > 0 && data.shot <= game.weapon.totalShots
        ? data.shot : game.weapon.totalShots;
      game.combat.onHitConfirm({ target: 1, zone, damage: amount, killed, position: point, shot });
    }
  }

  sendPose() {
    const { player, match, weapon } = this.game;
    if (!player.alive || this.nextPose > 0 || !match.elapsed || this.remotePaused) return;
    // Coalesce catch-up ticks into one current snapshot per rendered frame.
    const fast = this.room.binaryMotion && this.room.motion?.readyState === 'open';
    this.nextPose = Math.max(0, this.nextPose + 1 / (fast ? 60 : 40));
    this.room.sendPose({
      type: 'pose', life: this.localLife, stamp: match.elapsed, p: player.position.toArray(),
      v: player.velocity.toArray(), sliding: player.sliding, sprinting: player.sprinting,
      lean: player.leanBlend, grounded: player.controller.grounded, surface: player.controller.groundSurface,
      yaw: player.yaw, pitch: player.pitch, crouch: player.crouched || player.sliding,
      aiming: !player.sprinting && (player.wantsAds || player.timeSinceFire < .45),
      reload: weapon.reloading ? weapon.reloadProgress : -1, time: match.timeLeft
    });
  }

  present(alpha) {
    const { player } = this.game;
    const shield = player.alive && player.spawnProtect > 0 && this.countdown <= 0;
    if (this.protection.hidden === shield) this.protection.hidden = !shield;
    if (shield) this.protection.style.setProperty('--remaining', String(player.spawnProtect / 1.25));
    if (!this.rival.alive || this.motion.cursor < 0) return;
    this.seen = this.previousCursor < 0 ? this.motion.cursor
      : THREE.MathUtils.lerp(this.previousCursor, this.motion.cursor, alpha);
    if (this.host) this.presented = this.remoteTicks.present(alpha);
  }

  throwGrenade(origin, velocity) {
    this.game.player.spawnProtect = 0;
    this.room.send({ type: 'grenade', life: this.localLife, p: origin.toArray(), v: velocity.toArray() });
  }

  endRemoteProtection() {
    this.remoteProtected = 0;
    this.rival.spawnProtected = false;
  }

  fire(origin, direction, pellet) {
    this.game.player.spawnProtect = 0;
    if (!pellet) this.body?.addRecoil(this.game.weapon.spec.recoil);
    this.room.send({
      type: 'shot', shot: this.game.weapon.totalShots, life: this.localLife, p: origin.toArray(), d: direction.toArray(),
      stamp: this.game.match.elapsed, seen: this.seen, seenLife: this.remoteLife,
      gun: this.game.weapon.spec.id, pellet
    });
    return this.presented;
  }

  receiveShot(data) {
    const { rival, game } = this;
    const gun = this.loadout;
    if (!Number.isSafeInteger(data.shot) || data.shot <= 0) return;
    if (!gun || data.gun !== gun.id || !Number.isFinite(data.stamp) || data.stamp < 0 || data.stamp > 301 ||
        !Number.isInteger(data.pellet) || data.pellet < 0 || data.pellet >= gun.pellets ||
        !vector(data.d, 1.01) || !inArena(data.p)) return;
    // Reject replays and impossible clock jumps in the shooter's clock.
    // Movement can arrive before or after a reliable shot on a different stream.
    if (this.motion.latest >= 0 && Math.abs(data.stamp - this.motion.latest) > .75) return;
    if (!Number.isFinite(data.seen) || (data.seen < 0 && data.seen !== -1)) return;
    if (this.host && data.seen > game.match.elapsed) return;
    const origin = this.eye.fromArray(data.p);
    const direction = this.direction.fromArray(data.d);
    if (direction.lengthSq() < .98 || direction.lengthSq() > 1.02) return;
    if (!data.pellet) {
      // Validate against firing time so bunched arrivals don't eat rounds.
      if (data.shot <= this.shotNumber ||
          !validOrigin(origin, data.stamp, this.poses, this.position, game.world.bvh)) return;
      if (data.stamp < this.nextShot - 1e-6) { this.nextPellet = 0; return; }
      this.nextPellet = 1;
      this.nextShot = data.stamp + 60 / gun.rpm - 1 / 120;
      this.shotStamp = data.stamp;
      this.shotSeen = data.seen;
      this.shotSeenLife = data.seenLife;
      this.shotOrigin.copy(origin);
      this.shotNumber = data.shot;
      this.endRemoteProtection();
      this.gun = gun;
      game.director.onAgentFire(1, origin);
      rival.rig.getMuzzle(this.muzzle, this.barrel, RECEIVER_OFFSET - MUZZLE_Z[gun.id]);
      game.combat.spawnMuzzleFlash(this.muzzle, this.barrel, false);
      game.audio.playGunshot(origin, { firstPerson: false });
      rival.rig.addRecoil(gun.recoil);
    } else {
      if (this.gun !== gun || this.shotNumber !== data.shot || this.shotStamp !== data.stamp ||
          this.nextPellet !== data.pellet || data.seen !== this.shotSeen ||
          data.seenLife !== this.shotSeenLife || !origin.equals(this.shotOrigin)) return;
      this.nextPellet++;
    }
    // An attack always drops spawn protection, including one fired before
    // the first pose arrives. Never apply that shot to an unseen new life.
    // A frozen image outside the retained history cannot support a hit.
    // Keep the reliable shot effects, but never trace against another pose.
    if (this.host && (data.seenLife !== this.localLife || data.seen < 0 ||
        game.match.elapsed - data.seen > .21)) return;
    const history = this.history?.at(data.seen, game.match.elapsed, this.localLife, this.room.ping);
    if (this.host && !history) return;
    game.combat.fireBullet({ origin, direction, owner: rival, muzzle: this.muzzle, history,
      damage: gun.damage, spec: gun, firstPerson: false });
  }

  receive(data) {
    const { game, rival } = this;
    if (game.match.ended) return;
    if (data.type === 'pause') { this.remotePaused = data.paused === true; return; }
    if (data.type === 'damage') return this.applyResult(data);
    if (data.type === 'expired' && !this.host) {
      game.match.update(game.match.timeLeft + 1);
      return;
    }
    if (data.type === 'spawn' && !this.host && inArena(data.p)) {
      const pos = new THREE.Vector3().fromArray(data.p);
      if (data.local && !game.player.alive) {
        this.localLife++;
        game._respawnPlayer(false, pos);
      } else if (!data.local && !rival.alive) {
        this.remoteLife++;
        this.spawnRival(pos);
      }
      return;
    }
    if (data.life !== this.remoteLife || !rival.alive || this.room.remoteReady !== this.room.round) return;
    if (data.type === 'pose' && (data.v === undefined || vector(data.v, 32)) &&
        inArena(data.p) && Number.isFinite(data.yaw) &&
        Number.isFinite(data.pitch) && Math.abs(data.pitch) < 1.6 && Math.abs(data.yaw) < 1e6 &&
        Number.isFinite(data.reload) && data.reload >= -1 && data.reload <= 1 &&
        Number.isFinite(data.lean) && Math.abs(data.lean) <= 1 &&
        Number.isInteger(data.surface) && data.surface >= 0 && data.surface < SURFACE_NAMES.length &&
        typeof data.crouch === 'boolean' && typeof data.aiming === 'boolean' && typeof data.grounded === 'boolean') {
      const arrival = performance.now() / 1000;
      const latest = this.motion.latest;
      if (!Number.isFinite(data.stamp) || data.stamp <= latest || data.stamp < 0 || data.stamp > 301) return;
      const gap = latest < 0 ? Math.max(.12, game.match.elapsed - this.poseStart) : data.stamp - latest;
      if (latest >= 0 && gap > arrival - this.poseArrival + .45) return;
      const next = this.nextPosition.fromArray(data.p);
      const path = movementPath(game.world, this.position, next, gap);
      if (path === false || !this.motion.push(data, arrival, path)) return;
      this.poseArrival = arrival;
      if (this.poses.length === 24) this.poses.shift();
      this.poses.push(data);
      this.position.fromArray(data.p);
      if (!this.host && Number.isFinite(data.time) && data.time > 0 && data.time <= 300) {
        const estimate = Math.max(0, data.time - Math.min(.2, (this.room.ping ?? 0) / 2000));
        const drift = estimate - game.match.timeLeft;
        game.match.timeLeft += Math.abs(drift) > .5 ? drift : .1 * drift;
      }
    } else if (this.countdown > .25) return;
    else if (data.type === 'shot') this.receiveShot(data);
    else if (data.type === 'grenade' && this.grenades > 0 && inArena(data.p) && vector(data.v, 36)) {
      const position = new THREE.Vector3().fromArray(data.p);
      if (position.distanceToSquared(this.position) > 6) return;
      this.endRemoteProtection();
      this.grenades--;
      game.combat.throwGrenade({ position, velocity: new THREE.Vector3().fromArray(data.v), owner: rival, team: 'B' });
    }
  }

  update(dt) {
    const { game, rival } = this;
    this.nextPose -= dt;
    if (this.host && game.player.alive) {
      const { player, weapon } = game;
      if (this.bodyLife !== this.localLife) {
        this.body.reset();
        this.bodyLife = this.localLife;
      }
      this.body.root.copy(player.position);
      this.body.update(dt, {
        yaw: player.yaw, pitch: player.pitch, peek: player.leanBlend, velocity: player.velocity,
        stance: player.crouched || player.sliding ? 'crouch' : 'stand',
        grounded: player.controller.grounded, sprinting: player.sprinting, sliding: player.sliding,
        aiming: !player.sprinting && (player.wantsAds || player.timeSinceFire < .45),
        reloadPhase: weapon.reloading ? weapon.reloadProgress : -1
      }, false);
      poseHitboxes(this.history.hitboxes, this.body.joints);
      this.history.record(game.match.elapsed, this.localLife);
    }
    if (!rival.alive) {
      rival.update(dt);
      if (this.host && (this.redeploy -= dt) <= 0) {
        const point = game.world.duel.spawn(game.rng, game.playerTarget);
        this.remoteLife++;
        this.spawnRival(point);
        this.room.send({ type: 'spawn', local: true, p: point.toArray() });
      }
      return;
    }
    this.remoteProtected -= dt;
    rival.spawnProtected = this.remoteProtected > 0;
    if ((this.remoteRegen -= dt) <= 0) rival.health = Math.min(100, rival.health + game.player.regenRate * dt);
    this.previousCursor = this.motion.cursor;
    const pose = this.motion.sample(dt);
    if (!pose) return;
    this.before.copy(rival.position);
    rival.position.copy(pose.position);
    rival.velocity.subVectors(rival.position, this.before).multiplyScalar(1 / dt).clampLength(0, 10);
    if (pose.hasVelocity) rival.velocity.lerp(pose.velocity, .72).clampLength(0, 10);
    rival.update(dt, {
      yaw: pose.yaw, pitch: pose.pitch, peek: pose.lean,
      grounded: pose.grounded, sliding: pose.sliding, sprinting: pose.sprinting,
      stance: pose.crouch ? 'crouch' : 'stand', aiming: pose.aiming, reloadPhase: pose.reload
    });
    this.remoteTicks?.record(this.motion.cursor, this.remoteLife);
    if (pose.reload >= 0 && this.reloadPhase < 0) game.audio.playReload(rival.position, .65);
    this.reloadPhase = pose.reload;
    if (!pose.grounded) {
      if (!this.airTime && rival.velocity.y > 1) game.audio.playJump(rival.position, pose.surface);
      this.airTime += dt;
      this.fallSpeed = Math.max(this.fallSpeed, -rival.velocity.y);
      return;
    }
    if (this.airTime > .12 && this.fallSpeed > 2) {
      game.audio.playFootstep(rival.position, pose.surface, Math.min(1.6, .7 + (this.fallSpeed - 2) * .155));
      this.stride = 0;
    }
    this.airTime = this.fallSpeed = 0;
    if (!pose.sliding) {
      const speed = Math.hypot(rival.velocity.x, rival.velocity.z);
      this.stride += speed * dt;
      const length = pose.crouch ? 1.9 : speed > 6 ? 2.75 : 2.35;
      if (this.stride >= length) {
        this.stride -= length;
        game.audio.playFootstep(rival.position, pose.surface, pose.crouch ? .35 : speed > 6 ? 1 : .68);
      }
    }
  }

  dispose(rematch = false) {
    this.game.combat.previewOnly = false;
    this.status.remove();
    this.protection.remove();
    if (!rematch) this.room.close();
  }
}
