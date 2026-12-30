// Isolated native Three.js/TSL experiment. No second renderer in a match.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
process.env.GAME_FRAME_LIMIT ??= 'browser';
if (process.platform === 'darwin') process.env.GAME_ANGLE ??= 'metal';
const { default: config } = await import('../playwright.config.js');

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(config.use.launchOptions);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/depth.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(server.resolvedUrls.local[0] + 'depth.html');
  const results = await page.evaluate(async () => {
    const { DistrictDepth, WebGPURenderer, OrthographicCamera } = await import('/src/render/gpu/DistrictDepth.js');
    const { MapGenerator } = await import('/src/world/MapGenerator.js');
    const { staticCells } = await import('/src/world/World.js');
    const renderer = new WebGPURenderer({ trackTimestamp: true });
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error('Native WebGPU backend unavailable');
    renderer.setClearColor(0xffffff);
    const cells = new MapGenerator().generate().batches
      .filter(b => !['foliage','perimeter','ground'].includes(b.name))
      .flatMap(b => staticCells(b));
    const camera = new OrthographicCamera(-24,24,24,-24,.5,150);
    const output = [];
    const reference = [];
    for (const mode of ['direct', 'bundle', 'indirect']) {
      const pass = new DistrictDepth(cells, 1024, mode);
      const draw = i => {
        const z = i * .7 - 24;
        camera.position.set(-23,48,z + 21);
        camera.lookAt(0,0,z);
        pass.render(renderer,camera);
      };
      // Compare complete depth maps at two widely separated views.
      let mismatch = 0;
      for (const i of [0,60]) {
        draw(i);
        const pixels = await renderer.readRenderTargetPixelsAsync(pass.target, 0, 0, 1024, 1024);
        if (!pixels.some(p => p !== pixels[0])) throw new Error('Uniform shadow map');
        if (mode === 'direct') reference.push(pixels);
        else {
          const original = reference[i === 0 ? 0 : 1];
          for (let j = 0; j < pixels.length; j++) if (pixels[j] !== original[j]) mismatch++;
        }
      }
      // Three's query pool totals outstanding contexts. Resolve one draw
      // at a time in this isolated probe, outside the submission timer.
      const timed = renderer.backend.trackTimestamp;
      if (timed) await renderer.resolveTimestampsAsync();
      const submit = [], gpu = [];
      for (let i = 0; i < 90; i++) {
        await new Promise(requestAnimationFrame);
        const t = performance.now();
        draw(i);
        submit.push(performance.now() - t);
        if (timed) gpu.push(await renderer.resolveTimestampsAsync());
      }
      submit.sort((a,b) => a-b);
      gpu.sort((a,b) => a-b);
      output.push({ mode, cells: cells.length, mismatchedPixels: mismatch,
        cpuMedian: submit[45], cpuP95: submit[85], gpuSamples: gpu.length,
        gpuMedian: gpu[45], gpuP95: gpu[85], shaderF16: renderer.hasFeature('shader-f16') });
      pass.dispose();
    }
    renderer.dispose();
    return output;
  });
  console.log(JSON.stringify(results));
  if (errors.length || results.some(row => row.mismatchedPixels)) throw new Error(errors.slice(0, 3).join('\n') || 'Depth mismatch');
} finally {
  await browser.close();
  await server.close();
}
