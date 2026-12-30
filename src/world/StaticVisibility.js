import * as THREE from 'three';

// World geometry is baked in district coordinates. Thin rows of buildings
// and flat street tiles have very loose bounding spheres, particularly in
// the sun's orthographic cameras. Test their actual boxes in each pass.
export function installStaticCulling(scene, meshes) {
  const cells = meshes.map(mesh => {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox.clone();
    if (mesh.name === 'foliage') bounds.expandByScalar(.1); // vertex wind
    return { mesh, bounds };
  });
  const projection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const culled = [];
  // Respect the shadow pass's selection of hulls vs detailed casters.
  // Only restore meshes hidden by this particular camera.
  scene.onBeforeRender = (_renderer, _scene, camera) => {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    for (let i = 0; i < cells.length; i++) {
      const { mesh, bounds } = cells[i];
      if (mesh.visible && !frustum.intersectsBox(bounds)) {
        mesh.visible = false;
        culled.push(mesh);
      }
    }
  };
  scene.onAfterRender = () => {
    for (let i = 0; i < culled.length; i++) culled[i].visible = true;
    culled.length = 0;
  };
}
