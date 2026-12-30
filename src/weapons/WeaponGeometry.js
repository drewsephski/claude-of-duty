import * as THREE from 'three';
import { LAYER } from '../world/MaterialLibrary.js';

/**
 * Procedural M4-pattern carbine, gloves and sleeves.
 *
 * Authored in weapon-local metres: the bore runs along -Z at y = 0, +X is the
 * ejection-port side, the origin sits at the front of the magazine well. Every
 * part is real-scale, which is what makes the optic height-over-bore, the
 * ejection arc and the hand placement land where the eye expects them.
 */

/**
 * Weapon palette.
 *
 * Tints multiply the layer's base albedo. Both the metal and the polymer sat
 * at pure white, which meant they were the same colour as each other and as
 * bright as the layer texture allows — the barrel came out the *brightest*
 * thing on the gun when it should be the darkest, and receiver, furniture and
 * magazine were one undifferentiated slab. The weapon fills the lower-right
 * third of every frame, so that is the object the eye returns to most.
 *
 * Now three separated materials: cool phosphate steel, near-black polymer, and
 * flat dark earth furniture, with the polymer deliberately darkest so the
 * silhouette has internal structure instead of reading as one grey mass.
 */
const GUNMETAL = [0.40, 0.42, 0.47];
const FDE = [0.91, 0.73, 0.49];
const BLACK_POLY = [0.21, 0.21, 0.23];

/** A shade of one of the palette entries, so parts stay relative to it. */
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// --- geometry landmarks other systems need
export const WEAPON_ANCHORS = {
  muzzle: new THREE.Vector3(0, 0, -0.452),
  ejectionPort: new THREE.Vector3(0.026, 0.020, 0.012),
  sightWindow: new THREE.Vector3(0, 0.0855, -0.055),
  sightAxisOffsetY: 0.0855,
  magazine: new THREE.Vector3(0, -0.075, -0.012),
  chargingHandle: new THREE.Vector3(0, 0.030, 0.128),
  boltCarrier: new THREE.Vector3(0, 0.020, 0.02),
  triggerPivot: new THREE.Vector3(0, -0.020, 0.052),
  gripTop: new THREE.Vector3(0, -0.030, 0.070),
  foregrip: new THREE.Vector3(0, -0.032, -0.255),
  selector: new THREE.Vector3(-0.021, -0.006, 0.062)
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

function hardware(b, metal) {
  const recess = { ...metal, tint: shade(BLACK_POLY, .36) };
  const steel = { ...metal, tint: shade(GUNMETAL, 1.6) };
  for (const side of [-1, 1]) {
    for (const [y, z] of [[.002, -.076], [.018, .081], [-.012, .037], [-.013,.078]]) {
      b.addCylinderBetween(V(.016*side,y,z), V(.021*side,y,z), .0048,.0043,12,steel);
      b.addCylinderBetween(V(.021*side,y,z), V(.0215*side,y,z), .0026,.0026,6,recess);
    }
  }
  b.addBox(-.0195, .021, -.028, .002, .015, .081, recess);
  b.addBox(-.0206, .021, -.028, .001, .011, .073, metal);
  // Inlaid inspection marks and selector witness dot.
  for (let i = 0; i < 7; i++) {
    b.addBox(-.0212,.021,-.058+i*.004,.0004,.005,i%2 ? .001 : .002,steel);
  }
  b.addBox(-.019, -.004, .074, .003,.004,.005,{ ...metal, tint: [2.6,.18,.06] });
}

/** Picatinny rail: 1913-spec slots, which read instantly as "gun". */
function picatinny(b, y, z0, z1, width, opts) {
  const len = z1 - z0;
  const pitch = 0.0102;
  const slot = 0.0053;
  const n = Math.max(1, Math.floor(len / pitch));
  b.addBox(0, y - 0.004, (z0 + z1) * 0.5, width * 0.78, 0.005, len, opts);
  for (let i = 0; i < n; i++) {
    const zc = z0 + (i + 0.5) * pitch;
    const w = pitch - slot;
    // trapezoidal cross-rib
    b.addBox(0, y, zc, width, 0.0042, w, opts);
    b.addBox(0, y - 0.0035, zc, width * 0.86, 0.004, w * 1.02, opts);
  }
}

// A row of recessed vents in a panel's local frame, facing negative Y.
function vents(b, length, finish) {
  const inset = { ...finish, tint: shade(BLACK_POLY, 0.14) };
  const lip = { ...finish, tint: shade(FDE, 0.58) };
  const pitch = 0.026;
  const count = Math.floor((length - 0.028) / pitch);
  for (let i = 0; i < count; i++) {
    const z = (i - (count - 1) / 2) * pitch;
    bevelBox(b, 0, -0.0026, z, 0.0095, 0.0012, 0.019, lip);
    b.addBox(0, -0.0032, z, 0.0075, 0.0006, 0.0175, inset);
  }
}

export function buildCarbine(b, opts = {}) {
  const metal = {
    layer: LAYER.GUNMETAL, tint: GUNMETAL, wear: opts.wear ?? 0.55, uvScale: 9.0
  };
  const poly = {
    layer: LAYER.POLYMER, tint: BLACK_POLY, wear: opts.wear ?? 0.5, uvScale: 11.0
  };
  const fde = {
    layer: LAYER.POLYMER, tint: FDE, wear: 0.6, uvScale: 11.0
  };

  // ------------------------------------------------------------------ barrel
  b.addCylinderBetween(V(0, 0, -0.100), V(0, 0, -0.400), 0.0105, 0.0082, 12, { ...metal, caps: false });
  // gas block + low-profile front sight base under the handguard line
  b.addBox(0, 0.0, -0.318, 0.024, 0.026, 0.036, metal);
  b.addCylinderBetween(V(0, 0.011, -0.318), V(0, 0.011, -0.400), 0.0055, 0.0055, 8, { ...metal, caps: false });

  // muzzle device: A2-style birdcage with the timing slots
  b.addCylinderBetween(V(0, 0, -0.400), V(0, 0, -0.428), 0.0112, 0.0125, 14, { ...metal, caps: false });
  b.addCylinderBetween(V(0, 0, -0.428), V(0, 0, -0.466), 0.0125, 0.0118, 14, { ...metal, caps: false });
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * 0.5 + (i - 2) * 0.52;
    b.addBox(Math.cos(a) * 0.0118, Math.sin(a) * 0.0118, -0.446, 0.005, 0.005, 0.018, {
      ...metal, tint: shade(GUNMETAL, 0.88)
    });
  }
  // crown + bore
  b.addCylinderBetween(V(0, 0, -0.466), V(0, 0, -0.469), 0.0118, 0.0092, 14, metal);
  b.addCylinderBetween(V(0, 0, -0.464), V(0, 0, -0.474), 0.0042, 0.0042, 12, {
    layer: LAYER.GUNMETAL, tint: shade(BLACK_POLY, 0.18), wear: 0.2, uvScale: 20
  });

  // -------------------------------------------------------------- handguard
  const hgZ0 = -0.352, hgZ1 = -0.098;
  const hgR = 0.0245;
  {
    const sides = 8;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const cx = Math.cos(a0) * hgR;
      const cy = Math.sin(a0) * hgR;
      b.pushTransform(m(
        new THREE.Vector3(cx, cy, (hgZ0 + hgZ1) * 0.5),
        new THREE.Euler(0, 0, a0 + Math.PI / 2)
      ));
      b.addBox(0, 0, 0, 0.0205, 0.005, hgZ1 - hgZ0, fde);
      if (i !== 2) vents(b, hgZ1 - hgZ0, fde);
      b.popTransform();
    }
    // end caps and the barrel-nut shoulder
    b.addCylinderBetween(V(0, 0, hgZ1), V(0, 0, hgZ1 - 0.016), hgR * 1.07, hgR * 1.07, 10, { ...metal, caps: false });
    b.addCylinderBetween(V(0, 0, hgZ0 + 0.010), V(0, 0, hgZ0), hgR * 0.96, hgR * 0.9, 10, { ...fde, caps: false });
    // Bridge the height difference between handguard and receiver.
    bevelBox(b, 0, 0.032, (hgZ0 + hgZ1) / 2, 0.016, 0.017, hgZ1 - hgZ0, metal);
    for (const side of [-1, 1]) {
      for (const z of [hgZ0 + 0.012, hgZ1 - 0.012]) {
        b.addCylinderBetween(V(side * 0.026, 0, z), V(side * 0.029, 0, z), 0.004, 0.0035, 12, metal);
        b.addCylinderBetween(V(side * 0.029, 0, z), V(side * 0.0295, 0, z), 0.002, 0.002, 6, poly);
      }
    }
  }

  // --------------------------------------------------------- upper receiver
  bevelBox(b, 0, 0.014, -0.002, 0.0385, 0.055, 0.196, { ...metal, bevel: 0.12 });
  // charging-handle channel and rear of the upper
  b.addBox(0, 0.030, 0.104, 0.032, 0.030, 0.026, metal);
  // ejection port with a proper door and hinge pin
  b.addBox(0.0198, 0.019, 0.010, 0.004, 0.030, 0.062, {
    ...metal, tint: shade(GUNMETAL, 1.20), wear: 0.75
  });
  b.addBox(0.0208, 0.019, 0.010, 0.003, 0.026, 0.056, {
    ...metal, tint: shade(GUNMETAL, 0.55)
  });
  b.addCylinderBetween(V(0.021, 0.004, -0.021), V(0.021, 0.004, 0.041), 0.0022, 0.0022, 6, {
    ...metal, caps: false
  });
  // brass deflector + forward assist
  b.addBox(0.019, 0.030, 0.049, 0.010, 0.018, 0.026, metal);
  b.addCylinderBetween(V(0.017, 0.019, 0.048), V(0.032, 0.019, 0.048), 0.0062, 0.0058, 8, metal);

  hardware(b, metal);
  // top rail runs the length of the upper and onto the handguard
  picatinny(b, 0.0455, -0.348, 0.108, 0.0210, metal);

  // --------------------------------------------------------- lower receiver
  bevelBox(b, 0, -0.012, 0.036, 0.0345, 0.023, 0.128, { ...metal, bevel: 0.16 });
  // magwell flares forward and down
  b.pushTransform(m(new THREE.Vector3(0, -0.048, -0.008), new THREE.Euler(0.075, 0, 0)));
  b.addBox(0, 0, 0, 0.0345, 0.060, 0.052, metal);
  bevelBox(b, 0, -0.026, 0, 0.039, 0.010, 0.058, metal);
  for (const side of [-1, 1]) {
    b.addBox(side * 0.0175, 0, 0, 0.001, 0.037, 0.035, { ...metal, tint: shade(GUNMETAL, .79) });
    b.addBox(side * 0.018, 0.01, 0, 0.001, 0.005, 0.024, poly);
  }
  b.popTransform();

  // trigger guard, trigger, hammer pin, mag release, bolt catch, selector
  b.addBox(0, -0.0455, 0.055, 0.010, 0.006, 0.074, { ...metal, tint: shade(GUNMETAL, 1.40) });
  b.addBox(0, -0.032, 0.0805, 0.0075, 0.030, 0.005, { ...metal, tint: shade(GUNMETAL, 1.40) });
  b.pushTransform(m(new THREE.Vector3(0, -0.030, 0.0575), new THREE.Euler(0.30, 0, 0)));
  b.addBox(0, 0, 0, 0.0062, 0.021, 0.005, { ...metal, tint: shade(GUNMETAL, 1.05) });
  b.popTransform();
  b.addCylinderBetween(V(-0.0195, -0.006, 0.0605), V(-0.0245, -0.006, 0.0605), 0.0068, 0.0068, 8, metal);
  b.pushTransform(m(new THREE.Vector3(-0.0235, -0.006, 0.062), new THREE.Euler(0, 0, -0.5)));
  b.addBox(0, 0, 0, 0.006, 0.0165, 0.0075, { ...metal, tint: shade(GUNMETAL, 0.88) });
  b.popTransform();
  b.addBox(0.0192, -0.014, 0.0075, 0.006, 0.011, 0.011, { ...metal, tint: shade(GUNMETAL, 1.00) });
  b.addBox(-0.0192, -0.010, 0.006, 0.005, 0.009, 0.028, { ...metal, tint: shade(GUNMETAL, 0.88) });
  // takedown pins
  b.addCylinderBetween(V(0.0178, -0.010, -0.030), V(0.0208, -0.010, -0.030), 0.0042, 0.0042, 8, { ...metal, tint: shade(GUNMETAL, 1.15) });
  b.addCylinderBetween(V(0.0178, -0.014, 0.0885), V(0.0208, -0.014, 0.0885), 0.0042, 0.0042, 8, { ...metal, tint: shade(GUNMETAL, 1.15) });

  // ------------------------------------------------------------- pistol grip
  b.pushTransform(m(new THREE.Vector3(0, -0.064, 0.098), new THREE.Euler(-0.32, 0, 0)));
  b.addBox(0, 0, 0, 0.0295, 0.086, 0.038, fde);
  b.addBox(0, -0.048, 0.002, 0.0315, 0.012, 0.040, fde);
  b.addBox(0, 0.035, -0.010, 0.031, 0.022, 0.030, fde);
  // finger swell + texture ribs
  for (let i = 0; i < 7; i++) {
    const rib = { ...fde, tint: [fde.tint[0] * 0.78, fde.tint[1] * 0.78, fde.tint[2] * 0.78] };
    b.addBox(0, 0.030 - i * 0.0125, -0.0192, 0.026, 0.0055, 0.004, rib);
    b.addBox(0, 0.030 - i * 0.0125, 0.0192, 0.026, 0.0055, 0.004, rib);
  }
  b.popTransform();

  // ---------------------------------------------------- buffer tube + stock
  b.addCylinderBetween(V(0, 0.014, 0.098), V(0, 0.014, 0.118), 0.0165, 0.0165, 12, { ...metal, caps: false });
  b.addCylinderBetween(V(0, 0.014, 0.118), V(0, 0.014, 0.314), 0.0148, 0.0148, 12, { ...metal, caps: false });
  // castle nut and receiver end plate
  b.addCylinderBetween(V(0, 0.014, 0.108), V(0, 0.014, 0.118), 0.0185, 0.0185, 10, { ...metal, tint: shade(BLACK_POLY, 1.30) });

  // Cheek rest, open triangular brace and a ribbed recoil pad.
  bevelBox(b,0,.014,.224,.046,.045,.124,fde);
  bevelBox(b,0,.029,.229,.047,.021,.115,{...poly,bevel:.32});
  b.addCylinderBetween(V(0,.001,.169), V(0,-.058,.286),.011,.015,10,fde);
  b.addBox(0,-.023,.282,.039,.099,.021,fde);
  bevelBox(b,0,-.022,.298,.045,.113,.016,{...poly,bevel:.35});
  for(let i=0;i<12;i++) b.addBox(0,.012-i*.006, .307, .036,.0025,.003, metal);
  for(let i=0;i<6;i++) b.addBox(0,.01,.18+i*.014,.047,.012,.008,poly);
  b.addCylinderBetween(V(-.024,-.043,.282), V(.024,-.043,.282),.009,.009,14,metal);

  buildReflex(b, metal);

  // ---------------------------------------------- back-up iron sights (folded)
  b.addBox(0, 0.053, -0.300, 0.014, 0.014, 0.016, { ...metal, tint: shade(GUNMETAL, 1.05) });
  b.addBox(0, 0.053, 0.078, 0.016, 0.013, 0.018, { ...metal, tint: shade(GUNMETAL, 1.05) });

  // -------------------------------------------------------- angled foregrip
  b.pushTransform(m(new THREE.Vector3(0, -0.023, -0.248), new THREE.Euler(0.48, 0, 0)));
  bevelBox(b, 0, -0.030, 0, 0.024, 0.062, 0.030, fde);
  b.addBox(0, -0.062, 0.002, 0.028, 0.010, 0.034, fde);
  for (let i = 0; i < 4; i++) {
    b.addBox(0, -0.016 - i * 0.013, 0, 0.026, 0.004, 0.033, { ...fde, tint: shade(FDE, 0.72) });
  }
  b.popTransform();

  // -------------------------------------------------------------- QD sling
  b.addCylinderBetween(V(-0.020, -0.016, -0.120), V(-0.026, -0.016, -0.120), 0.005, 0.005, 8, {
    ...metal, tint: shade(GUNMETAL, 1.05)
  });

  return WEAPON_ANCHORS;
}

/**
 * Gloved hands and sleeves. Built as tapered boxes and blobs rather than a
 * skinned mesh: at viewmodel distance the silhouette and the material do all
 * the work. The support hand has its own buffer for magazine changes.
 */
export function buildHands(b, id, support) {
  const glove = { layer: LAYER.GEAR_CLOTH, tint: [0.43, 0.44, 0.36], wear: 0.7, uvScale: 14 };
  const gloveHard = { layer: LAYER.POLYMER, tint: [0.51, 0.51, 0.46], wear: 0.6, uvScale: 16 };
  const sleeve = { layer: LAYER.GEAR_CLOTH, tint: [1.08, 0.98, 0.74], wear: 0.75, uvScale: 7 };

  // ---------------- right hand on the pistol grip
  b.pushTransform(m(
    new THREE.Vector3(0.005, -0.075, 0.102),
    new THREE.Euler(-0.32, 0.06, 0.0)
  ));
  b.addBlob(0, -0.004, 0.005, 0.031, 0.052, 0.033, 14, 9, glove);
  // palm wrapped round the grip
  bevelBox(b, 0, -0.004, 0.0, 0.050, 0.085, 0.050, glove);
  b.addBox(0.0, 0.030, -0.004, 0.046, 0.026, 0.048, glove);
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
  b.addBox(0, 0, 0.020, 0.050, 0.048, 0.050, glove);
  b.addBox(0, 0, 0.052, 0.056, 0.054, 0.026, { ...gloveHard, tint: [0.42, 0.40, 0.36] });
  taperedLimb(b, 0.070, 0.062, 0.155, sleeve);
  b.popTransform();
  b.popTransform();

  // ---------------- left hand supporting the handguard
  b = support;
  b.pushTransform(m(
    id === 'pistol' ? new THREE.Vector3(-0.029, -0.069, 0.054)
      : new THREE.Vector3(0.002, -0.026, id === 'smg' ? -0.164 : -0.222),
    new THREE.Euler(0.26, -0.06, 0.10)
  ));
  b.addBlob(0, -0.014, 0.004, 0.034, 0.042, 0.051, 14, 9, glove);
  b.addBox(0, 0.018, 0.004, 0.046, 0.030, 0.070, glove);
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
  b.addBox(0, 0, 0.026, 0.052, 0.050, 0.052, glove);
  b.addBox(0, 0, 0.058, 0.058, 0.056, 0.024, { ...gloveHard, tint: [0.42, 0.40, 0.36] });
  taperedLimb(b, 0.072, 0.064, 0.170, sleeve);
  b.popTransform();
  b.popTransform();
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

/**
 * A forearm as a short stack of shrinking segments rather than one long box.
 * The extra silhouette breaks and the shading variation between facets are
 * what stop a sleeve reading as a painted rectangle at the edge of the screen.
 */
function taperedLimb(b, width, height, length, mat) {
  const radius = (width + height) * 0.26;
  const seam = { ...mat, tint: shade(mat.tint, 0.65) };
  for (let i = 0; i < 8; i++) {
    const t = i / 8;
    const r = radius * (1 + 0.22 * t + Math.sin(i * 2.4) * 0.06);
    const z = 0.06 + t * length;
    b.addCylinderBetween(V(0, 0, z), V(0, 0, z + length / 8 + 0.006),
      r, r * 1.08, 14, i === 0 ? seam : mat);
    b.addCylinderBetween(V(0, 0, z + length / 8), V(0, 0, z + length / 8 + 0.009),
      r * 1.09, r * 0.97, 14, { ...mat, tint: shade(mat.tint, 0.86) });
  }
}

/** Small parts that move independently of the receiver. */
export function buildBoltCarrier(b) {
  const metal = { layer: LAYER.GUNMETAL, tint: shade(GUNMETAL, 1.22), wear: 0.4, uvScale: 12 };
  b.addBox(0, 0, 0, 0.026, 0.024, 0.060, metal);
  b.addCylinderBetween(V(0, 0, -0.030), V(0, 0, -0.046), 0.0092, 0.0092, 10, metal);
  b.addBox(0.011, 0.006, 0.008, 0.008, 0.008, 0.026, { ...metal, tint: shade(GUNMETAL, 1.05) });
}

export function buildChargingHandle(b) {
  const metal = { layer: LAYER.GUNMETAL, tint: shade(GUNMETAL, 1.05), wear: 0.6, uvScale: 12 };
  b.addBox(0, 0, 0, 0.030, 0.010, 0.048, metal);
  b.addBox(-0.020, 0, 0.020, 0.020, 0.012, 0.010, metal);
  b.addBox(0.020, 0, 0.020, 0.020, 0.012, 0.010, metal);
  b.addBox(0, 0, -0.036, 0.014, 0.008, 0.036, metal);
}

// Local coordinates match the receiver so the same parts fit the preview
// and the independently animated first-person rig.
export function buildMagazine(b, id) {
  if (id === 'carbine') {
    const poly = { layer: LAYER.POLYMER, tint: shade(FDE, 0.80), wear: 0.6, uvScale: 11 };
    // Curved magazine with reinforcing ribs and a rubber floor plate.
    b.pushTransform(m(new THREE.Vector3(0,-.074,-.009),new THREE.Euler(.18,0,0)));
    bevelBox(b, 0,-.047,0,.029,.108,.05, { ...poly, tint: shade(FDE,.63), bevel:.09 });
    for (let i=0; i<3; i++) {
      b.addBox(0,-.05,.015*(i-1),.031,.088,.004, { ...poly, tint: shade(FDE,.84) });
    }
    for (let i=0; i<4; i++) b.addBox(0,-.006-i*.027,0,.032,.004,.052,poly);
    b.addBox(0,-.104,0,.034,.013,.055,poly);
    b.popTransform();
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
  const smg = id === 'smg';
  const depth = smg ? 0.037 : 0.073;
  const magLength = id === 'sniper' ? 0.078 : smg ? 0.185 : 0.134;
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
export const MUZZLE_Z = { carbine: WEAPON_ANCHORS.muzzle.z, sniper: -0.77, smg: -0.305, pistol: -0.112, shotgun: -0.61 };

export function buildPrimary(b, id) {
  if (id === 'carbine') return buildCarbine(b, { wear: 0.55 });
  const pistol = id === 'pistol', smg = id === 'smg', sniper = id === 'sniper';
  const metal = { layer: LAYER.GUNMETAL, tint: [0.55, 0.58, 0.62], wear: 0.55, uvScale: 10 };
  const rubber = { layer: LAYER.POLYMER, tint: BLACK_POLY, wear: 0.7, uvScale: 12 };
  const trim = { ...rubber, tint: sniper ? FDE : smg ? [0.54, 0.61, 0.51] : [0.35, 0.34, 0.33] };
  const tube = (y, start, end, r, mat = metal, r2 = r) =>
    b.addCylinderBetween(V(0, y, start), V(0, y, end), r, r2, 20, mat);
  const end = MUZZLE_Z[id];

  // Grip, trigger guard and serrated slide.
  b.pushTransform(m(new THREE.Vector3(0, -0.072, 0.096), new THREE.Euler(-0.28, 0, 0)));
  b.addBox(0, 0, 0, 0.034, 0.117, 0.048, trim);
  for (let i = 0; i < 12; i++) b.addBox(0, -0.052 + i * 0.008, 0, 0.036, 0.003, 0.05, rubber);
  b.popTransform();
  b.addBox(0, -0.055, 0.034, 0.015, 0.006, 0.061, rubber);
  b.addBox(0, -0.039, 0.005, 0.015, 0.036, 0.006, rubber);
  b.addBox(0, -0.035, 0.043, 0.009, 0.025, 0.007, metal);
  bevelBox(b, 0, 0.009, 0.018, 0.039, 0.042, 0.226, metal);
  hardware(b, metal);
  b.addBox(0, -0.017, 0.008, 0.037, 0.026, 0.205, trim);
  for (let i = 0; i < 10; i++) b.addBox(0, 0.012, 0.072 + i * 0.005, 0.041, 0.035, 0.002, rubber);
  b.addBox(0.02, 0.012, 0.012, 0.002, 0.022, 0.055, rubber);
  b.addBox(0, 0.036, -0.045, 0.026, 0.016, pistol ? 0.084 : 0.25, metal);
  if (!sniper) buildReflex(b, metal);
  tube(0, -0.09, end, id === 'shotgun' ? 0.016 : 0.011);
  tube(0, end, end - 0.001, id === 'shotgun' ? 0.012 : 0.006, { ...metal, tint: [0.02, 0.02, 0.02] });
  if (pistol) return;

  // Stock, box magazine, handguard and rail.
  tube(0, 0.124, smg ? 0.25 : 0.30, 0.016);
  const butt = smg ? 0.251 : 0.31;
  bevelBox(b, 0, 0, butt - 0.065, 0.042, smg ? 0.04 : 0.052, 0.14, trim);
  b.addCylinderBetween(V(0,0,butt-.13),V(0,-.063,butt),.009,.012,10,trim);
  for(let i=0;i<5;i++) b.addBox(0,-.002,butt-.032-i*.017,.044,.016,.009,rubber);
  b.addBox(0, -0.022, butt, 0.047, 0.115, 0.022, rubber);
  const depth = smg ? 0.037 : 0.073;
  b.addBox(0, -0.039, -0.047, 0.044, 0.047, depth + 0.01, trim);
  const length = smg ? 0.125 : sniper ? 0.31 : 0.226;
  b.addBox(0, -0.004, -0.092 - length / 2, 0.048, 0.059, length, trim);
  for (let i = 0; i < length / 0.021; i++) {
    b.addBox(0, 0.008, -0.103 - i * 0.021, 0.049, 0.01, 0.014, rubber);
    b.addBox(0, -0.024, -0.103 - i * 0.021, 0.05, 0.021, 0.006, metal);
  }
  picatinny(b, 0.031, -length - 0.09, 0.108, 0.026, metal);
  if (sniper) {
    tube(0, -0.617, end, 0.021, rubber);
    for (const z of [-0.135, 0.038]) b.addBox(0, 0.06, z, 0.033, 0.05, 0.024, metal);
    tube(0.0855, 0.132, -0.19, 0.02, rubber);
    tube(0.0855, -0.18, -0.237, 0.02, metal, 0.039);
    tube(0.0855, -0.237, -0.286, 0.039, rubber);
    tube(0.0855, 0.065, 0.162, 0.033, metal);
    lensBarrel(b,[[.157,.034],[.168,.034],[.172,.030],[.172,.025],[.157,.025]],rubber);
    lensBarrel(b,[[.168,.031],[.1725,.031],[.1725,.029],[.168,.029]],metal);
    for (const z of [-.135,.038]) {
      tube(.0855,z-.009,z+.009,.025,metal);
      b.addBox(0,.096,z,.054,.011,.018,metal);
    }
    tube(0.0855, 0.162, 0.166, 0.028, { ...metal, tint: [0.048, 0.14, 0.16] });
    for (let i = 0; i < 7; i++) tube(0.0855, 0.085 + i * 0.01, 0.09 + i * 0.01, 0.034, rubber);
    b.addCylinder(0, 0.097, -0.049, 0.019, 0.02, 0.032, 18, metal);
    b.addCylinderBetween(V(0, 0.0855, -0.049), V(0.043, 0.0855, -0.049), 0.017, 0.018, 16, metal);
  } else if (smg) {
    tube(0, -0.224, end, 0.019, rubber);
    b.addBox(0, -0.067, -0.166, 0.032, 0.093, 0.041, rubber);
  } else {
    tube(-0.034, -0.1, -0.528, 0.014);
    b.addBox(0, -0.016, -0.499, 0.039, 0.067, 0.019, rubber);
    for (let i = 0; i < 4; i++) {
      const z = -0.06 + i * 0.026;
      b.addCylinder(-0.031, -0.023, z, 0.011, 0.011, 0.05, 10, { ...trim, tint: [2.3, 0.14, 0.08] });
      b.addCylinder(-0.031, 0.027, z, 0.012, 0.012, 0.01, 10, { ...metal, tint: [2.1, 1.6, 0.6] });
    }
  }
}
