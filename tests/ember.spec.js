import { test, expect } from '@playwright/test';
import { Vector2, Vector3 } from 'three';
import { SeededRandom } from '../src/core/SeededRandom.js';
import { BVH, RayHit, TriangleSoup } from '../src/physics/BVH.js';
import { GeometryBuilder } from '../src/world/GeometryBuilder.js';
import { staticCells } from '../src/world/World.js';
import { bakeContacts } from '../src/world/ContactMap.js';
import { crateStack } from '../src/world/Props.js';
import { Weapon } from '../src/weapons/Weapon.js';
import { MotionBuffer } from '../src/net/MotionBuffer.js';

test('paged district attributes preserve fractional layers, normals and packed finishes across cells', () => {
  function cells(packed) {
    const batch = new GeometryBuilder(null, 'ground', packed);
    batch.addGroundGrid(-35, -35, 35, 35, 96, (x, z) => .02 * x * z, {
      collide: false, layerFn: (x, z) => z > 34 ? 9.125 : 9,
      tintFn: (x, z) => [.71, 1 + x / 100, 1 + z / 100], wear: .23
    });
    if (packed) expect(batch.layer.length).toBeLessThanOrEqual(4096);
    return staticCells(batch.build(true));
  }
  const reference = cells(false), actual = cells(true);
  expect(actual.map(g => g.name)).toEqual(reference.map(g => g.name));
  const bytes = attr => Buffer.from(attr.array.buffer, attr.array.byteOffset, attr.array.byteLength);
  for (const [i, mesh] of actual.entries()) {
    const expected = reference[i];
    expect(mesh.boundingBox.equals(expected.boundingBox)).toBe(true);
    expect(bytes(mesh.index).equals(bytes(expected.index))).toBe(true);
    expect(mesh.attributes.aLayer.array).toBeInstanceOf(Float32Array);
    for (const [key, attribute] of Object.entries(mesh.attributes)) {
      expect(bytes(attribute).equals(bytes(expected.attributes[key]))).toBe(true);
    }
  }
});

test('compacted tree retains hits from both ends and releases unused backing storage', () => {
  const soup = new TriangleSoup();
  for (let i = 0; i < 1500; i++) soup.addTriangle(i, 0, 0, i, 0, 1, i + 1, 0, 0, 0);
  const tree = new BVH(soup);
  for (const [buffer, stride] of [[tree.nodeLeft, 1], [tree.nodeCount, 1], [tree.nodeBounds, 6]]) {
    expect(buffer.buffer.byteLength).toBe(tree.nodesUsed * stride * 4);
  }
  for (const i of [0, 750, 1499]) {
    const result = tree.raycast(new Vector3(i + .2, 1, .2), new Vector3(0, -1, 0), 2, new RayHit());
    expect(result.hit).toBe(true);
    expect(result.t).toBe(1);
  }
});

test('wall contacts soften with height above ground and widen with wall height', () => {
  const wall = (x, low, high) => ({
    attributes: { position: { array: [x, low, -1, x, low, 1, x, high, 1] } },
    index: { array: [0, 1, 2] }
  });
  const bounds = new Vector2();
  const map = bakeContacts([wall(-2, 0, .18), wall(0, 0, 3), wall(2, .28, 3)], bounds, []);
  const { width, height, data } = map.image;
  const at = (x, pixel) => data[4 * (height / 2 * width + width / 2 + x * width / bounds.x + pixel)];
  expect(at(0, 3)).toBeGreaterThan(at(-2, 3));
  expect(at(0, 0)).toBeGreaterThan(at(2, 0));
  expect(at(0, 5)).toBe(0);
});

test('each crate centre rests inside the box below, including four-high street cover', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const builder = new GeometryBuilder();
    const boxes = [];
    builder.addCollisionBox = (x, y, z, w, h, d) => boxes.push({ x, y, z, w, h, d });
    crateStack(builder, 0, 0, 0, .5, new SeededRandom(seed), 4);
    expect(boxes).toHaveLength(4);
    for (let i = 1; i < boxes.length; i++) {
      const a = boxes[i - 1], b = boxes[i];
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(Math.min(a.w, a.d) / 2);
      expect(b.y - b.h / 2).toBeCloseTo(a.y + a.h / 2, 7);
    }
  }
});

test('hip and ADS accuracy follow actual stance and ignore transient ground contact loss', () => {
  for (const adsBlend of [0, 1]) {
    const player = { adsBlend, controller: { grounded: true }, velocity: new Vector3(), speedNorm: .3, stanceBlend: 0 };
    const weapon = new Weapon({ player, viewModel: {}, combat: {} });
    const standing = weapon.currentSpread();
    player.crouched = true;
    expect(weapon.currentSpread()).toBe(standing);
    player.stanceBlend = .5;
    const half = weapon.currentSpread();
    player.stanceBlend = 1;
    const crouched = weapon.currentSpread();
    expect(crouched).toBeLessThan(standing);
    expect(half).toBeCloseTo((standing + crouched) / 2, 8);
    player.controller.grounded = false;
    player.airborneFor = 1 / 120;
    expect(weapon.currentSpread()).toBe(crouched);
    player.velocity.y = 4;
    const jump = weapon.currentSpread();
    player.velocity.y = -1;
    player.airborneFor = .04;
    expect(weapon.currentSpread()).toBeGreaterThan(crouched);
    expect(weapon.currentSpread()).toBeLessThan(jump);
    player.airborneFor = .1;
    expect(weapon.currentSpread()).toBe(jump);
  }
});

function anchor(stamp) {
  return { stamp, p: [2, 0, 1], v: [0, 0, 0], yaw: 0, pitch: 0, lean: 0, reload: -1, grounded: true };
}

test('stationary recovery accepts only the fresh timestamp after a queued burst or outage', () => {
  for (const burst of [true, false]) {
    const buffer = new MotionBuffer();
    buffer.push(anchor(0), 1);
    buffer.sample(0);
    for (let i = 1; i <= (burst ? 13 : 2); i++) buffer.push(anchor(i / 40), 1.35);
    buffer.push(anchor(.35), 1.35);
    expect(buffer.sourceStamp).toBe(-1);
    expect(buffer.sample(1 / 120).sourceStamp).toBe(.35);
    expect(buffer.push(anchor(.3), 1.4)).toBe(false);
  }
});

test('intervening movement or a pose change still requires a display-only recovery', () => {
  for (const change of [{ p: [2.1, 0, 1] }, { yaw: .1 }, { lean: .1 }, { crouch: true },
    { reload: .1 }, { grounded: false }, { aiming: true }, { v: [.5, 0, 0] }]) {
    const buffer = new MotionBuffer();
    buffer.push(anchor(0), 1);
    buffer.sample(0);
    buffer.push({ ...anchor(.025), ...change }, 1.025);
    buffer.push(anchor(.05), 1.05);
    buffer.push(anchor(.45), 1.45);
    expect(buffer.sample(1 / 120).sourceStamp).toBe(-1);
  }
});

test('paged terrain retains global indices and exact collision past 65,535 vertices', () => {
  const soup = new TriangleSoup();
  const builder = new GeometryBuilder(soup, 'ground', true);
  builder.addGroundGrid(0, 0, 256, 256, 256, (x, z) => .0625 * (x + z));
  const geometry = builder.build(true);
  expect(geometry.index.array).toBeInstanceOf(Uint32Array);
  expect(geometry.index.array.at(-1)).toBe(257 * 257 - 1);
  expect(soup.count).toBe(256 * 256 * 2);
  const positions = geometry.attributes.position.array;
  let mismatch = -1;
  for (let i = 0; i < geometry.index.count; i++) {
    const p = geometry.index.array[i] * 3;
    for (let c = 0; c < 3; c++) {
      if (soup.positions[3*i+c] !== positions[p+c]) mismatch = i;
    }
  }
  expect(mismatch).toBe(-1);
});
