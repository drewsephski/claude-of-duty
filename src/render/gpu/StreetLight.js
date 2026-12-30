// Rasterize the actual street furniture, ledges and rooflines once, then
// integrate local sky visibility at street level. The result shares the
// existing contact texture, so there is no per-frame transfer or new sampler.
const shader = /* wgsl */ `
@vertex fn heightMap(@location(0) p: vec3f) -> @builtin(position) vec4f {
  // WebGPU's first pixel row is at the top. Map it to negative world Z.
  return vec4f(p.x / 56., -p.z / 84., 1. - p.y / 32., 1.);
}

@group(0) @binding(0) var roofs: texture_depth_2d;
@group(0) @binding(1) var<storage, read_write> street: array<u32>;
@compute @workgroup_size(8, 8)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(roofs);
  if (any(id.xy >= size)) { return; }
  let k = id.y * size.x + id.x;
  var surface = unpack4x8unorm(street[k]);
  let pixel = vec2i(id.xy);
  // The long-range building term comes from aShelter. Integrate only the
  // nearby horizon here, fading tall overhangs to avoid solid black roofs.
  let steps = array<f32, 7>(1., 2., 4., 7., 11., 17., 26.);
  var blocked = 0.;
  for (var i = 0; i < 16; i++) {
    let angle = f32(i) * .3926990817;
    let direction = vec2f(cos(angle), sin(angle));
    var horizon = 0.;
    for (var j = 0; j < 7; j++) {
      let delta = vec2i(round(direction * steps[j]));
      let p = pixel + delta;
      if (any(p < vec2i(0)) || any(p >= vec2i(size))) { break; }
      let height = max(0., 32. * (1. - textureLoad(roofs, p, 0)) - .22);
      let d = vec2f(delta) * .125;
      let d2 = dot(d,d);
      let visibility = height * height / (height * height + d2);
      horizon = max(horizon, visibility / (1. + d2 * .62));
    }
    blocked += horizon;
  }
  let overhead = 32. * (1. - textureLoad(roofs, pixel, 0));
  let shade = blocked * (.52 / 16.) * (1. - .58 * smoothstep(1.5, 5., overhead));
  surface.r += (1. - surface.r) * shade;
  street[k] = pack4x8unorm(surface);
}
`;

export async function bakeStreetLight(device, world, timers) {
  const { width, height, data } = world.contacts.image;
  const module = device.createShaderModule({ code: shader });
  const [raster, compute] = await Promise.all([
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'heightMap', buffers: [{
        arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }]
      }] },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' }
    }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'integrate' } })
  ]);
  const resources = [];
  function buffer(size, usage) {
    const b = device.createBuffer({ size: Math.ceil(size / 4) * 4, usage });
    resources.push(b);
    return b;
  }
  const buffers = new Map();
  function upload(array, usage) {
    if (!buffers.has(array)) {
      const b = buffer(array.byteLength, usage | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(b, 0, array);
      buffers.set(array, b);
    }
    return buffers.get(array);
  }
  try {
    const depth = device.createTexture({
      size: [width, height], format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    resources.push(depth);
    const view = depth.createView();
    const encoder = device.createCommandEncoder();
    const stamps = timers && device.features.has('timestamp-query')
      ? device.createQuerySet({ type: 'timestamp', count: 4 }) : null;
    if (stamps) resources.push(stamps);
    const pass = encoder.beginRenderPass({
      timestampWrites: stamps ? { querySet: stamps, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } : undefined,
      colorAttachments: [],
      depthStencilAttachment: { view, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' }
    });
    pass.setPipeline(raster);
    for (const { geometry, name, userData } of world.meshes) {
      if (userData.noShadow || name === 'foliage') continue;
      const indices = geometry.index.array;
      pass.setVertexBuffer(0, upload(geometry.attributes.position.array, GPUBufferUsage.VERTEX));
      // writeBuffer requires a whole number of words even for odd triangle counts.
      const aligned = indices.byteLength % 4 ? new Uint32Array(indices) : indices;
      pass.setIndexBuffer(upload(aligned, GPUBufferUsage.INDEX), aligned.BYTES_PER_ELEMENT === 2 ? 'uint16' : 'uint32');
      pass.drawIndexed(indices.length);
    }
    pass.end();
    const street = upload(data, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const light = encoder.beginComputePass({
      timestampWrites: stamps ? { querySet: stamps, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } : undefined
    });
    light.setPipeline(compute);
    light.setBindGroup(0, device.createBindGroup({
      layout: compute.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: view }, { binding: 1, resource: { buffer: street } }]
    }));
    light.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    light.end();
    // Piggyback both timestamps on the loading screen's single map.
    const result = buffer(data.byteLength + (stamps ? 32 : 0), GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    if (stamps) {
      const resolved = buffer(32, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
      encoder.resolveQuerySet(stamps, 0, 4, resolved, 0);
      encoder.copyBufferToBuffer(resolved, 0, result, data.byteLength, 32);
    }
    encoder.copyBufferToBuffer(street, 0, result, 0, data.byteLength);
    device.queue.submit([encoder.finish()]);
    await result.mapAsync(GPUMapMode.READ);
    const mapped = result.getMappedRange();
    const pixels = new Uint8Array(mapped, 0, data.byteLength).slice();
    if (stamps) {
      const [a, b, c, d] = new BigUint64Array(mapped, data.byteLength, 4);
      if (a && c && b >= a && d >= c) timers.bakeMs = {
        raster: Number(b - a) / 1e6, compute: Number(d - c) / 1e6
      };
    }
    result.unmap();
    return pixels;
  } finally {
    for (const resource of resources) resource.destroy();
  }
}
