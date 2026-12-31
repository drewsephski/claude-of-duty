import { TIME_EPS } from '../core/Time.js';
import { Vector3 } from 'three';

// A guest sees a delayed host frame before the reliable shot travels back.
// Allow one measured round trip plus up to 100 ms for interpolation and
// presentation. Leave a tick for bracketing in the 32-sample, 120 Hz ring.
export function rewindLimit(pingMs) {
  const rtt = Number.isFinite(pingMs) ? Math.max(0, pingMs) : 100;
  return Math.min(.25, .1 + rtt / 1000);
}

function snapshot(target, hitboxes) {
  return {
    target, stamp: -1, life: -1,
    hitboxes: hitboxes.map(({ name, zone, radius }) => ({
      name, zone, radius, a: new Vector3(), b: new Vector3()
    }))
  };
}

// Host-owned capsules. The guest specifies only the time it saw. All
// interpolations write to scratch so multiple pellets see the same history.
export class HitHistory {
  constructor(target, hitboxes = target.hitboxes, capacity = 32) {
    this.hitboxes = hitboxes;
    this.samples = Array.from({ length: capacity }, () => snapshot(target, hitboxes));
    this.result = snapshot(target, hitboxes);
    this.count = 0;
  }

  record(stamp, life) {
    const sample = this.samples[this.count++ % this.samples.length];
    sample.stamp = stamp;
    sample.life = life;
    for (let i = 0; i < sample.hitboxes.length; i++) {
      sample.hitboxes[i].a.copy(this.hitboxes[i].a);
      sample.hitboxes[i].b.copy(this.hitboxes[i].b);
    }
  }

  blend(a, b, t) {
    const out = this.result;
    out.life = b.life;
    out.stamp = a.stamp + (b.stamp - a.stamp) * t;
    for (let i = 0; i < out.hitboxes.length; i++) {
      out.hitboxes[i].a.lerpVectors(a.hitboxes[i].a, b.hitboxes[i].a, t);
      out.hitboxes[i].b.lerpVectors(a.hitboxes[i].b, b.hitboxes[i].b, t);
    }
    return out;
  }

  // Same interpolation as the last rendered skeleton. Keep this snapshot
  // stable while subsequent physics ticks run before another frame appears.
  present(alpha) {
    if (!this.count) return null;
    const n = this.samples.length;
    const b = this.samples[(this.count - 1) % n];
    const a = this.count > 1 ? this.samples[(this.count - 2) % n] : b;
    return this.blend(a.life === b.life ? a : b, b, alpha);
  }

  at(stamp, now, life, pingMs) {
    if (!Number.isFinite(stamp) || stamp < 0 || stamp > now + TIME_EPS) return null;
    // Do not substitute an unrelated pose at the limit of the rewind window.
    if (now - stamp > rewindLimit(pingMs) + TIME_EPS) return null;
    const time = stamp;
    let newer = null;
    for (let i = this.count - 1; i >= Math.max(0, this.count - this.samples.length); i--) {
      const sample = this.samples[i % this.samples.length];
      // The older bracketing tick can precede the eligible shot window.
      if (sample.life !== life) break;
      if (Math.abs(time - sample.stamp) <= TIME_EPS) return sample;
      if (sample.stamp < time) {
        if (!newer || newer.stamp - sample.stamp > 1 / 60 + TIME_EPS) return null;
        return this.blend(sample, newer, (time - sample.stamp) / (newer.stamp - sample.stamp));
      }
      newer = sample;
    }
    return null;
  }
}
