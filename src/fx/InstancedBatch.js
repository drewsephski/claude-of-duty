import * as THREE from 'three';
import { GLSL_LIGHTING } from '../render/shaders/world.glsl.js';
import { GLSL_NOISE } from '../render/shaders/noise.glsl.js';

const INST_VERT = /* glsl */`
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
in mat4 instanceMatrix;
in vec3 iTint;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat4 uPrevViewProjection;
uniform vec4 uJitter;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out vec3 vTint;
out vec4 vCurClip;
out vec4 vPrevClip;

void main(){
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  // Inverse transpose for scaled, orthogonal instance axes (shotgun hulls).
  mat3 axes = mat3(instanceMatrix);
  vec3 scaleSq = vec3(dot(axes[0],axes[0]), dot(axes[1],axes[1]), dot(axes[2],axes[2]));
  vNormal = normalize(axes * (normal / scaleSq));
  vUv = uv;
  vTint = iTint;
  vec4 clip = projectionMatrix * viewMatrix * wp;
  vCurClip = clip;
  vPrevClip = uPrevViewProjection * wp;
  clip.xy += uJitter.xy * clip.w;
  gl_Position = clip;
}
`;

const INST_FRAG = /* glsl */`
precision highp float;
precision highp sampler2DArray;
${GLSL_NOISE}
${GLSL_LIGHTING}

uniform mat4 viewMatrix;
uniform float uRoughness;
uniform float uMetal;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in vec3 vTint;
in vec4 vCurClip;
in vec4 vPrevClip;

layout(location = 0) out vec4 outDirect;
layout(location = 1) out vec4 outAmbient;
layout(location = 2) out vec4 outNormal;
layout(location = 3) out vec4 outVelocity;

void main(){
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 N = normalize(vNormal);
  float viewDepth = -(viewMatrix * vec4(vWorldPos, 1.0)).z;
  SurfaceOut s = shadeSurface(vWorldPos, N, V, vTint, uRoughness, uMetal, 1.0, viewDepth, 1.0, 0.0);

  float dist = distance(uCameraPos, vWorldPos);
  float fogAmount = 1.0 - exp(-dist * uFogDensity);
  vec3 direct = s.direct * (1. - fogAmount);
  vec3 ambient = mix(s.ambient, uFogColor, fogAmount);
  outDirect = vec4(uForward ? direct + ambient : direct, 0.);
  outAmbient = vec4(ambient, 1.);
  outNormal = vec4(octEncode(N), uRoughness, 0.25);

  vec2 curNdc = vCurClip.xy / max(vCurClip.w, 1e-6);
  vec2 prevNdc = vPrevClip.xy / max(vPrevClip.w, 1e-6);
  outVelocity = vec4((curNdc - prevNdc) * 0.5, 0.0, 1.0);
}
`;

/**
 * Pool of small rigid props (spent casings, dropped magazines, debris chunks)
 * drawn in one instanced call and driven directly by rigid bodies.
 */
export class InstancedBatch {
  constructor(geometry, lightUniforms, capacity, { roughness = 0.35, metal = 0.9 } = {}) {
    this.capacity = capacity;
    this.mesh = new THREE.InstancedMesh(geometry, null, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.userData.noShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.tints = new Float32Array(capacity * 3).fill(1);
    geometry.setAttribute('iTint', new THREE.InstancedBufferAttribute(this.tints, 3).setUsage(THREE.DynamicDrawUsage));
    this.aTint = geometry.getAttribute('iTint');

    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: INST_VERT,
      fragmentShader: INST_FRAG,
      uniforms: {
        ...lightUniforms,
        uRoughness: { value: roughness },
        uMetal: { value: metal }
      }
    });
    this.mesh.material = this.material;

    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3(1, 1, 1);
    this._owners = new Array(capacity);
  }

  // List position is the draw slot. A body can expire in the physics step
  // (which clears its metadata) without stranding an instance forever.
  sync(list, alpha = 1) {
    // Three selects and binds the shader before rejecting a zero-instance
    // draw. Keep empty batches out of both colour and shadow traversal.
    if (!list.length && !this.mesh.count) return;
    let count = 0, moved = false, tinted = false;
    for (const data of list) {
      const body = data.body;
      // A pool slot can be reused for a different prop in this same tick.
      if (!body.active || body.userData !== data) continue;
      const changed = this._owners[count] !== data;
      if (changed) {
        this._owners[count] = data;
        this.tints.set(data.tint, count * 3);
        tinted = true;
      }
      if (changed || !body.sleeping || !data.settled) {
        // New pool occupants have no previous transform until their first
        // integration. A sleeping prop must upload its exact final pose once.
        const blend = alpha < 1 && body.lifetime > 0 && !body.sleeping;
        const p = blend ? this._p.lerpVectors(body.prevPosition, body.position, alpha) : body.position;
        const q = blend ? this._q.slerpQuaternions(body.prevQuaternion, body.quaternion, alpha) : body.quaternion;
        this._m.compose(p, q, data.scale || this._s);
        this.mesh.setMatrixAt(count, this._m);
        data.settled = body.sleeping;
        moved = true;
      }
      list[count++] = data;
    }
    list.length = count;
    this._owners.fill(null, count, this.mesh.count);
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (moved) upload(this.mesh.instanceMatrix, count);
    if (tinted) upload(this.aTint, count);
  }

  clear() {
    this.mesh.count = 0;
    this.mesh.visible = false;
    this._owners.fill(null);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

function upload(attribute, count) {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** A 5.56 case: tapered body, extractor groove, hollow mouth. */
export function casingGeometry() {
  const g = new THREE.CylinderGeometry(0.0046, 0.0050, 0.0455, 8, 1, true);
  const rim = new THREE.CylinderGeometry(0.0055, 0.0055, 0.004, 8);
  rim.translate(0, -0.0245, 0);
  const merged = mergeSimple([g, rim]);
  merged.rotateZ(Math.PI * 0.5);
  return merged;
}

export function magazineGeometry() {
  const g = new THREE.BoxGeometry(0.028, 0.185, 0.042);
  return g;
}

/** Fragmentation body with a spoon down one side, at roughly life size. */
export function grenadeGeometry() {
  const body = new THREE.SphereGeometry(0.031, 12, 9);
  body.scale(1, 1.28, 1);
  const fuse = new THREE.CylinderGeometry(0.010, 0.012, 0.018, 8);
  fuse.translate(0, 0.043, 0);
  const spoon = new THREE.BoxGeometry(0.008, 0.052, 0.004);
  spoon.translate(0.026, 0.026, 0);
  return mergeSimple([body, fuse, spoon]);
}

/** Minimal geometry merge — enough for the two-part shapes above. */
function mergeSimple(geos) {
  let vCount = 0, iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint16Array(iCount);
  let vo = 0, io = 0;
  for (const g of geos) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const t = g.attributes.uv.array;
    pos.set(p, vo * 3);
    nrm.set(n, vo * 3);
    uv.set(t, vo * 2);
    const gi = g.index ? g.index.array : null;
    const count = g.attributes.position.count;
    if (gi) {
      for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
      io += gi.length;
    } else {
      for (let i = 0; i < count; i++) idx[io + i] = i + vo;
      io += count;
    }
    vo += count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
