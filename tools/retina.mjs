// npm run standalone && node tools/retina.mjs [auto|competitive|webgl|webgpu|msaa|online|online-host|online-guest ...]
// Run timing probes separately from frame pacing. Query boundaries can
// themselves break tile passes, and the interop marker adds a queue submit.
import { installProfile, tracePage } from './trace.mjs';
import { installStalls, monitorPaging, retainedMemory } from './stalls.mjs';
import { installDuelScenario, summarizeDuel } from './duel-scenario.mjs';
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
process.env.GAME_FRAME_LIMIT ??= 'browser';
if (process.platform === 'darwin') process.env.GAME_ANGLE ??= 'metal';
const { default: config } = await import('../playwright.config.js');

const frames = Number(process.env.FRAMES || 1800);
const timers = process.env.TIMERS || '';
const duration = Number(process.env.DURATION || 0);
if (!Number.isFinite(duration) || duration < 0) throw new Error('Invalid simulation duration');
if (!Number.isSafeInteger(frames) || frames < 1) throw new Error('FRAMES must be a positive integer');

const modes = process.argv.slice(2);
const url = pathToFileURL(process.env.GAME_FILE || 'dist/Claude-of-Duty.html');
const viewport = { width: 1440, height: 900 };
const browser = await chromium.launch(config.use.launchOptions);
const results = [];
const errors = [];
async function boot(mode, join = '') {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error' || /WebGPU unavailable|Using WebGL2 output/.test(m.text())) errors.push(m.text());
  });
  const params = new URLSearchParams({ renderer: mode, quality: '3', dynres: '0' });
  if (mode === 'competitive') {
    params.set('quality', mode);
    params.set('renderer', 'auto');
  }
  if (mode === 'msaa') params.set('msaa', '4');
  if (!mode.startsWith('online')) params.set('auto', '1');
  if (timers) params.set('gpuTimers', timers);
  await page.goto(url + '?' + params + join);
  await page.waitForFunction(() => window.__ready, null, { timeout: 120000 });
  return page;
}

async function connect(host) {
  await host.getByRole('button', { name: 'Play a friend' }).click();
  const address = host.locator('.friends .address');
  await host.waitForFunction(() => /^[a-f0-9]{16}$/.test(document.querySelector('.friends .address')?.textContent));
  const guest = await boot('online', '#duel=bazaar-' + await address.textContent());
  await guest.getByRole('button', { name: 'Join duel' }).click();
  await Promise.all([host, guest].map(async p => {
    await p.getByRole('button', { name: 'Ready up' }).click({ timeout: 45000 });
    await p.waitForFunction(() => window.__game.match.elapsed > 1.5);
  }));
  return guest;
}

async function sample({ frames, online, duration }) {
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
  const scripted = online || duration > 0;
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
      if (online) {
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
  playing = true;
  for (let i = 0; target ? ticks < target : i < frames; i++) {
    if (g.state !== 'playing') throw new Error('Gameplay ended at frame ' + i + ' (' + g.state + ')');
    if (!scripted) drive(i);
    const now = await next();
    frame.push(now-last);
    masks.push(flags);
    flags = 0;
    if (window.profileFrame) sections.push(window.profileFrame());
    window.captureFrame?.(now - last, sections.at(-1));
    last = now;
    occluded += g.world.visibility?.occluded || 0;
    draws.push(graph.stats.drawCalls);
    triangles.push(graph.stats.triangles);
    if (graph.renderWidth === 2880 && graph.renderHeight === 1800 &&
        g.canvas.width === 2880 && g.canvas.height === 1800 &&
        output().width === 2880 && output().height === 1800 && graph.renderScale === 1) native++;
    if (window.stopBenchmark) break;
  }
  g.input._markTrigger = edge;
  g.weapon.onFire = round;
  loop.update = update;
  loop.render = render;
  h.releaseAll();
  const gl = g.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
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

function stats(values) {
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

function report({ frame, prep, masks, latencies, draws, triangles, gl, gpu, online, sections, ...meta }) {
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
  return { ...meta, ...pacing(frame), actions, inputMs,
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
try {
  for (const mode of modes.length ? modes : ['webgl', 'auto', 'webgpu', 'msaa']) {
    if (!['auto', 'competitive', 'webgl', 'webgpu', 'msaa', 'online', 'online-host', 'online-guest'].includes(mode)) {
      throw new Error('Unknown benchmark mode ' + mode);
    }
    const page = await boot(mode);
    const online = mode.startsWith('online');
    const guest = online ? await connect(page) : null;
    const pages = guest ? [page,guest] : [page];
    // Explicit control for contention from a second native viewport.
    // Keep the other simulation, WebRTC, HUD and input sequence running.
    const primary = mode === 'online-guest' ? guest : page;
    const secondary = mode === 'online-guest' ? page : guest;
    if (online && mode !== 'online') await secondary.evaluate(() => {
      window.__game.graph.render = () => {};
    });
    if (!online) await page.evaluate(({frames, duration}) => {
      const { player, match } = window.__game;
      player.spawnProtect = 1e9;
      // A sustained capture must not start sampling the scoreboard when
      // scripted shots reach the normal win condition. Solo harness only.
      if (frames > 3600) match.scoreLimit = Math.max(match.scoreLimit, Math.ceil(frames / 60));
      if (duration) {
        match.scoreLimit = Math.max(match.scoreLimit, duration * 2);
        match.timeLeft = Math.max(match.timeLeft, duration * 2 + 30);
      }
    }, { frames, duration });
    await page.waitForTimeout(5100);
    if (online) {
      const settings = { rtt: +process.env.RTT || 0, jitter: +process.env.JITTER || 0,
        loss: +process.env.LOSS || 0, outage: +process.env.OUTAGE || 0, stall: +process.env.STALL || 0 };
      await Promise.all(pages.map(p => p.evaluate(installDuelScenario, settings)));
    }
    if (process.env.PROFILE) await primary.evaluate(installProfile);
    if (process.env.STALLS) await primary.evaluate(installStalls);
    const stopPaging = process.env.PAGING ? await monitorPaging(() =>
      Promise.all(pages.map(p => p.evaluate(() => { window.stopBenchmark = 'critical system memory pressure'; })))
    ) : null;
    const endTrace = process.env.TRACE ? await tracePage(primary) : null;
    const samples = await Promise.all(pages.map(p => p.evaluate(sample, { frames, online, duration })));
    const main = samples[pages.indexOf(primary)];
    if (endTrace) main.trace = await endTrace(main.stalls);
    if (stopPaging) main.paging = await stopPaging();
    if (online) {
      summarizeDuel(samples, stats);
      if (samples.some(s => s.state !== 'playing')) throw new Error('Opponent disconnected');
      if (duration >= 12 && (!main.scores.A || !main.scores.B)) {
        console.error('The duel did not produce a kill for both players');
        process.exitCode = 1;
      }
      if (process.env.REMATCH) {
        await page.evaluate(() => { window.__game.match.timeLeft = .1; });
        await Promise.all(pages.map(async p => {
          await p.locator('#board-again').click({ timeout: 15000 });
          await p.waitForFunction(() => window.__game.online?.room.round > 1 && window.__game.match.elapsed > .2);
        }));
        main.rematch = true;
      }
      if (mode !== 'online') samples.splice(pages.indexOf(secondary), 1);
    }
    if (!online && process.env.HEAP) main.retained = await retainedMemory(primary);
    for (const data of samples) {
      const result = { mode, timers, pacing: process.env.GAME_FRAME_LIMIT, ...report(data) };
      results.push(result);
      console.log(JSON.stringify(result, (_,v) => typeof v === 'number' ? +v.toFixed(4) : v));
      if (data.stopped || data.native !== data.frame.length || data.drawingBuffer[0] !== 2880 || data.drawingBuffer[1] !== 1800
        || data.state !== 'playing' || /SwiftShader/.test(data.renderer)
        || (mode === 'msaa' && data.msaa !== 4)
        || (mode === 'webgpu' && data.presentation !== 'webgpu')) process.exitCode = 1;
    }
    if (process.env.SHOT) await primary.screenshot({ scale: 'css', path: process.env.SHOT + mode + '.jpg', quality: 90 });
    await Promise.all(pages.map(p => p.close()));
    if (process.env.REPORT) await writeFile(process.env.REPORT, JSON.stringify(results, null, 2));
  }
  if (errors.length) throw new Error(errors.slice(0,5).join('\n'));
} finally {
  await browser.close();
}
