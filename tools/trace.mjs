// Diagnostics are opt-in. Chrome GPU tasks measure service work, not GPU
// execution. Keep nested timeline events separate and never add them up.
export async function tracePage(page) {
  const cdp = await page.context().newCDPSession(page);
  const samples = new Map();
  const stacks = new Map();
  const wanted = /^(MinorGC|MajorGC|V8\.GCScavenger|FireAnimationFrame|UpdateLayoutTree|Layout|Paint|CompositeLayers|Commit|DrawFrame|DroppedFrame|Display::DrawAndSwap|GPUTask|RasterTask|RunTask|SwapBuffers|.*GpuCommandBuffer.*Flush|CommandBufferStub::OnAsyncFlush|Scheduler::RunTask|GLES2DecoderImpl::DoCommands)$/;
  const events = [];
  function record(name, micros, start) {
    if (!wanted.test(name)) return;
    if (/^(MinorGC|MajorGC|DroppedFrame|Display::DrawAndSwap|Paint|Layout)$/.test(name)) {
      events.push({ name, start: start / 1000, ms: micros / 1000 });
    }
    if (!samples.has(name)) samples.set(name, []);
    samples.get(name).push(micros / 1000);
  }
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      // Some Chrome versions emit begin/end pairs in place of complete
      // events. Match per thread so nested paint and GPU tasks stay distinct.
      if (e.ph === 'B' || e.ph === 'E') {
        const id = e.pid + '/' + e.tid;
        if (e.ph === 'B') {
          if (!stacks.has(id)) stacks.set(id, []);
          stacks.get(id).push(e);
          continue;
        }
        const start = stacks.get(id)?.pop();
        if (start) record(start.name, e.ts - start.ts, start.ts);
      } else if (e.ph === 'X' || e.name === 'DroppedFrame') record(e.name, e.dur || 0, e.ts);
    }
  });
  await cdp.send('Performance.enable');
  const memory = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(metrics.filter(m => ['JSHeapUsedSize','JSHeapTotalSize','Nodes','Documents'].includes(m.name))
      .map(m => [m.name,m.value]));
  };
  const origin = (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'NavigationStart')?.value;
  const before = await memory();
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,v8,gpu,cc,viz,disabled-by-default-devtools.timeline.frame'
      + (process.env.TRACE === 'detail' ? ',disabled-by-default-gpu.service,disabled-by-default-gpu.device' : ''),
    transferMode: 'ReportEvents'
  });
  return async (windows = []) => {
    const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await done;
    const after = await memory();
    await cdp.detach();
    const timeline = {};
    for (const [name, values] of samples) {
      values.sort((a,b) => a-b);
      timeline[name] = { count: values.length, total: values.reduce((a,b) => a+b,0),
        p95: values[Math.ceil(values.length * .95)-1], max: values.at(-1) };
    }
    // Trace timestamps use Chromium's monotonic time base. Compare to the
    // document navigation origin, never to wall time or a GPU duration.
    if (origin) for (const window of windows) {
      const first = window.frames[0], last = window.frames.at(-1);
      const lo = origin * 1000 + first.end - first.interval;
      const hi = origin * 1000 + last.end;
      window.events = events.filter(e => e.start <= hi && e.start + e.ms >= lo)
        .map(e => ({ ...e, start: e.start - origin * 1000 }));
    }
    return { before, after, timeline };
  };
}

// Instrument a disposable page only. Deduct nested calls from parents so
// animation inside the AI loop isn't also attributed to decision-making.
export function installProfile() {
  const g = window.__game;
  const gl = g.renderer.getContext();
  const compile = gl.shaderSource;
  window.lateShaders = [];
  gl.shaderSource = function(shader, code) {
    window.lateShaders.push({ frame: g.loop.frame, source: code.slice(0,280) });
    compile.call(this,shader,code);
  };
  const names = ['game','player','ai','animation','physics','combat','hud','scene','shadows','draw','network','skinning'];
  const totals = new Float64Array(names.length);
  let parent = -1;
  function wrap(obj, method, category) {
    const fn = obj[method], slot = names.indexOf(category);
    if (typeof fn !== 'function') throw new Error('Missing profile method ' + method);
    obj[method] = function(...args) {
      const prev = parent;
      parent = slot;
      const start = performance.now();
      const value = fn.apply(this, args);
      const cost = performance.now() - start;
      totals[slot] += cost;
      if (prev >= 0) totals[prev] -= cost;
      parent = prev;
      return value;
    };
  }
  wrap(g.loop,'update','game');
  wrap(g.loop,'render','scene');
  wrap(g.player,'update','player');
  if (g.online) {
    wrap(g.online, 'receive', 'network');
    wrap(g.online, 'update', 'network');
    wrap(g.online, 'sendPose', 'network');
  }
  wrap(g.director,'update','ai');
  for (const c of g.director.characters) {
    wrap(c,'update','animation');
    wrap(c,'interpolatePose','skinning');
  }
  for (const a of g.director.agents) wrap(a.controller,'move','physics');
  wrap(g.player.controller,'move','physics');
  wrap(g.rigid,'step','physics');
  wrap(g.combat,'update','combat');
  wrap(g.viewModel,'update','animation');
  wrap(g,'_updateHud','hud');
  wrap(g.graph,'render','draw');
  wrap(g.graph.shadows,'render','shadows');
  window.profileFrame = () => {
    const row = Object.fromEntries(names.map((k,i) => [k,totals[i]]));
    totals.fill(0);
    return row;
  };
}
