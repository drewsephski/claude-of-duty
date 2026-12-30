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
