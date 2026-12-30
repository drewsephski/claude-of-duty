import { buildAction, buildMagazine, buildPrimary, RECEIVER_OFFSET } from '../weapons/WeaponGeometry.js';
import { addModel, finishOperator } from '../assets/FieldModels.js';
import * as THREE from 'three';
import { LAYER } from '../world/MaterialLibrary.js';
import { GeometryBuilder } from '../world/GeometryBuilder.js';

/**
 * Rigid kit fits the skinned body in bone-local frames. +Y points from
 * the joint toward its child, so the same geometry works whether the pose comes
 * from the animation rig or from the ragdoll solver.
 *
 * The helmet, armour and harness are part of the weighted suit.
 */

export const BONE = {
  PELVIS: 0, CHEST: 1, HEAD: 2,
  UPPERARM_L: 3, FOREARM_L: 4, HAND_L: 5,
  UPPERARM_R: 6, FOREARM_R: 7, HAND_R: 8,
  THIGH_L: 9, SHIN_L: 10, FOOT_L: 11,
  THIGH_R: 12, SHIN_R: 13, FOOT_R: 14,
  WEAPON: 15, MAGAZINE: 16
};
export const BONE_COUNT = 17;

export const BONE_LENGTH = {
  [BONE.PELVIS]: 0.36,
  [BONE.CHEST]: 0.20,
  [BONE.HEAD]: 0.16,
  [BONE.UPPERARM_L]: 0.28, [BONE.FOREARM_L]: 0.26, [BONE.HAND_L]: 0.10,
  [BONE.UPPERARM_R]: 0.28, [BONE.FOREARM_R]: 0.26, [BONE.HAND_R]: 0.10,
  [BONE.THIGH_L]: 0.42, [BONE.SHIN_L]: 0.42, [BONE.FOOT_L]: 0.10,
  [BONE.THIGH_R]: 0.42, [BONE.SHIN_R]: 0.42, [BONE.FOOT_R]: 0.10
};

// Dyed cloth and high-contrast arm bands distinguish teams at range.
export const TEAM_PALETTES = {
  A: { uniform: [.58, .76, 1.02], pack: [.62, .76, .86], accent: [.24, .46, .70] },
  B: { uniform: [.85, .89, .78], pack: [1, .9, .67], accent: [1.28, .125, .045] }
};

class DistantSoldier extends GeometryBuilder {
  addCylinder(x, y, z, r1, r2, height, segments, opts) {
    return super.addCylinder(x, y, z, r1, r2, height, 6, opts);
  }

  addBox(x, y, z, w, h, d, opts) {
    if (Math.min(w, h, d) < .012 || Math.max(w, h, d) < .04) return this;
    return super.addBox(x, y, z, w, h, d, opts);
  }
}

export function buildSoldier(team = 'A', variant = 0, rng, distant = false, weaponId = null) {
  const pal = TEAM_PALETTES[team] || TEAM_PALETTES.A;
  const jitter = (v, amt) => v.map((c) => c * (1 + (rng.next() - 0.5) * amt));
  // Keep the same identification bands across field, dust and olive kit.
  const dye = [[1, 1, 1], [.68, .81, .77], [1.08, .89, .73], [.61, .69, .67]][variant] ?? [1, 1, 1];
  const suit = jitter(pal.uniform, .12).map((c, i) => c * dye[i]);
  const accent = { layer: LAYER.FABRIC, tint: pal.accent, wear: 0.6, uvScale: 9 };
  const gun = { layer: LAYER.GUNMETAL, tint: [0.22, 0.24, 0.26], wear: 0.6, uvScale: 9 };
  // Team marking. Big, flat and unshaded by detail — this is the part that has
  // to survive being four pixels tall, so it gets no wear and no fine uv.
  const mark = { layer: LAYER.FABRIC, tint: pal.accent, wear: 0.15, uvScale: 3 };

  const Builder = distant ? DistantSoldier : GeometryBuilder;
  const b = new Builder(null, `soldier-${team}`);

  b.setBone(BONE.CHEST);
  addModel(b, distant ? 'packFar' : 'pack', LAYER.PACK, [0, .012, .205],
    [.295, .39, .21], 0, jitter(pal.pack, .12));
  if (!distant) {
    b.setBone(BONE.PELVIS);
    addModel(b, 'flask', LAYER.FLASK, [.177, .048, .06], [.08, .21, .08], 0);
    b.setBone(BONE.WEAPON);
    if (!weaponId) addModel(b, 'torch', LAYER.TORCH, [.038, .002, -.32], [.033, .033, .119], Math.PI);
  }

  // Team bands stay rigid against the shoulder guards.
  for (const side of [-1, 1]) {
    b.setBone(side < 0 ? BONE.UPPERARM_L : BONE.UPPERARM_R);
    b.addCylinder(0, .103, 0, .085, .084, .062, 12, accent);
    b.addBox(-side * .083, .124, 0, .007, .045, .064, mark);
  }

  // ------------------------------------------------------- carried carbine
  b.setBone(BONE.WEAPON);
  if (weaponId) {
    // One online opponent can use the authored receiver and its actual
    // attachments at both LODs. Keep the entire kit in the same skin draw.
    b.pushTransform(new THREE.Matrix4().makeTranslation(0, 0, -RECEIVER_OFFSET));
    buildPrimary(b, weaponId);
    if (weaponId === 'shotgun') b.setBone(BONE.MAGAZINE);
    buildAction(b, b, weaponId);
    if (weaponId !== 'shotgun') {
      b.setBone(BONE.MAGAZINE);
      buildMagazine(b, weaponId);
    }
    b.popTransform();
  } else buildThirdPersonCarbine(b, gun, variant, distant);

  return finishOperator(b, distant, LAYER.SUIT, suit);
}

/**
 * Lower-detail carbine for third-person characters: the same silhouette as the
 * viewmodel — handguard, optic, magazine, collapsible stock — at a fraction of
 * the triangles, because at ten metres nobody counts the rail slots.
 */
function buildThirdPersonCarbine(b, gun, variant, distant) {
  const poly = { layer: LAYER.POLYMER, tint: [0.32, 0.34, 0.31], wear: 0.55, uvScale: 10 };
  const sniper = variant === 3;
  const tube = (y, start, end, r, mat) => b.addCylinderBetween(
    new THREE.Vector3(0, y, start), new THREE.Vector3(0, y, end), r, r, 10, mat);
  const steel = { ...gun, tint: [.72, .71, .65], wear: .29 };
  const layer = distant ? LAYER.PATROL : LAYER.CARBINE;
  const origin = [0, 0, -.14];
  addModel(b, distant ? 'patrolFar' : 'patrol', layer, origin, [1, 1, 1], 0);
  b.setBone(BONE.MAGAZINE);
  addModel(b, distant ? 'patrolMagFar' : 'patrolMag', layer, origin, [1, .68, 1], 0);
  b.setBone(BONE.WEAPON);
  b.addBox(0, 0.043, -0.119, 0.031, 0.024, 0.21, gun);
  tube(0.075, 0, sniper ? -0.28 : -0.098, 0.027, gun);
  tube(.075, -.006, .002, .031, poly);
  tube(.075, .002, .003, .022, { ...gun, wear: .01 });
  tube(.075, -.086, -.099, .031, poly);
  b.addCylinder(0, .093, -.052, .014, .014, .022, 10, steel);
  if (sniper) {
    tube(0.075, -0.22, -0.28, 0.039, poly);
    tube(0, -0.57, -0.72, 0.022, poly);
  }
}
