import { test, expect } from '@playwright/test';
import { Vector3 } from 'three';
import { BVH, TriangleSoup, SURFACE } from '../src/physics/BVH.js';
import { CharacterController } from '../src/physics/CharacterController.js';

test('contact slots exclude unrelated faces in the same leaf and include touching bounds', () => {
  const soup = new TriangleSoup();
  for (let i = 0; i < 4; i++) {
    soup.addTriangle(i, 0, 0, i, 1, 0, i, 1, 1, SURFACE.CONCRETE);
  }
  const tree = new BVH(soup);
  const hits = [];
  tree.overlapBox(1, 0, 0, 2, 1, 1, tri => hits.push(tri));
  expect(hits).toEqual([1, 2]);
  tree.overlapBox(.1, 0, 0, .9, 1, 1, tri => hits.push(tri));
  expect(hits).toHaveLength(2);
});

test('a sliding capsule stays grounded along cover across adjacent floor seams', () => {
  const soup = new TriangleSoup();
  for (let i = -2; i < 8; i++) {
    soup.addBox(new Vector3(i + .5, -.5, 0), new Vector3(1, 1, 5), null, SURFACE.CONCRETE);
  }
  soup.addBox(new Vector3(3, 1, 1.5), new Vector3(10, 2, 1), null, SURFACE.METAL);
  const actor = new CharacterController(new BVH(soup));
  const step = new Vector3(.03, -.002, .02);
  actor.position.set(0, .008, 0);
  let grounded = 0;
  for (let tick = 0; tick < 200; tick++) {
    actor.velocity.copy(step).multiplyScalar(120);
    actor.move(1 / 120, step);
    if (actor.grounded) grounded++;
  }
  expect(grounded).toBe(200);
  // Seam correction may displace the capsule by up to one skin width.
  // The downward probe snaps the feet back to the floor itself.
  expect(Math.abs(actor.position.x - 6)).toBeLessThan(.008);
  expect(actor.position.z).toBeCloseTo(1 - actor.radius - .008, 3);
  expect(actor.position.y).toBeCloseTo(0, 6);
});

test('street collision is shared but mode geometry is isolated even after storage grows', () => {
  const soup = new TriangleSoup(1);
  function wall(x, surface) {
    soup.addTriangle(x, 0, 0, x, 1, 0, x, 1, 1, surface);
  }
  wall(6, SURFACE.CONCRETE);
  const street = new BVH(soup);
  wall(3, SURFACE.METAL);
  const duel = new BVH(soup, 1, street);
  wall(1, SURFACE.WOOD);
  const towers = new BVH(soup, 2, street);
  const origin = new Vector3(0, .5, .25), dir = new Vector3(1, 0, 0);
  for (const [tree, x, surface, ids] of [
    [street, 6, SURFACE.CONCRETE, [0]], [duel, 3, SURFACE.METAL, [0,1]], [towers, 1, SURFACE.WOOD, [0,2]]
  ]) {
    const hit = tree.raycast(origin, dir, 10);
    expect([hit.t, hit.surface, hit.triIndex]).toEqual([x, surface, ids.at(-1)]);
    expect(tree.bounds.min.x).toBe(x);
    expect(tree.bounds.max.x).toBe(6);
    const found = [];
    tree.overlapBox(0, 0, 0, 10, 1, 1, i => found.push(i));
    expect(found).toEqual(ids);
    expect(tree.occluded(origin, new Vector3(x - .1, .5, .25))).toBe(false);
  }
  expect(duel.raycast(new Vector3(4,.5,.25), dir, 10).surface).toBe(SURFACE.CONCRETE);
});
