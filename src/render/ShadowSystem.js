import { BONE_COUNT } from '../game/CharacterGeometry.js';
import * as THREE from 'three';

const SHADOW_VERT = /* glsl */`
precision highp float;
in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
void main(){
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const SHADOW_SKINNED_VERT = /* glsl */`
precision highp float;
in vec3 position;
in float aBone;
in vec2 aBlend;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat4 uBones[${BONE_COUNT}];
void main(){
  vec4 wp = uBones[int(aBone)] * vec4(position, 1.);
  if (aBlend.y / 255. > 0.) {
    wp = mix(wp, uBones[int(aBlend.x)] * vec4(position, 1.), aBlend.y / 255.);
  }
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHADOW_FRAG = /* glsl */`
precision highp float;
layout(location = 0) out vec4 outDepth;
void main(){
  outDepth = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}
`;

/**
 * Cascaded sun shadows into a sampler2DArray.
 *
 * Each cascade is fitted to a bounding sphere of its frustum slice, which keeps
 * the extent constant as the camera rotates, and the light-space origin is
 * snapped to whole texels so the shadow edges do not crawl while walking.
 */
export class ShadowSystem {
  constructor(renderer, { resolution = 2048, cascades = 4, maxDistance = 110, lambda = 0.82 } = {}) {
    this.renderer = renderer;
    this.resolution = resolution;
    this.cascadeCount = cascades;
    this.maxDistance = maxDistance;
    this.lambda = lambda;

    this.target = new THREE.WebGLArrayRenderTarget(resolution, resolution, cascades, {
      format: THREE.RedFormat,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      generateMipmaps: false
    });
    this.target.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.target.texture.wrapT = THREE.ClampToEdgeWrapping;

    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: SHADOW_VERT,
      fragmentShader: SHADOW_FRAG,
      side: THREE.FrontSide
    });

    this._swapped = [];
    this._gl = renderer?.getContext?.();
    this._discard = this._gl ? [this._gl.DEPTH_ATTACHMENT] : [];
    this._materials = [];
    this._actors = [];
    this._actorGeometry = [];
    this.cameras = [];
    this.matrices = [];
    for (let i = 0; i < cascades; i++) {
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
      cam.matrixAutoUpdate = false;
      this.cameras.push(cam);
      this.matrices.push(new THREE.Matrix4());
    }
    this.splits = new THREE.Vector4();
    this._distances = [];
    this._frame = 0;
    this._uncovered = 0;
    this._viewToShadow = new THREE.Matrix4();
    this._previousEye = new THREE.Vector3();
    this._previousRotation = new THREE.Quaternion();
    this._previousSun = new THREE.Vector3();

  }

  setResolution(res) {
    if (res === this.resolution) return;
    this.resolution = res;
    this.target.setSize(res, res, this.cameras.length);
    this._frame = 0;
  }

  /** Practical split scheme blended between uniform and logarithmic. */
  computeSplits(near, far) {
    const n = Math.max(near, 0.1);
    const f = Math.min(far, this.maxDistance);
    const out = this._distances;
    out.length = 0;
    for (let i = 1; i <= this.cascadeCount; i++) {
      const p = i / this.cascadeCount;
      const log = n * Math.pow(f / n, p);
      const uni = n + (f - n) * p;
      out.push(this.lambda * log + (1 - this.lambda) * uni);
    }
    this.splits.set(out[0], out[1] ?? out[0], out[2] ?? out[1] ?? out[0], out[3] ?? out[2] ?? out[0]);
    return out;
  }

  // Keep close contact shadows live. Alternate the middle cascade with
  // one far cascade. Camera cuts and lighting changes invalidate all layers.
  _refreshes(c) {
    if (this._refreshAll || c === 0 || (this._uncovered & (1 << c))) return true;
    // Offset the more distant updates from the half-rate cloud march.
    const compact = this.resolution <= 1024;
    if (compact && !(this._frame & 1)) return false;
    const frame = compact ? this._frame >> 1 : this._frame;
    if (c === 1) return (frame & 1) === 0;
    return (frame & 1) === 1 && (frame >> 1) % (this.cascadeCount - 2) === c - 2;
  }

  // Project the two slice rectangles into the cached orthographic map.
  // Absolute row sums give the exact extrema of all eight corners without
  // allocating or transforming eight vectors. Reserve a texel for filtering.
  _covers(c, view, near, far, tanX, tanY) {
    const m = this._viewToShadow.multiplyMatrices(this.matrices[c], view).elements;
    const edge = 1 - 2 / this.resolution;
    for (let axis = 0; axis < 3; axis++) {
      const span = Math.abs(m[axis]) * tanX + Math.abs(m[axis + 4]) * tanY;
      const z = m[axis + 8], origin = m[axis + 12];
      if (Math.abs(origin - near * z) + near * span > edge ||
          Math.abs(origin - far * z) + far * span > edge) return false;
    }
    return true;
  }

  update(camera, sunDirection) {
    this._uncovered = 0;
    this._frame++;
    this._refreshAll = this._frame <= 2
      || this._previousEye.distanceToSquared(camera.position) > 1
      || Math.abs(this._previousRotation.dot(camera.quaternion)) < .999
      || this._previousSun.distanceToSquared(sunDirection) > .0001
      || Math.abs(this._previousFov - camera.fov) > 2 || this._previousAspect !== camera.aspect
      || this._previousCount !== this.cascadeCount;
    this._previousEye.copy(camera.position);
    this._previousRotation.copy(camera.quaternion);
    this._previousSun.copy(sunDirection);
    // Small sprint and recoil FOV changes can use the normal rotation.
    // Accumulate them so zoom transitions still invalidate all layers.
    if (this._refreshAll) this._previousFov = camera.fov;
    this._previousAspect = camera.aspect;
    this._previousCount = this.cascadeCount;
    const splits = this.computeSplits(camera.near, this.maxDistance);
    const invView = camera.matrixWorld;
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    const tanHalfH = tanHalfV * camera.aspect;

    let prevSplit = camera.near;
    for (let c = 0; c < this.cascadeCount; c++) {
      const nearD = prevSplit;
      const farD = splits[c];
      prevSplit = farD;
      // A skipped cascade keeps last frame's camera and matrix. Both halves
      // have to skip together: sampling with a fresher matrix than the map it
      // samples makes the whole cascade swim.
      if (!this._refreshes(c)) {
        if (this._covers(c, invView, nearD, farD, tanHalfH, tanHalfV)) continue;
        // Render must refresh the same layers whose matrices change here.
        this._uncovered |= 1 << c;
      }

      // Midpoint of the two frustum planes. The four far corners are
      // equidistant and bound every near corner, even under a sprint zoom.
      _center.set(0, 0, -(nearD + farD) * .5).applyMatrix4(invView);
      const half = (farD - nearD) * .5;
      const extent = half * half + farD * farD * (tanHalfH * tanHalfH + tanHalfV * tanHalfV);
      // Leave room for texel snapping and the filter footprint.
      const radius = Math.ceil(Math.sqrt(extent) * 16 / (1 - 4 / this.resolution)) / 16;

      const cam = this.cameras[c];
      const texelSize = (radius * 2) / this.resolution;

      // build light basis
      _lightDir.copy(sunDirection).normalize();
      _up.set(0, 1, 0);
      if (Math.abs(_lightDir.dot(_up)) > 0.98) _up.set(1, 0, 0);
      _eye.copy(_center).addScaledVector(_lightDir, radius + 60);
      _m.lookAt(_eye, _center, _up);
      _q.setFromRotationMatrix(_m);

      // snap the centre to whole shadow texels in light space
      _lightSpace.makeRotationFromQuaternion(_q).invert();
      _snapped.copy(_center).applyMatrix4(_lightSpace);
      _snapped.x = Math.floor(_snapped.x / texelSize) * texelSize;
      _snapped.y = Math.floor(_snapped.y / texelSize) * texelSize;
      _lightSpaceInv.makeRotationFromQuaternion(_q);
      // Snap depth as well as XY. This keeps static caster bounds reusable
      // during small head motions. Depth is finer than one shadow texel.
      _snapped.z = Math.round(_snapped.z / texelSize) * texelSize;
      _snapped.applyMatrix4(_lightSpaceInv);

      _eye.copy(_snapped).addScaledVector(_lightDir, radius + 60);
      cam.position.copy(_eye);
      cam.quaternion.copy(_q);
      cam.left = -radius; cam.right = radius;
      cam.top = radius; cam.bottom = -radius;
      cam.near = 0.5;
      cam.far = radius * 2 + 140;
      cam.updateProjectionMatrix();
      cam.updateMatrix();
      cam.matrixWorld.copy(cam.matrix);
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      this.matrices[c].multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    }
  }

  /**
   * Skinned depth material for characters. It shares the bone uniform object
   * with the character's shading material, so the shadow always matches the
   * pose without any extra bookkeeping.
   */
  createSkinnedMaterial(boneUniform) {
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: SHADOW_SKINNED_VERT,
      fragmentShader: SHADOW_FRAG,
      uniforms: { uBones: boneUniform },
      side: THREE.FrontSide
    });
  }

  /**
   * `scene.overrideMaterial` cannot express "everything flat, except the
   * skinned meshes", so depth materials are swapped in per mesh instead.
   * Meshes opt out of casting by setting `userData.noShadow`.
   */
  _swapIn(scene) {
    this._swapped.length = 0;
    scene.traverse((o) => {
      if (!o.isMesh || (!o.visible && !o.userData.farShadow)) return;
      if (o.userData.shadowProxy) {
        this._actors.push(o);
        this._actorGeometry.push(o.geometry);
      }
      this._swapped.push(o);
      this._materials.push(o.material);
      if (o.userData.noShadow) { o.visible = false; return; }
      o.material = o.userData.shadowMaterial || this.material;
    });
  }

  _swapOut() {
    for (let i = 0; i < this._swapped.length; i++) {
      const mesh = this._swapped[i];
      mesh.material = this._materials[i];
      mesh.visible = !mesh.userData.farShadow;
    }
    for (let i = 0; i < this._actors.length; i++) this._actors[i].geometry = this._actorGeometry[i];
    this._actors.length = this._actorGeometry.length = 0;
    this._swapped.length = this._materials.length = 0;
  }

  render(scene, sunDirection) {
    const renderer = this.renderer;
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    this.refreshMask = 0;
    this._swapIn(scene);
    renderer.autoClear = false;
    renderer.setClearColor(0xffffff, 1);

    for (let c = 0; c < this.cascadeCount; c++) {
      if (!this._refreshes(c)) continue;
      this.refreshMask |= 1 << c;
      // Once small fittings are below a texel, draw the district hull in
      // their place. Dynamic characters and cloth still cast real shadows.
      const coarse = c > 0 && (this.resolution <= 1024 || this.cameras[c].right * 2 / this.resolution > .035);
      for (const mesh of this._swapped) {
        const useHull = coarse || (mesh.userData.building && this.resolution <= 1024);
        if (mesh.userData.nearShadow) mesh.visible = !useHull;
        if (mesh.userData.farShadow) mesh.visible = !!useHull;
      }
      // The proxy shares the full rig. Keep fingers and equipment in the
      // near shadow, but avoid skinning them again in every distant slice.
      if (c > 0) for (const actor of this._actors) actor.geometry = actor.userData.shadowProxy;
      renderer.setRenderTarget(this.target, c);
      renderer.clear(true, true, false);
      renderer.render(scene, this.cameras[c]);
      // The sampled shadow is stored in red. The scratch depth buffer
      // can stay in tile memory instead of being written back per cascade.
      if (this._gl) this._gl.invalidateFramebuffer(this._gl.FRAMEBUFFER, this._discard);
    }

    this._swapOut();
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
    void sunDirection;
  }

  dispose() {
    this.target.dispose();
    this.material.dispose();
  }
}

const _center = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _lightDir = new THREE.Vector3();
const _up = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _lightSpace = new THREE.Matrix4();
const _lightSpaceInv = new THREE.Matrix4();
const _snapped = new THREE.Vector3();
