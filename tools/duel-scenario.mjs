import { shotTimeline } from './duel-latency.mjs';
// Disposable same-machine WebRTC peers. Keep the original staged exchanges
// for comparison. In traversal mode neither controller is ever relocated.
export function installDuelScenario(options) {
  const { rtt, loss, outage, jitter, stall, split = .35, burst, guestHz } = options;
  const g = window.__game, h = window.__harness;
  const d = g.online, room = d.room, round = room.round;
  const send = room.sendPose.bind(room), reliable = room.send.bind(room);
  const base = rtt * (d.host ? split : 1 - split);
  const stats = { injected: options, round, sends: [], arrivals: [], displayed: [],
    dropped: 0, refused: 0, reordered: 0, reliableAnchors: 0, activeMs: 0,
    outgoing: [], incoming: [], confirmations: [], rewindAges: [], liveRewindAges: [], frameToShot: [],
    repeats: 0, maxHeldMs: 0, synthetic: 0, maxSyntheticMs: 0, maxStepCm: 0 };
  const absolute = () => performance.timeOrigin + performance.now();
  const key = p => p.life + '/' + p.shot;
  const start = performance.now();
  let sequence = 0, elapsed = 0, lastPresent = start, active = false;
  for (const [name,value] of Object.entries(d.metrics)) d.metrics[name] = typeof value === 'number' ? 0 : {};

  const pending = new Map();
  const mark = g.input._markTrigger, reject = d.reject.bind(d);
  let pressed, receipt, movementStart;
  g.input._markTrigger = function() { pressed = absolute(); mark.call(this); };
  d.reject = (reason, local) => {
    if (!local && receipt) receipt[3] = reason;
    return reject(reason,local);
  };
  const confirm = d.confirm.bind(d), receive = d.receive.bind(d);
  d.confirm = shot => {
    const fired = d.firedAt[shot % d.firedAt.length];
    if (fired) stats.confirmations.push(performance.now() - fired);
    const info = pending.get(d.localLife + '/' + shot);
    if (info && fired) info.confirmed = absolute();
    confirm(shot);
  };
  d.receive = packet => {
    if (packet.type === 'shot' && !packet.pellet) {
      receipt = [key(packet), absolute()];
      stats.incoming.push(receipt);
      if (d.host && packet.seen >= 0 && packet.seenLife === d.localLife) {
        const age = (g.match.elapsed - packet.seen) * 1000;
        stats.rewindAges.push(age);
        if (g.player.alive && d.rival.alive && packet.life === d.remoteLife) stats.liveRewindAges.push(age);
      }
    }
    if (packet.type === 'pose' && packet.life === d.remoteLife && packet.stamp < d.motion.latest) stats.reordered++;
    if (packet.type === 'pose') movementStart = absolute();
    const result = receive(packet);
    if (receipt) {
      receipt[2] = absolute();
      receipt = null;
    }
    return result;
  };
  // Count only rays with an authoritative target. A valid trace stopped by
  // cover or spread is different from a packet denied before raycasting.
  const fire = g.combat.fireBullet;
  if (d.host) {
    stats.traces = { host: { rays: 0, damage: 0 }, guest: { rays: 0, damage: 0 } };
    g.combat.fireBullet = function(shot) {
      const target = shot.history?.target;
      // In the range only, restore the target before each ray. The host
      // still runs the real validation, ballistics and damage pipeline.
      if (options.range) (shot.firstPerson ? d.rival : g.player).health = 100;
      const protectedTarget = shot.firstPerson ? d.rival.spawnProtected : g.player.spawnProtect > 0;
      const hp = shot.firstPerson ? d.rival.health : g.player.health;
      const result = fire.call(this,shot);
      if (target) {
        const count = shot.firstPerson ? stats.traces.host : stats.traces.guest;
        count.rays++;
        const hit = (shot.firstPerson ? d.rival.health : g.player.health) < hp;
        if (hit) count.damage++;
        if (!shot.firstPerson && receipt) receipt[3] = hit ? 'damage' : protectedTarget ? 'protected' : 'no-damage';
      }
      return result;
    };
  }
  const tick = g.loop._tick;
  let stalled = false;
  if (!d.host && (stall || guestHz)) {
    g.loop._tick = now => {
      if (!g.loop.running) return;
      if (room.round !== round) return tick(now);
      if (stall && elapsed >= 5 && !stalled) {
        stalled = true;
        setTimeout(() => {
          if (g.loop.running) g.loop._raf = requestAnimationFrame(g.loop._tick);
        }, stall);
      } else if (guestHz && now - g.loop._lastFrame < 1000 / guestHz - 1) {
        g.loop._raf = requestAnimationFrame(g.loop._tick);
      } else tick(now);
    };
  }
  room.sendPose = pose => {
    const i = sequence++;
    const sample = [pose.stamp, absolute(), pose.life];
    stats.sends.push(sample);
    if ((i * 47 + 17) % 100 < loss || (burst && i % 240 >= 180 && i % 240 < 180 + burst) ||
        (outage && !d.host && elapsed >= .6 && elapsed < .6 + outage / 1000)) {
      // The sender did send it. Include this network drop in the ping
      // watermark used by FriendRoom, but never deliver it to the receiver.
      room.sentPoses++;
      stats.dropped++;
      return true;
    }
    const deliver = () => {
      if (room.round !== round) return false;
      sample[3] = absolute();
      if (send(pose) !== false) return true;
      stats.refused++;
      return false;
    };
    if (!base && !jitter) return deliver();
    setTimeout(deliver, Math.max(0, base + jitter * (i % 9 === 0 ? 2 : Math.sin(i * 1.7))));
    return true;
  };
  room.send = packet => {
    if (room.round !== round) return reliable(packet);
    let info;
    if (packet.type === 'shot' && !packet.pellet) {
      info = { stamp: packet.stamp, view: packet.view, seen: packet.seen, seenLife: packet.seenLife,
        present: performance.timeOrigin + lastPresent, press: pressed };
      pressed = undefined;
      pending.set(key(packet), info);
      stats.outgoing.push([key(packet), absolute(), info]);
      stats.frameToShot.push(performance.now() - lastPresent);
    }
    if (packet.type === 'pose') stats.reliableAnchors++;
    const deliver = () => {
      if (room.round !== round) return;
      if (info) {
        info.buffered = room.connection.dataChannel.bufferedAmount;
        info.wire = absolute();
      }
      return reliable(packet);
    };
    if (!base) return deliver();
    setTimeout(deliver, base);
  };
  const push = d.motion.push.bind(d.motion);
  d.motion.push = (...args) => {
    const accepted = push(...args);
    if (accepted) stats.arrivals.push([args[0].stamp, absolute(), movementStart]);
    return accepted;
  };
  const present = d.present.bind(d);
  const head = d.rival.position.clone(), lastHead = head.clone();
  const root = head.clone(), lastRoot = head.clone(), velocity = head.clone(), lastVelocity = head.clone();
  const steps = stats.steps = { ordinary: [], correction: [], staged: [], respawn: [] };
  let reset = null, previousMs = 0, rootReady = false;
  let previous = -1, life = -1, held = 0, synthetic = 0;
  d.present = alpha => {
    present(alpha);
    const now = performance.now(), ms = now - lastPresent;
    if (active) stats.activeMs += ms;
    lastPresent = now;
    active = g.player.alive && !d.remotePaused && d.countdown <= 0;
    if (!d.rival.alive) { life = -1; reset = 'respawn'; return; }
    root.lerpVectors(d.before, d.rival.position, alpha);
    if (rootReady && d.remoteLife !== life) reset ??= 'respawn';
    const kind = reset || (d.motion.recoveryEnd >= 0 || d.seen < 0 ? 'correction' : 'ordinary');
    d.rival.getEyePosition(head,alpha);
    if (ms > 0 && rootReady) {
      velocity.subVectors(root,lastRoot).multiplyScalar(1000/ms);
      const step = 100 * root.distanceTo(lastRoot);
      // Velocities describe the midpoints of two unequal intervals.
      const acceleration = previousMs && !reset ? velocity.distanceTo(lastVelocity)*2000/(previousMs+ms) : null;
      steps[kind].push([step,velocity.length(),acceleration,100 * head.distanceTo(lastHead)]);
      lastVelocity.copy(velocity);
    }
    previousMs = !reset && rootReady ? ms : 0;
    rootReady = true;
    lastRoot.copy(root);
    if (!reset && life === d.remoteLife) stats.maxStepCm = Math.max(stats.maxStepCm,100 * head.distanceTo(lastHead));
    else { previous = -1; held = synthetic = 0; }
    // A staged relocation reaches the receiver several frames after
    // the controller moves. Keep the entire transition in its own group.
    if (d.motion.sampled && d.seen >= 0) reset = null;
    life = d.remoteLife;
    lastHead.copy(head);
    if (d.seen < 0) {
      stats.synthetic++;
      synthetic += ms;
      stats.maxSyntheticMs = Math.max(synthetic, stats.maxSyntheticMs);
      held = 0;
    } else {
      synthetic = 0;
      if (d.seen === previous) { stats.repeats++; held += ms; } else held = 0;
      stats.maxHeldMs = Math.max(held, stats.maxHeldMs);
      stats.displayed.push([d.seen, absolute(), life, held > 0]);
    }
    previous = d.seen;
  };
  window.setDuelTick = tick => { elapsed = tick / 120; };
  // A 6-second sequence leaves time for normal respawn and spawn protection.
  // Put both controllers and their validation anchors in the same clear lane
  // at the start, as in friends.spec. Await actual packets before firing.
  window.driveDuel = tick => {
    elapsed = tick / 120;
    const phase = tick % 720;
    const attack = (Math.floor(tick / 720) % 2 === 0) === d.host;
    if (!tick || (!options.range && !phase)) {
      reset = 'staged';
      life = -1;
      h.releaseAll();
      const side = d.host ? -1 : 1;
      d.position.set(-side * 1.5, .12, -18);
      d.motion.clear();
      d.poses.length = 0;
      d.poseStart = g.match.elapsed;
      d.poseArrival = performance.now() / 1000;
      d.seen = d.previousCursor = -1;
      d.presented = null;
      h.teleport(side * 1.5, .12, -18);
      g.player.yaw = side * Math.PI / 2;
      g.player.pitch = -.10;
    }
    if (!g.player.alive) { h.releaseAll(); return; }
    if (options.range) {
      // Sustained simultaneous carbine fire in the clear lane. No further
      // teleports, no rewrites of history or network state.
      g.weapon.ammo = g.weapon.spec.magSize;
      if (d.motion.latest >= 0) h.aimAtEnemy();
      h.ads(true);
      h.fire(tick >= 150 && tick % 180 < 150 && tick < options.range - 90);
      return;
    }
    if (phase > 36 && phase < 250 && d.motion.latest >= 0) h.aimAtEnemy();
    h.key('KeyA', phase >= 38 && phase < 65);
    h.key('KeyD', phase >= 65 && phase < 92);
    h.key('KeyE', phase >= 48 && phase < 92);
    h.key('KeyC', (phase >= 65 && phase < 99) || (phase >= 490 && phase < 521));
    h.ads(phase >= 70 && phase < 245 && (phase < 180 || phase > 204));
    const grenade = attack && tick >= 1440;
    h.fire((attack && phase >= 122 && phase < 242) || (grenade && phase >= 587 && phase < 644));
    h.key('KeyR', attack && phase === 250);
    h.key('KeyW', phase >= 411 && phase < 510);
    h.key('ShiftLeft', phase >= 413 && phase < 489);
    h.key('Space', phase === 545);
    h.key('KeyB', grenade && phase === 575);
  };
  window.duelReport = () => {
    g.input._markTrigger = mark;
    d.reject = reject;
    g.combat.fireBullet = fire;
    g.loop._tick = tick;
    room.send = reliable;
    room.sendPose = send;
    d.receive = receive;
    d.present = present;
    d.confirm = confirm;
    d.motion.push = push;
    return { ...stats, seconds: (performance.now() - start) / 1000,
      metrics: d.metrics, player: g.match.players.get(0), lives: [d.localLife, d.remoteLife] };
  };
}

// Absolute clocks share an OS. Never ascribe synthetic travel time to a
// sender. Report frozen samples separately and include them in the full tail.
export function summarizeDuel(samples, stats) {
  const summary = a => a.length ? { count: a.length, ...stats(a) } : null;
  function transit(sent, received) {
    const times = new Map(sent);
    return summary(received.filter(([id]) => times.has(id)).map(([id,now]) => now - times.get(id)));
  }
  for (const [index, result] of samples.entries()) {
    const own = result.duel, peer = samples[1-index].duel;
    const motion = [], all = [], repeated = [];
    let i = 0;
    own.unmatched = 0;
    for (const [stamp, now, life, repeat] of own.displayed) {
      while (i + 1 < peer.sends.length && peer.sends[i+1][0] <= stamp) i++;
      const a = peer.sends[i], b = peer.sends[i + 1];
      if (!a || a[2] !== life || stamp < a[0]) { own.unmatched++; continue; }
      let sent = a[1];
      if (stamp > a[0]) {
        if (!b || b[2] !== life || b[0] - a[0] > .1 + 1e-9) { own.unmatched++; continue; }
        sent += (stamp - a[0]) / (b[0] - a[0]) * (b[1] - a[1]);
      }
      (repeat ? repeated : motion).push(now - sent);
      all.push(now - sent);
    }
    if (own.steps) {
      own.root = {};
      for (const [kind, steps] of Object.entries(own.steps)) {
        own.root[kind] = { cm: summary(steps.map(s=>s[0])), metresPerSecond: summary(steps.map(s=>s[1])),
          acceleration: summary(steps.map(s=>s[2]).filter(Number.isFinite)), headCm: summary(steps.map(s=>s[3])) };
      }
      delete own.steps;
    }
    own.shots = shotTimeline(own,peer,summary);
    own.poseHz = own.sends.length / own.seconds;
    own.activeHz = own.activeMs ? 1000 * (own.sends.length - own.refused) / own.activeMs : null;
    own.lossFraction = own.dropped / Math.max(1, own.sends.length - own.refused);
    own.sendGapMs = summary(own.sends.slice(1).map((row,i) => row[1] - own.sends[i][1]));
    own.arrivalHz = own.arrivals.length / own.seconds;
    own.networkMs = transit(peer.sends, own.arrivals);
    own.reliableMs = transit(peer.outgoing, own.incoming);
    own.motionMs = summary(motion);
    own.includingHeldMs = summary(all);
    own.heldMs = summary(repeated);
    own.hitRate = own.player.shots ? own.player.hits / own.player.shots : null;
    own.rewindMs = summary(own.rewindAges);
    own.liveRewindMs = summary(own.liveRewindAges);
    own.confirmMs = summary(own.confirmations);
    own.frameToShotMs = summary(own.frameToShot);
    own.meanConfirmMs = own.confirmMs?.mean ?? null;
  }
  for (const {duel} of samples) {
    for (const key of ['sends','arrivals','incoming','outgoing','displayed','confirmations','rewindAges','liveRewindAges','frameToShot']) delete duel[key];
  }
}
