# Native rendering, match entry and duel recovery

[Previous measurements](PULSE.md) · [Profiling guide](RETINA.md) · [New regressions](tests/dawn.spec.js)

This pass starts at `7e91901`. All measurements below used the standalone production build on a 16 GB M4 MacBook Air, AC power, Low Power Mode off, Playwright Chromium headless, ANGLE Metal. The scene, drawing buffer and output were all **2880 × 1800**. Quality 3, dynamic resolution off, 120 Hz simulation, WebGPU lighting bake and WebGL presentation. GPU workloads ran sequentially. Neither a physical 2880 × 1800 scanout nor an independent remote device was measured.

## Frame pacing

The first eleven rows replay the same 2,160 simulation steps with two steps per submission. All 1,080 camera, shot and operator state hashes matched on each playback. The 81 m route includes four jumps, sliding, ADS, two switches, 40 shots and five explosions. This is a workload comparison. Live traversals use the real-time accumulator and can encounter different AI, routes and effects.

Values are browser animation frame intervals. CPU time includes fixed updates and render preparation/submission. The final column shows peak macOS pressure level (1 normal, 2 warning), then system-wide swap in and out in MiB. A dash means unmeasured. The strict 16.67 ms threshold includes normal quantization around a 60 Hz refresh.

| Run | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Baseline | 1080 | 60.0 | 56.53 / 56.5 | 16.7 / 17.3 / 17.6 / 17.7 | 614 / 0 | 1.7 / 2.8 / 22.8 | 9.28 / 15.19 | 1 / 4.75 / 0.0 |
| Baseline trace | 1080 | 59.89 | 48.59 / 29.63 | 16.7 / 17.3 / 17.6 / 34.2 | 636 / 2 | 1.7 / 2.8 / 44.1 | — | 1 / 0.19 / 0.0 |
| Prop array | 1080 | 59.72 | 39.74 / 17.02 | 16.7 / 17.4 / 17.7 / 99.8 | 621 / 1 | 1.4 / 2.8 / 98.3 | 9.38 / 15.71 | 1 / 11.86 / 0.0 |
| Prop array trace | 1080 | 60.0 | 56.7 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 611 / 0 | 1.7 / 2.7 / 21.5 | — | 2 / 1.22 / 0.0 |
| Preload | 1080 | 60.0 | 56.76 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 620 / 0 | 1.6 / 3.1 / 16.8 | 9.47 / 16.1 | 1 / 0.31 / 0.0 |
| Preload trace | 1080 | 60.0 | 56.64 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 581 / 0 | 1 / 1.4 / 19.2 | — | 1 / 1.08 / 0.0 |
| Sky cache | 1080 | 60.0 | 56.58 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 608 / 0 | 2.2 / 3.3 / 17.4 | 9.68 / 14.86 | 1 / 0.0 / 0.0 |
| Baked finishes | 1080 | 60.0 | 56.5 / 56.5 | 16.7 / 17.4 / 17.7 / 17.7 | 614 / 0 | 1.2 / 2.5 / 19 | 10.0 / 15.52 | 1 / 0.0 / 0.0 |
| Baked finishes trace | 1080 | 60.0 | 56.7 / 56.5 | 16.7 / 17.2 / 17.6 / 17.7 | 633 / 0 | 1.4 / 2.5 / 20.7 | — | 1 / 0.19 / 0.0 |
| Final | 1080 | 60.0 | 56.67 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 592 / 0 | 1.4 / 2.7 / 26.8 | 9.62 / 15.17 | 2 / 10.67 / 0.0 |
| Final trace | 1080 | 60.0 | 56.76 / 56.5 | 16.7 / 17.3 / 17.6 / 17.7 | 618 / 0 | 1.1 / 2.2 / 22.4 | — | 2 / 20.38 / 0.0 |
| Baseline live 90 s | 5400 | 60.0 | 56.63 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 3063 / 0 | 1.3 / 2.7 / 4.7 | — | 2 / 25.45 / 0.0 |
| Final live 150 s | 9000 | 60.0 | 56.58 / 55.73 | 16.7 / 17.4 / 17.6 / 19.7 | 5148 / 0 | 1.2 / 2.2 / 6 | — | 2 / 70.75 / 269.88 |
| Earlier outage host | 1188 | 59.4 | 30.03 / 23.89 | 16.7 / 17.5 / 17.8 / 49.7 | 656 / 11 | 2.8 / 5.7 / 47.2 | — | 2 / 12.27 / 0.0 |
| Earlier outage guest | 1188 | 59.06 | 23.24 / 10.03 | 16.7 / 17.5 / 17.7 / 116.6 | 662 / 11 | 2.5 / 5 / 32.7 | — | — |
| Final outage under load host | 1011 | 48.34 | 10.65 / 7.51 | 16.7 / 33.9 / 66.7 / 150 | 632 / 174 | 5.6 / 27.5 / 138.1 | — | 2 / 97.39 / 325.44 |
| Final outage under load guest | 1025 | 48.89 | 10.3 / 7.48 | 16.7 / 33.8 / 67.4 / 134 | 635 / 163 | 5.5 / 24.8 / 128.6 | — | — |
| Final outage repeat host | 947 | 46.85 | 17.18 / 6.69 | 16.8 / 33.8 / 34.3 / 149.5 | 628 / 251 | 4.2 / 9.2 / 54.6 | — | 2 / 567.3 / 340.39 |
| Final outage repeat guest | 947 | 46.5 | 13.63 / 6.67 | 16.8 / 33.7 / 50 / 150 | 634 / 251 | 4.0 / 9 / 71.2 | — | — |

The prop array alone retained a 99.8 ms hitch on first submission. Preloading moved team construction, actor buffer binding, contact geometry and offline sound synthesis into loading. It keeps one unregistered rig to hold shared shader programs between rounds. No new geometry, shader program or texture appeared across the final timed replay. The whole-frame GPU median rose from 9.28 to 9.62 ms. GPU P95 still exceeds the 12 ms budget. The comparison supports a memory reduction and smoother match entry. It does not establish a whole-frame GPU speedup.

**Browser presentation**. The baseline trace had two callback intervals above 25 ms and the final trace had zero. Chrome's separate `Display::FrameDisplayed` stream had four and two such intervals respectively (33.33 ms worst in both). The final trace reported 59.89 displayed FPS, 50.77 / 30.00 FPS lows and one DroppedFrame event. AnimationFrame presentation feedback still had three intervals above 25 ms, worst 67.92 ms. Draw-and-swap P95 was 0.52 → 0.35 ms. The longest minor GC was 1.21 → 1.13 ms. A sustained 60 FPS display lock remains unverified.

The final live traversal covered 987 m, 39 shots, 40 blasts and 20 weapon changes. It ran 18,000 fixed ticks with 0.0 ms discarded. Frame P99 was 17.6 ms for the first 600 frames and 17.6 ms for the last 600. A 150 s run can reveal hitches but cannot establish thermal equilibrium.

The final traversal had zero long tasks and 37 of 9,000 CPU samples above 3 ms. Geometry, texture and program counts remained 198 / 25 / 25 throughout the endpoint checks. The browser’s coarse heap reading was flat at 131 MB in the final run and 109 MB in the shorter baseline. Peak system pressure reached warning in both. System swap-out reached 269.88 MiB in the final run. The earlier 90 s baseline had no swap-out. Durations and background pressure differed, so the storage savings below do not establish lower total memory use on the Mac. macOS reported no thermal warning after the run.

## Costs and visual checks

| GPU timer | Baseline P50 / P95 ms | Final P50 / P95 ms |
| --- | --- | --- |
| Whole frame | 9.28 / 15.19 | 9.62 / 15.17 |
| Geometry | 9.37 / 12.51 | 9.76 / 12.07 |
| Shadows | 1.09 / 1.95 | 0.91 / 1.50 |
| Clouds | 1.00 / 1.83 | 0.78 / 1.26 |
| Sky | 5.18 / 6.79 | 5.23 / 6.38 |
| Characters | 5.56 / 8.04 | 5.50 / 7.26 |
| Weapon | 1.20 / 2.15 | 1.07 / 1.76 |
| Transparency | 5.46 / 7.01 | 5.60 / 6.72 |
| Post | 4.14 / 6.78 | 3.72 / 6.52 |
| Bloom | 5.70 / 7.31 | 5.84 / 7.06 |
| Composite | 6.50 / 8.14 | 6.69 / 8.06 |

The isolated WebGL timers flagged possible overlap in both runs. Never sum them or subtract the individual results to predict whole-frame savings. Final CPU section P95 in ms was 0.2 AI, 0.3 animation, 0.1 skinning, 0.4 physics, 0.1 combat, 0.2 HUD, 0.4 shadows and 1.1 draw submission.

* Thirteen props previously upsampled scans of at most 256² to 512². Two 38-layer 512² arrays and one 26-layer 256² array now replace two 51-layer arrays. The small array pairs colour and packed normal/occlusion/roughness by logical material ID. This saves 26 MiB of nominal RGBA8 storage including mipmaps. The 768² close-detail and mask arrays, foliage coverage, bark and pickup detail remain intact. Lower presets retain their layout.
* After copying the district into immutable cell buffers, the game frees decoded mesh cache entries. Post-GC backing stores dropped from 71,449,532 to 69,501,407 bytes (1.86 MiB). Used JS heap was 10,353,088 → 10,293,984 bytes. GPU storage estimates, JS memory and OS pressure describe different things. Driver residency was not measured.
* Two six-octave ridge heights now come from a 4,096 × 1 RG16F lookup (16 KiB) baked once. Surface strata, sunlight, silhouette blending and fog remain full resolution. A frozen view switching between the original formula and lookup had normalized image RMSE 0.000103, with zero difference on repeat. In two four-draw sky stress tests at two views, 192 samples per variant per run, median query times were 33.33 → 4.89 and 32.94 → 4.96 ms. These artificial repeated draws include driver scheduling effects and cannot be translated to gameplay milliseconds.
* Fabric normals and roughness are baked together. Imported weapons use local normal variation to soften sharp highlights. A single extra filtered grip sample on first-person weapon surfaces gives the polymer finer relief. Native screenshots were checked at street and receiver scale.
* Three fresh pages per build in a single browser, measuring synchronous calls only, gave median team construction 34.4 → 3.6 ms and actor staging 9.9 → 0.2 ms. The startMatch samples were 197.3 / 74.0 / 79.3 ms before and 122.9 / 6.6 / 3.2 ms after preloading and moving impulse generation offline. Audio activation still took 117.6 ms on the first page. The browser's device opens on the user gesture. Async completion and loading time are outside these measurements.
* Holding full sprint speed in a rig test and pressing fire left the receiver yaw 32.94° away from hip carry after 66.7 ms. The new values are 1.51°, 2.10° and 2.55° at 30, 60 and 120 Hz. Crouch follows stance height. The 75 ms firing gate, ray, spread, recoil and input bindings are unchanged.

## Online 1v1

The first delayed pose after spawning now follows the same validated route and bounded recovery as later interruptions. Until the route reaches a genuine sender sample its rewind time stays invalid. Velocity smoothing follows the collision-tested chord, including vertical travel. Only planted, nearly unchanged poses with small aim adjustments use a shorter interpolation delay. Moving, reloading and recovering players retain the normal jitter reserve. The 250 ms rewind cap, reliable shots and host authority are unchanged.

An additional receiver check covered 84 delayed first poses with 120–800 ms gaps, both turn directions and seven match clock offsets from 0 to 299 s. A synthetic obstruction required a right-angle path. Each accepted arrival rejected an older reordered packet and reached the real pose. The largest 120 Hz step was 14.375 cm. All 1,890 intermediate samples kept the rewind time invalid.

These 20 s direct WebRTC tests use two clients on one Mac. A controlled 3 m lane restores health for each ray. At 150 ms simulated RTT the guest is paced to 30 Hz and the host continues simulating with rendering suppressed. Jitter is 15 ms with 5% movement loss and a 35/65 delay split. Stress uses both native renderers at 80 ms RTT with 9 ms jitter, 3% loss, four-packet bursts, an 800 ms guest movement outage and a 120 ms main-thread block. All latency values are in milliseconds.

| RTT ms | Active Hz H / G | Host sees guest P50 / P95 | Live rewind P50 / P95 / P99 / max | Guest fired / traced / damage / confirmed | Confirmation P50 / P95 / P99 / max | Inbound rejection counts on host |
| --- | --- | --- | --- | --- | --- | --- |
| 150 baseline | 57.11 / 57.96 | 142.43 / 151.09 | 230.64 / 240.05 / 242.66 / 253.23 | 204 / 203 / 203 / 203 | 158.1 / 160.4 / 163.9 / 171.2 | stale-target 1 |
| 150 prior to tuning | 56.91 / 57.11 | 146.37 / 156.31 | 218.11 / 238.69 / 250.95 / 253.96 | 204 / 201 / 201 / 201 | 159 / 162.2 / 163.5 / 166.4 | stale-target 3 |
| 150 final A | 56.91 / 56.06 | 127.97 / 143.3 | 202.1 / 221.79 / 223.93 / 230.31 | 204 / 204 / 204 / 204 | 154.7 / 160.3 / 169.5 / 177.3 | — |
| 150 final B | 56.41 / 57.21 | 126.53 / 141.91 | 205.73 / 226.27 / 232.69 / 249.0 | 204 / 204 / 204 / 204 | 155.1 / 160.9 / 166.1 / 176.5 | — |
| 80 stress prior to tuning | 58.65 / 57.96 | 88.0 / 119.45 | 136.92 / 169.85 / 195.94 / 205.86 | 203 / 199 / 199 / 199 | 88.6 / 94.7 / 147.5 / 207.9 | stale-target 4 |
| 80 final under load | 43.49 / 42.1 | 129.79 / 236.49 | 190.9 / 296.09 / 325.0 / 352.94 | 194 / 120 / 120 / 120 | 95.7 / 219.8 / 252 / 300.5 | stale-target 71, origin 1, history 2 |
| 80 final repeat | 56.79 / 55.57 | 93.22 / 177.37 | 131.93 / 206.53 / 282.95 / 297.67 | 201 / 193 / 193 / 193 | 87.4 / 105.8 / 178.6 / 199.2 | stale-target 8 |

The median guest interpolation component was 39.1 ms at baseline and 24.7 / 25.0 ms in the final trials. One final request needed 249 ms of rewind. The stationary results leave little margin for a worse connection and cannot predict mobile, relay or independent-device performance. Stale or unsupported shot requests are rejected even during recovery.

**Two-client stress result**. The first final stress run fell to 48.34 / 48.89 FPS on the host and guest. The host discarded 908 ms of simulation backlog and the guest discarded 967 ms. There were 120 guest confirmations from 194 requests. The host rejected 71 as stale targets, one for origin and two for insufficient history. The eight captured host stall peaks showed zero new GPU allocations, uploads, buffer creations or shader compilations, and at most 2.6 ms of packet work. One callback gap reached 101.9 ms. System swap-out reached 325.44 MiB. Other compilers were active when checked immediately afterwards. The causes of the stalls cannot be isolated from these observations. Two native clients on a busy laptop missed the performance target.

Memory pressure returned to normal before the repeat and reached warning again during it. With the same settings, the repeat confirmed 193 of 201 guest shots. Eight stale targets were rejected. Both clients still missed the frame budget at 46.85 / 46.50 FPS. The earlier pre-tuning stress run had reached 59.40 / 59.06 FPS with no system swap-out. Both final stress runs coincided with over 300 MiB of swap-out, so the difference needs a controlled retest. No result here establishes smoother rendering for two simultaneous native viewports.

## Verification

All 164 Playwright tests passed with a single worker and online tests enabled. They cover the material layout, loading without a live audio device, sprint-to-fire alignment, stationary interpolation and corner recovery, as well as the existing visual, gameplay, resource and private-room tests. The production standalone build, JavaScript syntax checks, TypeScript check of the application entry points and Git whitespace check passed. The repository has no lint script.

## Reproduce

Run one at a time with the project's Chromium installed. Record the input file once on the baseline and keep it outside the checkout when comparing builds.

```sh
npm run standalone
DURATION=18 RECORD=/tmp/dawn-tape.json TIMERS=isolated PROFILE=1 HEAP=1 STALLS=1 PAGING=1 node tools/retina.mjs auto
REPLAY=/tmp/dawn-tape.json TIMERS=isolated PROFILE=1 HEAP=1 STALLS=1 PAGING=1 node tools/retina.mjs auto
REPLAY=/tmp/dawn-tape.json TRACE=1 STALLS=1 PAGING=1 node tools/retina.mjs auto
TRAVERSE=1 DURATION=150 STALLS=1 PAGING=1 node tools/retina.mjs auto
DURATION=20 RANGE=1 GUEST_HZ=30 RTT=150 JITTER=15 LOSS=5 SPLIT=.35 STALLS=1 PAGING=1 node tools/retina.mjs online-guest
DURATION=20 RANGE=1 RTT=80 JITTER=9 LOSS=3 SPLIT=.35 BURST=4 OUTAGE=800 BLOCK=120 STALLS=1 PAGING=1 node tools/retina.mjs online
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
```
