// Opt-in diagnostics. One in-flight set per API. Never wait for the GPU, and
// discard the whole sample if the clock changes while queries are pending.
export class PassTimers {
  constructor(gl, isolate = false) {
    this.isolate = isolate;
    this.onSample = null;
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.pending = [];
    this.pool = [];
    this.samples = [];
    this.presentation = [];
    this.bakeMs = null;
    this.recording = false;
    this.active = false;
    this.tick = 0;
    this.sampleCopy = false;
  }

  start(frame) {
    this.sampleCopy = frame % 5 === 0;
    if (!this.ext || !this.sampleCopy) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    if (this.pending.length) {
      const last = this.pending.at(-1).query;
      if (!disjoint && !gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE)) return;
      const sample = {};
      for (const { query, name } of this.pending) {
        if (!disjoint) {
          const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
          sample[name] = (sample[name] || 0) + ms;
        }
        this.pool.push(query);
      }
      if (!disjoint) {
        append(this.samples, sample);
        this.onSample?.(this.pendingFrame, sample);
      }
      this.pending.length = 0;
    }
    // ANGLE Metal may report the *same command buffer* for adjacent
    // queries. Never sum subpasses to estimate a frame. Alternate whole
    // frames with breakdowns, with an empty control for timing granularity.
    this.pendingFrame = frame;
    this.whole = this.tick++ % 2 === 0;
    this.recording = true;
    if (this.whole) this.pass('whole');
    else {
      this.pass('control');
      this.pass('clouds');
    }
  }

  pass(name) {
    if (!this.recording || (this.whole && name && name !== 'whole')) return;
    const { gl, ext } = this;
    if (this.active) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      // Only the explicit diagnostic mode separates command buffers. A
      // flush submits asynchronously but can increase tile store traffic.
      if (this.isolate && !this.whole) gl.flush();
    }
    this.active = !!name;
    if (name) {
      const query = this.pool.pop() || gl.createQuery();
      this.pending.push({ query, name });
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    } else {
      this.recording = false;
    }
  }

  // Bracket the external copy with a queue marker and a render timestamp.
  // This interval includes inter-API waits and submission gaps, not just DMA.
  beforeCopy(device) {
    if (!this.sampleCopy || this.busy || !device.features.has('timestamp-query')) return null;
    if (!this.stamps) {
      this.marker = device.createComputePipeline({
        layout: 'auto', compute: { module: device.createShaderModule({
          code: '@compute @workgroup_size(1) fn mark() {}'
        }), entryPoint: 'mark' }
      });
      this.stamps = device.createQuerySet({ type: 'timestamp', count: 3 });
      this.resolve = device.createBuffer({ size: 24, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      this.read = device.createBuffer({ size: 24, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    }
    const marker = device.createCommandEncoder();
    const pass = marker.beginComputePass({ timestampWrites: { querySet: this.stamps, endOfPassWriteIndex: 0 } });
    pass.setPipeline(this.marker);
    pass.dispatchWorkgroups(1);
    pass.end();
    // Resolve in the same submission. Some implementations zero queries
    // that weren't written by the current command encoder.
    marker.resolveQuerySet(this.stamps, 0, 1, this.resolve, 0);
    marker.copyBufferToBuffer(this.resolve, 0, this.read, 0, 8);
    device.queue.submit([marker.finish()]);
    return { querySet: this.stamps, beginningOfPassWriteIndex: 1, endOfPassWriteIndex: 2 };
  }

  resolveCopy(encoder) {
    encoder.resolveQuerySet(this.stamps, 1, 2, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, this.read, 8, 16);
  }

  async collectCopy(submitMs) {
    this.busy = true;
    try {
      await this.read.mapAsync(GPUMapMode.READ);
      const [a,b,c] = new BigUint64Array(this.read.getMappedRange());
      this.read.unmap();
      if (c >= b && b > 0n) append(this.presentation, {
        ...(a > 0n && b >= a ? { interop: Number(b - a) / 1e6 } : {}), resolve: Number(c - b) / 1e6, submitMs
      });
    } catch (error) {
      console.warn('Presentation timing unavailable', error);
    } finally {
      this.busy = false;
    }
  }

  dispose() {
    for (const { query } of this.pending) this.gl.deleteQuery(query);
    for (const query of this.pool) this.gl.deleteQuery(query);
    this.stamps?.destroy();
    this.resolve?.destroy();
    this.read?.destroy();
  }
}

function append(series, sample) {
  if (series.length === 1024) series.shift();
  series.push(sample);
}
