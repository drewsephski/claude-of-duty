import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test('WebGPU lighting and native presentation survive resizing and fall back on device loss', async ({ page }) => {
  const session = await boot(page, '?auto=1&renderer=webgpu&gpuTimers=1');
  const capable = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter && !adapter.info?.isFallbackAdapter;
  });
  test.skip(!capable, 'A hardware WebGPU adapter is required');
  await page.waitForFunction(() => {
    const { presentation, timers } = window.__game.graph;
    if (!(presentation?.frames > 12)) return false;
    const glReady = !timers.ext || timers.samples.some(row => row.whole >= 0);
    const gpuReady = !presentation.device.features.has('timestamp-query') ||
      (timers.bakeMs?.compute >= 0 && timers.presentation.some(row => row.resolve >= 0));
    return glReady && gpuReady;
  });
  await page.setViewportSize({ width: 920, height: 600 });
  await page.waitForFunction(() => window.__game.graph.presentation.canvas.width === 920);
  expect(await page.evaluate(() => {
    const { graph } = window.__game;
    const result = [graph.streetLighting, graph.presentation.canvas.height, graph.renderScale];
    graph.presentation.device.destroy();
    return result;
  })).toEqual(['webgpu', 600, 1]);
  await expect(page.locator('#gpu-scene')).toHaveCount(0);
  expect(await page.evaluate(() => window.__game.state)).toBe('playing');
  session.assertClean();
});

test('WebGL fallback runs with prewarmed weapons and no WebGPU device', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  const session = await boot(page, '?auto=1&renderer=webgpu');
  expect(await page.evaluate(() => {
    const { viewModel, graph } = window.__game;
    const geometry = viewModel.bodyMesh.geometry;
    viewModel.equip('shotgun');
    viewModel.equip('carbine');
    return [graph.streetLighting, graph.presentation, viewModel.bodyMesh.geometry === geometry, viewModel.models.size];
  })).toEqual(['cpu', null, true, 5]);
  session.assertClean();
});

test('district culling preserves pixels through turns, zoom and building corners', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3&dynres=0');
  const result = await page.evaluate(async () => {
    // Freeze all animation. Compare two renders of exactly the same world,
    // with the existing Three frustum test as the uncached reference.
    const { world, graph, camera, renderer, loop } = window.__game;
    loop.stop();
    const eye = camera.clone();
    const target = graph.hdrTarget.clone();
    target.setSize(480, 300);
    target.texture.type = world.contacts.type;
    target.texture.format = world.contacts.format;
    const scene = world.scene, cull = scene.onBeforeRender;
    const draw = async before => {
      scene.onBeforeRender = before;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, eye);
      const pixels = new Uint8Array(target.width * target.height * 4);
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height, pixels);
      return pixels;
    };
    let skipped = 0, changed = 0, views = 0;
    const compare = async (x, z, aimX, aimZ, fov) => {
      eye.position.set(x, 1.57, z);
      eye.fov = fov;
      eye.aspect = target.width / target.height;
      eye.updateProjectionMatrix();
      eye.lookAt(aimX, 1.8, aimZ);
      const reference = await draw(() => {});
      const visible = await draw(cull);
      skipped += world.visibility.occluded;
      views++;
      if (!reference.some(v => v !== reference[0])) throw new Error('Empty reference view');
      for (let i = 0; i < visible.length; i += 4) {
        if (visible[i] !== reference[i] || visible[i+1] !== reference[i+1] ||
            visible[i+2] !== reference[i+2]) changed++;
      }
    };
    try {
      for (const wall of world.buildings.filter(w => w.interior).slice(0, 4)) {
        const side = wall.x0 > 0 ? 1 : -1;
        const corner = side > 0 ? wall.x0 : wall.x1;
        for (const offset of [-1, -.2, .5]) {
          const x = corner - side * .6, z = wall.z0 + offset;
          await compare(x, z, corner + side * 4, wall.z0 + 6, 78);
          await compare(x, z, corner + side * 4, wall.z0 - 2, 28);
        }
      }
      world.setMode('duel');
      for (const gate of world.duel.barriers) {
        const x = (gate.x0 + gate.x1) / 2, z = (gate.z0 + gate.z1) / 2;
        await compare(0, world.duel.center, x, z, 80);
        await compare(x * .9, z * .9, x, z, 25);
      }
      world.setMode('street');
      if (world.visibility.barriers) throw new Error('Gate occlusion leaked into street mode');
    } finally {
      scene.onBeforeRender = cull;
      renderer.setRenderTarget(null);
      target.dispose();
    }
    return { views, skipped, changed };
  });
  expect(result.views).toBeGreaterThan(8);
  expect(result.skipped).toBeGreaterThan(0);
  expect(result.changed).toBe(0);
  session.assertClean();
});

test('native weapon and glass share a depth range in front of the street and restore GL state', async ({ page }) => {
  const session = await boot(page, '?auto=1&quality=3&dynres=0');
  const ranges = await page.evaluate(() => {
    const { loop, renderer, scenes, camera, vmCamera, graph } = window.__game;
    loop.stop();
    const gl = renderer.getContext();
    const read = () => Array.from(gl.getParameter(gl.DEPTH_RANGE));
    const ranges = {};
    const render = renderer.render;
    renderer.render = function(scene, eye) {
      if (eye === camera || eye === vmCamera) {
        for (const [key, value] of Object.entries(scenes)) {
          if (scene === value) ranges[key] = read();
        }
      }
      return render.call(this, scene, eye);
    };
    graph.render(camera, vmCamera, scenes, 1/60);
    ranges.after = read();
    renderer.render = render;
    return ranges;
  });
  expect(ranges.viewmodel).toEqual(ranges.viewmodelTransparent);
  expect(ranges.viewmodel[1]).toBeLessThan(ranges.world[0]);
  expect(ranges.world[1]).toBe(1);
  expect(ranges.after).toEqual([0, 1]);
  session.assertClean();
});
