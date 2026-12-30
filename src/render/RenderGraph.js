import * as THREE from 'three';
import { FullscreenPass } from './FullscreenPass.js';
import { ShadowSystem } from './ShadowSystem.js';
import { Sky } from './Sky.js';
import { createGradingLUT } from './ColorGrade.js';
import {
  COMBINE_FRAG, GTAO_FRAG, AO_BLUR_FRAG, AO_TEMPORAL_FRAG, TAA_FRAG,
  TILE_MAX_FRAG, TILE_DILATE_FRAG, MOTION_BLUR_FRAG,
  BLOOM_PREFILTER_FRAG, BLOOM_DOWN_FRAG, BLOOM_UP_FRAG,
  LUMINANCE_FRAG, LUMINANCE_DOWN_FRAG, EXPOSURE_FRAG, COMPOSITE_FRAG, DEBUG_FRAG
} from './shaders/post.glsl.js';

export const DEBUG_VIEWS = [
  'off', 'normals', 'velocity', 'ao', 'depth', 'direct', 'ambient', 'bloom', 'cascades', 'roughness'
];

// 8-sample Halton(2,3) jitter sequence, centred on the pixel.
const HALTON = [];
for (let i = 1; i <= 8; i++) HALTON.push([halton(i, 2) - 0.5, halton(i, 3) - 0.5]);
function halton(index, base) {
  let f = 1, r = 0, i = index;
  while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); }
  return r;
}

const BLOOM_LEVELS = 6;
/** Baseline exposure compensation in EV; the time of day biases it further. */
const EXPOSURE_COMPENSATION = -0.9;
/** How far the meter may open and close around that baseline. */
const EXPOSURE_MIN_EV = -2.5;
const EXPOSURE_MAX_EV = 6.5;
const TILE_SIZE = 12;
/** Trim on the baked sky probe; see `updateSkyUniforms`. */
const SKY_IRRADIANCE = 0.46;

/**
 * The whole frame is owned here: shadows, a fused MRT forward pass, GTAO,
 * TAA, tile-dilated motion blur, a Karis bloom pyramid, GPU exposure metering
 * and an AgX + 3D-LUT composite. EffectComposer is never used.
 */
export class RenderGraph {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.quality = quality;
    this.underLoad = false;
    this.width = 1;
    this.height = 1;
    this.renderWidth = 1;
    this.renderHeight = 1;
    this.renderScale = quality.renderScale;
    this.discardDepth = [renderer.getContext().DEPTH_ATTACHMENT];
    this.msaa = false;
    this.timers = null;
    this.streetLighting = 'cpu';
    this.presentation = null;
    this.frameIndex = 0;
    this.debugView = 0;
    // three resets renderer.info on every render() call, so the graph keeps its
    // own running totals across the whole frame's passes.
    this.stats = { drawCalls: 0, triangles: 0 };

    this.shadows = new ShadowSystem(renderer, {
      resolution: quality.shadowResolution,
      cascades: quality.shadowCascades
    });
    this.sky = new Sky(renderer, quality);

    this.prevViewProjection = new THREE.Matrix4();
    this.currViewProjection = new THREE.Matrix4();
    // The viewmodel is drawn through its own narrower camera, so it needs its
    // own history matrix or every hand and rail smears across the motion buffer.
    this.vmPrevViewProjection = new THREE.Matrix4();
    this.vmCurrViewProjection = new THREE.Matrix4();
    this._vmHistoryValid = false;
    this.jitter = new THREE.Vector4();

    this.lut = createGradingLUT();
    this.noise = noiseTexture();

    // ---- shared lighting uniforms, referenced by every scene material
    this.lightUniforms = {
      uForward: { value: false },
      uSunDirection: { value: this.sky.sunDirection },
      uSunColor: { value: new THREE.Vector3(1, 1, 1) },
      uSkySH: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
      uHorizonColor: { value: new THREE.Vector3(0.6, 0.7, 0.85) },
      uZenithColor: { value: new THREE.Vector3(0.25, 0.45, 0.85) },
      uGroundColor: { value: new THREE.Vector3(0.25, 0.22, 0.18) },
      uCloudShadowStrength: { value: 0.45 },
      uNoise: { value: this.noise },
      uCloudShadowOffset: { value: this.sky.cloudShadowOffset },
      uTime: { value: 0 },
      uShadowMap: { value: this.shadows.target.texture },
      uCascadeMatrix: { value: this.shadows.matrices },
      uCascadeSplits: { value: this.shadows.splits },
      uShadowTexel: { value: 1 / quality.shadowResolution },
      uCascadeCount: { value: quality.shadowCascades },
      uShadowStrength: { value: 1.0 },
      uPointLights: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      uPointColors: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      uPointLightCount: { value: 0 },
      uFogColor: { value: new THREE.Vector3(0.72, 0.76, 0.82) },
      uFogDensity: { value: 0.0009 },
      uCameraPos: { value: new THREE.Vector3() },
      uPrevViewProjection: { value: this.prevViewProjection },
      uJitter: { value: this.jitter }
    };

    this._buildPasses();
    this._pointLightPool = [];
  }

  _buildPasses() {
    const r = this.renderer;
    void r;

    this.combinePass = new FullscreenPass(COMBINE_FRAG, {
      uDirect: { value: null }, uAmbient: { value: null }, uAO: { value: null },
      uAOStrength: { value: 1.0 }
    });

    this.gtaoPass = new FullscreenPass(GTAO_FRAG, {
      uDepth: { value: null }, uNormal: { value: null }, uVelocity: { value: null },
      viewMatrix3: { value: new THREE.Matrix3() },
      uRadius: { value: 0.9 }, uIntensity: { value: 1.9 },
      uSamples: { value: this.quality.aoSamples }, uFrameIndex: { value: 0 },
      uProjParams: { value: new THREE.Vector2(0.05, 500) },
      uInvProjection: { value: new THREE.Matrix4() },
      uProjection: { value: new THREE.Matrix4() },
      uTexelSize: { value: new THREE.Vector2() }
    });

    this.aoBlurPass = new FullscreenPass(AO_BLUR_FRAG, {
      uAO: { value: null }, uDirection: { value: new THREE.Vector2(1, 0) },
      uTexelSize: { value: new THREE.Vector2() }
    });

    this.aoTemporalPass = new FullscreenPass(AO_TEMPORAL_FRAG, {
      uAO: { value: null }, uHistory: { value: null }, uVelocity: { value: null },
      uTexelSize: { value: new THREE.Vector2() }
    });

    this.taaPass = new FullscreenPass(TAA_FRAG, {
      uCurrent: { value: null }, uHistory: { value: null }, uVelocity: { value: null },
      uDepth: { value: null }, uTexelSize: { value: new THREE.Vector2() },
      uBlend: { value: 0.9 }, uFirstFrame: { value: 1 }
    });

    this.tileMaxPass = new FullscreenPass(TILE_MAX_FRAG, {
      uVelocity: { value: null }, uTexelSize: { value: new THREE.Vector2() },
      uTileSize: { value: TILE_SIZE }
    });
    this.tileDilatePass = new FullscreenPass(TILE_DILATE_FRAG, {
      uTiles: { value: null }, uTexelSize: { value: new THREE.Vector2() }
    });
    this.motionBlurPass = new FullscreenPass(MOTION_BLUR_FRAG, {
      uColor: { value: null }, uVelocity: { value: null }, uNeighborMax: { value: null },
      uDepth: { value: null }, uStrength: { value: 1.0 }, uSamples: { value: 8 },
      uFrameIndex: { value: 0 },
      uProjParams: { value: new THREE.Vector2(0.05, 500) },
      uInvProjection: { value: new THREE.Matrix4() },
      uProjection: { value: new THREE.Matrix4() },
      uTexelSize: { value: new THREE.Vector2() }
    });

    this.bloomPrefilterPass = new FullscreenPass(BLOOM_PREFILTER_FRAG, {
      uColor: { value: null }, uExposure: { value: null },
      uThreshold: { value: 1.05 }, uSoftKnee: { value: 0.6 }
    });
    this.bloomDownPass = new FullscreenPass(BLOOM_DOWN_FRAG, {
      uSource: { value: null }, uTexelSize: { value: new THREE.Vector2() }, uKaris: { value: 1 }
    });
    this.bloomUpPass = new FullscreenPass(BLOOM_UP_FRAG, {
      uSource: { value: null }, uPrevious: { value: null },
      uTexelSize: { value: new THREE.Vector2() }, uRadius: { value: 1.15 }
    });

    this.luminancePass = new FullscreenPass(LUMINANCE_FRAG, {
      uColor: { value: null }, uTexelSize: { value: new THREE.Vector2() }
    });
    this.luminanceDownPass = new FullscreenPass(LUMINANCE_DOWN_FRAG, {
      uSource: { value: null }, uTexelSize: { value: new THREE.Vector2() }
    });
    this.exposurePass = new FullscreenPass(EXPOSURE_FRAG, {
      uLuminance: { value: null }, uPrevExposure: { value: null },
      uDeltaTime: { value: 0.016 }, uBrightenSpeed: { value: 2.6 }, uDarkenSpeed: { value: 1.1 },
      uCompensation: { value: EXPOSURE_COMPENSATION }, uMinEV: { value: -2.5 }, uMaxEV: { value: 6.5 },
      uReset: { value: 1 }
    });

    this.compositePass = new FullscreenPass(COMPOSITE_FRAG, {
      uNoise: { value: this.noise },
      uEdgeFilter: { value: false },
      uColor: { value: null }, uBloom: { value: null }, uExposure: { value: null },
      uLut: { value: this.lut.texture }, uResolution: { value: new THREE.Vector2() },
      uTime: { value: 0 }, uBloomStrength: { value: 0.05 }, uVignette: { value: 0.5 },
      uGrain: { value: 0.35 }, uChromatic: { value: 0.4 }, uSharpen: { value: 0.32 },
      uLutSize: { value: this.lut.size }, uDamageFlash: { value: 0 },
      uDamageDir: { value: new THREE.Vector2(0, 1) }, uCriticalHealth: { value: 0 },
      uExposureOverride: { value: 0 }, uLensDirt: { value: 0.35 }
    });


    this.debugPass = new FullscreenPass(DEBUG_FRAG, {
      uColor: { value: null }, uNormal: { value: null }, uVelocity: { value: null },
      uAO: { value: null }, uDepth: { value: null }, uDirect: { value: null },
      uAmbient: { value: null }, uBloom: { value: null },
      uShadowMap: { value: this.shadows.target.texture },
      uMode: { value: 0 }, uCascadeCount: { value: this.quality.shadowCascades }
    });
  }

  setQuality(quality) {
    this.quality = quality;
    this.underLoad = false;
    this.shadows.setResolution(quality.shadowResolution);
    this.shadows.cascadeCount = Math.min(quality.shadowCascades, this.shadows.cameras.length);
    this.lightUniforms.uCascadeCount.value = this.shadows.cascadeCount;
    this.lightUniforms.uShadowTexel.value = 1 / quality.shadowResolution;
    this.gtaoPass.uniforms.uSamples.value = quality.aoSamples;
    this.sky.setQuality(quality);
    this.renderScale = quality.renderScale;
    this.resize(this.width, this.height, true);
  }

  resize(width, height, force = false) {
    width = Math.max(2, Math.floor(width));
    height = Math.max(2, Math.floor(height));
    const rw = Math.max(2, Math.floor(width * this.renderScale));
    const rh = Math.max(2, Math.floor(height * this.renderScale));
    if (!force && rw === this.renderWidth && rh === this.renderHeight && width === this.width && height === this.height) return;

    this.width = width;
    this.height = height;
    this.renderWidth = rw;
    this.renderHeight = rh;

    this._disposeTargets();

    const hdrOpts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, generateMipmaps: false
    };

    this.depthTexture = new THREE.DepthTexture(rw, rh);
    this.depthTexture.format = THREE.DepthFormat;
    this.depthTexture.type = THREE.UnsignedIntType;
    this.depthTexture.minFilter = THREE.NearestFilter;
    this.depthTexture.magFilter = THREE.NearestFilter;

    this.gbuffer = new THREE.WebGLRenderTarget(rw, rh, {
      count: 4, type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: true, stencilBuffer: false, generateMipmaps: false,
      depthTexture: this.depthTexture
    });
    this.gbuffer.textures[0].name = 'gDirect';
    this.gbuffer.textures[1].name = 'gAmbient';
    this.gbuffer.textures[2].name = 'gNormal';
    this.gbuffer.textures[3].name = 'gVelocity';
    this.gbuffer.textures[3].format = THREE.RGFormat;
    this.gbuffer.textures[0].minFilter = this.gbuffer.textures[0].magFilter = THREE.LinearFilter;
    this.gbuffer.textures[1].minFilter = this.gbuffer.textures[1].magFilter = THREE.LinearFilter;

    // The native path has no temporal mask in alpha. Packed HDR halves
    // colour bandwidth while preserving highlights for bloom and exposure.
    const compact = this.quality.forward && !this.quality.taa
      && this.renderer.extensions.has('EXT_color_buffer_float');
    // Native samples colour only. A transient depth renderbuffer avoids
    // allocating a full-size sampled depth texture and resolving MSAA depth.
    let samples = 0;
    if (this.msaa && this.forward) {
      const gl = this.renderer.getContext();
      const formats = [compact ? gl.R11F_G11F_B10F : gl.RGBA16F, gl.DEPTH_COMPONENT24];
      if (formats.every(f => gl.getInternalformatParameter(gl.RENDERBUFFER, f, gl.SAMPLES).includes(4))) samples = 4;
    }
    this.hdrTarget = new THREE.WebGLRenderTarget(rw, rh, {
      ...hdrOpts, depthBuffer: true, samples,
      depthTexture: this.forward ? null : this.depthTexture, resolveDepthBuffer: !this.forward,
      ...(compact ? { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type } : {})
    });
    this.taaTarget = new THREE.WebGLRenderTarget(rw, rh, hdrOpts);
    this.taaHistory = new THREE.WebGLRenderTarget(rw, rh, hdrOpts);
    this.blurTarget = new THREE.WebGLRenderTarget(rw, rh, hdrOpts);

    // Ambient occlusion never benefits from supersampling.
    //
    // It is a low-frequency visibility term that gets bilaterally blurred and
    // multiplied into the ambient, so resolving it above the display buys
    // nothing the blur does not immediately throw away — but it was sized off
    // the *render* target, so at level 8 five AO passes (march, two blurs,
    // temporal, blit) ran at 0.8x native instead of 0.5x. Capping the source
    // at the display size before halving cuts their pixel count by about 60%
    // at 1.6x and more above it, and the frame looks identical.
    const aoBase = Math.min(rw, width);
    const aoBaseH = Math.min(rh, height);
    const aoW = Math.max(2, Math.floor(aoBase * 0.5));
    const aoH = Math.max(2, Math.floor(aoBaseH * 0.5));
    const aoOpts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false
    };
    this.aoTarget = new THREE.WebGLRenderTarget(aoW, aoH, aoOpts);
    this.aoTargetB = new THREE.WebGLRenderTarget(aoW, aoH, aoOpts);
    this.aoHistory = new THREE.WebGLRenderTarget(aoW, aoH, aoOpts);

    const tw = Math.max(2, Math.ceil(rw / TILE_SIZE));
    const th = Math.max(2, Math.ceil(rh / TILE_SIZE));
    this.tileTarget = new THREE.WebGLRenderTarget(tw, th, aoOpts);
    this.tileDilated = new THREE.WebGLRenderTarget(tw, th, aoOpts);

    // Bloom is a blur pyramid: like AO it cannot show detail the display can
    // resolve, so its base is capped at the display size rather than the
    // supersampled one. Twelve targets and twelve passes at 2.56x the pixels
    // bought nothing visible.
    const economical = this.underLoad || this.quality.forward;
    this.bloomLevels = economical ? 3 : BLOOM_LEVELS;
    // The halo is low frequency even on Retina. Bound the first blur
    // target to 384 pixels on the long side without scaling scene colour.
    const bloomScale = economical ? Math.min(.5, 768 / Math.max(rw, rh)) : 1;
    const bloomBaseW = Math.min(rw, width) * bloomScale;
    const bloomBaseH = Math.min(rh, height) * bloomScale;
    this.bloomTargets = [];
    let bw = Math.max(2, bloomBaseW >> 1), bh = Math.max(2, bloomBaseH >> 1);
    for (let i = 0; i < this.bloomLevels; i++) {
      this.bloomTargets.push(new THREE.WebGLRenderTarget(bw, bh, hdrOpts));
      bw = Math.max(2, bw >> 1);
      bh = Math.max(2, bh >> 1);
    }
    this.bloomUpTargets = [];
    bw = Math.max(2, bloomBaseW >> 1); bh = Math.max(2, bloomBaseH >> 1);
    for (let i = 0; i < this.bloomLevels - 1; i++) {
      this.bloomUpTargets.push(new THREE.WebGLRenderTarget(bw, bh, hdrOpts));
      bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1);
    }

    this.lumTargets = [];
    let lw = economical ? 32 : 128;
    // A bilinear sample averages a 2x2 block. Four of these reduce
    // 4x4 in one pass. The exposure shader averages the final 2x2 at UV .5.
    while (lw >= 2) {
      this.lumTargets.push(new THREE.WebGLRenderTarget(lw, lw, {
        type: THREE.HalfFloatType, format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false
      }));
      lw >>= 2;
    }
    const expOpts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false
    };
    this.exposureTargets = [
      new THREE.WebGLRenderTarget(1, 1, expOpts),
      new THREE.WebGLRenderTarget(1, 1, expOpts)
    ];
    this.exposureIndex = 0;
    this.exposurePass.uniforms.uReset.value = 1;
    this.taaPass.uniforms.uFirstFrame.value = 1;

    this.sky.resize(rw, rh, { cloudSteps: this.sky.cloudPass.uniforms.uSteps.value });
  }

  _disposeTargets() {
    const all = [
      this.gbuffer, this.hdrTarget, this.taaTarget, this.taaHistory, this.blurTarget,
      this.aoTarget, this.aoTargetB, this.aoHistory, this.tileTarget, this.tileDilated,
      ...(this.bloomTargets || []), ...(this.bloomUpTargets || []),
      ...(this.lumTargets || []), ...(this.exposureTargets || [])
    ];
    for (const t of all) if (t) t.dispose();
    if (this.depthTexture) this.depthTexture.dispose();
  }

  setDynamicScale(scale) {
    const q = this.quality;
    const pressure = scale < q.renderScale && scale <= .85;
    const heavy = pressure && scale <= .68;
    // These passes are partially independent of pixel count. Lowering the
    // viewport alone cannot recover their cost on a busy GPU.
    const resolution = Math.min(q.shadowResolution, heavy ? 1024 : pressure ? 1536 : Infinity);
    this.shadows.setResolution(resolution);
    this.lightUniforms.uShadowTexel.value = 1 / resolution;
    this.gtaoPass.uniforms.uSamples.value = Math.min(q.aoSamples, heavy ? 4 : pressure ? 7 : Infinity);
    this.sky.cloudPass.uniforms.uSteps.value = Math.min(q.cloudSteps, heavy ? 12 : pressure ? 22 : Infinity);
    this.underLoad = pressure;
    if (Math.abs(scale - this.renderScale) < .001) return;
    this.renderScale = scale;
    this.resize(this.width, this.height, true);
  }

  updateSkyUniforms() {
    const u = this.lightUniforms;
    const sky = this.sky;
    // On a clear day the sun puts five to seven times more light on flat ground
    // than the whole sky dome does. Anything closer than that and the shadows
    // stop reading, which is the single biggest tell of a fake outdoor scene.
    const sunScale = sky.sunIntensity * 0.95;
    u.uSunColor.value.set(
      sky.sunColor.r * sunScale,
      sky.sunColor.g * sunScale,
      sky.sunColor.b * sunScale
    );
    // The probe is projected from a sky that already carries the sun's aureole
    // and its cloud deck, so taking it at face value double-counts the sun.
    for (let i = 0; i < 9; i++) u.uSkySH.value[i].copy(sky.sh[i]).multiplyScalar(SKY_IRRADIANCE);
    u.uHorizonColor.value.set(sky.horizonColor.r, sky.horizonColor.g, sky.horizonColor.b);
    u.uZenithColor.value.set(sky.zenithColor.r, sky.zenithColor.g, sky.zenithColor.b);
    u.uGroundColor.value.set(sky.groundColor.r, sky.groundColor.g, sky.groundColor.b);
    const fog = sky.horizonColor;
    u.uFogColor.value.set(
      fog.r * 0.55 + sky.averageSky.r * 0.4,
      fog.g * 0.55 + sky.averageSky.g * 0.4,
      fog.b * 0.55 + sky.averageSky.b * 0.45
    );
  }

  /** Push the active dynamic lights (muzzle flash, explosions) to the shader. */
  setPointLights(lights) {
    const u = this.lightUniforms;
    const n = Math.min(8, lights.length);
    for (let i = 0; i < n; i++) {
      const l = lights[i];
      u.uPointLights.value[i].set(l.position.x, l.position.y, l.position.z, l.radius);
      const intensity = l.currentIntensity ?? l.intensity;
      u.uPointColors.value[i].set(l.color.x * intensity, l.color.y * intensity, l.color.z * intensity, 0);
    }
    u.uPointLightCount.value = n;
  }

  get forward() {
    const q = this.quality;
    return !!q.forward && !q.taa && !q.aoEnabled && q.motionBlur === 'off' && !this.debugView;
  }

  applyJitter(camera) {
    const [jx, jy] = HALTON[this.frameIndex % HALTON.length];
    this.jitter.set(
      (jx * 2) / this.renderWidth,
      (jy * 2) / this.renderHeight,
      this.jitter.x, this.jitter.y
    );
    void camera;
  }

  /**
   * @param {object} scenes { world, transparent, viewmodel }
   */
  render(camera, viewmodelCamera, scenes, dt, options = {}) {
    const renderer = this.renderer;
    const u = this.lightUniforms;
    const q = this.quality;

    renderer.info.autoReset = false;
    renderer.info.reset();

    u.uCameraPos.value.copy(camera.position);
    u.uTime.value = options.time || 0;
    this.currViewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    if (viewmodelCamera) {
      this.vmCurrViewProjection.multiplyMatrices(
        viewmodelCamera.projectionMatrix, viewmodelCamera.matrixWorldInverse
      );
      if (!this._vmHistoryValid) {
        this.vmPrevViewProjection.copy(this.vmCurrViewProjection);
        this._vmHistoryValid = true;
      }
    }

    // A single colour attachment avoids four full-resolution writes and
    // a combine pass. Debug views and motion blur need the full G-buffer.
    const forward = this.forward;
    u.uForward.value = forward;
    if (q.taa) this.applyJitter(camera);
    else this.jitter.set(0, 0, 0, 0);

    // ---------------------------------------------------------------- clouds
    const timers = this.timers;
    timers?.start(this.frameIndex);
    this.sky.renderClouds(camera);
    timers?.pass('shadows');

    // --------------------------------------------------------------- shadows
    this.shadows.update(camera, this.sky.sunDirection);
    this.shadows.render(scenes.world, this.sky.sunDirection);
    const weaponVisible = scenes.viewmodel?.visible;
    const opticVisible = weaponVisible && scenes.viewmodelTransparent?.children.length;
    const gl = renderer.getContext();
    const splitDepth = forward && weaponVisible;
    const sceneTarget = forward ? this.hdrTarget : this.gbuffer;
    renderer.setRenderTarget(sceneTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    renderer.clear(true, true, false);
    // Native never samples scene depth. Reserve the nearest eighth for
    // the gun and its glass, leaving the world behind it without a mid-pass
    // clear. Opaque weapon pixels can now reject street and smoke fragments.
    try {
      if (splitDepth) {
        timers?.pass('weapon');
        gl.depthRange(0, .125);
        renderer.render(scenes.viewmodel, viewmodelCamera);
        gl.depthRange(.126, 1);
      }
      timers?.pass('geometry');
      renderer.render(scenes.world, camera);
      timers?.pass('sky');
      this.sky.renderSky(camera, this.prevViewProjection, sceneTarget);

      if (!forward) {
        timers?.pass('weapon');
        if (weaponVisible) {
          renderer.clearDepth();
          renderer.render(scenes.viewmodel, viewmodelCamera);
        }
        renderer.autoClear = true;
        timers?.pass('lighting');
        this._combineLighting(camera, q);
        renderer.setRenderTarget(this.hdrTarget);
        renderer.autoClear = false;
      }

      timers?.pass('transparency');
      if (scenes.transparent?.children.length) renderer.render(scenes.transparent, camera);
      if (opticVisible) {
        if (splitDepth) gl.depthRange(0, .125);
        else renderer.clearDepth();
        renderer.render(scenes.viewmodelTransparent, viewmodelCamera);
      }
    } finally {
      if (splitDepth) gl.depthRange(0, 1);
      renderer.autoClear = true;
    }

    timers?.pass('post');
    if (forward) {
      // No subsequent native pass samples depth. Tile GPUs can drop it
      // instead of storing a full physical-resolution attachment.
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, this.discardDepth);
    }

    // ------------------------------------------------------------------- TAA
    let colorTex = this.hdrTarget.texture;
    if (q.taa) {
      const t = this.taaPass.uniforms;
      t.uCurrent.value = this.hdrTarget.texture;
      t.uHistory.value = this.taaHistory.texture;
      t.uVelocity.value = this.gbuffer.textures[3];
      t.uDepth.value = this.depthTexture;
      t.uTexelSize.value.set(1 / this.renderWidth, 1 / this.renderHeight);
      t.uBlend.value = 0.9;
      this.taaPass.render(renderer, this.taaTarget);
      const previous = this.taaHistory;
      this.taaHistory = this.taaTarget;
      this.taaTarget = previous;
      t.uFirstFrame.value = 0;
      colorTex = this.taaHistory.texture;
    }

    // ----------------------------------------------------------- motion blur
    if (!this.underLoad && q.motionBlur !== 'off') {
      const strength = q.motionBlur === 'high' ? 0.8 : 0.45;
      const tm = this.tileMaxPass.uniforms;
      tm.uVelocity.value = this.gbuffer.textures[3];
      tm.uTexelSize.value.set(1 / this.renderWidth, 1 / this.renderHeight);
      this.tileMaxPass.render(renderer, this.tileTarget);
      const td = this.tileDilatePass.uniforms;
      td.uTiles.value = this.tileTarget.texture;
      td.uTexelSize.value.set(1 / this.tileTarget.width, 1 / this.tileTarget.height);
      this.tileDilatePass.render(renderer, this.tileDilated);

      const mb = this.motionBlurPass.uniforms;
      mb.uColor.value = colorTex;
      mb.uVelocity.value = this.gbuffer.textures[3];
      mb.uNeighborMax.value = this.tileDilated.texture;
      mb.uDepth.value = this.depthTexture;
      mb.uStrength.value = strength * (options.motionBlurScale ?? 1);
      mb.uSamples.value = q.motionBlur === 'high' ? 12 : 7;
      mb.uFrameIndex.value = this.frameIndex;
      mb.uProjParams.value.set(camera.near, camera.far);
      mb.uTexelSize.value.set(1 / this.renderWidth, 1 / this.renderHeight);
      this.motionBlurPass.render(renderer, this.blurTarget);
      colorTex = this.blurTarget.texture;
    }

    // -------------------------------------------------------------- exposure
    // The adapted exposure still integrates each frame. Reuse the last
    // luminance sample between marches on the fast path.
    if (!forward || this.exposurePass.uniforms.uReset.value || (this.frameIndex & 3) === 0) {
      const lum = this.luminancePass.uniforms;
      lum.uColor.value = colorTex;
      lum.uTexelSize.value.set(1 / this.renderWidth, 1 / this.renderHeight);
      this.luminancePass.render(renderer, this.lumTargets[0]);
      for (let i = 1; i < this.lumTargets.length; i++) {
        const ld = this.luminanceDownPass.uniforms;
        ld.uSource.value = this.lumTargets[i - 1].texture;
        ld.uTexelSize.value.set(1 / this.lumTargets[i - 1].width, 1 / this.lumTargets[i - 1].height);
        this.luminanceDownPass.render(renderer, this.lumTargets[i]);
      }
    }
    const src = this.exposureTargets[this.exposureIndex];
    const dst = this.exposureTargets[1 - this.exposureIndex];
    const ex = this.exposurePass.uniforms;
    ex.uLuminance.value = this.lumTargets[this.lumTargets.length - 1].texture;
    ex.uPrevExposure.value = src.texture;
    ex.uDeltaTime.value = Math.min(dt, 0.1);
    // The time of day biases the meter. Without this an auto-exposed night is
    // a daylit scene with a blue sky: the meter opens by exactly as much as the
    // sun was dimmed and hands back the picture it started with.
    //
    // Biasing alone is not enough, because `uMinEV` is a ceiling on how far the
    // meter may open and it sits at -2.5, which is 5.7x. A night scene is dark
    // enough to hit that ceiling and spend all of it, so the bias got eaten and
    // night came out as overcast afternoon. Moving the whole clamp window with
    // the bias keeps the meter's adaptive range — dark interiors still open up
    // — while denying it the headroom to undo the time of day.
    const bias = this.sky.exposureBias ?? 0;
    ex.uCompensation.value = EXPOSURE_COMPENSATION + bias;
    ex.uMinEV.value = EXPOSURE_MIN_EV - bias;
    ex.uMaxEV.value = EXPOSURE_MAX_EV - bias;
    this.exposurePass.render(renderer, dst);
    this.exposureIndex = 1 - this.exposureIndex;
    ex.uReset.value = 0;
    const exposureTex = dst.texture;

    // ----------------------------------------------------------------- bloom
    timers?.pass('bloom');
    if (q.bloom) {
      const bp = this.bloomPrefilterPass.uniforms;
      bp.uColor.value = colorTex;
      bp.uExposure.value = exposureTex;
      this.bloomPrefilterPass.render(renderer, this.bloomTargets[0]);
      for (let i = 1; i < this.bloomLevels; i++) {
        const bd = this.bloomDownPass.uniforms;
        bd.uSource.value = this.bloomTargets[i - 1].texture;
        bd.uTexelSize.value.set(1 / this.bloomTargets[i - 1].width, 1 / this.bloomTargets[i - 1].height);
        bd.uKaris.value = i === 1 ? 1 : 0;
        this.bloomDownPass.render(renderer, this.bloomTargets[i]);
      }
      let smaller = this.bloomTargets[this.bloomLevels - 1];
      for (let i = this.bloomLevels - 2; i >= 0; i--) {
        const bu2 = this.bloomUpPass.uniforms;
        bu2.uSource.value = smaller.texture;
        bu2.uPrevious.value = this.bloomTargets[i].texture;
        bu2.uTexelSize.value.set(1 / smaller.width, 1 / smaller.height);
        this.bloomUpPass.render(renderer, this.bloomUpTargets[i]);
        smaller = this.bloomUpTargets[i];
      }
    }

    // ------------------------------------------------------------- composite
    timers?.pass('composite');
    const cp = this.compositePass.uniforms;
    cp.uEdgeFilter.value = !!q.forward;
    cp.uColor.value = colorTex;
    cp.uBloom.value = q.bloom ? this.bloomUpTargets[0].texture : _blackTexture();
    cp.uExposure.value = exposureTex;
    cp.uResolution.value.set(this.renderWidth, this.renderHeight);
    cp.uTime.value = options.time || 0;
    cp.uBloomStrength.value = q.bloom ? .055 * (this.bloomLevels === 3 ? 4 / 3 : 1) : 0;
    cp.uDamageFlash.value = options.damageFlash || 0;
    if (options.damageDir) cp.uDamageDir.value.copy(options.damageDir);
    cp.uCriticalHealth.value = options.criticalHealth || 0;

    // Restores the canvas viewport set by setDrawingBufferSize. Setting
    // physical dimensions via setViewport would apply the pixel ratio twice.
    renderer.setRenderTarget(null);
    if (this.debugView > 0) {
      const d = this.debugPass.uniforms;
      d.uColor.value = colorTex;
      d.uNormal.value = this.gbuffer.textures[2];
      d.uVelocity.value = this.gbuffer.textures[3];
      d.uAO.value = this.aoHistory.texture;
      d.uDepth.value = this.depthTexture;
      d.uDirect.value = this.gbuffer.textures[0];
      d.uAmbient.value = this.gbuffer.textures[1];
      d.uBloom.value = q.bloom ? this.bloomUpTargets[0].texture : _blackTexture();
      d.uMode.value = this.debugView;
      d.uCascadeCount.value = this.shadows.cascadeCount;
      this.debugPass.render(renderer, null);
    } else {
      this.compositePass.render(renderer, null);
    }

    timers?.pass(null);
    if (this.presentation) {
      try {
        this.presentation.render(forward, timers);
      } catch (error) {
        this.disablePresentation(error);
      }
    }
    this.stats.drawCalls = renderer.info.render.calls;
    this.stats.triangles = renderer.info.render.triangles;

    this.prevViewProjection.copy(this.currViewProjection);
    this.vmPrevViewProjection.copy(this.vmCurrViewProjection);
    this.frameIndex++;
  }

  _combineLighting(camera, q) {
    const renderer = this.renderer;
    const aoTexel = _v2a.set(1 / this.aoTarget.width, 1 / this.aoTarget.height);
    if (q.aoEnabled) {
      const g = this.gtaoPass.uniforms;
      g.uDepth.value = this.depthTexture;
      g.uNormal.value = this.gbuffer.textures[2];
      g.uVelocity.value = this.gbuffer.textures[3];
      g.uFrameIndex.value = this.frameIndex;
      g.uProjParams.value.set(camera.near, camera.far);
      g.uInvProjection.value.copy(camera.projectionMatrixInverse);
      g.uProjection.value.copy(camera.projectionMatrix);
      g.uTexelSize.value.copy(aoTexel);
      _m3.setFromMatrix4(camera.matrixWorldInverse);
      g.viewMatrix3.value.copy(_m3);
      this.gtaoPass.render(renderer, this.aoTarget);

      const bu = this.aoBlurPass.uniforms;
      bu.uTexelSize.value.copy(aoTexel);
      bu.uAO.value = this.aoTarget.texture;
      bu.uDirection.value.set(1, 0);
      this.aoBlurPass.render(renderer, this.aoTargetB);
      bu.uAO.value = this.aoTargetB.texture;
      bu.uDirection.value.set(0, 1);
      this.aoBlurPass.render(renderer, this.aoTarget);

      const at = this.aoTemporalPass.uniforms;
      at.uAO.value = this.aoTarget.texture;
      at.uHistory.value = this.aoHistory.texture;
      at.uVelocity.value = this.gbuffer.textures[3];
      at.uTexelSize.value.copy(aoTexel);
      this.aoTemporalPass.render(renderer, this.aoTargetB);
      // Rotate completed targets into history without copying their pixels.
      const oldHistory = this.aoHistory;
      this.aoHistory = this.aoTargetB;
      this.aoTargetB = oldHistory;
    }

    // --------------------------------------------------------------- combine
    const c = this.combinePass.uniforms;
    c.uDirect.value = this.gbuffer.textures[0];
    c.uAmbient.value = this.gbuffer.textures[1];
    c.uAO.value = q.aoEnabled ? this.aoHistory.texture : _whiteTexture();
    c.uAOStrength.value = q.aoEnabled ? 1.0 : 0.0;
    this.combinePass.render(renderer, this.hdrTarget);
  }

  disablePresentation(reason) {
    if (!this.presentation) return;
    const output = this.presentation;
    this.presentation = null;
    output.dispose();
    if (reason) console.warn('Using WebGL2 output.', reason);
  }

  dispose() {
    this.timers?.dispose();
    this.disablePresentation();
    this._disposeTargets();
    this.shadows.dispose();
    this.sky.dispose();
    this.lut.texture.dispose();
    this.noise.dispose();
    for (const p of [
      this.combinePass, this.gtaoPass, this.aoBlurPass, this.aoTemporalPass, this.taaPass,
      this.tileMaxPass, this.tileDilatePass, this.motionBlurPass, this.bloomPrefilterPass,
      this.bloomDownPass, this.bloomUpPass, this.luminancePass, this.luminanceDownPass,
      this.exposurePass, this.compositePass, this.debugPass
    ]) p.dispose();
  }
}

// Shared 64 KiB tile for moving cloud shadows, film grain and dithering.
// The three independent channels replace repeated full-screen hash work.
function noiseTexture() {
  const data = new Uint8Array(128 * 128 * 4);
  let state = 7149;
  for (let i = 0; i < data.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    data[i] = state >>> 24;
  }
  const texture = new THREE.DataTexture(data, 128, 128);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

let _white = null, _black = null;
function _whiteTexture() {
  if (!_white) {
    _white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    _white.needsUpdate = true;
  }
  return _white;
}
function _blackTexture() {
  if (!_black) {
    _black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    _black.needsUpdate = true;
  }
  return _black;
}

const _v2a = new THREE.Vector2();
const _m3 = new THREE.Matrix3();
