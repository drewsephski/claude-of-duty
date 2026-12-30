import * as THREE from 'three';
import { LAYER } from './MaterialLibrary.js';

/**
 * Wind-driven cloth and cables. Awnings, laundry and palm fronds are baked
 * into one dynamic mesh whose vertices are displaced each frame by a layered
 * low-frequency wind field; cables get a catenary plus an almost imperceptible
 * sway. Nothing in the world is frozen.
 */

const AWNING_SEGS = 5;

export class ClothSystem {
  constructor(clothDefs, material) {
    this.pieces = [];
    this.time = 0;
    this.windStrength = 1;
    this.gust = 0;

    const pos = [];
    const nrm = [];
    const uv = [];
    const layer = [];
    const tint = [];
    const wear = [];
    const index = [];

    // per-vertex animation parameters
    const phase = [];
    const weight = [];
    const axis = [];   // dominant sway direction per vertex

    let vCount = 0;

    const pushVert = (x, y, z, nx, ny, nz, u, v, l, t, w, ph, wt, ax, ay, az) => {
      pos.push(x, y, z);
      nrm.push(nx, ny, nz);
      uv.push(u, v);
      layer.push(l);
      tint.push(t[0], t[1], t[2]);
      wear.push(w);
      phase.push(ph);
      weight.push(wt);
      axis.push(ax, ay, az);
      return vCount++;
    };

    for (const def of clothDefs) {
      if (def.type === 'awning') {
        const start = vCount;
        const cos = Math.cos(def.rotY), sin = Math.sin(def.rotY);
        for (let j = 0; j <= AWNING_SEGS; j++) {
          for (let i = 0; i <= AWNING_SEGS; i++) {
            const u = i / AWNING_SEGS - 0.5;
            const v = j / AWNING_SEGS - 0.5;
            const lx = u * def.width;
            const lz = v * def.depth;
            // catenary-ish sag toward the middle
            const sag = -def.sag * (1 - u * u * 4) * (1 - v * v * 4) * 0.9;
            const x = def.center.x + lx * cos + lz * sin;
            const z = def.center.z - lx * sin + lz * cos;
            const y = def.center.y + sag;
            const edge = Math.min(1, Math.min(0.5 - Math.abs(u), 0.5 - Math.abs(v)) * 3.2);
            pushVert(x, y, z, 0, 1, 0, i / AWNING_SEGS * def.width * 0.6, j / AWNING_SEGS * def.depth * 0.6,
              LAYER.FABRIC, def.tint, 0.7, def.phase + i * 0.4 + j * 0.25,
              edge * def.amplitude * 8, 0, 1, 0);
          }
        }
        for (let j = 0; j < AWNING_SEGS; j++) {
          for (let i = 0; i < AWNING_SEGS; i++) {
            const a = start + j * (AWNING_SEGS + 1) + i;
            const b = a + AWNING_SEGS + 1;
            // The cloth material is already double sided, so a second copy of
            // every triangle wound the other way buys nothing but draw cost.
            index.push(a, b, a + 1, a + 1, b, b + 1);
          }
        }
        this.pieces.push({ type: 'awning', start, count: vCount - start });
      } else if (def.type === 'laundry') {
        const dir = new THREE.Vector3().subVectors(def.b, def.a);
        const len = dir.length();
        dir.normalize();
        const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
        for (let k = 0; k < def.items; k++) {
          const t0 = (k + 0.5) / def.items;
          const w = 0.34 + (k % 3) * 0.12;
          const h = 0.5 + ((k * 7 + 3) % 5) * 0.16;
          const anchor = new THREE.Vector3().copy(def.a).addScaledVector(dir, len * t0);
          anchor.y -= Math.sin(t0 * Math.PI) * 0.22;   // line sag
          const start = vCount;
          const cols = 2, rows = 3;
          for (let r = 0; r <= rows; r++) {
            for (let c = 0; c <= cols; c++) {
              const cu = (c / cols - 0.5) * w;
              const cv = -(r / rows) * h;
              const x = anchor.x + dir.x * cu;
              const y = anchor.y + cv;
              const z = anchor.z + dir.z * cu;
              pushVert(x, y, z, side.x, 0, side.z, c / cols * 0.5, r / rows * 0.6,
                LAYER.FABRIC, def.tint, 0.75,
                def.phase + k * 1.7 + c * 0.3,
                (r / rows) * def.amplitude * 12, side.x, 0.15, side.z);
            }
          }
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const a = start + r * (cols + 1) + c;
              const b = a + cols + 1;
              index.push(a, b, a + 1, a + 1, b, b + 1);
            }
          }
        }
        // the line itself
        const start = vCount;
        const segs = 8;
        for (let i = 0; i <= segs; i++) {
          const t0 = i / segs;
          const p = new THREE.Vector3().copy(def.a).addScaledVector(dir, len * t0);
          p.y -= Math.sin(t0 * Math.PI) * 0.22;
          pushVert(p.x, p.y + 0.012, p.z, 0, 1, 0, t0 * 3, 0, LAYER.METAL_RUST, [0.5, 0.5, 0.5], 0.9, def.phase, 0, 0, 1, 0);
          pushVert(p.x + side.x * 0.014, p.y - 0.012, p.z + side.z * 0.014, 0, 1, 0, t0 * 3, 0.05, LAYER.METAL_RUST, [0.5, 0.5, 0.5], 0.9, def.phase, 0, 0, 1, 0);
        }
        for (let i = 0; i < segs; i++) {
          const a = start + i * 2;
          index.push(a, a + 2, a + 3, a, a + 3, a + 1);
        }
      } else if (def.type === 'palm') {
        buildCrown(def, pushVert, index);
      }
    }

    this.count = vCount;
    this.basePos = new Float32Array(pos);
    // Split sin(time + offset) into fixed spatial coefficients and six
    // shared time terms. A moving vertex no longer needs three trig calls.
    this.waves = new Float32Array(vCount * 6);
    for (let i = 0; i < vCount; i++) {
      const x = pos[i * 3], z = pos[i * 3 + 2], p = phase[i];
      const a = p + x * .22 + z * .17, b = p * 1.7 - z * .35, c = p * .6 + x * .9;
      this.waves.set([Math.cos(a) * .6, Math.sin(a) * .6, Math.cos(b) * .28,
        Math.sin(b) * .28, Math.cos(c) * .12, Math.sin(c) * .12], i * 6);
    }
    this.weight = new Float32Array(weight);
    this.axis = new Float32Array(axis);

    const geo = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(new Float32Array(pos), 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.normalAttr = new THREE.BufferAttribute(new Float32Array(nrm), 3);
    this.normalAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.positionAttr);
    geo.setAttribute('normal', this.normalAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    geo.setAttribute('aLayer', new THREE.BufferAttribute(new Float32Array(layer), 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(tint), 3));
    geo.setAttribute('aWear', new THREE.BufferAttribute(new Float32Array(wear), 1));
    geo.setIndex(new THREE.BufferAttribute(vCount > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1));
    geo.computeBoundingSphere();
    geo.boundingSphere.radius *= 1.2;

    this.geometry = geo;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'cloth';
    this._localImpulses = [];
  }

  /** Muzzle blasts and nearby explosions push the cloth around. */
  addImpulse(position, strength, radius = 3.5) {
    this._localImpulses.push({ p: position.clone(), s: strength, r: radius, life: 0.55 });
    if (this._localImpulses.length > 8) this._localImpulses.shift();
  }

  update(dt, time) {
    this.time = time;
    const base = this.basePos;
    const out = this.positionAttr.array;
    const waveData = this.waves;
    const s1 = Math.sin(time * 1.35), c1 = Math.cos(time * 1.35);
    const s2 = Math.sin(time * 2.7), c2 = Math.cos(time * 2.7);
    const s3 = Math.sin(time * 5.1), c3 = Math.cos(time * 5.1);
    const wt = this.weight;
    const ax = this.axis;

    // layered wind: slow swell + faster ripple + occasional gust
    this.gust = Math.max(0, this.gust - dt * 0.6);
    if (Math.sin(time * 0.19) > 0.985) this.gust = 1.2;
    const swell = 0.55 + 0.45 * Math.sin(time * 0.31);
    const strength = this.windStrength * (swell + this.gust * 0.7);

    for (let i = this._localImpulses.length - 1; i >= 0; i--) {
      this._localImpulses[i].life -= dt;
      if (this._localImpulses[i].life <= 0) this._localImpulses.splice(i, 1);
    }

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const bx = base[i3], by = base[i3 + 1], bz = base[i3 + 2];
      const w = wt[i];
      if (w <= 0.0001) {
        out[i3] = bx; out[i3 + 1] = by; out[i3 + 2] = bz;
        continue;
      }
      const k = i * 6;
      const wave = s1 * waveData[k] + c1 * waveData[k + 1]
        + s2 * waveData[k + 2] + c2 * waveData[k + 3]
        + s3 * waveData[k + 4] + c3 * waveData[k + 5];
      const amount = wave * w * strength * 0.035;

      let dx = ax[i3] * amount;
      let dy = ax[i3 + 1] * amount * 0.55;
      let dz = ax[i3 + 2] * amount;

      for (const imp of this._localImpulses) {
        const ddx = bx - imp.p.x, ddy = by - imp.p.y, ddz = bz - imp.p.z;
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        if (d2 > imp.r * imp.r) continue;
        const f = (1 - Math.sqrt(d2) / imp.r) * imp.s * imp.life * w * 0.09;
        const inv = 1 / Math.max(Math.sqrt(d2), 0.001);
        dx += ddx * inv * f;
        dy += ddy * inv * f * 0.4;
        dz += ddz * inv * f;
      }

      out[i3] = bx + dx;
      out[i3 + 1] = by + dy;
      out[i3 + 2] = bz + dz;
    }

    this.positionAttr.needsUpdate = true;
    this._refreshNormals();
  }

  /** Recompute normals only for the awning grids, which are the big lit surfaces. */
  _refreshNormals() {
    const pos = this.positionAttr.array;
    const nrm = this.normalAttr.array;
    const stride = AWNING_SEGS + 1;
    for (const piece of this.pieces) {
      if (piece.type !== 'awning') continue;
      for (let j = 0; j <= AWNING_SEGS; j++) {
        for (let i = 0; i <= AWNING_SEGS; i++) {
          const idx = piece.start + j * stride + i;
          const iRight = piece.start + j * stride + Math.min(i + 1, AWNING_SEGS);
          const iLeft = piece.start + j * stride + Math.max(i - 1, 0);
          const iUp = piece.start + Math.min(j + 1, AWNING_SEGS) * stride + i;
          const iDown = piece.start + Math.max(j - 1, 0) * stride + i;
          const ex = pos[iRight * 3] - pos[iLeft * 3];
          const ey = pos[iRight * 3 + 1] - pos[iLeft * 3 + 1];
          const ez = pos[iRight * 3 + 2] - pos[iLeft * 3 + 2];
          const fx = pos[iUp * 3] - pos[iDown * 3];
          const fy = pos[iUp * 3 + 1] - pos[iDown * 3 + 1];
          const fz = pos[iUp * 3 + 2] - pos[iDown * 3 + 2];
          let nx = ey * fz - ez * fy;
          let ny = ez * fx - ex * fz;
          let nz = ex * fy - ey * fx;
          const len = Math.hypot(nx, ny, nz) || 1;
          if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
          nrm[idx * 3] = nx / len;
          nrm[idx * 3 + 1] = ny / len;
          nrm[idx * 3 + 2] = nz / len;
        }
      }
    }
    this.normalAttr.needsUpdate = true;
  }

  dispose() { this.geometry.dispose(); }
}

const CABLE_SEGS = 10;
const CABLE_SIDES = 3;

export class CableSystem {
  constructor(cableDefs, material) {
    this.defs = cableDefs;
    const pos = [];
    const nrm = [];
    const uv = [];
    const layer = [];
    const tint = [];
    const wear = [];
    const index = [];
    let v = 0;

    for (const def of cableDefs) {
      // Cross-section frame perpendicular to the run. Extruding a ring in the
      // XY plane instead flattens any cable that is not going north-south, and
      // reverses its winding depending on which way round the two ends were
      // authored.
      const ax = def.b.x - def.a.x, ay = def.b.y - def.a.y, az = def.b.z - def.a.z;
      const al = Math.hypot(ax, ay, az) || 1;
      const dx = ax / al, dy = ay / al, dz = az / al;
      let rx = -dz, ry = 0, rz = dx;            // worldUp x direction
      const rl = Math.hypot(rx, ry, rz);
      if (rl < 1e-4) { rx = 1; ry = 0; rz = 0; } else { rx /= rl; ry /= rl; rz /= rl; }
      def.frame = {
        rx, ry, rz,
        ux: dy * rz - dz * ry, uy: dz * rx - dx * rz, uz: dx * ry - dy * rx
      };

      const start = v;
      for (let i = 0; i <= CABLE_SEGS; i++) {
        for (let s = 0; s < CABLE_SIDES; s++) {
          pos.push(0, 0, 0);
          nrm.push(0, 1, 0);
          uv.push(i * 0.5, s / CABLE_SIDES);
          layer.push(LAYER.POLYMER);
          tint.push(0.35, 0.34, 0.33);
          wear.push(0.9);
          v++;
        }
      }
      for (let i = 0; i < CABLE_SEGS; i++) {
        for (let s = 0; s < CABLE_SIDES; s++) {
          const a = start + i * CABLE_SIDES + s;
          const b = start + i * CABLE_SIDES + ((s + 1) % CABLE_SIDES);
          const c = a + CABLE_SIDES;
          const d = b + CABLE_SIDES;
          index.push(a, d, c, a, b, d);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(new Float32Array(pos), 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.normalAttr = new THREE.BufferAttribute(new Float32Array(nrm), 3);
    this.normalAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.positionAttr);
    geo.setAttribute('normal', this.normalAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    geo.setAttribute('aLayer', new THREE.BufferAttribute(new Float32Array(layer), 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(tint), 3));
    geo.setAttribute('aWear', new THREE.BufferAttribute(new Float32Array(wear), 1));
    geo.setIndex(new THREE.BufferAttribute(v > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1));
    this.geometry = geo;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'cables';
    this.update(0, 0);
    geo.computeBoundingSphere();
    geo.boundingSphere.radius *= 1.4;
  }

  update(dt, time) {
    const out = this.positionAttr.array;
    const nrm = this.normalAttr.array;
    let v = 0;
    for (const def of this.defs) {
      const sway = Math.sin(time * 0.62 + def.phase) * def.amplitude
        + Math.sin(time * 1.31 + def.phase * 1.7) * def.amplitude * 0.35;
      for (let i = 0; i <= CABLE_SEGS; i++) {
        const t = i / CABLE_SEGS;
        const catenary = Math.sin(t * Math.PI) * def.sag;
        const flap = Math.sin(t * Math.PI) * sway;
        const px = def.a.x + (def.b.x - def.a.x) * t;
        const py = def.a.y + (def.b.y - def.a.y) * t - catenary + flap * 0.4;
        const pz = def.a.z + (def.b.z - def.a.z) * t + flap;
        const f = def.frame;
        for (let s = 0; s < CABLE_SIDES; s++) {
          const a = (s / CABLE_SIDES) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          const nx = f.rx * ca + f.ux * sa;
          const ny = f.ry * ca + f.uy * sa;
          const nz = f.rz * ca + f.uz * sa;
          out[v * 3] = px + nx * def.radius;
          out[v * 3 + 1] = py + ny * def.radius;
          out[v * 3 + 2] = pz + nz * def.radius;
          nrm[v * 3] = nx;
          nrm[v * 3 + 1] = ny;
          nrm[v * 3 + 2] = nz;
          v++;
        }
      }
    }
    this.positionAttr.needsUpdate = true;
    this.normalAttr.needsUpdate = true;
    void dt;
  }

  dispose() { this.geometry.dispose(); }
}

// Arched ribs with individual, wind-driven leaflets. Stagger upper and
// lower crowns without consuming the generator's random stream.
function buildCrown(def, push, index) {
  const { center, length, seed, amplitude } = def;
  for (let f = 0; f < def.fronds * 2; f++) {
    const angle = f * 2.39996 + seed * 6.28;
    const x = Math.cos(angle), z = Math.sin(angle);
    const lift = (f % 5) * .18;
    const span = length * (1.14 - lift * .55);
    const tint = [.13 + lift * .18, .29 + lift * .29, .066 + lift * .08];
    const leaf = (t, side, reach, u) => {
      const r = t * span + Math.abs(side) * .32;
      const y = length * t * (.86 + lift - 1.29 * t) - reach;
      return push(center.x + x*r - z*side, center.y + y, center.z + z*r + x*side,
        x*.55, .84, z*.55, t, u, LAYER.GEAR_CLOTH, tint, .2,
        def.phase + f*.9, t*t*amplitude*24, -z, 1, x);
    };
    let left = leaf(0, -.035, 0, 0), right = leaf(0, .035, 0, 1);
    for (let j = 1; j <= 15; j++) {
      const t = j / 15, w = .035 - t*.03;
      const nextL = leaf(t, -w, 0, 0), nextR = leaf(t, w, 0, 1);
      index.push(left, right, nextL, right, nextR, nextL);
      const size = Math.sin(t * Math.PI) ** .6 * (.31 + .07 * Math.sin(f*7+j*8));
      if (j > 1) {
        const tipL = leaf(t, -size, size*.68, .5);
        const tipR = leaf(t, size, size*.86, .5);
        index.push(left, nextL, tipL, right, tipR, nextR);
      }
      left = nextL;
      right = nextR;
    }
  }
}
