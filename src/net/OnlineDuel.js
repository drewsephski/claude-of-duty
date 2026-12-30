import * as THREE from 'three';
import { SeededRandom } from '../core/SeededRandom.js';
import { GRENADE } from '../combat/Combat.js';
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
    this.position = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.direction = new THREE.Vector3();
    this.before = new THREE.Vector3();
    this.nextPose = 0;
    this.countdown = 2;
    this.localLife = this.remoteLife = 0;
    this.grenades = GRENADE.carried;
    this.status = document.createElement('div');
    this.status.id = 'friend-state';
    game.hud.el.append(this.status);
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
    room.send({ type: 'ready' });
  }

  spawnRival(point) {
    this.position.copy(point);
    this.remoteProtected = 1.25;
    this.remoteRegen = 0;
    this.nextShot = this.nextPellet = 0;
    this.goal = null;
    this.rival.spawn(point, Math.atan2(point.x, point.z - this.game.world.duel.center));
    this.rival.spawnProtected = true;
  }

  frozen(dt) {
    let text = '';
    if (this.room.remoteReady !== this.room.round) text = 'Waiting for your friend';
    else if (this.remotePaused) text = 'Friend paused';
    else if (this.countdown > 0) {
      text = 'Duel starts in ' + Math.ceil(this.countdown);
      this.countdown -= dt;
    }
    if (text !== this.status.textContent) this.status.textContent = text;
    return !!text;
  }

  sendDamage(local, amount, info) {
    const { game } = this;
    const victim = local ? game.player : this.rival;
    this.room.send({
      type: 'damage', local: !local, hp: Math.max(0, victim.health), amount,
      self: info.source === (local ? game.playerTarget : this.rival),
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
    const killed = target.applyDamage(amount, { source, point, zone, kind: explosion ? 'explosion' : 'bullet' });
    if (!local && !self && !explosion) {
      game.combat.onHitConfirm({ target: 1, zone, damage: amount, killed, position: point });
    }
  }

  sendPose() {
    const { player, match, weapon } = this.game;
    if (!player.alive) return;
    this.room.send({
      type: 'pose', life: this.localLife, p: player.position.toArray(),
      yaw: player.yaw, pitch: player.pitch, crouch: player.crouched || player.sliding,
      aiming: !player.sprinting && (player.wantsAds || player.timeSinceFire < .45),
      reload: weapon.reloading ? weapon.reloadProgress : -1, time: match.timeLeft
    });
  }

  fire(origin, direction, pellet) {
    if (!pellet) this.sendPose();
    this.room.send({
      type: 'shot', life: this.localLife, p: origin.toArray(), d: direction.toArray(),
      gun: this.game.weapon.spec.id, pellet
    });
  }

  receiveShot(data) {
    const { rival, game } = this;
    const gun = ARSENAL.find(w => w.id === data.gun);
    if (!gun || !Number.isInteger(data.pellet) || data.pellet < 0 || data.pellet >= gun.pellets ||
        !vector(data.d, 1.01) || !inArena(data.p)) return;
    const origin = this.eye.fromArray(data.p);
    const direction = this.direction.fromArray(data.d);
    if (origin.distanceToSquared(this.position) > 5 || direction.lengthSq() < .98 || direction.lengthSq() > 1.02) return;
    if (!data.pellet) {
      if (game.match.elapsed < this.nextShot) { this.nextPellet = 0; return; }
      this.nextPellet = 1;
      this.nextShot = game.match.elapsed + 30 / gun.rpm;
      this.gun = gun;
      game.director.onAgentFire(1, origin);
      game.combat.spawnMuzzleFlash(origin, direction, false);
      game.audio.playGunshot(origin, { firstPerson: false });
      rival.rig.addRecoil(gun.recoil);
    } else {
      if (this.gun !== gun || this.nextPellet !== data.pellet) return;
      this.nextPellet++;
    }
    game.combat.fireBullet({ origin, direction, owner: rival, muzzle: origin,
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
    if (data.type === 'pose' && inArena(data.p) && Number.isFinite(data.yaw) &&
        Number.isFinite(data.pitch) && Math.abs(data.pitch) < 1.6 && Math.abs(data.yaw) < 1e6 &&
        Number.isFinite(data.reload) && data.reload >= -1 && data.reload <= 1) {
      this.position.fromArray(data.p);
      this.goal = data;
      if (!this.host && Number.isFinite(data.time) && data.time > 0 && data.time <= 300) {
        game.match.timeLeft = data.time;
      }
    } else if (this.countdown > .25) return;
    else if (data.type === 'shot') this.receiveShot(data);
    else if (data.type === 'grenade' && this.grenades > 0 && inArena(data.p) && vector(data.v, 36)) {
      const position = new THREE.Vector3().fromArray(data.p);
      if (position.distanceToSquared(this.position) > 6) return;
      this.grenades--;
      game.combat.throwGrenade({ position, velocity: new THREE.Vector3().fromArray(data.v), owner: rival, team: 'B' });
    }
  }

  update(dt) {
    const { game, rival, goal } = this;
    this.nextPose -= dt;
    if (this.nextPose <= 0) { this.nextPose += 1 / 30; this.sendPose(); }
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
    const blend = 1 - Math.exp(-24 * dt);
    this.before.copy(rival.position);
    rival.position.lerp(this.position, blend);
    rival.velocity.subVectors(rival.position, this.before).multiplyScalar(1 / dt).clampLength(0, 9);
    const delta = (goal?.yaw ?? rival.yaw) - rival.yaw;
    rival.update(dt, {
      yaw: rival.yaw + Math.atan2(Math.sin(delta), Math.cos(delta)) * blend,
      pitch: THREE.MathUtils.lerp(rival.pitch, goal?.pitch ?? 0, blend),
      stance: goal?.crouch ? 'crouch' : 'stand', aiming: goal?.aiming === true, reloadPhase: goal?.reload ?? -1
    });
  }

  dispose(rematch = false) {
    this.game.combat.previewOnly = false;
    this.status.remove();
    if (!rematch) this.room.close();
  }
}
