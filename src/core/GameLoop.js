import { MS_EPS } from './Time.js';

/**
 * Fixed-step simulation (120 Hz) decoupled from rendering, with an
 * interpolation alpha handed to the renderer so visuals stay smooth at any
 * display rate. Accumulator is clamped so a stalled tab cannot produce a
 * catch-up spiral.
 */
export class GameLoop {
  constructor({ fixedHz = 120, maxSubSteps = 6, update, render, skip = null }) {
    this.fixedDt = 1 / fixedHz;
    this.maxSubSteps = maxSubSteps;
    this.update = update;
    this.render = render;
    this.accumulator = 0;
    this.elapsed = 0;
    this.wallElapsed = 0;
    this.discarded = 0;
    this.skip = skip;
    this._extraMs = this._extraSteps = this._extraSkipped = 0;
    this.frameStart = 0;
    this.steps = 0;
    this.simulationMs = this.serviceMs = this.skipped = 0;
    this.frame = 0;
    this.running = false;
    this._last = this._lastFrame = 0;
    this._raf = 0;
    this._tick = this._tick.bind(this);

    this.frameTimes = new Float32Array(240);
    this.frameTimeIndex = 0;
    this.frameTimeCount = 0;
    this.smoothedFrameMs = 16.7;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._last = this._lastFrame = performance.now();
    this._raf = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
  }

  // Both the online cadence timer and rAF advance this one clock. A queued
  // rAF timestamp can precede a timer callback that already simulated it.
  _advance(now) {
    if (now <= this._last) return 0;
    const delta = (now - this._last) / 1000;
    this._last = now;
    this.wallElapsed += delta;
    this.accumulator += delta;
    const due = Math.floor((this.accumulator + 1e-10) / this.fixedDt);
    const steps = Math.min(due, this.maxSubSteps);
    this.accumulator = Math.max(0, this.accumulator - due * this.fixedDt);
    if (due > steps) {
      const skipped = (due - steps) * this.fixedDt;
      this.discarded += skipped;
      this._extraSkipped += skipped;
      this.skip?.(skipped);
    }
    for (let i = 0; i < steps; i++) {
      this.update(this.fixedDt, this.elapsed);
      this.elapsed += this.fixedDt;
    }
    return steps;
  }

  service(now) {
    // A render between two network deadlines may already have paid
    // part of the next tick. Service only when a whole tick is due.
    if (!this.running || now - this._last + MS_EPS < (this.fixedDt - this.accumulator) * 1000) return false;
    const start = performance.now();
    const steps = this._advance(now);
    this._extraSteps += steps;
    this._extraMs += performance.now() - start;
    return steps > 0;
  }

  _tick(now) {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._tick);
    this.frameStart = performance.now();
    const interval = Math.max(0, now - this._lastFrame);
    this._lastFrame = now;
    this.frameTimes[this.frameTimeIndex] = interval;
    this.frameTimeIndex = (this.frameTimeIndex + 1) % this.frameTimes.length;
    this.frameTimeCount = Math.min(this.frameTimeCount + 1, this.frameTimes.length);
    // Preserve raw timing above. Only animation easing and adaptive quality
    // use a bounded delta after a long suspension.
    const dt = Math.min(interval / 1000, .1);
    this.smoothedFrameMs += (dt * 1000 - this.smoothedFrameMs) * .08;
    this.steps = this._extraSteps + this._advance(now);
    this.serviceMs = this._extraMs;
    this.simulationMs = this.serviceMs + performance.now() - this.frameStart;
    this.skipped = this._extraSkipped;
    this._extraMs = this._extraSteps = this._extraSkipped = 0;
    this.render(dt, this.accumulator / this.fixedDt, this.elapsed);
    this.frame++;
  }

  stats() {
    const n = this.frameTimeCount;
    if (n < 4) return { avg: 16.7, p95: 16.7, worst: 16.7, fps: 60 };
    const arr = Array.from(this.frameTimes.subarray(0, n)).sort((a, b) => a - b);
    const avg = arr.reduce((a, b) => a + b, 0) / n;
    return {
      avg,
      p95: arr[Math.min(n - 1, Math.floor(n * 0.95))],
      worst: arr[n - 1],
      median: arr[n >> 1],
      fps: 1000 / avg
    };
  }
}
