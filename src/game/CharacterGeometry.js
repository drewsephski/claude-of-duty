import { addModel, finishOperator } from '../assets/FieldModels.js';
import * as THREE from 'three';
import { LAYER } from '../world/MaterialLibrary.js';
import { GeometryBuilder } from '../world/GeometryBuilder.js';

/**
 * Rigid kit fits the skinned body in bone-local frames. +Y points from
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
  WEAPON: 15, MAGAZINE: 16
};
export const BONE_COUNT = 17;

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
    uniform: [.58, .76, 1.02],    // cool blue-grey
    carrier: [0.24, 0.24, 0.20],   // dark olive plate carrier
    helmet: [0.44, 0.42, 0.34],
    accent: [0.24, 0.46, 0.70],    // team blue
    gloves: [0.18, 0.17, 0.15]
  },
  B: {
    // Warm olive against cold near-black. Under a midday sun a purely
    // value-based split washes out — the exposure lifts the vest until it sits
    // a shade off the sleeves — but a hue split survives it, so the carrier
    // reads as armour over cloth rather than as a slightly darker rectangle.
    uniform: [.85, .89, .78],      // olive drab field uniform
    carrier: [0.13, 0.13, 0.16],   // near-black, cool
    helmet: [0.21, 0.22, 0.25],
    accent: [0.68, 0.14, 0.10],    // team red
    gloves: [0.10, 0.10, 0.11]
  }
};

const CLOTH = LAYER.GEAR_CLOTH;
const POLY = LAYER.POLYMER;
const METAL = LAYER.GUNMETAL;
const NYLON = LAYER.FABRIC;

function pouch(b, x, y, z, w, h, d, opts) {
  const dir = Math.sign(z);
  const edge = { ...opts, tint: mul(opts.tint, 1.35) };
  b.addBox(x, y, z, w, h, d, opts);
  b.addBox(x, y + h * 0.38, z, w * 1.03, h * 0.31, d * 1.12, edge);
  b.addBox(x, y, z + dir * d * 0.54, w * 0.26, h * 0.80, 0.008, edge);
  b.addBox(x, y - h * 0.22, z + dir * d * 0.61, w * 0.38, 0.016, 0.009, {
    ...opts, layer: POLY, tint: [0.14, 0.15, 0.13]
  });
}

function mul(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }

// The distance mesh uses the same parts, joint weights and materials. It
// drops small fittings and samples fewer rings on curved surfaces.
class DistantSoldier extends GeometryBuilder {
  addProfile(x, y, z, sections, segments, opts) {
    const rings = sections.filter((_, i) => i % 2 === 0 || i === sections.length - 1);
    return super.addProfile(x, y, z, rings, 7, opts);
  }

  addBlob(x, y, z, rx, ry, rz, segments, rings, opts) {
    if (Math.max(rx, ry, rz) < .04) return this;
    return super.addBlob(x, y, z, rx, ry, rz, 6, 4, opts);
  }

  addCylinder(x, y, z, r1, r2, height, segments, opts) {
    return super.addCylinder(x, y, z, r1, r2, height, 6, opts);
  }

  addBox(x, y, z, w, h, d, opts) {
    if (Math.min(w, h, d) < .012 || Math.max(w, h, d) < .04) return this;
    return super.addBox(x, y, z, w, h, d, opts);
  }
}

export function buildSoldier(team = 'A', variant = 0, rng, distant = false) {
  const pal = TEAM_PALETTES[team] || TEAM_PALETTES.A;
  const jitter = (v, amt) => v.map((c) => c * (1 + (rng.next() - 0.5) * amt));
  const suit = jitter(pal.uniform, .12);
  const carrier = { layer: NYLON, tint: jitter(mul(pal.carrier, variant === 1 ? 1.15 : 1.0), 0.10), wear: 0.65, uvScale: 6.5 };
  const helmetMat = { layer: POLY, tint: jitter(pal.helmet, 0.08), wear: 0.55, uvScale: 7 };
  const glove = { layer: POLY, tint: pal.gloves, wear: 0.6, uvScale: 12 };
  const accent = { layer: NYLON, tint: pal.accent, wear: 0.6, uvScale: 9 };
  const gun = { layer: METAL, tint: [0.22, 0.24, 0.26], wear: 0.6, uvScale: 9 };
  // Team marking. Big, flat and unshaded by detail — this is the part that has
  // to survive being four pixels tall, so it gets no wear and no fine uv.
  const mark = { layer: NYLON, tint: pal.accent, wear: 0.15, uvScale: 3 };

  const Builder = distant ? DistantSoldier : GeometryBuilder;
  const b = new Builder(null, `soldier-${team}`);

  const webbing = { ...carrier, tint: mul(carrier.tint, 1.6) };
  const rubber = { ...glove, tint: [0.16, 0.16, 0.15] };
  const hardware = { ...gun, tint: [0.53, 0.52, 0.46] };
  b.setBone(BONE.PELVIS);
  b.addProfile(0, 0, 0, [[.02,.166,.112],[.028,.179,.119],[.078,.176,.119],[.083,.161,.11]], 18, carrier);
  b.addBox(0, .055, -.12, .072, .045, .018, rubber);
  b.addBox(0, .055, -.13, .045, .024, .004, hardware);
  for (const side of [-1, 1]) {
    pouch(b, side * .131, .046, .075, .084, .12, .086, carrier);
    b.addBox(side * .076, .053, -.108, .035, .063, .019, webbing);
  }
  b.addProfile(0, 0, 0, [
    [.165,.144,.094], [.18,.177,.126], [.35,.189,.129], [.385,.17,.11]
  ], 16, carrier);
  for (let i = 0; i < 3; i++) {
    pouch(b, (i - 1) * .081, .274, -.135, .075, .148, .061, webbing);
    b.addBox((i - 1) * .081, .35, -.137, .063, .023, .035, rubber);
  }

  b.setBone(BONE.CHEST);
  // Front and back plates with a narrower cut at the collar.
  for (const side of [-1, 1]) {
    b.addProfile(0, 0, side * .106, [
      [-.06,.144,.027], [-.038,.167,.043], [.096,.161,.047],
      [.176,.108,.036], [.184,.10,.027]
    ], 16, carrier);
    for (let row = 0; row < 3; row++) {
      b.addBox(0, -.015 + row * .033, side * .153, .257, .018, .009, webbing);
      for (let k = -3; k <= 3; k++) {
        b.addBox(k * .036, -.015 + row * .033, side * .158, .004, .019, .003, carrier);
      }
    }
    b.addBox(0, .118, side * .149, .136, .051, .012, rubber);
    b.addBox(0, .118, side * .156, .115, .033, .005, mark);
    b.addBox(side * .11, .172, -.018, .052, .044, .218, webbing);
    b.addBox(side * .11, .126, -.123, .05, .094, .036, webbing);
    b.addBox(side * .11, .115, -.143, .055, .033, .018, rubber);
    b.addBox(side * .11, .115, -.154, .036, .014, .006, hardware);
  }
  b.addProfile(.005, .018, .165, [
    [-.122,.078,.041], [-.104,.107,.065], [.074,.11,.064],
    [.114,.095,.052], [.128,.045,.024], [.132,0,0]
  ], 12, carrier);
  for (const x of [-.063, .063]) {
    b.addBox(x, .017, .216, .019, .203, .014, webbing);
    b.addBox(x, .058, .225, .027, .031, .013, rubber);
  }
  pouch(b, -.119, .071, .13, .066, .16, .064, rubber);
  b.addCylinder(-.119, .142, .13, .005, .003, .295, 6, gun);
  b.addCylinder(-.119, .142, .13, .012, .009, .059, 8, rubber);

  b.setBone(BONE.HEAD);
  buildHelmet(b, variant, helmetMat, carrier, rubber, gun, hardware);

  // Team bands stay rigid against the shoulder guards.
  for (const side of [-1, 1]) {
    b.setBone(side < 0 ? BONE.UPPERARM_L : BONE.UPPERARM_R);
    b.addCylinder(0, .103, 0, .082, .078, .043, 12, accent);
    b.addBox(-side * .081, .124, 0, .007, .045, .064, mark);
  }

  // ------------------------------------------------------- carried carbine
  b.setBone(BONE.WEAPON);
  buildThirdPersonCarbine(b, gun, variant, distant);

  return finishOperator(b, distant, LAYER.SUIT, suit);
}

/**
 * Lower-detail carbine for third-person characters: the same silhouette as the
 * viewmodel — handguard, optic, magazine, collapsible stock — at a fraction of
 * the triangles, because at ten metres nobody counts the rail slots.
 */
function buildThirdPersonCarbine(b, gun, variant, distant) {
  const poly = { layer: LAYER.POLYMER, tint: [0.32, 0.34, 0.31], wear: 0.55, uvScale: 10 };
  const sniper = variant === 3;
  const tube = (y, start, end, r, mat) => b.addCylinderBetween(
    new THREE.Vector3(0, y, start), new THREE.Vector3(0, y, end), r, r, 10, mat);
  const steel = { ...gun, tint: [.72, .71, .65], wear: .29 };
  const layer = distant ? LAYER.PATROL : LAYER.CARBINE;
  const origin = [0, 0, -.14];
  addModel(b, distant ? 'patrolFar' : 'patrol', layer, origin, [1, 1, 1], 0);
  b.setBone(BONE.MAGAZINE);
  addModel(b, distant ? 'patrolMagFar' : 'patrolMag', layer, origin, [1, .68, 1], 0);
  b.setBone(BONE.WEAPON);
  b.addBox(0, 0.043, -0.119, 0.031, 0.024, 0.21, gun);
  tube(0.075, 0, sniper ? -0.28 : -0.098, 0.027, gun);
  tube(.075, -.006, .002, .031, poly);
  tube(.075, .002, .003, .022, { ...gun, wear: .01 });
  tube(.075, -.086, -.099, .031, poly);
  b.addCylinder(0, .093, -.052, .014, .014, .022, 10, steel);
  if (sniper) {
    tube(0.075, -0.22, -0.28, 0.039, poly);
    tube(0, -0.57, -0.72, 0.022, poly);
  }
}

function buildHelmet(b, variant, shell, fabric, rubber, metal, hardware) {
  const mask = { ...fabric, tint: variant === 1 ? [.36, .31, .24] : [.12, .12, .13] };
  const lens = { ...metal, tint: [.055, .115, .145], wear: .01 };
  // Hood, chin, nose bridge, brow. The front gathers beneath the goggles.
  b.addProfile(0, 0, 0, [
    [-.053,.072,.069], [-.025,.081,.076,-.01], [.007,.068,.084,-.017],
    [.03,.074,.095,-.019], [.047,.079,.093,-.018,.7], [.065,.081,.101,-.019],
    [.094,.085,.10,-.005], [.16,.083,.087]
  ], 18, mask);
  b.addBlob(0, .069, -.107, .019, .03, .022, 10, 6, mask);
  b.addProfile(0, 0, 0, [
    [.105,.092,.104,.005], [.126,.111,.127,-.003], [.154,.11,.121],
    [.183,.102,.11], [.213,.078,.085], [.231,.045,.052], [.236,0,0]
  ], 20, shell);
  // Fabric cover, rim and elastic retention band follow the shell.
  const cover = { ...shell, layer: CLOTH, tint: mul(shell.tint, 1.43) };
  b.addProfile(0, 0, 0, [
    [.137,.112,.129,-.003], [.155,.112,.123], [.184,.104,.112],
    [.214,.08,.087], [.233,.046,.054], [.238,0,0]
  ], 20, cover);
  b.addProfile(0, 0, 0, [
    [.118,.11,.125,-.004], [.128,.114,.13,-.003], [.138,.114,.13,-.003]
  ], 20, rubber);
  b.addProfile(0, 0, 0, [[.152,.114,.125], [.161,.114,.124]], 20, fabric);
  b.addBox(0, .16, -.121, .044, .055, .018, rubber);
  b.addBox(0, .16, -.132, .028, .031, .009, hardware);
  b.addBox(0, .16, -.137, .018, .021, .005, metal);
  b.addBox(0, .11, .111, .09, .05, .034, mask);
  for (const side of [-1, 1]) {
    b.pushTransform(new THREE.Matrix4().makeRotationY(-side * .36).setPosition(side * .042, .094, -.096));
    b.addBlob(0, 0, 0, .055, .037, .024, 16, 8, rubber);
    b.addProfile(0, 0, -.013, [
      [-.024,.025,.006], [-.018,.043,.013], [.012,.048,.015], [.022,.042,.008]
    ], 14, lens);
    b.popTransform();
    b.addBlob(side * .098, .071, .004, .027, .055, .041, 14, 8, rubber);
    b.addBox(side * .106, .135, .006, .016, .028, .105, fabric);
    b.addBlob(side * .115, .071, .004, .015, .044, .034, 12, 6, shell);
    b.addCylinderBetween(new THREE.Vector3(side * .111, .13, .032),
      new THREE.Vector3(side * .13, .081, .007), .004, .004, 6, hardware);
    b.addBox(side * .127, .071, .004, .009, .026, .029, fabric);
    b.addBox(side * .036, .172, -.119, .019, .012, .007, metal);
    for (let i = 0; i < 4; i++) {
      b.addBox(side * .115, .136, -.026 + i * .02, .005, .013, .011, metal);
    }
  }
  if (variant !== 0) {
    b.addCylinderBetween(new THREE.Vector3(-.12,.069,0), new THREE.Vector3(-.05,.031,-.132), .004,.004,6,metal);
    b.addBlob(-.041, .031, -.132, .021, .011, .011, 9, 5, rubber);
  }
}
