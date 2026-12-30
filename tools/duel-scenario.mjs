// Runs in a disposable browser page. Only the start of each exchange is
// staged. Aim, movement, rounds, collisions and scoring use the live match.
export function installDuelScenario({ rtt, loss, outage, jitter, stall }) {
  const g = window.__game, h = window.__harness;
  const d = g.online, room = d.room;
  const send = room.sendPose.bind(room), reliable = room.send.bind(room);
  let sequence = 0, dropped = 0, previous = 0, elapsed = 0;
  const round = room.round;
  const base = rtt * (d.host ? .35 : .65);
  const stats = { injected: { rtt, loss, outage, jitter, stall }, sends: [], arrivals: [], displayed: [] };
  // The age on receipt includes travel in both directions, interpolation
  // and the time the last submitted frame stayed on the guest's screen.
  if (d.host) {
    const receive = d.receiveShot.bind(d);
    stats.rewindAges = [];
    d.receiveShot = packet => {
      if (!packet.pellet && packet.seen >= 0 && packet.seenLife === d.localLife) {
        stats.rewindAges.push((g.match.elapsed - packet.seen) * 1000);
      }
      return receive(packet);
    };
  }
  for (const key of Object.keys(d.metrics ?? {})) d.metrics[key] = key === 'rejected' ? {} : 0;
  const start = performance.now();
  // Delay just one client's animation callback, leaving the browser free
  // to service its transport and fixed-step timer during the interruption.
  if (!d.host && stall) {
    const tick = g.loop._tick;
    g.loop._tick = now => {
      if (elapsed < 5) return tick(now);
      g.loop._tick = tick;
      setTimeout(() => { if (g.loop.running) requestAnimationFrame(tick); }, stall);
    };
  }
  room.sendPose = pose => {
    const i = sequence++;
    const sent = performance.now();
    stats.sends.push([pose.stamp, performance.timeOrigin + sent]);
    if ((i * 47 + 17) % 100 < loss || (outage && !d.host && elapsed >= .6 && elapsed < .6 + outage / 1000)) {
      dropped++;
      return true;
    }
    if (!base && !jitter) return send(pose);
    const delay = Math.max(0, base + jitter * (i % 9 === 0 ? 2 : Math.sin(i * 1.7)));
    setTimeout(() => { if (room.round === round) send(pose); }, delay);
    return true;
  };
  // Reliable messages stay in order even if movement is reordered.
  if (base) room.send = packet => {
    if (room.round !== round) return reliable(packet);
    setTimeout(() => { if (room.round === round) reliable(packet); }, base);
  };
  const push = d.motion.push.bind(d.motion);
  d.motion.push = (...args) => {
    const accepted = push(...args);
    if (accepted) stats.arrivals.push([args[0].stamp, performance.timeOrigin + performance.now()]);
    return accepted;
  };
  const present = d.present.bind(d);
  d.present = alpha => {
    present(alpha);
    if (d.seen >= 0 && d.seen !== previous) {
      stats.displayed.push([d.seen, performance.timeOrigin + performance.now()]);
      previous = d.seen;
    }
  };
  // A 6-second sequence leaves time for normal respawn and spawn protection.
  // Put both controllers and their validation anchors in the same clear lane
  // at the start, as in friends.spec. Await actual packets before firing.
  window.driveDuel = tick => {
    elapsed = tick / 120;
    const phase = tick % 720;
    const attack = (Math.floor(tick / 720) % 2 === 0) === d.host;
    if (!phase) {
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
  window.duelReport = () => ({
    ...stats, dropped, seconds: (performance.now() - start) / 1000,
    metrics: d.metrics, player: g.match.players.get(0), lives: [d.localLife, d.remoteLife]
  });
}

// Compare only same-machine peers. Absolute clocks are from the same OS.
// Match interpolation to the two original sender stamps, never to route time.
export function summarizeDuel(samples, stats) {
  for (const [index, result] of samples.entries()) {
    const own = result.duel, peer = samples[1-index].duel;
    const times = new Map(peer.sends);
    const transit = own.arrivals.filter(([stamp]) => times.has(stamp))
      .map(([stamp, now]) => now - times.get(stamp));
    const motion = [];
    let i = 0;
    for (const [stamp, now] of own.displayed) {
      while (i + 1 < peer.sends.length && peer.sends[i+1][0] <= stamp) i++;
      const a = peer.sends[i], b = peer.sends[i + 1];
      if (!a || !b || stamp < a[0] || b[0] - a[0] > .1) continue;
      const t = (stamp - a[0]) / (b[0] - a[0]);
      motion.push(now - a[1] - t * (b[1] - a[1]));
    }
    own.poseHz = own.sends.length / own.seconds;
    const gaps = own.sends.slice(1).map((row,i) => row[1] - own.sends[i][1]);
    own.sendGapMs = gaps.length ? stats(gaps) : null;
    own.arrivalHz = own.arrivals.length / own.seconds;
    own.networkMs = transit.length ? stats(transit) : null;
    own.motionMs = motion.length ? stats(motion) : null;
    own.hitRate = own.player.shots ? own.player.hits / own.player.shots : null;
    if (own.rewindAges) {
      own.rewindMs = own.rewindAges.length ? stats(own.rewindAges) : null;
      delete own.rewindAges;
    }
    own.meanConfirmMs = own.metrics?.confirmed ? own.metrics.confirmMs / own.metrics.confirmed : null;
    delete own.arrivals;
    delete own.displayed;
  }
  for (const sample of samples) delete sample.duel.sends;
}
