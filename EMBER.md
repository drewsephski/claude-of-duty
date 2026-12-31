# Native Retina frame pacing and district memory

Baseline `e530304` · [Profiling guide](RETINA.md) · [Previous results](DAWN.md) · [Regression cases](tests/ember.spec.js)

The repeatable gain was lower memory use during district construction and after upload. The tests still showed occasional missed frames. Neither a sustained 60 FPS display rate nor a reduction in hitches under equivalent load was established.

## What changed

* District builders now encode normal, UV, layer, tint and wear data every 4,096 vertices. Contact baking still has access to positions and indices. A fractional layer in any page preserves float storage for that whole attribute. Adjacent triangles in the same cell reuse its lookup. Skinned model builders retain their full-precision path.
* The collision soup starts at 65,536 triangles. Previously, the 62,772-triangle map doubled a 60,000-slot allocation. Large BVHs release unused node storage once subdivision finishes. A candidate vertical-ray shortcut produced a different result digest over 120,000 queries and was discarded.
* The spread cone follows the capsule's stance spring. An upward jump takes the full penalty immediately. A single tick without floor contact no longer opens the cone, while a fall ramps up to the full penalty in 75 ms. The shot clock, reticle ray, intentional recoil and 120 Hz simulation are unchanged.
* Contact shading accounts for the height and clearance of the occluder at load time, using the existing street texture. Crates previously drifted up to 24 cm per axis at the top of a four-high stack. The new offsets keep the centre of each crate over the box beneath it. The model and collision box use the same transform. The seeded generator consumes the same random draws.
* When a stall leaves multiple identical, stationary poses queued, an identical real anchor now resumes playback without synthesizing a movement segment. Input timestamps cannot interpolate across the missing interval. Changed poses, active corrections and validated corner routes keep the conservative recovery path. Reliable attacks, host rewind validation and scoring are unchanged.

## Memory

The [district diagnostic](tools/district-memory.mjs) samples Node heap plus ArrayBuffers, keeping all builders, cells and collision data reachable. The built checkpoint includes transient allocations and varies with GC. The held checkpoint follows explicit GC. These figures exclude rendering, lighting, textures and browser overhead.

| Stage (MiB) | Baseline | Packed before prop adjustments | Final |
| --- | ---: | ---: | ---: |
| Built | 295–344 | 157–211 | 203 |
| Held | 238 | 150 | 150 |

Before changing crate placement, all 159 cell attribute and index buffers had the same combined SHA-256 as baseline (`b7c4d8387bb78c04c43b02815d0954a2ab3a84d71c59797efbb13c40de203f78`). The final district retains 1,185,515 vertices and 159 meshes. Its collision tree uses 39,847 node slots instead of reserving 125,544.

After stopping the game loop and collecting garbage via CDP, Chromium backing storage measured 69,501,412 bytes on baseline and 64,745,129 bytes on the final recording, a **4.54 MiB** reduction. Post-GC JS heap was 10.29 and 10.24 MB respectively. Coarse in-game heap readings varied widely. macOS paging includes all processes, including other compilation and indexing work during these runs.

## Pacing

One 16 GB M4 MacBook Air, AC power, Low Power Mode off, Playwright headless Chromium using ANGLE Metal. All scene, drawing-buffer and output dimensions were 2880 × 1800 at DPR 2. Quality 3, dynamic resolution off, default WebGPU lighting bake and WebGL2 presentation. GPU tests ran serially. The 18 s recordings advance exactly two simulation steps per submission, so their wall times can exceed 18 s. Live traversals use the normal clock.

| Run | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Max pressure / swap in / out MiB |
| --- | ---: | ---: | --- | --- | --- | --- | --- | --- |
| Baseline timers | 1080 | 58.91 | 23.45/14.8 | 16.7/17.6/33.3/67.6 | 598/14 | 3.2/5.7/54 | 8.23/13.01 | 1 / 79.31 / 0.0 |
| Baseline trace | 1080 | 59.24 | 26.11/11.96 | 16.7/17.5/17.7/116.7 | 578/7 | 3.3/5.2/77.5 | — | 1 / 10.8 / 0.0 |
| Baseline repeat | 1080 | 59.89 | 48.57/29.54 | 16.7/17.5/17.6/50 | 579/1 | 3.1/4.7/54.2 | — | 2 / 11.52 / 0.0 |
| Packed timers | 1080 | 59.84 | 45.21/23.89 | 16.7/17.5/17.7/50.4 | 582/2 | 3.3/4.9/59.1 | 8.23/13.3 | 1 / 6.38 / 0.0 |
| Packed trace | 1080 | 59.84 | 43.58/24.07 | 16.7/17.5/17.7/49.7 | 588/3 | 3.2/4.7/45.9 | — | 2 / 12.36 / 0.0 |
| Final recording | 1080 | 58.64 | 19.41/11.86 | 16.7/18.4/32.1/85.3 | 581/13 | 3.5/5.4/50.9 | 7.95/13.37 | 2 / 7.47 / 0.0 |
| Final replay | 1080 | 59.57 | 33.59/23.64 | 16.7/18.4/18.6/48.7 | 554/7 | 3.3/5.7/57.6 | — | 2 / 10.23 / 0.0 |
| Live, interim | 7197 | 59.97 | 51.22/37.75 | 16.7/18.3/18.6/48.2 | 3848/3 | 3/4.3/14.5 | — | 2 / 109.53 / 0.0 |
| Live, final | 7147 | 59.49 | 31.54/17.06 | 16.7/18.4/18.7/99.9 | 3847/49 | 2.7/3.9/16.8 | — | 1 / 121.55 / 0.0 |
| 70 s trace, final | 4200 | 60.0 | 56.43/55.49 | 16.7/17.4/17.6/18.8 | 2308/0 | 2.1/3.1/5.7 | — | 2 / 861.39 / 510.08 |
| 70 s trace, baseline | 4199 | 59.99 | 55.34/47.53 | 16.7/17.4/17.6/34.4 | 2387/1 | 1.9/3.3/18.4 | — | 2 / 43.39 / 0.0 |

The first three rows are baseline. The next two use only the memory changes. They matched the original recording across all 1,080 state hashes. The same baseline ranged from one to fourteen intervals over 25 ms, so the difference in frame rates is inconclusive. The spread change first diverged from the old state hashes at frame 960 in two trials. Those trials were excluded from matched comparisons. The final build used a fresh recording and matched it on every frame. That run covered 80.5 m, 41 shots, five blasts, two weapon switches, ADS and slides.

All fixed replays include a roughly 50 ms hitch at startup, within the first 80 ms of sampling after the harness replaces the loop and begins a match. Chromium's headless `Display::FrameDisplayed` events on the final replay measured 56.41 FPS and 61 intervals over 25 ms, compared with 59.57 FPS and seven long intervals at requestAnimationFrame. The baseline repeat recorded 58.56 FPS and 26 long display intervals. These are compositor events. Physical panel scanout and sustained thermal equilibrium remain unverified.

The interim live row preceded the crate and cell lookup changes. The final 120 s traversal covered 753 m, 24 shots, 32 blasts, 16 weapon switches and 32 turns. All 7,147 frames were native. There were 14,400 simulation ticks and 142 ms discarded by the catch-up limit. P99 was 18.6 ms over the first 600 frames and 18.7 ms over the last 600. CPU preparation exceeded 3 ms on 1,976 frames. Counts held at 198 geometries, 25 textures and 25 programs, and the coarse heap estimate was 103 MB at both endpoints.

The worst interval at 39 s coincided with a 92 ms browser long task. Most remaining slow intervals were clustered around 50–52 s. The first 30 s had no intervals over 25 ms. The captured stall windows showed no new shaders or texture uploads.

### Follow-up traces

The two 70 s traversals each simulated 8,400 steps, fired 22 shots and triggered 19 blasts. Neither discarded simulation time. The slowdown near 50 s did not recur on the final build. All 4,200 frames were native, with zero intervals over 25 ms. Chromium reported 4,198 display intervals, also with zero over 25 ms. The final trace contained 30 minor and three major garbage collections, with maximum recorded durations of 2.5 and 3.9 ms respectively. The baseline recorded one 34.4 ms game-loop interval at 47 s overlapping a minor GC, and two display intervals over 25 ms. The overlap alone does not establish causality.

In these traces the browser estimated 342 MB of heap on baseline and 123 MB on the final build. System pressure reached warning in both, with 510 MiB of system swap-out in the final run. Paging figures include trace processing. The frame samples do not. There was no macOS thermal warning after testing. The small difference in missed frames is insufficient to establish reliable improvement across runs.

All 171 regressions passed with one worker, including seven new cases. The separate 300-frame native combat and 1,800-frame native camera sweep tests both averaged 60.00 FPS with 18.7 ms worst intervals and no gaps over 25 ms.

### Isolated asynchronous WebGL queries

Reported P50 / P95 in ms. The profiler flagged possible overlap in both captures. Do not sum the pass timings. The 12 ms GPU and 3 ms CPU targets remain unmet at P95. The final recording includes a slightly different combat sequence, so these samples describe the workload without isolating individual changes.

| Query | Baseline | Final recording |
| --- | --- | --- |
| Whole frame | 8.23 / 13.01 | 7.95 / 13.37 |
| Geometry | 6.66 / 9.42 | 6.40 / 8.75 |
| Shadows | 0.76 / 1.83 | 0.59 / 1.49 |
| Clouds | 0.70 / 1.24 | 0.68 / 1.23 |
| Sky | 3.71 / 5.13 | 3.61 / 5.00 |
| Characters | 3.67 / 6.32 | 3.50 / 8.88 |
| Weapon | 0.71 / 1.50 | 0.59 / 1.33 |
| Transparency | 4.05 / 6.19 | 3.77 / 6.20 |
| Post | 2.71 / 4.15 | 2.65 / 4.20 |
| Bloom | 4.00 / 6.19 | 3.75 / 5.53 |
| Composite | 4.53 / 6.87 | 4.27 / 6.28 |

## Local WebRTC

The first two tests rendered both native clients on the same GPU for 20 s. The third capped guest rendering at 30 Hz and the last rendered only the guest at browser cadence, with host simulation and networking still running. Direct local connections used simulated asymmetric latency. No independent device, internet connection or TURN relay was measured.

| Test | Guest FPS | Guest confirmations | Guest confirmation P50 / P95 / worst ms | Incoming host rejections |
| --- | ---: | ---: | --- | --- |
| Baseline, both rendering | 38.53 | 139 / 196 | 98.8 / 228.0 / 794.1 | 57 stale |
| Recovery change, both rendering | 35.89 | 167 / 198 | 99.2 / 148.5 / 327.5 | 30 stale, 1 history |
| 150 ms RTT, 5% loss, 15 ms jitter | 29.80 | 199 / 204 | 160.1 / 174.0 / 215.5 | 5 stale |
| Final, single rendered guest, 25 s | 57.37 | 239 / 255 | 95.5 / 144.4 / 264.4 | 16 stale |

Except for the 150 ms test, the range used 80 ms RTT, 9 ms jitter, 3% loss, four-packet bursts, an 800 ms outage and a forced 120 ms guest stall. Host damage counts matched guest confirmations. The host still rejected stale shots. Guest confirmation latency improved in the paired test while drawing both clients remained expensive. Different system load and sample counts prevent attributing the whole difference to interpolation.

## Reproduce

Run the production build, then each trial separately. Use a new recording after intentional changes to combat or world geometry. Use the same tape to check changes expected to preserve simulation.

```sh
npm run standalone
node --expose-gc tools/district-memory.mjs
mkdir -p test-results/ember
D=test-results/ember
PAGING=1 STALLS=1 DURATION=18 TIMERS=isolated PROFILE=1 HEAP=1 RECORD=$D/route REPORT=$D/capture.json node tools/retina.mjs auto
PAGING=1 STALLS=1 TRACE=1 REPLAY=$D/route REPORT=$D/recheck.json node tools/retina.mjs auto
PAGING=1 STALLS=1 TRAVERSE=1 DURATION=120 HEAP=1 REPORT=$D/traverse.json node tools/retina.mjs auto
PAGING=1 STALLS=1 TRAVERSE=1 TRACE=1 DURATION=70 REPORT=$D/followup.json node tools/retina.mjs auto
PAGING=1 STALLS=1 DURATION=20 RANGE=1 RTT=80 LOSS=3 SPLIT=.35 JITTER=9 BURST=4 OUTAGE=800 BLOCK=120 REPORT=$D/both.json node tools/retina.mjs online
PAGING=1 STALLS=1 DURATION=25 RANGE=1 RTT=80 LOSS=3 SPLIT=.35 JITTER=9 BURST=4 OUTAGE=800 BLOCK=120 REPORT=$D/guest.json node tools/retina.mjs online-guest
PAGING=1 STALLS=1 DURATION=20 RANGE=1 GUEST_HZ=30 RTT=150 LOSS=5 SPLIT=.35 JITTER=15 REPORT=$D/slow.json node tools/retina.mjs online-guest
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
```
