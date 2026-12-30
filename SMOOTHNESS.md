# Native Retina gameplay verification

This extends the [renderer comparison](RETINA.md). The production renderer still uses WebGL2 for gameplay, with a WebGPU lighting bake when available. The WebGL2-only fallback and opt-in full-canvas presenter remain separate. Native uses physical display pixels. Competitive is a reversible Display switch that pins the Native preset, disables dynamic scaling, bloom and lens effects, and caps view sway. It leaves stored custom values intact.

## What changed

- Fixed-tick input now snapshots the mouse movement at the trigger edge. A later event in the same frame still rotates the camera. Even if a refresh has no physics tick, the next shot accounts for the rotation already displayed. Solo and duel rays use the displayed camera with intentional spread, then add recoil. A short press can survive up to 50 ms of remaining cooldown or a 75 ms sprint raise. Pause, death, switching and grenades clear the trigger.
- The viewmodel now consumes radians once, with bounded turn inertia at the hip, no turn input into the sway spring at full aim and a motion reset on redeployment. Markers track interpolated heads, with the same line-of-sight check. Closely aligned damage arrows refresh in place. Cloth printing uses a filtered edge and converges to a uniform dye at subpixel scale. Sky reflections on fabric respond to shelter.
- Path smoothing and lateral strafing obey corner clearance. Bots advance past reached waypoints in the current step and try a short clear sidestep before abandoning a blocked route. The existing approachable skill range and hidden spawn logic remain in effect.
- The production CPU counter starts before the 120 Hz catch-up loop. A rolling window replaces per-frame summation. Physics reuses contact candidate storage and broadphase buckets. Damage numbers and enemy labels are prepared before combat. Startup avoids applying the same graphics preset and baking the same sky twice. The canopy shadow variant warms before play.
- Page-cache suspension pauses without destroying GL resources. The next view checks device pixel ratio, including when moving between displays. A lost WebGL context stops the match and offers a manual reload. A lost optional WebGPU presenter can continue on WebGL. Loading progress is exposed to assistive technology.

## Online validation

Movement remains binary where negotiated. Reordered or implausible positions are rejected. The receiver holds the last pose during an outage. Recovery preserves queued turns and can follow a short navigation path checked against actual cover. This bounds the catch-up window, so a very long outage can still produce accelerated movement. Neither endpoint can reconstruct every missing input. An old life, unseen frame, missing sample or image older than the host history window cannot produce fallback damage. Attack stamps, pellet order and origins are checked separately from the unreliable movement stream. Reliable attacks and host scoring remain on the existing channel.

The radar shows round trip, movement jitter and estimated movement loss. Loss comes from cumulative sent and received counts, with a one-packet allowance for skew. It excludes unsent frames under backpressure. A disconnect during setup retries signaling, and the lobby offers a new room after a terminal loss. There is no silent restoration of an expired match. The installed PeerJS configuration includes regional shared TURN endpoints. Selected ICE route diagnostics expose direct versus relay when the browser supplies a pair. A dependable relay needs a managed service, short-lived credentials, and forced-relay tests across separate networks. No extra infrastructure or embedded credentials were added.

Tests cover short outages, a 450 ms interruption around a corner, out-of-order delivery, asymmetric 18 and 132 ms base delays, nine consecutive missing updates and a 600 ms outage. The live two-page WebRTC test delays guest movement by 45 or 90 ms and skips every ninth update while reliable shots continue. It also checks respawn, rematch, scoring and leaving. This is local testing on one Mac.

## Method

Use the repository's npm scripts and run the following sequentially. `GAME_FILE` selects a saved standalone build for comparisons. `SHOT` captures a CSS-sized review image **after** timing. `TRACE=detail` requests GPU service events in addition to the browser timeline. `PROFILE` wraps nested CPU functions and attributes child work separately. Run diagnostic and pacing trials separately.

```sh
export GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1
npm test -- --workers=1 --reporter=list
npm run standalone
node tools/native-shadows.mjs
FRAMES=1200 REPORT=paths.json node tools/retina.mjs auto competitive
FRAMES=1200 REPORT=duel.json node tools/retina.mjs online
PROFILE=1 TRACE=detail TIMERS=1 FRAMES=600 REPORT=trace.json node tools/retina.mjs auto
TIMERS=isolated FRAMES=360 REPORT=isolated.json node tools/retina.mjs auto
FRAMES=10800 REPORT=sustain.json node tools/retina.mjs auto
FRAMES=10800 REPORT=long-competitive.json node tools/retina.mjs competitive
```

The machine is an M4 MacBook Air with 16 GB of shared memory. The harness uses headless Chromium with ANGLE Metal, 1440 × 900 CSS pixels at 2×, browser pacing and dynamic resolution off. Each timed frame checks internal and output dimensions. The solo script repeats rapid turns, urban firefights, bursts, ADS, carbine and shotgun changes, three explosions and their particles every 600 frames. The online run renders both clients on the same GPU. CPU preparation includes all updates and rendering through submission and can include driver stalls. It excludes browser tasks outside that loop.

The lows use the mean duration of the slowest 1% and 0.1% of callbacks. Times are milliseconds. The strict 16.67 ms count includes normal clock rounding to 16.7 ms. The 25 ms column counts long callback intervals. Neither is a count of physical scanout drops. Headless Chrome cannot verify input-to-photon delay, real display delivery, Safari, independent-device multiplayer or temperature at the silicon.

## Shadow correctness

For each field of view, a CPU test turns 0.059 radians and translates 6 cm each frame for 600 frames. It projects all eight corners per cascade. Small turns could accumulate beyond the valid area of a cached map, especially when scoped. The new test checks coverage against each cached projection and refreshes just the uncovered layers in addition to the normal schedule. Near shadows still update every frame.

| Vertical FOV | Out-of-bounds slices before → after, out of 2,400 | Cascade draws before → after |
|---|---|---|
| 12° | 694 → 0 | 905 → 1,297 |
| 55° | 375 → 0 | 905 → 1,056 |
| 70° | 258 → 0 | 905 → 1,021 |

This is a shadow stability tradeoff. More layers refresh during sustained turns. The map sizes are unchanged. The separate district visibility test compares actual rendered pixels with culling enabled and disabled.

## Native WebGPU depth experiment

The isolated Three.js WebGPURenderer and TSL pass renders the same 95 static district cells at 1024 × 1024. Two views had zero differing depth pixels across direct, bundled and indirect drawing. Each mode then ran 90 moving views. The probe resolves timestamps after submission outside the CPU measurement. This makes it an isolated pass test. It cannot estimate throughput of a full pipelined game.

| Submission | CPU median · P95 ms | GPU median · P95 ms |
|---|---|---|
| Direct | 1.50 · 1.90 | 1.05 · 1.11 |
| Static bundle | 0.70 · 0.90 | 1.64 · 1.70 |
| Fixed indirect commands | 1.50 · 1.90 | 1.05 · 1.18 |

Bundles saved CPU submission time but drew the complete static set to avoid freezing the first view's visibility. GPU median increased about 56%. One indirect buffer per mesh showed no median gain over direct rendering. The backend reported shader-f16 support. The depth attachment already uses R16F. Light-space matrix arithmetic and depth comparisons remain full precision pending an accuracy and cost comparison. No experimental mode entered production. GPU-driven visibility and hierarchical depth testing would need an entirely resident consumer and a gain exceeding the depth pyramid and command-generation costs. A shadow pass that requires a transfer back to WebGL every frame would defeat that purpose.

## Checkpoints and limitations

The baseline is a saved standalone copy from immediately before this work. The startup shader hook in a 600-frame baseline caught the foliage canopy shadow program being submitted in play. It added a vertex and fragment shader and increased the program count from 24 to 25. The warmed build has 25 programs before play. No GPU target was removed based on the mere presence of a JavaScript render-target object. The profiler checks Three's existing GL framebuffer handles at the beginning and end, without creating a render target or reading pixels.

Several intermediate runs experienced heavy system load. A Codex TypeScript language server reached about 23 GB and later restarted and grew to 11 GB. It was stopped twice. The macOS swap usage at the second event exceeded 11 GB. This can dominate preparation time. No system settings were changed. Treat the loaded checkpoints as evidence of sensitivity to contention, not causal A/B estimates for individual changes. The comparisons group related changes. There is no isolated FPS attribution for the input and UI corrections.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Original quiet | 1200 | 60.00 | 56.47 · 56.34 | 16.70 · 17.40 · 17.60 · 17.80 | 715 · 0 | 1.50 · 2.80 · 3.40 |
| Original under load | 600 | 55.95 | 27.38 · 20.20 | 16.70 · 33.00 · 33.60 · 49.50 | 353 · 43 | 5.48 · 8.40 · 11.80 |
| Warmup, physics and input under load | 600 | 59.56 | 32.61 · 29.76 | 16.60 · 17.40 · 17.70 · 33.60 | 297 · 5 | 2.91 · 6.70 · 8.10 |
| Intermediate mixed workload | 1200 | 58.49 | 29.70 · 29.24 | 16.70 · 17.70 · 33.40 · 34.30 | 657 · 31 | 4.70 · 7.20 · 8.60 |

## Repeated production runs

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Saved A1 | 1200 | 59.85 | 46.07 · 29.63 | 16.70 · 17.70 · 17.70 · 34.10 | 678 · 3 | 2.58 · 3.80 · 5.40 |
| Revised B1 | 1200 | 59.31 | 29.83 · 29.11 | 16.70 · 17.70 · 32.80 · 34.40 | 676 · 14 | 2.98 · 5.70 · 7.00 |
| Revised B2 | 1200 | 57.19 | 29.45 · 29.15 | 16.70 · 18.60 · 33.70 · 34.30 | 713 · 59 | 3.28 · 7.00 · 8.50 |
| Competitive | 1200 | 60.01 | 53.43 · 53.19 | 16.70 · 18.60 · 18.70 · 18.80 | 675 · 0 | 2.54 · 3.60 · 4.10 |
| Saved A2 | 1200 | 56.39 | 26.84 · 19.63 | 16.70 · 32.30 · 33.40 · 52.00 | 693 · 75 | 3.35 · 6.40 · 8.10 |
| 1v1 host | 1200 | 33.04 | 14.83 · 8.64 | 33.30 · 35.40 · 51.20 · 148.00 | 1085 · 912 | 3.86 · 7.30 · 16.00 |
| 1v1 guest | 1200 | 32.98 | 15.02 · 7.96 | 33.30 · 48.00 · 50.70 · 182.50 | 1082 · 909 | 3.78 · 7.20 · 15.10 |
| 1v1 host only drawing | 1200 | 51.57 | 18.37 · 8.59 | 16.70 · 33.40 · 34.30 · 133.30 | 751 · 181 | 6.93 · 12.40 · 20.80 |
| Revised sustained | 10800 | 54.78 | 19.61 · 8.05 | 16.70 · 33.30 · 34.30 · 233.20 | 6343 · 919 | 4.75 · 7.10 · 8.80 |
| Competitive sustained | 10800 | 57.57 | 23.18 · 9.85 | 16.70 · 17.70 · 33.70 · 149.70 | 6040 · 397 | 4.61 · 6.90 · 9.10 |

All rows above ran with 2880 × 1800 internal, drawing buffer and output resolution on every sampled frame. Each trial ran separately. The order was A1, B1, B2, Competitive, A2, diagnostic runs, 1v1, a discarded early match end, the host control, then sustained Native and Competitive play. Each 1v1 client has its own row. The CPU column describes frame work through submission. Quoted FPS and lows refer to callbacks.

### Sustained workload by event

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| ADS | 5220 | 54.62 | 20.60 · 10.03 | 16.70 · 33.30 · 34.30 · 166.80 | 3050 · 467 | — |
| Rapid turns | 2160 | 53.98 | 13.04 · 5.45 | 16.70 · 33.30 · 49.90 · 233.20 | 1257 · 176 | — |
| Explosions | 1620 | 53.94 | 25.06 · 17.01 | 16.70 · 33.40 · 34.20 · 67.40 | 956 · 176 | — |
| Weapon switches | 180 | 57.47 | 29.54 · 29.15 | 16.70 · 17.70 · 33.40 · 34.30 | 105 · 8 | — |

### Sustained Competitive workload by event

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| ADS | 5220 | 57.11 | 21.58 · 9.02 | 16.70 · 17.70 · 34.00 · 149.70 | 2930 · 225 | — |
| Rapid turns | 2160 | 58.51 | 28.83 · 25.08 | 16.70 · 17.70 · 33.40 · 51.00 | 1199 · 54 | — |
| Explosions | 1620 | 57.34 | 20.99 · 8.05 | 16.70 · 17.70 · 33.80 · 149.70 | 914 · 62 | — |
| Weapon switches | 180 | 57.97 | 23.53 · 19.72 | 16.70 · 17.70 · 34.30 · 50.70 | 99 · 5 | — |

The event windows overlap. A switch covers its first five frames and an explosion covers 30. The em dash indicates there was no separate CPU breakdown for that event.

### Memory and resources

| Run | JS heap MB | GL textures | Geometries | Programs | Graph FBOs | Mean draws | Mean triangles |
|---|---|---|---|---|---|---|---|
| Saved A1 | 364.0 → 364.0 | 23.0 → 23.0 | 280.0 → 280.0 | 24.0 → 25.0 | 11 | 114.3 | 375977 |
| Revised B1 | 364.0 → 364.0 | 23.0 → 23.0 | 280.0 → 280.0 | 25.0 → 25.0 | 11 | 112.7 | 380144 |
| Competitive | 364.0 → 364.0 | 19.0 → 19.0 | 280.0 → 280.0 | 22.0 → 22.0 | 6 | 107.6 | 369337 |
| Host | 322.0 → 322.0 | 23.0 → 23.0 | 279.0 → 279.0 | 25.0 → 25.0 | 11 | 119.1 | 507772 |
| Guest | 364.0 → 364.0 | 23.0 → 23.0 | 279.0 → 279.0 | 25.0 → 25.0 | 11 | 125.8 | 517213 |
| Sustained | 342.0 → 342.0 | 23.0 → 23.0 | 280.0 → 280.0 | 25.0 → 25.0 | 11 | 119.4 | 408488 |
| Competitive sustained | 342.0 → 342.0 | 19.0 → 19.0 | 280.0 → 280.0 | 22.0 → 22.0 | 6 | 112.6 | 397798 |

JS heap is Chromium’s approximate performance.memory reading. GL counts come from renderer.info. Framebuffer counts cover direct render graph targets with actual GL handles. They exclude nested sky and shadow systems. These figures do not measure physical GPU bytes.

## Timing diagnostics

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Baseline traced | 360 | 60.00 | 57.14 · 56.82 | 16.70 · 16.90 · 17.40 · 17.60 | 219 · 0 | 1.58 · 2.60 · 3.30 |
| Revised traced | 600 | 60.00 | 53.43 · 53.19 | 16.70 · 18.60 · 18.70 · 18.80 | 336 · 0 | 2.36 · 3.30 · 3.70 |
| Revised GL isolated | 360 | 59.18 | 30.10 · 30.03 | 16.70 · 18.60 · 33.10 · 33.30 | 205 · 5 | 3.77 · 7.60 · 8.30 |

### CPU work per frame

| Category | Saved mean · P95 · max ms | Revised mean · P95 · max ms |
|---|---|---|
| game | 0.064 · 0.300 · 1.800 | 0.094 · 0.600 · 2.200 |
| player | 0.024 · 0.100 · 0.200 | 0.025 · 0.100 · 0.200 |
| ai | 0.049 · 0.200 · 0.700 | 0.106 · 0.300 · 1.800 |
| animation | 0.152 · 0.300 · 0.700 | 0.257 · 0.600 · 1.700 |
| physics | 0.221 · 0.500 · 0.800 | 0.328 · 0.700 · 1.000 |
| combat | 0.032 · 0.100 · 0.300 | 0.055 · 0.200 · 0.400 |
| hud | 0.092 · 0.300 · 0.500 | 0.070 · 0.200 · 0.400 |
| scene | 0.171 · 0.300 · 0.700 | 0.259 · 0.400 · 1.400 |
| shadows | 0.211 · 0.400 · 4.200 | 0.356 · 0.600 · 1.000 |
| draw | 0.562 · 1.000 · 1.400 | 0.807 · 1.200 · 1.700 |

These wrappers subtract nested sections, including player and agent movement inside their owning updates. Game is remaining fixed-tick work. Scene is remaining render preparation. Draw measures GL submission outside shadow draws. Browser timer quantization produces zeros in short sections.

| Trace event | Saved 360 frames, count · total · P95 · max ms | Revised 600 frames, count · total · P95 · max ms |
|---|---|---|
| MinorGC | 5 · 3.243 · 0.912 · 0.912 | 8 · 4.406 · 0.740 · 0.740 |
| Layout | 162 · 18.184 · 0.181 · 2.228 | 191 · 20.743 · 0.204 · 0.763 |
| Paint | 338 · 11.728 · 0.083 · 0.216 | 403 · 17.385 · 0.090 · 0.224 |
| Display::DrawAndSwap | 363 · 88.968 · 0.461 · 0.669 | 605 · 246.945 · 0.650 · 1.008 |
| Scheduler::RunTask | — | 3860 · 1473.538 · 1.013 · 7.148 |
| CommandBufferStub::OnAsyncFlush | — | 2407 · 870.521 · 0.776 · 7.134 |

Traces differ in length. The revised run requests additional GPU service categories. Events can overlap and include browser work across threads. These totals should never be added or compared as equal-length trials. Missing events are unavailable.

### GL timer queries

| Query | Saved P50 · P95 ms | Revised P50 · P95 ms | Isolated P50 · P95 ms |
|---|---|---|---|
| whole | 13.414 · 24.517 | 12.734 · 20.975 | 16.185 · 52.924 |
| control | 0.000 · 0.000 | 0.000 · 0.000 | 0.000 · 0.000 |
| clouds | 0.923 · 4.111 | 0.715 · 1.169 | 0.901 · 15.225 |
| shadows | 0.601 · 3.981 | 0.582 · 1.035 | 0.617 · 15.355 |
| geometry | 13.299 · 21.039 | 12.359 · 16.182 | 12.276 · 18.286 |
| characters | 11.096 · 41.822 | 11.523 · 32.871 | 8.981 · 44.077 |
| sky | 7.667 · 10.876 | 6.997 · 9.155 | 7.460 · 11.822 |
| transparency | 7.914 · 11.122 | 7.943 · 9.608 | 8.163 · 24.628 |
| weapon | 9.403 · 12.037 | 9.128 · 10.532 | 9.023 · 14.399 |
| post | 6.459 · 12.004 | 5.706 · 9.902 | 6.142 · 14.370 |
| bloom | 9.539 · 12.181 | 9.323 · 10.772 | 9.144 · 14.747 |
| composite | 10.612 · 13.232 | 10.141 · 11.671 | 9.989 · 15.916 |

ANGLE produced overlapping query durations. Adjacent scopes greatly exceeded the independently sampled whole-frame interval in aggregate, even with an empty control near zero. Flushing each pass made the tail worse. Chrome recorded GPU command processing and compositing, but those are service CPU times and cannot validate individual hardware pass durations. Treat these as diagnostic signals. No claim of a GPU budget under 12 ms follows from them. WebGPU game presentation was off for all pacing runs. See RETINA.md for the prior opt-in copy and resolve trials.

## Sustained sample

The first attempt reached the score limit after 138 seconds and was discarded. For the replacement, the solo benchmark raised its own target to 180 kills. The production match rules are unchanged. All 10,800 samples were taken in active gameplay with scale 1. That covered 197.2 seconds of wall time and 195.9 seconds on the simulation clock. 9,760 preparations exceeded 3 ms. macOS reported no thermal or performance warning before or after the trial. This short soak is insufficient to establish thermal equilibrium.

The same 10,800-frame test in Competitive took 187.6 seconds with 186.9 seconds of simulation and 9,885 CPU preparations above 3 ms. Both sustained tests stayed in play at native resolution throughout. Background CPU activity included macOS indexing and XProtect. These trials do not establish the effect of temperature or isolate the cost of any one process.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Native first 600 | 600 | 55.99 | 29.50 · 29.15 | 16.70 · 33.10 · 33.40 · 34.30 | 363 · 43 | 4.46 · 7.40 · 9.20 |
| Native last 600 | 600 | 58.54 | 29.69 · 29.07 | 16.70 · 17.70 · 33.30 · 34.40 | 321 · 15 | 4.64 · 6.30 · 7.60 |
| Competitive first 600 | 600 | 55.05 | 10.28 · 6.68 | 16.70 · 17.70 · 51.10 · 149.70 | 336 · 27 | 5.50 · 8.60 · 12.60 |
| Competitive last 600 | 600 | 59.41 | 30.11 · 29.24 | 16.70 · 17.70 · 17.80 · 34.20 | 332 · 6 | 4.62 · 6.40 · 7.50 |

## Interpretation

The saved build recorded 3 and 75 intervals over 25 ms. The revised default recorded 14 and 59. Trial order, background load and differences in the evolving combat scene confound a small change between builds. There is no repeatable default frame-rate win here. Competitive eliminated five bloom framebuffers and gave a clean short sample. Across 10,800 frames Competitive recorded 397 long intervals compared with 919 on Native. The saved and revised builds had different combat outcomes. Treat the improvement as an observation under variable load. Neither preset met the sustained target. The verified gains are the removal of late canopy shader submission, better cached-shadow coverage, corrected input and replay behavior, and more reliable diagnosis.

Rendering both 1v1 clients at full resolution on a single GPU was expensive. The final snapshots reported 2 ms round trip, 4.7 and 8.3 ms movement jitter, and zero estimated loss. With remote rendering suppressed in a separate control, host rate increased from 33.04 to 51.57 FPS. The control kept both simulations, HUDs, inputs and connections active. It reported a direct ICE pair with 3 ms round trip. CPU spikes remained. Neither result estimates the performance of two independent devices.

The revised diagnostic trace had no late shader submissions. CDP measured used JS heap from 224.5 to 217.4 MB over the 600-frame trace. Of the directly tracked graph targets, the active Native path used HDR, bloom, luminance and exposure buffers. Deferred geometry, temporal history, blur and AO targets had no allocated GL framebuffer in these snapshots. They remain available for other quality levels.

## Regression status

The full serial run passed 109 of 110 tests. The sole failure involved an instantaneous camera cut in the test harness and a tower shot before the next render. Synchronizing the actual camera with the scripted aim fixed that failure. The rebuilt game passed all 41 focused checks, including the tower case, and all seven final checks after adding ICE diagnostics. The reruns covered the affected areas. The entire suite did not run a second time. The standalone build, JavaScript syntax checks, git whitespace checks and TypeScript checkJs verification were run separately. There is no project lint script.
