import * as THREE from 'three';
import { LAYER_SURFACE } from './MaterialLibrary.js';

// Immutable meshes share their GPU buffers across draws, LOD switches and
// rematches. Keep bounds for culling. Collision has its own triangle soup.
// The game rebuilds the whole scene on context loss.
function releaseAttributeData() {
  this.array = null;
}

export function releaseAfterUpload(geometry) {
  for (const key of ['uv', 'aTint', 'aLayer', 'aWear', 'aFinish', 'aShelter', 'aBone', 'aBlend']) {
    geometry.attributes[key]?.onUpload(releaseAttributeData);
  }
}

// Only immutable district cells. Call after the lighting bake and before
// WebGL staging. Shared attributes can be dropped on their first upload,
// but each cell has a distinct index buffer and must upload it separately.
export function releaseDistrictAfterUpload(geometry) {
  geometry.attributes.position.onUpload(releaseAttributeData);
  geometry.attributes.normal.onUpload(releaseAttributeData);
  geometry.index.onUpload(releaseAttributeData);
}

/**
 * Accumulates world geometry into a single interleaved buffer with the
 * per-vertex layer / tint / wear attributes the world shader expects, and
 * optionally mirrors each primitive into the physics triangle soup.
 *
 * UVs are world-space planar projections chosen from the dominant face normal,
 * so nothing stretches and texture scale stays consistent across the map.
 */
export class GeometryBuilder {
  constructor(soup = null, name = 'batch', packSurfaces = false) {
    this.pages = packSurfaces ? [] : null;
    this.soup = soup;
    this.name = name;
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.layer = [];
    this.tint = [];
    this.wear = [];
    this.index = [];
    this.vertexCount = 0;
    this.triangleCount = 0;
    this._xf = null;
    this._nxf = new THREE.Matrix3();
    this._xfStack = [];
    this.bone = [];
    this.currentBone = -1;
  }

  /** Tag every following vertex with a skeleton bone index. */
  setBone(index) { this.currentBone = index; return this; }

  /**
   * Everything pushed while a transform is active is baked into world space by
   * it. Used by the weapon and character builders, which are authored in
   * convenient local frames (a grip angle, a limb axis) rather than world axes.
   */
  pushTransform(matrix) {
    this._xfStack.push(this._xf ? this._xf.clone() : null);
    const next = this._xf ? this._xf.clone().multiply(matrix) : matrix.clone();
    this._xf = next;
    this._nxf.setFromMatrix4(next).invert().transpose();
    return this;
  }

  popTransform() {
    this._xf = this._xfStack.pop() ?? null;
    if (this._xf) this._nxf.setFromMatrix4(this._xf).invert().transpose();
    return this;
  }

  _pushVertex(x, y, z, nx, ny, nz, u, v, layer, tint, wear) {
    if (this._xf) {
      _tv.set(x, y, z).applyMatrix4(this._xf);
      x = _tv.x; y = _tv.y; z = _tv.z;
      _tn.set(nx, ny, nz).applyMatrix3(this._nxf).normalize();
      nx = _tn.x; ny = _tn.y; nz = _tn.z;
    }
    // Flush between vertices, even midway through a primitive. Indices
    // address the full batch, so their page boundaries can be independent.
    if (this.pages && this.layer.length === 4096) {
      this.pages.push(this._packSurface());
      this.pos.length = this.index.length = 0;
      this.nrm.length = this.uv.length = this.layer.length = this.tint.length = this.wear.length = 0;
    }
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, v);
    this.layer.push(layer);
    this.tint.push(tint[0], tint[1], tint[2]);
    this.wear.push(wear);
    if (this.currentBone >= 0) this.bone.push(this.currentBone);
    return this.vertexCount++;
  }

  /**
   * Quad from four world-space corners (counter-clockwise seen from outside).
   * uvScale is in tiles per metre.
   */
  addQuad(a, b, c, d, opts) {
    const {
      layer = 0, tint = WHITE, wear = 0.4, uvScale = 0.5,
      collide = false, surface = null, uvOffset = null, flip = false
    } = opts;

    _e1.subVectors(b, a);
    _e2.subVectors(d, a);
    _n.crossVectors(_e1, _e2).normalize();
    if (flip) _n.multiplyScalar(-1);

    const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
    let axisU, axisV;
    if (ay >= ax && ay >= az) { axisU = 'x'; axisV = 'z'; }
    else if (ax >= az) { axisU = 'z'; axisV = 'y'; }
    else { axisU = 'x'; axisV = 'y'; }
    const ou = uvOffset ? uvOffset[0] : 0;
    const ov = uvOffset ? uvOffset[1] : 0;

    const verts = flip ? [a, d, c, b] : [a, b, c, d];
    const start = this.vertexCount;
    for (const p of verts) {
      this._pushVertex(
        p.x, p.y, p.z, _n.x, _n.y, _n.z,
        (p[axisU] + ou) * uvScale, (p[axisV] + ov) * uvScale,
        layer, tint, wear
      );
    }
    this.index.push(start, start + 1, start + 2, start, start + 2, start + 3);
    this.triangleCount += 2;

    if (collide && this.soup) {
      const s = surface ?? LAYER_SURFACE[layer] ?? 0;
      const [p0, p1, p2, p3] = verts;
      if (this._xf) {
        _t0.copy(p0).applyMatrix4(this._xf);
        _t1.copy(p1).applyMatrix4(this._xf);
        _t2.copy(p2).applyMatrix4(this._xf);
        _t3.copy(p3).applyMatrix4(this._xf);
        this.soup.addTriangle(_t0.x, _t0.y, _t0.z, _t1.x, _t1.y, _t1.z, _t2.x, _t2.y, _t2.z, s);
        this.soup.addTriangle(_t0.x, _t0.y, _t0.z, _t2.x, _t2.y, _t2.z, _t3.x, _t3.y, _t3.z, s);
      } else {
        this.soup.addTriangle(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, s);
        this.soup.addTriangle(p0.x, p0.y, p0.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z, s);
      }
    }
    return this;
  }

  /**
   * Axis-aligned-in-local-space box, optionally rotated about Y.
   * `faces` may override the layer per face: [+X,-X,+Y,-Y,+Z,-Z].
   */
  addBox(cx, cy, cz, sx, sy, sz, opts = {}) {
    const {
      rotY = 0, layer = 0, faces = null, tint = WHITE, wear = 0.4,
      uvScale = 0.5, collide = false, surface = null, skipFaces = null,
      inset = 0
    } = opts;

    const hx = sx * 0.5 - inset, hy = sy * 0.5 - inset, hz = sz * 0.5 - inset;
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const local = (lx, ly, lz, out) => out.set(
      cx + lx * cos + lz * sin,
      cy + ly,
      cz + (-lx * sin + lz * cos)
    );

    // corners
    local(-hx, -hy, -hz, _c[0]); local(hx, -hy, -hz, _c[1]);
    local(hx, hy, -hz, _c[2]); local(-hx, hy, -hz, _c[3]);
    local(-hx, -hy, hz, _c[4]); local(hx, -hy, hz, _c[5]);
    local(hx, hy, hz, _c[6]); local(-hx, hy, hz, _c[7]);

    // Counter-clockwise seen from outside the box, which is what addQuad's
    // (b-a) x (d-a) needs to produce an outward normal.
    const faceDefs = [
      [1, 2, 6, 5, 0], // +X
      [4, 7, 3, 0, 1], // -X
      [3, 7, 6, 2, 2], // +Y
      [4, 0, 1, 5, 3], // -Y
      [5, 6, 7, 4, 4], // +Z
      [0, 3, 2, 1, 5]  // -Z
    ];

    for (const [i0, i1, i2, i3, faceIndex] of faceDefs) {
      if (skipFaces && skipFaces.includes(faceIndex)) continue;
      const l = faces ? faces[faceIndex] : layer;
      this.addQuad(_c[i0], _c[i1], _c[i2], _c[i3], {
        layer: l, tint, wear, uvScale, collide, surface
      });
    }
    return this;
  }

  /** Vertical cylinder / tapered post. */
  addCylinder(cx, cy, cz, rBottom, rTop, height, segments, opts = {}) {
    const { layer = 0, tint = WHITE, wear = 0.4, uvScale = 0.5, collide = false, surface = null, caps = true, rotY = 0 } = opts;
    const start = this.vertexCount;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const a = rotY + t * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = t * Math.PI * 2 * ((rBottom + rTop) * 0.5) * uvScale;
      this._pushVertex(cx + ca * rBottom, cy, cz + sa * rBottom, ca, 0, sa, u, cy * uvScale, layer, tint, wear);
      this._pushVertex(cx + ca * rTop, cy + height, cz + sa * rTop, ca, 0, sa, u, (cy + height) * uvScale, layer, tint, wear);
    }
    for (let i = 0; i < segments; i++) {
      const b = start + i * 2;
      // Wound so the face normal comes out radially outward, matching the
      // per-vertex normals pushed above. Reversed, every curved surface in the
      // game is a hole that only shows its far wall.
      this.index.push(b, b + 3, b + 2, b, b + 1, b + 3);
      this.triangleCount += 2;
    }
    if (caps) {
      const capTop = this.vertexCount;
      this._pushVertex(cx, cy + height, cz, 0, 1, 0, cx * uvScale, cz * uvScale, layer, tint, wear);
      for (let i = 0; i <= segments; i++) {
        const a = rotY + (i / segments) * Math.PI * 2;
        const px = cx + Math.cos(a) * rTop, pz = cz + Math.sin(a) * rTop;
        this._pushVertex(px, cy + height, pz, 0, 1, 0, px * uvScale, pz * uvScale, layer, tint, wear);
      }
      for (let i = 0; i < segments; i++) {
        this.index.push(capTop, capTop + 2 + i, capTop + 1 + i);
        this.triangleCount++;
      }
    }
    if (collide && this.soup) {
      // collide with an inscribed box; cylinders here are posts and barrels
      const r = Math.max(rBottom, rTop) * 0.92;
      _v1.set(cx, cy + height * 0.5, cz);
      _v2.set(r * 2, height, r * 2);
      this.soup.addBox(_v1, _v2, null, surface ?? LAYER_SURFACE[layer] ?? 0);
    }
    return this;
  }

  /**
   * Cylinder between two arbitrary points. `addCylinder` only builds along +Y;
   * this is the one to use for barrels, pipes, rails and limbs that lie on an
   * axis of their own.
   */
  addCylinderBetween(from, to, rStart, rEnd, segments, opts = {}) {
    _dir.subVectors(to, from);
    const len = _dir.length();
    if (len < 1e-6) return this;
    _dir.multiplyScalar(1 / len);
    _q.setFromUnitVectors(_yAxis, _dir);
    _m4.compose(from, _q, _one3);
    this.pushTransform(_m4);
    this.addCylinder(0, 0, 0, rStart, rEnd, len, segments, opts);
    this.popTransform();
    return this;
  }

  /**
   * Loft elliptical sections along a local Y axis. Each section specifies
   * [height, half width, half depth, depth offset, brightness]. Neighbouring
   * slopes give smooth normals around both the waist and the shoulders.
   */
  addProfile(x, y, z, sections, segments, opts) {
    const { layer, tint, wear, uvScale, fold = 0 } = opts;
    const start = this.vertexCount;
    const stride = segments + 1;
    const radius = Math.max(...sections.map(row => row[1]));
    for (let j = 0; j < sections.length; j++) {
      const [h, rx, rz, offset = 0, value = 1] = sections[j];
      const lo = sections[Math.max(0, j - 1)];
      const hi = sections[Math.min(sections.length - 1, j + 1)];
      const color = tint.map(c => c * value);
      const dh = hi[0] - lo[0];
      for (let i = 0; i <= segments; i++) {
        const angle = i / segments * Math.PI * 2;
        const c = Math.cos(angle), s = Math.sin(angle);
        const dx = (hi[1] - lo[1]) * c;
        const dz = (hi[2] - lo[2]) * s + (hi[3] ?? 0) - (lo[3] ?? 0);
        _n.set(dh * rz * c, -dx * rz * c - dz * rx * s, dh * rx * s).normalize();
        if (!rx && !rz) _n.set(0, j === 0 ? -1 : 1, 0);
        const crease = fold * Math.sin(angle * 2 + h * 13);
        this._pushVertex(x + rx * c, y + h + crease, z + offset + rz * s,
          _n.x, _n.y, _n.z, angle * radius * uvScale, h * uvScale, layer, color, wear);
        if (i === segments || j === 0) continue;
        const k = start + (j - 1) * stride + i;
        this.index.push(k, k + stride, k + 1, k + 1, k + stride, k + stride + 1);
        this.triangleCount += 2;
      }
    }
    return this;
  }

  /** Sphere-ish blob used for sandbags, rubble lumps and vegetation masses. */
  addBlob(cx, cy, cz, rx, ry, rz, segments, rings, opts = {}) {
    const { layer = 0, tint = WHITE, wear = 0.5, uvScale = 1.0, noise = 0, seedFn = null } = opts;
    const start = this.vertexCount;
    for (let r = 0; r <= rings; r++) {
      const phi = (r / rings) * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      for (let s = 0; s <= segments; s++) {
        const theta = (s / segments) * Math.PI * 2;
        const st = Math.sin(theta), ct = Math.cos(theta);
        let n = 1;
        if (noise > 0) n = 1 + (seedFn ? (seedFn() - 0.5) : 0) * noise;
        const nx = sp * ct, ny = cp, nz = sp * st;
        this._pushVertex(
          cx + nx * rx * n, cy + ny * ry * n, cz + nz * rz * n,
          nx, ny, nz,
          (s / segments) * uvScale * 2, (r / rings) * uvScale,
          layer, tint, wear
        );
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segments; s++) {
        const a = start + r * (segments + 1) + s;
        const b = a + segments + 1;
        this.index.push(a, a + 1, b, a + 1, b + 1, b);
        this.triangleCount += 2;
      }
    }
    return this;
  }

  /** Arbitrary triangle strip along a path with a rectangular cross-section (cables, pipes, rails). */
  addTube(points, radius, sides, opts = {}) {
    const { layer = 0, tint = WHITE, wear = 0.4, uvScale = 1.0 } = opts;
    if (points.length < 2) return this;
    const start = this.vertexCount;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const next = points[Math.min(i + 1, points.length - 1)];
      const prev = points[Math.max(i - 1, 0)];
      _dir.subVectors(next, prev).normalize();
      _right.set(0, 1, 0).cross(_dir);
      if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
      _right.normalize();
      _upv.crossVectors(_dir, _right).normalize();
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const nx = _right.x * ca + _upv.x * sa;
        const ny = _right.y * ca + _upv.y * sa;
        const nz = _right.z * ca + _upv.z * sa;
        this._pushVertex(
          p.x + nx * radius, p.y + ny * radius, p.z + nz * radius,
          nx, ny, nz, (i / points.length) * uvScale * 8, (s / sides) * uvScale,
          layer, tint, wear
        );
      }
    }
    for (let i = 0; i < points.length - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = start + i * (sides + 1) + s;
        const b = a + sides + 1;
        this.index.push(a, a + 1, b, a + 1, b + 1, b);
        this.triangleCount += 2;
      }
    }
    return this;
  }

  /** Grid mesh for the ground, with a height function for camber and potholes. */
  addGroundGrid(x0, z0, x1, z1, cells, heightFn, opts = {}) {
    const { layer = 0, tint = WHITE, wear = 0.5, uvScale = 0.5, collide = true, surface = null, layerFn = null, tintFn = null } = opts;
    const nx = cells;
    const nz = opts.rows ?? Math.max(1, Math.round(cells * (z1 - z0) / (x1 - x0)));
    const start = this.vertexCount;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = x0 + (x1 - x0) * (i / nx);
        const z = z0 + (z1 - z0) * (j / nz);
        const y = heightFn ? heightFn(x, z) : 0;
        // finite-difference normal
        const e = 0.35;
        const hx = heightFn ? heightFn(x + e, z) - heightFn(x - e, z) : 0;
        const hz = heightFn ? heightFn(x, z + e) - heightFn(x, z - e) : 0;
        _n.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
        const l = layerFn ? layerFn(x, z) : layer;
        const t = tintFn ? tintFn(x, z) : tint;
        this._pushVertex(x, y, z, _n.x, _n.y, _n.z, x * uvScale, z * uvScale, l, t, wear);
      }
    }
    // Terrain emits its indices after the last vertex. Resolve the same
    // contiguous positions across page boundaries for ground collision.
    const p = collide && this.soup && this.pages?.length
      ? combine([...this.pages, { position: this.pos }], 'position', 3, THREE.Float32BufferAttribute).array
      : this.pos;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = start + j * (nx + 1) + i;
        const b = a + nx + 1;
        this.index.push(a, b, a + 1, a + 1, b, b + 1);
        this.triangleCount += 2;
        if (collide && this.soup) {
          const s = surface ?? LAYER_SURFACE[layer] ?? 0;
          const ai = a * 3, bi = b * 3, ci = (a + 1) * 3, di = (b + 1) * 3;
          this.soup.addTriangle(p[ai], p[ai + 1], p[ai + 2], p[bi], p[bi + 1], p[bi + 2], p[ci], p[ci + 1], p[ci + 2], s);
          this.soup.addTriangle(p[ci], p[ci + 1], p[ci + 2], p[bi], p[bi + 1], p[bi + 2], p[di], p[di + 1], p[di + 2], s);
        }
      }
    }
    return this;
  }

  /** Add a pure collision volume with no visual geometry (invisible walls, roofs). */
  addCollisionBox(cx, cy, cz, sx, sy, sz, surface = 0, rotY = 0) {
    if (!this.soup) return this;
    _v1.set(cx, cy, cz);
    _v2.set(sx, sy, sz);
    _q.setFromAxisAngle(_yAxis, rotY);
    this.soup.addBox(_v1, _v2, _q, surface);
    return this;
  }

  isEmpty() {
    return !this.index.length && !this.pages?.some(page => page.index.length);
  }

  _packSurface() {
    const normals = new Int16Array(this.nrm.length);
    for (let i = 0; i < normals.length; i++) normals[i] = Math.round(this.nrm[i] * 32767);
    // The district uses linear tints from .025 to 1.6. Fixed point
    // preserves untinted white exactly and leaves room for bright paint.
    const finish = new Uint8ClampedArray(this.wear.length * 4);
    for (let i = 0; i < this.wear.length; i++) {
      finish[4*i] = this.tint[3*i] * 128;
      finish[4*i+1] = this.tint[3*i+1] * 128;
      finish[4*i+2] = this.tint[3*i+2] * 128;
      finish[4*i+3] = this.wear[i] * 255;
    }
    return {
      position: new Float32Array(this.pos),
      index: this.vertexCount > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index),
      normal: normals, uv: new Float32Array(this.uv),
      layer: this.layer.every(isLayerIndex) ? new Uint8Array(this.layer) : new Float32Array(this.layer),
      finish
    };
  }

  build(compact = false) {
    const geo = new THREE.BufferGeometry();
    const indexType = this.vertexCount > 65535 ? THREE.Uint32BufferAttribute : THREE.Uint16BufferAttribute;
    if (compact || this.pages) {
      const pages = [...(this.pages ?? []), this._packSurface()];
      // A single fractional terrain layer anywhere requires full precision.
      const layerType = pages.some(p => p.layer instanceof Float32Array)
        ? THREE.Float32BufferAttribute : THREE.Uint8BufferAttribute;
      geo.setAttribute('position', combine(pages, 'position', 3, THREE.Float32BufferAttribute));
      geo.setIndex(combine(pages, 'index', 1, indexType));
      geo.setAttribute('normal', combine(pages, 'normal', 3, THREE.Int16BufferAttribute, true));
      geo.setAttribute('uv', combine(pages, 'uv', 2, THREE.Float32BufferAttribute));
      geo.setAttribute('aLayer', combine(pages, 'layer', 1, layerType));
      geo.setAttribute('aFinish', combine(pages, 'finish', 4, THREE.Uint8BufferAttribute));
    } else {
      geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      geo.setIndex(new indexType(this.index, 1));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nrm), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
      geo.setAttribute('aLayer', new THREE.BufferAttribute(new Float32Array(this.layer), 1));
      geo.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(this.tint), 3));
      geo.setAttribute('aWear', new THREE.BufferAttribute(new Float32Array(this.wear), 1));
    }
    if (this.bone.length === this.vertexCount) {
      // The shader consumes exact integer joint indices, without normalization.
      const joints = this.bone.every(isLayerIndex) ? new Uint8Array(this.bone) : new Float32Array(this.bone);
      geo.setAttribute('aBone', new THREE.BufferAttribute(joints, 1));
    }
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    geo.name = this.name;
    return geo;
  }
}

function isLayerIndex(n) {
  return Number.isInteger(n) && n >= 0 && n <= 255;
}

// Copy encoded components directly to avoid quantizing normals twice.
function combine(pages, key, size, Attribute, normalized = false) {
  const length = pages.reduce((n, page) => n + page[key].length, 0);
  const attr = new Attribute(length, size, normalized);
  let offset = 0;
  for (const page of pages) {
    attr.array.set(page[key], offset);
    offset += page[key].length;
  }
  return attr;
}

const WHITE = [1, 1, 1];
const _c = Array.from({ length: 8 }, () => new THREE.Vector3());
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _upv = new THREE.Vector3();
const _tv = new THREE.Vector3();
const _tn = new THREE.Vector3();
const _t0 = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _t3 = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _one3 = new THREE.Vector3(1, 1, 1);
