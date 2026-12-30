// Opt-in rolling capture for the benchmark page. Retain only eight isolated
// hitch windows and outstanding asynchronous query associations.
export function installStalls() {
  const g = window.__game;
  const gl = g.renderer.getContext();
  const windows = [], recent = [], pending = new Map();
  let uploads = 0, shaders = 0, last = performance.now(), heap = 0;
  for (const key of ['texImage2D','texSubImage2D','texImage3D','texSubImage3D','shaderSource']) {
    const original = gl[key];
    gl[key] = function() {
      if (key === 'shaderSource') shaders++;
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
      heapDelta: heap ? currentHeap - heap : 0, poseAgeMs: g.online?.poseAge() * 1000 || 0
    };
    last = end;
    uploads = shaders = 0;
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
  let pending, error;
  async function read() {
    const { stdout } = await run('/usr/bin/vm_stat');
    const level = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'])
      .then(result => Number(result.stdout), () => null);
    const values = Object.fromEntries([...stdout.matchAll(/^([^:\n]+):\s+(\d+)/gm)].map(m => [m[1], +m[2]]));
    samples.push({ at: Date.now(), level, pageBytes: +stdout.match(/page size of (\d+)/)[1],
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
      const { loop, world } = window.__game;
      loop.stop();
      const seen = new Set(), bytes = {};
      for (const { geometry } of world.meshes) {
        for (const [name, attr] of Object.entries({ ...geometry.attributes, index: geometry.index })) {
          if (!attr?.array || seen.has(attr.array.buffer)) continue;
          seen.add(attr.array.buffer);
          bytes[name] = (bytes[name] || 0) + attr.array.buffer.byteLength;
        }
      }
      return { bytes, builders: world.data?.batches?.length ?? 0, vertices: world.stats.vertices };
    });
    await session.send('HeapProfiler.collectGarbage');
    return { world, ...await session.send('Runtime.getHeapUsage') };
  } finally {
    await session.detach();
  }
}
