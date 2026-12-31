import * as THREE from 'three';
import { BVH } from '../physics/BVH.js';
import { GeometryBuilder } from './GeometryBuilder.js';

// Keep the street collision tree and its baked nav grid untouched between rounds.
export function buildOverlay(world, name, populate) {
  const { soup } = world;
  const street = world.streetBvh ??= new BVH(soup);
  const first = soup.count;
  const batch = new GeometryBuilder(soup, name);
  populate(batch);
  const mesh = new THREE.Mesh(batch.build(true), world.staticMaterial);
  world.applyShelter?.(mesh.geometry);
  world.scene.add(mesh);
  world.meshes.push(mesh);
  return { mesh, bvh: new BVH(soup, first, street) };
}
