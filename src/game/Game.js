import { tickDown } from '../core/Time.js';
import { PassTimers } from '../render/gpu/Timers.js';
import { setupWebGPU } from '../render/gpu/WebGPU.js';
import { OnlineDuel } from '../net/OnlineDuel.js';
import { FriendLobby } from '../ui/FriendLobby.js';
import { DUEL, STREET, TOWERS, skillRange } from './Modes.js';
import { chooseScale } from '../render/FrameBudget.js';
import * as THREE from 'three';
import { Settings } from '../core/Settings.js';
import { Input } from '../core/Input.js';
import { GameLoop } from '../core/GameLoop.js';
import { SeededRandom, WORLD_SEED } from '../core/SeededRandom.js';

import { MaterialLibrary } from '../world/MaterialLibrary.js';
import { MaterialFactory } from '../render/Materials.js';
import { FootContacts } from '../render/FootContacts.js';
import { RenderGraph } from '../render/RenderGraph.js';
import { NEST, POSTS } from '../world/Towers.js';
import { releaseAfterUpload } from '../world/GeometryBuilder.js';
import { World } from '../world/World.js';

import { RigidWorld } from '../physics/RigidWorld.js';
import { NavGrid } from '../ai/NavGrid.js';
import { Director } from '../ai/Director.js';

import { clearModelCache } from '../assets/FieldModels.js';
import { Character, soldierGeometry, disposeSharedCharacterGeometry } from './Character.js';
import { Player } from './Player.js';
import { PlayerTarget } from './PlayerTarget.js';
import { Match } from './Match.js';
import { ViewModel } from '../weapons/ViewModel.js';
import { Weapon } from '../weapons/Weapon.js';
import { GrenadeController } from '../weapons/GrenadeController.js';
import { Combat } from '../combat/Combat.js';
import { AudioEngine } from '../audio/AudioEngine.js';

import { HUD } from '../ui/HUD.js';
import { Menu } from '../ui/Menu.js';
import { Loading } from '../ui/Loading.js';
import { showFatalOverlay } from '../ui/Fatal.js';

/**
 * Assembles every subsystem and owns the frame.
 *
 * Simulation runs on a fixed 120 Hz step so ballistics, physics and AI are
 * frame-rate independent; the view, the weapon rig and the HUD are evaluated at
 * render rate from interpolated state.
 */

/**
 * Box-filter a GL readback into a small RGBA buffer, flipping the y axis so
 * row 0 is the top of the screen the way every other image API expects.
 */
function downsampleFlipped(src, sw, sh, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const bx = sw / dw, by = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((dh - 1 - y) * by), y1 = Math.max(y0 + 1, Math.floor((dh - y) * by));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * bx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * bx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * sw + sx) * 4;
          r += src[i]; g += src[i + 1]; b += src[i + 2]; n++;
        }
      }
      const o = (y * dw + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width: dw, height: dh, data: Array.from(out) };
}

/** Horizontal FOV in degrees to the vertical FOV three.js expects. */
function verticalFov(horizontalDeg, aspect) {
  const h = horizontalDeg * Math.PI / 360;
  return 2 * Math.atan(Math.tan(h) / aspect) * 180 / Math.PI;
}

/**
 * Turn the browser's context creation message into something a player can act
 * on. The common one by far is Chrome having switched the GPU off for the rest
 * of the session after the GPU process died, which looks identical to
 * unsupported hardware unless you read the status message.
 */
function describeContextFailure(statusMessage) {
  const msg = String(statusMessage);
  if (/Disabled|BindToCurrentSequence|GPU process/i.test(msg)) {
    return 'The browser has switched off GPU access for this session, usually after a '
      + 'graphics driver reset. Fully quit the browser and reopen it — a reload will not '
      + 'bring it back.';
  }
  if (/blocklist|blacklist|software/i.test(msg)) {
    return 'The browser is blocking hardware acceleration for this GPU. Enable '
      + '"Use graphics acceleration when available" in the browser settings and restart it.';
  }
  return msg ? `Error creating WebGL context: ${msg}` : '';
}

// How long a death is held before the respawn wait can be skipped, in seconds.
const RESPAWN_SKIP_AFTER = 1.1;

// Respawn placement: how many candidates to draw from the navmesh, how far an
// enemy has to be before a line-of-sight check is worth paying for, and the
// separation a candidate has to clear before it is considered at all.
const RESPAWN_CANDIDATES = 8;
const RESPAWN_SIGHT_RANGE = 55;
const RESPAWN_COMFORT = 34;

// Fraction of the hip-fire field of view kept while aiming.
const ADS_WORLD_ZOOM = 0.82;
const ADS_VIEWMODEL_ZOOM = 0.70;

// How far the world camera opens up at a full sprint.
const SPRINT_FOV_GAIN = 1.07;

/**
 * The frame time motion blur is tuned against.
 *
 * The velocity buffer holds how far each pixel moved over the last frame, so
 * using it raw ties the shutter to the frame rate: the slower the machine, the
 * longer every streak, which is precisely backwards — the frames that can least
 * afford to look worse get smeared the hardest, and a sprint on a struggling
 * machine drags the near wall clean across the screen. Rescaling to a fixed
 * reference makes the blur mean a shutter speed instead of a frame.
 */
const MOTION_BLUR_REFERENCE_DT = 1 / 60;

export class Game {
  constructor(canvas, uiRoot) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.state = 'loading';       // loading | menu | playing | paused | ended
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this._hudElapsed = 0;
    this.frameStats = { fps: 0, cpu: 0, drawCalls: 0, triangles: 0 };
    /** Optional per-frame observer, used by the automated profiler. */
    this.onFrame = null;
    this._resizePending = true;
    this._dynScale = Settings.preset.renderScale;
    this._dynCooldown = 0;
    this._frameTimes = new Float64Array(60);
    this._sampleIndex = this._sampleCount = this._sampleSum = 0;
    this._pendingHits = [];
  }

  // ------------------------------------------------------------------- boot

  async boot() {
    const loading = new Loading(this.uiRoot);
    this.loading = loading;

    await loading.step(0.04, 'Creating context');
    // The browser reports why it refused through an event on the canvas, not
    // through the exception, and the reason matters: a driver that has been
    // switched off after repeated GPU crashes needs a very different fix from
    // hardware that never supported WebGL2.
    let creationError = '';
    this.canvas.addEventListener('webglcontextcreationerror',
      (e) => { creationError = e.statusMessage || ''; }, { once: true });

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas, antialias: false, alpha: false, stencil: false,
        depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: false
      });
    } catch (err) {
      throw new Error(describeContextFailure(creationError) || err.message);
    }
    this._bindContextLoss();
    this.renderer.autoClear = true;
    if (!this.renderer.capabilities.isWebGL2) {
      throw new Error('WebGL2 is required.');
    }

    this.quality = Settings.preset;
    this._sizeCanvas();
    const qp = new URLSearchParams(location.search);
    if (qp.has('nomb')) this.quality.motionBlur = 'off';
    if (qp.has('notaa')) this.quality.taa = false;
    if (qp.has('noao')) this.quality.aoEnabled = false;

    // Start the material shaders compiling and do not wait for them. The
    // driver compiles on its own threads, so everything below — the render
    // graph, the sky, the whole district, the navmesh — runs for free inside
    // that window instead of after it. Only the texture arrays themselves have
    // to exist now, and the constructor allocates those.
    await loading.step(0.10, 'Loading material library');
    // Material resolution is chosen once, here, because the arrays are baked
    // at boot and resizing them means rebuilding every layer — so a quality
    // change mid-session moves everything except this, and this follows on the
    // next load. Doubling the side length quadruples texture memory.
    const level = Settings.qualityLevel;
    this.materialLibrary = new MaterialLibrary(
      this.renderer, level >= 6 ? 1024 : 512, level >= 6 ? 16 : level === 3 ? 4 : 8, level >= 3
    );
    const materialsCompiled = this.materialLibrary.compile();

    await loading.step(0.16, 'Building render graph');
    this.graph = new RenderGraph(this.renderer, this.quality);
    if (qp.has('gpuTimers')) this.graph.timers = new PassTimers(
      this.renderer.getContext(), qp.get('gpuTimers') === 'isolated'
    );
    this.graph.msaa = qp.get('msaa') === '4';
    this.graph.debugView = parseInt(qp.get('debug') ?? '0', 10) || 0;
    this.graph.resize(this.canvas.width, this.canvas.height, true);

    await loading.step(0.22, 'Baking sky and irradiance');
    // The 'day' preset is the high midday sun the district was tuned for. At
    // 41 degrees the sun colour curve tinted every white surface — and through
    // the irradiance bake, the whole district — visibly warm, and bright
    // clouds rolled through the tonemapper into salmon.
    this.graph.sky.setTimeOfDay(Settings.data.timeOfDay ?? 'day');
    this.graph.sky.bake();
    this.graph.updateSkyUniforms();

    this.factory = new MaterialFactory(this.graph.lightUniforms, this.materialLibrary);

    await loading.step(0.32, 'Generating district');
    this.factory.setForward(this.graph.forward);
    this.world = new World(this.factory).build(WORLD_SEED);
    // The district root is fixed. Update its dynamic children once after
    // interpolation, instead of walking them again for each shadow camera.
    this.world.scene.matrixWorldAutoUpdate = false;

    clearModelCache();
    const lighting = setupWebGPU(this.graph, this.world, qp.get('renderer'));

    await loading.step(0.50, 'Baking navigation');
    this.streetNav = this.nav = new NavGrid(this.world.bvh, this.world.bounds, {
      buildings: this.world.buildings, playBounds: this.world.playBounds
    }).bake();

    await loading.step(0.62, 'Painting surfaces');
    await materialsCompiled;
    await this.materialLibrary.draw(
      (f) => loading.tick(0.62 + f * 0.10, `Painting surfaces ${Math.round(f * 100)}%`)
    );

    await lighting;
    if (qp.get('inspectGeometry') !== '1') this.world.releaseStagingAfterUpload();
    await loading.step(0.74, 'Arming systems');
    // Sized for the heaviest preset; the live cap follows the quality setting.
    this.rigid = new RigidWorld(this.world.bvh, 260);
    this.rigid.maxBodies = this.quality.maxRigidBodies;
    this.audio = new AudioEngine();
    const sounds = this.audio.prepare().catch(error => {
      console.warn('Offline audio preparation failed, retrying on deploy', error);
    });
    this.input = new Input(this.canvas);

    this.combat = new Combat({
      world: this.world, rigidWorld: this.rigid,
      lightUniforms: this.graph.lightUniforms,
      quality: this.quality, audio: this.audio
    });

    this.footContacts = new FootContacts(STREET.rivals);
    this.world.scene.add(this.footContacts.mesh);

    this.player = new Player(this.world, this.input, this.audio);
    this.player.team = 'A';
    this.playerTarget = new PlayerTarget(this.player);
    this.combat.registerCharacter(this.playerTarget);

    this.viewModel = new ViewModel(this.factory, this.graph.vmPrevViewProjection);
    this.weapon = new Weapon({
      audio: this.audio, viewModel: this.viewModel,
      player: this.player, combat: this.combat, owner: this.playerTarget
    });
    this.grenades = new GrenadeController({
      player: this.player, audio: this.audio,
      onThrow: (origin, velocity) => {
        this.online?.throwGrenade(origin, velocity);
        this.combat.throwGrenade({
          position: origin, velocity, owner: this.playerTarget, team: this.player.team
        });
      }
    });

    await loading.step(0.80, 'Deploying opposition');
    this.rng = new SeededRandom(WORLD_SEED ^ 0x51de);
    this.director = new Director({
      scene: this.world.scene, nav: this.nav, bvh: this.world.bvh,
      factory: this.factory, rng: this.rng,
      shadowSystem: this.graph.shadows,
      prevViewProjection: this.graph.prevViewProjection,
      combat: this.combat, audio: this.audio
    });
    this.director.setSpawnPoints(this.world.spawns.A, this.world.spawns.B);
    this.director.setPlayer(this.playerTarget);

    this.match = new Match({ scoreLimit: 30, timeLimit: 600 });

    await loading.step(0.88, 'Building interface');
    this.hud = new HUD(this.uiRoot, this.nav);
    this.menu = new Menu(this.uiRoot, { surfaces: this.materialLibrary, audio: this.audio, renderer: this.renderer });

    this.scenes = {
      world: this.world.scene, transparent: this.combat.transparentScene,
      viewmodel: this.viewModel.root, viewmodelTransparent: this.viewModel.transparent
    };
    this._wireCallbacks();

    // Cameras: the world camera and a narrower one for the viewmodel, so the
    // gun keeps its proportions no matter what FOV the player picks.
    this.camera = new THREE.PerspectiveCamera(Settings.data.fov, 1, 0.06, 600);
    this.vmCamera = new THREE.PerspectiveCamera(Settings.data.viewmodelFov, 1, 0.012, 12);
    this._applyResize();

    await loading.step(0.94, 'Compiling shaders');
    await Promise.all([this._warmup(), sounds]);

    await loading.step(1.0, 'Ready');
    loading.done();
    this.bootTimings = loading.timings;

    if (this.contextLost) throw new Error('Graphics context lost while loading');
    this.state = 'menu';
    this.menu.showStart();
    this.friends = new FriendLobby(this);
    this._startLoop();
    return this;
  }

  /**
   * A lost context leaves every buffer, texture and program invalid, and three
   * cannot rebuild the render graph underneath us. Stopping the loop and saying
   * so beats several thousand GL errors a second and a frozen tab.
   */
  _bindContextLoss() {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.contextLost) return;
      this.contextLost = true;
      this.loop?.stop();
      if (this.input) {
        this.input.enabled = false;
        this.input.releaseLock();
      }
      this.state = 'stopped';
      this.online?.dispose();
      this.friends?.room?.close();
      this.graph?.presentation?.dispose();
      for (const dialog of this.uiRoot.querySelectorAll('dialog[open]')) dialog.close();
      const overlay = showFatalOverlay(this.uiRoot, 'Graphics context lost',
        'The graphics driver reset. Reload the page to start a new match.');
      const reload = document.createElement('button');
      reload.textContent = 'Reload game';
      reload.onclick = () => location.reload();
      overlay.appendChild(reload);
      reload.focus();
    });
    // Chrome keeps a context alive until the page is collected, and it caps how
    // many can exist at once. Releasing on pagehide means a player who reloads
    // a few times does not run the tab out of contexts.
    window.addEventListener('pageshow', () => { this._resizePending = true; });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
    window.addEventListener('pagehide', (e) => {
      if (e.persisted) {
        if (this.state === 'playing') this.pause();
        return;
      }
      try { this.renderer?.dispose(); } catch { /* already gone */ }
      try { this.renderer?.forceContextLoss(); } catch { /* already gone */ }
    });
    // Last line of defence against losing a match to a browser shortcut.
    //
    // Crouch is no longer on Ctrl, which is what made Ctrl+W reachable by
    // crouch-walking forward — but the browser owns Ctrl+W, Ctrl+T and Ctrl+N
    // whatever this page is bound to, and their keydowns never reach the
    // document, so nothing here can cancel one. What it can do is make the
    // close a question instead of an instant dead match. Only while actually
    // playing: quitting from the menu should not nag.
    window.addEventListener('beforeunload', (e) => {
      if (this.state !== 'playing') return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  /**
   * Force every shader variant through the compiler before the first frame,
   * so the opening seconds are not a slideshow of pipeline stalls.
   */
  async _warmup() {
    const cam = this.camera.clone();
    cam.position.copy(this.world.spawns.A[0] ?? new THREE.Vector3(0, 2, 0));
    cam.position.y += 1.6;
    cam.updateMatrixWorld();
    // The canopy depth material is swapped in only during a shadow pass.
    // A world compile misses it and the first turn toward a tree can stall.
    const cells = [], foliage = [];
    let leaves;
    for (const mesh of this.world.meshes) {
      if (mesh.name === 'foliage') {
        leaves = mesh;
        foliage.push(mesh.geometry);
      } else cells.push(mesh.geometry);
    }
    const canopy = leaves && new THREE.Mesh(leaves.geometry, this.world.canopyShadow);
    const compiled = canopy && this.renderer.compileAsync(canopy, cam);
    this.renderer.compile(this.world.scene, cam);
    this.renderer.compile(this.combat.transparentScene, cam);
    this.renderer.compile(this.viewModel.root, cam);
    this.renderer.compile(this.viewModel.transparent, cam);
    const vm = this.viewModel;
    const weapons = [...vm.warmGeometry(), vm.grenadeMesh.geometry];
    for (const geometry of weapons) releaseAfterUpload(geometry);
    const props = [this.combat.casings, this.combat.mags, this.combat.grenadeBatch];
    const ready = [this.renderer.compileAsync(vm.bodyMesh, cam), this.renderer.compileAsync(props[0].mesh, cam)];
    this._stageGeometry([...cells, ...this.world.shadowHulls.map(mesh => mesh.geometry)]);
    if (canopy) {
      await compiled;
      this._stageGeometry(foliage, this.world.canopyShadow);
    }
    await Promise.all(ready);
    // A shadow-only draw uploads vertices but cannot prepare colour VAOs
    // or the driver's colour pipeline. Use the actual scene format.
    const color = this.graph.forward ? this.graph.hdrTarget : this.graph.gbuffer;
    // Each cell has its own index buffer and therefore a distinct VAO.
    // Bind both programs up front, even for cells behind the spawn camera.
    this._stageGeometry(cells, this.world.staticMaterial, color);
    if (leaves) this._stageGeometry(foliage, leaves.material, color);
    this._stageGeometry(weapons, vm.bodyMesh.material, color);
    const previous = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(color);
      this.renderer.render(vm.transparent, cam);
      const feet = this.footContacts.mesh;
      feet.visible = true;
      this.renderer.render(feet, cam);
      feet.visible = false;
      // Zero-instance draws bind the per-instance buffers without
      // inventing live props or adding them to the physics world.
      for (const { mesh } of props) {
        mesh.visible = true;
        this.renderer.render(mesh, cam);
        mesh.visible = false;
      }
    } finally {
      this.footContacts.mesh.visible = false;
      for (const { mesh } of props) mesh.visible = false;
      this.renderer.setRenderTarget(previous);
    }

    // Hold a single unregistered rig to keep shared colour and shadow
    // programs alive when a squad is replaced. It never enters simulation.
    this.stagedModels = new WeakSet();
    const actor = this.warmActor = new Character({
      team: 'B', variant: 0, id: -1, bvh: this.world.bvh, factory: this.factory,
      prevViewProjection: this.graph.prevViewProjection, shadowSystem: this.graph.shadows
    });
    await this.renderer.compileAsync(actor.mesh, cam);
    this._stageModels(actor, [actor.models, soldierGeometry('B', 1), soldierGeometry('B', 2)]);
  }

  // Compiling a material doesn't upload buffers outside the frustum.
  // Stage a triangle from every cell and each operator LOD before gameplay.
  // Three binds the complete buffers even for a limited draw range.
  _stageGeometry(geometries, material = this.graph.shadows.material, target = this.graph.shadows.target) {
    const renderer = this.renderer;
    const group = new THREE.Group();
    const previous = renderer.getRenderTarget();
    const ranges = geometries.map(geometry => ({ ...geometry.drawRange }));
    try {
      for (const geometry of geometries) {
        geometry.setDrawRange(0, 3);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        group.add(mesh);
      }
      // Both the close cascade and scene target clear before every view.
      renderer.setRenderTarget(target, 0);
      renderer.render(group, this.camera);
    } finally {
      geometries.forEach((geometry, i) => geometry.setDrawRange(ranges[i].start, ranges[i].count));
      renderer.setRenderTarget(previous);
    }
  }

  // Character variants share a shader but have distinct LOD buffers.
  // The opponent's weapon is known only after the online ready handshake.
  stageCharacters(characters) {
    const pending = new Set();
    for (const character of characters) {
      this.renderer.compile(character.mesh, this.camera);
      if (!this.stagedModels.has(character.models)) pending.add(character.models);
    }
    if (pending.size) this._stageModels(characters[0], pending);
  }

  _stageModels(actor, models) {
    const geometries = [...models].flatMap(({ near, far }) => [near, far]);
    for (const geometry of geometries) releaseAfterUpload(geometry);
    this._stageGeometry(geometries, actor.shadowMaterial);
    this._stageGeometry(geometries, actor.material,
      this.graph.forward ? this.graph.hdrTarget : this.graph.gbuffer);
    for (const model of models) this.stagedModels.add(model);
  }

  _wireCallbacks() {
    // ---- combat feedback into the HUD and audio
    this.combat.onHitConfirm = ({ target, zone, damage, killed, position, shot = this.weapon.totalShots }) => {
      if (this.online?.host) this.online.confirm(shot);
      // Resolve a shotgun blast as one hit per target. Avoid firing nine
      // audio cues or stacking damage labels over the same target.
      const prior = this._pendingHits.find(h => h.target === target && h.shot === shot);
      if (prior) {
        prior.damage += damage;
        prior.headshot ||= zone === 'head';
        prior.killed ||= killed;
      } else {
        this._pendingHits.push({ target, position, damage, killed, headshot: zone === 'head', shot });
      }
      this.match.registerHit(0, shot);
    };
    this.director.onAgentFire = (id, position) => {
      this.match.registerShot(id);
      this.hud.radar.ping(id, position, this.match.elapsed);
    };
    this.weapon.onRound = (origin, direction, i) => this.online?.fire(origin, direction, i);
    this.weapon.onFire = () => {
      this.match.registerShot(0);
      this.director.playerFired(this.player.eye);
    };

    // ---- the player taking hits
    this.playerTarget.onDamaged = (amount, info) => {
      if (this.online?.host) this.online.sendDamage(true, amount, info);
      if (info?.kind !== 'explosion' && info?.source?.id != null) this.match.registerHit(info.source.id);
      this.hud.flashDamage(Math.min(0.75, amount / 55));
      this.audio.playHurt();
      if (info?.point) {
        // Arrow points at the shooter, relative to where the player is looking.
        const origin = info.kind === 'explosion' ? info.point : info.source?.position ?? info.point;
        _dir.subVectors(origin, this.player.eye);
        this.hud.showDamageDirection(Math.atan2(_dir.x, -_dir.z), this.player.yaw);
      }
    };
    this.player.onDeath = (source, zone) => {
      this._onPlayerDeath(source, zone);
    };

    // ---- AI deaths feed the scoreboard
    this.director.onAgentKilled = (agent, info) => {
      this.hud.radar.contacts.delete(agent.character.id);
      const killerId = (info?.source === this.playerTarget || info?.source === this.player) ? 0 : info?.source?.id ?? null;
      this.match.registerKill(killerId ?? null, agent.character.id, {
        headshot: info?.zone === 'head'
      });
    };

    this.match.onKill = (event) => {
      this.hud.addKill(event);
      if (event.involvesPlayer === 'killer') {
        if (Settings.data.showRadar && event.streak > 0 && event.streak % 3 === 0) {
          this.hud.radar.recon(this.match.elapsed);
          this.hud.announce('Recon online', event.streak + ' streak  ·  12s sweep');
        } else if (event.streak === 5) this.hud.announce('Rampage', 'five without dying');
        else if (event.streak >= 8 && event.streak % 3 === 2) this.hud.announce('Unstoppable', `${event.streak} streak`);
      }
    };
    this.match.onEnd = (winner, reason) => this._onMatchEnd(winner, reason);

    // ---- menu
    this.menu.onStart = () => this.startMatch();
    this.menu.onResume = () => this.resume();
    this.menu.onRestart = () => this.startMatch(this.online?.room);
    this.menu.onQuitToMenu = () => this.quitToMenu();
    this.menu.onSettingChanged = (key) => this._applySettings(key);
    // Saved settings from a previous session have to reach the renderer once
    // before the first frame, not only when the player opens the menu.
    // Both the graph and combat were constructed from this preset. Reapplying
    // it would resize all targets and bake sky irradiance a second time.
    this._applySettings('initial');

    // ---- input
    // Losing the mouse always stops the match. Without this the game stays in
    // 'playing' with no lock and no menu, and the next click anywhere takes the
    // mouse straight back — which is the trap from the player's side, whatever
    // the browser does with its cursor clip underneath. It has to be the name
    // `Input` actually calls: this was `onLockChange` for a long time, which is
    // a property nothing reads, so none of it ever ran.
    this.input.onPointerLockChange = (locked) => {
      if (!locked && this.state === 'playing') this.pause();
    };
    // A rejected request is not a lock. Pointer lock is documented to refuse a
    // request made straight after the browser's own unlock gesture, so pressing
    // Escape and immediately clicking Resume can land here; going back to the
    // pause menu asks for one more click instead of running the match blind.
    this.input.onPointerLockError = () => {
      if (this.state === 'playing') this.pause();
    };
    window.addEventListener('resize', () => { this._resizePending = true; });
    window.addEventListener('blur', () => { if (this.state === 'playing') this.pause(); });
  }

  // ------------------------------------------------------------ match flow

  _setMode(mode) {
    this.mode = mode;
    this.world.setMode(mode.id);
    this.towers = this.director.towers = mode === TOWERS;
    const duel = mode === DUEL ? this.world.duel : null;
    this.director.duel = duel;
    this.nav = this.director.nav = duel?.nav ?? this.streetNav;
    this.hud.radar.setMap(this.nav, mode === DUEL);
    for (const system of [this.combat, this.rigid, this.player.controller, this.director]) {
      system.bvh = this.world.bvh;
    }
  }

  startMatch(room = null) {
    this.online?.dispose(room === this.online.room);
    this.online = null;
    this.menu.dom.btnRestart.hidden = !!room;
    this.menu.hide();
    this.menu.hideBoard();
    this.hud.clear();
    this.hud.setVisible(true);
    this.state = 'playing';

    const { mode, towers, weapon } = this.menu.loadout;
    this._setMode(mode);
    this.weapon.equip(weapon);
    this.viewModel.equip(weapon.id);
    this.player.opticZoom = weapon.zoom ?? 1;
    this.player.adsTime = weapon.adsTime;
    this._adsZoomApplied = -1;
    this.grenades.reset();
    this._pendingHits.length = 0;
    this.match.scoreLimit = mode.score;
    this.match.timeLimit = mode.minutes * 60;
    this.match.reset();
    this.match.registerPlayer(0, { name: 'YOU', team: 'A', isLocal: true });

    // Rebuild the opposition so a restart is genuinely fresh. One side only:
    // the match is the player against the district, and a squad of friendlies
    // stealing kills makes the score on the HUD somebody else's business.
    this.director.dispose();
    if (room) {
      this.online = new OnlineDuel(this, room);
      if (this.graph.sky.timeOfDay !== 'day') this._applySettings('timeOfDay');
    } else this.director.spawnTeam('B', mode.rivals, skillRange(mode, Settings.data.difficulty));
    this.stageCharacters(this.director.characters);
    this.hud.markers.reserve(this.director.characters.length);
    for (const c of this.director.characters) {
      if (this.graph.timers) {
        // The same mesh casts shadows. Only mark the eye camera's draws.
        c.mesh.onBeforeRender = (_, scene, camera) => {
          if (camera === this.camera) this.graph.timers.pass('characters');
        };
        c.mesh.onAfterRender = (_, scene, camera) => {
          if (camera === this.camera) this.graph.timers.pass('geometry');
        };
      }
      const idx = this.match.players.size;
      const name = room ? 'FRIEND' : Match.callsign(c.team, idx);
      c.name = name;
      this.match.registerPlayer(c.id, { name, team: c.team });
    }

    this.combat.clear();
    this._respawnPlayer(true, this.online?.start);
    this.match.start();

    this.audio.init().then(() => {
      this.audio.resume();
      this.audio.setVolumes({ master: Settings.data.masterVolume });
      this.audio.playStinger(false);
    });

    this.input.requestLock();
    if (room) return; // OnlineDuel presents the synchronized loadout countdown.
    if (towers) this.hud.announce('Sniper towers', 'First to 12  ·  Crouch to take cover');
    else if (mode === DUEL) this.hud.announce(mode.title, 'First to ' + mode.score + '  ·  ' + mode.minutes + ' minutes');
    else this.hud.announce('Suq Al-Rimal', Settings.data.showRadar ? 'First to 30  ·  3 kills in one life for recon' : 'First to 30');
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.weapon.clearTrigger();
    this.online?.room.send({ type: 'pause', paused: true });
    this.menu.hideBoard();
    this.menu.showPause();
    this.input.releaseLock();
    this.audio.setMuffle(0.55);
  }

  resume() {
    if (this.state !== 'paused') return;
    this.menu.hide();
    if (this.online) this.online.motion.clockOffset = Infinity;
    this.online?.room.send({ type: 'pause', paused: false });
    this.state = 'playing';
    this.input.requestLock();
    this.audio.setMuffle(0);
  }

  quitToMenu() {
    if (this.online) {
      this.online.dispose();
      this.online = null;
      if (this.graph.sky.timeOfDay !== Settings.data.timeOfDay) this._applySettings('timeOfDay');
    }
    this.state = 'menu';
    this.director.dispose();
    this.combat.clear();
    this._setMode(STREET);
    this._applyAdsZoom(0);
    this.hud.setVisible(false);
    this.hud.clear();
    this.menu.hideBoard();
    this.menu.showStart();
    this.input.releaseLock();
    this.audio.setMuffle(0);
  }

  _onMatchEnd(winner, reason) {
    if (this.online?.host && this.match.timeLeft <= 0) this.online.room.send({ type: 'expired' });
    this.state = 'ended';
    this.hud.setVisible(false);
    this.input.releaseLock();
    this.audio.playStinger(true);
    // Damage emits the kill before the hit confirmation. Let the last shot
    // finish recording its accuracy before taking the final snapshot.
    queueMicrotask(() => {
      if (this.state !== 'ended') return;
      this.menu.showBoard({
        result: winner === null ? 'Draw' : winner === 'A' ? 'Victory' : 'Defeat',
        scoreA: this.match.scores.A,
        scoreB: this.match.scores.B,
        rows: this.match.scoreboard(),
        reason
      });
      if (this.online) this.menu.board.querySelector('#board-again').textContent = 'Rematch';
    });
  }

  _onPlayerDeath(source, zone) {
    this.respawnTimer = this.match.respawnDelay;
    const name = source?.name ?? 'the world';
    this.hud.showRespawn(name, this.respawnTimer);
    this.match.registerKill(source === this.playerTarget ? 0 : source?.id ?? null, 0, { headshot: zone === 'head' });
    this.audio.setMuffle(0.35);
    this.weapon.setTrigger(false);
  }

  /**
   * Somewhere in the map to come back in.
   *
   * Redeploying at the same end of the street every time turns the second half
   * of a match into a commute, so candidates come from the whole navmesh rather
   * than a fixed spawn list. The navmesh supplies open ground well behind the
   * fighting; this then rejects anything an enemy can already see, because
   * "well behind" and "out of sight" are not the same thing on a street with
   * a clear line down it.
   */
  _pickRespawn() {
    if (this.mode === DUEL) return this.world.duel.spawn(this.rng, this.director.characters[0]);
    const enemies = [];
    for (const c of this.director.characters) {
      if (c.alive && c.team !== this.player.team) enemies.push(c);
    }

    let fallback = null;
    for (let attempt = 0; attempt < RESPAWN_CANDIDATES; attempt++) {
      const p = this.nav.spawnPoint(this.rng, _candidate, {
        enemies, minEnemyDist: RESPAWN_COMFORT
      });
      if (!p) break;

      let exposed = false;
      for (const e of enemies) {
        if (p.distanceTo(e.position) > RESPAWN_SIGHT_RANGE) continue;
        _sightA.copy(p).y += 1.5;
        _sightB.copy(e.position).y += 1.5;
        if (!this.world.bvh.occluded(_sightA, _sightB)) { exposed = true; break; }
      }
      if (!exposed) return p;
      fallback = (fallback ?? new THREE.Vector3()).copy(p);
    }
    if (fallback) return fallback;

    // Nothing cleared the comfort distance. Being seen on arrival is a bad
    // start; arriving in a stranger's kitchen is a worse one, so drop the
    // separation requirement rather than the requirement to be outdoors.
    return this.nav.spawnPoint(this.rng, _candidate, {
      minEnemyDist: 0, clearance: 0.7, samples: 256
    });
  }

  _respawnPlayer(initial = false, point = null) {
    // Including the opening one. The map's spawn list predates the navmesh and
    // is not checked against it, and one of its points is inside a building —
    // which is where every match was starting.
    if (this.towers) {
      _spawn.copy(NEST).y += 0.05;
    } else {
      _spawn.copy(point ?? this._pickRespawn() ?? this.world.spawns.A[0]);
      _spawn.y = this.world.groundAt(_spawn.x, _spawn.z) + 0.08;
    }
    if (this.online?.host && !initial) {
      this.online.localLife++;
      this.online.room.send({ type: 'spawn', local: false, p: _spawn.toArray() });
    }
    this.player.spawn(_spawn);

    // Frame all three towers. In the street, face the nearest living enemy.
    let face = POSTS[1];
    if (!this.towers) {
      face = null;
      let nearest = Infinity;
      for (const c of this.director.characters) {
        if (!c.alive || c.team === this.player.team) continue;
        const d = c.position.distanceToSquared(_spawn);
        if (d < nearest) { nearest = d; face = c.position; }
      }
    }
    const dx = (face?.x ?? 0) - _spawn.x, dz = (face?.z ?? 0) - _spawn.z;
    this.player.yaw = Math.atan2(-dx, -dz);
    this.player.pitch = this.towers ? Math.atan2(face.y - _spawn.y - 0.29, Math.hypot(dx, dz)) : 0;
    this.playerTarget.sync();
    this.input.resetAim();
    this.weapon.reset();
    this.viewModel.resetMotion();
    this.hud.hideRespawn();
    this.hud.setDeathFade(0);
    this.audio.setMuffle(0);
    if (!initial) this.hud.announce('Redeployed', '');
  }

  // ------------------------------------------------------------- main loop

  _startLoop() {
    this.loop = new GameLoop({
      fixedHz: 120,
      maxSubSteps: 5,
      skip: seconds => {
        if (this.state !== 'playing' || this.match.ended) return;
        if (this.online) this.online.skip(seconds);
        else this.match.update(seconds);
      },
      update: (dt) => this._fixedUpdate(dt),
      render: (dt, alpha) => this._render(dt, alpha)
    });
    this.loop.start();
  }

  _fixedUpdate(dt) {
    this.time += dt;
    this._steppedThisFrame = true;
    if (this.state !== 'playing') return;

    if (this.online?.frozen(dt)) return;
    this._hudElapsed += dt;
    // The guest clock interpolates between host timestamps. Only the host
    // can end the round on time, including while the host is dead.
    if (this.online && !this.online.host) {
      this.match.elapsed += dt;
      this.match.timeLeft = Math.max(0, this.match.timeLeft - dt);
    } else this.match.update(dt);
    if (this.match.ended) return;

    if (this.player.alive) {
      if (Settings.data.controls !== 'mouse') {
        const look = this.input.updateKeyboardAim(dt, this.player.adsBlend);
        this.player.look(look.x, look.y);
      }
      const tapped = this.input.actionPressed('fire');
      const firing = this.input.action('fire') || tapped;
      if (this.input.actionPressed('grenade')) this.grenades.toggle();
      this.grenades.update(dt, { firing });

      // While a grenade is in hand the trigger belongs to it, and so does the
      // right mouse button — there is nothing to aim down.
      const armed = !this.grenades.blocksWeapon;
      if (armed) this.weapon.setTrigger(firing, tapped, this.input.fireLook);
      else this.weapon.clearTrigger();
      if (armed && this.input.actionPressed('reload')) this.weapon.startReload();
      if (armed && this.input.actionPressed('fireMode')) this.weapon.cycleFireMode();
      this.player.wantsAds = armed && !this.weapon.reloading && this.input.action('aim');
      if (armed && !this.weapon.reloading && !firing && !this.player.wantsAds && this.input.actionPressed('inspect')) this._inspect();
      if ((firing || this.player.wantsAds || !armed) && this.viewModel.action?.name === 'inspect') {
        this.viewModel.cancelAction();
      }
    } else {
      this.grenades.stow();
      this.grenades.update(dt, { firing: false });
      this.weapon.clearTrigger();
      this.respawnTimer = tickDown(this.respawnTimer, dt);
      // A short beat so the kill registers, then the wait is the player's to
      // skip. Nobody wants to sit and watch a timer.
      const canSkip = this.respawnTimer <= this.match.respawnDelay - RESPAWN_SKIP_AFTER;
      const skipped = canSkip
        && (this.input.actionPressed('jump') || this.input.actionPressed('fire'));
      if (this.online ? this.online.host && this.respawnTimer <= 0 : this.respawnTimer <= 0 || skipped) {
        this._respawnPlayer();
      }
    }

    this.player.update(dt, this.time);
    if (this.towers && this.player.alive && this.player.position.y < NEST.y - 2) {
      this.player.applyDamage(999, null, 'fall');
    }
    this.playerTarget.sync(this.online ? this.player.leanBlend : 0);
    this.weapon.update(dt, this.time, !this.online || this.online.hasFreshView());
    if (this.online) this.online.update(dt);
    else this.director.update(dt);
    this.rigid.step(dt);
    this.combat.update(dt, this.time, this.camera);
  }

  _render(dt, alpha) {
    if (this.quality.level === 3 && this.renderer.getPixelRatio() !== window.devicePixelRatio) {
      this._resizePending = true;
    }
    // While the modal lobby owns input, retain the blurred scene behind it.
    // Avoid competing with signaling and the other browser during setup.
    const lobby = this.state === 'menu' && this.friends?.panel.open;
    if (lobby && this._lobbyPainted && !this._resizePending && !this._captureRequest) {
      this.input.endFrame();
      this._steppedThisFrame = false;
      return;
    }
    this._lobbyPainted = lobby;
    if (this._resizePending) this._applyResize();
    // Finish camera-independent work before sampling the latest look once.
    this.world.update(dt, this.time);
    this.graph.sky.update(dt, this.time);
    this.graph.updateSkyUniforms();
    this.combat.presentProps(alpha);
    this.graph.setPointLights(this.combat.lights);

    // ------------------------------------------------------------ view
    if (this.state === 'playing' || this.state === 'paused') {
      const look = this.input.consumeLook();
      if (this.state === 'playing' && this.player.alive) this.player.look(look.x, look.y);
      this.player.updateView(dt, alpha, this.time);
      this.player.applyToCamera(this.camera);
      this.weapon.setAimCamera(this.camera);
      if (this.state === 'playing') this.online?.sendPose();
      this._applyAdsZoom(this.player.adsBlend, dt);
      this.vmCamera.position.copy(this.camera.position);
      this.vmCamera.quaternion.copy(this.camera.quaternion);
      this.vmCamera.updateMatrixWorld();

      this.viewModel.update(dt, {
        camera: this.vmCamera,
        player: this.player,
        weapon: this.weapon,
        lookDelta: look,
        wallProximity: this._wallProximity(),
        grenade: this.grenades
      });
      const scoped = !!this.weapon.spec.zoom && this.player.adsBlend > 0.76 && this.player.alive;
      this.viewModel.root.visible = this.player.alive && !scoped;
      this.hud.setScope(scoped);
      if (this.state === 'playing' && this.player.alive && Settings.data.enemyMarkers) {
        this.hud.markers.update(this.director.characters, this.camera, this.world.bvh, scoped, alpha);
      } else this.hud.markers.clear();
      if (this.towers) this.hud.updateGlints(this.director.agents, this.camera);
    } else {
      this._menuCamera(dt);
    }

    this.world.probes.sample(this.camera.position, this.factory.eyeProbe);
    for (const character of this.director.characters) {
      this.world.probes.sample(character.boundsCenter, character.material.uniforms.uLocalProbe.value);
      if (this.state === 'playing' && !this.online?.remotePaused) character.interpolatePose(alpha);
      character.selectDetail(this.camera);
    }
    if (this.state === 'playing' && !this.online?.remotePaused) this.online?.present(alpha);
    this.footContacts.update(this.director.characters);
    this.world.scene.updateMatrixWorld();
    this.factory.setForward(this.graph.forward);
    this.graph.render(
      this.camera, this.vmCamera,
      this.scenes,
      dt,
      {
        time: this.time,
        damageFlash: this.hud.damageFlash,
        criticalHealth: this.player.alive
          ? Math.max(0, 1 - this.player.health / 32) : 1,
        // Never amplify past the reference shutter. Rescaling to a fixed 1/60
        // is right for a machine running slower than that, but above it the
        // same formula multiplies: at 144 Hz it asked for 2.4x the streak, so
        // the better the monitor the worse the smear. Scaling down only.
        motionBlurScale: Math.min(1, MOTION_BLUR_REFERENCE_DT / Math.max(dt, 1e-4))
      }
    );

    for (const character of this.director.characters) character.commitPose();
    this._captureRequest?.();
    this._updateHud(this._hudElapsed);
    this._hudElapsed = 0;

    // Only retire unconsumed key edges once the simulation has actually had a
    // look at them. Render runs every frame; the fixed step only runs when the
    // accumulator has filled, so a frame that arrives early has no step in it
    // at all. Clearing regardless threw away whichever presses happened to land
    // in those frames, and reload, fire mode and the grenade key would silently
    // do nothing perhaps one press in ten — the kind of fault that reads as the
    // key being unreliable rather than as a bug.
    if (this._steppedThisFrame) {
      this.input.endFrame();
      this._steppedThisFrame = false;
    }
    this.frameStats.steps = this.loop.steps;
    this.frameStats.simulation = this.loop.simulationMs;
    this._trackPerformance(performance.now() - this.loop.frameStart + this.loop.serviceMs, dt);
  }

  /**
   * Read the presented frame back off the GPU. This has to happen inside the
   * render loop: without `preserveDrawingBuffer` the back buffer is gone by
   * the time anything outside a frame could look at it. Used by the tests.
   */
  captureFrame(width = 192, height = 108) {
    return new Promise((resolve) => {
      this._captureRequest = () => {
        this._captureRequest = null;
        const gl = this.renderer.getContext();
        const w = this.renderer.domElement.width, h = this.renderer.domElement.height;
        const raw = new Uint8Array(w * h * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
        resolve(downsampleFlipped(raw, w, h, width, height));
      };
    });
  }

  /** Stay over the market stalls so the camera never orbits through buildings. */
  _menuCamera(dt) {
    if (!this.reducedMotion.matches) this._menuAngle = (this._menuAngle ?? 0) + dt * 0.09;
    const a = this._menuAngle ?? 0;
    this.camera.position.set(3 + Math.sin(a) * 1.8, 4.7, -20 - Math.cos(a) * 2);
    this.camera.lookAt(13, 3.6, 18);
    this.camera.updateMatrixWorld();
    this.vmCamera.position.copy(this.camera.position);
    this.vmCamera.quaternion.copy(this.camera.quaternion);
    this.vmCamera.updateMatrixWorld();
    this.viewModel.root.visible = false;
  }

  /**
   * Narrow both cameras while aiming.
   *
   * The world only tightens a little, the way a 1x optic actually behaves. The
   * viewmodel tightens much harder, because the alternative is moving the gun
   * toward the eye until the sight window is big enough to aim through, and at
   * that distance the receiver clips the near plane and fills half the screen.
   * Magnifying the viewmodel camera instead grows the sight picture and leaves
   * the weapon where it is. The reticle stays on the camera axis either way, so
   * the two cameras disagreeing does not move the point of impact.
   */
  _applyAdsZoom(blend, dt = 0) {
    // A sprint widens the world camera slightly. Speed is only legible as the
    // rate the edges of the frame move, and at a fixed field of view a fast
    // run down an open street reads no differently from a walk. The viewmodel
    // camera is deliberately left out: widening it would swing the weapon
    // around the frame every time the player breaks into a run.
    //
    // Driven by actual ground speed, not the sprint flag. That flag drops for a
    // frame every time the player clears a kerb, and a boolean feeding a field
    // of view turns each of those into a visible lurch toward the horizon and
    // back — the game appears to surge forwards and backwards while running.
    const wantSprint = this.player?.alive ? this.player.sprintNorm : 0;
    this._sprintFov = dt > 0
      ? this._sprintFov + (wantSprint - this._sprintFov) * Math.min(1, dt * 6)
      : wantSprint;

    if (blend === this._adsZoomApplied && this._sprintFov === this._sprintFovApplied) return;
    this._adsZoomApplied = blend;
    this._sprintFovApplied = this._sprintFov;

    const t = blend * blend * (3 - 2 * blend);
    const sprint = 1 + this._sprintFov * (SPRINT_FOV_GAIN - 1) * (1 - t);
    const zoom = this.weapon.spec.zoom;
    const aimedFov = zoom
      ? 360 / Math.PI * Math.atan(Math.tan(this._baseFov * Math.PI / 360) / zoom)
      : this._baseFov * ADS_WORLD_ZOOM;
    this.camera.fov = THREE.MathUtils.lerp(this._baseFov, aimedFov, t) * sprint;
    this.camera.updateProjectionMatrix();
    this.vmCamera.fov = this._baseVmFov * (1 - t * (1 - ADS_VIEWMODEL_ZOOM));
    this.vmCamera.updateProjectionMatrix();
  }

  /** Lower the weapon when the muzzle would otherwise clip a wall. */
  _wallProximity() {
    this.player.forward(_dir);
    _origin.copy(this.player.eye);
    const hit = this.world.bvh.raycast(_origin, _dir, 0.9, this.combat.hit);
    if (!hit.hit) return 0;
    return THREE.MathUtils.clamp(1 - (hit.t - 0.35) / 0.5, 0, 1);
  }

  _inspect() {
    if (this.viewModel.busy) return;
    this.viewModel.startAction('inspect', 2.1, (t, p, r) => {
      // Bring the gun up and rotate it, then set it back down.
      const s = Math.sin(Math.min(1, t / 0.22) * Math.PI * 0.5)
        * (1 - Math.max(0, (t - 0.78) / 0.22));
      p.x += -0.055 * s;
      p.y += 0.055 * s;
      p.z += 0.075 * s;
      r.x += 0.22 * s;
      r.y += 0.95 * s * Math.sin(t * Math.PI * 1.1);
      r.z += -0.55 * s;
    });
    this.audio.playBolt(false);
  }

  _updateHud(dt) {
    this.hud.update(dt);
    if (this.state !== 'playing' && this.state !== 'paused') return;

    const w = this._ammoState = this.weapon.hudState(this._ammoState);
    this.hud.updateAmmo(w, this.player.alive && !this.grenades.blocksWeapon);
    this.hud.radar.update(this.player, this.director.characters, this.towers, this.match.elapsed, this.online);
    if (this.state === 'playing' && this.input.action('scoreboard')) {
      if (!this.menu.boardVisible || this.match.elapsed >= this._nextBoardRefresh) {
        this._nextBoardRefresh = this.match.elapsed + .25;
        this.menu.showBoard({
          result: this.mode.title, live: true,
          scoreA: this.match.scores.A, scoreB: this.match.scores.B,
          rows: this.match.scoreboard(), reason: 'First to ' + this.match.scoreLimit
        });
      }
    } else if (this.menu.boardVisible) this.menu.hideBoard();
    this.hud.updateHealth(this.player.health, this.player.maxHealth);
    this._grenadeState = this.grenades.hudState(this._grenadeState);
    this.hud.updateGrenades(this._grenadeState);
    this.hud.updateStance(
      this.player.crouched, this.player.sprinting,
      this.player.adsBlend > 0.6, Math.abs(this.player.leanBlend) > 0.25
    );
    const me = this.match.localPlayer();
    this.hud.updateScore(
      this.match.scores.A, this.match.scores.B, this.match.timeLeft, this.match.scoreLimit, me?.streak ?? 0
    );
    this.hud.updateCompass(this.player.yaw);
    this.hud.updateCrosshair(
      w.spread, this.camera.fov * Math.PI / 180, window.innerHeight,
      this.player.adsBlend > 0.62 || !this.player.alive || this.weapon.reloading || this.player.sprinting
    );

    if (!this.player.alive) {
      this.hud.setDeathFade(Math.min(0.55, (this.match.respawnDelay - this.respawnTimer) * 0.5));
      this.hud.updateRespawn(
        this.respawnTimer,
        !this.online && this.respawnTimer <= this.match.respawnDelay - RESPAWN_SKIP_AFTER
      );
    }

    // Damage numbers are projected here, once, rather than tracked in 3D.
    if (this._pendingHits.length) {
      const killed = this._pendingHits.some(h => h.killed);
      this.hud.showHitmarker(killed);
      this.audio.playHitmarker(killed);
    }
    for (const hit of this._pendingHits) {
      _proj.copy(hit.position).project(this.camera);
      if (_proj.z < 1) {
        this.hud.showDamageNumber(
          hit.damage,
          (_proj.x * 0.5 + 0.5) * window.innerWidth,
          (-_proj.y * 0.5 + 0.5) * window.innerHeight,
          hit.headshot
        );
      }
    }
    this._pendingHits.length = 0;
  }

  // ------------------------------------------------------------- plumbing

  _sizeCanvas() {
    // Native uses physical display pixels, including on a high-DPI display.
    // Keep HUD coordinates and the other presets in CSS pixels.
    const ratio = this.quality.level === 3 ? window.devicePixelRatio : 1;
    this.renderer.setDrawingBufferSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight), ratio);
  }

  _applyResize() {
    this._resizePending = false;
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    this._sizeCanvas();
    const aspect = w / h;
    // The FOV setting is horizontal, the way players read it; three wants
    // vertical.
    this.camera.aspect = aspect;
    this._baseFov = verticalFov(Settings.data.fov, aspect);
    this._baseVmFov = verticalFov(Settings.data.viewmodelFov, aspect);
    this.camera.fov = this._baseFov;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = aspect;
    this.vmCamera.fov = this._baseVmFov;
    this.vmCamera.updateProjectionMatrix();
    this._adsZoomApplied = -1;
    this._sprintFovApplied = -1;
    this._sprintFov = this._sprintFov ?? 0;
    this._applyAdsZoom(this.player?.adsBlend ?? 0);
    this.graph.resize(this.canvas.width, this.canvas.height);
    // At two physical samples per CSS pixel the display already resolves
    // subpixel edges. Avoid an additional four-tap filter over the frame.
    this.graph.compositePass.uniforms.uSharpen.value =
      this.renderer.getPixelRatio() >= 2 ? 0 : this.quality.sharpen ?? .32;
  }

  /**
   * Dynamic resolution: move the render scale to hold the frame budget.
   *
   * Changing the scale is not cheap — every target in the graph is reallocated
   * and the temporal history is thrown away with them. Nudging by a fiftieth
   * every frame therefore did the opposite of its job: once the frame budget
   * slipped, it reallocated the whole graph on every single frame, which cost
   * more than it saved, drove the scale straight to the floor and left it
   * there, and reset TAA continuously so the image tore itself apart. Steps
   * are now coarse, quantised so only a handful of sizes ever exist, and rate
   * limited so a bad second cannot become a bad minute.
   */
  _trackPerformance(cpuMs, dt) {
    this._sampleSum += dt - this._frameTimes[this._sampleIndex];
    this._frameTimes[this._sampleIndex] = dt;
    this._sampleIndex = (this._sampleIndex + 1) % this._frameTimes.length;
    this._sampleCount = Math.min(this._frameTimes.length, this._sampleCount + 1);
    const avg = this._sampleSum / this._sampleCount;
    this.frameStats.fps = 1 / Math.max(avg, 1e-4);
    this.frameStats.cpu = cpuMs;
    this.frameStats.drawCalls = this.graph.stats.drawCalls;
    this.frameStats.triangles = this.graph.stats.triangles;
    this.onFrame?.(dt, cpuMs);

    this._dynCooldown = Math.max(0, this._dynCooldown - dt);
    if (!Settings.data.competitive && Settings.data.dynamicResolution && this._sampleCount === 60 && !this._dynCooldown) {
      const next = chooseScale(this._dynScale, this.quality.renderScale, this._frameTimes);
      if (next !== this._dynScale) {
        this._dynCooldown = next < this._dynScale ? 1.2 : 3;
        this._dynScale = next;
        this.graph.setDynamicScale(next);
      } else {
        this._dynCooldown = .4;
      }
    }

    this._perfWait = (this._perfWait || 0) - dt;
    if (Settings.data.showFps && this._perfWait > 0) return;
    if (Settings.data.showFps) {
      this._perfWait = .2;
      this.hud.setPerfVisible(true);
      // The radar normally owns link telemetry. Carry it into the optional
      // performance readout when players hide the radar for competitive play.
      const radar = this.hud.radar;
      if (this.online && radar.el.hidden && radar.network) {
        this.hud.setPerfText(`${this.frameStats.fps.toFixed(0)} fps${radar.unstable ? '   Unstable link' : ''}\n${radar.performanceLabel}`);
        return;
      }
      this.hud.setPerfText(
        `${this.frameStats.fps.toFixed(0)} fps   ${(avg * 1000).toFixed(1)} ms\n`
        + `cpu ${cpuMs.toFixed(1)} ms   scale ${(this.graph.renderScale * 100).toFixed(0)}%\n`
        + `${this.frameStats.drawCalls} draws   ${(this.frameStats.triangles / 1000).toFixed(0)}k tris\n`
        + `${this.combat.particles.count} particles   ${this.director.agents.length} agents`
      );
    } else {
      this.hud.setPerfVisible(false);
    }
  }

  _applySettings(key) {
    if (key === 'showRadar' || key === 'initial' || key === '*') {
      this.hud.radar.el.hidden = !Settings.data.showRadar;
    }
    if (key === 'dynamicResolution' && !Settings.data.dynamicResolution) {
      this._dynScale = this.quality.renderScale;
      this.graph.setDynamicScale(this._dynScale);
    }
    if (key === 'quality' || key === 'competitive' || key === '*') {
      this.quality = Settings.preset;
      // setQuality reaches the shadow maps, AO, clouds and render scale; just
      // assigning the preset object leaves everything but the resolution stale.
      this.graph.setQuality(this.quality);
      this.combat.setQuality?.(this.quality);
      this._dynScale = this.quality.renderScale;
      this._resizePending = true;
    }
    if (key === 'timeOfDay' || key === '*') {
      // The bake is the expensive half and the half that matters: the SH
      // irradiance is where the sky's colour becomes the district's ambient,
      // so changing the sun without re-baking leaves every surface lit for the
      // old time of day. Then the uniforms have to be pushed, or the shaders
      // keep the old sun direction and the shadows point the wrong way.
      this.graph.sky.setTimeOfDay(this.online ? 'day' : Settings.data.timeOfDay ?? 'day');
      this.graph.sky.bake();
      this.graph.updateSkyUniforms();
    }
    if (key === 'fov' || key === 'viewmodelFov' || key === '*') this._resizePending = true;
    if (key === 'masterVolume' || key === 'initial' || key === '*') {
      this.audio.setVolumes({ master: Settings.data.masterVolume });
    }
    const cp = this.graph.compositePass.uniforms;
    cp.uGrain.value = Settings.data.competitive ? 0 : Settings.data.filmGrain;
    cp.uChromatic.value = Settings.data.competitive ? 0 : Settings.data.chromaticAberration;
    cp.uVignette.value = Settings.data.competitive ? 0 : Settings.data.vignette;
  }

  /** Global keys that work in every state. */
  handleKey(code) {
    if (!this.menu || this.menu._listening || this.friends?.panel.open) return false;
    if (this.menu.settingsOpen) {
      if (code !== 'Escape' && code !== 'KeyO') return false;
      this.menu.toggleSettings(false);
      return true;
    }
    if (this.state === 'menu' && this.menu.loadout.handleKey(code)) return true;
    // Even while pointer lock is pending, Tab belongs to the live board.
    if (this.state === 'playing' && code === Settings.data.keybinds.scoreboard) return true;
    if (code === Settings.data.keybinds.pause) {
      if (this.state === 'playing') this.pause();
      else if (this.state === 'paused') this.resume();
      return true;
    }
    if (code === 'Enter' && this.state === 'menu') { this.startMatch(); return true; }
    // The pause menu has to be operable without a mouse. If the browser has
    // left the OS cursor confined to a corner of the screen, the Resume and
    // Quit buttons are somewhere the pointer cannot reach, and a player who
    // cannot click is a player who cannot leave. These are the way out.
    if (this.state === 'paused') {
      if (code === 'Enter') { this.resume(); return true; }
      if (code === 'KeyQ') { this.quitToMenu(); return true; }
    }
    if (code === 'Enter' && this.state === 'ended') { this.menu.onRestart(); return true; }
    if (code === 'KeyO' && this.menu.visible) { this.menu.toggleSettings(); return true; }
    if (code === 'Backquote') {
      const previous = this.graph.forward;
      this.graph.debugView = (this.graph.debugView + 1) % 10;
      if (this.graph.forward !== previous) this.graph.resize(this.canvas.width, this.canvas.height, true);
      return true;
    }
    return false;
  }

  dispose() {
    this.online?.dispose();
    this.friends?.room?.close();
    this.loop?.stop();
    this.director.dispose();
    this.warmActor?.dispose();
    disposeSharedCharacterGeometry();
    this.footContacts.dispose();
    this.combat.dispose();
    this.viewModel.dispose();
    this.world.dispose();
    this.graph.dispose();
    this.factory.dispose();
    this.materialLibrary.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}

const _dir = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _spawn = new THREE.Vector3();
const _candidate = new THREE.Vector3();
const _sightA = new THREE.Vector3();
const _sightB = new THREE.Vector3();
const _proj = new THREE.Vector3();
