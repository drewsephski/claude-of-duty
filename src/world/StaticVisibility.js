import * as THREE from 'three';

// World geometry is baked in district coordinates. Thin rows of buildings
// and flat street tiles have very loose bounding spheres, particularly in
// the sun's orthographic cameras. Test their actual boxes in each pass.
export function installStaticCulling(scene, meshes, buildings = []) {
  const cells = meshes.map(mesh => {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox.clone();
    if (mesh.name === 'foliage') bounds.expandByScalar(.1); // vertex wind
    return { mesh, bounds };
  });
  const walls = buildings.map(wall => ({
    wall, bounds: new THREE.Box3(new THREE.Vector3(wall.x0, 0, wall.z0),
      new THREE.Vector3(wall.x1, wall.height, wall.z1))
  }));
  const candidates = [];
  const stats = { visible: 0, occluded: 0, barriers: null };
  const projection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const culled = [];
  const shadowMasks = new WeakMap();
  // Respect the shadow pass's selection of hulls vs detailed casters.
  // Only restore meshes hidden by this particular camera.
  scene.onBeforeRender = (_renderer, _scene, camera) => {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    // Static cells are immutable. Cache their shadow frustum masks, never
    // actor visibility or previous-frame colour/depth. A single changed
    // matrix component invalidates the entire cascade's mask.
    let mask;
    if (camera.isOrthographicCamera) {
      let cache = shadowMasks.get(camera);
      if (!cache || !cache.projection.equals(projection)) {
        if (!cache) {
          cache = { projection: new THREE.Matrix4(), mask: new Uint8Array(cells.length) };
          shadowMasks.set(camera, cache);
        }
        cache.projection.copy(projection);
        for (let i = 0; i < cells.length; i++) cache.mask[i] = Number(frustum.intersectsBox(cells[i].bounds));
      }
      mask = cache.mask;
    }
    candidates.length = 0;
    if (camera.isPerspectiveCamera) {
      stats.visible = stats.occluded = 0;
      if (stats.barriers) {
        for (const gate of stats.barriers) candidates.push(gate);
      }
      for (const { wall, bounds } of walls) {
        if (frustum.intersectsBox(bounds)) candidates.push(wall);
      }
    }
    for (let i = 0; i < cells.length; i++) {
      const { mesh, bounds } = cells[i];
      if (!mesh.visible) continue;
      let hidden = mask ? !mask[i] : !frustum.intersectsBox(bounds);
      if (!hidden) {
        for (let j = 0; j < candidates.length; j++) {
          if (!wallOccludes(camera.position, bounds, candidates[j])) continue;
          stats.occluded++;
          hidden = true;
          break;
        }
      }
      if (!hidden && camera.isPerspectiveCamera) stats.visible++;
      if (hidden) {
        mesh.visible = false;
        culled.push(mesh);
      }
    }
  };
  scene.onAfterRender = () => {
    for (let i = 0; i < culled.length; i++) culled[i].visible = true;
    culled.length = 0;
  };
  return stats;
}

// An inset rectangle inside an opaque building defines four planes through
// the eye. Reject a cell only when *all* eight corners are inside that cone
// and behind the rectangle. Ground floors with entrances are left open.
export function wallOccludes(eye, box, wall) {
  const { x0, x1, z0, z1, height, interior } = wall;
  const floor = interior ? interior.ceil + .3 : wall.floor ?? .04;
  for (let axis = 0; axis < 2; axis++) {
    const depth = axis ? eye.z : eye.x;
    const left = axis ? z0 : x0, right = axis ? z1 : x1;
    const sign = depth < left ? 1 : -1;
    const distance = sign > 0 ? left - depth : depth - right;
    if (distance < .35) continue;
    const near = sign > 0 ? box.min : box.max;
    const far = sign > 0 ? box.max : box.min;
    const a = sign * ((axis ? near.z : near.x) - depth);
    if (a <= distance + .75) continue;
    const b = sign * ((axis ? far.z : far.x) - depth);
    const plane = distance + Math.min(.6, (right - left) * .5);
    if (!inside(eye.y, floor, height - .25, box.min.y, box.max.y, a, b, plane)) continue;
    if (axis
      ? inside(eye.x, x0 + .6, x1 - .6, box.min.x, box.max.x, a, b, plane)
      : inside(eye.z, z0 + .6, z1 - .6, box.min.z, box.max.z, a, b, plane)) return true;
  }
  return false;
}

function inside(origin, start, end, lo, hi, near, far, plane) {
  const min = (lo - origin) * plane, max = (hi - origin) * plane;
  return min > (start - origin) * (min < 0 ? near : far)
    && max < (end - origin) * (max > 0 ? near : far);
}
