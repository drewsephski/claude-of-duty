// Standalone migration probe. Keep the Three WebGPU backend out of the
// single-file WebGL build until it can also consume these maps natively.
import {
  BufferGeometry, BundleGroup, Group, HalfFloatType, IndirectStorageBufferAttribute, Mesh, MeshBasicNodeMaterial,
  NearestFilter, RedFormat, RenderTarget, Scene
} from 'three/webgpu';
export { WebGPURenderer, OrthographicCamera } from 'three/webgpu';
import { depth, vec4 } from 'three/tsl';

// Same red-channel orthographic depth convention as ShadowSystem. The
// alpha-tested canopy and skinned geometry remain separate live passes.
export class DistrictDepth {
  constructor(cells, resolution, mode) {
    this.target = new RenderTarget(resolution, resolution, {
      type: HalfFloatType, format: RedFormat, depthBuffer: true,
      minFilter: NearestFilter, magFilter: NearestFilter
    });
    this.scene = new Scene();
    this.material = new MeshBasicNodeMaterial();
    this.material.fragmentNode = vec4(depth, 0, 0, 1);
    const bundled = mode === 'bundle';
    this.group = bundled ? new BundleGroup() : new Group();
    this.scene.add(this.group);
    for (const cell of cells) {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', cell.attributes.position);
      geometry.setIndex(cell.index);
      // Establish the fixed-command cost before adding a compute culler.
      // Three r180 binds one indirect command at offset zero per mesh.
      if (mode === 'indirect') {
        const command = new Uint32Array([cell.index.count, 1, 0, 0, 0]);
        geometry.setIndirect(new IndirectStorageBufferAttribute(command, 5));
      }
      const mesh = new Mesh(geometry, this.material);
      mesh.matrixAutoUpdate = false;
      // A static bundle must not freeze the first camera's visible set.
      mesh.frustumCulled = !bundled;
      this.group.add(mesh);
    }
  }

  render(renderer, camera) {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(previous);
  }

  dispose() {
    for (const mesh of this.group.children) mesh.geometry.dispose();
    this.target.dispose();
    this.material.dispose();
  }
}
