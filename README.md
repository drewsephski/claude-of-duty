# Claude of Duty

**[Play now](https://claude-of-duty-ivory.vercel.app/)**

A browser-native tactical shooter set in a North African market district.
Play solo in three modes or invite a friend to a private online duel.

- **Street Battle** pits you against six opponents across the market. First to
  30 kills wins, with a ten-minute limit. Recruit and Regular bots take
  longer to react and aim less precisely here than in a duel.
- **Sniper Towers** puts you above the rooftops with a 6× scope. Three marksmen
  change positions between shots. When a scope flashes, hold `C` to duck behind
  the wall. First to 12 kills wins, with a five-minute limit.
- **1v1 Duel** closes off the bazaar for a five-minute match against a
  single AI rival. First to seven wins. Both sides respawn after three seconds.

### Play a friend

Open **Play a friend** on the game mode screen. Send the link to one friend
and keep the game open. On localhost or in a downloaded copy, send the
16-character room code instead. Your friend opens the same build, chooses
**Play a friend → Join with a code**, pastes it and selects **Join duel**.
Each player picks a weapon and selects **Ready up**. Both players can pause.
After the round, select **Rematch** on both screens to play again.

Friend duels use daylight, a five-minute clock and a seven-kill limit. No bots
join the arena. The host resolves hits, damage, respawns and the result.
The number under the radar shows round-trip latency in milliseconds.
The opening countdown shows both weapons. A bar shows the 1.25 seconds of
protection after each spawn. Firing or throwing a grenade ends it early.

When both peers support it, the game sends 60-byte movement packets up to
60 times per second over a separate unordered WebRTC channel. It negotiates
this format during connection and retains the 40 Hz JSON fallback.
The receiver uses velocity to smooth movement between timestamped positions.
It adjusts the delay to packet jitter and holds the last position if updates
stop. Shots, damage and scores stay on the reliable channel. Sprinting,
sliding, jumping and landing affect the visible stance and foot placement.

Both players aim from their last rendered camera. The host uses 11 animated
body capsules per player. It tests its own shots against the displayed
opponent and reconstructs its body for guest shots from the current life,
interpolating between ticks with at most 200 ms of history. A round can pass
through a target but only damages that target once. Ordered hit confirmations
carry the trigger number so delayed hits and shotgun pellets count correctly.

Only use this mode with people you trust. Anyone with an invitation can
try to join. PeerJS handles signaling for WebRTC, and a direct connection
can expose your IP address to the other player. Online matches need internet
access and a network that permits WebRTC. Closing the host ends the room.
There is no account system, competitive anti-cheat or dedicated game server.

### Local play

The offline build includes [authored models and photographic materials](src/assets/README.md).
The game fits shopfronts, balconies, shuttered windows and rooftop equipment
to seeded lots, keeping the walkable interiors and collision hulls separate.
Olive trees, thornbushes and oat grass move with the wind.

```bash
npm install
npm run dev            # http://localhost:5173
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | Production build into `dist/` |
| `npm run standalone` | Bundle a shareable `dist/Claude-of-Duty.html` with the game and credits |
| `npm run preview` | Serve the production build on port 4319 |
| `npm run test:install` | One-time Playwright browser download |
| `npm test` | Local Playwright suite against the production build |
| `GAME_ONLINE=1 npm test -- tests/friends.spec.js` | Two browser profiles using real WebRTC signaling |
| `npm run profile` | Performance specs only, prints a frame-time report |

`npm test` builds and previews the app itself, so it needs no server running.
It writes `test-results/performance.json` with frame-time percentiles.

## Controls

On the start screen, press `M` to switch modes, `I` to cycle inputs and
`Enter` to deploy. In Street Battle or 1v1 Duel select a carbine, sniper rifle, SMG,
automatic pistol or shotgun with `1`–`5`. Sniper Towers equips the sniper
rifle and keeps your street choice for later.

| Input | Look | Fire | Aim |
| --- | --- | --- | --- |
| Mouse (default) | Mouse | Left button | Hold right button |
| Trackpad | Trackpad or arrow keys | `X` | Tap `Z` to toggle |
| Keyboard | Arrow keys | `X` | Tap `Z` to toggle |

On Mac in Trackpad or Keyboard mode, hold either `⌘ Command` key to aim,
tap `X` to shoot and release Command to lower the scope. While holding
Command, tap `C` once to duck and again to stand. Releasing Command also
ends this crouch. With `Z` or mouse aim, hold `C` as usual. Release Command
before pressing `W` or `R` to avoid browser shortcuts. Use `Z` to stay
scoped while moving.

Your input choice is saved. Keyboard mode works without pointer lock.
Tap an arrow for a small correction or hold it to turn faster. Custom key
bindings take priority over the laptop shortcuts.

`W A S D` move · `Shift` sprint · `C` crouch or slide · `Space` jump ·
`Q` / `E` peek left and right ·
`B` grenade · `R` reload · `V` fire mode · `F` inspect · `Tab` scoreboard ·
`Esc` pause · `` ` `` cycle render debug views.

An orange chevron marks a visible enemy. Aim near an opponent to see their
callsign and distance. Hide these under **Settings → Enemy markers**.
Red diamonds on the radar mark the last place an enemy fired. Every three kills in one
life trigger 12 seconds of recon, with fresh positions every two seconds.
Hold `Tab` to check accuracy, headshots and your best streak. A fresh trigger
press interrupts a reload while the old magazine is still in and has ammo.

Peeking slides the head — and with it the muzzle — off the body so you can
clear a corner without walking your hitbox into the open. It stops short of
whatever you lean into, so you cannot peek, or shoot, through a wall.

`C` crouches, and crouches out of a sprint into a slide: the speed cap lifts for
a moment and then bleeds off, steering is weak while it runs, and the head goes
down. It buys ground and a low profile in exchange for not being able to change
your mind. It needs pace behind it — from a standstill `C` is only a crouch —
but the bar sits just under walking speed, so a run down a street full of stalls
that never reaches full sprint still slides.

`B` pulls a grenade. Hold fire to wind up — the meter under the
crosshair is throw distance — and release to throw. The rifle comes back on its
own afterwards. `B` again puts the grenade away at no cost.

The fuse starts when the pin does, not when the grenade lands, so a
long throw arrives with less of it left; cooking one too long is your problem.
Blast damage falls off with distance and stops at walls, so cover works against
explosives the way it works against bullets.

In Street Battle you redeploy at a new location. The game samples the open
parts of the navmesh and rejects locations where an enemy can
already see the spot, so no two lives start in the same doorway and none start
in front of a muzzle. `Space` skips the remaining wait. The opposition
redeploys the same way, so clearing the street buys you time rather than
ending the match.

Remap the main controls in Settings.

## Constraints this build holds to

- Direct runtime dependencies are Three.js and PeerJS.
- No engine, no physics library, no animation middleware, no UI framework.
- No `EffectComposer`; the frame is scheduled by hand.
- No audio files. Every sound is synthesised through the Web Audio API.
- Solo modes need no network after load. `dist/` is three files and runs from `file://`.

See `tests/gameplay.spec.js` for offline and audio checks.

## How it is put together

### Rendering — `src/render`

See [Retina measurements and renderer options](RETINA.md) for the benchmark,
GPU timing limitations, and experimental Three.js WebGPU pass.

The default renderer uses WebGL2 for scene drawing. When the browser offers
a hardware WebGPU adapter, a depth pass rasterizes the district from above
during loading. A WGSL compute pass integrates the nearby horizon and packs
contact shading into the street texture. The game releases that device after
the bake. Without WebGPU the original CPU contact map remains available.

The Native preset combines direct and indirect light in the opaque pass.
Its shaders skip the previous pose and motion vectors. The renderer keeps
depth on the offscreen scene target and omits it on the final canvas.
The sun filter compares four depths before blending shadow visibility.
Windows use local coordinates for recessed blinds and room parallax.
It uses packed HDR where supported, a three-level bloom chain, a 32-pixel
exposure meter and spatial edge filtering. The atmospheric scattering
lookup is refreshed with the sky probe when lighting changes. The sun
disk and moving clouds are composited separately. Rough masonry uses
a shorter diffuse lighting path with normal maps and dynamic shadows.
At 1024-pixel shadow resolution, building hulls cast shadows while props,
characters and leaf cutouts retain their silhouettes in the nearest cascade.
At map load, a skyline integral estimates how much diffuse sky reaches each
street vertex. The same rays capture directional shelter and wall reflectance
for moving characters and weapons. These probes modulate the sky's spherical
harmonics and specular response as a player moves between shade and sun.
Weapon textures receive their finish before mip generation.
The street contact map also stores weathering and wheel tracks. One
instanced draw adds soft shadows under boots using the existing foot
placement probes. A 48³ lookup table combines the AgX contrast curve,
inverse colour transform and final grade. The exposure meter reduces
the image from 32×32 to 8×8 to 2×2 before the final filtered sample.

Level 4 uses the full WebGL2 pipeline.

1. **Cascaded shadow maps** fitted to the camera. Nearby shadows update
   every frame. Distant cascades rotate through updates and use simplified
   district geometry when their texels cover small architectural details.
2. **Fused MRT pass** writing direct light, ambient light, packed
   normal/roughness, and screen-space velocity in one geometry pass.
3. **Sky and ray-marched clouds** fill wherever nothing was drawn, at half
   resolution, and the same sky function is projected into an SH9 probe for
   ambient. Cloud shadows drift across the ground from the same field.
4. **GTAO**, then decals and particles.
5. **TAA** with velocity reprojection and neighbourhood clamping.
6. **Tile-dilated motion blur**, a **Karis bloom pyramid**, GPU **exposure
   metering** with adaptation, a procedural **3D grading LUT**, and an **AgX**
   composite.

`` ` `` cycles nine debug views — normals, velocity, AO, depth, the direct and
ambient buffers, bloom, cascade splits — which is how most of the lighting in
this build was calibrated.

### Materials — `src/world/MaterialLibrary.js`

The renderer packs 56 layers into albedo, normal and ORM texture arrays.
47 layers use embedded maps, including weathered plaster, timber,
asphalt, sand, the character uniform, street props and all five loadouts. Shaders
generate the remaining surfaces. Material uploads and shader compilation
overlap during startup.

Authored meshes keep their UVs. Selected repeating surfaces use stochastic
tiling. The shader adds dust, edge wear and road markings, while the static
contact map darkens the ground around buildings and props.

### Characters — `src/game`

The skinned helmet, armour, canvas pack, canteen and weapon share one draw
per character. Distant characters use a lighter pack mesh and omit the
canteen and weapon light.
Screen size selects a detail level, including when using a scope. The
same two-joint weights drive direct lighting, shadows and motion vectors.
The rig plants feet on terrain, keeps both hands on the rifle during
movement and moves the support hand to the magazine during reloads.
The shoulders and hips settle after turns while the aimed weapon stays
aligned. Both detail levels use fitted carbine and magazine meshes.

### Physics — `src/physics`

- **SAH BVH** over the merged static world, built once at load.
- **Swept-capsule character controller** with step-up, ground snapping, slope
  limits, and a depenetration pass.
- **Sequential-impulse rigid bodies** for shell casings and dropped magazines.
- **Position-based ragdolls** that blend out of the animated pose on death.

### AI — `src/ai`

A walkability grid is baked by testing the agent's actual standing volume
against the BVH at every cell, then reduced to its largest connected region so
nobody spawns on an island. A\* over that grid, string-pulled and resampled into
short legs the steering can react to.

Agents run a state machine over patrol, advance, flank, engage, suppress, seek
cover, reload and investigate, driven by vision cones with an awareness ramp,
sound propagation from gunfire, and a cover map scored for firing positions.
Street agents stagger their vision checks at 20 Hz. Movement still runs at
120 Hz, with visible poses interpolated between ticks. Reinforcements retry
when they cannot find a concealed spawn away from the living player.

### Audio — `src/audio/AudioEngine.js`

Gunshots are a noise burst through a resonant body filter with a mechanical
transient, tails convolved against a synthesised impulse response whose length
tracks how enclosed the shooter is. Impacts are per-material. Footsteps, cloth,
handling, and UI are all synthesised. Everything is positioned with
`PannerNode` and occlusion-tested against the BVH.

### Weapons — `src/weapons`

`Arsenal.js` defines magazine capacity, fire rate, recoil, spread, range and
handling for each weapon. The shotgun traces nine pellets per shell. The
start screen renders its previews from the same geometry used in play.

All five loadouts use imported 3D receivers. The SMG is a compact
conversion of the carbine with a shorter fore-end and collapsed stock.
Moving parts include the magazine, bolt, charging handle and shotgun
pump. The pump and support hand share a stroke after recoil. Optics,
hands and some fittings are built in the game. See the [asset list](src/assets/README.md)
for model sources, texture packing and licence details.

The red dot is genuinely collimated. The shader measures the angle between the
eye ray through each fragment and the sight's optical axis, so the dot sits
where the gun points regardless of where your eye is behind the glass, and
drifts across the window exactly like the real thing.

The weapon is lit by its own rig: the sun keeps a floor on it and a soft fill
comes from over the player's shoulder, both scaled by the sky so they track the
scene. This is a deliberate cheat. A dark receiver carried through a shaded
alley is physically almost black against a sunlit street, which is correct and
completely unreadable, and no player's eye does that with an object 40cm from
their face.

## Testing

`tests/` covers four areas, all against the production build:

- **smoke** — boot, menu, world bake, match lifecycle, a non-blank frame.
- **gameplay** — movement, collision, gunplay, damage, kills, killfeed,
  ragdolls, respawn, AI acquisition and pathfinding, audio and offline
  integrity.
- **visual** — exposure range, sky colour, shadow presence, TAA convergence,
  viewmodel framing, sight alignment. Property assertions, not golden images:
  a temporally accumulated procedural renderer will never match byte for byte.
- **performance** — frame pacing under combat load, quality presets scaling the
  work they configure, dynamic resolution recovering the budget, and GPU
  resources staying flat through a long fight.

Frames are read back inside the render loop rather than by screenshotting the
canvas — the game does not pay for `preserveDrawingBuffer`, so a 2D copy of the
canvas comes back black.

`window.__harness` (`src/core/Harness.js`) is the seam the suite drives: it
injects input, teleports and aims the player, snapshots state, and profiles
frames. It is installed at boot and referenced by nothing in the game itself.

## Performance

The default Native preset (level 3) targets 60 FPS. It renders one
sample per physical display pixel, including on high-DPI displays.
Existing settings are retained. Append `?quality=3&dynres=0` to select
fixed native rendering. Other numbered quality presets scale from the CSS viewport.

Choose **Display → Competitive** or use `?quality=competitive` to pin the
native resolution and reduce weapon sway and lens effects. Switch it off
to restore the previous quality and effects settings. See the
[gameplay and pacing report](SMOOTHNESS.md) for performance traces,
the measured shadow tradeoff and online testing.

Dynamic resolution is opt-in. It uses median and 85th percentile frame
times to adjust shadows, clouds, AO and internal scale, with a minimum
scale of 55% per axis. HUD layout stays in CSS pixels.

`npm run profile` writes fixed and adaptive combat samples to
`test-results/performance.json`. The Retina checks use a 1440×900 viewport
at 2× density and verify the drawing buffer and scene dimensions every
frame. They cover 300 combat frames and a separate 1,800-frame run with
camera turns and three jumps to nearby fights.

Run `npm run profile -- -g Retina` for ANGLE OpenGL or
`GAME_ANGLE=metal npm run profile -- -g Retina` for ANGLE Metal on macOS.
Set `GAME_REQUIRE_60FPS=1` to fail on any frame over 16.67 ms. The browser
runs uncapped by default. Set `GAME_FRAME_LIMIT=browser` to preserve the
browser's normal pacing. In a paced run, timestamp rounding can report a
60 Hz frame as 16.7 ms, so check p95, p99 and maximum alongside the strict
count. These measurements do not test display scanout.

## Layout

```
src/
  assets/     embedded meshes, surface maps, credits and loaders
  ai/         navigation grid, A*, agents, director
  audio/      procedural Web Audio engine
  combat/     ballistics, penetration, impacts, tracers
  core/       loop, input, settings, seeded RNG, springs, test harness
  fx/         particles, decals, instanced batches
  game/       game orchestration, player, characters, rig, match
  net/        private room signaling and online duel state
  physics/    BVH, character controller, rigid bodies, ragdolls
  render/     render graph, shadows, sky, shaders, grading
  ui/         HUD, menus, loading
  weapons/    weapon logic, viewmodel and animated fittings
  world/      map generator, buildings, props, materials, cloth
tests/        Playwright specs
tools/        screenshot, probe and poke utilities for development
```

`tools/shot.mjs` takes a screenshot of the dev server, optionally after running
a setup snippet in the page — `node tools/shot.mjs out.png "?auto=1" 4000 ""
tools/snippets/pose-ads.js`. `tools/poke.mjs` evaluates a snippet against a
booted game and prints the result. Both were how the visuals in this build were
iterated on.

## Licence

The game code is [MIT licensed](LICENSE). The embedded assets have separate
terms. See the [asset credits and usage notes](src/assets/README.md) for
Poly Haven and Mixamo sources.

## Contributing

Issues and pull requests welcome.

- `npm run dev` to work, `npx playwright test` before you push. The suite is
  the contract: it covers hit registration, movement, the pointer-lock
  teardown, offline integrity and a set of visual assertions about exposure and
  shadows.
- Read `HANDOFF.md` first. It records the traps this codebase has already cost
  somebody a day to find — several bugs here looked like subjective "feel"
  complaints and turned out to be measurable defects.
- `WORKBENCH.md` is the running log of the visual improvement loop, including
  which critic findings survived being checked against the pixels and which
  did not.
