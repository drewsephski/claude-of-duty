// Opt-in rolling capture for the benchmark page. Retain only eight isolated
// hitch windows and outstanding asynchronous query associations.
export function installStalls() {
  const g = window.__game;
  const gl = g.renderer.getContext();
  const windows = [], recent = [], pending = new Map();
  let uploads = 0, shaders = 0, last = performance.now(), heap = 0;
  let allocations = 0, releases = 0, buffers = 0, packets = 0, networkMs = 0;
  // Only instrument a disposable benchmark page. Keep the count of every
  // task, but retain timings for the largest 16 and any adjacent stalls.
  const tasks = window.taskReport = { supported: PerformanceObserver.supportedEntryTypes.includes('longtask'),
    count: 0, largest: [] };
  let observer;
  const restore = [];
  function record(entries) {
    for (const {startTime, duration} of entries) {
      tasks.count++;
      const event = { startTime, duration };
      tasks.largest.push(event);
      tasks.largest.sort((a,b) => b.duration - a.duration);
      if (tasks.largest.length > 16) tasks.largest.pop();
    }
  }
  if (tasks.supported) {
    observer = new PerformanceObserver(list => record(list.getEntries()));
    observer.observe({type:'longtask'});
  }
  window.finishStalls = () => {
    for (const undo of restore) undo();
    if (observer) { record(observer.takeRecords()); observer.disconnect(); }
    for (const w of windows) {
      const first = w.frames[0], last = w.frames.at(-1);
      w.tasks = tasks.largest.filter(t => t.startTime <= last.end &&
        t.startTime + t.duration >= first.end - first.interval);
    }
  };
  if (g.online) {
    const room = g.online.room, receive = room.receive;
    restore.push(() => { room.receive = receive; });
    room.receive = packet => {
      const start = performance.now();
      receive(packet);
      packets++;
      networkMs += performance.now() - start;
    };
  }
  // Keep aggregate counts even when the allocation happens outside
  // the eight retained windows. Separate first-use VAOs from uploads.
  const created = window.glCreated = {};
  for (const resource of ['Texture','Program','Shader','Buffer','Framebuffer','Renderbuffer','VertexArray']) {
    const create = 'create'+resource, remove = 'delete'+resource;
    const allocate = gl[create], release = gl[remove];
    restore.push(() => { gl[create] = allocate; gl[remove] = release; });
    created[resource] = 0;
    gl[create] = function(...args) {
      allocations++;
      created[resource]++;
      return allocate.apply(this,args);
    };
    gl[remove] = function(...args) { releases++; return release.apply(this,args); };
  }
  for (const key of ['bufferData','texImage2D','texSubImage2D','texImage3D','texSubImage3D','shaderSource']) {
    const original = gl[key];
    restore.push(() => { gl[key] = original; });
    gl[key] = function() {
      if (key === 'shaderSource') shaders++;
      else if (key === 'bufferData') buffers++;
      else uploads++;
      return original.apply(this, arguments);
    };
  }
  if (g.graph.timers) g.graph.timers.onSample = (id, sample) => {
    const row = pending.get(id);
    if (row) row.gpu = sample;
    pending.delete(id);
  };
  window.stalls = windows;
  window.captureFrame = (interval, sections) => {
    const { loop, graph, world, frameStats } = g;
    const end = performance.now(), id = graph.frameIndex - 1;
    const currentHeap = performance.memory?.usedJSHeapSize || 0;
    const row = {
      id, end, interval, cpu: frameStats.cpu, gapBeforeCallback: loop.frameStart - last,
      steps: loop.steps, skippedMs: loop.skipped * 1000, simulation: loop.simulationMs,
      draws: graph.stats.drawCalls, triangles: graph.stats.triangles,
      visible: world.visibility.visible, occluded: world.visibility.occluded,
      cascades: graph.shadows.refreshMask, uploads, shaders, sections,
      allocations, releases, buffers, packets, networkMs,
      queryAge: graph.timers?.pending.length ? id - graph.timers.pendingFrame : 0,
      schedulingMs: loop.frameStart - loop._lastFrame,
      heapDelta: heap ? currentHeap - heap : 0, poseAgeMs: g.online?.poseAge() * 1000 || 0
    };
    last = end;
    uploads = shaders = allocations = releases = buffers = packets = networkMs = 0;
    heap = currentHeap;
    if (graph.timers && id % 5 === 0) {
      pending.set(id, row);
      if (pending.size > 32) pending.delete(pending.keys().next().value);
    }
    const active = windows.at(-1);
    if (active && id <= active.peak + 3) {
      active.frames.push(row);
      if (interval > active.ms) {
        active.peak = id;
        active.ms = interval;
        active.frames = [...recent, row];
      }
    } else if (interval > 25) {
      windows.push({ peak: id, ms: interval, frames: [...recent, row] });
      if (windows.length > 8) {
        const smallest = Math.min(...windows.map(w => w.ms));
        windows.splice(windows.findIndex(w => w.ms === smallest), 1);
      }
    }
    recent.push(row);
    if (recent.length > 3) recent.shift();
  };
}

// Sample outside the renderer. vm_stat is machine-wide and cannot identify
// the process responsible for paging. Keep the intervals for correlation.
export async function monitorPaging(onCritical) {
  if (process.platform !== 'darwin') throw new Error('PAGING requires macOS');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const samples = [];
  // Record the starting policy without changing the user's energy settings.
  const power = await run('/usr/bin/pmset', ['-g']).then(({ stdout }) => {
    const mode = stdout.match(/lowpowermode\s+(\d+)/);
    return mode ? { lowPower: mode[1] === '1' } : undefined;
  }, () => undefined);
  let pending, error;
  async function read() {
    const { stdout } = await run('/usr/bin/vm_stat');
    const level = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'])
      .then(result => Number(result.stdout), () => null);
    const values = Object.fromEntries([...stdout.matchAll(/^([^:\n]+):\s+(\d+)/gm)].map(m => [m[1], +m[2]]));
    samples.push({ at: Date.now(), level, power: samples.length ? undefined : power, pageBytes: +stdout.match(/page size of (\d+)/)[1],
      free: values['Pages free'], compressed: values['Pages occupied by compressor'],
      swapIn: values.Swapins, swapOut: values.Swapouts, pageIn: values.Pageins });
    if (level === 4 && onCritical) {
      await onCritical();
      onCritical = null;
    }
  }
  await read();
  const timer = setInterval(() => {
    if (!pending) pending = read().catch(e => { error = e; }).finally(() => { pending = null; });
  }, 2000).unref();
  return async () => {
    clearInterval(timer);
    await pending;
    if (error) throw error;
    await read();
    return samples;
  };
}

// A separate post-run check. Shared cell buffers must only be counted once.
// Never force collection while measuring frame pacing or during live play.
export async function retainedMemory(page) {
  const session = await page.context().newCDPSession(page);
  try {
    const world = await page.evaluate(() => {
      const { loop, world, director, viewModel } = window.__game;
      loop.stop();
      const seen = new Set(), bytes = {};
      function count(geometry, totals) {
        for (const [name, attr] of Object.entries({ ...geometry.attributes, index: geometry.index })) {
          if (!attr?.array || seen.has(attr.array.buffer)) continue;
          seen.add(attr.array.buffer);
          totals[name] = (totals[name] || 0) + attr.array.buffer.byteLength;
        }
      }
      const operators = {}, weapons = {};
      for (const { geometry } of world.meshes) count(geometry, bytes);
      for (const { models } of director.characters) {
        count(models.near, operators);
        count(models.far, operators);
      }
      for (const model of viewModel.models.values()) for (const part of model) count(part, weapons);
      count(viewModel.grenadeMesh.geometry, weapons);
      return { bytes, operators, weapons, builders: world.data?.batches?.length ?? 0, vertices: world.stats.vertices };
    });
    await session.send('HeapProfiler.collectGarbage');
    return { world, ...await session.send('Runtime.getHeapUsage') };
  } finally {
    await session.detach();
  }
}
