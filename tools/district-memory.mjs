// Run in a fresh process with node --expose-gc tools/district-memory.mjs.
// Keep the builders reachable to isolate staging from renderer uploads.
// These are checkpoints, not a browser memory peak or GPU allocation.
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
global.gc();
sample('held');
console.log(JSON.stringify({
  node: process.version, seed: WORLD_SEED, batches: batches.length, cells: cells.length,
  vertices: batches.reduce((total, batch) => total + batch.vertexCount, 0),
  triangles: soup.count, nodes: tree.nodesUsed, nodeCapacity: tree.nodeLeft.length,
  cellDigest: hash.digest('hex'), checkpoints
}, null, 2));
