import * as THREE from 'three';
import { NEST, POSTS } from '../world/Towers.js';

// Marksmen change firing slots behind the parapet, expose themselves to
// acquire a target, then give a brief glint before committing to a shot.
export function deployMarksman(agent, initial) {
  const post = POSTS[agent.character.id - 1];
  agent.spawn(post, Math.atan2(post.x - NEST.x, post.z - NEST.z));
  agent.post = post;
  agent.slot = 0;
  agent.coverTime = initial ? (agent.character.id - 1) * 1.35 : 0.8;
  agent.tracking = 0;
  agent.glint = false;
}

export function updateMarksman(agent, player, dt) {
  const c = agent.character;
  if (!c.alive) {
    agent.glint = false;
    c.update(dt);
    return;
  }
  const p = agent.position;
  agent.coverTime -= dt;
  const dx = agent.post.x + agent.slot - p.x;
  c.velocity.x = THREE.MathUtils.clamp(dx / dt, -1.7, 1.7);
  p.x += c.velocity.x * dt;
  c.position.copy(p);
  const hidden = agent.coverTime > 0;
  const aim = player.getEyePosition(_target);
  _origin.copy(p).y += 1.48;
  _dir.subVectors(aim, _origin);
  const yaw = Math.atan2(-_dir.x, -_dir.z);
  const pitch = Math.atan2(_dir.y, Math.hypot(_dir.x, _dir.z));
  c.update(dt, { yaw, pitch, stance: hidden ? 'prone' : 'stand', aiming: !hidden });
  c.rig.getMuzzle(_origin, _dir, .72);
  const visible = !hidden && player.alive && !agent.bvh.occluded(_origin, aim);
  agent.tracking = visible ? agent.tracking + dt : 0;
  const delay = 2.2 - agent.skill;
  agent.glint = agent.tracking > delay - 0.75;
  if (agent.tracking < delay && agent.coverTime > -4) return;
  if (visible && agent.tracking >= delay) {
    aim.y -= 0.18;
    const error = 0.55 - 0.44 * agent.skill;
    aim.x += agent.rng.range(-error, error);
    aim.y += agent.rng.range(-error, error);
    agent.onFire(_origin, _dir.subVectors(aim, _origin).normalize(), agent);
    c.rig.addRecoil();
  }
  agent.glint = false;
  agent.slot = agent.rng.range(-1.8, 1.8);
  agent.coverTime = agent.rng.range(1.7, 3.1);
  agent.tracking = 0;
}

const _target = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
