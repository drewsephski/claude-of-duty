import { propSlices } from '../world/SurfaceLayout.js';
import { GLSL_NOISE } from '../render/shaders/noise.glsl.js';
import * as THREE from 'three';
import { FullscreenPass } from '../render/FullscreenPass.js';

// Each WebP stores three vertically stacked maps in glTF UV order.
// Unpack into shared arrays once at load time.
const COPY = /* glsl */`
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform int uOutput;
uniform vec3 uTint;
uniform bool uPickup;
uniform bool uFoliage;
uniform bool uSuit;
uniform bool uGlove;
uniform bool uBark;
uniform bool uWeapon;
${GLSL_NOISE}

// Bake the recessed radiator, slats, twin reflectors and indicators into
// the truck's three material maps once, before mip generation.
vec3 fascia(vec2 uv, int channel) {
  vec2 p = (uv - vec2(.44, .82)) / vec2(1.24, .78) - vec2(0., .124);
  float rib = fract((p.y + .11) * 32.);
  float slat = smoothstep(.54, .64, rib) - smoothstep(.87, .99, rib);
  float bezel = smoothstep(.20, .22, p.x) - smoothstep(.227, .234, p.x);
  float chrome = max(bezel, slat * (1. - step(.218, p.x)));
  vec3 base = vec3(.012) + vec3(.29, .28, .26) * chrome;
  vec3 orm = mix(vec3(.51, .78, .1), vec3(.92, .32, .78), chrome);
  vec2 slope = vec2(0., (rib - .8) * slat * 1.7);
  if (p.x > .234) {
    vec2 lens = vec2(p.x - (p.x < .313 ? .281 : .345), p.y - .031) * vec2(31., 36.);
    float r = length(lens);
    float marker = step(.374, p.x);
    float glass = 1. - smoothstep(.93, 1.06, r);
    float rim = smoothstep(.67, .9, r);
    float fluting = cos(uv.x * 425.);
    base = mix(vec3(.024), vec3(.32,.35,.37) * (1. + lens.y*.46 + rim*.6 + fluting*.12), glass);
    base = mix(base, vec3(.84,.19,.012) * (.78 + fluting*.17), marker);
    slope = lens * glass * .51 + vec2(fluting * .11, 0.);
    orm = vec3(.91, .22, .23);
  }
  if (channel == 0) return base;
  if (channel == 1) return .5 + .5 * normalize(vec3(slope, 1.));
  return orm;
}
void main() {
  float halfTexel = .5 / float(textureSize(uSource, 0).x);
  vec2 uv = clamp(vUv, halfTexel, 1. - halfTexel);
  vec3 orm = texture(uSource, vec2(uv.x, (uv.y + 2.) / 3.)).rgb;
  uv.y = (uv.y + float(min(uOutput, 1))) / 3.;
  vec4 sampleColor = texture(uSource, uv);
  vec3 c = sampleColor.rgb;
  if (uOutput != 1) {
    c = mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c));
    c *= uTint;
    // Print on the garment once so that mip filtering softens the pattern
    // at distance. Store the panel mask separately for weave and sheen.
    if (uSuit) {
      float panel = smoothstep(.08, .39, c.r);
      float pattern = fbm(vUv * vec2(42., 69.), 3, .55);
      vec3 dye = mix(vec3(.16,.26,.24), vec3(.39,.47,.42), smoothstep(.38,.43,pattern));
      dye *= 1. - .56 * smoothstep(.59,.63,pattern);
      c *= mix(vec3(.78), dye, panel);
      sampleColor.a = panel;
    }
    if (uBark) {
      // Break up the repeated pale plates in the trunk scan. Weathering
      // follows the grain and the original seams remain recessed.
      float grain = tfbm(vUv * vec2(72., 9.), 9., 4, .55);
      float patina = tfbm(vUv * 5., 5., 3, .6);
      vec3 wood = mix(vec3(.066,.041,.021), vec3(.23,.19,.14), grain);
      c = mix(c * vec3(.52,.46,.39), wood, .35 + patina * .25);
    }
    if (uGlove) {
      float field = vnoise(vUv * 19.) + .32 * vnoise(vUv * 53.);
      sampleColor.a = smoothstep(.54, .65, field);
    }
  }
  // Broad warp and tighter weft on matte textiles. Bake into normal and
  // roughness mips together so distant uniforms settle to the base finish.
  if (uOutput == 1 && (uGlove || uSuit)) {
    float fabric = smoothstep(.46, .82, orm.g) * (1. - orm.b);
    vec2 thread = sin(vUv * vec2(112., 148.) * 6.2831853);
    c.xy += fabric * vec2(.022, .032) * thread;
    orm.g += .035 * fabric * thread.x * thread.y;
  }
  // Bake handling marks into the source UVs before mip filtering. Dry
  // deposits collect in recesses, exposed metal gets a rubbed satin finish.
  if (uWeapon) {
    float streak = fbm(vUv * vec2(38., 290.), 3, .52);
    float oil = smoothstep(.42, .69, fbm(vUv * 23., 3, .56) + .18 * (streak - .5));
    float polished = smoothstep(.28, .82, orm.b) * orm.r * oil;
    float residue = (1. - smoothstep(.36, .91, orm.r)) * (.06 + streak * .22);
    if (uOutput != 1) {
      c = mix(c * (1. + .15 * (streak - .5) - .1 * oil), vec3(.13,.092,.061), residue);
    } else {
      // Unresolved relief scatters the highlight on milled surfaces.
      // Measure it in the source normal map once, away from atlas borders.
      vec2 stepUV = vec2(2., 2./3.) * halfTexel;
      vec2 dx = texture(uSource, uv + vec2(stepUV.x, 0.)).xy - c.xy;
      vec2 dy = texture(uSource, uv + vec2(0., min(stepUV.y, (2. - halfTexel)/3. - uv.y))).xy - c.xy;
      float variance = min(.08, dot(dx, dx) + dot(dy, dy));
      float finish = orm.g + residue - .16 * polished + .10 * (streak - .5);
      orm.g = clamp(sqrt(max(0., finish) * max(0., finish) + variance), .15, 1.);
    }
  }
  if (uPickup && vUv.x > .41 && vUv.y > .805) {
    c = fascia(vUv, uOutput);
    orm = fascia(vUv, 2);
  }
  if (uOutput == 0) outColor = vec4(c, uFoliage ? sampleColor.a : orm.b);
  else if (uOutput == 1) outColor = vec4(c.xy, orm.rg);
  else outColor = vec4(sampleColor.a);
}
`;

export function loadSurfaces(layer) {
  const maps = new Map();
  const images = new Map();
  function add(index, name, tint = [1, 1, 1]) {
    if (!images.has(name)) {
      const image = new Image();
      image.src = new URL(`./field/${name}.webp`, import.meta.url).href;
      images.set(name, image);
    }
    maps.set(index, { name, tint, image: images.get(name) });
  }
  add(layer.PLASTER_BEIGE, 'wall', [1.19, .97, .72]);
  add(layer.PLASTER_WHITE, 'wall', [1.25, 1.22, 1.14]);
  add(layer.PLASTER_PEACH, 'wall', [1.25, .81, .57]);
  add(layer.CONCRETE, 'slab', [1.12, 1.05, .98]);
  add(layer.STUCCO_BLUE, 'blue', [.66, .82, .98]);
  add(layer.STUCCO_TERRACOTTA, 'red', [1.27, 1.06, .92]);
  add(layer.METAL_RUST, 'steel', [.55, .55, .58]);
  add(layer.WOOD, 'boards', [1.45, 1.13, .92]);
  add(layer.ASPHALT, 'asphalt', [1.72, 1.63, 1.47]);
  add(layer.SAND, 'sand', [1.17, 1.08, .96]);
  add(layer.GEAR_CLOTH, 'cloth', [4.5, 1.51, .75]);
  add(layer.BARRIER, 'barrier');
  add(layer.CRATE, 'crate');
  add(layer.DRUM, 'drum');
  add(layer.PISTOL, 'pistol');
  add(layer.RIFLE, 'rifle');
  add(layer.SUIT, 'suit');
  add(layer.CARBINE, 'carbine');
  add(layer.SHOTGUN, 'shotgun');
  add(layer.STALL, 'stall');
  add(layer.POTTERY, 'pottery');
  add(layer.BAGS, 'bags');
  add(layer.CART, 'cart');
  add(layer.TANK, 'tank');
  add(layer.PALLET, 'pallet');
  add(layer.TYRES, 'tyres');
  add(layer.CONDENSER, 'condenser');
  add(layer.PROPANE, 'propane');
  add(layer.PICKUP, 'pickup');
  add(layer.PATROL, 'patrol');
  add(layer.BAY_WINDOW, 'bayWindow');
  add(layer.BAY_CAGE, 'bayCage');
  add(layer.BAY_SHOP, 'bayShop');
  add(layer.BAY_BALCONY, 'bayBalcony');
  add(layer.ADOBE, 'adobe');
  add(layer.LIFT, 'lift');
  add(layer.DOOR, 'door');
  add(layer.DISH, 'dish');
  add(layer.LAMP, 'lamp');
  add(layer.TRUNK, 'trunk');
  add(layer.THORNS, 'thorns');
  add(layer.PACK, 'pack');
  add(layer.FLASK, 'flask');
  add(layer.TORCH, 'torch');
  add(layer.OLIVE, 'olive');
  add(layer.BUSH, 'bush');
  add(layer.GRASS, 'grass');

  const pass = new FullscreenPass(COPY, {
    uFoliage: { value: false }, uPickup: { value: false }, uWeapon: { value: false }, uSuit: { value: false },
    uGlove: { value: false }, uBark: { value: false },
    uSource: { value: null }, uOutput: { value: 0 }, uTint: { value: new THREE.Vector3() }
  });
  const ready = Promise.all([...images.values()].map(img => img.decode()));
  return {
    maps, ready,
    draw(renderer, targets, index, detailRT, smallRT) {
      const { image, tint } = maps.get(index);
      const texture = new THREE.Texture(image);
      texture.flipY = false;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      pass.uniforms.uWeapon.value = index >= layer.PISTOL && index <= layer.SHOTGUN && index !== layer.SUIT;
      pass.uniforms.uSuit.value = index === layer.SUIT;
      pass.uniforms.uBark.value = index === layer.TRUNK;
      pass.uniforms.uGlove.value = index === layer.GEAR_CLOTH;
      pass.uniforms.uPickup.value = index === layer.PICKUP;
      pass.uniforms.uSource.value = texture;
      pass.uniforms.uTint.value.fromArray(tint);
      pass.uniforms.uFoliage.value = index === layer.OLIVE || index === layer.BUSH || index === layer.GRASS;
      const slice = smallRT && index > layer.SHOTGUN ? propSlices[index - layer.SHOTGUN - 1] : index;
      for (let channel = 0; channel < 2; channel++) {
        pass.uniforms.uOutput.value = channel;
        if (detailRT && index >= layer.PISTOL && index <= layer.SHOTGUN) {
          pass.render(renderer, detailRT, 2 * (index - layer.PISTOL) + channel);
        } else if (slice < 0) {
          pass.render(renderer, smallRT, -1 - slice + channel);
        } else {
          pass.render(renderer, targets[channel], slice);
        }
      }
      if (index === layer.GEAR_CLOTH || index === layer.SUIT) {
        pass.uniforms.uOutput.value = 2;
        pass.render(renderer, targets[2], index === layer.GEAR_CLOTH ? 1 : 2);
      }
      texture.dispose();
    },
    dispose() { pass.dispose(); }
  };
}
