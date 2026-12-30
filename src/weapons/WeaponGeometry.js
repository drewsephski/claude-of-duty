import { addModel } from '../assets/FieldModels.js';
import * as THREE from 'three';
import { LAYER } from '../world/MaterialLibrary.js';

/**
 * Imported receivers, optics, gloves and sleeves.
 *
 * Authored in weapon-local metres: the bore runs along -Z at y = 0, +X is the
 * ejection-port side, the origin sits at the front of the magazine well. Every
 * part is real-scale, which is what makes the optic height-over-bore, the
 * ejection arc and the hand placement land where the eye expects them.
 */

const GUNMETAL = [0.40, 0.42, 0.47];
const BLACK_POLY = [0.21, 0.21, 0.23];

/** A shade of one of the palette entries, so parts stay relative to it. */
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// --- geometry landmarks other systems need
export const WEAPON_ANCHORS = {
  muzzle: new THREE.Vector3(0, 0, -0.452),
  ejectionPort: new THREE.Vector3(0.026, 0.020, 0.012),
  sightWindow: new THREE.Vector3(0, 0.0855, -0.055),
  sightAxisOffsetY: 0.0855
};

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
let _vFlip = 0;
/** Scratch vector pair, so the cylinder helpers read as plain coordinates. */
function V(x, y, z) {
  const out = (_vFlip++ & 1) ? _v2 : _v;
  return out.set(x, y, z);
}

function m(pos, rot, scale) {
  const mat = new THREE.Matrix4();
  mat.compose(
    pos || _zero,
    rot ? _q.setFromEuler(rot) : _qi,
    scale || _one
  );
  return mat;
}

/** Slightly bevelled box: the highlight roll-off is what sells machined metal. */
function bevelBox(b, cx, cy, cz, sx, sy, sz, opts) {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  const cut = Math.min(sx, sy) * (opts.bevel ?? .18);
  const profile = [[x-cut,y],[-x+cut,y],[-x,y-cut],[-x,cut-y],
    [cut-x,-y],[x-cut,-y],[x,cut-y],[x,y-cut]];
  const ring = (depth) => profile.map(([u,v]) => new THREE.Vector3(cx+u,cy+v,cz+depth));
  const front = ring(-z), back = ring(z);
  for (let i = 0; i < 8; i++) {
    const j = (i+1) % 8;
    b.addQuad(front[i], front[j], back[j], back[i], opts);
  }
  for (const i of [1, 3, 5]) {
    b.addQuad(back[0], back[i], back[i+1], back[i+2], opts);
    b.addQuad(front[0], front[i+2], front[i+1], front[i], opts);
  }
}

// A turned housing with a clear optical path. A section is a closed
// sequence of [depth, radius] pairs, clockwise in the radius/depth plane.
function lensBarrel(b, section, opts) {
  const ring = (a) => section.map(([z,r]) =>
    new THREE.Vector3(Math.cos(a)*r, WEAPON_ANCHORS.sightAxisOffsetY + Math.sin(a)*r, z));
  let prev = ring(0);
  for (let i = 1; i <= 32; i++) {
    const next = ring(i * Math.PI / 16);
    for (let j = 0; j < section.length; j++) {
      const k = (j+1) % section.length;
      b.addQuad(prev[j], next[j], next[k], prev[k], opts);
    }
    prev = next;
  }
}

/**
 * Gloved hands and sleeves. Built as tapered boxes and blobs rather than a
 * skinned mesh: at viewmodel distance the silhouette and the material do all
 * the work. The support hand has its own buffer for magazine changes.
 */
export function buildHands(b, id, support) {
  const glove = { layer: LAYER.GEAR_CLOTH, tint: [.23, .31, .26], wear: 0.7, uvScale: .22 };
  const gloveHard = { layer: LAYER.POLYMER, tint: [.16, .19, .17], wear: 0.6, uvScale: .35 };
  const sleeve = { layer: LAYER.GEAR_CLOTH, tint: [.48, .62, .48], wear: 0.75, uvScale: 3 };

  // ---------------- right hand on the pistol grip
  b.pushTransform(m(
    new THREE.Vector3(0.005, -0.075, 0.102),
    new THREE.Euler(-0.32, 0.06, 0.0)
  ));
  b.addBlob(0, -0.004, 0.005, 0.031, 0.052, 0.033, 14, 9, glove);
  // palm wrapped round the grip
  b.addBlob(.002, .02, -.003, .029, .026, .033, 12, 8, glove);
  // knuckle pad
  b.addBox(0.0, 0.014, -0.029, 0.044, 0.048, 0.008, gloveHard);
  // The index extends to the trigger. The remaining fingers wrap the grip.
  for (let i = 0; i < 4; i++) {
    const y = 0.029 - i * 0.020;
    const z = i === 0 ? -0.049 : -0.028;
    b.addBlob(0.018, y, z * 0.6, 0.014, 0.011, -z * 0.72, 10, 6, glove);
    b.addBlob(0, y, z, 0.025, 0.011, 0.012, 12, 8, glove);
    b.addBlob(-0.019, y, z + 0.007, 0.011, 0.010, 0.016, 10, 6, glove);
    b.addBlob(-0.008, y, z - 0.008, 0.010, 0.008, 0.005, 10, 6, gloveHard);
  }
  // Thumb and the reinforced web along the left side of the grip.
  b.addBlob(-0.022, 0.015, 0, 0.013, 0.022, 0.029, 12, 8, glove);
  b.addBlob(-0.024, 0.026, -0.028, 0.011, 0.012, 0.027, 12, 8, glove);
  b.addBlob(-0.034, 0.026, -0.028, 0.004, 0.008, 0.016, 10, 6, gloveHard);
  // Wrist, cuff, then the forearm dropping out of the bottom of the frame.
  // The pitch is steep on purpose: a forearm aimed at the lens presents one
  // flat facet filling a quarter of the screen.
  b.pushTransform(m(new THREE.Vector3(0.012, -0.040, 0.050), new THREE.Euler(0.62, 0.16, 0)));
  cuff(b, glove, gloveHard);
  taperedLimb(b, 0.070, 0.062, 0.155, sleeve);
  b.popTransform();
  b.popTransform();

  // ---------------- left hand supporting the handguard
  b = support;
  b.pushTransform(m(
    id === 'pistol' ? new THREE.Vector3(-0.029, -0.069, 0.054)
      : new THREE.Vector3(0.002, -0.026, id === 'smg' ? -0.164 : id === 'shotgun' ? -0.27 : -0.222),
    new THREE.Euler(0.26, -0.06, 0.10)
  ));
  b.addBlob(0, -0.014, 0.004, 0.034, 0.042, 0.051, 14, 9, glove);
  b.addBlob(0, .014, .005, .028, .024, .047, 14, 8, glove);
  b.addBox(0, 0.006, -0.040, 0.046, 0.046, 0.010, gloveHard);
  // fingers over the top of the handguard, thumb underneath
  for (let i = 0; i < 4; i++) {
    const z = -0.026 + i * 0.0205;
    b.pushTransform(m(new THREE.Vector3(0.004, 0.030, z), new THREE.Euler(0, 0, -1.15)));
    b.addBlob(0, -0.020, 0, 0.011, 0.031, 0.011, 10, 6, glove);
    b.addBlob(0.005, -0.006, 0, 0.009, 0.014, 0.010, 8, 4, gloveHard);
    b.addBlob(0.004, -0.042, 0, 0.011, 0.013, 0.010, 10, 6, glove);
    b.popTransform();
  }
  b.pushTransform(m(new THREE.Vector3(-0.020, -0.026, -0.010), new THREE.Euler(0, 0.4, 0.3)));
  b.addBox(0, 0, 0.022, 0.018, 0.019, 0.048, glove);
  b.popTransform();
  // forearm angling down and left, out of the frame
  b.pushTransform(m(new THREE.Vector3(-0.012, -0.052, 0.050), new THREE.Euler(0.54, -0.42, 0.22)));
  cuff(b, glove, gloveHard);
  taperedLimb(b, 0.072, 0.064, 0.170, sleeve);
  b.popTransform();
  b.popTransform();
}

// Reinforced wrist and fastening strap in the forearm frame. Extend the
// glove back into the palm so the joint stays covered throughout reloads.
function cuff(b, glove, rubber) {
  b.addBlob(0, 0, .004, .032, .029, .060, 16, 10, glove);
  const band = { ...rubber, uvScale: 9 };
  b.addCylinderBetween(V(0,0,.011), V(0,0,.068), .031, .034, 18, { ...glove, uvScale: 4 });
  b.addCylinderBetween(V(0,0,.03), V(0,0,.055), .033, .035, 18, band);
  for (const z of [.032, .051]) {
    b.addCylinderBetween(V(0,0,z), V(0,0,z+.002), .035, .035, 18, { ...band, tint: [.35,.33,.25] });
  }
  bevelBox(b, -.006, .033, .042, .032, .006, .019, band);
}

/**
 * A gloved right hand wrapped around a frag, built at the origin so the
 * viewmodel can swing the whole thing on one transform. The spoon is a separate
 * plate held down by the fingers, because it is the detail that reads at this
 * distance and tells the player the pin is already out.
 */
export function buildGrenadeHand(b) {
  const glove = { layer: LAYER.GEAR_CLOTH, tint: [0.43, 0.44, 0.36], wear: 0.7, uvScale: 14 };
  const gloveHard = { layer: LAYER.POLYMER, tint: [0.51, 0.51, 0.46], wear: 0.6, uvScale: 16 };
  const sleeve = { layer: LAYER.GEAR_CLOTH, tint: [1.08, 0.98, 0.74], wear: 0.75, uvScale: 7 };
  const shell = { layer: LAYER.GUNMETAL, tint: [0.46, 0.52, 0.44], wear: 0.5, uvScale: 20 };
  const steel = { layer: LAYER.GUNMETAL, tint: shade(GUNMETAL, 1.30), wear: 0.35, uvScale: 22 };

  // ---- the grenade itself
  b.addBlob(0, 0, 0, 0.032, 0.041, 0.032, 10, 8, shell);
  b.addCylinderBetween(V(0, 0.040, 0), V(0, 0.056, 0), 0.011, 0.013, 10, steel);
  // safety lever down the near side, and the ring still on it
  b.addBox(0.027, 0.026, 0, 0.006, 0.056, 0.014, steel);
  b.addCylinderBetween(V(0.028, 0.054, 0.014), V(0.028, 0.054, 0.020), 0.010, 0.010, 8, steel);

  // ---- fingers over the lever, thumb across the top
  for (let i = 0; i < 4; i++) {
    const y = 0.026 - i * 0.019;
    b.pushTransform(m(new THREE.Vector3(0.030, y, 0.004), new THREE.Euler(0, 0, -0.18)));
    b.addBox(0, 0, -0.014, 0.019, 0.0165, 0.046, glove);
    b.addBox(-0.004, -0.002, -0.040, 0.017, 0.015, 0.019, glove);
    b.popTransform();
  }
  b.pushTransform(m(new THREE.Vector3(0.016, 0.030, 0.026), new THREE.Euler(-0.5, 0, -0.3)));
  b.addBox(0, 0, -0.018, 0.018, 0.018, 0.044, glove);
  b.popTransform();

  // ---- palm behind the shell, then wrist and forearm out of frame
  b.addBox(0.044, -0.004, 0.006, 0.030, 0.078, 0.062, glove);
  b.addBox(0.052, 0.020, 0.006, 0.026, 0.030, 0.056, gloveHard);
  b.pushTransform(m(new THREE.Vector3(0.062, -0.048, 0.030), new THREE.Euler(0.70, 0.30, -0.22)));
  b.addBox(0, 0, 0.022, 0.050, 0.048, 0.050, glove);
  b.addBox(0, 0, 0.054, 0.056, 0.054, 0.026, { ...gloveHard, tint: [0.42, 0.40, 0.36] });
  taperedLimb(b, 0.070, 0.062, 0.165, sleeve);
  b.popTransform();
}

// Irregular folds at the cuff relax toward the elbow.
function taperedLimb(b, width, height, length, mat) {
  const sections = [
    [0, .88, .52], [.05, 1.06, .95], [.11, 1.04, .87], [.14, .95, .47],
    [.21, 1.14, 1.1], [.28, 1.1, .90], [.35, 1.02, .67], [.43, 1.17, 1.05],
    [.51, 1.08, .8], [.63, 1.21, .98], [.78, 1.18, .85], [1, 1.3, 1]
  ].map(([t, r, value]) => [length * t, width * r / 2, height * r / 2, 0, value]);
  b.pushTransform(m(V(0, 0, .058), new THREE.Euler(Math.PI / 2, 0, 0)));
  b.addProfile(0, 0, 0, sections, 18, { ...mat, fold: .004 });
  b.popTransform();
}

// All moving parts were baked in the same receiver frame. The compact
// conversion shortens the barrel and stock while keeping the same optic.
function receiverPart(b, name, id) {
  const tint = id === 'smg' ? [.29, .43, .55] : [1, 1, 1];
  addModel(b, name, LAYER.CARBINE, [0, 0, 0], [1, 1, 1], 0, tint);
}

export function buildAction(bolt, charger, id) {
  if (id === 'shotgun') {
    addModel(bolt, 'pump', LAYER.SHOTGUN, [0, 0, 0], [1, 1, 1], 0);
  } else if (id === 'carbine' || id === 'smg') {
    receiverPart(bolt, 'bolt', id);
    receiverPart(charger, 'charger', id);
  }
}

export function buildMagazine(b, id) {
  if (id === 'shotgun') {
    addModel(b, 'shell', LAYER.SHOTGUN, [0, 0, 0], [1, 1, 1], 0);
    return;
  }
  if (id === 'carbine' || id === 'smg') {
    addModel(b, 'mag', LAYER.CARBINE, [0, 0, 0], id === 'smg' ? [.92, .94, .49] : [1, .78, 1], 0);
    return;
  }
  const metal = { layer: LAYER.GUNMETAL, tint: [0.55, 0.58, 0.62], wear: 0.55, uvScale: 10 };
  const rubber = { layer: LAYER.POLYMER, tint: BLACK_POLY, wear: 0.7, uvScale: 12 };
  if (id === 'pistol') {
    b.pushTransform(m(new THREE.Vector3(0, -0.072, 0.096), new THREE.Euler(-0.28, 0, 0)));
    b.addBox(0, -0.049, 0, 0.029, 0.105, 0.04, metal);
    b.addBox(0, -0.102, 0, 0.035, 0.012, 0.048, rubber);
    b.popTransform();
    return;
  }
  const depth = .073, magLength = .078;
  b.addBox(0, -0.055 - magLength / 2, -0.047, 0.034, magLength, depth, rubber);
  for (let i = 1; i <= 6; i++) b.addBox(0, -0.055 - magLength * i / 6, -0.047, 0.036, 0.005, depth + 0.002, metal);
}

const _zero = new THREE.Vector3(0, 0, 0);
const _one = new THREE.Vector3(1, 1, 1);
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();

function buildReflex(b, metal) {
  // ----------------------------------------------------------- optic (RDS)
  // mount
  b.addBox(0, 0.054, -0.055, 0.030, 0.018, 0.052, { ...metal, tint: shade(GUNMETAL, 1.45) });
  b.addBox(0.017, 0.050, -0.055, 0.008, 0.014, 0.048, { ...metal, tint: shade(BLACK_POLY, 1.30) });
  b.addCylinderBetween(V(0.021, 0.050, -0.070), V(0.021, 0.050, -0.040), 0.0055, 0.0055, 8, metal);
  const rubber = { ...metal, tint: shade(BLACK_POLY, .62) };
  const rim = { ...metal, tint: shade(GUNMETAL, 1.55) };
  bevelBox(b,0,.064,-.055,.035,.012,.039,metal);
  lensBarrel(b,[[-.088,.021],[-.024,.021],[-.021,.018],[-.021,.016],[-.088,.016]],metal);
  lensBarrel(b,[[-.087,.023],[-.079,.023],[-.077,.0215],[-.087,.020]],rubber);
  lensBarrel(b,[[-.031,.022],[-.025,.022],[-.023,.020],[-.031,.020]],rim);
  lensBarrel(b,[[-.024,.016],[-.021,.016],[-.021,.014],[-.024,.014]],rubber);
  for (let i=0; i<24; i++) {
    const a = i*Math.PI/12;
    b.addBox(.021*Math.cos(a), .0855+.021*Math.sin(a), -.036,.002,.002,.009,rubber);
  }
  for (const side of [-1,1]) {
    b.addBox(.009*side,.055,-.026,.014,.009,.006,rubber);
    b.addBox(.009*side,.055,-.022,.006,.001,.002,rim);
  }
  b.addBox(.009,.055,-.022,.001,.006,.002,rim);
  // brightness knob + battery cap
  b.addCylinderBetween(V(-0.019, 0.0855, -0.062), V(-0.027, 0.0855, -0.062), 0.0085, 0.0085, 10, {
    ...metal, tint: shade(BLACK_POLY, 1.30)
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.addBox(-0.0235, 0.0855 + Math.sin(a) * 0.0085, -0.062 + Math.cos(a) * 0.0085, 0.003, 0.003, 0.003, {
      ...metal, tint: shade(GUNMETAL, 1.00)
    });
  }
  b.addCylinder(0, 0.104, -0.048, 0.0092, 0.0092, 0.007, 10, { ...metal, tint: shade(GUNMETAL, 1.15) });
}

// All variants share the grip and sight axis so the same shoulder rig, hand
// poses and collimated dot work with very different receiver lengths.
// Distance from the third-person weapon bone to the receiver origin.
export const RECEIVER_OFFSET = .157;

export function pumpStroke(seconds) {
  const { smoothstep } = THREE.MathUtils;
  return .093 * smoothstep(seconds, .065, .20) * (1 - smoothstep(seconds, .235, .38));
}

export const MUZZLE_Z = { carbine: WEAPON_ANCHORS.muzzle.z, sniper: -0.77, smg: -0.305, pistol: -0.112, shotgun: -0.61 };

export function buildPrimary(b, id) {
  const pistol = id === 'pistol', sniper = id === 'sniper';
  const metal = { layer: LAYER.GUNMETAL, tint: [0.55, 0.58, 0.62], wear: 0.55, uvScale: 10 };
  const rubber = { layer: LAYER.POLYMER, tint: BLACK_POLY, wear: 0.7, uvScale: 12 };
  const tube = (y, start, end, r, mat = metal, r2 = r) =>
    b.addCylinderBetween(V(0, y, start), V(0, y, end), r, r2, 20, mat);
  const end = MUZZLE_Z[id];

  if (pistol) {
    addModel(b, 'pistol', LAYER.PISTOL, [0, -.049, .008], [.24, .152, .036], Math.PI / 2);
    bevelBox(b, 0, .03, -.046, .027, .033, .078, metal);
    b.addBox(0, .019, -.045, .031, .008, .085, rubber);
    buildReflex(b, metal);
    return;
  }
  if (sniper) {
    addModel(b, 'rifle', LAYER.RIFLE, [.0095, -.063, -.23], [1.08, .183, .062], Math.PI / 2);
    tube(0, -.65, end, .021, rubber);
    // Bridge the receiver and attach both rings to the same rail.
    bevelBox(b, 0, .018, -.079, .029, .022, .174, metal);
    for (let i = 0; i < 13; i++) b.addBox(0, .031, -.151 + i * .012, .032, .006, .007, rubber);
    tube(0.0855, 0.132, -0.19, 0.02, rubber);
    tube(0.0855, -0.18, -0.237, 0.02, metal, 0.039);
    tube(0.0855, -0.237, -0.286, 0.039, rubber);
    tube(0.0855, 0.065, 0.162, 0.033, metal);
    lensBarrel(b,[[.157,.034],[.168,.034],[.172,.030],[.172,.025],[.157,.025]],rubber);
    lensBarrel(b,[[.168,.031],[.1725,.031],[.1725,.029],[.168,.029]],metal);
    for (const z of [-.135,-.014]) {
      bevelBox(b, 0, .048, z, .028, .038, .024, metal);
      b.addBox(0, .036, z, .039, .011, .029, rubber);
      tube(.0855,z-.009,z+.009,.025,metal);
      b.addBox(0,.096,z,.054,.011,.018,metal);
    }
    tube(0.0855, 0.162, 0.166, 0.028, { ...metal, tint: [0.048, 0.14, 0.16] });
    for (let i = 0; i < 7; i++) tube(0.0855, 0.085 + i * 0.01, 0.09 + i * 0.01, 0.034, rubber);
    b.addCylinder(0, 0.097, -0.049, 0.019, 0.02, 0.032, 18, metal);
    b.addCylinderBetween(V(0, 0.0855, -0.049), V(0.043, 0.0855, -0.049), 0.017, 0.018, 16, metal);
    return;
  }

  if (id === 'shotgun') {
    addModel(b, 'shotgun', LAYER.SHOTGUN, [0, 0, 0], [1, 1, 1], 0);
  } else {
    receiverPart(b, id === 'smg' ? 'compact' : 'carbine', id);
  }
  bevelBox(b, 0, .031, -.055, .027, .032, .082, metal);
  buildReflex(b, metal);
}
