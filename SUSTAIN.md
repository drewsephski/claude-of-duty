# Native Retina endurance and 1v1 recovery

On one 16 GB M4 MacBook Air, the 10-minute solo script completed **36,000 frames with zero intervals over 25 ms**. The 1% low was 56.51 FPS and the 0.1% low was 56.31 FPS. This was hardware-accelerated headless Chromium with ANGLE Metal, browser pacing, the WebGPU lighting bake and WebGL2 presentation. Internal resolution, drawing buffer and output all stayed at 2880 × 1800 at 2× display scale. Dynamic resolution was off.

The previous [pressure-limited test](STEADY.md) stopped after 10.2 seconds. System load varied between sessions. Even the unmodified 28f2ac7 build ran smoothly in a fresh 35-second comparison here. There is no paired 10-minute baseline or physical display measurement. The latest results establish that the game can sustain this scripted workload under the observed conditions. They don't establish performance under critical memory pressure, in a foreground window or on two independent devices.

## Where memory went

| Native preset | 28f2ac7 | Updated | Reduction |
|---|---:|---:|---:|
| Estimated mipmapped material storage | 216.67 MiB | 181.58 MiB | 35.08 MiB |
| Chromium retained backing storage | 92.33 MiB | 71.91 MiB | 20.43 MiB |
| Chromium retained JS heap | 9.91 MiB | 9.84 MiB | 0.06 MiB |

The first row uses texel counts and attachment formats, including the mip chain. It excludes driver alignment, compression and temporary resources. The other two rows use Chromium's heap profiler after gameplay stopped and garbage collection ran, comparing the original and attribute-release builds. They are separate metrics. None measures total GPU or system memory.

- The 56 base layers still use 512² texels. Packing metalness with color and occlusion and roughness with normal XY reduces ordinary opaque material reads from three to two. Leaf cards retain alpha coverage. A three-layer R8 array carries steel, glove and fabric masks. The five close-up materials retain 768² color and normals and now also read 768² surface properties. No render passes or graphics options were disabled.
- The district still has 1,185,515 vertices. Once WebGL uploads immutable material attributes, their CPU copies are released. Positions, normals, indices and bounds remain available. The current context-loss path rebuilds the world. Any future in-place context restoration must regenerate those attributes before another upload.
- Impact marks previously missed ambient light in the single-target forward path. The fix also feathers scorch edges, submits double-sided quads in one pass, limits the draw range and avoids refreshing stable opacity data on every simulation tick. No particle or impact limit was lowered.

## Solo frame pacing

The script repeats a ten-second combat sequence with rapid turns, detonations, ADS, shooting and shotgun switches. It extends the match limits and protects the player to keep the scene active. Lows use 1,000 divided by the average of the slowest 1% or 0.1% of intervals, rounded up to whole samples. The strict 16.67 ms count includes ordinary 16.7 ms samples. CPU preparation includes all fixed ticks and render submission. It excludes GPU execution, browser scheduling and scanout.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| 28f2ac7 | 2100 | 60.00 | 56.63 · 56.29 | 16.70 · 17.30 · 17.60 · 17.80 | 1226 · 0 | 1.84 · 3.00 · 3.60 |
| Packed maps | 2100 | 60.00 | 56.70 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 1218 · 0 | 1.35 · 2.60 · 3.10 |
| Also release attributes | 1500 | 60.00 | 56.50 · 56.50 | 16.70 · 17.30 · 17.70 · 17.70 | 868 · 0 | 2.00 · 3.10 · 3.70 |
| Also impacts and fire control | 2099 | 59.89 | 48.05 · 25.25 | 16.70 · 17.20 · 17.60 · 83.40 | 1242 · 1 | 1.43 · 2.20 · 2.60 |
| Same build, 10 min | 36000 | 60.00 | 56.51 · 56.31 | 16.70 · 17.40 · 17.60 · 17.90 | 20891 · 0 | 1.77 · 2.80 · 3.30 |
| Final repeat | 2100 | 60.00 | 56.65 · 56.39 | 16.70 · 17.20 · 17.60 · 17.80 | 1216 · 0 | 2.06 · 3.10 · 3.50 |

The 10-minute run used the gameplay and impact build. The final repeat includes a further fix to stop marking settled pool radii dirty after ten seconds and the online timing changes. The first and final 35-second runs both covered 4,200 simulation ticks. Combat outcomes varied with bot behavior. Reported means alone do not show a speedup. Final retained backing storage was again 71.91 MiB.

The 83.4 ms interval was real. Frame 313 took 2.4 ms of CPU preparation and frame 314 took 2.0 ms. Neither recorded a shader compilation or texture upload. The independent wall clock measured 94.7 ms between finishing the earlier callback and starting the next. The five-tick catch-up limit discarded 41.7 ms of simulation work. The evidence localizes the gap outside game preparation but cannot separate compositor, GPU and OS scheduling.

Across 600 seconds, 72,000 simulation ticks completed with no discarded time. The wall clock was 599.995 seconds. The 60 consecutive blocks of 600 frames ranged from 59.994 to 60.007 FPS. The worst intervals during ADS, rapid turns and blast windows were each 17.8 ms. Weapon switches peaked at 17.7 ms. CPU preparation exceeded 3 ms on 913 frames (2.54%) and peaked at 10.4 ms. The first and last blocks both peaked at 17.7 ms.

The start and end counts were identical at 194 geometries, 23 textures and 25 programs. Of 301 macOS samples, 219 reported normal memory pressure and 82 reported warning. There were no critical samples. System-wide swap activity was 279.45 MiB in and 435.56 MiB out. These are whole-machine counters. A normal ending pressure reading cannot rule out later paging stalls.

The separate Playwright combat and camera sweep checks kept every frame native. Combat had 300 frames with a 17.7 ms maximum. The sweep had 1,800 frames with a 17.8 ms maximum. Neither had gaps over 25 ms.

## Separate timing probes

The next runs enabled CPU instrumentation and sampled WebGL timer queries for 15 seconds. Each GPU cell shows P50 and P95 in milliseconds. ANGLE reported overlapping pass intervals in all three captures. Some individual intervals even exceed the whole frame, so adding or subtracting these values would be misleading. The final whole-frame median of 13.16 ms exceeds the 12 ms target. The maps-only result did not translate into a repeatable whole-frame gain. The storage reduction and better close-up material detail justify the layout change independently.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| 28f2ac7 | 900 | 60.00 | 56.43 · 56.18 | 16.70 · 17.60 · 17.70 · 17.80 | 506 · 0 | 2.15 · 3.40 · 4.00 |
| Packed maps | 899 | 59.93 | 51.58 · 29.94 | 16.70 · 17.30 · 17.60 · 33.40 | 533 · 1 | 1.95 · 3.20 · 3.80 |
| Final | 900 | 60.00 | 56.46 · 56.18 | 16.70 · 17.50 · 17.70 · 17.80 | 521 · 0 | 2.09 · 3.30 · 3.80 |

| Query | 28f2ac7 | Packed maps | Final |
|---|---|---|---|
| clouds | 0.86 · 1.77 | 0.75 · 1.45 | 0.93 · 1.68 |
| shadows | 0.79 · 1.65 | 0.77 · 1.62 | 0.95 · 1.85 |
| weapon | 1.08 · 1.92 | 0.91 · 1.73 | 1.17 · 2.15 |
| geometry | 12.19 · 19.91 | 8.78 · 15.67 | 12.70 · 18.24 |
| characters | 13.32 · 39.82 | 12.38 · 45.13 | 12.17 · 38.94 |
| sky | 6.98 · 10.39 | 6.37 · 8.40 | 7.71 · 10.68 |
| transparency | 7.27 · 10.44 | 6.61 · 9.53 | 8.23 · 10.71 |
| post | 4.89 · 8.57 | 4.27 · 8.39 | 5.46 · 10.60 |
| bloom | 8.01 · 10.85 | 6.86 · 9.91 | 8.56 · 10.98 |
| composite | 8.49 · 11.94 | 6.80 · 10.73 | 9.70 · 12.05 |
| whole | 13.06 · 23.13 | 12.69 · 23.14 | 13.16 · 23.55 |

In the last instrumented capture, CPU means included 0.73 ms for draw submission, 0.30 ms for physics, 0.29 ms for shadows, 0.24 ms for scene preparation, 0.21 ms for animation, 0.09 ms for HUD and 0.08 ms for AI. The endurance test ran without timer queries.

## Gunplay and 1v1

Changing fire mode cancels unfinished bursts, including their sprint lock. A burst commits only when its first shot can fire. The shotgun and sniper rifle accept one tap up to about 83 ms before the end of their cycle. Pressing earlier still expires. Held automatic fire, maximum shot rates, connected mouse ADS and keyboard alternatives are unchanged. In the endurance script the median and P95 from synthetic press to render submission were 2.2 and 4.9 ms. Those figures exclude physical input and display latency.

Three controlled replays used the earlier and updated implementations with identical inputs.

| Case | 28f2ac7 | Updated |
|---|---:|---:|
| One stable impact, indices submitted per draw | 1,536 | 6 |
| Same impact, buffer version increments over 120 ticks | 120 | 0 |
| Distinct poses in 600 callbacks alternating 16, 17 and 17 ms | 401 | 600 |
| Largest tick during a 16 m recovery around a corner | 39.1 cm | 15.8 cm |
| Recovery restarts after authentic samples resumed | 1 | 0 |

Movement sends follow a wall-clock deadline with a fresh simulation stamp. A delayed callback cannot replay a backlog. Recovery retains validated corners and gives longer detours time to complete. An identical stationary pose can resume at its actual timestamp. Intervening unobserved times and synthetic travel remain ineligible for rewind. The host still resolves damage and scores. Attacks still use the reliable channel.

### Same-machine WebRTC

A 20 ms trial added 3 ms jitter and 1% loss over 12 seconds. A 150 ms trial added 15 ms jitter and 5% loss over 18 seconds. The 50 ms trial injected asymmetric delay, 5 ms jitter and 2% movement loss over 12 seconds. Rows marked “only” keep both simulations running with only one viewport rendering. The 100 ms comparison used both viewports for 18 seconds, 12 ms jitter, 3% movement loss, an 800 ms interruption to guest movement and a 350 ms guest render pause. The game timer could keep servicing movement. The loss model can reorder movement packets. External signaling connected the two local peers directly.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| 20 ms host | 720 | 60.00 | 56.50 · 56.50 | 16.70 · 17.50 · 17.70 · 17.70 | 406 · 0 | 1.63 · 2.50 · 3.20 |
| 20 ms guest | 720 | 60.00 | 56.50 · 56.50 | 16.70 · 17.50 · 17.70 · 17.70 | 411 · 0 | 1.53 · 2.20 · 2.70 |
| 50 ms only host | 720 | 60.01 | 56.66 · 56.50 | 16.70 · 17.20 · 17.60 · 17.70 | 421 · 0 | 1.86 · 2.80 · 3.80 |
| 50 ms only guest | 720 | 60.00 | 56.54 · 56.18 | 16.70 · 17.30 · 17.60 · 17.80 | 426 · 0 | 1.39 · 2.20 · 2.60 |
| 50 ms host | 720 | 60.00 | 56.78 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 421 · 0 | 1.73 · 2.50 · 3.30 |
| 50 ms guest | 720 | 60.00 | 56.62 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 417 · 0 | 1.64 · 2.40 · 3.00 |
| 100 ms previous host | 1080 | 60.00 | 56.79 · 56.50 | 16.70 · 17.10 · 17.50 · 17.70 | 661 · 0 | 1.45 · 2.30 · 2.90 |
| 100 ms previous guest | 1058 | 58.72 | 19.09 · 4.79 | 16.70 · 17.10 · 17.60 · 400.10 | 641 · 1 | 1.36 · 2.00 · 2.70 |
| 100 ms updated host | 1080 | 60.00 | 56.50 · 56.50 | 16.70 · 17.30 · 17.70 · 17.70 | 642 · 0 | 1.53 · 2.20 · 2.70 |
| 100 ms updated guest | 1058 | 58.72 | 19.05 · 4.78 | 16.70 · 17.40 · 17.70 · 400.30 | 625 · 1 | 1.43 · 2.10 · 2.50 |
| 100 ms final host | 1080 | 60.00 | 56.67 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 604 · 0 | 1.54 · 2.50 · 3.10 |
| 100 ms final guest | 1058 | 58.72 | 19.08 · 4.79 | 16.70 · 17.30 · 17.60 · 400.00 | 609 · 1 | 1.43 · 2.30 · 2.70 |
| 150 ms initial host | 1080 | 60.00 | 56.70 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 622 · 0 | 1.59 · 2.30 · 2.70 |
| 150 ms initial guest | 1080 | 60.00 | 56.76 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 612 · 0 | 1.47 · 2.20 · 2.50 |
| 150 ms diagnostic host | 1080 | 60.00 | 56.70 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 630 · 0 | 1.62 · 2.40 · 2.90 |
| 150 ms diagnostic guest | 1080 | 60.00 | 56.61 · 56.50 | 16.70 · 17.30 · 17.60 · 17.70 | 632 · 0 | 1.42 · 2.10 · 2.40 |
| 150 ms fixed host | 1080 | 60.00 | 56.76 · 56.50 | 16.70 · 17.20 · 17.60 · 17.70 | 640 · 0 | 1.60 · 2.20 · 2.80 |
| 150 ms fixed guest | 1080 | 60.00 | 56.70 · 56.50 | 16.70 · 17.20 · 17.60 · 17.70 | 634 · 0 | 1.53 · 2.10 · 2.60 |
| 150 ms repeat host | 1080 | 60.00 | 56.09 · 53.48 | 16.70 · 17.20 · 17.60 · 19.60 | 619 · 0 | 1.59 · 2.20 · 2.60 |
| 150 ms repeat guest | 1080 | 60.00 | 56.21 · 53.62 | 16.70 · 17.20 · 17.60 · 19.60 | 614 · 0 | 1.53 · 2.20 · 2.50 |

| Scenario | Send · accept Hz | Motion P50 · P95 ms | Held samples | Hits | Mean confirm ms |
|---|---|---|---|---|---|
| 20 ms host | 45.1 · 44.3 | 40.9 · 43.3 | 11 of 1073 | 5 of 13 | 0.5 |
| 20 ms guest | 45.1 · 44.5 | 39.3 · 42.4 | 12 of 1078 | 5 of 13 | 25.7 |
| 50 ms only host | 45.1 · 40.8 | 68.1 · 73.1 | 15 of 1065 | 5 of 13 | 0.7 |
| 50 ms only guest | 45.0 · 43.9 | 55.5 · 57.5 | 8 of 1072 | 5 of 13 | 54.3 |
| 50 ms host | 45.0 · 40.6 | 68.1 · 76.1 | 13 of 1061 | 5 of 13 | 0.7 |
| 50 ms guest | 45.0 · 43.9 | 56.1 · 58.2 | 9 of 1072 | 5 of 13 | 54.4 |
| 100 ms previous host | 50.0 · 36.6 | 123.7 · 252.5 | 46 of 1765 | 9 of 26 | 0.4 |
| 100 ms previous guest | 49.7 · 33.7 | 103.4 · 109.9 | 24 of 1786 | 5 of 13 | 108.9 |
| 100 ms updated host | 50.0 · 36.7 | 124.8 · 248.1 | 43 of 1761 | 9 of 26 | 0.4 |
| 100 ms updated guest | 49.7 · 33.7 | 104.0 · 112.7 | 23 of 1788 | 5 of 13 | 107.2 |
| 100 ms final host | 50.0 · 28.7 | 121.3 · 280.0 | 50 of 1382 | 10 of 26 | 0.4 |
| 100 ms final guest | 39.6 · 33.6 | 104.9 · 112.9 | 19 of 1780 | 5 of 13 | 107.9 |
| 150 ms initial host | 60.0 · 25.7 | 167.1 · 178.6 | 28 of 1362 | 10 of 26 | 0.5 |
| 150 ms initial guest | 40.0 · 40.2 | 128.4 · 136.6 | 14 of 2138 | 0 of 13 | — |
| 150 ms diagnostic host | 60.0 · 25.5 | 166.9 · 179.8 | 30 of 1364 | 10 of 26 | 0.5 |
| 150 ms diagnostic guest | 40.0 · 40.3 | 128.3 · 137.3 | 15 of 2140 | 0 of 13 | — |
| 150 ms fixed host | 50.0 · 25.2 | 169.9 · 185.1 | 31 of 1360 | 10 of 26 | 0.5 |
| 150 ms fixed guest | 39.9 · 33.7 | 128.5 · 137.7 | 23 of 1778 | 5 of 13 | 158.1 |
| 150 ms repeat host | 50.0 · 25.5 | 165.5 · 174.8 | 23 of 1354 | 10 of 26 | 0.4 |
| 150 ms repeat guest | 39.9 · 33.3 | 127.6 · 138.7 | 23 of 1778 | 5 of 13 | 156.7 |

Send and accept rates include deaths and respawns. Motion latency matches rendered poses to original sender stamps with at most 100 ms between them. It excludes unmatchable gaps. Held samples count simulation ticks at the newest available pose. Hits are match counters, not an independent accuracy test. Host confirmation is local.

The 20 ms, 50 ms and first two 100 ms sessions reached 1–1 and successfully rematched. The updated 100 ms guest serviced 20 timer callbacks, completed 2,160 ticks and lost no simulation time. Its intentionally delayed 400.3 ms frame remains in the results. The host marked 16 attacks against stale targets in the previous and updated 100 ms runs. No measured correction distance was recorded in these short lane exchanges, so the moving corner case was checked separately. In the paired test, host motion P95 decreased by 4.4 ms while guest P95 rose by 2.8 ms. This single pair does not show a general latency gain. Real WAN routes, TURN and independent computers remain unverified.

### Rewind under asymmetric latency

The initial 150 ms trial failed the two-sided scoring check. The guest scored **0 of 13** hits twice. A new diagnostic records the age of the guest's cited host frame as each reliable round reaches the host. The median was 236.0 ms and P95 was 253.1 ms. Both the 210 ms receipt check and 200 ms history cap could reject the entire exchange. The old 150 ms synthetic test omitted the interval between presentation and firing, and used less jitter.

The final build uses one measured round trip plus at most 100 ms of presentation and interpolation allowance, with a hard cap of 250 ms. Links at or below 100 ms RTT retain the previous history allowance. Stale shooter checks are unchanged. Interpolation needs adjacent samples from the correct life. This gives a high-latency guest up to 50 ms more rewind, so the host can receive a later hit after moving behind cover. The host still traces against the world and rejects future, missing and excessively old poses.

The two 150 ms repeats both ended 2–1 from the host's perspective and 1–2 from the guest's. They successfully rematched. The guest registered **5 of 13** hits in each, with mean hit confirmation of 158.1 and 156.7 ms. Requested rewind P95 remained 252.9 and 250.6 ms. Some shots still exceeded the cap. The final 100 ms outage trial also ended 2–1 with a successful rematch. Both sides completed 2,160 ticks without discarding time. The guest recorded a 400.0 ms interval during the injected stall. Host motion P95 rose to 280.0 ms, so long holds during interruptions remain visible. All solo measurements predate this networking-only change.

## Reproduction

Use the standalone build on the M4 with Playwright Chromium installed. Run sequentially. The default macOS backend is ANGLE Metal. Set `GAME_FILE` to a saved standalone HTML file for comparisons. `PAGING=1` stops a run on critical system memory pressure.

```sh
npm run standalone
DURATION=35 PAGING=1 STALLS=1 HEAP=1 REPORT=repeat.json node tools/retina.mjs auto
DURATION=600 PAGING=1 STALLS=1 REPORT=endurance.json node tools/retina.mjs auto
DURATION=15 PAGING=1 TIMERS=1 PROFILE=1 STALLS=1 REPORT=queries.json node tools/retina.mjs auto
DURATION=12 RTT=20 JITTER=3 LOSS=1 REMATCH=1 PAGING=1 REPORT=lower.json node tools/retina.mjs online
DURATION=12 RTT=50 JITTER=5 LOSS=2 REMATCH=1 PAGING=1 REPORT=duel.json node tools/retina.mjs online-host online-guest online
DURATION=18 RTT=100 JITTER=12 LOSS=3 OUTAGE=800 STALL=350 REMATCH=1 PAGING=1 REPORT=stress.json node tools/retina.mjs online
DURATION=18 RTT=150 JITTER=15 LOSS=5 REMATCH=1 PAGING=1 REPORT=upper.json node tools/retina.mjs online
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
```
