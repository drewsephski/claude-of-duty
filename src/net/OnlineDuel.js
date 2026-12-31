import { TIME_EPS, MS_EPS, tickDown } from '../core/Time.js';
import * as THREE from 'three';
import { CharacterRig } from '../game/CharacterRig.js';
import { createHitboxes, poseHitboxes } from '../game/Character.js';
import { movementPath, validOrigin } from './DuelValidation.js';
import { MotionBuffer } from './MotionBuffer.js';
import { HitHistory, rewindLimit } from './HitHistory.js';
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
    this.rigVelocity = new THREE.Vector3();
    this.viewLife = -1;
    this.lastSent = this.lastSendTime = -1;
    this.nextSendTime = 0;
    this.nextRequest = this.nextResponse = 0;
    this.metrics = { sent: 0, serviced: 0, received: 0, held: 0, samples: 0,
      maxCorrection: 0, maxAge: 0, rejected: Object.create(null), localRejected: Object.create(null),
      incomingRejected: Object.create(null), confirmed: 0, confirmMs: 0 };
    this.firedAt = new Float64Array(64);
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
    // Service simulation only when rAF is falling behind and the main thread
    // is available. Never queue snapshots for steps within a catch-up burst.
    const pulse = () => {
      this.service(performance.now());
      if (this.pulse !== null) this.pulse = setTimeout(pulse, this.pulseDelay(performance.now()));
    };
    this.pulse = setTimeout(pulse, 17);
  }

  spawnRival(point) {
    this.position.copy(point);
    this.before.copy(point);
    this.rigVelocity.set(0, 0, 0);
    this.remoteProtected = 1.25;
    this.remoteRegen = 0;
    this.nextShot = this.nextPellet = this.shotNumber = 0;
    this.lastSent = -1;
    this.motion.clear(point);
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
      this.countdown = tickDown(this.countdown, dt);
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
      victimLife: local ? this.localLife : this.remoteLife,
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
    if (data.victimLife !== undefined && data.victimLife !== (local ? this.localLife : this.remoteLife)) return;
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
      this.confirm(shot);
      game.combat.onHitConfirm({ target: 1, zone, damage: amount, killed, position: point, shot });
    }
  }

  posePeriod() {
    return 1000 / (this.room.binaryMotion && this.room.motion?.readyState === 'open' ? 60 : 40);
  }

  poseDue(now, period) {
    return now - this.lastSendTime >= period * .6 - MS_EPS &&
      (this.lastSent < 0 || now >= this.nextSendTime - period * .24 - MS_EPS);
  }

  pulseDelay(now) {
    // Follow the last successful send, not a free-running 16 ms interval.
    // On healthy displays rAF gets first refusal. Avoid polling dead peers.
    const { loop, state, player } = this.game;
    if (state !== 'playing' || !player.alive || this.remotePaused || this.countdown > 0) return 50;
    const deadline = loop.smoothedFrameMs < 20 ? Math.max(this.nextSendTime, loop._lastFrame + 24) : this.nextSendTime;
    return Math.max(4, Math.ceil(deadline - now - MS_EPS));
  }

  service(now) {
    const { loop, state } = this.game;
    const period = this.posePeriod();
    if (state !== 'playing' || !this.game.player.alive || this.remotePaused || this.countdown > 0 ||
        (loop.smoothedFrameMs < 20 && now - loop._lastFrame < 24) ||
        !this.poseDue(now, period) || !loop.service(now)) return;
    this.metrics.serviced++;
    this.game.input.endFrame();
    this.game._steppedThisFrame = false;
    this.sendPose();
  }

  skip(seconds) {
    if (this.remotePaused || this.countdown > 0 || this.room.remoteReady !== this.room.round) return;
    const { match } = this.game;
    if (this.host) {
      // HitHistory refuses interpolation across gaps. Valid samples from
      // just before a short hitch can still validate in-flight attacks.
      match.update(seconds);
    } else {
      match.elapsed += seconds;
      match.timeLeft = Math.max(0, match.timeLeft - seconds);
    }
    this.viewLife = -1;
    this.seen = -1;
    this.presented = null;
  }

  sendPose(reliable = false) {
    const { player, match, weapon } = this.game;
    if (!player.alive || !match.elapsed || this.remotePaused || match.ended || this.countdown > 0) return;
    const now = performance.now();
    // Pace transport in wall time. A 16/17/17 ms display cadence can
    // alternate one and three simulation ticks per frame. Requiring two
    // ticks since the last send loses a third of the available updates.
    const period = this.posePeriod();
    const deadline = this.lastSent < 0 ? now : this.nextSendTime;
    if (!reliable && (match.elapsed <= this.lastSent || !this.poseDue(now, period))) return;
    const pose = {
      type: 'pose', life: this.localLife, stamp: match.elapsed, p: player.position.toArray(),
      v: player.velocity.toArray(), sliding: player.sliding, sprinting: player.sprinting,
      lean: player.leanBlend, grounded: player.controller.grounded, surface: player.controller.groundSurface,
      yaw: player.yaw, pitch: player.pitch, crouch: player.crouched || player.sliding,
      aiming: !player.sprinting && (player.wantsAds || player.timeSinceFire < .45),
      reload: weapon.reloading ? weapon.reloadProgress : -1, time: match.timeLeft
    };
    if (reliable) this.room.send(pose);
    else if (this.room.sendPose(pose) === false) return;
    // Preserve phase through small scheduling errors. A long stall or a
    // reliable resync starts a fresh period, never a burst of overdue poses.
    this.nextSendTime = (reliable || now > deadline + period * .5 + MS_EPS ? now : deadline) + period;
    this.lastSent = match.elapsed;
    this.lastSendTime = now;
    this.metrics.sent++;
  }

  poseAge(now = performance.now() / 1000) {
    if (this.motion.latest < 0 || !Number.isFinite(this.poseArrival)) return Infinity;
    const { latest, clockOffset } = this.motion;
    const delivery = Number.isFinite(clockOffset) ? Math.min(this.poseArrival, latest + clockOffset) : this.poseArrival;
    return Math.max(0, now - delivery);
  }

  reject(reason, local = false) {
    const counts = this.metrics?.rejected;
    if (counts) counts[reason] = (counts[reason] || 0) + 1;
    const side = local ? this.metrics?.localRejected : this.metrics?.incomingRejected;
    if (side) side[reason] = (side[reason] || 0) + 1;
    return null;
  }

  confirm(shot) {
    const slot = shot % this.firedAt.length;
    if (!this.firedAt[slot]) return;
    this.metrics.confirmMs += performance.now() - this.firedAt[slot];
    this.metrics.confirmed++;
    this.firedAt[slot] = 0;
  }

  present(alpha) {
    const { player } = this.game;
    // Player.updateView interpolates the eye between these two ticks.
    // Retain its time until another camera is submitted, even when the
    // network pulse advances the simulation between rendered frames.
    this.viewLife = player.alive ? this.localLife : -1;
    this.viewStamp = Math.max(0, this.game.match.elapsed - (1 - alpha) * this.game.loop.fixedDt);
    const shield = player.alive && player.spawnProtect > 0 && this.countdown <= 0;
    if (this.protection.hidden === shield) this.protection.hidden = !shield;
    if (shield) this.protection.style.setProperty('--remaining', String(player.spawnProtect / 1.25));
    if (!this.rival.alive || this.motion.cursor < 0) return;
    const stamp = this.motion.sourceStamp;
    this.seen = stamp < 0 || this.previousCursor < 0 ? -1
      : THREE.MathUtils.lerp(this.previousCursor, stamp, alpha);
    if (this.host) this.presented = this.seen < 0 ? null : this.remoteTicks.present(alpha);
  }

  throwGrenade(origin, velocity) {
    this.game.player.spawnProtect = 0;
    this.room.send({ type: 'grenade', life: this.localLife, p: origin.toArray(), v: velocity.toArray() });
  }

  endRemoteProtection() {
    this.remoteProtected = 0;
    this.rival.spawnProtected = false;
  }

  hasFreshView() {
    const age = this.game.match.elapsed - this.viewStamp;
    return this.viewLife === this.localLife && this.viewStamp >= 0 &&
      age >= -TIME_EPS && age <= .1 + TIME_EPS;
  }

  fire(origin, direction, pellet) {
    this.game.player.spawnProtect = 0;
    if (!pellet) {
      this.body?.addRecoil(this.game.weapon.spec.recoil);
      const now = performance.now();
      this.firedAt[this.game.weapon.totalShots % this.firedAt.length] = now;
      // One synchronous trigger can trace nine pellets. They all saw the
      // same opponent, even if tracing crosses the freshness deadline.
      this.triggerPoseAge = this.poseAge(now / 1000);
    }
    const age = this.triggerPoseAge;
    const fresh = this.hasFreshView();
    const valid = fresh && this.rival.alive && this.seen >= 0 && this.motion.latest - this.seen + age <= .21 + TIME_EPS;
    this.room.send({
      type: 'shot', shot: this.game.weapon.totalShots, life: this.localLife, p: origin.toArray(), d: direction.toArray(),
      view: fresh ? this.viewStamp : -1,
      stamp: this.game.match.elapsed, seen: valid ? this.seen : -1, seenLife: this.remoteLife,
      gun: this.game.weapon.spec.id, pellet
    });
    if (!this.rival.alive) return this.reject('target-dead', true);
    if (!fresh) return this.reject('stale-view', true);
    if (!valid) return this.reject(this.seen < 0 ? 'unconfirmed-pose' : 'stale-target', true);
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
    if (this.motion.latest >= 0 && Math.abs(data.stamp - this.motion.latest) > .75 + TIME_EPS) return this.reject('clock');
    if (!Number.isFinite(data.seen) || (data.seen < 0 && data.seen !== -1)) return;
    if (this.host && data.seen > game.match.elapsed + TIME_EPS) return this.reject('future');
    const origin = this.eye.fromArray(data.p);
    const direction = this.direction.fromArray(data.d);
    if (direction.lengthSq() < .98 || direction.lengthSq() > 1.02) return;
    if (!data.pellet) {
      // Validate against firing time so bunched arrivals don't eat rounds.
      if (data.shot <= this.shotNumber) return this.reject('duplicate');
      if (!validOrigin(origin, data.stamp, this.poses, this.position, game.world.bvh, data.view)) return this.reject('origin');
      if (data.stamp < this.nextShot - TIME_EPS) { this.nextPellet = 0; return this.reject('cadence'); }
      // Keep the volley closed until the host accepts the first trace.
      // A pose arriving between reliable messages cannot revive a rejected shot.
      this.nextPellet = 0;
      this.nextShot = data.stamp + 60 / gun.rpm - 1 / 120;
      this.shotStamp = data.stamp;
      this.shotView = data.view;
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
      if (this.gun !== gun || this.shotNumber !== data.shot || this.shotStamp !== data.stamp || this.shotView !== data.view ||
          this.nextPellet !== data.pellet || data.seen !== this.shotSeen ||
          data.seenLife !== this.shotSeenLife || !origin.equals(this.shotOrigin)) return this.reject('pellet');
    }
    // An attack always drops spawn protection, including one fired before
    // the first pose arrives. Never apply that shot to an unseen new life.
    // A frozen image outside the retained history cannot support a hit.
    // Keep the reliable shot effects, but never trace against another pose.
    if (this.host) {
      if (game.player?.alive === false) return this.reject('target-dead');
      if (data.seenLife !== this.localLife) return this.reject('life');
      if (data.seen < 0 || game.match.elapsed - data.seen > rewindLimit(this.room.ping) + TIME_EPS) {
        return this.reject('stale-target');
      }
      if (this.poseAge() > .21 + TIME_EPS || Math.abs(data.stamp - this.motion.latest) > .21 + TIME_EPS) return this.reject('stale-shooter');
    }
    const history = this.history?.at(data.seen, game.match.elapsed, this.localLife, this.room.ping);
    if (this.host && !history) return this.reject('history');
    this.nextPellet = data.pellet + 1;
    game.combat.fireBullet({ origin, direction, owner: rival, muzzle: this.muzzle, history,
      damage: gun.damage, spec: gun, firstPerson: false });
  }

  receive(data) {
    const { game, rival } = this;
    if (game.match.ended) return;
    if (data.type === 'resync') {
      const now = performance.now() / 1000;
      if (now >= this.nextResponse && game.state === 'playing') {
        this.nextResponse = now + .12;
        this.sendPose(true);
      }
      return;
    }
    if (data.type === 'pause') {
      this.remotePaused = data.paused === true;
      this.motion.clockOffset = Infinity;
      return;
    }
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
    if (data.life !== this.remoteLife || !rival.alive || this.room.remoteReady !== this.room.round) {
      if (data.type === 'shot') this.reject(data.life !== this.remoteLife ? 'shooter-life'
        : !rival.alive ? 'shooter-dead' : 'not-ready');
      return;
    }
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
      if (!this.motion.plausible(data.stamp, arrival)) return;
      const next = this.nextPosition.fromArray(data.p);
      const path = movementPath(game.world, this.position, next, gap);
      if (path === false || !this.motion.push(data, arrival, path)) return;
      this.poseArrival = arrival;
      this.metrics.received++;
      this.metrics.maxCorrection = Math.max(this.metrics.maxCorrection, this.motion.correction);
      if (this.poses.length === 24) this.poses.shift();
      this.poses.push(data);
      this.position.fromArray(data.p);
      if (!this.host && Number.isFinite(data.time) && data.time > 0 && data.time <= 300) {
        const estimate = Math.max(0, data.time - Math.min(.2, (this.room.ping ?? 0) / 2000));
        const drift = estimate - game.match.timeLeft;
        game.match.timeLeft += Math.abs(drift) > .5 ? drift : .1 * drift;
      }
    } else if (this.countdown > .25 + TIME_EPS) return;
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
    if (rival.alive && !this.remotePaused) {
      const now = performance.now() / 1000;
      const age = this.poseAge(now);
      // Heartbeats can continue even while the unordered stream is dead.
      // Ask for one reliable anchor, rate-limited in both directions.
      if (Math.max(now - this.poseArrival, Number.isFinite(age) ? age : 0) > .13 && now >= this.nextRequest) {
        this.nextRequest = now + .15;
        this.room.send({ type: 'resync' });
      }
      if (Number.isFinite(age)) this.metrics.maxAge = Math.max(age, this.metrics.maxAge);
    }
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
      if (this.host && (this.redeploy -= dt) <= TIME_EPS) {
        const point = game.world.duel.spawn(game.rng, game.playerTarget);
        this.remoteLife++;
        this.spawnRival(point);
        this.room.send({ type: 'spawn', local: true, p: point.toArray() });
      }
      return;
    }
    this.remoteProtected = tickDown(this.remoteProtected, dt);
    rival.spawnProtected = this.remoteProtected > 0;
    if ((this.remoteRegen -= dt) <= 0) rival.health = Math.min(100, rival.health + game.player.regenRate * dt);
    this.previousCursor = this.motion.sourceStamp;
    const pose = this.motion.sample(dt);
    if (!pose) return;
    this.metrics.samples++;
    if (pose.cursor === pose.latest) this.metrics.held++;
    this.before.copy(rival.position);
    rival.position.copy(pose.position);
    // Filter gait, never the root or the rewind cursor. A held packet
    // settles towards rest and retimed routes cannot drive a 17 m/s gait.
    const gait = this.rigVelocity.subVectors(rival.position, this.before).multiplyScalar(1 / dt);
    if (pose.hasVelocity) gait.lerp(pose.velocity, .72);
    gait.clampLength(0, pose.hasVelocity ? 10 : 8);
    rival.velocity.lerp(gait, 1 - Math.exp(-dt * (pose.hasVelocity ? 65 : 32)));
    rival.velocity.y = gait.y;
    rival.update(dt, {
      yaw: pose.yaw, pitch: pose.pitch, peek: pose.lean,
      grounded: pose.grounded, sliding: pose.sliding, sprinting: pose.sprinting,
      stance: pose.crouch ? 'crouch' : 'stand', aiming: pose.aiming, reloadPhase: pose.reload
    });
    this.remoteTicks?.record(this.motion.sourceStamp, this.remoteLife);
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
    clearTimeout(this.pulse);
    this.pulse = null;
    this.game.combat.previewOnly = false;
    this.status.remove();
    this.protection.remove();
    if (!rematch) this.room.close();
  }
}
