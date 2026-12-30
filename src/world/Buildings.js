import { addModel } from '../assets/FieldModels.js';
import * as THREE from 'three';
import { LAYER } from './MaterialLibrary.js';
import { SURFACE } from '../physics/BVH.js';

export const WALL_STYLES = [
  { layer: LAYER.PLASTER_BEIGE, tint: [1.0, 0.98, 0.94] },
  { layer: LAYER.PLASTER_BEIGE, tint: [0.92, 0.88, 0.80] },
  { layer: LAYER.PLASTER_WHITE, tint: [1.0, 0.99, 0.96] },
  { layer: LAYER.PLASTER_WHITE, tint: [0.90, 0.90, 0.88] },
  { layer: LAYER.PLASTER_PEACH, tint: [1.0, 0.96, 0.92] },
  { layer: LAYER.STUCCO_BLUE, tint: [0.95, 0.98, 1.0] },
  { layer: LAYER.STUCCO_TERRACOTTA, tint: [0.98, 0.94, 0.90] },
  { layer: LAYER.CONCRETE, tint: [1.0, 0.99, 0.96] },
  { layer: LAYER.CONCRETE, tint: [0.88, 0.86, 0.82] },
  { layer: LAYER.BRICK, tint: [0.96, 0.94, 0.92] }
];

const ENTRY_WIDTH = 1.75;
// Facades are ordered -Z, +X, +Z, -X. Box faces use +X, -X, +Y, -Y, +Z, -Z.
const OUTER_FACE = [5, 0, 4, 1];

/** Local frame on one facade plane: origin at the bottom-left corner seen from outside. */
class Facade {
  constructor(origin, right, up, normal, width, height) {
    this.origin = origin;
    this.right = right;
    this.up = up;
    this.normal = normal;
    this.width = width;
    this.height = height;
  }

  point(u, v, d, out) {
    out.copy(this.origin)
      .addScaledVector(this.right, u)
      .addScaledVector(this.up, v)
      .addScaledVector(this.normal, d);
    return out;
  }
}

const _p = Array.from({ length: 8 }, () => new THREE.Vector3());

/** Flat panel parallel to the facade. */
function panel(b, f, u, v, w, h, d, opts) {
  f.point(u, v, d, _p[0]);
  f.point(u + w, v, d, _p[1]);
  f.point(u + w, v + h, d, _p[2]);
  f.point(u, v + h, d, _p[3]);
  b.addQuad(_p[0], _p[1], _p[2], _p[3], opts);
}

/** Small extruded block sitting on the facade (sill, lintel, AC unit, conduit box). */
function block(b, f, u, v, w, h, d0, d1, opts) {
  const corners = [];
  for (const [uu, vv, dd] of [
    [u, v, d0], [u + w, v, d0], [u + w, v + h, d0], [u, v + h, d0],
    [u, v, d1], [u + w, v, d1], [u + w, v + h, d1], [u, v + h, d1]
  ]) {
    corners.push(f.point(uu, vv, dd, new THREE.Vector3()));
  }
  const [a0, a1, a2, a3, b0, b1, b2, b3] = corners;
  b.addQuad(b0, b1, b2, b3, opts);            // front
  b.addQuad(a3, a2, a1, a0, opts);            // back
  b.addQuad(a0, a1, b1, b0, opts);            // bottom
  b.addQuad(b3, b2, a2, a3, opts);            // top
  b.addQuad(a3, a0, b0, b3, opts);            // left
  b.addQuad(a1, a2, b2, b1, opts);            // right
}

// The imported sections share a 6 x 3 m wall plane. Keep the sill and
// balcony overhangs outside that plane when scaling to a lot.
const WINDOW = { name: 'bayWindow', layer: LAYER.BAY_WINDOW, below: .25, center: .078, depth: .524 };
const CAGE = { name: 'bayCage', layer: LAYER.BAY_CAGE, below: .05, center: .293, depth: .954 };
const SHOP = { name: 'bayShop', layer: LAYER.BAY_SHOP, below: 0, center: .366, depth: 1.464 };
const BALCONY = { name: 'bayBalcony', layer: LAYER.BAY_BALCONY, below: .36, center: .633, depth: 1.424 };
const FACADE_TINTS = [[1.45, 1.15, .79], [.67, .99, 1.18], [1.55, 1.46, 1.25],
  [1.36, .74, .48], [.9, .99, .8], [1.1, 1.04, .92]];

function buildFacade(ctx, f, side) {
  const { builder: b, rng, style, floors, floorHeight, groundHeight, wear } = ctx;
  const yaw = Math.atan2(f.normal.x, f.normal.z);
  let base = 0;
  for (let level = 0; level < floors; level++) {
    const height = level ? floorHeight : groundHeight;
    // The interior shell fills or opens this exact gap after entrances are selected.
    const gap = !level && ctx.enterable ? ENTRY_WIDTH : 0;
    const span = gap ? (f.width - gap) / 2 : f.width;
    const count = Math.max(1, Math.round(span / 5.9));
    const width = span / count;
    for (let i = 0; i < count * (gap ? 2 : 1); i++) {
      const u = width * i + (i >= count ? gap : 0);
      const mid = u + width / 2;
      if (!level && (width < 3.6 || rng.bool(.2))) {
        panel(b, f, u, base, width, height, 0, { layer: style.layer, tint: style.tint, wear, uvScale: .65 });
        addModel(b, 'door', LAYER.DOOR, f.point(mid, 1.15, .09, _p[0]).toArray(), [1.12, 2.3, .29], yaw);
        if (width > 4) {
          addModel(b, 'condenser', LAYER.CONDENSER, f.point(u + .7, 2.6, .19, _p[0]).toArray(),
            [.76, .87, .37], yaw);
        }
        ctx.doorways.push({ side, u: mid });
        continue;
      }
      const bay = level ? (rng.bool(.28) ? BALCONY : WINDOW) : rng.pick([CAGE, WINDOW, SHOP, SHOP]);
      const overhang = bay.below * height / 3;
      const pos = f.point(mid, base + (height - overhang) / 2, bay.center, _p[0]);
      addModel(b, bay.name, bay.layer, pos.toArray(), [width, height + overhang, bay.depth], yaw, ctx.facadeTint);
      if (bay === BALCONY) ctx.balconies.push({ side, u: mid, v: base + .14, depth: 1.34 });
    }
    base += height;
  }
}

// Close each end of the avenue with a row of actual street fronts.
// The boundary box supplies collision and the roof, as for playable lots.
export function buildEndRow(builder, rng, z, width, height, sign) {
  const right = new THREE.Vector3(-sign, 0, 0);
  const normal = new THREE.Vector3(0, 0, -sign);
  const up = new THREE.Vector3(0, 1, 0);
  const lotWidth = width / 6;
  for (let i = 0; i < 6; i++) {
    const origin = new THREE.Vector3(sign * (width / 2 - i * lotWidth), 0, z);
    const facade = new Facade(origin, right, up, normal, lotWidth, height);
    buildFacade({
      builder, rng, style: rng.pick(WALL_STYLES), wear: .62, facadeTint: rng.pick(FACADE_TINTS),
      floors: 4, floorHeight: height / 4, groundHeight: height / 4,
      enterable: false, doorways: [], balconies: []
    }, facade, sign > 0 ? 0 : 2);
  }
}

function mul(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }

/**
 * Generate a complete building into the supplied builders.
 * @param {object} opts
 *   builder      - GeometryBuilder for solid geometry (collision on)
 *   detail       - GeometryBuilder for facade detail (no collision)
 *   rng          - SeededRandom
 *   lot          - { x0, z0, x1, z1 }
 *   openSides    - [southOpen, eastOpen, northOpen, westOpen]
 *   floors, style
 */
export function generateBuilding(opts) {
  const { builder, detail, rng, lot, openSides, hollow = false } = opts;
  const x0 = Math.min(lot.x0, lot.x1), x1 = Math.max(lot.x0, lot.x1);
  const z0 = Math.min(lot.z0, lot.z1), z1 = Math.max(lot.z0, lot.z1);
  const w = x1 - x0, d = z1 - z0;
  const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;

  const floors = opts.floors ?? rng.int(2, 3);
  const groundHeight = rng.range(3.3, 3.9);
  const floorHeight = rng.range(2.95, 3.35);
  const height = groundHeight + (floors - 1) * floorHeight;
  const parapet = rng.range(0.55, 1.1);
  const style = opts.style ?? rng.pick(WALL_STYLES);
  const wear = rng.range(0.35, 0.85);

  const enterable = hollow && w > 6.0 && d > 6.0;
  const ctx = {
    enterable,
    builder: detail, rng, style, floors, floorHeight, groundHeight, wear,
    facadeTint: rng.pick(FACADE_TINTS),
    doorways: [], balconies: []
  };

  // Keep the solid collision hull, but let detailed bays supply the
  // visible street faces. A solid outer quad would bury every recess.
  const bottom = enterable ? groundHeight : 0;
  const massHeight = height - bottom;
  const mid = bottom + massHeight / 2;
  builder.addBox(cx, mid, cz, w, massHeight, d, {
    layer: style.layer, tint: style.tint, wear, uvScale: .42,
    skipFaces: OUTER_FACE.filter((_, side) => openSides[side])
  });
  builder.addCollisionBox(cx, mid, cz, w, massHeight, d, SURFACE.PLASTER);

  // ---- roof deck slightly inset, then parapet ring
  const roofTint = [0.86, 0.84, 0.80];
  builder.addBox(cx, height + 0.06, cz, w - 0.12, 0.12, d - 0.12, {
    layer: LAYER.CONCRETE, tint: roofTint, wear: 0.8, uvScale: 0.4, collide: true, surface: SURFACE.CONCRETE
  });
  const pt = rng.range(0.16, 0.26);
  detail.addBox(cx, height + parapet * 0.5, z0 + pt * 0.5, w, parapet, pt, { layer: style.layer, tint: mul(style.tint, 0.97), wear, uvScale: 0.45 });
  detail.addBox(cx, height + parapet * 0.5, z1 - pt * 0.5, w, parapet, pt, { layer: style.layer, tint: mul(style.tint, 0.97), wear, uvScale: 0.45 });
  detail.addBox(x0 + pt * 0.5, height + parapet * 0.5, cz, pt, parapet, d - pt * 2, { layer: style.layer, tint: mul(style.tint, 0.97), wear, uvScale: 0.45 });
  detail.addBox(x1 - pt * 0.5, height + parapet * 0.5, cz, pt, parapet, d - pt * 2, { layer: style.layer, tint: mul(style.tint, 0.97), wear, uvScale: 0.45 });
  builder.addCollisionBox(cx, height + parapet * 0.5, z0 + pt * 0.5, w, parapet, pt, SURFACE.PLASTER);
  builder.addCollisionBox(cx, height + parapet * 0.5, z1 - pt * 0.5, w, parapet, pt, SURFACE.PLASTER);
  builder.addCollisionBox(x0 + pt * 0.5, height + parapet * 0.5, cz, pt, parapet, d, SURFACE.PLASTER);
  builder.addCollisionBox(x1 - pt * 0.5, height + parapet * 0.5, cz, pt, parapet, d, SURFACE.PLASTER);

  // ---- facades
  const sides = [
    { n: new THREE.Vector3(0, 0, -1), o: new THREE.Vector3(x1, 0, z0), r: new THREE.Vector3(-1, 0, 0), len: w },
    { n: new THREE.Vector3(1, 0, 0), o: new THREE.Vector3(x1, 0, z1), r: new THREE.Vector3(0, 0, -1), len: d },
    { n: new THREE.Vector3(0, 0, 1), o: new THREE.Vector3(x0, 0, z1), r: new THREE.Vector3(1, 0, 0), len: w },
    { n: new THREE.Vector3(-1, 0, 0), o: new THREE.Vector3(x0, 0, z0), r: new THREE.Vector3(0, 0, 1), len: d }
  ];
  const up = new THREE.Vector3(0, 1, 0);
  const facades = [];
  for (let s = 0; s < 4; s++) {
    if (!openSides[s]) continue;
    const side = sides[s];
    const origin = side.o;
    const f = new Facade(origin, side.r, up, side.n, side.len, height);
    facades[s] = f;
    buildFacade(ctx, f, s);
  }

  // ---- roof clutter
  //
  // Sized and placed to be seen from the street, which is the only place
  // anybody looks at it from. There was always clutter up here; almost none of
  // it cleared the parapet, so every roofline still cut the sky as a hard
  // horizontal and the whole district read as a row of boxes. Everything is
  // taller now, and the tall silhouette-breakers are the common cases rather
  // than the rare ones.
  const rooftop = [];
  const clutterCount = rng.int(4, 8);
  for (let i = 0; i < clutterCount; i++) {
    const px = rng.range(x0 + 1.2, x1 - 1.2);
    const pz = rng.range(z0 + 1.2, z1 - 1.2);
    const kind = rng.next();
    if (kind < 0.32) {
      // water tank on a stand — the stand is what lifts it over the parapet
      const r = rng.range(0.5, 0.72);
      const hh = rng.range(1.2, 1.8);
      const stand = rng.range(0.7, 1.1);
      const tankHeight = hh + stand + .12;
      addModel(detail, 'tank', LAYER.TANK, [px, height + tankHeight / 2, pz],
        [r * 2.7, tankHeight, r * 2], 0, rng.pick([[.7, .81, .91], [1, .95, .83], [.72, .74, .71]]));
      builder.addCollisionBox(px, height + stand + 0.12 + hh * 0.5, pz, r * 1.8, hh, r * 1.8, SURFACE.METAL);
    } else if (kind < 0.52) {
      // roof access stair box
      const bw = rng.range(1.8, 2.6), bd = rng.range(1.7, 2.3), bh = rng.range(2.4, 3.1);
      addModel(detail, 'lift', LAYER.LIFT, [px, height + bh / 2, pz], [bw, bh, bd], 0);
      builder.addCollisionBox(px, height + bh * 0.5, pz, bw, bh, bd, SURFACE.PLASTER);
    } else if (kind < 0.66) {
      // satellite dish
      const mh = rng.range(1.1, 1.8);
      addModel(detail, 'dish', LAYER.DISH, [px, height + .12 + mh / 2, pz],
        [mh * .85, mh, mh * .85], kind * 32);
    } else if (kind < 0.88) {
      // antenna mast with guy struts — the cheapest thing that breaks a
      // roofline, so it is the one that got taller and more common
      const mh = rng.range(3.2, 5.6);
      detail.addCylinder(px, height + 0.12, pz, 0.045, 0.02, mh, 5, { layer: LAYER.METAL_RUST, tint: [0.55, 0.55, 0.55], wear: 0.85, uvScale: 3 });
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + rng.next();
        detail.addTube([
          new THREE.Vector3(px, height + 0.12 + mh * 0.8, pz),
          new THREE.Vector3(px + Math.cos(a) * 1.1, height + 0.14, pz + Math.sin(a) * 1.1)
        ], 0.012, 3, { layer: LAYER.METAL_RUST, tint: [0.5, 0.5, 0.5], wear: 0.9, uvScale: 4 });
      }
    } else {
      // stacked crates / debris pile
      const n = rng.int(2, 4);
      for (let k = 0; k < n; k++) {
        const s = rng.range(0.4, 0.7);
        detail.addBox(px + rng.range(-0.3, 0.3), height + 0.12 + s * 0.5 + k * s * 0.9, pz + rng.range(-0.3, 0.3), s, s * 0.8, s, {
          rotY: rng.range(0, Math.PI), layer: LAYER.WOOD, tint: [0.85, 0.78, 0.66], wear: 0.85, uvScale: 1.4
        });
      }
    }
    rooftop.push({ x: px, y: height + 0.12, z: pz });
  }

  // ---- walkable ground floor for the buildings flagged as enterable
  let interior = null;
  if (enterable) {
    interior = buildInteriorShell({ builder, detail, rng, x0, z0, x1, z1, groundHeight, openSides, style, wear, facades });
  }

  return {
    cx, cz, x0, z0, x1, z1, width: w, depth: d, height, floors,
    style, facadeTint: ctx.facadeTint, doorways: ctx.doorways, balconies: ctx.balconies, rooftop, interior
  };
}

/**
 * Ground-floor shell for enterable buildings: perimeter walls with one or two
 * doorways, a tiled floor, and a little dressing so the room reads as a real
 * space when you glance through the opening.
 */
function buildInteriorShell({ builder, detail, rng, x0, z0, x1, z1, groundHeight, openSides, style, wear, facades }) {
  const T = 0.44;                    // wall thickness
  const ix0 = x0 + T, ix1 = x1 - T, iz0 = z0 + T, iz1 = z1 - T;
  const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
  const iw = ix1 - ix0, id = iz1 - iz0;
  const ceil = groundHeight;

  detail.addBox(cx, 0.06, cz, iw, 0.12, id, {
    layer: LAYER.TILE, tint: [0.78, 0.76, 0.72], wear: 0.8, uvScale: 0.9,
    collide: true, surface: SURFACE.TILE
  });

  const outerOpts = { layer: style.layer, tint: style.tint, wear, uvScale: 0.42 };
  // wall segments: [centerX, centerZ, sizeX, sizeZ, sideIndex, spanAxis]
  const walls = [
    { px: cx, pz: z0 + T * 0.5, sx: x1 - x0, sz: T, side: 0, axis: 'x' },
    { px: x1 - T * 0.5, pz: cz, sx: T, sz: z1 - z0 - T * 2, side: 1, axis: 'z' },
    { px: cx, pz: z1 - T * 0.5, sx: x1 - x0, sz: T, side: 2, axis: 'x' },
    { px: x0 + T * 0.5, pz: cz, sx: T, sz: z1 - z0 - T * 2, side: 3, axis: 'z' }
  ];

  const entrances = [];
  const candidates = [];
  for (let i = 0; i < 4; i++) if (openSides[i]) candidates.push(i);
  const openingSides = new Set();
  if (candidates.length) {
    openingSides.add(rng.pick(candidates));
    if (candidates.length > 1 && rng.bool(0.55)) {
      const second = rng.pick(candidates);
      if (second !== undefined) openingSides.add(second);
    }
  }

  for (const wdef of walls) {
    const span = wdef.axis === 'x' ? wdef.sx : wdef.sz;
    const facade = facades[wdef.side];
    const wall = facade ? { ...outerOpts, skipFaces: [OUTER_FACE[wdef.side]] } : outerOpts;
    if (!openingSides.has(wdef.side) || span < 4.0) {
      detail.addBox(wdef.px, ceil * 0.5, wdef.pz, wdef.sx, ceil, wdef.sz, wall);
      if (facade) panel(detail, facade, (facade.width-ENTRY_WIDTH)/2, 0, ENTRY_WIDTH, ceil, 0, outerOpts);
      builder.addCollisionBox(wdef.px, ceil * 0.5, wdef.pz, wdef.sx, ceil, wdef.sz, SURFACE.PLASTER);
      continue;
    }
    const gap = ENTRY_WIDTH;
    const seg = (span - gap) * 0.5;
    for (const sign of [-1, 1]) {
      const off = sign * (gap * 0.5 + seg * 0.5);
      const px = wdef.axis === 'x' ? wdef.px + off : wdef.px;
      const pz = wdef.axis === 'x' ? wdef.pz : wdef.pz + off;
      const sx = wdef.axis === 'x' ? seg : wdef.sx;
      const sz = wdef.axis === 'x' ? wdef.sz : seg;
      detail.addBox(px, ceil * 0.5, pz, sx, ceil, sz, wall);
      builder.addCollisionBox(px, ceil * 0.5, pz, sx, ceil, sz, SURFACE.PLASTER);
    }
    const headerH = ceil - 2.25;
    const hw = wdef.axis === 'x' ? gap : wdef.sx;
    const hd = wdef.axis === 'x' ? wdef.sz : gap;
    detail.addBox(wdef.px, ceil - headerH * 0.5, wdef.pz, hw, headerH, hd, outerOpts);
    builder.addCollisionBox(wdef.px, ceil - headerH * 0.5, wdef.pz, hw, headerH, hd, SURFACE.PLASTER);
    const trim = { layer: LAYER.METAL_PAINTED, tint: [1.5, .66, .24], wear, uvScale: 1.4 };
    const u = (facade.width-gap)/2;
    block(detail, facade, u-.1, 2.25, gap+.2, .16, 0, .12, trim);
    for (const jamb of [u-.1,u+gap]) block(detail, facade, jamb, 0, .1, 2.25, 0, .09, trim);
    entrances.push({ x: wdef.px, z: wdef.pz, side: wdef.side });
  }

  // The segmented shell already has interior faces. A second, continuous
  // lining here would hide the doorways from inside the room.
  detail.addBox(cx, ceil - 0.03, cz, iw, 0.06, id, {
    layer: LAYER.CONCRETE, tint: [0.5, 0.49, 0.47], wear: 0.85, uvScale: 0.6
  });

  // interior dressing: shelving, a counter, hanging cloth, a stair stub
  const props = rng.int(2, 4);
  for (let i = 0; i < props; i++) {
    const px = rng.range(ix0 + 0.7, ix1 - 0.7);
    const pz = rng.range(iz0 + 0.7, iz1 - 0.7);
    const kind = rng.next();
    if (kind < 0.4) {
      for (let sIdx = 0; sIdx < 3; sIdx++) {
        detail.addBox(px, 0.5 + sIdx * 0.62, pz, 1.5, 0.06, 0.42, { rotY: rng.range(0, 3.14), layer: LAYER.WOOD, tint: [0.6, 0.5, 0.38], wear: 0.8, uvScale: 1.2 });
      }
    } else if (kind < 0.7) {
      detail.addBox(px, 0.45, pz, 1.7, 0.9, 0.6, { rotY: rng.range(0, 3.14), layer: LAYER.WOOD, tint: [0.55, 0.45, 0.34], wear: 0.85, uvScale: 1.1 });
      builder.addCollisionBox(px, 0.45, pz, 1.7, 0.9, 0.7, SURFACE.WOOD);
    } else {
      detail.addBox(px, 0.55, pz, 0.7, 1.1, 0.7, { rotY: rng.range(0, 3.14), layer: LAYER.SANDBAG, tint: [0.9, 0.85, 0.75], wear: 0.9, uvScale: 1.0 });
      builder.addCollisionBox(px, 0.55, pz, 0.8, 1.1, 0.8, SURFACE.SANDBAG);
    }
  }

  return { x0: ix0, z0: iz0, x1: ix1, z1: iz1, ceil, entrances, center: { x: cx, z: cz }, walkable: true };
}
