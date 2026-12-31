import { NEST, POSTS } from '../world/Towers.js';

const RANGE = 35;
const SWEEP = 2;
const PING_LIFE = 1.8;
const RADIUS = 90;

// Static walkability, walls and cover are rasterized once. Only the local
// crop, bearing and last-known contacts need to change during a match.
function drawDistrict(nav) {
  const map = document.createElement('canvas');
  const scale = 4;
  map.width = nav.w * scale;
  map.height = nav.h * scale;
  const ctx = map.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#192327';
  ctx.fillRect(0, 0, nav.w, nav.h);
  for (let i = 0; i < nav.walkable.length; i++) {
    if (!nav.walkable[i]) continue;
    ctx.fillStyle = nav.indoor[i] ? '#414b4c' : '#687173';
    ctx.fillRect(i % nav.w, Math.floor(i / nav.w), 1, 1);
  }
  ctx.scale(1 / nav.cell, 1 / nav.cell);
  ctx.translate(-nav.min.x, -nav.min.y);
  ctx.strokeStyle = '#c8d6d6b0';
  ctx.lineWidth = .35;
  for (const b of nav.buildings) ctx.strokeRect(b.x0, b.z0, b.width, b.depth);
  ctx.lineWidth = .15;
  ctx.strokeStyle = '#dae8ed44';
  for (let i = -100; i <= 100; i += 10) {
    ctx.beginPath();
    ctx.moveTo(i, -100); ctx.lineTo(i, 100);
    ctx.moveTo(-100, i); ctx.lineTo(100, i);
    ctx.stroke();
  }
  return map;
}

export class Radar {
  constructor(el, nav) {
    this.el = el;
    this.canvas = el.querySelector('canvas');
    this.status = el.querySelector('span');
    this.ctx = this.canvas.getContext('2d');
    this.setMap(nav);
    this.contacts = new Map();
    this.reset();
  }

  setMap(nav, duel = false) {
    this.duel = duel;
    if (nav === this.nav) return;
    this.nav = nav;
    this.map = drawDistrict(nav);
  }

  reset() {
    this.contacts.clear();
    this.nextDraw = this.nextSweep = this.reconUntil = 0;
  }

  ping(id, { x, z }, time) {
    this.contacts.set(id, { x, z, time });
  }

  recon(time) {
    this.nextSweep = this.nextDraw = time;
    this.reconUntil = time + 12;
  }

  update(player, enemies, towers, time, online) {
    if (time < this.nextDraw || (this.el.hidden && !online && !this.network)) return;
    this.nextDraw = time + 1 / 30;
    const active = time < this.reconUntil;
    if (active && time >= this.nextSweep) {
      for (const c of enemies) if (c.alive) this.ping(c.id, c.position, time);
      this.nextSweep = time + SWEEP;
    }
    if (online && (!this.network || time < this.lastNetwork || time - this.lastNetwork >= .5)) {
      const { room, motion } = online;
      const jitter = Math.round(motion.jitter * 1000);
      const loss = room.loss === null ? '–' : Math.round(room.loss * 100) + '%';
      this.lastNetwork = time;
      const syncing = online.rival.alive && !online.remotePaused && online.countdown <= 0 &&
        (online.poseAge() > .21 || motion.sourceStamp < 0);
      this.network = syncing && !room.reconnecting ? 'Syncing movement…' : room.reconnecting ? 'Reconnecting…' : (room.ping ?? '–') + ' ms  ·  ±' + jitter + '  ·  ' + loss;
      this.performanceLabel = syncing || room.reconnecting ? this.network
        : `Ping ${room.ping ?? '–'} ms   Jitter ${jitter} ms   Loss ${loss}`;
      this.status.title = 'Round trip · Jitter (ms) · Estimated movement loss' + (room.route ? ' · ' + room.route : '');
      this.unstable = syncing || room.reconnecting || room.ping > 150 || jitter > 30 || room.loss > .08;
      this.status.classList.toggle('unstable', this.unstable);
    } else if (!online && this.network) {
      this.network = null;
      this.unstable = false;
      this.status.classList.remove('unstable');
      this.status.removeAttribute('title');
    }
    if (this.el.hidden) return;
    const area = online ? this.network : towers ? 'OVERWATCH' : this.duel ? '1V1 DUEL' : 'SUQ AL-RIMAL';
    const label = active ? 'RECON  ' + Math.ceil(this.reconUntil - time) + 's' : area;
    if (this.status.textContent !== label) {
      this.status.textContent = label;
      this.el.classList.toggle('active', active);
    }
    const ctx = this.ctx;
    const zoom = RADIUS / (towers ? 88 : this.duel ? 23 : RANGE);
    const { x, z } = player.position;
    const px = this.canvas.width / (2 * RADIUS);
    ctx.setTransform(px, 0, 0, px, this.canvas.width / 2, this.canvas.height / 2);
    ctx.clearRect(-RADIUS, -RADIUS, 2*RADIUS, 2*RADIUS);
    ctx.save();
    ctx.rotate(player.yaw);
    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-x, -z);
    const { min, w, h, cell } = this.nav;
    ctx.drawImage(this.map, min.x, min.y, w * cell, h * cell);
    if (towers) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = .9;
      for (const post of [NEST, ...POSTS]) ctx.strokeRect(post.x - 4, post.z - 3, 8, 6);
    }
    ctx.restore();

    ctx.strokeStyle = '#ffffff47';
    for (const radius of [38, 72]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (active) {
      ctx.strokeStyle = '#89fff1';
      ctx.beginPath();
      ctx.arc(0, 0, RADIUS * Math.max(0, 1 - (this.nextSweep - time) / SWEEP), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(0, -80);
    ctx.rotate(-player.yaw);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, 4);
    ctx.restore();
    for (const [id, contact] of this.contacts) {
      const age = (time - contact.time) / PING_LIFE;
      if (age >= 1) { this.contacts.delete(id); continue; }
      const dx = (contact.x - x) * zoom, dz = (contact.z - z) * zoom;
      const scale = Math.min(1, (RADIUS - 9) / Math.hypot(dx, dz));
      ctx.save();
      ctx.translate(dx * scale, dz * scale);
      ctx.globalAlpha = Math.min(1, (1 - age) * 3);
      ctx.fillStyle = '#ff5a3b';
      ctx.strokeStyle = '#360900';
      ctx.rotate(Math.PI / 4 - player.yaw);
      ctx.fillRect(-4, -4, 8, 8);
      ctx.strokeRect(-4, -4, 8, 8);
      ctx.restore();
    }
    ctx.restore();

    ctx.fillStyle = '#bafaff35';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 72, -Math.PI * .75, -Math.PI * .25);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -10); ctx.lineTo(7, 7); ctx.lineTo(0, 4); ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fillStyle = '#afffff';
    ctx.strokeStyle = '#0b2223';
    ctx.lineWidth = 1.5;
    ctx.fill(); ctx.stroke();
  }
}
