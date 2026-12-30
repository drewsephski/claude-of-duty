import * as THREE from 'three';

const SIZE = 48;

// AgX sigmoid on the normalized logarithmic axis. The input rotation and
// exposure stay in the shader. The rest is independent of frame and camera.
function sigmoid(x) {
  return (((((15.5 * x - 40.14) * x + 31.96) * x - 6.868) * x + .4298) * x + .1191) * x - .00232;
}

const saturate = n => Math.max(0, Math.min(n, 1));

/**
 * Combined tone-mapping and grading LUT built at startup.
 * The look is a restrained warm-neutral daylight grade: a slight cool lift in
 * the shadows, warm highlights, gentle S-curve contrast and a small hue
 * rotation that keeps sunlit plaster from going pink.
 */
export function createGradingLUT() {
  const data = new Uint8Array(SIZE * SIZE * SIZE * 4);
  const curve = Array.from({ length: SIZE }, (_, i) => sigmoid(i / (SIZE - 1)));
  const lift = [0.006, 0.008, 0.016];
  const gain = [0.993, 1.006, 1.013];
  let p = 0;
  for (let b = 0; b < SIZE; b++) {
    for (let g = 0; g < SIZE; g++) {
      for (let r = 0; r < SIZE; r++) {
        // Inverse AgX rotation followed by the original saturation recovery.
        const x = curve[r], y = curve[g], z = curve[b];
        let cr = 1.196879 * x - .0528968 * y - .0529716 * z;
        let cg = -.098021 * x + 1.1519107 * y - .0980434 * z;
        let cb = -.0990297 * x - .0989636 * y + 1.150892 * z;
        const grey = .2126 * cr + .7152 * cg + .0722 * cb;
        cr = saturate(grey + 1.06 * (cr - grey));
        cg = saturate(grey + 1.06 * (cg - grey));
        cb = saturate(grey + 1.06 * (cb - grey));

        // lift / gamma / gain
        cr = (cr + lift[0] * (1 - cr)) * gain[0];
        cg = (cg + lift[1] * (1 - cg)) * gain[1];
        cb = (cb + lift[2] * (1 - cb)) * gain[2];

        // soft S-curve contrast around 0.44
        const pivot = 0.44, contrast = 1.13;
        cr = contrastCurve(cr, pivot, contrast);
        cg = contrastCurve(cg, pivot, contrast);
        cb = contrastCurve(cb, pivot, contrast);

        // Luminance-dependent temperature: warm highs, cool shadows. Kept
        // gentle — the sun already carries the warmth, and a grade shoving
        // more red into everything bright is how white plaster and cloud
        // tops end up rose-tinted across the whole frame.
        const l = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
        const warm = smoothstep(0.35, 0.95, l);
        cr += warm * 0.007;
        cb -= warm * 0.009;
        const cool = 1 - smoothstep(0.0, 0.35, l);
        cg += cool * 0.011;
        cb += cool * 0.015;
        cr -= cool * 0.006;

        // global saturation with highlight desaturation to protect sky/flash
        const sat = 1.06 - smoothstep(0.72, 1.0, l) * 0.28;
        cr = l + (cr - l) * sat;
        cg = l + (cg - l) * sat;
        cb = l + (cb - l) * sat;

        data[p++] = clamp255(cr);
        data[p++] = clamp255(cg);
        data[p++] = clamp255(cb);
        data[p++] = 255;
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return { texture: tex, size: SIZE };
}

function contrastCurve(x, pivot, amount) {
  const d = x - pivot;
  return pivot + d * amount + d * d * d * 0.12;
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function clamp255(v) {
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}
