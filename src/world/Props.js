import { addModel } from '../assets/FieldModels.js';
import * as THREE from 'three';
import { LAYER } from './MaterialLibrary.js';
import { SURFACE } from '../physics/BVH.js';

/**
 * Street furniture and clutter. Every generator takes the seeded RNG so
 * rotation, scale, wear, tint and sub-part composition vary per instance —
 * no visible repeated prop rows anywhere on the map.
 */

const WOOD_TINTS = [[0.85, 0.78, 0.66], [0.72, 0.62, 0.48], [0.95, 0.88, 0.74], [0.62, 0.55, 0.45]];
const FABRIC_TINTS = [
  [1.0, 0.95, 0.85], [0.85, 0.72, 0.58], [0.62, 0.78, 0.80],
  [0.92, 0.66, 0.52], [0.72, 0.80, 0.68], [0.88, 0.85, 0.78]
];
const BARREL_TINTS = [[0.35, 0.45, 0.52], [0.62, 0.35, 0.24], [0.55, 0.56, 0.52], [0.42, 0.52, 0.40]];

/** Concrete Jersey barrier with a tapered profile. */
export function jerseyBarrier(b, x, y, z, rotY, rng, len = 2.4) {
  const tint = [0.92 + rng.range(-0.06, 0.06), 0.90, 0.87];
  const wear = rng.range(0.5, 0.95);
  addModel(b, 'barrier', LAYER.BARRIER, [x, y + .5, z], [len, 1, .62], rotY,
    tint.map(t => t * (1.3 - wear * .35)));
  b.addCollisionBox(x, y + .16, z, len, .32, .62, SURFACE.CONCRETE, rotY);
  b.addCollisionBox(x, y + .52, z, len, .42, .40, SURFACE.CONCRETE, rotY);
  b.addCollisionBox(x, y + .86, z, len, .28, .28, SURFACE.CONCRETE, rotY);
  // chipped corner + lift hook
  if (rng.bool(0.5)) {
    b.addBox(x + Math.cos(rotY) * len * 0.42, y + 1.0, z - Math.sin(rotY) * len * 0.42, 0.1, 0.1, 0.1, {
      rotY: rng.range(0, 3.14), layer: LAYER.METAL_RUST, tint: [0.7, 0.68, 0.64], wear: 0.9, uvScale: 3
    });
  }
  return { x, z, height: 1.0, cover: 'low' };
}

/** Stacked sandbag position. */
export function sandbagWall(b, x, y, z, rotY, rng, length = 2.2, rows = 3) {
  const height = rows * .24 * .86;
  const tint = rng.pick([[1, 1, 1], [.88, .85, .72], [.81, .83, .71]]);
  addModel(b, 'bags', LAYER.BAGS, [x, y + height / 2, z], [length, height, .39], rotY, tint);
  b.addCollisionBox(x, y + height / 2, z, length, height, .35, SURFACE.SANDBAG, rotY);
  return { x, z, height, cover: 'low' };
}

/** Alternate enclosed booths and open pottery tables under wind-driven canvas. */
export function marketStall(b, cloth, x, y, z, rotY, rng, w = 2.6, d = 1.8) {
  const cos = Math.cos(rotY), sin = Math.sin(rotY);
  const postH = rng.range(2.1, 2.45);
  // Local +Z faces customers in the centre of the lane.
  if (rng.bool(.47)) {
    const tint = rng.pick(FABRIC_TINTS);
    addModel(b, 'stall', LAYER.STALL, [x, y + postH / 2, z], [w, postH, d], rotY + Math.PI, tint);
    b.addCollisionBox(x, y + .46, z, w * .91, .92, d * .76, SURFACE.WOOD, rotY);
    const back = .39 * d;
    b.addCollisionBox(x + sin * back, y + postH / 2, z + cos * back, w * .9, postH, .09, SURFACE.WOOD, rotY);
    return { x, z, height: postH, cover: 'low' };
  }
  const metal = rng.bool(0.4);
  const postLayer = metal ? LAYER.METAL_PAINTED : LAYER.WOOD;
  const postTint = metal ? [0.55, 0.56, 0.54] : rng.pick(WOOD_TINTS);
  const wear = rng.range(0.5, 0.9);

  const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  for (const [lx, lz] of corners) {
    const px = x + lx * cos + lz * sin;
    const pz = z - lx * sin + lz * cos;
    b.addBox(px, y + postH * 0.5, pz, 0.09, postH, 0.09, {
      rotY, layer: postLayer, tint: postTint, wear, uvScale: 2.0, collide: true, surface: metal ? SURFACE.METAL : SURFACE.WOOD
    });
  }
  const rail = { rotY, layer: postLayer, tint: postTint, wear, uvScale: 2 };
  for (const side of [-.5, .5]) {
    b.addBox(x + d * sin * side, y + postH, z + d * cos * side, w + .1, .08, .08, rail);
    b.addBox(x + w * cos * side, y + postH, z - w * sin * side, .08, .08, d + .1, rail);
  }

  // fabric roof registered as an animated cloth patch
  const fabricTint = rng.pick(FABRIC_TINTS);
  cloth.push({
    type: 'awning',
    center: new THREE.Vector3(x, y + postH + 0.06, z),
    width: w + rng.range(0.3, 0.7),
    depth: d + rng.range(0.2, 0.5),
    rotY,
    sag: rng.range(0.06, 0.18),
    tint: fabricTint,
    amplitude: rng.range(0.02, 0.06),
    phase: rng.range(0, 6.28)
  });

  const h = rng.range(1.06, 1.28);
  addModel(b, 'pottery', LAYER.POTTERY, [x, y + h / 2, z], [w * .91, h, d * .8], rotY + Math.PI);
  b.addCollisionBox(x, y + h * .36, z, w * .86, h * .72, d * .7, SURFACE.WOOD, rotY);

  // crates stacked at one leg
  if (rng.bool(0.6)) {
    const lx = (rng.bool() ? 1 : -1) * w * 0.5;
    const lz = d * 0.5 + 0.25;
    const px = x + lx * cos + lz * sin;
    const pz = z - lx * sin + lz * cos;
    crateStack(b, px, y, pz, rotY + rng.range(-0.4, 0.4), rng, rng.int(1, 3));
  }
  return { x, z, height: postH, cover: 'low' };
}

export function crateStack(b, x, y, z, rotY, rng, count = 2) {
  let cy = y;
  for (let i = 0; i < count; i++) {
    const s = rng.range(0.42, 0.62);
    const h = s * rng.range(0.7, 1.0);
    const jx = rng.range(-0.08, 0.08) * i;
    const jz = rng.range(-0.08, 0.08) * i;
    const depth = s * rng.range(.85, 1.15);
    const angle = rotY + rng.range(-.25, .25) * i;
    const wood = rng.pick(WOOD_TINTS), sun = rng.range(.6, .95);
    addModel(b, 'crate', LAYER.CRATE, [x + jx, cy + h / 2, z + jz], [s, h, depth], angle,
      wood.map(t => t + sun * .42));
    b.addCollisionBox(x + jx, cy + h / 2, z + jz, s, h, depth, SURFACE.WOOD, angle);
    cy += h;
  }
  return { x, z, height: cy - y, cover: 'low' };
}

export function metalDrum(b, x, y, z, rng, rotY = 0) {
  const r = 0.29, h = 0.88;
  const tint = rng.pick(BARREL_TINTS);
  const rust = rng.bool(0.45);
  const patina = rng.range(.6, .95);
  addModel(b, 'drum', LAYER.DRUM, [x, y + h / 2, z], [r * 2, h, r * 2], rotY,
    [rust ? 1.6 : tint[0] * 2, tint[1] * 1.8, tint[2] + patina * .4]);
  b.addCollisionBox(x, y + h / 2, z, r * 1.84, h, r * 1.84, SURFACE.METAL);
  return { x, z, height: h, cover: 'low' };
}

export function propaneCylinder(b, x, y, z, rng) {
  const h = .72;
  addModel(b, 'propane', LAYER.PROPANE, [x, y + h / 2, z], [.34, h, .34], rng.range(0, 6.28));
  b.addCollisionBox(x, y + .31, z, .34, .62, .34, SURFACE.METAL);
  return { x, z, height: h };
}

export function tireStack(b, x, y, z, rng, count = 3) {
  const h = count * .2;
  addModel(b, 'tyres', LAYER.TYRES, [x, y + h / 2, z], [.88, h, .66], rng.range(0, 6.28));
  b.addCollisionBox(x, y + h / 2, z, .68, h, .68, SURFACE.RUBBER);
  return { x, z, height: h };
}

export function palletStack(b, x, y, z, rotY, rng) {
  const n = rng.int(1, 4);
  for (let i = 0; i < n; i++) {
    addModel(b, 'pallet', LAYER.PALLET, [x, y + i * .15 + .075, z],
      [1.15, .15, .9], rotY + rng.range(-.07, .07), rng.pick(WOOD_TINTS));
  }
  b.addCollisionBox(x, y + n * 0.075, z, 1.15, n * 0.15, 0.9, SURFACE.WOOD, rotY);
  return { x, z, height: n * 0.15 };
}

/** Rubble pile: irregular chunks plus dust skirt. */
export function rubblePile(b, x, y, z, rng, radius = 1.2) {
  const chunks = rng.int(7, 16);
  for (let i = 0; i < chunks; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * radius;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    const s = rng.range(0.12, 0.42) * (1 - r / radius * 0.5);
    const layer = rng.bool(0.6) ? LAYER.CONCRETE : LAYER.BRICK;
    b.addBox(px, y + s * 0.35, pz, s, s * rng.range(0.5, 0.9), s * rng.range(0.7, 1.3), {
      rotY: rng.range(0, Math.PI * 2), layer, tint: [0.92, 0.90, 0.86], wear: 0.95, uvScale: 1.4
    });
  }
  b.addCollisionBox(x, y + 0.18, z, radius * 1.5, 0.36, radius * 1.5, SURFACE.CONCRETE);
  return { x, z, height: 0.4 };
}

// Built in the vehicle's local frame, with the axle along Z.
export function utilityVehicle(b, x, y, z, rotY, rng) {
  const tint = rng.pick([[.71, .68, .59], [.16, .28, .36], [.45, .22, .13], [.23, .25, .24]]);
  const length = rng.range(4.3, 5);
  addModel(b, 'pickup', LAYER.PICKUP, [x, y + .87, z], [2.19, 1.74, length], rotY + Math.PI / 2, tint);
  // Keep the roof line and open truck bed distinct for shots over cover.
  b.addCollisionBox(x, y + .63, z, length, .96, 2.05, SURFACE.METAL, rotY);
  b.addCollisionBox(x, y + 1.4, z, length * .41, .62, 1.82, SURFACE.METAL, rotY);
  return { x, z, height: 1.74, cover: 'medium' };
}

export function handcart(b, x, y, z, rotY, rng) {
  addModel(b, 'cart', LAYER.CART, [x, y + .5, z], [1.2, 1, 2.15], rotY + Math.PI / 2, rng.pick(WOOD_TINTS));
  b.addCollisionBox(x, y + .45, z, 1.8, .9, 1.1, SURFACE.WOOD, rotY);
  return { x, z, height: .9, cover: 'low' };
}

/** Palm tree with a segmented trunk and drooping fronds registered for wind. */
export function palmTree(b, cloth, x, y, z, rng) {
  const h = rng.range(4.5, 7.5);
  const lean = rng.range(-0.12, 0.12);
  const segments = 9;
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    pts.push(new THREE.Vector3(x + lean * t * t * h * 0.3, y + t * h, z + lean * 0.4 * t * t * h * 0.2));
  }
  for (let i = 0; i < segments; i++) {
    const t = i / segments;
    const r = 0.24 * (1 - t * 0.42);
    b.addCylinder(pts[i].x, pts[i].y, pts[i].z, r, r * 0.94, h / segments, 8, {
      layer: LAYER.WOOD, tint: [0.72, 0.64, 0.50], wear: 0.9, uvScale: 1.2, caps: false
    });
    if (i % 2 === 0) {
      b.addCylinder(pts[i].x, pts[i].y - 0.03, pts[i].z, r + 0.045, r + 0.02, 0.1, 8, {
        layer: LAYER.WOOD, tint: [0.60, 0.52, 0.40], wear: 0.95, uvScale: 2, caps: false
      });
    }
  }
  b.addCollisionBox(x, y + h * 0.5, z, 0.5, h, 0.5, SURFACE.WOOD);
  const crown = pts[segments];
  cloth.push({
    type: 'palm',
    center: crown.clone(),
    fronds: rng.int(8, 13),
    length: rng.range(1.6, 2.5),
    tint: [0.42, 0.52, 0.30],
    amplitude: rng.range(0.05, 0.12),
    phase: rng.range(0, 6.28),
    seed: rng.next()
  });
  return { x, z, height: h };
}

/** Dry shrub / weed clump built from crossed blade cards. */
export function shrub(b, x, y, z, rng, scale = 1) {
  const blades = rng.int(5, 10);
  const tint = rng.pick([[0.48, 0.50, 0.32], [0.58, 0.54, 0.34], [0.40, 0.46, 0.28]]);
  for (let i = 0; i < blades; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(0.02, 0.22) * scale;
    const h = rng.range(0.25, 0.62) * scale;
    b.addBox(x + Math.cos(a) * r, y + h * 0.5, z + Math.sin(a) * r, 0.04 * scale, h, rng.range(0.16, 0.34) * scale, {
      rotY: a, layer: LAYER.FABRIC, tint, wear: 0.9, uvScale: 2.2
    });
  }
  return { x, z, height: 0.5 * scale };
}

/** Wooden barricade / saw horse. */
export function barricade(b, x, y, z, rotY, rng) {
  const tint = rng.pick([[0.9, 0.85, 0.7], [0.8, 0.5, 0.3]]);
  const o = { rotY, layer: LAYER.WOOD, tint, wear: 0.85, uvScale: 1.4 };
  b.addBox(x, y + 0.82, z, 2.2, 0.2, 0.08, o);
  b.addBox(x, y + 0.52, z, 2.2, 0.2, 0.08, o);
  for (const s of [-1, 1]) {
    const px = x + Math.cos(rotY) * s * 0.95;
    const pz = z - Math.sin(rotY) * s * 0.95;
    b.addBox(px, y + 0.45, pz, 0.09, 0.9, 0.5, { rotY, layer: LAYER.WOOD, tint: [0.6, 0.52, 0.4], wear: 0.9, uvScale: 2 });
  }
  b.addCollisionBox(x, y + 0.45, z, 2.2, 0.9, 0.4, SURFACE.WOOD, rotY);
  return { x, z, height: 0.92, cover: 'low' };
}

/** Chain-link / corrugated fence run. */
export function fenceRun(b, x0, z0, x1, z1, y, rng) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const rotY = Math.atan2(-dz, dx);
  const panels = Math.max(1, Math.round(len / 2.2));
  for (let i = 0; i < panels; i++) {
    const t0 = i / panels, t1 = (i + 1) / panels;
    const mx = x0 + dx * (t0 + t1) * 0.5;
    const mz = z0 + dz * (t0 + t1) * 0.5;
    const h = rng.range(1.7, 2.2);
    b.addBox(mx, y + h * 0.5, mz, len / panels * 0.98, h, 0.06, {
      rotY, layer: LAYER.CORRUGATED, tint: [0.85, 0.83, 0.80], wear: rng.range(0.6, 0.95), uvScale: 1.1,
      collide: true, surface: SURFACE.METAL
    });
    b.addBox(x0 + dx * t0, y + h * 0.5 + 0.05, z0 + dz * t0, 0.09, h + 0.1, 0.09, {
      rotY, layer: LAYER.METAL_RUST, tint: [0.6, 0.58, 0.55], wear: 0.9, uvScale: 2
    });
  }
  return { x: (x0 + x1) * 0.5, z: (z0 + z1) * 0.5, height: 2 };
}

/** Monumental arch over the plaza. */
export function monumentalArch(b, cx, y, cz, rotY, rng, span = 11, height = 8.5) {
  const pierW = 2.3, pierD = 2.4;
  const cos = Math.cos(rotY), sin = Math.sin(rotY);
  const tint = [0.94, 0.90, 0.82];
  const o = { rotY, layer: LAYER.CONCRETE, tint, wear: 0.7, uvScale: 0.35 };

  for (const s of [-1, 1]) {
    const px = cx + cos * s * (span * 0.5);
    const pz = cz - sin * s * (span * 0.5);
    b.addBox(px, y + height * 0.42, pz, pierW, height * 0.84, pierD, { ...o, collide: true, surface: SURFACE.CONCRETE });
    // base plinth and cap moulding
    b.addBox(px, y + 0.3, pz, pierW + 0.45, 0.6, pierD + 0.45, { ...o, collide: true, surface: SURFACE.CONCRETE });
    b.addBox(px, y + height * 0.84 + 0.16, pz, pierW + 0.35, 0.32, pierD + 0.35, { ...o, collide: true, surface: SURFACE.CONCRETE });
    // recessed panel detail
    b.addBox(px, y + height * 0.45, pz - (pierD * 0.5 + 0.01) * cos, pierW * 0.6, height * 0.5, 0.06, {
      rotY, layer: LAYER.PLASTER_BEIGE, tint: [0.86, 0.82, 0.74], wear: 0.8, uvScale: 0.5
    });
  }

  // stepped voussoir arc
  const steps = 13;
  const radius = span * 0.5;
  const archBase = y + height * 0.62;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = Math.PI * t;
    const lx = -Math.cos(a) * radius;
    const ly = Math.sin(a) * radius * 0.55;
    const px = cx + cos * lx;
    const pz = cz - sin * lx;
    b.addBox(px, archBase + ly, pz, span / steps * 1.25, 0.85, pierD * 0.92, {
      rotY, layer: LAYER.CONCRETE, tint: [tint[0] * (0.95 + (i % 2) * 0.06), tint[1], tint[2]],
      wear: 0.75, uvScale: 0.45, collide: true, surface: SURFACE.CONCRETE
    });
  }
  // entablature over the arch
  b.addBox(cx, y + height + 0.5, cz, span + pierW + 1.4, 1.0, pierD + 0.5, { ...o, collide: true, surface: SURFACE.CONCRETE });
  b.addBox(cx, y + height + 1.25, cz, span + pierW + 0.9, 0.5, pierD + 0.2, { ...o, collide: true, surface: SURFACE.CONCRETE });
  // battle damage: a bite out of one corner
  if (rng.bool(0.8)) {
    const s = rng.bool() ? 1 : -1;
    b.addBox(cx + cos * s * (span * 0.5 + pierW * 0.4), y + height * 0.9, cz - sin * s * (span * 0.5 + pierW * 0.4), 1.1, 1.3, 1.1, {
      rotY: rotY + 0.6, layer: LAYER.CONCRETE, tint: [0.70, 0.68, 0.64], wear: 1.0, uvScale: 0.7
    });
  }
  return { x: cx, z: cz, height };
}

/** Street lamp post. */
export function lampPost(b, x, y, z, rng, rotY = 0) {
  const h = rng.range(4.2, 5.4);
  b.addCylinder(x, y, z, 0.13, 0.09, h, 8, {
    layer: LAYER.METAL_PAINTED, tint: [0.42, 0.44, 0.42], wear: 0.8, uvScale: 1.0,
    collide: true, surface: SURFACE.METAL
  });
  b.addBox(x, y + 0.16, z, 0.34, 0.32, 0.34, { layer: LAYER.CONCRETE, tint: [0.85, 0.83, 0.8], wear: 0.85, uvScale: 1.4 });
  const armLen = 0.9;
  b.addBox(x + Math.cos(rotY) * armLen * 0.5, y + h - 0.1, z - Math.sin(rotY) * armLen * 0.5, armLen, 0.08, 0.08, {
    rotY, layer: LAYER.METAL_PAINTED, tint: [0.42, 0.44, 0.42], wear: 0.8, uvScale: 2
  });
  b.addBox(x + Math.cos(rotY) * armLen, y + h - 0.18, z - Math.sin(rotY) * armLen, 0.5, 0.16, 0.26, {
    rotY, layer: LAYER.METAL_PAINTED, tint: [0.7, 0.68, 0.62], wear: 0.7, uvScale: 1.6
  });
  return { x, z, height: h };
}

/** Loose ground scatter: pebbles, bricks, boards, cans, paper. */
export function groundScatter(b, x, y, z, rng) {
  const kind = rng.next();
  if (kind < 0.3) {
    b.addBox(x, y + 0.035, z, rng.range(0.18, 0.26), 0.07, rng.range(0.09, 0.13), {
      rotY: rng.range(0, 3.14), layer: LAYER.BRICK, tint: [0.95, 0.9, 0.86], wear: 0.95, uvScale: 2.4
    });
  } else if (kind < 0.5) {
    b.addBox(x, y + 0.02, z, rng.range(0.5, 1.4), 0.035, rng.range(0.09, 0.16), {
      rotY: rng.range(0, 3.14), layer: LAYER.WOOD, tint: [0.68, 0.58, 0.44], wear: 0.95, uvScale: 1.6
    });
  } else if (kind < 0.66) {
    b.addCylinder(x, y, z, 0.035, 0.035, 0.11, 7, {
      layer: LAYER.METAL_PAINTED, tint: rng.pick([[0.7, 0.7, 0.72], [0.8, 0.5, 0.3], [0.4, 0.6, 0.7]]), wear: 0.9, uvScale: 3,
      rotY: rng.range(0, 3.14)
    });
  } else if (kind < 0.84) {
    const n = rng.int(3, 7);
    for (let i = 0; i < n; i++) {
      const s = rng.range(0.05, 0.13);
      b.addBox(x + rng.range(-0.4, 0.4), y + s * 0.4, z + rng.range(-0.4, 0.4), s, s * 0.7, s, {
        rotY: rng.range(0, 3.14), layer: LAYER.GRAVEL, tint: [0.95, 0.92, 0.88], wear: 0.95, uvScale: 3
      });
    }
  } else {
    b.addBox(x, y + 0.008, z, rng.range(0.14, 0.24), 0.012, rng.range(0.12, 0.2), {
      rotY: rng.range(0, 3.14), layer: LAYER.FABRIC, tint: [1.0, 0.98, 0.94], wear: 0.7, uvScale: 3
    });
  }
}

export const PROP_TINTS = { WOOD_TINTS, FABRIC_TINTS, BARREL_TINTS };
