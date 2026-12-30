import { test, expect } from '@playwright/test';
import { BoxGeometry, Mesh, OrthographicCamera, PerspectiveCamera, Scene, Vector3 } from 'three';
import { installStaticCulling } from '../src/world/StaticVisibility.js';
import { ShadowSystem } from '../src/render/ShadowSystem.js';

test('close shadows update every frame and camera cuts refresh all cascades', () => {
  const shadows = new ShadowSystem(null, { cascades: 4 });
  const camera = new PerspectiveCamera(70, 16 / 9, .1, 200);
  const sun = new Vector3(1, 1, .5).normalize();
  const advance = () => {
    camera.updateMatrixWorld();
    shadows.update(camera, sun);
    return shadows.cameras.map((_, i) => i).filter(i => shadows._refreshes(i));
  };
  const all = [0, 1, 2, 3];
  expect(advance()).toEqual(all);
  advance();
  const covered = new Set();
  for (let i = 0; i < 4; i++) {
    const before = shadows.matrices.map(m => m.clone());
    camera.position.x += .12;
    const draws = advance();
    expect(draws).toHaveLength(2);
    expect(draws).toContain(0);
    for (const c of all) {
      if (draws.includes(c)) covered.add(c);
      else expect(shadows.matrices[c].equals(before[c])).toBe(true);
    }
  }
  expect(covered.size).toBe(4);
  camera.position.z += 30;
  expect(advance()).toEqual(all);
  camera.rotation.y += Math.PI / 2;
  expect(advance()).toEqual(all);
  camera.fov -= .3;
  expect(advance()).toHaveLength(2);
  camera.fov -= 1.8;
  expect(advance()).toEqual(all);
  camera.fov = 14;
  camera.updateProjectionMatrix();
  expect(advance()).toEqual(all);
  shadows.dispose();
});

test('distant shadow hulls replace only static detail and stay out of the camera pass', () => {
  const scene = new Scene();
  const hull = new Mesh(), shop = new Mesh(), character = new Mesh(), floor = new Mesh();
  hull.userData.farShadow = true;
  hull.visible = false;
  shop.userData.nearShadow = true;
  floor.userData.noShadow = true;
  scene.add(hull, shop, character, floor);
  const full = character.geometry;
  const proxy = character.userData.shadowProxy = full.clone();
  const poses = [];
  const original = scene.children.map(mesh => mesh.material);
  const visible = () => scene.children.map(mesh => mesh.visible);
  const passes = [];
  const renderer = {
    autoClear: true,
    getRenderTarget() { return null; },
    setRenderTarget() {},
    setClearColor() {},
    clear() {},
    render() { passes.push(visible()); poses.push(character.geometry); }
  };
  const shadows = new ShadowSystem(renderer, { cascades: 4, resolution: 1024 });
  const sun = new Vector3(1, 1, .5).normalize();
  shadows.update(new PerspectiveCamera(70, 16 / 9, .1, 200), sun);
  shadows.render(scene, sun);
  expect(poses[0]).toBe(full);
  expect(poses.at(-1)).toBe(proxy);
  expect(character.geometry).toBe(full);
  expect(passes[0]).toEqual([false, true, true, false]);
  expect(passes.at(-1)).toEqual([true, false, true, false]);
  expect(visible()).toEqual([false, true, true, true]);
  scene.children.forEach((mesh, i) => expect(mesh.material).toBe(original[i]));
  expect(renderer.autoClear).toBe(true);
  shadows.dispose();
});

test('native shadows simplify buildings while preserving nearby leaf cutouts', () => {
  const scene = new Scene();
  const building = new Mesh(), hull = new Mesh(), tree = new Mesh();
  building.userData = { building: true, nearShadow: true };
  hull.userData = { building: true, farShadow: true };
  hull.visible = false;
  const canopyDepth = tree.material.clone();
  tree.userData = { nearShadow: true, shadowMaterial: canopyDepth };
  scene.add(building, hull, tree);
  const passes = [];
  const renderer = {
    autoClear: true,
    getRenderTarget() { return null; },
    setRenderTarget() {},
    setClearColor() {},
    clear() {},
    render() {
      passes.push([building.visible, hull.visible, tree.visible && tree.material === canopyDepth]);
    }
  };
  const shadows = new ShadowSystem(renderer, { cascades: 4, resolution: 1024 });
  const sun = new Vector3(1, 1, .5).normalize();
  const camera = new PerspectiveCamera(70, 16 / 9, .1, 200);
  shadows.update(camera, sun);
  shadows.render(scene, sun);
  expect(passes[0]).toEqual([false, true, true]);
  expect(passes.at(-1)).toEqual([false, true, false]);
  expect(scene.children.map(mesh => mesh.visible)).toEqual([true, false, true]);

  passes.length = 0;
  shadows.setResolution(2048);
  shadows.update(camera, sun);
  shadows.render(scene, sun);
  expect(passes[0]).toEqual([true, false, true]);
  shadows.dispose();
  canopyDepth.dispose();
});

test('a cell outside the eye can still cast into the sun camera', () => {
  const scene = new Scene();
  const eye = new PerspectiveCamera(60, 1, .1, 100);
  const sun = new OrthographicCamera(-20, 20, 20, -20, .1, 100);
  const wall = new Mesh(new BoxGeometry(1, 20, 1).translate(12, 0, -10));
  const disabled = new Mesh(wall.geometry);
  disabled.visible = false;
  scene.add(wall, disabled);
  installStaticCulling(scene, [wall, disabled]);
  for (const camera of [eye, sun, eye]) {
    scene.onBeforeRender(null, scene, camera);
    expect(wall.visible).toBe(camera === sun);
    scene.onAfterRender();
    expect(wall.visible).toBe(true);
    expect(disabled.visible).toBe(false);
  }
});

test('occlusion keeps exposed corners, rooflines, doorways and independent sunlight', () => {
  const scene = new Scene();
  const eye = new PerspectiveCamera(70, 1, .1, 100);
  eye.position.set(0,1.5,0);
  eye.updateMatrixWorld();
  const sun = new OrthographicCamera(-20,20,20,-20,.1,100);
  const make = (x,y) => new Mesh(new BoxGeometry(1,1,1).translate(x,y,-12));
  const cells = [make(0,1), make(6,1), make(0,7)];
  const wall = { x0:-3, x1:3, z0:-7, z1:-5, height:4 };
  installStaticCulling(scene, cells, [wall]);
  const draw = cam => {
    scene.onBeforeRender(null, scene, cam);
    const visibility = cells.map(c => c.visible);
    scene.onAfterRender();
    expect(cells.every(c => c.visible)).toBe(true);
    return visibility;
  };
  expect(draw(eye)).toEqual([false,true,true]);
  expect(draw(sun)).toEqual([true,true,true]);
  wall.interior = { ceil: 3 };
  expect(draw(eye)).toEqual([true,true,true]);
  sun.position.x = 40;
  sun.updateMatrixWorld();
  expect(draw(sun)).toEqual([false,false,false]);
});

test('cached shadows contain every view corner through continuous sub-threshold turns', () => {
  const camera = new PerspectiveCamera(55, 1.6, .06, 600);
  const sun = new Vector3(1, 1, .5).normalize();
  const corner = new Vector3();
  for (const fov of [12, 55, 70]) {
    const shadows = new ShadowSystem(null, { resolution: 1024 });
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    const t = Math.tan(fov * Math.PI / 360);
    let worst = 0, draws = 0;
    for (let i = 0; i < 600; i++) {
      camera.rotation.y += .059;
      camera.position.x += .06;
      camera.updateMatrixWorld();
      shadows.update(camera, sun);
      let near = camera.near;
      for (let c = 0; c < 4; c++) {
        if (shadows._refreshes(c)) draws++;
        const far = shadows.splits.getComponent(c);
        for (const z of [near, far]) for (const x of [-1, 1]) for (const y of [-1, 1]) {
          corner.set(x * z * t * camera.aspect, y * z * t, -z)
            .applyMatrix4(camera.matrixWorld).applyMatrix4(shadows.matrices[c]);
          worst = Math.max(worst, Math.abs(corner.x), Math.abs(corner.y), Math.abs(corner.z));
        }
        near = far;
      }
    }
    expect(worst).toBeLessThan(1);
    expect(draws).toBeLessThan(3 * 600);
    shadows.dispose();
  }
});
