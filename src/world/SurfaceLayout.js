/**
 * Map stable vertex layer IDs to physical slices grouped by resolution.
 * Steel, glove and suit finishes use a separate single-channel
 * mask array. Leaf cards keep their cutout alpha in place of metalness.
 */

export const LAYER = {
  PLASTER_BEIGE: 0,
  PLASTER_WHITE: 1,
  CONCRETE: 2,
  BRICK: 3,
  STUCCO_BLUE: 4,
  STUCCO_TERRACOTTA: 5,
  METAL_PAINTED: 6,
  METAL_RUST: 7,
  WOOD: 8,
  ASPHALT: 9,
  SAND: 10,
  FABRIC: 11,
  SANDBAG: 12,
  TILE: 13,
  GUNMETAL: 14,
  GRAVEL: 15,
  POLYMER: 16,
  GEAR_CLOTH: 17,
  PLASTER_PEACH: 18,
  CORRUGATED: 19,
  BARRIER: 20, CRATE: 21, DRUM: 22, PISTOL: 23, RIFLE: 24, SUIT: 25,
  CARBINE: 26, SHOTGUN: 27, STALL: 28, POTTERY: 29, BAGS: 30, CART: 31,
  TANK: 32, PALLET: 33, TYRES: 34, CONDENSER: 35, PROPANE: 36, PICKUP: 37, PATROL: 38,
  BAY_WINDOW: 39, BAY_CAGE: 40, BAY_SHOP: 41, BAY_BALCONY: 42, ADOBE: 43, LIFT: 44,
  DOOR: 45, DISH: 46, LAMP: 47, TRUNK: 48, THORNS: 49, PACK: 50,
  FLASK: 51, TORCH: 52, OLIVE: 53, BUSH: 54, GRASS: 55
};

export const LAYER_COUNT = 56;

// Only scans with at most 256 source texels on a side and no finer
// baked detail. The pickup fascia, bark and alpha cutouts stay full size.
const small = [
  LAYER.TANK, LAYER.PALLET, LAYER.CONDENSER, LAYER.PROPANE, LAYER.PATROL,
  LAYER.ADOBE, LAYER.LIFT, LAYER.DOOR, LAYER.DISH, LAYER.LAMP, LAYER.THORNS,
  LAYER.FLASK, LAYER.TORCH
];

export const SMALL_COUNT = small.length;
export const DETAIL_COUNT = LAYER.SHOTGUN - LAYER.PISTOL + 1;
export const COMMON_COUNT = LAYER_COUNT - DETAIL_COUNT - SMALL_COUNT;

// The two 256px channels alternate in a single array. Negative entries
// encode the first slice of each pair. Common channels use separate arrays.
// This table is shared by the loading pass and the GLSL sampler.
let common = LAYER.PISTOL;
export const propSlices = Array.from({ length: LAYER_COUNT - LAYER.SHOTGUN - 1 }, (_, i) => {
  const slot = small.indexOf(i + LAYER.SHOTGUN + 1);
  return slot < 0 ? common++ : -1 - 2 * slot;
});
