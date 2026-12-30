import * as THREE from 'three';
import { NavGrid } from '../ai/NavGrid.js';
import { addModel } from '../assets/FieldModels.js';
import { SeededRandom } from '../core/SeededRandom.js';
import { SURFACE } from '../physics/BVH.js';
import { LAYER } from './MaterialLibrary.js';
import { buildOverlay } from './Overlay.js';
import { jerseyBarrier } from './Props.js';

// Put the north gate behind the parked truck and clear of the cross street.
const north = -26, south = 13;
const center = (north + south) / 2;
const steel = { layer: LAYER.METAL_RUST, wear: .85, tint: [.52, .51, .45] };
const stripe = { layer: LAYER.METAL_PAINTED, wear: .9, tint: [1.85, .49, .11] };
const shutter = { layer: LAYER.METAL_PAINTED, tint: [.41, .52, .56], collide: true };

function encloseMarket(b, barriers) {
  // Derive the four occlusion rectangles from the actual solid shutters.
  function gate(x, y, z, width, height, depth) {
    b.addBox(x, y, z, width, height, depth, shutter);
    barriers.push({
      x0: x - width / 2, x1: x + width / 2, z0: z - depth / 2, z1: z + depth / 2,
      floor: y - height / 2 + .05, height: y + height / 2
    });
  }
  const rng = new SeededRandom(71);
  for (const side of [-1, 1]) {
    // Cap the gaps between buildings and close the two ends of the lane.
    gate(side * 10.3, 1.6, center, .56, 3.6, south - north);
    const z = side > 0 ? south : north;
    gate(0, 1.65, z, 21, 3.7, .28);
    for (let x = -10; x <= 10; x += .25) {
      const post = x % 5 === 0;
      b.addBox(x, 1.65, z - side * .14, post ? .16 : .048, 3.7, post ? .28 : .06, steel);
    }
    b.addBox(0, 3.5, z, 21, .17, .48, steel);
    b.addBox(0, 1.12, z - side * .19, 20, .24, .05, stripe);
    jerseyBarrier(b, side * 1.55, 0, side > 0 ? 5 : -16, .12, rng, 2.7);
    // Head-high freight blocks the opening sight line, with a route on either side.
    for (let level = 0; level < 2; level++) {
      const x = side * .57, y = level + .5, yaw = level * .04;
      addModel(b, 'crate', LAYER.CRATE, [x, y, -5], [1.14, 1, 1.3], yaw);
      b.addCollisionBox(x, y, -5, 1.14, 1, 1.3, SURFACE.WOOD, yaw);
    }
  }
}

export function buildDuel(world) {
  const barriers = [];
  const overlay = buildOverlay(world, 'duel', b => encloseMarket(b, barriers));
  // Populate depth from the enclosure before shading streets behind it.
  overlay.mesh.renderOrder = -1;
  const nav = new NavGrid(overlay.bvh, { min: { x: -10, z: north }, max: { x: 10, z: south } }, {
    playBounds: { x0: -8.9, x1: 8.9, z0: north + 1.3, z1: south - 1.3 }
  }).bake();

  // Bake the shortlist from the connected floor, leaving enough clearance
  // to step sideways. No blind fallback to a spawn outside the gates.
  const floor = [];
  for (let i = 0; i < nav.spawnable.length; i++) {
    if (!nav.spawnable[i] || nav.clearance[i] < .8 || nav.height[i] > .35) continue;
    floor.push(new THREE.Vector3(nav.worldX(i % nav.w), nav.height[i] + .05, nav.worldZ(Math.floor(i / nav.w))));
  }
  if (!floor.length) throw new Error('No walkable duel spawn');

  const eye = new THREE.Vector3(), target = new THREE.Vector3();
  function spawn(rng, opponent) {
    const enemy = opponent?.alive ? opponent.position : null;
    if (enemy) opponent.getEyePosition(eye);
    let best = floor[0], bestScore = -Infinity;
    for (const p of floor) {
      // Open at the south end. On later lives prefer cover at 14+ metres.
      const distance = enemy ? p.distanceTo(enemy) : p.z - Math.abs(p.x);
      let score = Math.min(26, distance) + rng.next() * 6;
      if (enemy && distance >= 14) {
        if (score + 14 <= bestScore) continue;
        target.copy(p).y += 1.55;
        if (overlay.bvh.occluded(eye, target)) score += 14;
      }
      if (score > bestScore) { best = p; bestScore = score; }
    }
    return best;
  }
  return { ...overlay, nav, spawn, center, barriers };
}
