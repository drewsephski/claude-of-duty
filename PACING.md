# Native Retina frame pacing and duel recovery

This follows [the previous gameplay tests](SMOOTHNESS.md). The comparison build was saved from `3d283d9`. The new build uses the existing WebGL2 renderer and WebGPU lighting bake. Full-canvas WebGPU presentation remains opt-in. The game still steps at 120 Hz.

## Conditions

The runs used hardware-accelerated headless Chromium on a 16 GB M4 MacBook Air with ANGLE Metal. The viewport was 1440 × 900 CSS pixels at DPR 2. The harness checked the internal scene, drawing buffer and output at **2880 × 1800** with scale 1 on every measured frame. Dynamic resolution was off. Each run started after a 5.1-second warmup. The gameplay script cycles through firing, ADS, turns, explosions and shotgun swaps every 600 frames. The longer solo run increases the score limit to keep playing.

These are browser animation callback intervals. They cannot establish physical display delivery, mouse-to-photon latency or thermal equilibrium. GPU workloads ran sequentially except for the two peers within each duel. Other applications were active and system load varied. The combat simulation advances in real time, so different frame rates change what is visible at a given frame index. Use the intermediate runs to check for regressions. They cannot isolate small differences between builds.

## Changes and tradeoffs

- Grouping distant scenery into larger cells reduced the opening duel view from 40 perimeter draws to 9. The same view sent 64,947 perimeter triangles instead of 58,341. The full solo runs averaged about 115 draws before and 96 after. Resident geometry entries fell from 280 to 194. Both builds used 23 textures and 25 programs throughout those short captures.
- The native renderer now draws the weapon first, using the nearest eighth of the depth range. Street geometry, sky and smoke can fail the depth test behind it. The optic uses the same range as the weapon. A single depth clear suffices, at the cost of some depth precision. The renderer resets the range before post-processing. The deferred path retains its own depth handling.
- Burnishing and glove dye are calculated when materials load and filtered through the existing mip chain. Bark weathering is baked alongside the original texture. Weapon highlights respond to the local light probe. These changes target appearance and stability during movement.
- Collision queries check each triangle's existing bounds before using a contact slot. Capsule and ragdoll queries reuse callbacks and box queries include their contact margin. Eight alternating Node trials of 30,000 capsule steps over tiled ground and cover reduced total candidates from 232,800 to 154,200 with the same position checksum. Median elapsed time was approximately 750 ms before and 592 ms after. The full browser physics section did not show a corresponding speedup.
- Buffered shots preserve the pre-click part of a flick through a second simulation tick. Firing consumes it after the last pellet, and presenting a new view clears the offset. The gun still applies recoil after resolving the ray.
- A simulated 800 ms outage at 8 m/s followed by continuous 60 Hz movement used one path rebuild instead of 18. Time to return below 100 ms of playback lag fell from 1.79 s to 1.25 s. Peak yaw change fell from 1.15 to 0.029 radians per tick. Faster recovery increased the largest position step from 0.136 m to 0.156 m. This does not extend host rewind, modify scoring or change reliable attack delivery.

Lows use the reciprocal of the mean of the slowest 1% and 0.1% of frame intervals. Browser timestamps often round a 60 Hz interval to 16.7 ms. The strict 16.67 ms count therefore includes ordinary refreshes. CPU times include fixed substeps and frame preparation through render submission.

## Native combat

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Baseline 1 | 1200 | 56.52 | 29.24 · 29.15 | 16.70 · 32.70 · 33.80 · 34.30 | 693 · 74 | 5.52 · 8.40 · 10.90 |
| Skyline cells | 1200 | 57.37 | 28.79 · 28.17 | 16.70 · 18.70 · 33.50 · 35.60 | 672 · 55 | 5.36 · 8.80 · 11.60 |
| Filtered materials 1 | 1200 | 54.67 | 20.46 · 13.32 | 16.70 · 33.30 · 34.20 · 83.40 | 700 · 106 | 4.96 · 7.70 · 10.90 |
| Shared depth | 1200 | 58.34 | 28.31 · 23.75 | 16.70 · 17.70 · 33.40 · 49.90 | 655 · 33 | 5.23 · 7.90 · 10.90 |
| Filtered materials 2 | 1200 | 56.43 | 28.06 · 23.53 | 16.70 · 32.70 · 34.10 · 50.40 | 686 · 75 | 5.33 · 8.30 · 10.40 |
| Baseline 2 | 1200 | 57.37 | 27.78 · 23.45 | 16.70 · 18.70 · 33.80 · 49.90 | 646 · 54 | 5.85 · 9.30 · 11.70 |
| Final | 1200 | 57.28 | 21.97 · 11.81 | 16.70 · 18.70 · 33.80 · 85.10 | 649 · 49 | 5.35 · 7.90 · 9.90 |
| Final sustained | 5400 | 42.69 | 1.66 · 0.31 | 16.70 · 32.20 · 50.40 · 3765.80 | 3005 · 337 | 7.91 · 8.60 · 20.10 |
| Final repeat | 3600 | 59.05 | 29.49 · 28.31 | 16.70 · 18.60 · 33.00 · 35.40 | 1938 · 58 | 4.33 · 6.50 · 8.60 |
| Baseline repeat | 3600 | 56.19 | 27.52 · 21.48 | 16.70 · 32.50 · 34.40 · 65.40 | 2001 · 241 | 5.35 · 8.60 · 11.50 |

### Sustained run by action

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| First 600 | 600 | 52.78 | 6.51 · 2.50 | 16.70 · 31.70 · 48.00 · 400.00 | 344 · 38 | 6.16 · 10.60 · 13.30 |
| Last 600 | 600 | 41.24 | 1.76 · 0.37 | 16.70 · 33.60 · 101.10 · 2667.50 | 339 · 52 | 10.18 · 16.60 · 41.10 |
| ads | 2610 | 41.96 | 1.66 · 0.28 | 16.70 · 32.70 · 66.60 · 3765.80 | 1452 · 177 | — |
| turn | 1080 | 46.19 | 2.13 · 0.54 | 16.70 · 18.70 · 34.80 · 1934.80 | 586 · 36 | — |
| blast | 810 | 42.84 | 1.86 · 0.35 | 16.70 · 32.40 · 49.20 · 2851.90 | 453 · 50 | — |
| swap | 90 | 53.36 | 19.31 · 19.31 | 16.70 · 34.10 · 51.80 · 51.80 | 52 · 9 | — |

The action windows overlap. The swap windows cover five frames per change.

## Separate instrumented runs

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Before | 600 | 56.16 | 29.47 · 29.07 | 16.70 · 33.00 · 33.60 · 34.40 | 341 · 41 | 6.17 · 9.10 · 11.10 |
| After | 600 | 59.01 | 29.82 · 28.74 | 16.70 · 18.50 · 32.50 · 34.80 | 311 · 10 | 5.63 · 8.60 · 12.70 |

| Run | GPU P50 · P95 ms | Chrome DroppedFrame events | Minor GC count · max ms | Display draw and swap P95 ms | JS heap MiB | Late shader sources |
|---|---|---|---|---|---|---|
| Before | 16.60 · 41.48 | 51 | 8 · 5.37 | 1.09 | 196.7 → 193.0 | 0 |
| After | 12.98 · 31.68 | 16 | 7 · 5.46 | 1.22 | 189.2 → 204.9 | 0 |

| CPU section | Before mean ms | After mean ms |
|---|---|---|
| game | 0.207 | 0.198 |
| player | 0.057 | 0.066 |
| ai | 0.226 | 0.212 |
| animation | 0.668 | 0.578 |
| physics | 0.802 | 0.877 |
| combat | 0.135 | 0.125 |
| hud | 0.201 | 0.204 |
| scene | 0.662 | 0.717 |
| shadows | 0.877 | 0.718 |
| draw | 2.327 | 1.922 |

The ANGLE queries for adjacent passes overlap. Only the whole-frame query is shown. Trace collection and query boundaries can change pacing. Chrome trace events and animation callback intervals count different things. JS heap excludes native and GPU allocations.

## Local WebRTC

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Baseline host | 420 | 23.31 | 1.33 · 0.29 | 33.40 · 50.70 · 67.10 · 3450.10 | 404 · 372 | 7.19 · 13.10 · 21.00 |
| Baseline guest | 420 | 23.36 | 1.32 · 0.29 | 33.40 · 50.70 · 67.80 · 3433.30 | 394 · 371 | 7.21 · 12.20 · 24.80 |
| Updated host | 420 | 28.70 | 5.97 · 2.39 | 33.30 · 50.60 · 68.60 · 417.70 | 389 · 350 | 7.07 · 12.30 · 25.40 |
| Updated guest | 420 | 28.64 | 5.09 · 1.77 | 33.30 · 51.00 · 67.70 · 565.60 | 390 · 335 | 6.72 · 11.20 · 20.90 |

Both clients rendered the game on the same GPU, with direct ICE and separate browser profiles. The updated snapshots reported 4 and 3 ms round trip, 7.8 and 11.3 ms jitter and no estimated packet loss. These are local endpoints. The baseline's worst pauses occurred on both clients, so the difference in averages cannot be attributed to interpolation. Simulated outages exercise playback separately from the live connection.

## Results and limits

The 3,600-frame repeats used identical scripts, with the updated build first. It delivered 59.05 FPS and 58 intervals over 25 ms, compared with 56.19 FPS and 241 on the saved build. The multi-second pauses did not recur. System-wide paging differed substantially. From the first to the seventh ten-second sample after launch, macOS recorded 30,756 page writes to swap during the updated run and 306,192 during the baseline. The game submitted fewer draws, but the full difference in pacing cannot be isolated from that change in system load.

The 1,200-frame final run recorded fewer long intervals than either baseline but the slowest frames got worse. Even the median GPU query exceeded 12 ms and average CPU preparation exceeded 3 ms. At 5,400 frames the game advanced approximately 96 seconds in 126.5 seconds of measured wall time. The worst frame interval and the maximum CPU preparation time both reached 3.77 s. A separate 600-frame block contained a 1.38 s interval with a CPU maximum of 12.4 ms. The CPU preparation metric alone cannot explain every stall.

The machine was under substantial memory pressure. Swap usage was about 11.1 GiB shortly after the sustained capture and exceeded 12 GiB during the paired browser tests. The browser's coarse JS heap estimate was 342 MB at both ends of the sustained run. Swap is system-wide and does not establish which process caused any specific stall. macOS reported no thermal warning. A controlled thermal soak, visible display measurements and independent-device networking remain unverified.

## Reproduction

Run each command separately from the repository root. For the baseline, save a standalone build of `3d283d9` and set `GAME_FILE` to its location. Earlier stages combined the skyline change, then the material masks and buffered input, then shared depth. The final build also includes the physics, bark and reflection changes. The movement simulation uses synthetic packets in `tests/netplay.spec.js`.

```sh
npm run standalone
FRAMES=1200 REPORT=short.json node tools/retina.mjs auto
TIMERS=1 PROFILE=1 TRACE=1 FRAMES=600 REPORT=trace.json node tools/retina.mjs auto
FRAMES=5400 REPORT=sustained.json node tools/retina.mjs auto
FRAMES=3600 REPORT=repeat.json node tools/retina.mjs auto
FRAMES=420 REPORT=duel.json node tools/retina.mjs online
```

## Regression coverage

The first 56 checks covered input, visual output, native depth, WebGL fallback, WebGPU presentation, shadows, networking and gameplay. A subsequent 18-test selection exercised the physics changes, including another live duel. Seventeen passed immediately. One new seam test expected the feet to remain 8 mm above the floor and assumed under 5 mm of lateral correction. Both the old and new controller snapped to floor height with 5.47 mm of correction over 6 m of travel. The test now checks the ground plane and bounds correction by the existing 8 mm collision skin. Both contact tests passed on rerun. In all, 73 distinct checks passed across these runs. The entire suite was not rerun.

The standalone build, TypeScript checkJs, JavaScript syntax and Git whitespace checks passed. There is no lint script. The existing Vite size warning remains for the bundled game.
