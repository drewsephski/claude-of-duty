# Native Retina profiling

See the [district staging, collision sharing and frame pacing results](RIDGE.md), [upload memory, gunplay and frame pacing results](FLINT.md), [district memory, frame pacing and 1v1 recovery results](EMBER.md), [match entry and texture memory measurements](DAWN.md), [recorded route comparisons and duel timing fixes](PULSE.md), [foreground and duel measurements](FIELD.md), [10-minute M4 run and 1v1 tests](SUSTAIN.md), [memory and stall investigation](STEADY.md), [previous native results](PACING.md) and [earlier gameplay measurements](SMOOTHNESS.md).

## Reproduce

Run from the repository root with npm and the project's Playwright Chromium installed. Run one command at a time on the target machine. The tool defaults to browser pacing and selects ANGLE Metal on macOS.

```sh
npm run standalone
FRAMES=1200 REPORT=paths.json node tools/retina.mjs webgl auto webgpu msaa
FRAMES=7200 REPORT=sustained.json node tools/retina.mjs auto
FRAMES=1200 REPORT=duel.json node tools/retina.mjs online online-host
TIMERS=isolated FRAMES=300 REPORT=queries.json node tools/retina.mjs auto webgpu
node tools/native-shadows.mjs
node tools/pose-profile.mjs
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
```

Use `GAME_FILE` to compare another build of the standalone HTML. Both online modes use the invitation service and WebRTC. Keep the benchmark page in the foreground for manual tests. A browser needs access to a hardware adapter to use the optional stages.

| Mode | In-game query | Behaviour |
| --- | --- | --- |
| webgl | `?renderer=webgl` | CPU contact map and WebGL2 |
| auto (default) | No query needed | WebGL2 with a one-time WebGPU lighting bake if available |
| webgpu | `?renderer=webgpu` | Adds an external canvas copy and WGSL edge resolve to Native |
| msaa | `?msaa=4` | Requests four samples for the Native HDR target if both attachments support them |

The default has no gameplay transfer between graphics APIs. The optional presentation path retains its texture and bind group between resizes. The WebGL canvas retains input ownership and takes over if the WebGPU device fails. The 120 Hz simulation stays independent of rendering.

## M4 MacBook Air, 16 GB

Headless Playwright Chromium reported ANGLE Metal on Apple M4. The viewport was 1440 × 900 at 2×. All reported runs used **2880 × 1800 internal and output**, Native quality and dynamic resolution off. The harness checks the render dimensions and source canvas each frame. The optional presenter uses the same pixel dimensions. These are browser callback intervals. Display scanout, motion-to-photon latency, Safari and separate physical clients remain unverified.

Each solo cycle includes urban combat, rapid yaw, three explosions, particles, bursts of fire, ADS and scripted carbine/shotgun changes. The player has spawn protection to keep the scenario active. Online cycles use two independent clients strafing, firing and aiming. The host-only control keeps guest input, simulation and WebRTC live but suppresses the guest's scene draw. Only the host is measured in that row. It is a diagnostic control, not a proposed gameplay setting.

Times are milliseconds after 5.1 seconds of warmup. Lows are 1000 divided by the mean of the slowest 1% and 0.1% of intervals, rounding sample counts up. The strict 16.67 ms threshold includes ordinary 16.7 ms callback intervals due to clock precision. The 25 ms column helps distinguish much longer gaps. CPU covers simulation and render preparation through submission including any driver stalls, excluding browser work and network callbacks outside the loop.

## Final build

The final build adds duel gate occlusion, stages the equipped opponent’s skinned geometry during the countdown, and applies the same atmospheric scattering to the district and characters. Internal render size, WebGL drawing buffer and output were 2880 × 1800 in every sampled frame. Frame pacing runs used the hybrid default with timer queries off.

| Run | Frames | FPS | 1% low | 0.1% low | P50 | P95 | P99 | Worst | >16.67 | >25 | CPU mean / P95 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mixed combat | 7200 | 59.99 | 55.94 | 50.83 | 16.7 | 17.3 | 17.6 | 33.2 | 4256 | 1 | 1.60 / 3.0 |
| Duel host | 1200 | 60.00 | 56.93 | 56.50 | 16.7 | 17.2 | 17.4 | 17.7 | 715 | 0 | 1.73 / 2.6 |
| Duel guest | 1200 | 60.00 | 56.98 | 56.66 | 16.7 | 17.2 | 17.4 | 17.7 | 710 | 0 | 1.72 / 2.6 |
| Duel host control | 1200 | 59.95 | 52.56 | 38.99 | 16.7 | 17.4 | 17.7 | 33.6 | 698 | 1 | 2.25 / 3.5 |
| Rapid turns | 1440 | 60.00 | 56.67 | 56.34 | 16.7 | 17.3 | 17.6 | 17.8 | 864 | 0 | — |
| ADS | 3480 | 60.00 | 56.60 | 56.34 | 16.7 | 17.3 | 17.6 | 17.8 | 2047 | 0 | — |
| Blast effects | 1080 | 59.99 | 56.73 | 56.50 | 16.7 | 17.3 | 17.6 | 17.7 | 632 | 0 | — |
| Weapon swaps | 120 | 59.97 | 56.66 | 56.50 | 16.7 | 17.2 | 17.6 | 17.7 | 67 | 0 | — |

The last four rows are overlapping windows within mixed combat. They cover 120-frame turns, held ADS, 30 frames following each explosion and five frames around each weapon change. These intervals also include browser scheduling, so they cannot isolate the cost of one effect. The 0.1% low on a short window can be a single frame.

The first and last 600 frames averaged 16.667 and 16.667 ms. CPU P99 was 3.6 ms. The two-minute test checks short-term stability only. macOS recorded no thermal or performance warnings before or after either sustained test. Background processes and a brief code check were active during this last pass. The cause of the single 33.2 ms gap is unknown.

In the paired run the two clients finished at 1 ms round-trip latency. Host / guest draws fell from 139.3 / 147.6 to 120.6 / 126.4 per frame. Culling rejected an average of 41.2 / 37.1 cells, up from 21.6 / 15.5. The visibility pass omits geometry behind solid gates only in duel mode. A separate frozen-scene comparison of 32 street and duel views at 480 × 300 found zero RGB pixel differences against the uncached Three frustum baseline. The much faster paired result also coincided with reduced system load. It does not isolate the benefit of this change.

A 300-frame WebGPU diagnostic on this build measured the **one-time** height raster at 1.57 ms and lighting compute at 22.28 ms, excluding uploads, pipeline creation and mapping. Gameplay interop P50 / P95 was 11.53 / 12.85 ms and resolve 0.98 / 1.38 ms. The GL whole-frame query gave 11.49 / 20.19 ms and the overlap warning fired again. This does not verify a sustained sub-12 ms GPU budget.

The full serial regression run passed all 103 tests. After final adjustments, 21 focused checks passed on the rebuilt game, including the new culling comparison, device loss, query availability, visibility and lighting checks, and a live impaired-network duel.

## Earlier configuration comparison


| Run | Frames | FPS | 1% low | 0.1% low | P50 | P95 | P99 | Worst | >16.67 | >25 | CPU mean / P95 | Draws |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WebGL2 | 1200 | 60.00 | 56.44 | 56.18 | 16.7 | 17.3 | 17.6 | 17.8 | 691 | 0 | 1.36 / 2.6 | 116.5 |
| Hybrid | 1200 | 60.00 | 56.52 | 56.50 | 16.7 | 17.1 | 17.6 | 17.7 | 713 | 0 | 1.94 / 3.3 | 116.6 |
| WebGPU presentation | 1200 | 60.00 | 56.74 | 56.50 | 16.7 | 17.3 | 17.6 | 17.7 | 697 | 0 | 1.31 / 2.0 | 114.8 |
| 4× MSAA | 1200 | 46.04 | 22.76 | 10.87 | 16.7 | 33.7 | 34.2 | 117.3 | 837 | 357 | 3.08 / 4.8 | 117.3 |
| Hybrid sustained | 7200 | 59.98 | 55.11 | 46.14 | 16.7 | 17.5 | 17.7 | 33.3 | 4205 | 2 | 1.45 / 2.7 | 117.4 |
| Duel host | 1200 | 43.40 | 29.09 | 29.07 | 17.0 | 34.0 | 34.3 | 34.4 | 872 | 459 | 3.85 / 6.1 | 139.3 |
| Duel guest | 1200 | 43.40 | 29.07 | 29.07 | 17.1 | 34.2 | 34.4 | 34.4 | 876 | 459 | 3.80 / 5.7 | 147.6 |
| Duel host control | 1200 | 58.30 | 19.93 | 8.61 | 16.7 | 17.7 | 33.3 | 116.7 | 700 | 23 | 3.93 / 9.3 | 140.2 |

The earlier 7,200-frame run lasted about two minutes. The first and last 600 frames had means of 16.667 and 16.722 ms and identical 17.6 ms P95s. Both frames over 25 ms were in the last 600. `pmset -g therm` showed no recorded thermal or performance warning before or after. This is a short sustained check without temperature or frequency telemetry. The CPU target of 3 ms held at P95 in this run but failed at P99 (3.4 ms) and in the duel runs. A locked 60 FPS and 12 ms GPU budget remain unproven.

## Change checkpoints

These are single 1,200-frame passes, in development order. The street path and bot behaviour vary with simulation timing. Background load varied and the machine restarted during a separate parallel test run for unknown reasons. The following checkpoints preceded the restart. The configuration comparison and final build used serial runs afterwards. Use the counts to assess workload and treat differences between capped runs and individual spikes with caution.

| Street checkpoint | FPS | 1% / 0.1% lows | P50 / P95 / P99 | Worst | >16.67 / >25 | CPU mean / P95 | Draws |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Original bb2398f | 59.85 | 45.91 / 23.75 | 16.7 / 17.6 / 17.7 | 66.4 | 706 / 1 | 1.55 / 2.6 | 131.8 |
| Bake and transient depth | 60.00 | 56.47 / 56.34 | 16.7 / 17.6 / 17.7 | 17.8 | 680 / 0 | 1.89 / 3.3 | 129.7 |
| Weapon cache | 59.31 | 27.06 / 7.51 | 16.7 / 17.4 / 17.7 | 233.1 | 701 / 2 | 2.05 / 3.5 | 131.8 |
| Building culling | 60.00 | 56.60 / 56.50 | 16.7 / 17.3 / 17.6 | 17.7 | 727 / 0 | 2.00 / 3.2 | 116.6 |
| Directional lighting probes | 59.85 | 45.85 / 23.70 | 16.7 / 17.6 / 17.7 | 51.0 | 689 / 2 | 2.08 / 3.2 | 116.3 |

The most repeatable saving was about 15 fewer submissions per frame (11.6% from baseline). Average triangles went from 410,476 to 389,154 at the culling checkpoint. Each frame tests all corners of a static cell against an inset opaque rectangle. Open ground floors are exempt. Static caster masks are reused only while the entire shadow camera transform matches. Character shadows still update in the close cascade. No previous frame's occlusion result drives the eye view.

Weapon swaps now reuse the original buffers. The 233 ms callback gap occurred in a run with a worst measured CPU preparation time of 8.7 ms. Its cause is undetermined. The cache removes geometry rebuilding but cannot guarantee hitch-free presentation.

## GPU timing

Use `?gpuTimers=1` for asynchronous sampling or `?gpuTimers=isolated` to flush between GL subpasses during diagnostics. Both leave the normal path free of queries when omitted. The sampler checks availability and disjoint status every fifth frame and alternates full-frame and pass-level scopes. The following isolated 300-frame samples had 60 GL query sets per mode. Values are **raw median / P95 milliseconds**.

| GL scope | Hybrid | WebGPU presenter enabled |
| --- | --- | --- |
| Whole GL frame | 14.53 / 26.96 | 12.57 / 20.73 |
| Empty control | 0.00 / 0.00 | 0.00 / 0.00 |
| Geometry and shading | 13.09 / 18.22 | 10.39 / 13.15 |
| Shadow cascades | 0.71 / 1.12 | 0.54 / 0.81 |
| Volumetric clouds | 0.87 / 1.33 | 0.70 / 0.97 |
| Sky | 7.32 / 9.31 | 5.82 / 7.10 |
| Visible characters and vertex skinning | 26.67 / 39.08 | 23.36 / 33.63 |
| World transparency and particles | 7.63 / 9.63 | 6.16 / 7.56 |
| First-person weapon | 8.83 / 10.31 | 7.33 / 8.61 |
| Other post and exposure | 8.82 / 10.36 | 7.29 / 8.58 |
| Bloom | 9.14 / 10.47 | 7.36 / 8.75 |
| Final composite | 9.71 / 11.50 | 8.24 / 9.82 |

**These scopes overlap on the tested backend.** The GL medians exceed the whole-frame interval many times over even with explicit flushes. Do not sum them or interpret the character result as a standalone skinning cost. The timing mode itself can disrupt tiling. The tool marks suspicious sums with `possibleOverlap`. Character timing covers visible GL draws including vertex skinning. CPU bone evaluation is part of simulation time. These measurements preceded moving the transparent optic scope into the weapon group and separating deferred lighting for other presets.

WebGPU timestamp queries yielded 60 samples. The marker-to-resolve interval was 10.49 / 13.37 ms (P50 / P95). That includes waiting for WebGL, the external copy and queue gaps. The resolve pass itself measured 0.98 / 1.38 ms. CPU submission of the copy averaged 0.047 ms. A single 2880 × 1800 RGBA8 image contains 20.7 MB, or 1.24 GB/s of source pixels at 60 Hz before any read/write amplification. Actual traffic depends on the driver.

An earlier 300-frame uncapped combat check without the later weapon sequence reached 155.46 FPS on WebGL, 158.52 on hybrid and 109.83 with the WebGPU presenter. P95 was 11.4, 11.8 and 18.1 ms respectively. The presenter also adds a filter, so this comparison cannot isolate DMA time. There is no demonstrated reason to introduce that transfer into the default path. Four-sample MSAA was also substantially over budget. Both remain explicit experiments.

## Incremental native migration

`tools/native-shadows.mjs` runs a separate Three.js WebGPURenderer with a TSL orthographic depth material and R16F output. It compares 95 static cells using direct draws, a static bundle without frozen frustum decisions, and indexed indirect draw commands. All produced identical readback pixels at two views in the experiment. Readback happens outside the 90-frame submission sample.

An initial direct / bundled CPU median of 1.1 / 0.7 ms fell to 0.3 / 0.3 ms in a repeat. The repeat's direct, bundled and indirect P95s were 0.6, 0.6 and 1.4 ms. Indirect had a 0.4 ms median. This tests fixed indirect commands, with one buffer per mesh in the project's Three version. There is no demonstrated gain from shipping a second scene renderer for this pass. Static cells contain different merged shapes, while repeated effects already use instancing. GPU visibility, hierarchical Z and compute-generated draw counts need a native depth consumer before they can avoid crossing APIs. Half-float storage remains appropriate for depth colour. Lowering arithmetic precision for positions, projection or packed contact values was deferred pending a visual error bound and native profiling.

## Online play

The two clients negotiate 60-byte movement records on the lossy channel, retaining double precision for the echoed rewind timestamp. Reliable attacks, damage and scoring remain host-authoritative. The pose profiler on M4 Node 26.3.0 measured median per-update costs over 170 batches of 600 moving poses after 10 warmup batches. JSON averaged 277.7 bytes with a 1.195 µs encode/decode median versus 0.204 µs for the 60-byte codec. Decode, buffer insertion and two 120 Hz interpolations took 0.765 µs for JSON and 0.152 µs for binary. This excludes transport, validation, animation and browser scheduling. A worker would introduce an extra message boundary for very little CPU work.

Before the transport change, one paired run achieved 60.00 / 59.95 FPS, host / guest, with 0 / 1 gaps above 25 ms, P95 17.1 / 17.2 ms and CPU P95 2.8 / 2.8 ms. The paired run in the earlier configuration comparison had 459 long frames per side. Neither the machine load nor heat was controlled across those runs. Faster packet encoding does not establish faster gameplay. The earlier host-only control also had stalls up to 116.7 ms. Round-trip latency in these local samples was 1–6 ms at the end of the run.

The separate friends regression drops every ninth movement packet, delays the others by 45 or 90 ms and exercises real WebRTC shots, deaths, respawns, scoring and a rematch. Additional tests cover jitter, reordering, packet gaps, animation alignment, stale rounds, duplicate attacks and pellet validation. No WAN, relay or independent-device performance is implied.
