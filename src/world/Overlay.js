import * as THREE from 'three';
import { BVH, TriangleSoup } from '../physics/BVH.js';
import { GeometryBuilder } from './GeometryBuilder.js';

// Keep the street collision tree and its baked nav grid untouched between rounds.
export function buildOverlay(world, name, populate) {
  const base = world.soup;
  const soup = new TriangleSoup(base.count + 2048);
  soup.positions.set(base.positions.subarray(0, base.count * 9));
  soup.surfaces.set(base.surfaces.subarray(0, base.count));
  soup.count = base.count;
  const batch = new GeometryBuilder(soup, name);
  populate(batch);
  const mesh = new THREE.Mesh(batch.build(), world.staticMaterial);
  world.applyShelter?.(mesh.geometry);
  world.scene.add(mesh);
  world.meshes.push(mesh);
  return { mesh, bvh: new BVH(soup) };
}
