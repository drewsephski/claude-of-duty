import { releaseAfterUpload, releaseDistrictAfterUpload } from './GeometryBuilder.js';
import { installStaticCulling } from './StaticVisibility.js';
import { WORLD_VERT, CANOPY_DEPTH } from '../render/shaders/world.glsl.js';
import * as THREE from 'three';
import { bakeContacts, bakeSkyline, bakeShelter } from './ContactMap.js';
import { buildDuel } from './Duel.js';
import { buildTowers } from './Towers.js';
import { BVH } from '../physics/BVH.js';
import { MapGenerator, MAP, groundHeightAt } from './MapGenerator.js';
import { ClothSystem, CableSystem } from './ClothSystem.js';

// Separate index buffers let the camera and each shadow cascade discard
// sections of the map-wide meshes. All cells share the vertex upload.
export function staticCells(batch, applyShelter = null) {
  const source = batch.build(true);
  applyShelter?.(source);
  releaseAfterUpload(source);
  if (!['props', 'ground', 'foliage', 'perimeter', 'clutter', 'market'].includes(batch.name)) return [source];
  // Distant scenery never casts into the playable area. Coarser cells
  // amortize draw submission while retaining tight bounds on each batch.
  const cellSize = batch.name === 'perimeter' ? 64 : batch.name === 'ground' ? 32 : 20;
  const cells = new Map();
  const point = new THREE.Vector3();
  const { position } = source.attributes;
  const indices = source.index.array;
  // Adjacent triangles usually share a cell. Only allocate and hash a
  // new coordinate key when crossing a boundary.
  let cell;
  for (let i = 0; i < indices.length; i += 3) {
    point.fromBufferAttribute(position, indices[i]);
    const x = Math.floor(point.x / cellSize), z = Math.floor(point.z / cellSize);
    if (!cell || cell.x !== x || cell.z !== z) {
      const key = x + ':' + z;
      cell = cells.get(key);
      if (!cell) {
        cell = { x, z, indices: [], bounds: new THREE.Box3() };
        cells.set(key, cell);
      }
    }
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

    // Builders hold millions of boxed array entries. Keep map metadata,
    // but let the builders go once the shared GPU attributes exist.
    const { batches, ...metadata } = data;
    this.data = metadata;
    this.soup = data.soup;
    this.towers = null;
    this.duel = null;
    this.bvh = this.streetBvh = new BVH(data.soup);
    const tBvh = performance.now();

    const staticMat = this.factory.create({ name: 'world-static' });
    const extent = new THREE.Vector2();
    this.contacts = bakeContacts(batches, extent, data.coverPoints);
    this.skyline = bakeSkyline(data.buildings, extent);
    this.probes = bakeShelter(this.skyline);
    this.applyShelter = this.probes.apply;
    staticMat.uniforms.uSkyline = { value: this.skyline };
    staticMat.defines.STREET_CONTACTS = 1;
    staticMat.uniforms.uContactMap = { value: this.contacts };
    staticMat.uniforms.uContactExtent = { value: extent };
    this.staticMaterial = staticMat;
    const canopy = this.factory.create({ name: 'foliage', side: THREE.DoubleSide });
    canopy.defines.FOLIAGE = 1;
    this.canopyShadow = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
      defines: { ...canopy.defines, CANOPY_SHADOW: 1 },
      uniforms: canopy.uniforms, vertexShader: WORLD_VERT, fragmentShader: CANOPY_DEPTH
    });
    for (const batch of batches) {
      for (const geo of staticCells(batch, this.applyShelter)) {
        const leaves = batch.name === 'foliage';
        const mesh = new THREE.Mesh(geo, leaves ? canopy : staticMat);
        if (leaves) mesh.userData.shadowMaterial = this.canopyShadow;
        mesh.name = batch.name;
        // Skip the nearly flat road and distant skyline behind the solid boundary.
        mesh.userData.noShadow = batch.name === 'ground' || batch.name === 'perimeter';
        mesh.userData.building = batch.name.startsWith('block-');
        mesh.userData.nearShadow = mesh.userData.building ||
          ['props', 'market', 'plaza', 'clutter', 'foliage'].includes(batch.name);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.frustumCulled = true;
        this.scene.add(mesh);
        this.meshes.push(mesh);
      }
    }

    this.visibility = installStaticCulling(this.scene, this.meshes, data.buildings);

    // Keep building and street proxies separate. At native shadow density
    // the nearest cascade still needs the actual people, trees and props.
    this.shadowHulls = data.shadowRanges.map(([a, b], i) => {
      const geometry = new THREE.BufferGeometry();
      const vertices = data.soup.positions.subarray(a * 9, b * 9);
      geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
      const mesh = new THREE.Mesh(geometry, staticMat);
      mesh.name = i === 0 ? 'building-shadow-hull' : 'street-shadow-hull';
      mesh.userData.farShadow = true;
      mesh.userData.building = i === 0;
      mesh.visible = false;
      this.scene.add(mesh);
      return mesh;
    });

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
      vertices: batches.reduce((sum, batch) => sum + batch.vertexCount, 0),
      genMs: tGen - t0,
      bvhMs: tBvh - tGen,
      cover: data.coverPoints.length,
      cloth: data.cloth.length,
      cables: data.cables.length
    };
    return this;
  }

  setMode(id) {
    if (id === 'towers') this.towers ??= buildTowers(this);
    if (id === 'duel') this.duel ??= buildDuel(this);
    if (this.towers) this.towers.mesh.visible = id === 'towers';
    if (this.duel) this.duel.mesh.visible = id === 'duel';
    this.visibility.barriers = id === 'duel' ? this.duel.barriers : null;
    this.bvh = id === 'towers' ? this.towers.bvh : id === 'duel' ? this.duel.bvh : this.streetBvh;
  }

  update(dt, time) {
    this.time = time;
    this.cloth.update(dt, time);
    this.cables.update(dt, time);
  }

  /** Drop a point onto the ground/geometry; used for spawns and AI placement. */
  groundAt(x, z) { return groundHeightAt(x, z); }

  // Finish CPU consumers first, including the optional WebGPU light bake.
  // The compact skyline stays live for sampling and mode-specific geometry.
  releaseStagingAfterUpload() {
    for (const mesh of this.meshes) releaseDistrictAfterUpload(mesh.geometry);
    this.contacts.onUpdate = texture => {
      texture.image.data = null;
      texture.onUpdate = null;
    };
  }

  dispose() {
    for (const m of this.meshes) m.geometry.dispose();
    for (const hull of this.shadowHulls) hull.geometry.dispose();
    this.contacts.dispose();
    this.skyline.dispose();
    this.canopyShadow.dispose();
    this.cloth.dispose();
    this.cables.dispose();
  }
}

export { MAP, groundHeightAt };
