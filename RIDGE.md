# Native Retina frame pacing and memory

[Profiling guide](RETINA.md) · [Previous measurements](FLINT.md)

Baseline `9affe21`. Production standalone game, Playwright headless Chromium, ANGLE Metal on a 16 GB M4 MacBook Air on AC with Low Power Mode off. WebGPU baked the lighting and WebGL2 presented the frames. Quality 3, 120 Hz simulation, dynamic resolution off. Internal scene, drawing buffer and output each measured **2880 × 1800**. GPU workloads ran sequentially. Browser callback timing cannot verify physical display delivery.

## Memory and startup

| Measurement | Baseline | Updated |
| --- | ---: | ---: |
| District staging, Node heap plus ArrayBuffers at built checkpoint | 178,931,692 B | 93,141,755 B |
| Same staging data after garbage collection | 156,843,662 B | 64,893,380 B |
| District tint and wear payload | 9,484,120 B | 4,742,060 B |
| Additional collision storage for Duel | 5,438,244 B | 16,400 B |
| Additional collision storage for Towers | 5,498,084 B | 64,240 B |
| Browser post-GC backing storage after street replay | 32,866,330 B | 32,852,681 B |
| Browser post-GC JS heap after street replay | 10,397,836 B | 10,372,704 B |

- Node 26.3.0 staging rows are medians of three alternating fresh processes per build. Both used the same GC checkpoints with an event loop turn between collections. The diagnostic deliberately retains source batches, cells and the street tree. The **87.7 MiB** difference is in the loading data kept alive at that checkpoint. In the running game those inputs go out of scope. Browser street retention changed little. The upload row counts attribute bytes once per shared buffer. These measurements cover different lifetimes and should not be added.
- Position and index pages now join the existing 4,096-vertex surface pages. Contact baking reads the final float positions. Compared with double precision builder inputs, 24 of 4,816,896 contact bytes changed by one unit. The 159 cells and 1,185,515 vertices have the same attribute and index digest before and after paging, with the new finish encoding in both builds. Terrain collision has a separate regression above 65,535 vertices.
- District tints measured 0.025 to 1.6. Four bytes per vertex encode RGB in steps of 1/128 and wear in steps of 1/255. White stays exact. Future district tints beyond 255/128 would clip. Weapon and character vertex formats are unchanged.
- Duel and Towers now append 168 and 1,224 triangles to shared storage. Each has an independent spatial index over its own range. Queries check the unmodified street index and the active layer. Keeping both modes cached saves **10.35 MiB** on this seed. Three fresh browser runs per build measured median first `world.setMode` time falling from 103.6 to 20.3 ms for Duel and 72.4 to 2.9 ms for Towers, in that order, with the sharing change isolated. A later run with paging took 35.3 and 5.1 ms. Across five mode selections, 40,000 rays matched hit distances rounded to 0.00001 m and hit surfaces.
- Staging all colour and foliage depth bindings moved 76 vertex array creations off the replay path. The updated run recorded zero creations in the seven GL resource classes tracked by `STALLS=1`. Ready times on the adjacent prewarm comparison were 3.21 and 2.68 s. The following baseline took 2.65 s. Startup varies with load.

## Combat replay

Each playback uses the same 1,080 submissions, 2,160 simulation ticks, 41 shots, two weapon changes and five explosions. All state hashes matched. The replay fixes the simulation steps per callback. Use the live runs below for real-time pacing. The table is chronological. CPU includes all simulation steps and render preparation. GPU uses asynchronous, rotating queries. Swap figures are system-wide MiB in/out during sampling. Memory pressure was elevated throughout much of this session.

| Build | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 ms | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline A | 1080 | 59.94 | 52.53/39.6 | 16.7/17.4/17.6/32.8 | 601/1 | 1.3/2.7/28.7 | 8.18/14.52 | 2 / 9.92 / 134.44 |
| Shared collision | 1080 | 59.73 | 40.07/23.81 | 16.7/17.6/17.7/50.1 | 590/4 | 1.7/3.4/52.9 | 9.0/15.31 | 2 / 302.78 / 1224.75 |
| + compact finish | 1080 | 59.95 | 52.31/39.22 | 16.7/17.5/17.7/33.2 | 607/1 | 1.4/2.6/31.3 | 9.27/14.88 | 2 / 10.19 / 0.0 |
| + paged positions and indices | 1080 | 59.24 | 26.35/16.89 | 16.7/17.6/17.7/67.6 | 569/10 | 3.3/6.4/52.9 | 9.06/15.67 | 2 / 457.67 / 225.62 |
| + glazing and gameplay A | 1080 | 59.84 | 45.08/23.61 | 16.7/17.5/17.7/67 | 588/1 | 3/4.8/67.3 | 9.49/15.07 | 2 / 326.64 / 387.38 |
| + glazing and gameplay B | 1080 | 59.78 | 42.32/19.88 | 16.7/17.5/17.7/67.3 | 582/2 | 2.6/4.8/69.4 | 9.39/14.76 | 2 / 439.09 / 646.06 |
| + all district bindings | 1080 | 59.84 | 45.03/23.53 | 16.7/17.5/17.7/50.8 | 583/2 | 2.3/4.2/47.1 | 9.63/16.42 | 2 / 328.27 / 474.44 |
| Baseline B | 1080 | 59.84 | 45.21/23.67 | 16.7/17.5/17.6/66.8 | 580/1 | 2.3/4.3/63.2 | 8.9/16.7 | 2 / 292.92 / 439.94 |

The opening replay frame repeatedly drew 367,610 triangles. Even after removing four first-use vertex array creations on that frame it took 47.1 ms of CPU time, including 27 ms in simulation. No single GPU allocation explains the delay. The last two runs had equal average FPS. CPU P95 exceeded 3 ms and GPU P95 exceeded 12 ms in both. The improved memory and binding counts are repeatable engineering benefits. The data do not establish a general FPS gain.

### GPU P50 / P95 in ms

| Pass | Baseline B | Updated |
| --- | ---: | ---: |
| Whole frame | 8.90 / 16.70 | 9.63 / 16.42 |
| Geometry | 8.86 / 12.11 | 8.85 / 11.71 |
| Shadows | 0.80 / 1.63 | 0.88 / 1.51 |
| Clouds | 0.71 / 1.22 | 0.83 / 1.42 |
| Sky | 4.89 / 6.84 | 4.92 / 6.56 |
| Characters | 4.95 / 8.06 | 4.94 / 7.05 |
| Weapon | 0.93 / 1.90 | 1.00 / 1.69 |
| Transparency | 5.18 / 6.88 | 5.22 / 6.96 |
| Bloom | 5.43 / 7.21 | 5.42 / 7.07 |
| Composite | 6.14 / 8.22 | 6.04 / 8.09 |

ANGLE flagged overlapping pass readings. They include scheduling and cannot be summed. The empty control measured zero. The updated replay's CPU P95s included AI 0.3 ms, animation 0.5 ms, physics 0.8 ms, HUD 0.3 ms, scene setup 0.8 ms and draw submission 1.5 ms. These percentiles can occur on different frames.

## Gameplay and image checks

- Window glass skips the two facade map reads. Blinds fade toward their mean before individual slats become subpixel. Dust near the sill uses the existing film sample. Frozen market renders with reset exposure and no actors showed normalized RGB RMSE of 0.000715 for packing alone and 0.001286 with the glass changes. These are single-view comparisons.
- The recoil pattern now settles progressively after a pause of 125 to 320 ms. Held-fire cadence and shot spread are unchanged. Horizontal weapon motion follows the camera's stance, movement, ADS and weapon multipliers.
- The host only opens a shotgun volley for subsequent pellets after the first trace passes validation. Late movement or newly available history cannot revive a rejected trigger. Congested movement sends drop the sample. A closing movement stream can fall back to a healthy ordered channel. ICE recovery requests a new pose. Reliable attacks, life checks and host damage authority remain intact.
- The two-profile browser regression exercised unreliable movement, kills, respawns, a rematch, real movement-channel closure, continued updates in both directions, pause and disconnect.

## Live traversal

These routes use the real accumulator and 120 Hz simulation. They differ in AI encounters and duration. Averages and interval counts refer to browser callbacks. A 16.7 ms timestamp can fall just above 16.67 ms with normal refresh jitter. The >25 ms column is a better indicator of pronounced stalls. The harness cannot count physical display drops. GPU queries were off to avoid perturbing these runs.

| Build | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 ms | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline A, 60 s | 3599 | 59.92 | 50.08/26.09 | 16.7/17.4/17.6/100.2 | 2015/1 | 1.2/1.8/34.8 | — | 2 / 189.77 / 0.0 |
| Before binding warmup, 60 s | 3598 | 59.97 | 53.83/39.14 | 16.7/17.6/17.7/33.8 | 1924/2 | 2.8/4.8/21.5 | — | 2 / 1900.27 / 2407.88 |
| Baseline B, 60 s | 3599 | 59.99 | 52.62/45.66 | 16.7/18.4/18.6/31.5 | 1906/1 | 2.4/4/10.9 | — | 2 / 45.72 / 0.0 |
| Updated, 120 s | 7194 | 59.89 | 45.89/21.28 | 16.7/18.3/18.6/101.5 | 3830/5 | 2.5/4.2/13.1 | — | 2 / 80.73 / 0.0 |

All 7,194 updated frames were native resolution. The route included 32 turns, 19 shots, 16 weapon changes, 32 explosions and 2,175 frames in ADS. The live baseline B created 137 vertex arrays during play. The updated run created none. Its post-GC backing storage measured 32,852,607 bytes.

All five intervals over 25 ms had a gap of 27 to 98 ms before the callback and about 3 to 8 ms of game CPU time on that callback. The 101.5 ms peak followed a 98 ms gap. The simulation discarded 125 ms of backlog in total. This narrows the investigation to scheduling, presentation and system contention. The counters cannot distinguish those causes. The first and last 600 frames averaged 16.665 and 16.664 ms, with P95 of 18.4 and 18.2 ms. macOS reported no thermal warning before or after the series. Two minutes does not establish thermal equilibrium or sustained 60 FPS.

## Online checks

Direct WebRTC between two browser profiles on the same Mac. Only the guest rendered the 3D scene. The host continued simulation and validation. This does not establish independent-device, internet or relay performance.

The 25-second range harness drives both carbines in a clear lane and keeps the target alive. It injects 80 ms RTT with a 35/65 split, 9 ms jitter, 3% movement loss, a four-packet burst, an 800 ms outage and a deliberate 120 ms guest stall. The second pair ran back to back. The first pair was separated by implementation work. Pressure and concurrent work varied considerably.

| Build | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 ms | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline A | 1497 | 59.6 | 35.09/12.05 | 16.7/17.5/17.7/116.7 | 847/4 | 1.9/4.7/17.5 | — | 2 / 32.72 / 428.06 |
| Before binding warmup | 1336 | 50.93 | 10.24/5.46 | 16.7/33.7/66.7/200 | 781/150 | 5.4/24.1/153.8 | — | 2 / 479.94 / 695.69 |
| Baseline B | 1367 | 51.98 | 8.94/5.0 | 16.7/33.4/66.9/233.3 | 790/127 | 5.8/21.4/168.9 | — | 2 / 18.83 / 106.88 |
| Updated | 1340 | 49.24 | 6.67/3.24 | 16.7/33.7/83.4/366.1 | 791/151 | 5.7/22.6/332.7 | — | 2 / 23.14 / 0.0 |

| Guest attacks | Triggered | Host traces / damage / confirmations | Confirmation P50 / P95 ms | Discarded simulation time |
| --- | ---: | ---: | ---: | ---: |
| Baseline A | 259 | 259 / 259 / 259 | 88.5 / 97.3 | 108 ms |
| Before binding warmup | 243 | 150 / 150 / 150 | 111.4 / 202.8 | 1,233 ms |
| Baseline B | 251 | 194 / 194 / 194 | 116.8 / 176.8 | 1,292 ms |
| Updated | 248 | 144 / 144 / 144 | 115.8 / 180.2 | 2,208 ms |

The updated stress run performed worse. The host rejected 101 guest attacks for stale target times, two for invalid origins and one for a stale shooter. Every accepted trace had a corresponding damage event and confirmation. The worst guest frame included a simulation cost of about 266 ms. Movement processing P95 was 0.1 ms, but interpolation P95 reached 116.2 ms and the injected reliable send timer P95 reached 127.1 ms. The results show sustained contention and delayed processing. They do not isolate a cause. Rewind checks remain strict.

### Standard duel

Twenty seconds per build with profiling on, movement, firing, ADS, strafing and respawns. No synthetic delay, loss, outage or blocking. Updated ran first.

| Build | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 ms | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Updated guest | 1189 | 59.2 | 25.69/15.09 | 16.7/18.4/18.7/81.9 | 607/11 | 4.2/11.5/60.6 | — | 1 / 1.31 / 0.0 |
| Baseline guest | 1185 | 58.91 | 21.77/10.0 | 16.7/17.5/32.9/116.7 | 640/13 | 4.5/15.3/105.2 | — | 1 / 167.14 / 0.0 |

Both runs scored 2–2 with nine guest traces, nine damage events and nine confirmations. Guest confirmation P50 / P95 was 7.8 / 15.3 ms in the update and 8.3 / 25.2 ms in the baseline. The sample is too small to establish a latency improvement. Rejections in both runs were for dead targets. Neither the standard nor the stressed pairing met the frame-time target.

## Verification

All 181 Playwright tests passed in a single production run. JS type checking, syntax checks, whitespace checks and the standalone build passed. There is no lint script. Vite reported the existing chunk-size advisory.

Run serially in the project root. A new recording will produce a different route. To compare builds set `GAME_FILE` to each saved standalone file with the same replay.

```sh
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1 --reporter=list
npm run standalone
node --expose-gc tools/district-memory.mjs
D=test-results/ridge-local
mkdir -p "$D"
PAGING=1 STALLS=1 HEAP=1 RECORD=$D/route DURATION=18 REPORT=$D/record.json node tools/retina.mjs auto
PAGING=1 STALLS=1 HEAP=1 REPLAY=$D/route PROFILE=1 TIMERS=isolated REPORT=$D/replay.json node tools/retina.mjs auto
PAGING=1 STALLS=1 HEAP=1 TRAVERSE=1 DURATION=120 REPORT=$D/live.json node tools/retina.mjs auto
PAGING=1 STALLS=1 DURATION=25 RANGE=1 RTT=80 LOSS=3 SPLIT=.35 JITTER=9 BURST=4 OUTAGE=800 BLOCK=120 REPORT=$D/stress.json node tools/retina.mjs online-guest
PAGING=1 STALLS=1 PROFILE=1 DURATION=20 REPORT=$D/duel.json node tools/retina.mjs online-guest
```
