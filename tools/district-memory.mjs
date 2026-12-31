// Run in a fresh process with node --expose-gc tools/district-memory.mjs.
// Keep all source batches reachable to isolate staging from renderer uploads.
// These are checkpoints, not a browser memory peak or GPU allocation.
import { Scene } from 'three';
import { buildDuel } from '../src/world/Duel.js';
import { buildTowers } from '../src/world/Towers.js';
import { createHash } from 'node:crypto';
import { MapGenerator } from '../src/world/MapGenerator.js';
import { staticCells } from '../src/world/World.js';
import { WORLD_SEED } from '../src/core/SeededRandom.js';
import { BVH } from '../src/physics/BVH.js';

if (!global.gc) throw new Error('Run with node --expose-gc');
global.gc();
const start = performance.now();
const checkpoints = [];
function sample(stage) {
  const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
  checkpoints.push({ stage, elapsedMs: Math.round(performance.now() - start),
    rss, heapUsed, arrayBuffers, heapAndBuffers: heapUsed + arrayBuffers });
}

sample('initial');
const { batches, soup } = new MapGenerator(WORLD_SEED).generate();
sample('generated');
const tree = new BVH(soup);
const cells = batches.flatMap(batch => staticCells(batch));
sample('built');
const hash = createHash('sha256');
for (const geometry of cells) {
  for (const attribute of [...Object.values(geometry.attributes), geometry.index]) {
    hash.update(attribute.array);
  }
}
// Give V8's backing store sweeper a turn before reading arrayBuffers.
global.gc();
await new Promise(resolve => setImmediate(resolve));
global.gc();
sample('held');

// Count each backing store once across all cached modes. Exclude the
// renderer and nav grids, which have separate lifetimes and owners.
const world = { soup, streetBvh: tree, scene: new Scene(), meshes: [] };
const collisions = {};
const buffers = new Set();
for (const [name, bvh] of [
  ['street', tree], ['duel', buildDuel(world).bvh], ['towers', buildTowers(world).bvh]
]) {
  let bytes = 0;
  for (const value of [...Object.values(bvh), bvh.soup.positions, bvh.soup.surfaces]) {
    if (!ArrayBuffer.isView(value) || buffers.has(value.buffer)) continue;
    bytes += value.buffer.byteLength;
    buffers.add(value.buffer);
  }
  collisions[name] = { triangles: bvh.buildStats.triangles, additionalBytes: bytes };
}
console.log(JSON.stringify({
  node: process.version, seed: WORLD_SEED, batches: batches.length, cells: cells.length,
  vertices: batches.reduce((total, batch) => total + batch.attributes.position.count, 0),
  triangles: tree.buildStats.triangles, nodes: tree.nodesUsed, nodeCapacity: tree.nodeLeft.length,
  cellDigest: hash.digest('hex'), collisions, checkpoints
}, null, 2));
