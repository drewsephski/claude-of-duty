import * as THREE from 'three';
import { BVH, TriangleSoup } from '../physics/BVH.js';
import { GeometryBuilder } from './GeometryBuilder.js';
import { LAYER } from './MaterialLibrary.js';

export const NEST = new THREE.Vector3(0, 18, 32);
export const POSTS = [
  new THREE.Vector3(-22, 19, -21),
  new THREE.Vector3(0, 21, -42),
  new THREE.Vector3(22, 17, -14)
];

const concrete = { layer: LAYER.CONCRETE, collide: true, wear: 0.86 };
const steel = { ...concrete, layer: LAYER.METAL_RUST, tint: [0.48, 0.46, 0.4] };
const paint = { ...concrete, collide: false, layer: LAYER.METAL_PAINTED, tint: [1.8, 0.46, 0.18] };
const trim = { ...steel, collide: false, tint: [0.31, 0.34, 0.36] };
const plaster = { ...concrete, layer: LAYER.PLASTER_BEIGE };

function tower(b, { x, y, z }, home) {
  const w = home ? 10 : 7, front = home ? -1 : 1;
  const box = (dx, dy, dz, width, height, depth, material = concrete) =>
    b.addBox(x + dx, y + dy, z + dz * front, width, height, depth, material);
  box(0, -y / 2, 0, w - 1, y, 5);
  box(0, -0.23, 0, w, 0.46, 6);
  box(0, -0.32, 0, w + 0.04, 0.18, 6.04, paint);
  box(0, 0.54, 2.84, w, 1.08, 0.32);
  box(0, 1.08, 2.84, w, 0.06, 0.36, steel);
  box(0, 1.5, -2.86, w, 3, 0.28, plaster);
  box(0, 3.14, 0, w + 0.5, 0.28, 6.45);
  box(0, 3.27, 0, w + 0.56, 0.11, 6.5, steel);
  // Exposed frame, sill edging and radio equipment. The small fittings
  // share the structural mesh but stay out of the collision tree.
  box(0, 2.9, 2.83, w, 0.2, 0.4, trim);
  box(0, 0.9, 3.01, w, 0.15, 0.024, paint);
  box(0, 0.99, 2.67, w, 0.055, 0.028, trim);
  box(-w * 0.28, 3.66, -0.8, 1.33, 0.68, 0.88, trim);
  for (let i = 0; i < 4; i++) {
    box(-w * 0.28, 3.45 + i * 0.135, -0.33, 1.15, 0.058, 0.085, { ...plaster, collide: false });
  }
  for (const side of [-1, 1]) {
    const edge = side * (w / 2 - 0.16);
    box(edge, 0.77, 0, 0.32, 1.54, 6);
    box(edge, 1.5, 2.82, 0.32, 3, 0.36, steel);
    box(edge, 1.5, -1.2, 0.32, 3, 3.6);
    box(edge, 1.64, 2.82, 0.34, 0.38, 0.38, paint);
    for (let i = 0; i < 4; i++) {
      box(edge * 0.76, -1.7 - i * 3.4, 2.51, 0.58, 1.13, 0.06, steel);
    }
    if (home) {
      box(2.9 * side, 1.5, 2.68, 1.55, 3, 0.6);
      box(2.16 * side, 1.5, 2.38, 0.12, 3, 0.08, trim);
      for (let i = 0; i < 3; i++) box(2.16 * side, 1.26 + 0.17 * i, 2.38, 0.13, 0.08, 0.09, paint);
    } else {
      box(edge * 0.9, -y / 2, 2.51, 0.21, y, 0.2, trim);
      box(edge * 0.79, 1.51, 3.1, 0.36, 4.12, 0.24, trim);
      box(edge * 0.79, 2.39, 3.1, 0.38, 0.57, 0.26, paint);
    }
  }
  box(w * 0.31, 5.1, -1, 0.09, 3.8, 0.09, steel);
  for (let i = 0; i < 3; i++) box(w * 0.31, 6.8 - i * 0.33, -1, 1 + i * 0.4, 0.05, 0.05, steel);
}

// Keep the street collision tree and its baked nav grid untouched between rounds.
export function buildTowers(world) {
  const base = world.soup;
  const soup = new TriangleSoup(base.count + 2048);
  soup.positions.set(base.positions.subarray(0, base.count * 9));
  soup.surfaces.set(base.surfaces.subarray(0, base.count));
  soup.count = base.count;
  const batch = new GeometryBuilder(soup, 'watchtowers');
  tower(batch, NEST, true);
  for (const post of POSTS) tower(batch, post, false);
  const mesh = new THREE.Mesh(batch.build(), world.staticMaterial);
  world.scene.add(mesh);
  world.meshes.push(mesh);
  return { mesh, bvh: new BVH(soup) };
}
