// npm run standalone && node tools/retina.mjs [auto|competitive|webgl|webgpu|msaa|online|online-host|online-guest ...]
// Run timing probes separately from frame pacing. Query boundaries can
// themselves break tile passes, and the interop marker adds a queue submit.
import { stats, report, sample } from './measurement.mjs';
import { foreground } from './foreground.mjs';
import { installTraversal } from './traversal.mjs';
import { installProfile, tracePage } from './trace.mjs';
import { installStalls, monitorPaging, retainedMemory } from './stalls.mjs';
import { installDuelScenario, summarizeDuel } from './duel-scenario.mjs';
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { installReplay } from './replay.mjs';
import { readFile, writeFile } from 'node:fs/promises';
process.env.GAME_FRAME_LIMIT ??= 'browser';
if (process.platform === 'darwin') process.env.GAME_ANGLE ??= 'metal';
const { default: config } = await import('../playwright.config.js');

const frames = Number(process.env.FRAMES || 1800);
const timers = process.env.TIMERS || '';
const { RECORD, REPLAY } = process.env;
const tape = REPLAY && JSON.parse(await readFile(REPLAY, 'utf8'));
const fixed = !!(RECORD || REPLAY);
const duration = tape ? tape.inputs.length / 120 : Number(process.env.DURATION || 0);
if (!Number.isFinite(duration) || duration < 0) throw new Error('Invalid simulation duration');
if (!Number.isSafeInteger(frames) || frames < 1) throw new Error('FRAMES must be a positive integer');

const modes = process.argv.slice(2);
const url = pathToFileURL(process.env.GAME_FILE || 'dist/Claude-of-Duty.html');
if (fixed && (RECORD && REPLAY || modes.length !== 1 || modes[0].startsWith('online') ||
    !duration || !Number.isInteger(duration * 60))) throw Error('Use RECORD or REPLAY with one solo mode and a whole frame count');
const viewport = process.env.PANEL ? {width:1280,height:832} : { width: 1440, height: 900 };
const width = viewport.width*2, height = viewport.height*2;
const visible = process.env.FOREGROUND;
const rounds = Number(process.env.ROUNDS || 1);
const fullMatch = !!process.env.ROUNDS;
if (fullMatch && (modes.length !== 1 || modes[0] !== 'online' || rounds < 1 || !Number.isSafeInteger(rounds))) {
  throw new Error('ROUNDS requires a positive integer and online mode');
}
const range = process.env.RANGE ? duration * 120 : 0;
const continuous = fullMatch || !!process.env.TRAVERSE;
if (process.env.RANGE && (continuous || !range || !modes.length || modes.some(m=>!m.startsWith('online')))) {
  throw new Error('RANGE requires an online mode with DURATION and no traversal');
}
if (visible && !['window','fullscreen'].includes(visible)) throw new Error('Use FOREGROUND=window or fullscreen');
if (visible && modes.some(m => m.startsWith('online'))) throw new Error('Two tabs cannot both have foreground focus');
const launch = config.use.launchOptions;
const browser = await chromium.launch(visible ? {
  ...launch, headless: false, args: [...launch.args, ...(visible === 'window' ? ['--window-size=1200,780'] : ['--start-fullscreen'])]
} : launch);
const results = [];
const errors = [];
async function boot(mode, join = '') {
  const page = await browser.newPage(visible ? { viewport: null } : { viewport, deviceScaleFactor: 2 });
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
  if (!fixed && !mode.startsWith('online')) params.set('auto', '1');
  if (timers) params.set('gpuTimers', timers);
  const start = performance.now();
  await page.goto(url + '?' + params + join);
  if (visible) await foreground(page,visible,viewport);
  await page.waitForFunction(() => window.__ready, null, { timeout: 120000 });
  await page.evaluate(ms => { window.readyMs = ms; }, performance.now() - start);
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
    for (let roundIndex = 0; roundIndex < rounds; roundIndex++) {
      if (!process.env.COLD && !fullMatch) await page.waitForTimeout(5100);
      if (fixed) await page.evaluate(installReplay, tape || null);
      if (continuous || fixed) for (const p of pages) await p.evaluate(installTraversal, fullMatch);
      if (online) {
        const settings = { range, rtt: +process.env.RTT || 0, jitter: +process.env.JITTER || 0,
          split: Number(process.env.SPLIT ?? .35), burst: +process.env.BURST || 0,
          guestHz: +process.env.GUEST_HZ || 0,
          loss: +process.env.LOSS || 0, outage: +process.env.OUTAGE || 0, stall: +process.env.STALL || 0 };
        await Promise.all(pages.map(p => p.evaluate(installDuelScenario, settings)));
      }
      if (process.env.PROFILE && !roundIndex) await primary.evaluate(installProfile);
      if (process.env.STALLS) await primary.evaluate(installStalls);
      const stopPaging = process.env.PAGING ? await monitorPaging(() =>
        Promise.all(pages.map(p => p.evaluate(() => { window.stopBenchmark = 'critical system memory pressure'; })))
      ) : null;
      if (!roundIndex && duration >= 120 && process.env.REPORT) {
        const { appendFile } = await import('node:fs/promises');
        await primary.exposeFunction('checkpoint', chunk =>
          appendFile(process.env.REPORT + '.jsonl', JSON.stringify(chunk) + '\n'));
      }
      const endTrace = process.env.TRACE ? await tracePage(primary) : null;
      // Serializing thousands of pose samples on the winning page can
      // block its last simulated network timer while the peer still plays.
      // Leave the reports in their pages until both samplers have stopped.
      const handles = await Promise.all(pages.map(p => p.evaluateHandle(sample, { width, height, frames, online, fullMatch, duration: fullMatch ? 330 : duration,
        block: (!online || p === guest) ? Math.min(1000, Math.max(0, +process.env.BLOCK || 0)) : 0 })));
      const samples = await Promise.all(handles.map(async handle => {
        try { return await handle.jsonValue(); }
        finally { await handle.dispose(); }
      }));
      const main = samples[pages.indexOf(primary)];
      if (endTrace) main.trace = await endTrace(main.stalls, main.range);
      if (stopPaging) main.paging = await stopPaging();
      if (fixed) {
        const result = await primary.evaluate(() => window.recording);
        if (RECORD) await writeFile(RECORD, JSON.stringify(result));
        main.replay = { frames: result.hashes.length, mismatch: tape ?
          result.hashes.findIndex((hash, i) => hash !== tape.hashes[i]) : -1 };
        if (main.replay.mismatch >= 0 || result.hashes.length !== duration*60) process.exitCode = 1;
      }
      if (online) {
        summarizeDuel(samples, stats);
        if (fullMatch) {
          const [a, b] = samples;
          main.agreed = a.scores.A === b.scores.B && a.scores.B === b.scores.A;
          if (!main.agreed || !a.scores.A && !a.scores.B) process.exitCode = 1;
        }
        if (!range && !fullMatch && duration >= 12 && (!main.scores.A || !main.scores.B)) {
          console.error('The duel did not produce a kill for both players');
          process.exitCode = 1;
        }
        if (!main.stopped && (fullMatch ? roundIndex + 1 < rounds : process.env.REMATCH)) {
          if (!fullMatch) await page.evaluate(() => { window.__game.match.timeLeft = .1; });
          await Promise.all(pages.map(async p => {
            await p.locator('#board-again').click({ timeout: 15000 });
            await p.waitForFunction(round => window.__game.online?.room.round > round &&
              window.__game.match.elapsed > .2, main.duel.round);
          }));
          main.rematch = true;
        }
        if (mode !== 'online') {
          main.peerDuel = samples[pages.indexOf(secondary)].duel;
          samples.splice(pages.indexOf(secondary), 1);
        }
      }
      if (!online && process.env.HEAP) main.retained = await retainedMemory(primary);
      for (const data of samples) {
        const result = { mode, timers, pacing: process.env.GAME_FRAME_LIMIT, ...report(data) };
        results.push(result);
        console.log(JSON.stringify(result, (_,v) => typeof v === 'number' ? +v.toFixed(4) : v));
        if ((visible && (data.unfocused || data.hidden || data.unfilled || (visible === 'fullscreen' && !data.display.fullscreen))) ||
          data.stopped || data.native !== data.frame.length || data.drawingBuffer[0] !== width || data.drawingBuffer[1] !== height
          || data.state !== (fullMatch ? 'ended' : 'playing') || /SwiftShader/.test(data.renderer)
          || (mode === 'msaa' && data.msaa !== 4)
          || (mode === 'webgpu' && data.presentation !== 'webgpu')) process.exitCode = 1;
      }
      if (process.env.SHOT) await primary.screenshot({ scale: 'css', path: process.env.SHOT + mode + '.jpg', quality: 90 });
      if (process.env.REPORT) await writeFile(process.env.REPORT, JSON.stringify(results, null, 2));
      if (main.stopped) break;
    }
    await Promise.all(pages.map(p => p.close()));
  }
  if (errors.length) throw new Error(errors.slice(0,5).join('\n'));
} finally {
  await browser.close();
}
