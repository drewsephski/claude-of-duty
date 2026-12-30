import { bakeStreetLight } from './StreetLight.js';
import { Presentation } from './Presentation.js';

// Both stages are optional. A failed bake must never overwrite the fallback
// pixels, and losing the presentation device must leave the match intact.
export async function setupWebGPU(graph, world, mode) {
  if (mode === 'webgl' || !navigator.gpu) return;
  let device;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || adapter.info?.isFallbackAdapter) return;
    const timing = graph.timers && adapter.features.has('timestamp-query');
    device = await adapter.requestDevice({ requiredFeatures: timing ? ['timestamp-query'] : [] });
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    const pixels = await bakeStreetLight(device, world, graph.timers);
    const errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
    for (const error of errors) if (error) throw error;
    world.contacts.image.data.set(pixels);
    world.contacts.needsUpdate = true;
    graph.streetLighting = 'webgpu';
    if (mode !== 'webgpu') {
      device.destroy();
      return;
    }
    const output = await Presentation.create(device, graph.renderer.domElement);
    graph.presentation = output;
    device.lost.then(info => {
      if (graph.presentation === output) graph.disablePresentation(info.message);
    });
    device.addEventListener('uncapturederror', e => graph.disablePresentation(e.error));
  } catch (error) {
    device?.destroy();
    console.warn('WebGPU unavailable. Continuing with WebGL2.', error);
  }
}
