import * as THREE from 'three';

// Project low edges onto the street once at map creation. This keeps the
// soft occlusion underneath stalls and along walls even outside the screen.
export function bakeContacts(batches, bounds) {
  const width = 896, height = 1344, density = 8;
  const pixels = new Uint8Array(width * height);
  const radius = 5;

  function stroke(x, z, dx, dz) {
    const x0 = Math.max(0, Math.floor(x + Math.min(0, dx) - radius));
    const z0 = Math.max(0, Math.floor(z + Math.min(0, dz) - radius));
    const x1 = Math.min(width, x + Math.max(0, dx) + radius);
    const z1 = Math.min(height, z + Math.max(0, dz) + radius);
    const lengthSq = Math.max(.001, dx * dx + dz * dz);
    for (let j = z0; j < z1; j++) {
      for (let i = x0; i < x1; i++) {
        const t = THREE.MathUtils.clamp(((i - x) * dx + (j - z) * dz) / lengthSq, 0, 1);
        const u = i - x - t * dx, v = j - z - t * dz;
        const falloff = Math.max(0, 1 - (u * u + v * v) / (radius * radius));
        const k = j * width + i;
        pixels[k] = Math.max(pixels[k], 255 * falloff ** 4);
      }
    }
  }

  for (const batch of batches) {
    if (batch.name === 'ground') continue;
    const { pos, index } = batch;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
      const low = Math.min(pos[a + 1], pos[b + 1], pos[c + 1]);
      const high = Math.max(pos[a + 1], pos[b + 1], pos[c + 1]);
      if (low > .3 || high < -.08 || high - low < .055) continue;
      // Use just the edge closest to the ground, skipping flat paving.
      const p = pos[a + 1] === high ? b : a;
      const q = pos[c + 1] === high ? b : c;
      stroke(pos[p] * density + width / 2 - .5, pos[p + 2] * density + height / 2 - .5,
        (pos[q] - pos[p]) * density, (pos[q + 2] - pos[p + 2]) * density);
    }
  }
  bounds.set(width / density, height / density);
  const map = new THREE.DataTexture(pixels, width, height, THREE.RedFormat);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
