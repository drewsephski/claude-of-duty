import * as THREE from 'three';
import { bakeContacts } from './ContactMap.js';
import { buildTowers } from './Towers.js';
import { BVH } from '../physics/BVH.js';
import { MapGenerator, MAP, groundHeightAt } from './MapGenerator.js';
import { ClothSystem, CableSystem } from './ClothSystem.js';

// Separate index buffers let the camera and each shadow cascade discard
// sections of the two map-wide meshes. All cells share the vertex upload.
function staticCells(batch) {
  const source = batch.build();
  if (batch.name !== 'props' && batch.name !== 'ground') return [source];
  const cells = new Map();
  const point = new THREE.Vector3();
  const { position } = source.attributes;
  const indices = source.index.array;
  for (let i = 0; i < indices.length; i += 3) {
    point.fromBufferAttribute(position, indices[i]);
    const key = Math.floor(point.x / 32) + ':' + Math.floor(point.z / 32);
    if (!cells.has(key)) cells.set(key, { indices: [], bounds: new THREE.Box3() });
    const cell = cells.get(key);
    for (let j = i; j < i + 3; j++) {
      cell.indices.push(indices[j]);
      cell.bounds.expandByPoint(point.fromBufferAttribute(position, indices[j]));
    }
  }
  return Array.from(cells, ([key, cell]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.name = batch.name + ':' + key;
    for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr);
    geometry.setIndex(cell.indices);
    geometry.boundingBox = cell.bounds;
    geometry.boundingSphere = cell.bounds.getBoundingSphere(new THREE.Sphere());
    return geometry;
  });
}

/**
 * Owns everything static about the district: baked geometry, the collision
 * BVH, the wind-driven cloth and cable meshes, spawn points and cover data.
 */
export class World {
  constructor(materialFactory) {
    this.factory = materialFactory;
    this.scene = new THREE.Scene();
    this.scene.matrixAutoUpdate = false;
    this.meshes = [];
    this.time = 0;
  }

  build(seed) {
    const t0 = performance.now();
    const gen = new MapGenerator(seed);
    const data = gen.generate();
    const tGen = performance.now();

    this.data = data;
    this.soup = data.soup;
    this.towers = null;
    this.bvh = this.streetBvh = new BVH(data.soup);
    const tBvh = performance.now();

    const staticMat = this.factory.create({ name: 'world-static' });
    const extent = new THREE.Vector2();
    this.contacts = bakeContacts(data.batches, extent);
    staticMat.defines.STREET_CONTACTS = 1;
    staticMat.uniforms.uContactMap = { value: this.contacts };
    staticMat.uniforms.uContactExtent = { value: extent };
    this.staticMaterial = staticMat;
    for (const batch of data.batches) {
      for (const geo of staticCells(batch)) {
        const mesh = new THREE.Mesh(geo, staticMat);
        mesh.name = batch.name;
        // The gently crowned road receives shadows but has no elevated
        // silhouettes. Avoid resubmitting the full terrain grid per cascade.
        mesh.userData.noShadow = batch.name === 'ground';
        mesh.userData.nearShadow = batch.name.startsWith('block-') ||
          ['props', 'market', 'plaza', 'clutter'].includes(batch.name);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.frustumCulled = true;
        this.scene.add(mesh);
        this.meshes.push(mesh);
      }
    }

    const hull = new THREE.BufferGeometry();
    const ranges = data.shadowRanges.map(([a, b]) => data.soup.positions.subarray(a * 9, b * 9));
    const vertices = new Float32Array(ranges.reduce((n, r) => n + r.length, 0));
    let offset = 0;
    for (const range of ranges) {
      vertices.set(range, offset);
      offset += range.length;
    }
    hull.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    this.shadowHull = new THREE.Mesh(hull, staticMat);
    this.shadowHull.name = 'district-shadow-hull';
    this.shadowHull.userData.farShadow = true;
    this.shadowHull.visible = false;
    this.scene.add(this.shadowHull);

    const clothMat = this.factory.create({ name: 'world-cloth', side: THREE.DoubleSide });
    this.cloth = new ClothSystem(data.cloth, clothMat);
    this.cables = new CableSystem(data.cables, clothMat);
    this.scene.add(this.cloth.mesh, this.cables.mesh);

    this.spawns = data.spawns;
    this.coverPoints = data.coverPoints;
    this.interiors = data.interiors;
    this.bounds = data.bounds;
    this.buildings = data.buildings;
    this.playBounds = data.playBounds;

    this.stats = {
      triangles: data.triangleCount,
      drawBatches: this.meshes.length + 2,
      vertices: data.batches.reduce((sum, batch) => sum + batch.vertexCount, 0),
      genMs: tGen - t0,
      bvhMs: tBvh - tGen,
      cover: data.coverPoints.length,
      cloth: data.cloth.length,
      cables: data.cables.length
    };
    return this;
  }

  setTowers(enabled) {
    if (enabled) this.towers ??= buildTowers(this);
    if (this.towers) this.towers.mesh.visible = enabled;
    this.bvh = enabled ? this.towers.bvh : this.streetBvh;
  }

  update(dt, time) {
    this.time = time;
    this.cloth.update(dt, time);
    this.cables.update(dt, time);
  }

  /** Drop a point onto the ground/geometry; used for spawns and AI placement. */
  groundAt(x, z) { return groundHeightAt(x, z); }

  dispose() {
    for (const m of this.meshes) m.geometry.dispose();
    this.shadowHull.geometry.dispose();
    this.contacts.dispose();
    this.cloth.dispose();
    this.cables.dispose();
  }
}

export { MAP, groundHeightAt };
