import * as THREE from 'three';
import models from './field/models.json' with { type: 'json' };

// Each mesh starts with vertex count and byte stride. Positions are signed
// 16-bit, normals signed 8-bit and UVs unsigned 16-bit. Skinned vertices
// carry a second joint index and a blend weight.
export const inverseBind = models.inverseBind.map(m => new THREE.Matrix4().fromArray(m));
const bind = inverseBind.map(m => m.clone().invert());
const bindNormal = bind.map(m => new THREE.Matrix3().getNormalMatrix(m));

const decoded = new Map();
// The district has been copied into immutable cell buffers. Later
// operator and weapon builds populate their own entries on demand.
export function clearModelCache() {
  decoded.clear();
}

function readMesh(name) {
  if (decoded.has(name)) return decoded.get(name);
  const bytes = Uint8Array.from(atob(models[name]), c => c.charCodeAt(0));
  const data = new DataView(bytes.buffer);
  const count = data.getUint16(0, true), stride = data.getUint16(2, true);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  // Byte 9 holds a joint on skinned meshes and baked occlusion on props.
  const joints = new Uint8Array(count);
  const visibility = new Float32Array(count);
  const blend = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    const k = 4 + i * stride;
    for (let j = 0; j < 3; j++) {
      positions[i * 3 + j] = data.getInt16(k + j * 2, true) / 30000;
      normals[i * 3 + j] = data.getInt8(k + 6 + j) / 127;
    }
    visibility[i] = stride === 16 ? 1 : 1 - bytes[k + 9] / 255;
    if (stride === 16) {
      joints[i] = bytes[k + 9];
      blend[i * 2] = bytes[k + 14];
      blend[i * 2 + 1] = bytes[k + 15];
    }
    uv[i * 2] = data.getUint16(k + 10, true) / 65535;
    uv[i * 2 + 1] = data.getUint16(k + 12, true) / 65535;
  }
  // Project the truck's shared black trim swatch onto a spare corner
  // of its atlas. Both halves of the fascia use the same lamp assembly.
  if (name === 'pickup') {
    for (let i = 0; i < count; i++) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      if (z < .46 || y < -.16 || Math.abs(uv[2*i] - .1) > .001 || Math.abs(uv[2*i+1] - .3) > .001) continue;
      uv[2*i] = .44 + Math.abs(x) * 1.24;
      uv[2*i+1] = .82 + (y + .124) * .78;
    }
  }
  // Bark uses repeating coordinates packed into the unsigned UV range.
  if (name === 'trunk' || name === 'thorns') {
    for (let i = 0; i < uv.length; i++) uv[i] = (uv[i] - .5) * 24;
  }
  const index = new Uint16Array(bytes.buffer, 4 + count * stride);
  // Window panes in the four housing kits are quads with a single glass
  // swatch. Give each its own 0–1 coordinates in the unused negative UV
  // range so room depth and the reveal follow the actual frame.
  if (name.startsWith('bay')) {
    for (let i = 0; i + 3 < count; i += 4) {
      if (Math.abs(uv[2*i] - .016) > .0001 || Math.abs(uv[2*i+1] - .016) > .0001) break;
      uv.set([-1,-1, -2,-1, -2,-2, -1,-2], 2*i);
    }
  }
  const mesh = { count, positions, normals, uv, joints, visibility, blend, index };
  decoded.set(name, mesh);
  return mesh;
}

// Bake props into the same spatial batches as their neighbours. Mesh
// triangles never enter the collision BVH or the navigation grid.
export function addModel(builder, name, layer, center, size, yaw, tint = [1, 1, 1]) {
  const transform = new THREE.Matrix4().makeRotationY(yaw)
    .scale(new THREE.Vector3(...size)).setPosition(...center);
  builder.pushTransform(transform);
  const variation = name.startsWith('bay') ? Math.abs(Math.sin(center[0]*71 + center[1]*43 + center[2]*13)) : 0;
  append(builder, readMesh(name), layer, tint, false, variation);
  builder.popTransform();
}

function append(builder, mesh, layer, tint, skinned, variation = 0) {
  const start = builder.vertexCount;
  const { positions: p, normals: n, uv, index } = mesh;
  const shaded = [0, 0, 0];
  for (let i = 0; i < mesh.count; i++) {
    const j = 3 * i;
    if (skinned) builder.setBone(mesh.joints[i]);
    for (let c = 0; c < 3; c++) shaded[c] = tint[c] * mesh.visibility[i];
    builder._pushVertex(p[j], p[j+1], p[j+2], n[j], n[j+1], n[j+2],
      uv[i * 2], uv[i * 2 + 1], layer, shaded, uv[i * 2] <= -1 ? variation : .18);
  }
  for (const vertex of index) builder.index.push(vertex + start);
  builder.triangleCount += index.length / 3;
}

export function finishOperator(builder, distant, layer, tint) {
  const body = readMesh(distant ? 'scout' : 'suit');
  const first = builder.vertexCount;
  append(builder, body, layer, tint, true);
  const geometry = builder.build();
  // Move rigid equipment from joint space into the body's common bind
  // pose once. Both detail levels now need just one palette per character.
  const { position, normal, aBone } = geometry.attributes;
  const v = new THREE.Vector3();
  for (let i = 0; i < first; i++) {
    const joint = aBone.getX(i);
    v.fromBufferAttribute(position, i).applyMatrix4(bind[joint]);
    position.setXYZ(i, v.x, v.y, v.z);
    v.fromBufferAttribute(normal, i).applyMatrix3(bindNormal[joint]).normalize();
    normal.setXYZ(i, v.x, v.y, v.z);
  }
  const blend = new Uint8Array(builder.vertexCount * 2);
  blend.set(body.blend, first * 2);
  geometry.setAttribute('aBlend', new THREE.BufferAttribute(blend, 2));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}
