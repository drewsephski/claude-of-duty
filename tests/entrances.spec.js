import { test, expect } from '@playwright/test';
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { SeededRandom } from '../src/core/SeededRandom.js';
import { generateBuilding } from '../src/world/Buildings.js';
import { GeometryBuilder } from '../src/world/GeometryBuilder.js';

test('walkable doorways have clear sight lines through both sides of the facade', () => {
  const material = new MeshBasicMaterial({ side: DoubleSide });
  for (let side = 0; side < 4; side++) {
    const builder = new GeometryBuilder();
    const detail = new GeometryBuilder();
    const { interior } = generateBuilding({
      builder, detail, rng: new SeededRandom(100 + side), hollow: true,
      lot: { x0: -6, x1: 6, z0: -5, z1: 5 },
      openSides: [0, 1, 2, 3].map(i => i === side)
    });
    const meshes = [builder, detail].map(batch => new Mesh(batch.build(), material));
    const { x, z } = interior.entrances[0];
    const inward = new Vector3(-x, 0, -z).normalize();
    const outside = new Vector3(x, 1.5, z).addScaledVector(inward, -0.4);
    const ray = new Raycaster(outside, inward, 0, 0.8);
    expect(ray.intersectObjects(meshes)).toHaveLength(0);
    // The lintel above that same entry must still be solid.
    ray.ray.origin.y = 2.6;
    expect(ray.intersectObjects(meshes).length).toBeGreaterThan(0);
    for (const mesh of meshes) mesh.geometry.dispose();
  }
  material.dispose();
});
