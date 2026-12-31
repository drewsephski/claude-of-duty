// Installs on a disposable gameplay page. The pilot only steers the controller,
// never moves a capsule, clears a network buffer or overrides world collision.
export function installTraversal(fullMatch = false) {
  const g = window.__game, h = window.__harness, p = g.player;
  const online = g.online, nav = g.nav;
  const circuit = [[0,-65],[26,-32],[26,16],[8,51],[-10,52],[-26,16],[-26,-32],[0,-32]];
  const path = [], last = p.position.clone(), probe = p.eye.clone();
  const startGun = g.weapon.spec;
  const alt = g.menu.loadout.guns.find(el => el.dataset.gun === 'shotgun');
  const stats = window.traversal = { metres: 0, goals: 0, stuck: 0, jumps: 0, turns: 0,
    shots: 0, sprint: 0, slide: 0, ads: 0, switches: 0, blasts: 0, sectors: [], maxEnemies: 0 };
  let goal = 0, index = 0, retry = 0, progress = 0, distance = 0, lastCheck = 0;
  let alive = false, turn = 0, prev = 0;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (x, n) => Math.max(-n,Math.min(n,x));
  // In complete duels spend part of each exchange flanking through
  // different lanes before pursuing. Let natural cover break sight lines.
  const flanking = tick => fullMatch && tick % 1920 < 1080;
  function route(tick) {
    const side = ((Math.floor(tick / 960) % 2 === 0) === online?.host) ? 1 : -1;
    const [x,z] = flanking(tick) ? [side * 5, side > 0 ? -18 : 6] : online ? [online.rival.position.x, online.rival.position.z] : circuit[goal];
    const cell = nav.nearestCell(x,z,28);
    if (cell < 0) { goal = (goal+1) % circuit.length; return; }
    nav.findPath(p.position.x,p.position.z,nav.worldX(cell%nav.w),nav.worldZ(Math.floor(cell/nav.w)),path);
    index = 0;
    retry = tick + (online ? 90 : 960);
  }
  window.driveRoute = tick => {
    if (!p.alive || online?.countdown > 0 || online?.remotePaused) {
      if (alive) h.releaseAll();
      alive = false;
      return 0;
    }
    if (!alive) {
      last.copy(p.position);
      retry = lastCheck = tick;
      progress = 0;
      prev = g.weapon.totalShots;
      alive = true;
    }
    const pos = p.position;
    const moved = Math.hypot(last.x-pos.x,last.z-pos.z);
    stats.metres += moved;
    progress += moved;
    last.copy(pos);
    if (tick % 60 === 0) {
      const sector = Math.floor(pos.x/12) + ',' + Math.floor(pos.z/12);
      if (!stats.sectors.includes(sector)) stats.sectors.push(sector);
    }
    const phase = tick % 900;
    const tape = window.recording?.inputs;
    const command = window.playback ? tape[tick] : steer(tick, phase, pos);
    if (tape && !window.playback) tape.push(command);
    const [dx, dy, mask, scope, firing, turning] = command;
    if (dx || dy) h.look(dx,dy);
    for (let i = 0; i < keys.length; i++) h.key(keys[i],!!(mask & (1 << i)));
    h.ads(scope);
    h.fire(firing);
    stats.shots += Math.max(0,g.weapon.totalShots-prev);
    prev = g.weapon.totalShots;
    if (p.sprinting) stats.sprint++;
    if (p.sliding) stats.slide++;
    if (scope) stats.ads++;
    if (mask & 64) stats.jumps++;
    let flags = (scope ? 1 : 0) | (turning ? 2 : 0);
    if (!online) {
      if (phase === 240 || phase === 660) {
        g.camera.getWorldDirection(probe).multiplyScalar(9).add(p.eye);
        probe.y = .65;
        g.combat.detonate(probe,g.playerTarget,'A');
        stats.blasts++;
      }
      if (phase >= 240 && phase < 300 || phase >= 660 && phase < 720) flags |= 4;
      if (tick%1800 === 900 || tick%1800 === 1799) {
        if (phase === 0) alt.click();
        const gun = phase === 0 ? g.menu.loadout.weapon : startGun;
        g.weapon.equip(gun);
        g.viewModel.equip(gun.id);
        stats.switches++;
        prev = 0;
        flags |= 8;
      }
    }
    return flags;
  };

  const keys = ['KeyW','KeyA','KeyD','ShiftLeft','KeyC','KeyE','Space','KeyR'];
  function steer(tick, phase, pos) {
    if (tick >= retry || !path.length) route(tick);
    while (index < path.length) {
      const q = path[index];
      distance = Math.hypot(q.x-pos.x,q.z-pos.z);
      if (distance > .83) break;
      index++;
    }
    if (index === path.length && (!online || tick >= retry)) {
      goal = (goal+1) % circuit.length;
      stats.goals++;
      route(tick);
    }
    const q = path[index] ?? pos;
    let yaw = Math.atan2(pos.x-q.x,pos.z-q.z), pitch = -.05;
    let aim = null, best = online ? 38 : 30, enemies = 0;
    if (!flanking(tick) && (online || phase < 380)) {
      for (const c of g.director.characters) {
        if (!c.alive || c.team === p.team) continue;
        const chest = c.rig.joints[2], d = p.eye.distanceTo(chest);
        if (d > 38 || g.world.bvh.occluded(p.eye,chest)) continue;
        enemies++;
        if (d < best) { aim = chest; best = d; }
      }
      stats.maxEnemies = Math.max(enemies,stats.maxEnemies);
    }
    const travelling = !aim || (online && best > 14);
    if (aim) {
      yaw = Math.atan2(pos.x-aim.x,pos.z-aim.z);
      pitch = Math.atan2(aim.y-p.eye.y,Math.hypot(pos.x-aim.x,pos.z-aim.z));
    }
    if (!online && (phase === 500 || phase === 553)) { turn = tick+32; stats.turns++; }
    if (turn > tick) yaw += Math.PI;
    const angle = wrap(p.yaw-yaw);
    // Feed a mouse delta once per rendered view, even on catch-up ticks.
    let dx = 0, dy = 0;
    if (!g.input.mouseDX && !g.input.mouseDY) {
      const scale = .0022 * p.lookScale;
      dx = clamp(angle,.53)/scale;
      dy = clamp(p.pitch-pitch,.16)/scale;
    }
    let jump = false;
    if (tick-lastCheck >= 144) {
      if (progress < .8 && travelling) {
        retry = tick;
        jump = true;
        stats.stuck++;
        if (!online && stats.stuck % 3 === 0) goal = (goal+1) % circuit.length;
      }
      progress = 0;
      lastCheck = tick;
    }
    const push = travelling && index < path.length && Math.abs(angle)<.75;
    const scope = !!aim || (!online && phase < 110);
    const strafe = !!aim && tick%240 < 104;
    // A controlled graphics replay should also survive a change to the
    // sprint-to-fire timer. Release sprint before the scripted burst.
    const requested = (!!aim && Math.abs(angle) < .1 && tick%240 < 88) || (!!window.recording && phase%300 < 65);
    const sprint = push && !scope && !(window.recording && requested);
    const mask = (push ? 1 : 0) | (strafe && tick%240 < 52 ? 2 : 0) |
      (strafe && tick%240 >= 52 ? 4 : 0) | (sprint ? 8 : 0) |
      (phase >= 715 && phase < 748 || aim && phase < 45 ? 16 : 0) |
      (aim && phase%320 < 70 ? 32 : 0) | (jump || phase === 630 ? 64 : 0) |
      (g.weapon.ammo === 0 || (!aim && g.weapon.ammo < 8) ? 128 : 0);
    const fire = requested && !(window.recording && p.sprinting);
    return [dx, dy, mask, scope, fire, turn>tick];
  }
}
