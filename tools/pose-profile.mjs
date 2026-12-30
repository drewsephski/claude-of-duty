// Isolate codec overhead from interpolation and transport scheduling.
// Run with node tools/pose-profile.mjs on an idle machine.
import { MotionBuffer } from '../src/net/MotionBuffer.js';
import { packPose, unpackPose } from '../src/net/PosePacket.js';

const round = 12;
const poses = Array.from({ length: 600 }, (_, i) => ({
  type: 'pose', round, life: 2, stamp: i / 60, surface: 1,
  grounded: true, sliding: false, crouch: false, sprinting: true, aiming: false,
  p: [3 * Math.sin(i / 60), 0, -12.25], v: [3 * Math.cos(i / 60), 0, 0],
  yaw: i / 100, pitch: -.1, lean: 0, reload: -1, time: 180 - i / 60
}));
for (const [format, encode, decode] of [
  ['json', p => JSON.stringify(p), p => JSON.parse(p)],
  ['binary', p => packPose(p, round), p => unpackPose(p, round)]
]) {
  const packets = poses.map(encode);
  const bytes = packets.reduce((n, p) => n + (p.byteLength ?? p.length), 0) / packets.length;
  const motion = new MotionBuffer();
  let checksum = 0;
  function measure(run) {
    const times = [];
    for (let j = 0; j < 180; j++) {
      motion.clear();
      const start = performance.now();
      for (let i = 0; i < poses.length; i++) checksum += run(i);
      if (j >= 10) times.push((performance.now() - start) * 1000 / poses.length);
    }
    times.sort((a,b) => a-b);
    return { medianUs: times[85], p95Us: times[161] };
  }
  const codec = measure(i => decode(encode(poses[i])).p[0]);
  const receive = measure(i => {
    const pose = decode(packets[i]);
    motion.push(pose, i / 60 + .05);
    motion.sample(1 / 120);
    return motion.sample(1 / 120).position.x;
  });
  if (!Number.isFinite(checksum)) throw new Error('Invalid pose');
  console.log({ format, bytes, codec, receive });
}
