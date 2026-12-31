import { TIME_EPS } from '../core/Time.js';
import { MathUtils, Vector3 } from 'three';

// Times are in the sender's simulation clock. The cursor follows that clock
// at a slightly variable rate, never moving backwards when a packet is late.
const RECOVERY_SPEED = 17.25; // metres per second, including backlog playback

export class MotionBuffer {
  constructor() {
    this.frames = [];
    this.position = new Vector3();
    this.velocity = new Vector3();
    this.clear();
  }

  clear() {
    this.frames.length = 0;
    this.cursor = this.latest = -1;
    this.recoveryEnd = this.sourceStamp = -1;
    this.correction = 0;
    this.clockOffset = Infinity;
    this.velocity.set(0, 0, 0);
    this.sampled = false;
    this.jitter = 0;
    this.delay = .038;
    this.interval = .025;
    this.lossReserve = 0;
  }

  // Compare against the fastest accepted delivery in this uninterrupted
  // life. Queued packets may arrive together after a main-thread stall.
  // An old packet cannot reset the time budget for the next one.
  plausible(stamp, arrival) {
    return !Number.isFinite(this.clockOffset) || stamp <= arrival - this.clockOffset + .45 + TIME_EPS;
  }

  push(frame, arrival, path = null) {
    const stamp = frame.stamp;
    if (!Number.isFinite(stamp) || stamp < 0 || stamp > 301 || stamp <= this.latest) return false;
    // Never evict the displayed segment or a validated corner to accept
    // a burst. Refused packets leave the latest accepted anchor intact.
    if (this.frames.length + (path?.length ?? 0) >= 128) return false;
    const gap = stamp - this.latest;
    const held = this.frames.at(-1);
    if (!held) {
      this.position.fromArray(frame.p);
      this.cursor = stamp;
    } else if (gap > .1 + TIME_EPS && !path && this.frames.length === 1 && this.cursor === this.latest &&
        unchangedAtRest(held, frame)) {
      // A fresh, identical stationary pose needs no synthetic traversal.
      // Break the presentation timestamp pair so no shot can cite an
      // interpolated time inside the unobserved interval.
      this.frames.length = 0;
      this.cursor = stamp;
      this.sourceStamp = this.recoveryEnd = -1;
      this.correction = 0;
    } else if (gap > .1 + TIME_EPS || path || (this.recoveryEnd < 0 && stamp - this.cursor > .34 + TIME_EPS)) {
      this.recover(frame, path);
    } else {
      const variation = Math.abs(arrival - this.arrival - gap);
      // Adapt to sender cadence separately from arrival jitter. A dropped
      // update can have zero timing variation and still drain the buffer.
      this.interval += .1 * (Math.min(gap, .034) - this.interval);
      this.lossReserve = Math.max(this.lossReserve * .90, Math.min(.05, gap - .034));
      this.jitter += .12 * (Math.min(variation, .08) - this.jitter);
      // Reordering often produces both a jitter spike and a skipped stamp.
      // Reserve for the larger interruption, without charging for it twice.
      const reserve = Math.max(1.05 * this.jitter, this.lossReserve);
      this.delay = MathUtils.clamp(this.interval + reserve, .015, .1);
    }
    this.clockOffset = Math.min(this.clockOffset, arrival - stamp);
    this.latest = stamp;
    this.arrival = arrival;
    this.frames.push(frame);
    return true;
  }

  // Retain unplayed segments. A newly validated route starts at the last
  // received position, which can be around a corner from the displayed one.
  // Only rebuild the timeline on loss, never on the steady path.
  recover(frame, path) {
    const held = this.frames.at(-1);
    // The newest packet can be several turns ahead of the rendered pose.
    const start = this.sampled ? this : this.frames[0];
    const route = [{
      stamp: this.cursor, p: this.position.toArray(), yaw: start.yaw,
      pitch: start.pitch, lean: start.lean, reload: start.reload,
      crouch: start.crouch, sliding: start.sliding, sprinting: start.sprinting,
      aiming: start.aiming, grounded: start.grounded, surface: start.surface
    }];
    for (const queued of this.frames) {
      if (queued.stamp > this.cursor) route.push({ ...queued, v: undefined });
    }
    if (path) {
      for (const corner of path) route.push({ ...held, p: corner.toArray(), v: undefined });
    }
    let length = 0;
    for (let i = 1; i <= route.length; i++) {
      length += segmentLength(route[i - 1].p, (route[i] ?? frame).p);
      if (i < route.length) route[i].stamp = length;
    }
    this.correction = length;
    // Retiming accounts for all acceleration on the unobserved route.
    // Do not multiply this speed by the backlog playback rate as well.
    // Use a gentler 13 m/s bridge for short gaps. A fixed 120 ms
    // minimum held even a small correction out of rewind for 14 ticks.
    const bridge = MathUtils.clamp(length / 13, .05, .12);
    const duration = Math.min(frame.stamp - this.cursor, Math.max(bridge, length / RECOVERY_SPEED));
    this.cursor = frame.stamp - duration;
    this.recoveryEnd = frame.stamp;
    this.delay = Math.max(this.delay, .06);
    route[0].stamp = this.cursor;
    this.frames.length = 0;
    this.frames.push(route[0]);
    let travelled = 0;
    for (let i = 1; i < route.length; i++) {
      const point = route[i];
      if (point.stamp <= travelled + .001 || point.stamp >= length - .001) continue;
      travelled = point.stamp;
      point.stamp = this.cursor + duration * travelled / length;
      this.frames.push(point);
    }
  }

  sample(dt) {
    const frames = this.frames;
    if (!frames.length) return null;
    // Reserve one delivery interval plus observed jitter. Hold the last known point if
    // the link stalls, so extrapolation cannot carry a player through cover.
    const error = this.latest - this.cursor - this.delay;
    let rate = 1 + MathUtils.clamp(error * 5, -.12, .15);
    if (this.recoveryEnd >= 0) {
      // Once real samples resume, spend the remaining speed budget draining
      // the backlog, easing back to sender speed over the last few packets.
      rate = this.cursor < this.recoveryEnd ? 1 : 1 + MathUtils.clamp(error * 22, 0, 1.16);
    }
    let next = Math.min(this.latest, this.cursor + dt * rate);
    if (this.recoveryEnd >= 0 && frames.length > 1) {
      // Bound *distance* across packet boundaries, including uneven segments.
      let budget = dt * RECOVERY_SPEED;
      for (let i = 1; i < frames.length; i++) {
        const from = frames[i-1], to = frames[i];
        const speed = segmentLength(from.p, to.p) / (to.stamp - from.stamp);
        const start = Math.max(this.cursor, from.stamp);
        const cost = (Math.min(next, to.stamp) - start) * speed;
        if (cost > budget) { next = start + budget / speed; break; }
        if (next <= to.stamp) break;
        budget -= cost;
      }
    }
    // Snap only to a real packet, never stamp an inferred route as real.
    if (Math.abs(next - this.recoveryEnd) <= TIME_EPS) next = this.recoveryEnd;
    if (this.latest - next <= TIME_EPS) next = this.latest;
    this.cursor = next;
    while (frames.length > 1 && frames[1].stamp <= this.cursor) frames.shift();
    const a = frames[0], b = frames[1] ?? a;
    const t = a === b ? 0 : MathUtils.clamp((this.cursor - a.stamp) / (b.stamp - a.stamp), 0, 1);
    // A retimed route is for display only. Its cursor is not evidence
    // that the sender ever occupied this position at that timestamp.
    this.sourceStamp = this.cursor < this.recoveryEnd ? -1 : this.cursor;
    if (this.cursor >= this.recoveryEnd && error < .02) this.recoveryEnd = -1;
    this.position.fromArray(a.p).lerp(end.fromArray(b.p), t);
    // Match velocity at packet boundaries when possible. Monotone tangents
    // prevent a wall stop or sudden reversal from overshooting either sample.
    if (this.recoveryEnd < 0 && a !== b && a.v && b.v && b.stamp - a.stamp <= .1 + TIME_EPS) {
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
    // Blend communicated velocity for the rig independently of the
    // playback rate. A held packet must settle instead of running in place.
    this.hasVelocity = !!(a.v && b.v);
    if (this.hasVelocity) {
      if (a === b) this.velocity.multiplyScalar(Math.exp(-dt * 28));
      else this.velocity.fromArray(a.v).lerp(end.fromArray(b.v), t);
    }
    this.crouch = a.crouch;
    this.sliding = a.sliding === true;
    this.sprinting = a.sprinting === true;
    this.aiming = a.aiming;
    this.grounded = a.grounded;
    this.surface = a.surface;
    this.reload = a.reload < 0 || b.reload < 0 ? a.reload : MathUtils.lerp(a.reload, b.reload, t);
    this.sampled = true;
    return this;
  }
}

function unchangedAtRest(a, b) {
  return a.grounded && b.grounded && !a.sliding && !b.sliding && !a.sprinting && !b.sprinting &&
    a.reload < 0 && b.reload < 0 && a.crouch === b.crouch && a.aiming === b.aiming &&
    // Lossy packets use float32 angles, reliable anchors use JSON doubles.
    Math.abs(a.yaw - b.yaw) < 1e-6 && Math.abs(a.pitch - b.pitch) < 1e-6 &&
    Math.abs(a.lean - b.lean) < 1e-6 &&
    segmentLength(a.p, b.p) < .001 && atRest(a.v) && atRest(b.v);
}

function atRest(v) {
  return !v || Math.hypot(v[0], v[1], v[2]) < .01;
}

function segmentLength(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const end = new Vector3();
