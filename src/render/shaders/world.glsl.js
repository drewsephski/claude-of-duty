import { LAYER, propSlices } from '../../world/SurfaceLayout.js';
import { GLSL_NOISE, GLSL_PACK } from './noise.glsl.js';

/** Shared lighting code used by the world, character, prop and viewmodel shaders. */
export const GLSL_LIGHTING = /* glsl */`
${GLSL_PACK}

#ifdef NATIVE_FORWARD
const bool uForward = true;
#else
uniform bool uForward;
#endif
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform vec3 uSkySH[9];
#ifdef LOCAL_PROBE
uniform vec4 uLocalProbe;
#endif
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uGroundColor;
uniform float uCloudShadowStrength;
uniform sampler2D uNoise;
uniform vec2 uCloudShadowOffset;
uniform float uTime;

uniform highp sampler2DArray uShadowMap;
uniform mat4 uCascadeMatrix[4];
uniform vec4 uCascadeSplits;
uniform float uShadowTexel;
uniform int uCascadeCount;
uniform float uShadowStrength;

uniform vec4 uPointLights[8];   // xyz position, w radius
uniform vec4 uPointColors[8];   // rgb colour * intensity, w unused
uniform int uPointLightCount;

uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCameraPos;

const float PI = 3.141592653589793;

vec3 shIrradiance(vec3 n){
  vec3 r = uSkySH[0] * 0.886227;
  r += uSkySH[1] * (2.0*0.511664) * n.y;
  r += uSkySH[2] * (2.0*0.511664) * n.z;
  r += uSkySH[3] * (2.0*0.511664) * n.x;
  r += uSkySH[4] * (2.0*0.429043) * n.x * n.y;
  r += uSkySH[5] * (2.0*0.429043) * n.y * n.z;
  r += uSkySH[6] * (0.743125 * n.z * n.z - 0.247708);
  r += uSkySH[7] * (2.0*0.429043) * n.x * n.z;
  r += uSkySH[8] * (0.429043) * (n.x*n.x - n.y*n.y);
  return max(r, vec3(0.0)) / PI;
}

// Analytic sky colour along a direction — used for ambient specular.
vec3 skyProbe(vec3 d){
  float h = clamp(d.y*0.5+0.5, 0.0, 1.0);
  vec3 c = mix(uHorizonColor, uZenithColor, pow(h, 0.6));
  c = mix(uGroundColor, c, smoothstep(-0.14, 0.06, d.y));
  float sun = max(dot(d, uSunDirection), 0.0);
  c += uSunColor * pow(sun, 220.0) * 1.4;
  c += uSunColor * pow(sun, 8.0) * 0.045;
  return c;
}

float cloudShadow(vec3 worldPos){
  if(uCloudShadowStrength <= 0.001) return 1.0;
  vec2 p = worldPos.xz * 0.0072 + uCloudShadowOffset;
  vec2 uv = floor(p) + smoothstep(0., 1., fract(p));
  float n = uForward ? textureLod(uNoise, (uv + .5) / 128., 0.).r : fbm(p, 2, 0.55);
  float s = smoothstep(0.42, 0.68, n);
  return mix(1.0, 1.0 - uCloudShadowStrength, s);
}

float sampleCascade(vec3 worldPos, int cascade, float ndl, vec3 normal){
  vec4 lp = uCascadeMatrix[cascade] * vec4(worldPos + normal * (0.012 + float(cascade)*0.029), 1.0);
  vec3 proj = lp.xyz / lp.w;
  proj = proj * 0.5 + 0.5;
  if(proj.x < 0.002 || proj.x > 0.998 || proj.y < 0.002 || proj.y > 0.998 || proj.z > 1.0) return 1.0;

  float slope = clamp(1.0 - ndl, 0.0, 1.0);
  float bias = (0.00032 + slope * 0.0012) * (1.0 + float(cascade)*1.25);
  float texel = uShadowTexel * (1.0 + float(cascade)*0.35);

#ifdef NATIVE_FORWARD
  // Compare before filtering. Interpolating depths first creates false
  // blockers between thin leaves and the wall many metres behind them.
  vec2 pixel = proj.xy / uShadowTexel - .5;
  ivec3 base = ivec3(ivec2(floor(pixel)), cascade);
  vec4 z = vec4(texelFetch(uShadowMap, base, 0).r,
                texelFetchOffset(uShadowMap, base, 0, ivec2(1,0)).r,
                texelFetchOffset(uShadowMap, base, 0, ivec2(0,1)).r,
                texelFetchOffset(uShadowMap, base, 0, ivec2(1,1)).r);
  vec4 lit = step(vec4(proj.z - bias), z);
  vec2 f = fract(pixel);
  return mix(mix(lit.x, lit.y, f.x), mix(lit.z, lit.w, f.x), f.y);
#else
  // On smaller shadow maps the texels already cover a wider area.
  // A fixed four-tap filter avoids excess blur and per-pixel rotation.
  if (uShadowTexel >= 1. / 1536.) {
    vec2 o = vec2(.65, .32) * texel;
    vec2 p = vec2(-o.y, o.x);
    vec4 depths = vec4(
      texture(uShadowMap, vec3(proj.xy + o, float(cascade))).r,
      texture(uShadowMap, vec3(proj.xy - o, float(cascade))).r,
      texture(uShadowMap, vec3(proj.xy + p, float(cascade))).r,
      texture(uShadowMap, vec3(proj.xy - p, float(cascade))).r);
    return dot(step(vec4(proj.z - bias), depths), vec4(.25));
  }
  // rotated 3x3 optimised PCF
  float angle = hash12(floor(gl_FragCoord.xy)) * 6.2831853;
  float s = sin(angle), c = cos(angle);
  mat2 rot = mat2(c, -s, s, c);
  float sum = 0.0;
  for(int y=-1;y<=1;y++){
    for(int x=-1;x<=1;x++){
      vec2 o = rot * vec2(float(x), float(y)) * texel;
      float d = texture(uShadowMap, vec3(proj.xy + o, float(cascade))).r;
      sum += (proj.z - bias <= d) ? 1.0 : 0.0;
    }
  }
  return sum / 9.0;
#endif
}

float sunShadow(vec3 worldPos, float viewDepth, float ndl, vec3 normal){
  if(uShadowStrength <= 0.001) return 1.0;
  int cascade = 3;
  if(viewDepth < uCascadeSplits.x) cascade = 0;
  else if(viewDepth < uCascadeSplits.y) cascade = 1;
  else if(viewDepth < uCascadeSplits.z) cascade = 2;
  if(cascade >= uCascadeCount) return 1.0;

  float s = sampleCascade(worldPos, cascade, ndl, normal);

  // blend into the next cascade over the last 12% of the range
  float splitEnd = cascade == 0 ? uCascadeSplits.x : cascade == 1 ? uCascadeSplits.y : cascade == 2 ? uCascadeSplits.z : uCascadeSplits.w;
  float splitStart = cascade == 0 ? 0.0 : cascade == 1 ? uCascadeSplits.x : cascade == 2 ? uCascadeSplits.y : uCascadeSplits.z;
  float t = (viewDepth - splitStart) / max(splitEnd - splitStart, 0.001);
  if(t > 0.86 && cascade + 1 < uCascadeCount){
    float s2 = sampleCascade(worldPos, cascade+1, ndl, normal);
    s = mix(s, s2, smoothstep(0.86, 1.0, t));
  }
  return mix(1.0, s, uShadowStrength);
}

vec3 fresnelSchlick(float cosTheta, vec3 f0){
  return f0 + (1.0 - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

float distributionGGX(float ndh, float rough){
  float a = rough*rough;
  float a2 = a*a;
  float d = ndh*ndh*(a2-1.0)+1.0;
  return a2 / max(PI*d*d, 1e-6);
}

float geometrySmith(float ndv, float ndl, float rough){
  float r = rough + 1.0;
  float k = (r*r)/8.0;
  float gv = ndv/(ndv*(1.0-k)+k);
  float gl = ndl/(ndl*(1.0-k)+k);
  return gv*gl;
}

// Split-sum environment BRDF approximation (Karis, mobile fit).
vec3 envBRDFApprox(vec3 f0, float rough, float ndv){
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x*r.x, exp2(-9.28*ndv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

struct SurfaceOut { vec3 direct; vec3 ambient; };

/**
 * shadowFloor keeps a surface from going fully unlit no matter what the shadow
 * map says. Only the first-person weapon uses it; see the light rig note in
 * the fragment shader below.
 */
SurfaceOut shadeSurface(vec3 worldPos, vec3 N, vec3 V, vec3 albedo, float rough, float metal, float ao, float viewDepth, float shadowScale, float shadowFloor){
  SurfaceOut o;
  rough = clamp(rough, 0.035, 1.0);
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  vec3 diffuseAlbedo = albedo * (1.0 - metal);
  float ndv = max(dot(N, V), 1e-4);

  // --- sun
  vec3 L = uSunDirection;
  float ndl = max(dot(N, L), 0.0);
  vec3 direct = vec3(0.0);
  if(ndl > 0.0){
    float sh = sunShadow(worldPos, viewDepth, ndl, N) * shadowScale;
    if (sh > .001) sh *= cloudShadow(worldPos);
    sh = max(sh, shadowFloor);
    if(sh > 0.001){
      vec3 H = normalize(L + V);
      float ndh = max(dot(N,H), 0.0);
      float vdh = max(dot(V,H), 0.0);
      vec3 F = fresnelSchlick(vdh, f0);
      float D = distributionGGX(ndh, rough);
      float G = geometrySmith(ndv, ndl, rough);
      vec3 spec = (D*G*F) / max(4.0*ndv*ndl, 1e-5);
      vec3 kd = (vec3(1.0)-F);
      direct += (kd*diffuseAlbedo/PI + spec) * uSunColor * ndl * sh;
    }
  }

  // --- dynamic point lights (muzzle flash, explosions, sparks)
  for(int i=0;i<8;i++){
    if(i >= uPointLightCount) break;
    vec3 d = uPointLights[i].xyz - worldPos;
    float dist2 = dot(d,d);
    float radius = uPointLights[i].w;
    if(dist2 > radius*radius) continue;
    float dist = sqrt(dist2);
    vec3 Lp = d / max(dist, 1e-4);
    float pndl = max(dot(N, Lp), 0.0);
    if(pndl <= 0.0) continue;
    float att = clamp(1.0 - dist/radius, 0.0, 1.0);
    att = att*att / (1.0 + dist2*0.35);
    vec3 H = normalize(Lp + V);
    float ndh = max(dot(N,H), 0.0);
    vec3 F = fresnelSchlick(max(dot(V,H),0.0), f0);
    float D = distributionGGX(ndh, rough);
    float G = geometrySmith(ndv, pndl, rough);
    vec3 spec = (D*G*F)/max(4.0*ndv*pndl, 1e-5);
    direct += ((vec3(1.0)-F)*diffuseAlbedo/PI + spec) * uPointColors[i].rgb * pndl * att;
  }

  // --- sky / bounce ambient
  //
  // The sky probe is close to pure Rayleigh, and using it neat as the diffuse
  // fill paints every shadow the colour of the zenith: an alley floor in shade
  // came out teal, which is a thing no sunlit desert has ever done. Real
  // skylight reaching a street has been through aerosol and several bounces
  // off warm ground long before it lands, so it arrives far less saturated
  // than the sky it came from. Pulling it toward its own luminance with a
  // slight warm bias keeps the direction and the brightness of the fill and
  // takes away only the cast.
  vec3 irr = shIrradiance(N);
  float irrLum = dot(irr, vec3(0.2126, 0.7152, 0.0722));
  irr = mix(irr, vec3(irrLum) * vec3(1.05, 1.0, 0.93), 0.40);
  vec3 ambient = diffuseAlbedo * irr * ao;

  // --- warm bounce off the ground
  //
  // A sunlit sand street throws a great deal of light back up, and it is the
  // colour of the sand. With sky irradiance as the only fill, everything in
  // shadow instead took the sky's blue whole — which is why pale concrete
  // barriers read as flat blue-grey slabs with no material identity at all,
  // and why the shaded sides of every building sat cold against a warm scene.
  // Strongest on downward-facing surfaces and near the ground, gone by the
  // time it reaches a roofline.
  float downward = clamp(0.5 - N.y * 0.5, 0.0, 1.0);
  float nearGround = 1.0 - smoothstep(0.0, 7.0, worldPos.y);
  vec3 bounce = vec3(0.62, 0.50, 0.33) * uSunColor * 0.16
    * downward * (0.30 + nearGround * 0.70);
  ambient += diffuseAlbedo * bounce * ao;
  vec3 R = reflect(-V, N);
  vec3 envSpec = skyProbe(normalize(mix(R, N, rough*rough*0.75)));
#ifdef LOCAL_PROBE
  // Modulate the sun-independent SH fill by the local opening. The first
  // moment points toward shelter. Metals reflect that side of the street.
  float shelter = clamp(uLocalProbe.x + dot(N.xz, uLocalProbe.yz), 0., 1.);
  ambient *= 1. - .44 * shelter;
  ambient += diffuseAlbedo * ao * uHorizonColor * uLocalProbe.w * vec3(.12,.085,.054);
  float wall = clamp(uLocalProbe.x + 1.75 * dot(R.xz, uLocalProbe.yz), 0., 1.);
  wall *= 1. - smoothstep(.12, .84, R.y) * (1. - uLocalProbe.x);
  envSpec = mix(envSpec, uHorizonColor * (.10 + .31*uLocalProbe.w) * vec3(1.,.87,.71), wall);
#endif
  ambient += envSpec * envBRDFApprox(f0, rough, ndv) * ao * mix(0.35, 1.0, metal);

  o.direct = direct;
  o.ambient = ambient;
  return o;
}

vec4 aerialPerspective(float dist, vec3 viewDir){
  // More suspended dust near the road, with a longer view above roofs.
  float f = 1.0 - exp(-dist * uFogDensity * (1. + .46 * smoothstep(12.,65.,dist)
    * (1. - smoothstep(.025,.32,viewDir.y))));
  float sunAmount = max(dot(viewDir, uSunDirection), 0.0);
  vec3 fog = mix(uFogColor, uFogColor * 1.25 + uSunColor * 0.06, pow(sunAmount, 6.0));
  return vec4(fog, clamp(f, 0.0, 1.0));
}
`;

// Keep shading decisions in logical layer space. Only adjust sampling.
const GLSL_COMMON_LAYER = /* glsl */`
float commonLayer(float layer) {
#ifdef COMPACT_SURFACES
  const float slices[${propSlices.length}] = float[](${propSlices.map(i => i + '.').join(',')});
  if (layer >= ${LAYER.SHOTGUN + 1}.) return slices[int(layer + .5) - ${LAYER.SHOTGUN + 1}];
  return layer;
#else
  return layer;
#endif
}
`;

export const CANOPY_DEPTH = /* glsl */`
precision highp float;
uniform highp sampler2DArray uAlbedoArray;
${GLSL_COMMON_LAYER}
in vec2 vUv;
in float vLayer;
layout(location = 0) out vec4 outDepth;
void main(){
  if(texture(uAlbedoArray, vec3(vUv, commonLayer(vLayer))).a < .38) discard;
  outDepth = vec4(gl_FragCoord.z, 0., 0., 1.);
}
`;

export const WORLD_VERT = /* glsl */`
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;
in float aLayer;
#if defined(STREET_CONTACTS) || defined(FOLIAGE)
in vec4 aFinish;
#else
in vec3 aTint;
in float aWear;
#endif
#ifdef FOLIAGE
uniform float uTime;
#endif

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

uniform mat4 uPrevViewProjection;
uniform mat4 uPrevModelMatrix;
uniform float uPrevModelValid;   // 0 for shared static materials, 1 for tracked dynamics
uniform vec4 uJitter;      // xy: current jitter, zw: previous jitter (clip space)

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out float vLayer;
out vec3 vTint;
#ifdef STREET_CONTACTS
in float aShelter;
out float vShelter;
#endif
out float vWear;
#ifdef NATIVE_FORWARD
const bool uForward = true;
#else
uniform bool uForward;
#endif
out vec4 vCurClip;
out vec4 vPrevClip;

void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
#ifdef FOLIAGE
  float gust = sin(dot(wp.xz, vec2(.87, .64)) + uTime * 1.65);
  float flutter = sin(dot(wp.xz, vec2(4.1, -3.3)) + wp.y * 2.8 + uTime * 4.9);
  wp.xz += (vec2(.013, .007) * gust + vec2(.002, -.003) * flutter) * clamp(wp.y, 0., 4.);
#endif
  vWorldPos = wp.xyz;
  // Lighting, contact dirt and shadow bias all use world axes. The
  // scene uses rigid transforms and uniform viewmodel scaling.
  vNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  vLayer = aLayer;
#if defined(STREET_CONTACTS) || defined(FOLIAGE)
  vTint = aFinish.rgb / 128.;
  vWear = aFinish.a / 255.;
#else
  vTint = aTint;
  vWear = aWear;
#endif
#ifdef STREET_CONTACTS
  vShelter = aShelter;
#endif

  vec4 clip = projectionMatrix * viewMatrix * wp;
  // Only temporal and debug passes consume previous-frame positions.
  if (!uForward) {
    vCurClip = clip;
    mat4 prevModel = uPrevModelValid > 0.5 ? uPrevModelMatrix : modelMatrix;
#ifdef FOLIAGE
  // The canopy is static apart from wind. Reproject its bent position
  // so temporal AA does not see a permanent offset from the rest pose.
    vPrevClip = uPrevViewProjection * wp;
#else
    vPrevClip = uPrevViewProjection * prevModel * vec4(position, 1.0);
#endif
  }

#ifndef CANOPY_SHADOW
  clip.xy += uJitter.xy * clip.w;
#endif
  gl_Position = clip;
}
`;

export const GLSL_SURFACE_MAPS = /* glsl */`
${GLSL_COMMON_LAYER}
#ifdef COMPACT_SURFACES
uniform sampler2DArray uSmallSurfaces;
#endif
#ifdef CLOSE_DETAIL
uniform sampler2DArray uCloseDetail;
#endif
vec4 surfaceNormal(vec4 packedNormal) {
  vec2 xy = packedNormal.xy * 2. - 1.;
  float z = sqrt(max(0., 1. - dot(xy, xy)));
  return vec4(packedNormal.xy, .5 + .5*z, 1.);
}
void readSurface(float layer, out vec4 color, out vec4 surface) {
#ifdef CLOSE_DETAIL
  // Pistol through shotgun, alternating albedo and packed surface data.
  if (layer >= 23. && layer <= 27.) {
    float slice = (layer - 23.) * 2.;
    color = texture(uCloseDetail, vec3(vUv, slice));
    surface = texture(uCloseDetail, vec3(vUv, slice + 1.));
    return;
  }
#endif
  float slice = commonLayer(layer);
#ifdef COMPACT_SURFACES
  if (slice < 0.) {
    color = texture(uSmallSurfaces, vec3(vUv, -1. - slice));
    surface = texture(uSmallSurfaces, vec3(vUv, -slice));
    return;
  }
#endif
  color = texture(uAlbedoArray, vec3(vUv, slice));
  surface = texture(uSurfaceArray, vec3(vUv, slice));
}

vec3 perturbNormal(vec3 N, vec2 texcoord, vec3 mapN){
  vec3 q0 = dFdx(vWorldPos);
  vec3 q1 = dFdy(vWorldPos);
  vec2 st0 = dFdx(texcoord);
  vec2 st1 = dFdy(texcoord);
  // Flat material swatches have no UV area. Keep the mesh normal for
  // those faces and account for mirrored islands in the imported maps.
  float handedness = sign(st0.x * st1.y - st0.y * st1.x);
  vec3 T = q0 * st1.y - q1 * st0.y;
  T -= N * dot(N, T);
  if(handedness == 0. || dot(T, T) < 1e-24) return N;
  T = normalize(T) * handedness;
  vec3 B = cross(N, T) * handedness;
  return normalize(mat3(T, B, N) * mapN);
}
`;

export const WORLD_FRAG = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2DArray;

${GLSL_NOISE}
${GLSL_LIGHTING}

#ifdef STREET_CONTACTS
uniform sampler2D uContactMap;
uniform vec2 uContactExtent;
uniform sampler2D uSkyline;

// Trace only on glass. The roof map also sees off-camera facades without
// rendering a second view. Fade the coarse silhouette near grazing angles.
vec3 streetReflection(vec3 origin, vec3 ray) {
  vec3 sky = skyProbe(ray);
  for (int i = 1; i <= 11; i++) {
    vec3 p = origin + ray * (float(i) * 2.7);
    if (p.y < 0.) return uGroundColor;
    if (p.y > 16.) break;
    vec4 block = textureLod(uSkyline, p.xz / uContactExtent + .5, 0.);
    float roof = block.a * 25.5;
    if (roof <= p.y) continue;
    // Recessed bays in the reflected wall, softened by the dirty glass.
    vec2 bay = abs(fract(vec2((p.x + p.z) / 3., p.y / 3.2)) - .5);
    float pane = 1. - smoothstep(.16, .28, max(bay.x, bay.y));
    vec3 wall = block.rgb * (.35 - .21 * pane) * uHorizonColor;
    return mix(sky, wall, smoothstep(0., .7, roof - p.y));
  }
  return sky;
}

// Intersect the eye ray with a room behind the pane. Recessed blinds
// move less than the back wall, so the frame reads in motion.
vec3 roomLight(vec2 pane, vec3 normal, vec3 view, float seed, float pixelHeight) {
  vec3 tangent = vec3(normal.z, 0., -normal.x);
  vec2 ray = -vec2(dot(view, tangent), view.y) / max(.08, dot(normal, view));
  vec2 farSide = step(vec2(0.), ray);
  vec2 hit = abs(farSide - pane) / max(abs(ray), vec2(.0001));
  float depth = min(.91, min(hit.x, hit.y));
  vec2 back = pane + depth * ray;
  float reveal = smoothstep(.0, .16, depth);
  float wall = mix(.12, .025, smoothstep(.70, .91, depth));
  float corner = smoothstep(0., .2, min(back.y, 1.-back.y));
  vec3 light = mix(vec3(.22,.28,.34), vec3(.48,.36,.25), seed);
  vec2 blind = pane + ray * .043;
  // Fade to the mean before a slat pair falls below two pixels.
  float contrast = 1. - smoothstep(1.25, PI, pixelHeight * 138.);
  float slats = .5 + .5 * contrast * cos(blind.y * 138.);
  float lowered = smoothstep(.92 - seed*.77, .94 - seed*.77, blind.y);
  float shade = mix(wall * (.52 + .48 * corner), .18 + .15 * slats, lowered);
  vec3 room = light * uHorizonColor * shade * reveal;
  // A few occupied rooms retain a warm practical light after sundown.
  float lamp = smoothstep(.8,.9,seed) * (1. - smoothstep(.15,.55,uSunDirection.y));
  return room + vec3(.36,.17,.063) * lamp * reveal * (1. - .62 * lowered);
}
#endif
uniform sampler2DArray uAlbedoArray;
uniform sampler2DArray uSurfaceArray;
uniform sampler2DArray uMaskArray;
uniform mat4 viewMatrix;
uniform vec4 uJitter;
uniform float uDetailStrength;
#ifdef VIEWMODEL
const float uViewmodelLight = 1.;
#else
const float uViewmodelLight = 0.;
#endif

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in float vLayer;
in vec3 vTint;
#ifdef STREET_CONTACTS
in float vShelter;
#endif
in float vWear;
in vec4 vCurClip;
in vec4 vPrevClip;

layout(location = 0) out vec4 outDirect;
layout(location = 1) out vec4 outAmbient;
layout(location = 2) out vec4 outNormal;
layout(location = 3) out vec4 outVelocity;

/**
 * Stochastic tiling on a triangle lattice.
 *
 * A tileable texture stretched over a twenty metre facade repeats its crack
 * and chip pattern dozens of times, and the eye locks onto that grid instantly
 * — no amount of brightness variation hides it. So each cell of a lattice gets
 * its own random UV offset, which destroys the periodicity.
 *
 * The offset is discontinuous at cell borders, so the blend between cells has
 * to be exactly zero there or the seam shows as a hard edge. A triangle
 * lattice gives that for free: the barycentric weight of a vertex falls to
 * zero on the opposite edge, so every sample fades out before its own cell
 * ends. Weights are then sharpened, which keeps most pixels dominated by a
 * single tile — a plain linear blend of three samples averages away the
 * contrast the texture was authored with and leaves everything looking soft.
 *
 * Gradients come from the unoffset coordinate so the offsets do not tear the
 * mip chain at cell boundaries.
 */
vec2 tileOffset(vec2 cell){
  return vec2(hash12(cell), hash12(cell + 17.31));
}

struct TileBlend { vec2 uv1; vec2 uv2; vec2 uv3; vec3 w; vec2 dx; vec2 dy; };

TileBlend tileBlend(vec2 uv, bool regular){
  TileBlend t;
  t.dx = dFdx(uv);
  t.dy = dFdy(uv);
  if (regular) {
    t.uv1 = t.uv2 = t.uv3 = uv;
    t.w = vec3(1., 0., 0.);
    return t;
  }

  // Skew into a triangular lattice; 2*sqrt(3) makes cells roughly tile-sized.
  vec2 skewed = mat2(1.0, 0.0, -0.57735027, 1.15470054) * (uv * 3.4641016);
  vec2 base = floor(skewed);
  vec2 f = fract(skewed);

  vec2 v1, v2, v3;
  float rest = 1.0 - f.x - f.y;
  if(rest > 0.0){
    t.w = vec3(rest, f.y, f.x);
    v1 = base; v2 = base + vec2(0.0, 1.0); v3 = base + vec2(1.0, 0.0);
  } else {
    t.w = vec3(-rest, 1.0 - f.y, 1.0 - f.x);
    v1 = base + vec2(1.0, 1.0); v2 = base + vec2(1.0, 0.0); v3 = base + vec2(0.0, 1.0);
  }

  t.uv1 = uv + tileOffset(v1);
  t.uv2 = uv + tileOffset(v2);
  t.uv3 = uv + tileOffset(v3);

  vec3 w = t.w * t.w;      // sharpen toward a single dominant tile
  w *= w;
  t.w = w / max(w.x + w.y + w.z, 1e-5);
  return t;
}

vec4 tiled(sampler2DArray tex, TileBlend t, float layer){
  // Weights fall off fast enough that a tile under 2% contributes less than the
  // 8-bit textures can represent, so skipping it is free and most pixels end up
  // paying for one or two fetches rather than three.
  vec4 c = vec4(0.0);
  if(t.w.x > 0.02) c += t.w.x * textureGrad(tex, vec3(t.uv1, layer), t.dx, t.dy);
  if(t.w.y > 0.02) c += t.w.y * textureGrad(tex, vec3(t.uv2, layer), t.dx, t.dy);
  if(t.w.z > 0.02) c += t.w.z * textureGrad(tex, vec3(t.uv3, layer), t.dx, t.dy);
  return c / max(dot(t.w, step(vec3(0.02), t.w)), 1e-4);
}

${GLSL_SURFACE_MAPS}

void main(){
  float layer = floor(vLayer + .5);
  float sand = 0.;
  if (vLayer < 0.) {
    float x = abs(vWorldPos.x);
    bool plaza = vWorldPos.z > 35. && vWorldPos.z < 62. && x < 20.;
    bool road = x < 7.2 || (x > 23.4 && x < 29.2);
    layer = road ? 9. : (x < 10.3 || plaza ? 2. : 15.);
    sand = clamp(-1. - vLayer, 0., 1.);
  }
  vec3 V = normalize(uCameraPos - vWorldPos);
  float viewDist = distance(uCameraPos, vWorldPos);

  // Preserve manufactured patterns and fabric weave. Only broad, organic
  // surfaces need the cost of stochastic tiling.
  bool regular = uForward || uViewmodelLight > 0. || layer >= 19. || layer == 11. || layer == 13. || layer == 8. || layer <= 5.;
  TileBlend tb = tileBlend(vUv, regular || viewDist > 55.);
  vec4 alb, surface;
#ifdef FOLIAGE
  alb = texture(uAlbedoArray, vec3(vUv, commonLayer(layer)));
  if (alb.a < .38) discard;
  surface = textureGrad(uSurfaceArray, vec3(vUv, commonLayer(layer)), tb.dx, tb.dy);
  // Use the scan's cavity and finish channels without treating the
  // alpha cutout as metalness. Keep the rough, transmitting leaf BRDF.
  vec3 orm = vec3(mix(1., surface.b, .4), mix(.91, surface.a, .22), 0.);
#else
#ifdef STREET_CONTACTS
  // Glass uses a dedicated finish below. Its negative pane coordinates
  // never need the facade's colour and surface atlas lookups.
  bool windowPane = layer >= 39. && layer <= 42. && vUv.x < -.5;
#else
  const bool windowPane = false;
#endif
  if (windowPane) {
    alb = vec4(0.);
    surface = vec4(.5, .5, 1., .2);
  } else if (uForward || uViewmodelLight > 0. || layer >= 28.) {
    readSurface(layer, alb, surface);
  } else {
    alb = tiled(uAlbedoArray, tb, commonLayer(layer));
    surface = tiled(uSurfaceArray, tb, commonLayer(layer));
  }
  vec3 orm = vec3(surface.ba, alb.a);
#endif
  vec4 nrm = surfaceNormal(surface);
  if (sand > .01) {
    vec3 drift = vec3(vUv, 10.);
    vec4 sandColor = textureGrad(uAlbedoArray, drift, tb.dx, tb.dy);
    vec4 sandSurface = textureGrad(uSurfaceArray, drift, tb.dx, tb.dy);
    alb = mix(alb, sandColor, sand);
    nrm = mix(nrm, surfaceNormal(sandSurface), sand);
    orm = mix(orm, vec3(sandSurface.ba, sandColor.a), sand);
  }

  // meso-scale world-space break-up so tiling never reads as a grid
  float macro = .5, macro2 = .5;
#ifdef STREET_CONTACTS
  vec4 street = texture(uContactMap, vWorldPos.xz / uContactExtent + .5);
  // Carry the street's colour variation onto timber, cloth and clay so
  // repeated market props pick up the weathering of their surroundings.
  if (layer < 20. || layer == 21. || (layer >= 28. && layer <= 31.) || layer == 33.) {
    macro = street.g;
    macro2 = street.b;
  }
#else
  if (uViewmodelLight == 0. && (!uForward || layer < 20.)) {
    macro = vnoise(vWorldPos.xz * .082 + vWorldPos.y * .035);
    macro2 = vnoise(vWorldPos.xz * .51 + 31.);
  }
#endif

  vec3 albedo = alb.rgb * vTint;
  albedo *= 0.86 + macro * 0.28;
  albedo *= 0.94 + macro2 * 0.12;

  // dust accumulation on upward faces, grime in crevices (linear reflectances)
  float up = clamp(vNormal.y, 0.0, 1.0);
  float dustMask = up * up * (0.35 + macro * 0.5) * (0.55 + vWear * 0.6);
  // The dust layer belongs to the street, not the optic, gloves or foliage.
  dustMask *= (1.0 - uViewmodelLight) * (layer == 17.0 ? 0.0 : 1.0);
#ifdef FOLIAGE
  dustMask = 0.;
#endif
  albedo = mix(albedo, vec3(0.215, 0.171, 0.112), dustMask * 0.24);

  #ifdef STREET_CONTACTS
  // The white canvas region of the booth atlas has no weave of its own.
  // Carry the market's sun-faded cloth pattern over the sloped canopies.
  if (layer == 28. && alb.r > .6 && alb.g > .6) {
    vec2 uv = vUv * vec2(4., 6.);
    vec3 canvas = textureGrad(uAlbedoArray, vec3(uv, 11.), tb.dx * vec2(4.,6.), tb.dy * vec2(4.,6.)).rgb;
    albedo *= canvas * .86;
  }
  if (vWorldPos.y < .35 && up > .78) {
    vec2 p = vWorldPos.xz;
    albedo *= 1. - street.r * .68;
    // Windblown sediment gathers in the lee of walls. Use the baked
    // horizon and weather channels instead of another material read.
    float sediment = smoothstep(.25, .73, macro2 + .35 * street.r);
    albedo *= mix(vec3(.84,.83,.81), vec3(1.09,1.04,.97), sediment);
    orm.g = mix(orm.g, .89, sediment * .41);
    // Stagger the sidewalk slabs. Fade fine joints before they alias.
    if (abs(p.x) > 7.45 && abs(p.x) < 10.25 && layer == 2.) {
      vec2 grid = vec2((abs(p.x) - 7.45) / .92, p.y / 1.32);
      grid.y += floor(grid.x) * .5;
      vec2 edge = .5 - abs(fract(grid) - .5);
      // Preserve the apparent width as oblique joints become subpixel.
      vec2 width = max(fwidth(p) / vec2(.92,1.32), vec2(.01));
      vec2 line = (1. - smoothstep(vec2(.004), .018 + width, edge)) * min(vec2(1.), .027 / width);
      float joint = max(line.x, line.y);
      albedo *= (.83 + .25 * vnoise(floor(grid) * 4.3))
        * (1. - .52 * joint * (1. - smoothstep(7., 23., viewDist)));
    }
  }
  #endif

  // Loose sand collects beside polished wheel paths. Modulate the
  // worn centre stripe by scanned aggregate so the breaks follow the road.
  if (abs(vWorldPos.x) < 7.2 && abs(vWorldPos.y) < .22 && up > .95 && (layer == 9. || layer == 10.)) {
    float grit = clamp(.50 + nrm.g - nrm.r + .55 * (orm.g - .68), 0., 1.);
    float broken = smoothstep(.35,.63,macro2*.72 + grit*.28);
#ifdef STREET_CONTACTS
    float track = (street.a - 128./255.) * 2.;
    float compacted = max(-track, 0.);
    albedo *= 1. - compacted * (.14 + .32 * broken);
    albedo = mix(albedo, vec3(.29,.207,.111), max(track, 0.) * (.29 + grit * .28));
    orm.g *= 1. - compacted * .22;
#endif
    float stripe = 1. - smoothstep(.043, .07, abs(abs(vWorldPos.x) - .125));
    albedo = mix(albedo,vec3(.72,.49,.18), stripe * broken * .8 * (1. - sand));
  }

  float wear = clamp(vWear * (0.4 + macro * 1.2), 0.0, 1.0);
  albedo = mix(albedo, albedo * 0.72, wear * 0.4);

  // ---- weathering on vertical surfaces
  //
  // Every wall in the district met every floor on a razor-clean line, and no
  // facade carried a mark of any kind, so a street of them read as painted
  // card however much geometry was on it. Both are the same observation — real
  // walls are dirtiest where water and feet reach them — and both are cheap
  // here, because doing it in the shader weathers the whole map at once rather
  // than one prop at a time.
  float vertical = (1.0 - uViewmodelLight) * (1.0 - clamp(abs(vNormal.y) * 1.6, 0.0, 1.0));

  // Splash zone: the district floor sits near y=0, so height above it is a
  // good enough proxy for ground contact without sampling the terrain.
  float splash = (1.0 - smoothstep(0.0, 0.85, vWorldPos.y)) * vertical;
  splash *= 0.55 + macro2 * 0.7;
#ifdef STREET_CONTACTS
  // Imported facade kits and fired pottery have broader UV islands
  // than the street scans. Restore fine aggregate and chipped glaze.
  bool bay = layer >= 39. && layer <= 43. && vUv.x >= 0.;
  if ((bay || layer == 29.) && viewDist < 32.) {
    vec2 detailUV = vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y) * .92;
    vec3 detail = texture(uSurfaceArray, vec3(detailUV, 0.)).rgb - .5;
    float amount = (1. - smoothstep(17.,32.,viewDist)) * (bay ? .54 : .33);
    nrm.xy += detail.xy * amount;
    albedo *= 1. + amount * (detail.x - detail.y);
  }
  if ((layer <= 5. || layer == 18. || bay) && vertical > .3) {
    // Streaking from roof runoff follows the facade. Reuse the weathered
    // steel scan for long, non-repeating stains and patches of bare lime.
    float along = abs(vNormal.z) > .5 ? vWorldPos.x : vWorldPos.z;
    vec2 runoff = vec2(along * .52, vWorldPos.y * .058 + macro);
    float deposit = texture(uSurfaceArray, vec3(runoff, 7.)).a;
    float streak = smoothstep(.51, .82, deposit) * (.19 + .24 * macro2);
    albedo *= 1. - streak * vec3(.82,.93,1.);
    splash *= .64 + deposit;
    // Contact occlusion is baked in plan view. Carry it just above the
    // pavement, where the bottom of the plaster receives less sky light.
    float foot = street.r * (1. - smoothstep(.0, .62, vWorldPos.y));
    orm.r *= 1. - .44 * foot;
    orm.g *= 1. - .15 * foot * deposit;
  }
#endif
  albedo = mix(albedo, vec3(0.118, 0.094, 0.070), clamp(splash * 0.45, 0.0, 0.55));

  // The wall scans already contain streaks, exposed aggregate and chips.
  float rough = clamp(orm.g * (0.9 + wear * 0.25) + dustMask * 0.16
    + splash * 0.22, 0.04, 1.0);
  float metal = orm.b * (1.0 - dustMask * 0.5) * (1.0 - clamp(splash, 0.0, 1.0) * 0.6);
  float ao = orm.r;
#ifdef STREET_CONTACTS
  ao *= 1. - vShelter * .46;
  if (layer == 21. || (layer >= 28. && layer <= 31.) || layer == 33.) {
    // The underside receives less sky. Let deposited dust break up
    // the contact line without another normal or occlusion lookup.
    float base = street.r * (1. - smoothstep(.04, .48, vWorldPos.y));
    float cavity = base * (1. - up);
    ao *= 1. - cavity * .48;
    albedo *= 1. - cavity * vec3(.12, .16, .19);
    rough = mix(rough, .86, base * (.18 + .32 * macro2));
  }
  // The imported bays and truck reserve constant UVs for glass and paint.
  bool windshield = layer == 37. && abs(vUv.y - .5) < .001
    && (abs(vUv.x - .3) < .001 || abs(vUv.x - .9) < .001);
  bool glazing = windowPane || windshield;
  if (glazing) {
    albedo = windowPane ? vec3(.006,.01,.014) : albedo * .18;
    nrm.xyz = vec3(.5,.5,1.);
    ao = .9;
    rough = .2;
    metal = 0.;
  } else if (layer == 37. && ((abs(vUv.y - .1) < .001 &&
             (abs(vUv.x - .1) < .001 || abs(vUv.x - .7) < .001))
             || all(lessThan(abs(vUv - .7), vec2(.001))))) {
    // Road dust gets caught on the sills and streaks down the clear coat.
    vec2 panel = vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y);
    float grit = texture(uSurfaceArray, vec3(panel * vec2(.86, .43), 7.)).a;
    float dirt = (1. - smoothstep(.26, 1.26, panel.y + .26 * (grit - .5)))
               * (.32 + .48 * grit);
    albedo = mix(albedo * .73, vec3(.12,.085,.052), dirt);
    rough = .22 + .16 * grit + .36 * dirt;
  }
#endif
  if (uViewmodelLight > 0. && layer >= 23. && layer <= 27. && layer != 25.) {
    // Use the existing moulded grip relief at a finer scale on furniture.
    // Keep grain in model UVs and let the texture mips filter it during ADS.
    vec4 grain = texture(uSurfaceArray, vec3(vUv * 12., 16.));
    float polymer = (1. - metal) * smoothstep(.24, .64, rough);
    nrm.xy += (grain.xy - .5) * (.08 + .25 * polymer);
    rough = clamp(rough + (grain.a - .7) * .42, .08, 1.);
    albedo *= 1. - polymer * (.2 + .38 * (grain.a - .7));
    // Worn edges interrupt the dark finish. Keep the highlight on the
    // relief rather than brightening the cavities of stamped parts.
    float edge = smoothstep(.03, .23, length(nrm.xy - .5)) * metal * ao;
    float recess = metal * (1. - ao);
    albedo *= 1. - .36 * recess;
    rough = mix(rough, .61, recess * .55);
    rough = mix(rough, .26, edge * .72);
    albedo = mix(albedo, vec3(.31,.30,.28), edge * .24);
  }
  if (uViewmodelLight > 0. && layer == 14.) {
    // Burnishing follows local surface UVs so it stays put during recoil.
    float polish = texture(uMaskArray, vec3(vUv, 0.)).r;
    rough = mix(rough,.32,polish*.76 * ao);
    albedo *= .57 + .34 * polish;
  }
  if (uViewmodelLight > 0. && layer == 17.) {
    // Vary the dye within the weave without tinting the rubber panels.
    albedo *= mix(.42, 1.3, texture(uMaskArray, vec3(vUv, 1.)).r);
  }

  vec3 mapN = nrm.xyz * 2.0 - 1.0;
  mapN.xy *= uDetailStrength * mix(1.0, 0.35, clamp(viewDist / 60.0, 0.0, 1.0));
  vec3 N = perturbNormal(normalize(vNormal), vUv, mapN);

#ifdef FOLIAGE
  if (!gl_FrontFacing) N = -N;
#endif
  float viewDepth = 1. / gl_FragCoord.w;

#if defined(STREET_CONTACTS) || defined(FOLIAGE)
  // Native rendering writes only radiance. Most of the street is rough
  // dielectric material. Keep the full BRDF for metal, glass and wet paint.
  if (uForward && rough > .52 && metal < .1) {
    float ndl = dot(N, uSunDirection);
    vec3 diffuse = max(uSkySH[0] * .886227 + 1.023328 *
      (uSkySH[1] * N.y + uSkySH[2] * N.z + uSkySH[3] * N.x), vec3(0.)) / PI;
    float lum = dot(diffuse, vec3(.2126, .7152, .0722));
    diffuse = mix(diffuse, vec3(1.05, 1., .93) * lum, .4);
    float bounce = (.5 - .5 * N.y) * (1. - .7 * smoothstep(0., 7., vWorldPos.y));
    diffuse += bounce * vec3(.099, .08, .053) * uSunColor;
    diffuse *= ao;
#ifdef FOLIAGE
    // Backlit leaves transmit part of the sunlight through the blade.
    float backlight = max(0., -ndl);
    ndl = max(ndl, 0.) + .34 * backlight;
    albedo *= mix(vec3(.76,.83,.86), vec3(1.14,1.02,.73), backlight);
#endif
    if (ndl > 0.) {
      float sh = sunShadow(vWorldPos, viewDepth, ndl, N);
      if (sh > .001) diffuse += uSunColor * (.96 / PI * ndl * sh * cloudShadow(vWorldPos));
    }
    for (int i = 0; i < uPointLightCount; ++i) {
      vec3 delta = uPointLights[i].xyz - vWorldPos;
      float radius = uPointLights[i].w;
      float d2 = dot(delta, delta);
      if (d2 >= radius * radius) continue;
      float dist = sqrt(d2);
      float falloff = 1. - dist / radius;
      float cosine = max(dot(N, delta), 0.) / max(.0001, dist);
      diffuse += uPointColors[i].rgb * (cosine * falloff * falloff / (PI * (1. + .35 * d2)));
    }
    // Rough road aggregate picks up a broad horizon reflection at
    // grazing angles. Compacted wheel paths catch more than loose dust.
    vec3 radiance = albedo * diffuse;
#ifdef STREET_CONTACTS
    if (layer == 9. && up > .95) {
      float grazing = 1. - clamp(dot(N,V), 0., 1.);
      float polish = (1. - rough) * (1. - sand) * ao;
      radiance += uHorizonColor * (.024 + .24 * grazing*grazing*grazing) * polish;
    }
#endif
    vec4 haze = aerialPerspective(viewDist, -V);
    outDirect = vec4(mix(radiance, haze.rgb, haze.a), 0.);
    return;
  }
#endif

  /**
   * Viewmodel light rig.
   *
   * A weapon carried through an alley spends most of a match in shade, and a
   * dark parkerised receiver lit only by the sky collapses into a black
   * silhouette against a sunlit street. That is technically correct and
   * completely unreadable — nobody's eye does that with an object 40cm from
   * their face. Shooters solve it with a light rig bolted to the view, and so
   * does this one: the sun keeps a floor so the gun holds its form, plus a
   * soft fill from over the player's shoulder. Both scale with the sky, so the
   * rig tracks the scene instead of looking pasted on.
   */
  float shadowFloor = uViewmodelLight * 0.55;
#ifdef LOCAL_PROBE
  shadowFloor *= 1. - .74 * uLocalProbe.x;
  // Broaden subpixel highlights as a bevel turns edge-on.
  vec3 dx = dFdx(N), dy = dFdy(N);
  rough = sqrt(min(1., rough*rough + min(.08, .18*(dot(dx,dx)+dot(dy,dy)))));
#endif
  SurfaceOut s = shadeSurface(vWorldPos, N, V, albedo, rough, metal, ao, viewDepth, 1.0, shadowFloor);

  vec3 direct = s.direct;
  vec3 ambient = s.ambient;

#ifdef STREET_CONTACTS
  if (glazing) {
    vec3 normal = normalize(vNormal);
    float fresnel = pow(max(0., 1. - abs(dot(V, normal))), 5.);
    vec3 reflection = streetReflection(vWorldPos + normal * .35, reflect(-V, normal));
    ambient += reflection * vec3(.78,.93,1.) * (.073 + .5 * fresnel);
    if (windowPane) {
      vec2 pane = -vUv - 1.;
      ambient += roomLight(pane, normal, V, vWear, abs(tb.dx.y) + abs(tb.dy.y)) * (1. - fresnel);
      // Dust on the outside surface stays fixed as the room shifts.
      float film = textureLod(uNoise, pane * vec2(.24,.062), 0.).r;
      // Fine dust pools along the sill, warming the reflected daylight.
      float sill = 1. - smoothstep(.01, .045 + .13 * film, pane.y);
      ambient = mix(ambient, uHorizonColor * vec3(.095,.072,.046), sill * (.18 + .33 * film));
      float frame = min(min(pane.x, 1.-pane.x), min(pane.y, 1.-pane.y));
      ambient *= (.88 + .19 * film) * (.52 + .48 * smoothstep(0.,.045,frame));
      direct *= .16;
    }
  }
#endif
  if(uViewmodelLight > 0.0){
    // Wrapped key: the sun allowed partway round the form, added only where
    // the real sun cannot reach. The faces the player actually looks at point
    // at the camera, which is exactly where N.L gates the key light to zero —
    // without this the whole weapon is lit by nothing but sky.
    float ndlRaw = dot(N, uSunDirection);
    float wrapKey = max((ndlRaw + 0.6) / 1.6, 0.0) - max(ndlRaw, 0.0);
    direct += albedo * (1.0 - metal) / PI * uSunColor * wrapKey * 0.85;

    // Neutral fill from over the shoulder. Scaled by the sky's luminance so
    // it tracks exposure, but stripped of its colour: a fill carrying the
    // sky's blue is why a grey receiver kept rendering as navy.
    vec3 irrUp = shIrradiance(vec3(0.0, 1.0, 0.0));
    float fillLum = dot(irrUp, vec3(0.2126, 0.7152, 0.0722));
#ifdef LOCAL_PROBE
    fillLum *= 1. - .32 * uLocalProbe.x;
#endif
    float fill = max(dot(N, normalize(V + vec3(0.0, 0.55, 0.0))), 0.0);
    float wrap = 0.40 + 0.60 * fill;
    // Keep specular metal distinct from the matte furniture. A broad
    // reflection from the open sky rolls across bevels during inspection.
    vec3 reflected = reflect(-V, N);
    float skyStrip = smoothstep(.48, .93, reflected.y);
    // Soft warm paving below and a cooler sky above the roof line.
    // Grazing reflections pick out the sight, barrel and receiver edges.
    float rim = clamp(1. - dot(N,V), 0., 1.);
    rim *= rim;
    rim *= rim;
#ifdef LOCAL_PROBE
    // The brushed finish reflects the opening above the street. Suppress
    // the studio strip on metal facing a nearby wall or ceiling.
    float cover = clamp(uLocalProbe.x + dot(reflected.xz, uLocalProbe.yz), 0., 1.);
    skyStrip *= 1. - .84 * cover;
    rim *= 1. - .52 * cover;
#endif
    vec3 horizon = mix(vec3(.34,.23,.14), vec3(.64,.79,1.), smoothstep(.04,.48,reflected.y));
    ambient += horizon * fillLum * ao * (.024 + .21 * rim) * (1. - rough) * (.42 + .58 * metal);
    ambient += fillLum * ao * (albedo * (.43 * wrap * (1. - .64 * metal))
      + mix(vec3(.012), albedo, metal) * skyStrip * (1. - rough) * .32);
  }

  vec4 haze = aerialPerspective(viewDist, -V);
  direct *= 1. - haze.a;
  ambient = mix(ambient, haze.rgb, haze.a);

  if (uForward) {
    outDirect = vec4(direct + ambient, 0.);
    return;
  }
  outDirect = vec4(direct, 0.);
  outAmbient = vec4(ambient, ao);
  outNormal = vec4(octEncode(N), rough, 0.25);

  vec2 curNdc = vCurClip.xy / max(vCurClip.w, 1e-6);
  vec2 prevNdc = vPrevClip.xy / max(vPrevClip.w, 1e-6);
  outVelocity = vec4((curNdc - prevNdc) * 0.5, 0.0, 1.0);
}
`;
