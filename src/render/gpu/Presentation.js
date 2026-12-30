// Edge-aware resolve in display space. Filter across the shorter gradient
// on diagonal silhouettes, preserve thin lines and limit halos on fine detail.
const shader = /* wgsl */ `
@vertex fn triangle(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1., 3., i == 1u), select(-1., 3., i == 2u), 0., 1.);
}
@group(0) @binding(0) var frame: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(.2126,.7152,.0722)); }

@fragment fn resolve(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let step = 1. / vec2f(textureDimensions(frame));
  let uv = pixel.xy * step;
  let c = textureLoad(frame, vec2i(pixel.xy), 0).rgb;
  let n = textureSampleLevel(frame, linear, uv, 0., vec2i(0,-1)).rgb;
  let s = textureSampleLevel(frame, linear, uv, 0., vec2i(0,1)).rgb;
  let w = textureSampleLevel(frame, linear, uv, 0., vec2i(-1,0)).rgb;
  let e = textureSampleLevel(frame, linear, uv, 0., vec2i(1,0)).rgb;
  let low = min(min(n,s), min(w,e));
  let high = max(max(n,s), max(w,e));
  let contrast = luma(high-low);
  let detail = c - (n+s+w+e) * .25;
  let sharpen = .22 * smoothstep(.012,.065,contrast);
  let clear = clamp(c + detail * sharpen, min(c,low), max(c,high));
  if (contrast < .1) { return vec4f(clear, 1.); }

  let gradient = vec2f(luma(e-w), luma(s-n));
  let tangent = vec2f(-gradient.y, gradient.x) / max(length(gradient), .001);
  let offset = tangent * step * .74;
  let a = textureSampleLevel(frame, linear, uv - offset, 0.).rgb;
  let b = textureSampleLevel(frame, linear, uv + offset, 0.).rgb;
  let edge = smoothstep(.1, .36, contrast) * smoothstep(.02, .14, abs(luma(detail)));
  return vec4f(mix(clear, (a+b)*.5, .57*edge), 1.);
}
`;

export class Presentation {
  static async create(device, source) {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: shader });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto', vertex: { module, entryPoint: 'triangle' },
      fragment: { module, entryPoint: 'resolve', targets: [{ format }] }
    });
    return new Presentation(device, source, pipeline, format);
  }

  constructor(device, source, pipeline, format) {
    this.source = source;
    this.device = device;
    this.pipeline = pipeline;
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const canvas = this.canvas = document.createElement('canvas');
    canvas.id = 'gpu-scene';
    canvas.setAttribute('aria-hidden', 'true');
    this.context = canvas.getContext('webgpu');
    this.context.configure({ device, format, alphaMode: 'opaque' });
    this.frames = 0;
  }

  resize(width, height) {
    this.texture?.destroy();
    this.canvas.width = width;
    this.canvas.height = height;
    this.texture = this.device.createTexture({
      size: [width, height], format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
    });
    this.bindings = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: this.texture.createView() }, { binding: 1, resource: this.sampler }]
    });
  }

  render(enabled, timers) {
    if (!enabled) {
      if (this.canvas.isConnected) this.canvas.remove();
      return;
    }
    const { source, device, canvas } = this;
    const { width, height } = source;
    if (!width || !height || Math.max(width, height) > device.limits.maxTextureDimension2D) {
      canvas.remove();
      return;
    }
    if (!this.texture || width !== canvas.width || height !== canvas.height) this.resize(width, height);
    // Copy before the WebGL back buffer is discarded. Never synchronously
    // read the frame into JS. The original canvas still owns pointer lock.
    const timestamps = timers?.beforeCopy(device);
    const start = timestamps ? performance.now() : 0;
    device.queue.copyExternalImageToTexture({ source }, { texture: this.texture }, [width, height]);
    const submitMs = timestamps ? performance.now() - start : 0;
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ timestampWrites: timestamps ?? undefined, colorAttachments: [{
      view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store'
    }] });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindings);
    pass.draw(3);
    pass.end();
    if (timestamps) timers.resolveCopy(encoder);
    device.queue.submit([encoder.finish()]);
    if (timestamps) timers.collectCopy(submitMs);
    if (!canvas.isConnected) source.after(canvas);
    this.frames++;
  }

  dispose() {
    this.canvas.remove();
    this.context.unconfigure();
    this.texture?.destroy();
    this.device.destroy();
  }
}
