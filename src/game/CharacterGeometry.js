import * as THREE from 'three';
import { LAYER } from '../world/MaterialLibrary.js';
import { GeometryBuilder } from '../world/GeometryBuilder.js';

/**
 * Procedural soldier. Built in bone-local frames where +Y always points from
 * the joint toward its child, so the same geometry works whether the pose comes
 * from the animation rig or from the ragdoll solver.
 *
 * The silhouette is layered the way real kit is: base uniform, then plate
 * carrier and pouches, then helmet, straps and slung gear on top. That
 * layering is what makes a character read as a soldier at 60 metres.
 */

export const BONE = {
  PELVIS: 0, CHEST: 1, HEAD: 2,
  UPPERARM_L: 3, FOREARM_L: 4, HAND_L: 5,
  UPPERARM_R: 6, FOREARM_R: 7, HAND_R: 8,
  THIGH_L: 9, SHIN_L: 10, FOOT_L: 11,
  THIGH_R: 12, SHIN_R: 13, FOOT_R: 14,
  WEAPON: 15
};
export const BONE_COUNT = 16;

export const BONE_LENGTH = {
  [BONE.PELVIS]: 0.36,
  [BONE.CHEST]: 0.20,
  [BONE.HEAD]: 0.16,
  [BONE.UPPERARM_L]: 0.28, [BONE.FOREARM_L]: 0.26, [BONE.HAND_L]: 0.10,
  [BONE.UPPERARM_R]: 0.28, [BONE.FOREARM_R]: 0.26, [BONE.HAND_R]: 0.10,
  [BONE.THIGH_L]: 0.42, [BONE.SHIN_L]: 0.42, [BONE.FOOT_L]: 0.10,
  [BONE.THIGH_R]: 0.42, [BONE.SHIN_R]: 0.42, [BONE.FOOT_R]: 0.10
};

/**
 * Kit colours, chosen for how far apart they are rather than for realism.
 *
 * The albedo texture is multiplied by these, so a palette whose entries sit
 * within a tenth of each other — which team B's did — comes out of the shader
 * as one crushed value and the soldier reads as a grey mannequin however much
 * geometry is layered onto it. Every set now spans roughly 4:1 in value from
 * uniform to carrier, so the vest separates from the sleeves in sunlight and in
 * shade, and carries one saturated accent that survives out to thirty metres,
 * which is the only part of a soldier that still reads at that range.
 */
export const TEAM_PALETTES = {
  A: {
    uniform: [0.62, 0.57, 0.42],   // sun-bleached tan
    carrier: [0.24, 0.24, 0.20],   // dark olive plate carrier
    helmet: [0.44, 0.42, 0.34],
    accent: [0.24, 0.46, 0.70],    // team blue
    gloves: [0.18, 0.17, 0.15],
    skin: [0.70, 0.51, 0.38]
  },
  B: {
    // Warm olive against cold near-black. Under a midday sun a purely
    // value-based split washes out — the exposure lifts the vest until it sits
    // a shade off the sleeves — but a hue split survives it, so the carrier
    // reads as armour over cloth rather than as a slightly darker rectangle.
    uniform: [0.40, 0.37, 0.29],   // olive drab field uniform
    carrier: [0.13, 0.13, 0.16],   // near-black, cool
    helmet: [0.21, 0.22, 0.25],
    accent: [0.68, 0.14, 0.10],    // team red
    gloves: [0.10, 0.10, 0.11],
    skin: [0.60, 0.42, 0.32]
  }
};

const CLOTH = LAYER.GEAR_CLOTH;
const POLY = LAYER.POLYMER;
const METAL = LAYER.GUNMETAL;
const NYLON = LAYER.FABRIC;

/** Vertical capsule-ish limb segment in bone space (origin at the joint). */
function limb(b, length, rTop, rBottom, opts, segments = 8) {
  b.addCylinder(0, 0, 0, rTop, rBottom, length, segments, { ...opts, caps: false });
  b.addBlob(0, 0, 0, rTop * 1.06, rTop * 0.9, rTop * 1.06, segments, 4, opts);
  b.addBlob(0, length, 0, rBottom * 1.04, rBottom * 0.85, rBottom * 1.04, segments, 4, opts);
}

function pouch(b, x, y, z, w, h, d, opts) {
  b.addBox(x, y, z, w, h, d, opts);
  b.addBox(x, y + h * 0.5, z, w * 0.94, h * 0.16, d * 1.08, { ...opts, tint: mul(opts.tint, 0.86) });
  b.addBox(x, y - h * 0.42, z - d * 0.5, w * 0.3, h * 0.2, 0.006, { ...opts, tint: mul(opts.tint, 0.7) });
}

function mul(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }

export function buildSoldier(team = 'A', variant = 0, rng) {
  const pal = TEAM_PALETTES[team] || TEAM_PALETTES.A;
  const jitter = (v, amt) => v.map((c) => c * (1 + (rng.next() - 0.5) * amt));
  const uniform = { layer: CLOTH, tint: jitter(pal.uniform, 0.14), wear: 0.7, uvScale: 5.5 };
  const carrier = { layer: NYLON, tint: jitter(pal.carrier, 0.10), wear: 0.65, uvScale: 6.5 };
  const helmetMat = { layer: POLY, tint: jitter(pal.helmet, 0.08), wear: 0.55, uvScale: 7 };
  const glove = { layer: POLY, tint: pal.gloves, wear: 0.6, uvScale: 12 };
  const boot = { layer: POLY, tint: [0.15, 0.13, 0.12], wear: 0.75, uvScale: 8 };
  const skin = { layer: CLOTH, tint: pal.skin, wear: 0.25, uvScale: 14 };
  const accent = { layer: NYLON, tint: pal.accent, wear: 0.6, uvScale: 9 };
  const gun = { layer: METAL, tint: [0.22, 0.24, 0.26], wear: 0.6, uvScale: 9 };
  // Team marking. Big, flat and unshaded by detail — this is the part that has
  // to survive being four pixels tall, so it gets no wear and no fine uv.
  const mark = { layer: NYLON, tint: pal.accent, wear: 0.15, uvScale: 3 };

  const b = new GeometryBuilder(null, `soldier-${team}`);

  // ------------------------------------------------------------ pelvis/torso
  b.setBone(BONE.PELVIS);
  b.addBox(0, 0.055, 0, 0.30, 0.17, 0.20, uniform);
  b.addBlob(0, 0.21, -0.005, 0.17, 0.205, 0.112, 16, 9, uniform);
  for (let i = 0; i < 4; i++) {
    b.addBox(0, 0.19 + i * 0.041, 0, 0.316, 0.026, 0.224, carrier);
  }
  // belt with kit
  b.addBox(0, 0.055, 0, 0.315, 0.048, 0.212, { ...carrier, tint: mul(carrier.tint, 0.8) });
  b.addBox(0, 0.055, -0.108, 0.070, 0.040, 0.014, { ...carrier, tint: [0.6, 0.58, 0.5] });
  // drop holster on the right thigh line
  b.addBox(0.135, 0.005, 0.03, 0.055, 0.13, 0.075, { ...carrier, tint: mul(carrier.tint, 0.9) });
  b.addBox(0.135, 0.062, 0.03, 0.048, 0.03, 0.062, { ...glove });
  // dump pouch on the left
  b.addBox(-0.148, 0.030, 0.020, 0.045, 0.11, 0.09, accent);

  b.setBone(BONE.CHEST);
  // ribcage / shoulders
  b.addBox(0, 0.075, -0.008, 0.34, 0.19, 0.21, uniform);
  b.addBox(0, 0.165, -0.010, 0.375, 0.09, 0.205, uniform);
  // plate carrier front and back with a defined shoulder yoke
  b.addBox(0, 0.085, -0.108, 0.285, 0.235, 0.036, carrier);
  b.addBox(0, 0.085, 0.104, 0.285, 0.235, 0.034, carrier);
  b.addBox(0.152, 0.085, 0, 0.030, 0.20, 0.20, { ...carrier, tint: mul(carrier.tint, 0.92) });
  b.addBox(-0.152, 0.085, 0, 0.030, 0.20, 0.20, { ...carrier, tint: mul(carrier.tint, 0.92) });
  b.addBox(0.098, 0.185, -0.010, 0.075, 0.045, 0.215, carrier);
  b.addBox(-0.098, 0.185, -0.010, 0.075, 0.045, 0.215, carrier);
  // magazine pouches across the chest
  for (let i = 0; i < 3; i++) {
    pouch(b, -0.088 + i * 0.088, 0.048, -0.140, 0.078, 0.115, 0.050, {
      ...carrier, tint: mul(carrier.tint, 0.95 + i * 0.02)
    });
  }
  // admin pouch, radio, IFAK
  pouch(b, 0.108, 0.150, -0.128, 0.070, 0.070, 0.042, accent);
  b.addBox(-0.118, 0.150, 0.106, 0.060, 0.100, 0.048, { ...carrier, tint: [0.16, 0.16, 0.17] });
  // Radio whip. Long enough to break the head-and-shoulders rectangle, which
  // is most of what tells a soldier from a post at a distance.
  b.addCylinder(-0.118, 0.198, 0.106, 0.005, 0.004, 0.30, 6, { ...gun, tint: [0.12, 0.12, 0.12], caps: false });
  pouch(b, 0.120, 0.020, 0.104, 0.060, 0.075, 0.048, carrier);
  // hydration bladder
  b.addBox(0, 0.130, 0.132, 0.190, 0.180, 0.060, { ...carrier, tint: mul(carrier.tint, 0.85) });
  // shoulder straps and buckles
  b.addBox(0.075, 0.190, -0.100, 0.045, 0.040, 0.030, { ...accent, tint: mul(accent.tint, 0.8) });
  b.addBox(-0.075, 0.190, -0.100, 0.045, 0.040, 0.030, { ...accent, tint: mul(accent.tint, 0.8) });
  // Team panel across the top of the carrier, front and back. A soldier at
  // thirty metres is a dozen pixels of torso; this is what colours them.
  b.addBox(0, 0.176, -0.122, 0.150, 0.052, 0.014, mark);
  b.addBox(0, 0.176, 0.118, 0.150, 0.052, 0.014, mark);

  b.setBone(BONE.HEAD);
  // neck, then head, then helmet shell over it
  b.addCylinder(0, -0.02, 0.005, 0.052, 0.055, 0.07, 8, { ...skin, caps: false });
  b.addBlob(0, 0.085, 0.004, 0.087, 0.105, 0.098, 12, 8, skin);
  // Balaclava, wraparound lenses, ear protection and a raised helmet brim.
  const mask = { ...carrier, tint: variant === 1 ? [0.4, 0.33, 0.25] : [0.115, 0.11, 0.1] };
  const lens = { ...gun, tint: [0.14, 0.23, 0.27], wear: 0.1 };
  b.addBlob(0, 0.042, -0.037, 0.083, 0.077, 0.081, 14, 8, mask);
  b.addBlob(0, 0.067, -0.098, 0.022, 0.027, 0.026, 10, 5, mask);
  b.addBlob(0, 0.155, 0.005, 0.112, 0.087, 0.12, 18, 10, helmetMat);
  b.addBlob(0, 0.134, -0.027, 0.11, 0.018, 0.116, 16, 6, helmetMat);
  b.addBox(0, 0.164, -0.112, 0.047, 0.046, 0.021, glove);
  b.addBox(0, 0.17, -0.126, 0.026, 0.028, 0.013, gun);
  b.addBox(0, 0.11, 0.112, 0.09, 0.052, 0.034, mask);
  for (const side of [-1, 1]) {
    b.addBlob(side * 0.041, 0.098, -0.086, 0.051, 0.032, 0.032, 12, 6, glove);
    b.addBlob(side * 0.041, 0.098, -0.093, 0.044, 0.024, 0.031, 14, 7, lens);
    b.addBlob(side * 0.099, 0.075, 0.006, 0.026, 0.056, 0.041, 12, 6, glove);
    b.addBox(side * 0.106, 0.13, 0.006, 0.016, 0.031, 0.105, carrier);
    b.addBox(side * 0.117, 0.074, 0.01, 0.016, 0.059, 0.047, helmetMat);
  }
  if (variant !== 0) {
    b.addCylinderBetween(new THREE.Vector3(-0.12, 0.07, 0), new THREE.Vector3(-0.053, 0.038, -0.135),
      0.004, 0.005, 6, gun);
    b.addBlob(-0.043, 0.038, -0.135, 0.023, 0.011, 0.012, 8, 5, glove);
  }

  // ------------------------------------------------------------------- arms
  for (const side of [-1, 1]) {
    const ua = side < 0 ? BONE.UPPERARM_L : BONE.UPPERARM_R;
    const fa = side < 0 ? BONE.FOREARM_L : BONE.FOREARM_R;
    const hd = side < 0 ? BONE.HAND_L : BONE.HAND_R;

    b.setBone(ua);
    limb(b, BONE_LENGTH[ua], 0.073, 0.056, uniform, 12);
    b.addBlob(0, 0.01, 0, 0.075, 0.070, 0.075, 10, 6, { ...carrier, tint: mul(carrier.tint, 0.95) });
    b.addBox(side * 0.055, 0.06, 0, 0.014, 0.055, 0.055, { ...accent, tint: mul(accent.tint, 0.75) });

    b.setBone(fa);
    limb(b, BONE_LENGTH[fa], 0.062, 0.043, uniform, 12);
    // rolled cuff and elbow pad
    b.addBlob(0, 0.005, 0, 0.058, 0.050, 0.058, 9, 5, { ...glove, tint: mul(glove.tint, 1.4) });
    b.addBox(0, BONE_LENGTH[fa] - 0.02, 0, 0.092, 0.032, 0.092, { ...uniform, tint: mul(uniform.tint, 0.9) });

    b.setBone(hd);
    b.addBlob(0, 0.032, 0, 0.04, 0.054, 0.035, 10, 6, glove);
    for (let i = 0; i < 4; i++) {
      b.addBlob(0.011, 0.01 + i * 0.019, -0.017, 0.038, 0.011, 0.022, 8, 4, glove);
    }
    b.addBox(0, 0.070, -0.006, 0.052, 0.030, 0.042, glove);
    b.addBox(0, 0.030, -0.026, 0.050, 0.055, 0.010, { ...glove, tint: mul(glove.tint, 0.7) });
  }

  // ------------------------------------------------------------------- legs
  for (const side of [-1, 1]) {
    const th = side < 0 ? BONE.THIGH_L : BONE.THIGH_R;
    const sh = side < 0 ? BONE.SHIN_L : BONE.SHIN_R;
    const ft = side < 0 ? BONE.FOOT_L : BONE.FOOT_R;

    b.setBone(th);
    limb(b, BONE_LENGTH[th], 0.099, 0.079, uniform, 12);
    b.addCylinder(0, 0.158, 0, 0.09, 0.087, 0.036, 12, carrier);
    // thigh cargo pocket
    b.addBox(side * 0.087, 0.19, 0.008, 0.047, 0.145, 0.123, { ...uniform, tint: mul(uniform.tint, 0.82) });
    b.addBox(side * 0.091, 0.239, 0.008, 0.051, 0.036, 0.13, carrier);

    b.setBone(sh);
    limb(b, BONE_LENGTH[sh], 0.073, 0.054, uniform, 12);
    // knee pad over the top of the shin
    b.addBox(0, 0.030, -0.052, 0.105, 0.115, 0.030, { ...glove, tint: [0.18, 0.17, 0.16] });
    b.addBlob(0, 0.012, -0.032, 0.072, 0.062, 0.062, 10, 6, { ...glove, tint: [0.20, 0.19, 0.18] });
    // blousing at the boot top
    b.addBox(0, BONE_LENGTH[sh] - 0.045, 0, 0.115, 0.075, 0.115, {
      ...uniform, tint: mul(uniform.tint, 0.95)
    });

    b.setBone(ft);
    b.addBlob(0, 0.027, -0.055, 0.064, 0.059, 0.117, 12, 7, boot);
    b.addBlob(0, 0.073, 0.01, 0.055, 0.071, 0.073, 12, 6, boot);
    b.addBox(0, -0.021, -0.062, 0.108, 0.030, 0.198, { ...boot, tint: [0.10, 0.09, 0.08] });

    for (let i = 0; i < 4; i++) {
      b.addBox(0, 0.093 - i * 0.006, -0.055 - i * 0.017, 0.065, 0.005, 0.008, { ...boot, tint: [0.30, 0.28, 0.25] });
    }
  }

  // ------------------------------------------------------- carried carbine
  b.setBone(BONE.WEAPON);
  buildThirdPersonCarbine(b, gun, variant);

  return b.build();
}

/**
 * Lower-detail carbine for third-person characters: the same silhouette as the
 * viewmodel — handguard, optic, magazine, collapsible stock — at a fraction of
 * the triangles, because at ten metres nobody counts the rail slots.
 */
function buildThirdPersonCarbine(b, gun, variant) {
  const poly = { layer: LAYER.POLYMER, tint: [0.32, 0.34, 0.31], wear: 0.55, uvScale: 10 };
  const sniper = variant === 3;
  const tube = (y, start, end, r, mat) => b.addCylinderBetween(
    new THREE.Vector3(0, y, start), new THREE.Vector3(0, y, end), r, r, 10, mat);
  b.addBox(0, 0, -0.09, 0.046, 0.068, 0.22, gun);
  b.addBox(0, -0.026, 0.105, 0.042, 0.076, 0.18, poly);
  b.addBox(0, -0.06, -0.052, 0.033, 0.09, 0.044, poly);
  b.addBox(0, -0.086, -0.146, 0.035, 0.148, 0.063, gun);
  tube(0, -0.18, -0.38, 0.032, poly);
  tube(0, -0.38, sniper ? -0.71 : -0.47, 0.011, gun);
  b.addBox(0, 0.043, -0.119, 0.031, 0.024, 0.21, gun);
  tube(0.075, 0, sniper ? -0.28 : -0.098, 0.027, gun);
  if (sniper) {
    tube(0.075, -0.22, -0.28, 0.039, poly);
    tube(0, -0.57, -0.72, 0.022, poly);
  }
}
