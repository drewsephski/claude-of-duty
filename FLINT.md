# Native Retina memory and frame pacing

[Profiling guide](RETINA.md) · [Previous pass](EMBER.md) · [Regressions](tests/flint.spec.js)

Baseline `2831779`. Headless Playwright Chromium with ANGLE Metal on a 16 GB M4 MacBook Air. Quality 3, WebGPU lighting bake, WebGL2 presentation and 120 Hz simulation. Scene, drawing buffer and output were all **2880 × 1800** with dynamic resolution off. Runs used one GPU workload at a time. Measurements include other applications' contention. Physical display delivery and thermal equilibrium were not measured.

## Confirmed memory reduction

The district now releases the CPU copies of its immutable positions, normals and per-cell indices after WebGL uploads them. The WebGPU light bake finishes first. Culling uses precomputed bounds and collision uses its own triangle soup. The RGBA contact texture also drops its pixels after upload. The CPU skyline, moving objects and rig geometry remain available. The existing context-loss recovery rebuilds the scene on reload. Use `?inspectGeometry=1` for CPU winding inspection, including `tools/snippets/winding.js`.

| Retained after upload | Baseline | Upload change alone |
| --- | ---: | ---: |
| District position, normal and index array bytes | 27,063,528 | 0 |
| Contact pixel bytes | 4,816,896 | 0 |
| Chromium post-GC backing storage | 64,745,121 | 32,865,021 |

Chromium backing storage fell by **30.4 MiB**. The final two-minute run retained 32,866,259 bytes. This measurement excludes GPU storage and the rest of the browser process. Total macOS memory pressure cannot be inferred from it. The memory-only build reproduced all 1,080 baseline state hashes, and the frozen 2880 × 1800 market PNGs matched byte for byte. The final changes to surface shading were checked separately.

## Other changes

- The world root stays fixed. Dynamic child transforms update once after interpolation, then all shadow cameras and the colour pass use the same transforms. A test counts updates across rapid turns.
- Timber, fabric and pottery pick up weathering and lower-edge shading from the existing street map. The weapon finish darkens and scatters highlights in recessed metal. No new texture reads or render targets are required.
- Recoil follows stance height, matching the spread transition. A shotgun trigger builds one aim basis and samples nine equal-area rings with randomized rotation and spacing. The cone radius, damage per pellet, ammo consumption and firing clocks are unchanged.
- Every pellet uses the movement age measured at the trigger. Previously, a slow hit test could carry subsequent pellets past the freshness deadline and invalidate their shared rewind timestamp. The next trigger samples age again. Host validation, reliable delivery and life checks remain in force.
- Each movement channel owns one reusable 60-byte send buffer. The channel snapshots bytes at send time. Incoming packets and queued poses remain independent, and the wire format is unchanged.

## Frame times

The first two 18 s replays use the same 2,160 fixed simulation ticks on AC. The Mac switched to battery during the next replay. Low Power Mode was on for the subsequent traversal. That replay diverged from the old combat hashes at frame 900 after the gunplay changes, so its timings are diagnostic only. The pressure column gives the highest macOS pressure level and system-wide swap in/out in MiB, including trace processing. Level 2 is warning and 4 is critical.

| Run | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | ---: | ---: | --- | --- | --- | --- | --- | --- |
| Baseline replay | 1080 | 58.7 | 18.74/9.14 | 16.7/17.6/17.7/134 | 587/9 | 3.5/5.8/75 | 10.13/15.97 | 2 / 706.28 / 477.62 |
| Upload change | 1080 | 58.75 | 20.58/12.0 | 16.7/17.6/33.3/83.4 | 596/13 | 3.7/6.5/80.4 | 9.44/16.42 | 2 / 1336.09 / 1357.81 |
| Mixed power replay | 1080 | 53.56 | 5.54/2.39 | 16.7/17.6/66.2/461.5 | 604/28 | 3.6/8.2/451.1 | 11.06/16.56 | 4 / 2990.61 / 3908.94 |
| Baseline 70 s trace | 4168 | 59.21 | 25.25/9.37 | 16.7/17.6/17.7/166.6 | 2275/30 | 3.4/5.5/45.8 | — | 2 / 5873.92 / 6383.69 |
| Low Power 120 s | 6901 | 57.13 | 20.49/10.48 | 16.7/17.7/33.9/116.1 | 3885/284 | 4.8/7.7/54.7 | — | 2 / 496.38 / 378.0 |
| Baseline guest | 1202 | 38.88 | 4.17/2.36 | 16.7/66.7/167.4/532.5 | 770/254 | 7.2/40.1/282.6 | — | 2 / 919.84 / 509.12 |
| Low Power guest | 1058 | 36.84 | 6.29/4.44 | 17.1/66.2/116.7/266.7 | 750/369 | 9.9/42.6/149.2 | — | 2 / 385.45 / 59.88 |
| New recording | 1080 | 59.28 | 30.05/28.78 | 16.7/18.6/32/35.4 | 581/13 | 4.6/6.6/40.3 | — | 2 / 13.8 / 0.0 |
| New replay | 1080 | 59.45 | 31.58/24.3 | 16.7/18.6/18.7/48 | 588/9 | 4.4/6.7/40.9 | — | 2 / 2.41 / 0.0 |
| Battery 60 s baseline | 3540 | 58.93 | 27.47/18.48 | 16.7/18.6/32.8/66.5 | 1900/58 | 4.6/7.1/58.4 | — | 2 / 27.47 / 0.0 |
| Battery 60 s final | 3532 | 58.83 | 28.78/23.47 | 16.7/18.6/33.3/65.1 | 1877/68 | 4.7/7.2/24.7 | — | 2 / 3.34 / 0.0 |

### Same-power comparison

The two 60 s traversals ran sequentially on battery with Low Power Mode on. Neither swapped out memory. The 0.1% low improved from 18.48 to 23.47 FPS, but the new build had ten more intervals over 25 ms and averaged 0.10 FPS less. These are live traversals, so the exact fights differed. **There is no demonstrated overall frame pacing gain.** Retained Chromium backing storage was 64,744,954 versus 32,866,155 bytes. The 120 s test kept 198 geometries, 25 textures and 25 programs at both endpoints.

The new recording and replay matched across all 1,080 state hashes including 41 shots, two weapon changes and five blasts. The separate native regression samples averaged 59.00 FPS for 300 combat frames and 59.34 FPS for 1,800 camera sweep frames, with five and sixteen intervals over 25 ms respectively. The Mac reported no thermal warning at the end.

The baseline trace recorded 30 game-loop intervals over 25 ms, compared with 115 Chromium display intervals over 25 ms. It included 32 minor collections (69.7 ms maximum) and two major collections. Several stalls had no overlapping GC. The 120 s battery traversal simulated 14,400 ticks, covered 749 m, fired 27 shots, switched weapons 16 times and triggered 32 explosions. It discarded 800 ms to the catch-up cap. The CPU and GPU P95 targets and sustained display target remain unverified. No resolution or feature reductions were applied.

### Asynchronous WebGL queries

P50 / P95 in ms. The profiler flagged potential overlap in all three captures, so pass timings cannot be summed. The mixed-power run crossed critical system memory pressure and cannot establish a change in GPU speed.

| Pass | Baseline | Upload change | Mixed power |
| --- | --- | --- | --- |
| Whole | 10.13 / 15.97 | 9.44 / 16.42 | 11.06 / 16.56 |
| Geometry | 8.65 / 11.00 | 8.13 / 12.29 | 8.66 / 11.15 |
| Characters | 4.65 / 7.61 | 4.43 / 12.26 | 4.67 / 7.58 |
| Weapon | 0.86 / 1.67 | 0.86 / 2.26 | 0.91 / 1.69 |
| Shadows | 0.75 / 1.39 | 0.79 / 3.79 | 0.80 / 1.72 |
| Clouds | 0.70 / 1.28 | 0.78 / 4.57 | 0.78 / 1.49 |
| Sky | 4.93 / 6.57 | 4.76 / 6.52 | 4.96 / 6.36 |
| Transparency | 5.21 / 7.17 | 5.14 / 7.19 | 5.22 / 6.92 |
| Post | 3.71 / 6.00 | 3.47 / 5.33 | 3.55 / 5.20 |
| Bloom | 5.30 / 7.29 | 5.13 / 7.09 | 5.30 / 7.12 |
| Composite | 6.10 / 8.09 | 5.80 / 7.83 | 5.94 / 8.03 |

## Live 1v1 checks

The local stress test used two WebRTC peers on the same Mac with only the guest rendering. Each played a 25 s scripted range with 80 ms simulated RTT, asymmetric routing, 9 ms jitter, 3% loss, bursts of four lost movement packets, an 800 ms outage and a 120 ms guest stall. On the AC baseline, 75 guest confirmations had a median of 116.4 ms and P95 of 320.2 ms. On battery, 48 confirmations had a median of 149.6 ms and P95 of 266.5 ms. The host rejected 176 incoming stale-target attempts and two origins in that run. The sample mix, power settings and competing workloads differ, so these figures do not establish faster networking. Independent devices and TURN were not tested.

The private-room regression dropped and delayed movement independently of reliable shots. One run timed out polling a transient death even though the host snapshot already showed a 1–1 score and a redeployment. The test now checks the victim's persistent death count under the same deadline, followed by score synchronization, respawn and rematch checks. A separate regression exercises the packet freshness boundary between pellets. The suite passed 175 tests on its first run and the revised private-room test passed separately, including both directions of fire, a draw, rematch and disconnect.

## Reproduction

Run sequentially from the project root. For like-for-like comparisons use the same power settings, idle background applications and record system pressure. A recording from before a recoil or pellet change is suitable for checking renderer-only changes. Record a fresh tape to verify determinism after changing gunplay.

```sh
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
npm run standalone
mkdir -p test-results/flint
D=test-results/flint
PAGING=1 STALLS=1 HEAP=1 RECORD=$D/route DURATION=18 REPORT=$D/record.json node tools/retina.mjs auto
PAGING=1 STALLS=1 HEAP=1 REPLAY=$D/route REPORT=$D/repeat.json node tools/retina.mjs auto
PAGING=1 STALLS=1 HEAP=1 REPLAY=$D/route PROFILE=1 TIMERS=isolated REPORT=$D/timers.json node tools/retina.mjs auto
PAGING=1 STALLS=1 HEAP=1 TRAVERSE=1 DURATION=120 REPORT=$D/live.json node tools/retina.mjs auto
PAGING=1 STALLS=1 DURATION=25 RANGE=1 RTT=80 LOSS=3 SPLIT=.35 JITTER=9 BURST=4 OUTAGE=800 BLOCK=120 REPORT=$D/duel.json node tools/retina.mjs online-guest
```
