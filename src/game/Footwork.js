import * as THREE from 'three';
import { damp } from '../core/Spring.js';

const { clamp, smoothstep } = THREE.MathUtils;
const lead = new THREE.Vector3();
const rest = new THREE.Vector3();

// One contact per boot. Stance is held in world space. During swing, the
// projected landing point follows changes in velocity and facing.
export class Footwork {
  constructor(side) {
    this.side = side;
    this.anchor = new THREE.Vector3();
    this.probe = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.valid = false;
    this.wasSwinging = false;
    this.pitch = 0;
    this.ground = 0;
    this.probe.set(Infinity, Infinity, Infinity);
  }

  place(foot, rig, forward, right, velocity, dt) {
    const { side } = this;
    const { root, speed, cycle, yaw } = rig;
    const phase = speed < .08 ? 0 : (cycle + (side > 0 ? .5 : 0)) % 1;
    const moving = smoothstep(speed, .08, .85);
    const crouch = 1 - smoothstep(rig.stanceHeight, .45, .86);
    const swing = smoothstep(phase, .5, 1);
    const lift = Math.sin(swing * Math.PI) * moving;
    const idle = 1 - moving;
    rest.copy(root)
      .addScaledVector(right, side * (.108 + .066 * idle + .046 * crouch))
      .addScaledVector(forward, -side * (.118 + .091 * crouch) * idle);

    lead.set(velocity.x, 0, velocity.z);
    const distance = Math.min(.36, rig.strideLength * .25) * moving;
    lead.setLength(distance);
    const heading = yaw - side * (.055 + .135 * idle);
    if (!this.valid || this.anchor.distanceToSquared(rest) > 1) {
      this.valid = true;
      this.anchor.copy(rest);
      foot.copy(rest);
      this.yaw = heading;
    }
    // Swing spans half a stride. Ease from the takeoff point so horizontal
    // speed falls to zero as the sole touches down.
    if (phase > .5) {
      rest.addScaledVector(lead, 1 + 4 * (1 - phase));
      foot.lerpVectors(this.anchor, rest, swing);
    } else {
      if (this.wasSwinging) this.anchor.copy(foot);
      foot.copy(this.anchor);
    }
    this.wasSwinging = phase > .5;
    if (idle > 0 && !this.wasSwinging) foot.lerp(rest, 1 - Math.exp(-dt * 13 * idle));

    // A sudden reversal or pivot can otherwise stretch a planted leg.
    if (phase <= .5) {
      const dx = foot.x - rest.x, dz = foot.z - rest.z;
      const scale = Math.min(1, .38 / Math.max(.001, Math.hypot(dx, dz)));
      foot.x = rest.x + dx * scale;
      foot.z = rest.z + dz * scale;
    }

    const facingDelta = heading - this.yaw;
    this.yaw += Math.atan2(Math.sin(facingDelta), Math.cos(facingDelta))
      * (1 - Math.exp(-dt * (idle * 12 + swing * 32)));
    this.pitch = damp(this.pitch, lift * (.21 - .54 * (1 - swing)), 28, dt);

    // Reuse the terrain sample for planted feet. Only a real step, a
    // change of elevation or a teleport needs another collision query.
    foot.y = root.y;
    if (foot.distanceToSquared(this.probe) > .0025) {
      this.probe.copy(foot);
      this.ground = clamp(rig.groundAt(foot.x, foot.z), root.y - .17, root.y + .22);
    }
    foot.y = this.ground + .043 + lift * (.073 + .10 * rig.strideScale);
    if (phase <= .5) this.anchor.copy(foot);
  }
}
