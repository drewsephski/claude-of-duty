import { BONE_COUNT } from '../../game/CharacterGeometry.js';
import { GLSL_NOISE, GLSL_PACK } from './noise.glsl.js';
import { GLSL_LIGHTING, GLSL_SURFACE_MAPS } from './world.glsl.js';

// The uniform mesh blends two joints. Equipment uses just the first.
// Project both poses with the same weights to preserve velocity across joints.
export const CHARACTER_VERT = /* glsl */`
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;
in float aLayer;
in vec3 aTint;
in float aWear;
in float aBone;
in vec2 aBlend;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat4 uBones[${BONE_COUNT}];
uniform mat4 uPrevBones[${BONE_COUNT}];
uniform mat4 uPrevViewProjection;
uniform vec4 uJitter;
uniform float uHitFlash;

out vec3 vLocal;
flat out int vBone;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
flat out float vLayer;
out vec3 vTint;
out float vWear;
#ifdef NATIVE_FORWARD
const bool uForward = true;
#else
uniform bool uForward;
#endif
out vec4 vCurClip;
out vec4 vPrevClip;

void main(){
  int b = int(aBone + 0.5);
  vLocal = position;
  vBone = b;
  mat4 bone = uBones[b];
  vec4 wp = bone * vec4(position, 1.0);
  vec3 n = mat3(bone) * normal;
  float weight = aBlend.y / 255.;
  if (weight > 0.) {
    int other = int(aBlend.x);
    vec4 local = vec4(position, 1.);
    wp = mix(wp, uBones[other] * local, weight);
    n = mix(n, mat3(uBones[other]) * normal, weight);
  }
  vWorldPos = wp.xyz;
  vNormal = normalize(n);
  vUv = uv;
  vLayer = aLayer;
  vTint = aTint;
  vWear = aWear;

  vec4 clip = projectionMatrix * viewMatrix * wp;
  if (!uForward) {
    vec4 previous = uPrevBones[b] * vec4(position, 1.);
    if (weight > 0.) {
      previous = mix(previous, uPrevBones[int(aBlend.x)] * vec4(position, 1.), weight);
    }
    vCurClip = clip;
    vPrevClip = uPrevViewProjection * previous;
  }

  clip.xy += uJitter.xy * clip.w;
  gl_Position = clip;
}
`;

export const CHARACTER_FRAG = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2DArray;

${GLSL_NOISE}
${GLSL_LIGHTING}

uniform sampler2DArray uAlbedoArray;
uniform sampler2DArray uSurfaceArray;
uniform sampler2DArray uMaskArray;
uniform mat4 viewMatrix;
uniform float uDetailStrength;
uniform float uHitFlash;

uniform vec4 uWound;
in vec3 vLocal;
flat in int vBone;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
flat in float vLayer;
in vec3 vTint;
in float vWear;
in vec4 vCurClip;
in vec4 vPrevClip;

layout(location = 0) out vec4 outDirect;
layout(location = 1) out vec4 outAmbient;
layout(location = 2) out vec4 outNormal;
layout(location = 3) out vec4 outVelocity;

${GLSL_SURFACE_MAPS}

void main(){
  vec3 V = normalize(uCameraPos - vWorldPos);
  float viewDist = distance(uCameraPos, vWorldPos);

  // Nylon uses the weave of gear cloth without its camouflage print.
  // Layer 11 in the world atlas is striped market canvas.
  float tile = vLayer == 11. ? 17. : vLayer;
  vec4 alb, surface;
  readSurface(tile, alb, surface);
  vec4 nrm = surfaceNormal(surface);
  vec3 orm = vec3(surface.ba, alb.a);

  vec3 albedo = alb.rgb * vTint;
  // field wear: dust settles low on the body and on upward-facing gear
  float up = clamp(vNormal.y, 0.0, 1.0);
  float dust = up * up * (0.3 + vWear * 0.5);
  albedo = mix(albedo, vec3(0.255, 0.192, 0.108), clamp(dust * 0.24, 0.0, 0.32));

  float rough = clamp(orm.g * (0.92 + vWear * 0.2), 0.06, 1.0);
  float metal = orm.b;

  vec2 clothUV = vec2(vLocal.x + vLocal.z * .71, vLocal.y - vLocal.z * .45);
  clothUV += vec2(2.41, 1.13) * float(vBone);
  if (vLayer == 25.) {
    float panel = texture(uMaskArray, vec3(vUv, 2.)).r;
    // Baked seam occlusion is deeper in the weave than on hard plates.
    albedo *= mix(1., .69 + .31 * orm.r, panel);
    // Layer in the cloth scan at the weave scale. Mips remove the fibres
    // before they alias as the operator moves away.
    vec2 weave = texture(uSurfaceArray, vec3(vUv * 16., 17.)).xy - .5;
    nrm.xy += weave * panel * .48;
    float scuff = smoothstep(.09, .32, length(nrm.xy - .5)) * (1. - panel);
    rough = mix(.52 - scuff * .18, .82, panel);
    metal = .035 + .23 * scuff;
  }
  if (vLayer == 50. || vLayer == 51. || vLayer == 52.) {
    // Cloth packs soften highlights. The canteen and torch expose harder
    // edges, with roughness variance taken from their scanned normal maps.
    float ridge = smoothstep(.04, .29, length(nrm.xy - .5));
    rough = vLayer == 50. ? max(.68, rough) : mix(rough, .34, ridge * .72);
  }
  if (vLayer == 17.) {
    // Filter subpixel pattern edges and converge to the cloth's mean
    // colour at distance. Keep the mip-filtered weave and silhouette.
    vec2 pattern = clothUV * vec2(13., 22.);
    float footprint = max(length(dFdx(pattern)), length(dFdy(pattern)));
    float detail = 1. - smoothstep(.24, .92, footprint);
    vec3 dye = vec3(.98, .94, .76);
    if (detail > 0.) {
      float mask = fbm(pattern, 4, .57);
      float w = .02 + min(.16, footprint * .32);
      vec3 printColor = mix(vec3(.46,.52,.41),vec3(1.52,1.32,1.03),smoothstep(.42-w,.42+w,mask));
      printColor *= 1. - .45 * smoothstep(.60-w,.60+w,mask);
      dye = mix(dye, printColor, detail);
    }
    albedo *= dye;
  }
  if (vBone == int(uWound.w)) {
    float d = distance(vLocal, uWound.xyz) + .065 * (vnoise(clothUV * 86.) - .5);
    float wet = 1. - smoothstep(.072, .15, d);
    albedo = mix(albedo, vec3(.135,.004,.002) * (.38 + .62 * smoothstep(.02,.08,d)), wet);
    rough = mix(rough, .24, wet);
  }

  vec3 mapN = nrm.xyz * 2.0 - 1.0;
  mapN.xy *= uDetailStrength * mix(1.0, 0.3, clamp(viewDist / 34.0, 0.0, 1.0));
  vec3 N = perturbNormal(normalize(vNormal), vUv, mapN);

  vec3 dx = dFdx(N), dy = dFdy(N);
  rough = sqrt(min(1., rough*rough + min(.08, .18*(dot(dx,dx)+dot(dy,dy)))));
  float viewDepth = 1. / gl_FragCoord.w;
  SurfaceOut s = shadeSurface(vWorldPos, N, V, albedo, rough, metal, orm.r, viewDepth, 1.0, 0.0);

  vec3 direct = s.direct;
  vec3 ambient = s.ambient;
  // The woven identification bands retain their dye under the covered
  // stalls. A grazing sky reflection separates cloth from dark shopfronts.
  if (vLayer == 11.) {
    ambient += vTint * (.038 + .09 * shIrradiance(vec3(0.,1.,0.))) * orm.r;
  }
  if (vLayer == 25. || vLayer == 17.) {
    float nap = pow(max(0., 1. - abs(dot(N, V))), 4.) * orm.r * rough;
    vec3 rim = shIrradiance(normalize(N + vec3(0.,.65,0.)));
    float skyAccess = 1. - .55 * clamp(uLocalProbe.x, 0., 1.);
    ambient += nap * (.075 + albedo * .35) * rim * skyAccess;
  }
  if (vLayer == 14. && vWear < .05) {
    // The wraparound lenses reflect a thin horizon beneath the sky.
    vec3 reflected = reflect(-V, normalize(vNormal));
    float horizon = smoothstep(-.05, .12, reflected.y);
    vec3 coat = mix(vec3(.009,.012,.013), vec3(.038,.092,.11), horizon);
    float rim = pow(1. - clamp(dot(V,normalize(vNormal)), 0., 1.), 3.);
    ambient = coat * (1. + 2. * rim) * (0.1 + shIrradiance(vec3(0.,1.,0.)));
    float enclosure = clamp(uLocalProbe.x + dot(reflected.xz, uLocalProbe.yz), 0., 1.);
    ambient *= 1. - .6 * enclosure;
    direct *= .18;
  }
  // brief bright wash when a round lands, so hits read even in shadow
  direct += albedo * uHitFlash * vec3(2.8, 0.55, 0.3);

  vec4 haze = aerialPerspective(viewDist, -V);
  direct *= 1. - haze.a;
  ambient = mix(ambient, haze.rgb, haze.a);

  if (uForward) {
    outDirect = vec4(direct + ambient, 0.);
    return;
  }
  outDirect = vec4(direct, 0.);
  outAmbient = vec4(ambient, orm.r);
  outNormal = vec4(octEncode(N), rough, 0.25);

  vec2 curNdc = vCurClip.xy / max(vCurClip.w, 1e-6);
  vec2 prevNdc = vPrevClip.xy / max(vPrevClip.w, 1e-6);
  outVelocity = vec4((curNdc - prevNdc) * 0.5, 0.0, 1.0);
}
`;

export const GLSL_CHARACTER_PACK = GLSL_PACK;
