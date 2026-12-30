import { LEAN_DROP, LEAN_OFFSET } from './Lean.js';
import * as THREE from 'three';

/**
 * Makes the local player look like a Character to the combat and AI systems:
 * a capsule the AI can see and shoot, and a damage sink that forwards to the
 * player controller. The player has no visible body, so there is no mesh and
 * no rig — just the hitboxes.
 */
export class PlayerTarget {
  constructor(player) {
    this.player = player;
    this.team = player.team;
    this.name = 'YOU';
    this.isLocal = true;
    this.position = new THREE.Vector3();
    this.velocity = player.controller.velocity;
    this.boundsRadius = 1.1;
    this.hitboxes = [
      { name: 'head', zone: 'head', radius: 0.115, a: new THREE.Vector3(), b: new THREE.Vector3() },
      { name: 'torso', zone: 'body', radius: 0.21, a: new THREE.Vector3(), b: new THREE.Vector3() },
      { name: 'legs', zone: 'limb', radius: 0.19, a: new THREE.Vector3(), b: new THREE.Vector3() }
    ];
    this.onDamaged = null;
  }

  get alive() { return this.player.alive; }
  get spawnProtected() { return this.player.spawnProtect > 0; }
  get health() { return this.player.health; }

  /** Rebuild the capsules from the controller each fixed step. */
  sync(peek = 0) {
    const p = this.player.controller.position;
    const h = this.player.controller.height;
    this.position.copy(p);
    this.position.y += h * 0.5;

    const head = this.hitboxes[0];
    head.a.set(p.x, p.y + h - 0.16, p.z);
    // The capsule end is the centre of its rounded cap.
    head.b.set(p.x, p.y + h - head.radius, p.z);

    const torso = this.hitboxes[1];
    torso.a.set(p.x, p.y + h * 0.46, p.z);
    torso.b.set(p.x, p.y + h - 0.24, p.z);

    // Match the exposed head and shoulder of the remote rig during a
    // corner peek. Keep the hips and feet behind the original cover.
    if (peek) {
      const dx = Math.cos(this.player.yaw) * LEAN_OFFSET * peek;
      const dz = -Math.sin(this.player.yaw) * LEAN_OFFSET * peek;
      const drop = LEAN_DROP * Math.abs(peek);
      head.a.set(p.x + dx, head.a.y - drop, p.z + dz);
      head.b.set(p.x + dx, head.b.y - drop, p.z + dz);
      torso.b.set(p.x + dx * .84, torso.b.y - drop, p.z + dz * .84);
    }

    const legs = this.hitboxes[2];
    legs.a.set(p.x, p.y + 0.22, p.z);
    legs.b.set(p.x, p.y + h * 0.46, p.z);
  }

  getEyePosition(out) {
    return out.copy(this.player.eye);
  }

  applyDamage(amount, info) {
    if (!this.alive || this.spawnProtected) return false;
    const killed = this.player.applyDamage(amount, info.source, info.kind, info.zone);
    this.onDamaged?.(amount, info);
    return killed;
  }
}
