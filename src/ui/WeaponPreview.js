import * as THREE from 'three';
import { GeometryBuilder } from '../world/GeometryBuilder.js';
import { buildPrimary, buildAction, buildMagazine } from '../weapons/WeaponGeometry.js';

// Photograph the playable meshes once in a small studio rig. Reuse the game's
// GL context, then release the render target before entering the match.
export function photograph(renderer, id, { albedo, detailRT }) {
  const batch = new GeometryBuilder();
  buildPrimary(batch, id);
  buildAction(batch, batch, id);
  if (id !== 'shotgun') buildMagazine(batch, id);
  const geo = batch.build();
  geo.center();
  geo.computeBoundingBox();
  const size = geo.boundingBox.getSize(new THREE.Vector3());
  const width = Math.max(size.z, size.y * 2.45) * 1.07;
  const height = width / 2.45;
  const camera = new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 0.01, 6);
  camera.position.set(-2, 0.38, -0.57);
  camera.lookAt(0, 0, 0);
  const mat = new THREE.ShaderMaterial({
    // The close-detail atlas alternates colour and surface slices.
    uniforms: { uAlbedo: { value: detailRT?.texture ?? albedo } },
    defines: detailRT ? { CLOSE_DETAIL: 1 } : {},
    vertexShader: `
      attribute vec3 aTint;
      attribute float aLayer;
      varying vec3 N, tint, p, lookup;
      varying float steel;
      void main() {
        lookup = vec3(uv, aLayer);
        N = normal;
        tint = aTint;
        p = position;
        steel = float(aLayer == 14.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform highp sampler2DArray uAlbedo;
      varying vec3 N, tint, p, lookup;
      varying float steel;
      void main() {
        vec3 n = normalize(N);
        float grain = fract(sin(dot(floor(p * 2400.), vec3(12.23,43.13,91.01))) * 43758.5);
        vec3 coords = lookup;
        #ifdef CLOSE_DETAIL
          coords.z = (lookup.z - 23.) * 2.;
        #endif
        vec3 base = lookup.z >= 23. ? texture(uAlbedo, coords).rgb * tint : pow(tint, vec3(1.18)) * mix(.29, .14, steel);
        vec3 light = vec3(.27, .31, .39) + max(0., dot(n, normalize(vec3(-.35,1.,.3)))) * vec3(1.65,1.5,1.3);
        float edge = pow(max(dot(n, normalize(vec3(.2,1.,-.15))),0.), 8.);
        float stripe = .5 + .5 * sin(p.z * 25. + p.y * 11.);
        vec3 color = base * light * (.8 + .34 * grain + stripe * .3);
        color += (edge * .58 + max(n.z,0.) * .08) * vec3(1.,.86,.65);
        color += steel * pow(max(0.,dot(n,normalize(vec3(-1.,.22,.18)))),16.) * (.02+.065*stripe);
        gl_FragColor = vec4(color, 1.);
        #include <colorspace_fragment>
      }`
  });
  const mesh = new THREE.Mesh(geo, mat);
  const w = 1323, h = 540;
  const target = new THREE.WebGLRenderTarget(w, h, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const previous = renderer.getRenderTarget();
  const clear = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  const pixels = new Uint8Array(w * h * 4);
  try {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.render(mesh, camera);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
  } finally {
    renderer.setRenderTarget(previous);
    renderer.setClearColor(clear, alpha);
    target.dispose();
    geo.dispose();
    mat.dispose();
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), w, h), 0, 0);
  return canvas;
}
