// Self-contained browser sampler shared by Chrome and Safari.
export async function sample({ frames, online, duration, block, fullMatch, width = 2880, height = 1800 }) {
  const g = window.__game, h = window.__harness, graph = g.graph;
  const next = () => new Promise((resolve, reject) => {
    const prior = g.loop.frame;
    function wait(now) {
      if (!g.loop.running) return reject(new Error('Game loop stopped'));
      if (g.loop.frame === prior) requestAnimationFrame(wait);
      else resolve(now);
    }
    requestAnimationFrame(wait);
  });
  const loop = g.loop;
  const { update, render } = loop;
  const sections = [];
  let ticks = 0, playing = false, initialDiscarded = 0, startTime = 0;
  const scripted = online || duration > 0 || !!window.driveRoute;
  let unfocused = 0, hidden = 0, unfilled = 0;
  const callbacks = [], delays = [];
  let previousStart = 0, blocked = false;
  const target = duration * 120;
  const masks = [];
  let flags = 0;
  const latencies = { pressToShot: [], pressToSubmit: [] };
  let pressed = 0, submit = 0;
  const edge = g.input._markTrigger, round = g.weapon.onFire;
  g.input._markTrigger = function() {
    pressed = submit = performance.now();
    edge.call(this);
  };
  g.weapon.onFire = function() {
    if (pressed) latencies.pressToShot.push(performance.now() - pressed);
    pressed = 0;
    return round.apply(this, arguments);
  };
  // Inspect Three's existing properties outside the timed section. A target
  // object alone does not imply a resident WebGL framebuffer.
  function resources() {
    const properties = g.renderer.properties;
    const resident = [];
    for (const [name, value] of Object.entries(graph)) {
      const targets = Array.isArray(value) ? value : [value];
      targets.forEach((target, index) => {
        if (!target?.isWebGLRenderTarget || !properties.has(target)) return;
        if (properties.get(target).__webglFramebuffer) resident.push(name + (targets.length > 1 ? index : ''));
      });
    }
    return { ...g.renderer.info.memory, programs: g.renderer.info.programs.length, resident,
      heap: performance.memory?.usedJSHeapSize, boot: g.bootTimings };
  }
  const before = resources();
  const prep = [], frame = [], draws = [], triangles = [];
  let cpu = 0, native = 0, occluded = 0;
  loop.update = function(...args) {
    const t = performance.now();
    if (playing && scripted && (!target || ticks < target)) {
      if (window.driveRoute) {
        flags |= window.driveRoute(ticks);
        window.setDuelTick?.(ticks);
      } else if (online) {
        window.driveDuel(ticks);
        if (g.input.action('aim')) flags |= 1;
      } else if (!(ticks % 2)) drive(ticks / 2);
      ticks++;
    }
    update.apply(this, args);
    cpu += performance.now() - t;
  };
  loop.render = function(...args) {
    const t = performance.now();
    render.apply(this, args);
    if (submit) latencies.pressToSubmit.push(performance.now() - submit);
    submit = 0;
    prep.push(cpu + performance.now() - t);
    cpu = 0;
  };
  const output = () => graph.presentation?.canvas.isConnected ? graph.presentation.canvas : g.canvas;
  const timers = graph.timers;
  if (timers) timers.samples.length = timers.presentation.length = 0;
  let last = await next();
  const startRaf = last;
  window.profileFrame?.();
  const initial = g.weapon.spec;
  const alt = g.menu.loadout.guns.find(el => el.dataset.gun === 'shotgun');
  if (!online && !alt) throw new Error('Missing shotgun loadout');
  function drive(i) {
    const phase = i % 600;
    if (!phase) { h.teleport(2, .2, -16); h.aimAt(0, 1, 15); }
    if (phase === 100 || phase === 450) h.engageNearestEnemy(12);
    if (phase >= 200 && phase < 320) g.player.yaw += .059;
    if (phase === 45 || phase === 160 || phase === 465) {
      const centre = g.camera.getWorldDirection(g.player.eye.clone()).multiplyScalar(9).add(g.player.eye);
      centre.y = .7;
      g.combat.detonate(centre, g.playerTarget, 'A');
    }
    if (phase === 330 || phase === 525) {
      if (phase === 330) alt.click();
      const gun = phase === 330 ? g.menu.loadout.weapon : initial;
      g.weapon.equip(gun);
      g.viewModel.equip(gun.id);
      if (phase === 330 && gun.id !== 'shotgun') throw new Error('Weapon change failed');
    }
    h.fire(phase % 130 < 83);
    h.ads(i % 180 > 92);
    if (i % 180 > 92) flags |= 1;
    if (phase >= 200 && phase < 320) flags |= 2;
    if ([45,160,465].some(n => phase >= n && phase < n + 30)) flags |= 4;
    if ([330,525].some(n => phase >= n && phase < n + 5)) flags |= 8;
  }
  initialDiscarded = loop.discarded ?? 0;
  startTime = g.match.elapsed;
  window.startReplay?.();
  playing = true;
  for (let i = 0; target ? ticks < target : i < frames; i++) {
    if (fullMatch && g.state === 'ended') break;
    if (g.state !== 'playing') throw new Error('Gameplay ended at frame ' + i + ' (' + g.state + ')');
    if (!scripted) drive(i);
    const now = await next();
    // Deliberately occupy the JS thread once, including networking timers.
    if (block && !blocked && now - startRaf > 2200) {
      blocked = true;
      const until = performance.now() + block;
      while (performance.now() < until) { /* synthetic long task */ }
    }
    if (!document.hasFocus()) unfocused++;
    if (document.hidden) hidden++;
    if (window.displayInfo?.fullscreen && !document.fullscreenElement) unfilled++;
    if (previousStart) callbacks.push(loop.frameStart - previousStart);
    previousStart = loop.frameStart;
    delays.push(loop.frameStart - now);
    frame.push(now-last);
    masks.push(flags);
    flags = 0;
    if (window.profileFrame) sections.push(window.profileFrame());
    window.captureFrame?.(now - last, sections.at(-1));
    last = now;
    occluded += g.world.visibility?.occluded || 0;
    draws.push(graph.stats.drawCalls);
    triangles.push(graph.stats.triangles);
    if (graph.renderWidth === width && graph.renderHeight === height &&
        g.canvas.width === width && g.canvas.height === height &&
        output().width === width && output().height === height && graph.renderScale === 1) native++;
    if (window.checkpoint && frame.length % 1800 === 0) {
      window.checkpoint({ frames: frame.length, native, ticks, unfocused, hidden, ms: last - startRaf,
        intervals: frame.slice(-1800), cpu: prep.slice(-1800), traversal: window.traversal });
    }
    if (window.stopBenchmark) break;
  }
  window.finishStalls?.();
  g.input._markTrigger = edge;
  g.weapon.onFire = round;
  window.endReplay?.();
  loop.update = update;
  loop.render = render;
  h.releaseAll();
  const gl = g.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    tasks: window.taskReport, glCreated: window.glCreated, blockMs: blocked ? block : 0, range: [startRaf,last], traversal: window.traversal, readyMs: window.readyMs, display: window.displayInfo, unfocused, hidden, unfilled,
    callbacks, delays,
    renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    lighting: graph.streetLighting || 'cpu', msaa: graph.hdrTarget.samples,
    presentation: graph.presentation?.canvas.isConnected ? 'webgpu' : 'webgl',
    internal: [graph.renderWidth,graph.renderHeight], drawingBuffer: [gl.drawingBufferWidth,gl.drawingBufferHeight],
    output: [output().width,output().height],
    stopped: window.stopBenchmark, timeOrigin: performance.timeOrigin, duel: window.duelReport?.(), ticks, masks, latencies, stalls: window.stalls,
    wallSeconds: frame.reduce((a,b) => a + b, 0) / 1000,
    discardedSeconds: (loop.discarded ?? 0) - initialDiscarded,
    simulationSeconds: g.match.elapsed - startTime, scoreLimit: g.match.scoreLimit, scores: g.match.scores,
    lateShaders: window.lateShaders, sections, resources: { before, after: resources() },
    native, occluded: occluded / frame.length, frame, prep: prep.slice(-frame.length), draws, triangles, online,
    bakeMs: timers?.bakeMs, gl: timers?.samples, gpu: timers?.presentation, state: g.state,
    link: online && { role: g.online?.host ? 'host' : 'guest', route: g.online?.room.route,
      jitterMs: g.online?.motion.jitter * 1000, loss: g.online?.room.loss, delayMs: g.online?.motion.delay * 1000 },
    ping: g.online?.room.ping
  };
}

export function stats(values) {
  const a = values.slice().sort((a,b) => a-b);
  const avg = v => v.reduce((x,y) => x+y, 0) / v.length;
  const p = f => a[Math.ceil(f*a.length)-1];
  return { mean: avg(a), p50: p(.5), p95: p(.95), p99: p(.99), worst: a.at(-1) };
}
function passes(rows) {
  if (!rows?.length) return null;
  const keys = new Set(rows.flatMap(Object.keys));
  return Object.fromEntries(Array.from(keys, k => [k, stats(rows.filter(row => k in row).map(row => row[k]))]));
}
function pacing(frame) {
  const sorted = frame.slice().sort((a,b) => b-a);
  const low = fraction => 1000 / stats(sorted.slice(0,Math.ceil(frame.length*fraction))).mean;
  const ms = stats(frame);
  return { frames: frame.length, fps: 1000/ms.mean, low1: low(.01), low01: low(.001), ms,
    over16_67: frame.filter(t => t > 16.67).length, over25: frame.filter(t => t > 25).length };
}

export function report({ frame, callbacks, delays, prep, masks, latencies, draws, triangles, gl, gpu, online, sections, ...meta }) {
  // Overlapping windows around the scripted actions, outside the timed loop.
  const actions = {};
  for (const [name, bit] of Object.entries({ ads: 1, turn: 2, blast: 4, swap: 8 })) {
    const intervals = frame.filter((_,i) => masks[i] & bit);
    if (intervals.length) actions[name] = pacing(intervals);
  }
  const inputMs = Object.fromEntries(Object.entries(latencies).filter(([,v]) => v.length)
    .map(([k,v]) => [k, { count: v.length, ...stats(v) }]));
  const webglMs = passes(gl);
  const sum = webglMs && Object.entries(webglMs).reduce((total, [key, sample]) =>
    key === 'whole' ? total : total + sample.p50, 0);
  return { ...meta, ...pacing(frame), callbackMs: stats(callbacks), schedulingMs: stats(delays), actions, inputMs,
    overCpu3: prep.filter(t => t > 3).length,
    blocks: Array.from({ length: Math.ceil(frame.length / 600) }, (_, i) => ({
      ...pacing(frame.slice(i * 600, i * 600 + 600)),
      cpu: stats(prep.slice(i * 600, i * 600 + 600))
    })),
    first600: stats(frame.slice(0,600)), last600: stats(frame.slice(-600)),
    sections: passes(sections), cpu: stats(prep), draws: stats(draws).mean, triangles: stats(triangles).mean,
    queries: [gl?.length, gpu?.length], webglMs,
    // A nontrivial empty query or duplicated command-buffer durations
    // invalidate attribution even if a run has too few subpasses to sum.
    possibleOverlap: webglMs?.whole ? sum > 1.5 * webglMs.whole.p50 ||
      webglMs.control?.p50 > .1 * webglMs.whole.p50 : undefined,
    webgpuMs: passes(gpu) };
}