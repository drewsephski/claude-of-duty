import * as THREE from 'three';

// Project low edges onto the street once at map creation. This keeps the
// soft occlusion underneath stalls and along walls even outside the screen.
export function bakeContacts(batches, bounds, coverPoints) {
  const width = 896, height = 1344, density = 8;
  const pixels = new Uint8Array(width * height);
  const radius = 5;

  function stroke(x, z, dx, dz, low, high) {
    // Tall walls screen a wider arc of sky than a curb. Soften the
    // outer shadow independently of the sharp edge at ground contact.
    const penumbra = .42 * THREE.MathUtils.smoothstep(high - low, .25, 2);
    const strength = 255 * (1 - .65 * THREE.MathUtils.smoothstep(low, .08, .3));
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
        const soft = falloff * falloff;
        pixels[k] = Math.max(pixels[k], strength * soft * (soft + penumbra * (1 - soft)));
      }
    }
  }

  for (const batch of batches) {
    if (batch.name === 'ground') continue;
    // Bake from the same float positions used by the colour and depth passes.
    const pos = batch.attributes.position.array;
    const index = batch.index.array;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
      const low = Math.min(pos[a + 1], pos[b + 1], pos[c + 1]);
      const high = Math.max(pos[a + 1], pos[b + 1], pos[c + 1]);
      if (low > .3 || high < -.08 || high - low < .055) continue;
      // Use just the edge closest to the ground, skipping flat paving.
      const p = pos[a + 1] === high ? b : a;
      const q = pos[c + 1] === high ? b : c;
      stroke(pos[p] * density + width / 2 - .5, pos[p + 2] * density + height / 2 - .5,
        (pos[q] - pos[p]) * density, (pos[q + 2] - pos[p + 2]) * density, low, high);
    }
  }
  // Wheels and stall legs touch the road only at points, but their bodies
  // screen much more of the sky. Bake a soft footprint under each one in
  // the same channel as the sharp contacts, with no extra texture reads.
  for (const { x, z, type } of coverPoints) {
    const vehicle = type === 'vehicle';
    if (!vehicle && type !== 'stall' && type !== 'cart') continue;
    const rx = density * (vehicle ? 1.55 : 1.44);
    const rz = density * (vehicle ? 3.18 : type === 'cart' ? 1.3 : 1.98);
    const cx = x * density + width / 2 - .5, cz = z * density + height / 2 - .5;
    for (let j = Math.max(0, Math.floor(cz - rz)); j < Math.min(height, cz + rz); j++) {
      for (let i = Math.max(0, Math.floor(cx - rx)); i < Math.min(width, cx + rx); i++) {
        const d = ((i - cx) / rx) ** 2 + ((j - cz) / rz) ** 2;
        const k = j * width + i;
        pixels[k] = Math.max(pixels[k], (vehicle ? 217 : 144) * (1 - THREE.MathUtils.smoothstep(d, .07, 1)));
      }
    }
  }
  bounds.set(width / density, height / density);
  const surface = streetSurface(pixels, width, height, density);
  const map = new THREE.DataTexture(surface, width, height, THREE.RGBAFormat);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

// Pack low-frequency weathering into the contact lookup. Each texel
// covers 12.5 cm. Keep the finer grit in the scanned material itself.
function streetSurface(contacts, width, height, density) {
  const rgba = new Uint8Array(width * height * 4);
  const { smoothstep, lerp } = THREE.MathUtils;
  const hash = (x, z) => {
    let h = Math.imul(x, 1597334677) ^ Math.imul(z, 3812015801);
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
  function noise(x, z) {
    const i = Math.floor(x), j = Math.floor(z);
    const u = smoothstep(x - i, 0, 1), v = smoothstep(z - j, 0, 1);
    return lerp(lerp(hash(i, j), hash(i + 1, j), u),
      lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
  }
  for (let row = 0; row < height; row++) {
    const z = (row + .5 - height / 2) / density;
    const bend = Math.sin(z * .14) * .32;
    for (let col = 0; col < width; col++) {
      const x = (col + .5 - width / 2) / density;
      const i = row * width + col;
      const broad = noise(x * .082, z * .082);
      const fine = noise(x * .51 + 31, z * .51 + 31);
      rgba[4 * i] = contacts[i];
      rgba[4 * i + 1] = broad * 255;
      rgba[4 * i + 2] = fine * 255;
      rgba[4 * i + 3] = 128;
      if (Math.abs(x) > 6) continue;
      const lane = Math.abs(x + bend + (broad - .5) * 1.5);
      const rut = Math.abs(Math.abs(lane - 3.1) - .84);
      const shoulder = smoothstep(rut, .09, .26) * (1 - smoothstep(rut, .26, .53));
      const tread = 1 - smoothstep(rut + (fine - .5) * .09, .06, .26);
      // Neutral at 128, compacted tracks below, displaced dust above.
      rgba[4 * i + 3] = 128 + 92 * shoulder - 124 * tread;
    }
  }
  return rgba;
}

// A half-metre roof and facade lookup for reflections. Store linear colour
// and roof height in a single RGBA8 texel, sharing the contact map's bounds.
export function bakeSkyline(buildings, bounds) {
  const width = bounds.x * 2, height = bounds.y * 2;
  const data = new Uint8Array(width * height * 4);
  for (const { x0, x1, z0, z1, height: roof, facadeTint } of buildings) {
    const color = facadeTint.map(channel => Math.round(channel * 128));
    color.push(Math.round((roof + .7) * 10));
    const left = Math.max(0, Math.round(x0 * 2 + width / 2));
    const right = Math.min(width, Math.round(x1 * 2 + width / 2));
    const top = Math.max(0, Math.round(z0 * 2 + height / 2));
    const bottom = Math.min(height, Math.round(z1 * 2 + height / 2));
    for (let row = top; row < bottom; row++) {
      for (let x = left; x < right; x++) data.set(color, (row * width + x) * 4);
    }
  }
  const map = new THREE.DataTexture(data, width, height);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Integrate the skyline in eight directions once per map. Projecting the
// horizon onto a horizontal receiver approximates the missing diffuse sky.
// The per-vertex result is shared by all draw cells and both lighting paths.
export function bakeShelter(skyline) {
  const { data, width, height } = skyline.image;
  // First angular moments of the blocked sky, and the mean facade
  // reflectance in that solid angle. Reuse the eight horizon traces.
  const field = new Float32Array(width * height * 4);
  for (let k = 0; k < 8; k++) {
    const angle = k * Math.PI / 4;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const steps = [1, 2, 3, 5, 8, 12, 18, 26].map(r => ({
      dx: Math.round(Math.cos(angle) * r * 2),
      dz: Math.round(Math.sin(angle) * r * 2),
      distanceSq: r * r
    }));
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        let horizon = 0, reflectance = 0;
        for (const { dx, dz, distanceSq } of steps) {
          const i = x + dx, j = z + dz;
          if (i < 0 || j < 0 || i >= width || j >= height) break;
          const offset = (j * width + i) * 4;
          const roof = data[offset + 3] * .1;
          const blocked = roof * roof / (roof * roof + distanceSq);
          if (blocked > horizon) {
            horizon = blocked;
            reflectance = data[offset] / 255;
          }
        }
        const i = z * width + x;
        field[i*4] += horizon / 8;
        field[i*4+1] += horizon * cos / 8;
        field[i*4+2] += horizon * sin / 8;
        field[i*4+3] += horizon * reflectance / 8;
      }
    }
  }
  const sample = (position, out) => {
    const x = THREE.MathUtils.clamp(position.x * 2 + width / 2 - .5, 0, width - 1.001);
    const z = THREE.MathUtils.clamp(position.z * 2 + height / 2 - .5, 0, height - 1.001);
    const left = Math.floor(x), top = Math.floor(z);
    const row = width * 4;
    const fade = 1 - THREE.MathUtils.smoothstep(position.y, 1.5, 11);
    for (let channel = 0; channel < 4; channel++) {
      const i = row * top + left * 4 + channel;
      const a = THREE.MathUtils.lerp(field[i], field[i+4], x-left);
      const b = THREE.MathUtils.lerp(field[i+row], field[i+row+4], x-left);
      out.setComponent(channel, THREE.MathUtils.lerp(a,b,z-top) * fade);
    }
  };
  const apply = geometry => {
    const { position, normal } = geometry.attributes;
    const bytes = new Uint8Array(position.count);
    for (let i = 0; i < bytes.length; i++) {
      const x = Math.floor(position.getX(i) * 2 + width / 2 + normal.getX(i));
      const z = Math.floor(position.getZ(i) * 2 + height / 2 + normal.getZ(i));
      if (x < 0 || z < 0 || x >= width || z >= height) continue;
      const heightFade = 1 - THREE.MathUtils.smoothstep(position.getY(i), 0, 11);
      bytes[i] = Math.round(255 * field[(z * width + x) * 4] * heightFade);
    }
    geometry.setAttribute('aShelter', new THREE.Uint8BufferAttribute(bytes, 1, true));
  };
  return { sample, apply };
}
