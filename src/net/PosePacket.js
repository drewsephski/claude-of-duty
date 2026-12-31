// Only the lossy movement stream uses this format. Retain double precision
// for the exact timestamp that the guest echoes in its reliable shot.
export const POSE_BYTES = 60;

// Default callers own their packet. The live data channel can instead
// supply a persistent view because send() snapshots the bytes immediately.
export function packPose(pose, round, view = new DataView(new ArrayBuffer(POSE_BYTES))) {
  view.setUint32(0, round, true);
  view.setUint16(4, pose.life, true);
  view.setUint8(6, pose.surface);
  view.setUint8(7, Number(pose.grounded) | pose.crouch << 1 | pose.aiming << 2 |
    pose.sprinting << 3 | pose.sliding << 4);
  view.setFloat64(8, pose.stamp, true);
  for (let i = 0; i < 3; i++) {
    view.setFloat32(16 + i*4, pose.p[i], true);
    view.setFloat32(28 + i*4, pose.v[i], true);
  }
  view.setFloat32(40, pose.yaw, true);
  view.setFloat32(44, pose.pitch, true);
  view.setFloat32(48, pose.lean, true);
  view.setFloat32(52, pose.reload, true);
  view.setFloat32(56, pose.time, true);
  return view.buffer;
}

export function unpackPose(buffer, round) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== POSE_BYTES) return null;
  const view = new DataView(buffer);
  const flags = view.getUint8(7);
  if (view.getUint32(0, true) !== round || flags > 31) return null;
  return {
    type: 'pose', round, life: view.getUint16(4, true), surface: view.getUint8(6),
    grounded: !!(flags & 1), crouch: !!(flags & 2), aiming: !!(flags & 4),
    sprinting: !!(flags & 8), sliding: !!(flags & 16),
    stamp: view.getFloat64(8, true),
    p: [view.getFloat32(16, true), view.getFloat32(20, true), view.getFloat32(24, true)],
    v: [view.getFloat32(28, true), view.getFloat32(32, true), view.getFloat32(36, true)],
    yaw: view.getFloat32(40, true), pitch: view.getFloat32(44, true),
    lean: view.getFloat32(48, true), reload: view.getFloat32(52, true), time: view.getFloat32(56, true)
  };
}
