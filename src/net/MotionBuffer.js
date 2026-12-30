import { MathUtils, Vector3 } from 'three';

// Times are in the sender's simulation clock. The cursor follows that clock
// at a slightly variable rate, never moving backwards when a packet is late.
export class MotionBuffer {
  constructor() {
    this.frames = [];
    this.position = new Vector3();
    this.clear();
  }

  clear() {
    this.frames.length = 0;
    this.cursor = this.latest = -1;
    this.jitter = 0;
    this.delay = .043;
  }

  push(frame, arrival) {
    const stamp = frame.stamp;
    if (!Number.isFinite(stamp) || stamp < 0 || stamp > 301 || stamp <= this.latest) return false;
    const gap = stamp - this.latest;
    if (this.latest < 0 || gap > .25 || stamp - this.cursor > .25) {
      this.clear();
      this.cursor = stamp;
    } else {
      const variation = Math.abs(arrival - this.arrival - gap);
      this.jitter += .12 * (Math.min(variation, .08) - this.jitter);
      this.delay = MathUtils.clamp(.038 + 2 * this.jitter, .038, .1);
    }
    this.latest = stamp;
    this.arrival = arrival;
    this.frames.push(frame);
    if (this.frames.length > 16) this.frames.shift();
    return true;
  }

  sample(dt) {
    const frames = this.frames;
    if (!frames.length) return null;
    // Reserve a couple of packets for jitter. Hold the last known point if
    // the link stalls, so extrapolation cannot carry a player through cover.
    const error = this.latest - this.cursor - this.delay;
    const rate = 1 + MathUtils.clamp(error * 5, -.12, .15);
    this.cursor = Math.min(this.latest, this.cursor + dt * rate);
    while (frames.length > 1 && frames[1].stamp <= this.cursor) frames.shift();
    const a = frames[0], b = frames[1] ?? a;
    const t = a === b ? 0 : MathUtils.clamp((this.cursor - a.stamp) / (b.stamp - a.stamp), 0, 1);
    this.position.fromArray(a.p).lerp(end.fromArray(b.p), t);
    // Match velocity at packet boundaries when possible. Monotone tangents
    // prevent a wall stop or sudden reversal from overshooting either sample.
    if (a !== b && a.v && b.v && b.stamp - a.stamp <= .1) {
      for (let i = 0; i < 3; i++) {
        const distance = b.p[i] - a.p[i];
        if (Math.abs(distance) < 1e-5) continue;
        const scale = (b.stamp - a.stamp) / distance;
        const start = MathUtils.clamp(a.v[i] * scale, 0, 2);
        const finish = MathUtils.clamp(b.v[i] * scale, 0, 2);
        const blend = t + t * (1 - t) * ((1 - t) * (start - 1) - t * (finish - 1));
        this.position.setComponent(i, a.p[i] + distance * blend);
      }
    }
    const turn = b.yaw - a.yaw;
    this.yaw = a.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
    this.pitch = MathUtils.lerp(a.pitch, b.pitch, t);
    this.lean = MathUtils.lerp(a.lean, b.lean, t);
    this.crouch = a.crouch;
    this.sliding = a.sliding === true;
    this.sprinting = a.sprinting === true;
    this.aiming = a.aiming;
    this.grounded = a.grounded;
    this.surface = a.surface;
    this.reload = a.reload < 0 || b.reload < 0 ? a.reload : MathUtils.lerp(a.reload, b.reload, t);
    return this;
  }
}

const end = new Vector3();
