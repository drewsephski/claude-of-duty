import * as THREE from 'three';
import { RD } from '../physics/Ragdoll.js';

// Shadow cascades cannot reliably resolve the narrow contact at the sole.
// Use the rig's existing ground probes for a soft, depth-tested footprint.
// The batch covers only the boots, even at full Retina resolution.
export class FootContacts {
  constructor(capacity) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.centres = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2 * 4), 4)
      .setUsage(THREE.DynamicDrawUsage);
    this.axes = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2 * 2), 2)
      .setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('centre', this.centres);
    geometry.setAttribute('axis', this.axes);
    geometry.instanceCount = 0;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `
        precision highp float;
        uniform mat4 projectionMatrix, viewMatrix;
        in vec3 position;
        in vec2 axis;
        in vec4 centre;
        out vec2 uv;
        out float contact;
        void main() {
          vec3 world = centre.xyz;
          world.xz += vec2(-axis.y, axis.x) * position.x * .39 + axis * (.08 + position.y * .51);
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
          uv = position.xy;
          contact = centre.w;
        }`,
      fragmentShader: `
        precision highp float;
        in vec2 uv;
        in float contact;
        layout(location=0) out vec4 direct;
        layout(location=1) out vec4 ambient;
        layout(location=2) out vec4 normal;
        layout(location=3) out vec4 velocity;
        void main() {
          float radius = dot(uv, uv);
          float broad = max(0., 1. - radius);
          float sole = max(0., 1. - 5. * radius);
          float shade = (.20 * broad * broad + .46 * sole * contact) * contact;
          direct = vec4(0., 0., 0., shade);
          ambient = direct;
          normal = velocity = vec4(0.);
        }`
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.userData.noShadow = true;
    this.mesh.renderOrder = 4;
  }

  update(characters) {
    let count = 0;
    for (const { alive, rig } of characters) {
      if (!alive || count + 2 > this.centres.count) continue;
      for (let side = 0; side < 2; side++) {
        const { ground, yaw } = rig.feet[side];
        const foot = rig.joints[side ? RD.FOOT_R : RD.FOOT_L];
        const contact = 1 - THREE.MathUtils.smoothstep(foot.y - ground, .045, .23);
        this.centres.setXYZW(count, foot.x, ground + .014, foot.z, contact);
        this.axes.setXY(count++, -Math.sin(yaw), -Math.cos(yaw));
      }
    }
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count) this.centres.needsUpdate = this.axes.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
