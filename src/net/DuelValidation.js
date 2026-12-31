import { TIME_EPS } from '../core/Time.js';
import { Vector3 } from 'three';

// Derive a bounded reconciliation path only when a missing stretch turns
// a corner. The navigation grid is advisory. Check each segment against
// actual cover, including the shutters added for duel mode.
const from = new Vector3(), to = new Vector3(), point = new Vector3(), endPoint = new Vector3();
function obstructed(bvh, a, b) {
  from.copy(a).y += .72;
  to.copy(b).y += .72;
  return bvh.occluded(from, to, .005);
}

export function movementPath(world, start, end, elapsed) {
  const dx = end.x - start.x, dz = end.z - start.z;
  const budget = .24 + elapsed * 12; // sprint with slide boost peaks at 10.74 m/s
  if (dx*dx + dz*dz > budget*budget || Math.abs(end.y - start.y) > .55 + elapsed * 16) return false;
  if (!obstructed(world.bvh, start, end)) return null;
  if (elapsed < .07 - TIME_EPS) return false;
  const path = world.duel.nav.findPath(start.x, start.z, end.x, end.z);
  if (!path || path.length > 12) return false;
  let previous = start, distance = 0;
  for (const p of path) {
    if (obstructed(world.bvh, previous, p)) return false;
    distance += previous.distanceTo(p);
    previous = p;
  }
  if (distance + previous.distanceTo(end) > budget || obstructed(world.bvh, previous, end)) return false;
  return path;
}

// Reliable fire and lossy movement arrive on different SCTP streams.
// Reconstruct the foot anchor of the submitted eye, independently of
// trigger cadence. Only interpolate across a short, unobstructed segment.
export function validOrigin(origin, stamp, poses, position, bvh, view = undefined) {
  const time = view === undefined ? stamp : view;
  if (!Number.isFinite(time) || time < 0 || time > stamp + TIME_EPS || stamp - time > .1 + TIME_EPS) return false;
  let before = null, after = null;
  for (const pose of poses) {
    if (pose.stamp <= time) before = pose;
    else { after = pose; break; }
  }
  const nearest = !after || (before && time - before.stamp <= after.stamp - time) ? before : after;
  let delta = nearest ? Math.abs(nearest.stamp - time) : .04;
  if (view !== undefined && (!nearest || delta > .1 + TIME_EPS)) return false;
  let feet = nearest ? point.fromArray(nearest.p) : position;
  if (before && after && delta > TIME_EPS && after.stamp - before.stamp <= .1 + TIME_EPS) {
    point.fromArray(before.p);
    endPoint.fromArray(after.p);
    if (obstructed(bvh, point, endPoint)) return false;
    feet = point.lerp(endPoint, (time - before.stamp) / (after.stamp - before.stamp));
    delta = 0;
  }
  const allowance = Math.min(1.65, delta * 12);
  const dx = origin.x - feet.x, dz = origin.z - feet.z;
  if (dx*dx + dz*dz > (.56 + allowance) ** 2) return false;
  if (origin.y < feet.y + .55 - allowance || origin.y > feet.y + 2 + allowance) return false;
  from.set(feet.x, origin.y, feet.z);
  return !bvh.occluded(from, origin, .005);
}
