import { Vector3 } from 'three';

// Keep a bounded copy of the host's capsules. A guest sends the timestamp
// it actually saw, never a hit verdict or a replacement target position.
export class HitHistory {
  constructor(target) {
    this.target = target;
    this.samples = Array.from({ length: 32 }, () => ({
      stamp: -1, life: -1, position: new Vector3(),
      hitboxes: target.hitboxes.map(({ name, zone, radius }) => ({
        name, zone, radius, a: new Vector3(), b: new Vector3()
      }))
    }));
    this.count = 0;
  }

  record(stamp, life) {
    const sample = this.samples[this.count++ % this.samples.length];
    sample.stamp = stamp;
    sample.life = life;
    sample.position.copy(this.target.position);
    for (let i = 0; i < sample.hitboxes.length; i++) {
      const source = this.target.hitboxes[i];
      sample.hitboxes[i].a.copy(source.a);
      sample.hitboxes[i].b.copy(source.b);
    }
  }

  at(stamp, now, life, pingMs) {
    if (!Number.isFinite(stamp) || stamp < 0 || stamp > now) return null;
    const limit = Math.min(.2, .1 + (pingMs ?? 100) / 1000);
    const time = Math.max(now - limit, stamp);
    for (let i = this.count - 1; i >= Math.max(0, this.count - this.samples.length); i--) {
      const sample = this.samples[i % this.samples.length];
      if (sample.life !== life || now - sample.stamp > .21) break;
      if (sample.stamp <= time + 1 / 240) return sample;
    }
    return null;
  }
}
