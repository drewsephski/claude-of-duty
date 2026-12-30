# Native frame pacing, memory and friend duels

This follows [the 7dac546 measurements](PACING.md). All new GPU results are headless Chromium using ANGLE Metal on the same 16 GB M4 MacBook Air. Each run uses a 1440 × 900 CSS viewport at 2×, with 2880 × 1800 internal, drawing buffer and output, dynamic resolution off, WebGPU lighting bake and WebGL2 presentation. Browser pacing stays enabled. Runs were sequential. Other Mac applications and OS tasks were active. Display scanout, physical mouse latency and independent machines were unavailable.

## Retained memory

Separate captures stopped the game loop and used Chromium's heap collector **after** loading the same 1,185,515-vertex district. The measured heap and external backing storage exclude many native allocations. Neither number measures total GPU memory or system swap.

| Build | JS heap MiB | Backing storage MiB | Retained builders | Geometries | Textures |
|---|---:|---:|---:|---:|---:|
| 7dac546 | 162.94 | 111.46 | 32 | 194 | 23 |
| Release builders | 8.39 | 111.46 | 0 | 194 | 23 |
| Also compact static attributes | 8.45 | 92.33 | 0 | 194 | 23 |

The world kept the original JavaScript mesh construction arrays through its metadata after creating the renderer buffers. Dropping that reference freed 154.55 MiB of retained heap. Immutable cells now share normalized signed 16-bit normals, half-float tint and wear, and byte material indices where every value fits. Positions, tiling UVs and fractional ground layers stay full precision. Counting each backing buffer once gives 20,072,128 fewer bytes across the static attributes. The new representation covers the same cells and triangles. Packing costs some work at load time. Driver-side conversion and actual VRAM savings are unknown.

## Frame measurements

Lows are 1,000 divided by the mean of the slowest 1% or 0.1% of intervals, rounding sample counts up. Raw browser intervals include hitches. Many healthy samples round to 16.7 ms and cross the strict 16.67 ms counter. CPU preparation includes every simulation step, any online timer work and render submission. It excludes GPU execution, browser work outside the callback and scanout.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| 7dac546 | 1200 | 50.28 | 28.31 · 23.92 | 16.70 · 33.40 · 33.90 · 49.20 | 796 · 231 | 2.77 · 4.20 · 5.60 |
| Release builders | 1200 | 42.01 | 23.08 · 19.82 | 17.10 · 33.80 · 34.30 · 50.90 | 887 · 507 | 3.14 · 4.80 · 5.90 |
| Also pack vertices | 1200 | 45.06 | 24.62 · 20.10 | 17.00 · 33.90 · 34.30 · 50.00 | 827 · 393 | 3.44 · 5.20 · 6.60 |
| Gameplay, lighting and timing changes | 1200 | 59.75 | 40.86 · 17.15 | 16.70 · 17.60 · 17.70 · 66.70 | 674 · 2 | 2.60 · 4.20 · 5.10 |
| Trace and GPU probes | 420 | 59.99 | 56.63 · 56.50 | 16.70 · 17.40 · 17.60 · 17.70 | 239 · 0 | 3.00 · 4.80 · 6.80 |

The first four rows used the original 1,200-frame script. The last row is a shorter diagnostic. The release-only test overlapped a build near the end. The workload depends on rendering speed in this older script. The intermediate regressions and later recovery are real measurements under different system loads. The memory reductions are reproducible. The FPS difference cannot be attributed to them.

The next three runs used the same 2,400 fixed ticks in alternating build order. The fourth added two-channel normals and the final networking changes. The last row is an incomplete endurance attempt.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| Packed A | 1200 | 60.00 | 56.50 · 56.50 | 16.70 · 17.50 · 17.70 · 17.70 | 678 · 0 | 2.49 · 3.70 · 4.90 |
| 7dac546 | 1200 | 60.00 | 56.47 · 56.34 | 16.70 · 17.50 · 17.70 · 17.80 | 676 · 0 | 1.73 · 3.20 · 4.70 |
| Packed B | 1200 | 60.00 | 56.47 · 56.34 | 16.70 · 17.40 · 17.70 · 17.80 | 687 · 0 | 1.64 · 2.80 · 4.10 |
| RG8 normals | 1174 | 54.27 | 5.67 · 2.22 | 16.70 · 17.50 · 66.60 · 583.40 | 664 · 19 | 2.13 · 2.00 · 11.30 |
| RG8 pressure stop | 606 | 59.41 | 31.98 · 15.08 | 16.70 · 17.60 · 17.70 · 66.30 | 324 · 4 | 3.60 · 6.00 · 15.20 |

Even the original build held 60 FPS for 20 seconds in this comparison. Both new short runs passed the frame-time thresholds. The later two trials missed them. The 600-second script stopped after 10.2 seconds because the macOS memory pressure level rose from warning to critical. It remained critical on subsequent idle checks. Swap use reached 13,022 MiB. There was no thermal warning. A sustained result is still unverified.

## Where the stalls occurred

- The 66.7 ms gap in the first gameplay run included 63.2 ms before the callback. That frame needed 3.9 ms of CPU preparation.
- The worst 583.4 ms interval with RG8 followed a frame that took 536.3 ms inside preparation. Other spikes occurred outside preparation. For example, a 116.6 ms interval included 111.7 ms before the callback. None of the eight peak frames had texture uploads. The machine swapped in 146 MiB and out 568 MiB in the 1.93-second sample containing the worst interval. These are system totals. They support a pressure diagnosis but cannot identify which process blocked or establish that packing caused the regression.
- The interrupted endurance attempt had 1,425 MiB of swap-ins and 1,761 MiB of swap-outs. Its match clock advanced 10.20 seconds over 10.20 wall seconds. Physics dropped 25 ms. The earlier RG8 run advanced 21.633 seconds of match time in 21.633 seconds, skipping 1.633 seconds of physics. Only the clock advances across skipped steps. Physics cannot replay actions never observed during suspension.
- The separate 420-frame browser trace had no intervals above 25 ms. Five minor collections totaled 8.57 ms, with a maximum of 2.92 ms. It offers no direct explanation of the earlier multi-second stalls. Mean CPU times in ms were 0.97 draw, 0.40 shadow submission, 0.46 physics, 0.35 animation, 0.02 pose interpolation, 0.11 HUD, 0.12 AI and 0.06 combat. The opt-in profiler adds overhead.
- Asynchronous GPU whole-frame median and P95 were 14.10 and 23.18 ms before RG8. ANGLE reported overlapping subpass intervals. Median readings in ms were geometry 11.18, characters 9.20, sky 6.91, clouds 0.99, shadows 1.03, weapon 1.24, transparency 7.69, post 3.89, bloom 7.85 and composite 8.10. These cannot be added or used to rank individual GPU costs. The 12 ms GPU goal is open. No new full-resolution surface or WebGPU copy was added.
- The 56-layer 512² world normal map now stores XY in RG8 with a complete mip chain. A framebuffer attachment query returned 8/8/0/0 bits. The nominal payload drops from 74.67 to 37.33 MiB. The shader reconstructs the outward Z component, so mip-filtered normals can differ slightly. Close-up weapon and suit maps retain all channels. This trades a square root for less traffic. Compressed static block formats would require changing the live render-to-array bake. The native path still uses one full-size HDR scene target, smaller bloom and metering targets, cached shadow masks and live near shadows. A second static shadow atlas would increase residency.
- Sidewalk seams now filter by screen footprint. Lower walls reuse baked contact occlusion for darkening and material response. Visual checks covered street lighting, sky, shadows, temporal stability, the weapon and ADS.

## Gunplay and 1v1

Pulling the mouse against recoil now consumes the corresponding return, including at the pitch limit. Late look and the click-relative aim ray are preserved. In the frame-driven gameplay sample, median injected press to first shot was 15.3 ms across six firing presses. Median press to end of render submission was 17.5 ms across nine presses. The simulation-driven RG8 run injected input inside the tick and measured 0.1 and 3.2 ms respectively. Injection timing differs, so these do not measure an improvement in physical latency.

The drill stages a clear lane every six simulated seconds, alternates the attacker and tracks the opponent through real input, raycasts, host damage, deaths and respawns. It exercises strafing, leaning, ADS, reload, sprint, slide input and jump. Longer runs also throw grenades. The firing windows continue after a kill. Hit fractions include overfire. These are scripted exchanges with reset anchors, not unscripted matches. Weapon changes are exercised in solo. The duel keeps the selected loadout fixed.

The first six rows below share a 50 ms artificial RTT split 35/65, 5 ms jitter and 2% movement loss. Host-only and guest-only disable the second viewport's draw while keeping both simulations and WebRTC active. The last two rows used a separate 18-second script with 100 ms RTT, 12 ms jitter, 3% loss, an 800 ms movement outage and a 350 ms guest animation callback interruption.

| Build and run | Frames | FPS | 1% · 0.1% low | P50 · P95 · P99 · worst ms | >16.67 · >25 ms | CPU mean · P95 · P99 ms |
|---|---|---|---|---|---|---|
| 7dac546 dual host | 648 | 48.18 | 4.07 · 1.18 | 16.70 · 33.40 · 34.20 · 850.30 | 399 · 70 | 3.08 · 6.20 · 13.80 |
| 7dac546 dual guest | 647 | 51.55 | 8.55 · 2.72 | 16.70 · 33.30 · 34.10 · 367.30 | 404 · 71 | 2.65 · 5.70 · 9.90 |
| Host only | 720 | 60.00 | 56.62 · 56.18 | 16.70 · 17.30 · 17.60 · 17.80 | 421 · 0 | 2.37 · 3.40 · 4.50 |
| Guest only | 713 | 59.01 | 23.94 · 7.45 | 16.70 · 17.60 · 17.80 · 134.20 | 401 · 6 | 3.28 · 5.50 · 7.30 |
| Both, host | 465 | 38.33 | 6.00 · 2.60 | 16.90 · 50.00 · 67.20 · 384.00 | 335 · 184 | 4.89 · 10.40 · 20.10 |
| Both, guest | 465 | 38.54 | 6.24 · 2.49 | 17.10 · 50.00 · 67.50 · 400.90 | 339 · 179 | 4.29 · 7.40 · 17.00 |
| Stress, host | 850 | 35.05 | 1.36 · 0.43 | 16.70 · 34.20 · 167.00 · 2333.50 | 556 · 169 | 7.64 · 12.20 · 41.00 |
| Stress, guest | 762 | 33.89 | 1.20 · 0.39 | 16.70 · 34.20 · 216.00 · 2533.20 | 500 · 152 | 5.77 · 10.70 · 50.70 |

| Peer | Attempted poses/s | Accepted/s | Movement P50 / P95 ms | Held / sampled ticks | Mean confirmation ms | Hits / shots |
|---|---:|---:|---:|---:|---:|---:|
| 7dac546 dual host | 48.19 | 29.88 | 88 / 156 | — | — | 5 / 13 |
| 7dac546 dual guest | 34.06 | 42.79 | 67 / 222 | — | — | 3 / 13 |
| Host only | 45.03 | 35.04 | 78 / 88 | 15 / 1061 | 0.68 | 5 / 13 |
| Guest only | 43.93 | 42.77 | 55 / 137 | 18 / 1073 | 56.12 | 5 / 13 |
| Both, host | 31.00 | 28.70 | 99 / 140 | 22 / 1068 | 2.58 | 5 / 13 |
| Both, guest | 30.43 | 30.01 | 80 / 127 | 27 / 1069 | 56.24 | 5 / 13 |
| Stress, host | 35.01 | 14.65 | 147 / 406 | 672 / 1776 | 395 | 6 / 26 |
| Stress, guest | 31.04 | 4.66 | 259 / 5024 | 1668 / 2057 | 1156 | 4 / 13 |

Rates include time dead. Movement time estimates original send to changed displayed pose on a common machine clock. It excludes unmatchable stamps and long holes. Host confirmations are local. Guest confirmations involve reliable round trips. The original dual run scored 1–0. Both revised single-render tests and the shared test scored 1–1 and rematched. The revised dual run had worse FPS and lower average packet rates than this baseline. The smaller movement P95 in that run does not establish a general speedup.

The timer can advance the same 120 Hz clock between slow animation callbacks. With an available thread, the deterministic 30 Hz render test delivered 60 distinct poses in a second and sent one latest pose after a block. A blocked main thread cannot send. Reliable attacks remain separate. Backpressure drops redundant movement. A missing movement stream prompts rate-limited reliable anchors.

The stress run failed the two-sided scoring check at 1–0 despite a successful rematch. Actual 2.3–2.5 second stalls exceeded the injected interruption. The host advanced 24.25 match seconds in 24.25 seconds and the guest advanced 22.47 in 22.48. They completed the same 2,160 physics ticks at different wall times. This also put their staged repositioning out of sync. Peak correction paths reached 0.28 m and 5.81 m. The guest observed 17 shot clock rejections. The harness does not isolate network behavior at this load.

The final fix tracks the fastest accepted delivery offset within an uninterrupted life. Queued packets can no longer make an old pose fresh or invalidate the next timely anchor just because both arrived together. A focused test replays that case. The live friend regression passed again. The failed dual stress scenario has not been repeated after that fix because macOS remained under pressure.

In the separate 8 m/s outage replay, playback returned inside 210 ms after 542 ms, down from 717 ms at 7dac546. The largest step stayed 0.1564 m. The first 40 synthetic ticks carry no authoritative stamp. A valid shot still needs fresh data, a matching life, and for guest attacks an exact or bracketed host sample inside the existing ping-dependent limit. The host rejects stale shooter positions. A deterministic linear-motion test checked 20/50/100/150 ms RTT, asymmetric delivery, reordering, 1/2/3/5% loss and an 800 ms blackout. Accepted rewinds agreed with the sampled position to within 0.01 mm in this synthetic fixture. These checks cannot establish real-device hit accuracy.

## Reproduction and checks

Run GPU workloads one at a time. Keep optional tracing and heap collection out of acceptance trials. On macOS, PAGING records system counters and interrupts the sample with a nonzero exit at critical pressure. Read the stopped field before interpreting a partial report. STALLS keeps up to eight hitch windows with the three preceding and following callbacks where available. Heap deltas are approximate. GPU associations exist only for completed sampled queries. TRACE adds browser events to the windows. HEAP forces collection only after the solo loop stops.

```sh
npm run standalone
DURATION=20 PAGING=1 STALLS=1 REPORT=solo.json node tools/retina.mjs auto
FRAMES=420 PROFILE=1 STALLS=1 TRACE=1 TIMERS=1 REPORT=trace.json node tools/retina.mjs auto
FRAMES=1200 HEAP=1 REPORT=heap.json node tools/retina.mjs auto
DURATION=12 RTT=50 JITTER=5 LOSS=2 REMATCH=1 REPORT=duel.json node tools/retina.mjs online-host online-guest online
DURATION=18 RTT=100 JITTER=12 LOSS=3 OUTAGE=800 STALL=350 REMATCH=1 REPORT=stress.json node tools/retina.mjs online
DURATION=600 PAGING=1 STALLS=1 REPORT=endurance.json node tools/retina.mjs auto
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
```

The full run passed 124 checks. After the last recovery and texture changes, 42 focused checks passed, including a real two-profile friend connection, framebuffer format, visual output, registration and recovery. A subsequent isolated cadence test also passed. The standalone build, JavaScript syntax checks, TypeScript checkJs and whitespace checks passed. The repository has no configured lint script. Vite still warns about the single large asset bundle.
