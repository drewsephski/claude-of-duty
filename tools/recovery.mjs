import { pathToFileURL } from 'node:url';
import { MotionBuffer } from '../src/net/MotionBuffer.js';

// One moving peer at 8 m/s. Measure every possible display phase, including
// frames spanning the boundary between retimed and real sender samples.
export function replayRecovery(gap = .8) {
  const buffer = new MotionBuffer();
  const packet = stamp => ({ stamp, p: [8 * stamp, 0, 0], yaw: 0, pitch: 0, lean: 0, reload: -1 });
  buffer.push(packet(1), 1);
  buffer.sample(gap);
  const positions = [8], peakCm = { 120: 0, 60: 0, 30: 0 };
  const result = { peakCm };
  for (let i = 0; i < 360; i++) {
    const now = 1 + gap + i / 120;
    if (!(i % 2)) buffer.push(packet(now), now);
    const { position, sourceStamp } = buffer.sample(1/120);
    for (const hz of [120, 60, 30]) {
      const prev = positions.at(-120 / hz);
      if (prev !== undefined) peakCm[hz] = Math.max(peakCm[hz], Math.abs(position.x - prev) * 100);
    }
    positions.push(position.x);
    if (sourceStamp < 0) continue;
    const ms = i * 1000 / 120;
    result.realMs ??= ms;
    if (now - sourceStamp < .21) result.freshMs ??= ms;
    if (now - sourceStamp < .1) result.under100Ms ??= ms;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(replayRecovery()));
}

// Deterministic 60 Hz sender, 120 Hz receiver. Fire once per rendered frame
// at the *previous* submission. No scheduling or hardware costs are modeled.
export function replayLink({ rtt, jitter, loss, split, rate }, buffer = new MotionBuffer()) {
  const packets = [], ages = [];
  for (let i = 0; i < 3600; i++) {
    if ((i * 47 + 17) % 100 < loss) continue;
    const delay = Math.max(0, rtt * split + jitter * (i % 9 === 0 ? 2 : Math.sin(i * 1.7)));
    const stamp = i / 60;
    packets.push({ at: stamp + delay / 1000, stamp, p: [8 * stamp,0,0], v: [8,0,0],
      yaw: 0, pitch: 0, lean: 0, reload: -1 });
  }
  packets.sort((a,b) => a.at - b.at);
  let idx = 0, held = 0, unavailable = 0, reordered = 0, previous, visible;
  for (let i = 0; i < 7200; i++) {
    const now = i / 120;
    while (packets[idx]?.at <= now) {
      const p = packets[idx++];
      if (!buffer.push(p,p.at)) reordered++;
    }
    const pose = buffer.sample(1/120);
    if (!pose || i % (120 / rate)) continue;
    if (i > 120) {
      if (visible == null || visible < 0) unavailable++;
      else {
        ages.push(1000 * (now - visible) + rtt * (1 - split));
        if (visible === previous) held++;
      }
      previous = visible;
    }
    visible = pose.sourceStamp;
  }
  return { ages, held, unavailable, reordered };
}
