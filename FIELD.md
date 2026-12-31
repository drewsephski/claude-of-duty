# Foreground rendering and duel recovery

This follows [SUSTAIN.md](SUSTAIN.md) and compares against `f2c3c3c`. The renderer still uses WebGPU lighting preparation when available, WebGL2 presentation and 120 Hz fixed simulation. No quality or dynamic-resolution policy changed.

## How to repeat

Use a production standalone build and run one GPU test at a time. Use a separate report path per run. The command lines below assume macOS and Playwright Chromium with its full browser installed. The benchmarks can also use an archived standalone via `GAME_FILE`.

```sh
npm run standalone
DURATION=32 COLD=1 FOREGROUND=window TRAVERSE=1 STALLS=1 PAGING=1 REPORT=cold.json node tools/retina.mjs auto
DURATION=14 FOREGROUND=fullscreen TRAVERSE=1 TRACE=1 STALLS=1 PAGING=1 REPORT=shown.json node tools/retina.mjs auto
DURATION=30 REPORT=safari.json node tools/safari.mjs
DURATION=900 TRAVERSE=1 STALLS=1 PAGING=1 REPORT=long.json node tools/retina.mjs auto
DURATION=30 BLOCK=83 TRAVERSE=1 STALLS=1 PAGING=1 REPORT=block.json node tools/retina.mjs auto
DURATION=18 TIMERS=isolated PROFILE=1 STALLS=1 PAGING=1 REPORT=timing.json node tools/retina.mjs auto
REPORT=cost.json node tools/render-cost.mjs
node tools/recovery.mjs
DURATION=18 RTT=150 JITTER=15 LOSS=5 REMATCH=1 REPORT=exchange.json node tools/retina.mjs online
ROUNDS=3 RTT=60 SPLIT=.65 JITTER=8 LOSS=1 BURST=4 OUTAGE=800 BLOCK=83 GUEST_HZ=30 PAGING=1 REPORT=match.json node tools/retina.mjs online
```

- The default solo sequence and staged six-second exchanges are preserved. TRAVERSE drives normal player inputs along navigation paths. Solo keeps spawn protection, extends the time and score limits and triggers explosions and weapon changes. ROUNDS plays complete first-to-seven or timed duels with natural spawns and user-interface rematches. Each peer alternates flanking, pursuit and combat. No staged moves or buffer resets take place during those rounds. A round can end early on score.
- COLD skips the extra warmup after readiness. It does not flush OS caches. FOREGROUND reports focus, visibility, fullscreen status and pre-emulation dimensions. Safari uses a temporary loopback-only page with the same sampler. It needs focus and a 2× display. Neither fitting a 1440 × 900 viewport to a window nor Chrome presentation feedback verifies physical scanout.
- Long Chrome samples save an additional JSONL checkpoint every 1,800 frames. PAGING samples system-wide counters every two seconds and requests a stop on critical memory pressure. Swap activity cannot be attributed to a particular process. A discarded interval advances match clocks without unbounded physics catch-up.
- Frame times are untrimmed rAF timestamp intervals. Low FPS is 1,000 divided by the mean of the slowest ceiling 1% or 0.1% of intervals. Callback cadence uses the real start of game JS. Preparation includes all simulation ticks, the pilot and render submission. TRACE and PROFILE add overhead. BLOCK occupies the JS thread including timers. STALL delays only animation callbacks on the guest.
- The GPU comparison alternates variants across two fixed views. It uses asynchronous, disjoint-checked whole-frame timers. Omissions are diagnostic only. Removing a pass can change downstream work, overdraw, tile stores and resolves. ANGLE pass readings overlap. Do not sum them or interpret a missing pass as an isolated cost.
- SPLIT is the host-to-guest fraction of RTT. JITTER varies movement delivery and can reorder packets. LOSS is a deterministic percentage, BURST drops consecutive packets every 240 attempts, OUTAGE interrupts guest movement in milliseconds. Reliable attacks and resync anchors still travel in order. GUEST_HZ caps guest rendering without slowing the simulation clock. Actual rates depend on contention. Timestamps across peers use one machine's time origin.
- Active rate counts accepted movement sends, including injected network loss, during live play. Whole-session rate includes dead time. Network latency uses accepted arrivals with matching sender timestamps. Motion age at submission, held samples, unmatched brackets and synthetic frames are separate. Head displacement includes animation. Frame-to-shot is the age of the most recently submitted view at firing, not mouse-to-photon latency. Confirmation starts at local firing and counts the first confirmed hit per shot. Host and guest traces count pellets, so total rays need not equal trigger pulls.

## Implementation and tradeoffs

The original prop batches compiled but did not belong to the rendered world. Expiry also cleared the rigid body's slot metadata before the batch could release it. Casings, magazines and grenades now render in the world, skip shadow draws and share the existing forward lighting. The active prefix is compacted by ownership on each simulation step. A recycled body cannot render twice, and live grenades are protected from cosmetic recycling. Stable sleeping props stop dirtying GPU attributes. HUD snapshots reuse storage at the game call site only. An experiment bypassed Three’s second sphere test for immutable cells. The original frustum tests were restored after two traversal regressions. The cell, occlusion and shadow culling rules are unchanged.

For network gaps, the visual route has a single speed budget of 17.25 m/s across segments. After reaching the first real packet the player consumes queued movement at up to 2.12× sender time, subject to the same distance limit. Playback eases down near live time. Ordinary traffic uses a smaller interval and jitter reserve with a faster decay after isolated loss. The last communicated animation velocity decays when packets run out. Position stays put. Extrapolation beyond validated cover remains disabled. Unobserved moving intervals over 100 ms cannot supply a shot timestamp. A matching stationary anchor can resume immediately. The 210 ms local freshness check, host rewind bound and reliable attack channel are unchanged.

### Deterministic replay

| 800 ms outage at 8 m/s | Before | After |
| --- | ---: | ---: |
| First real sender time (ms) | 333.3 | 366.7 |
| Below 210 ms (ms) | 541.7 | 508.3 |
| Below 100 ms (ms) | 1000 | 608.3 |
| Peak cm per 120 Hz tick | 15.64 | 14.38 |
| Peak cm per 60 Hz frame | 31.29 | 28.75 |
| Peak cm per 30 Hz frame | 62.58 | 57.50 |

The first sample is at t = 0. Counting that tick as elapsed adds 8.33 ms, reproducing the prior 342 and 550 ms observations. These are worst-phase samples at ideal display cadences. The synthetic route is about four ticks longer. Corrections are still conspicuous after severe loss, especially at 30 Hz.

Requested rewind in a separate 60-second deterministic replay, P95 in ms. The sender is 60 Hz. The receiver fires once per frame using the preceding submission after a one-second warmup. This models movement delivery, buffering, frame age and reliable return travel. It omits browser scheduling, display latency and WebRTC queues.

| RTT · jitter · loss | Forward share | Display Hz | Before | After |
| --- | ---: | ---: | ---: | ---: |
| 20 · 2 · 0% | 50% | 60 | 63.79 | 59.87 |
| 60 · 8 · 1% | 35% | 60 | 120.23 | 112.33 |
| 100 · 12 · 3% | 65% | 60 | 179.40 | 163.19 |
| 150 · 15 · 5% | 35% | 60 | 242.97 | 219.36 |
| 150 · 15 · 5% | 65% | 60 | 243.13 | 219.47 |
| 150 · 15 · 5% | 65% | 30 | 259.80 | 236.12 |

The 30 Hz case went from 1,491 of 1,769 requests outside 250 ms to zero. No sampled time was held in these particular replays. These are timing requests, not guaranteed hits.

## Measurement limits and stall investigation

This Air reported an Apple M4 and a 2560 × 1664 internal panel. All retained Chrome gameplay runs used ANGLE Metal. Both game surfaces and the WebGL drawing buffer were checked at 2880 × 1800, scale 1, dynamic resolution off. The windowed and fullscreen Chrome tests used a fitted backing store. A 2880 × 1800 physical display and an independent high-speed camera were unavailable.

On the original build, the focused fullscreen trace reported 7 of 831 raw intervals over 25 ms. Chrome's AnimationFrame presentation events showed 47 of 807 over 25 ms, 57.64 FPS, P95/P99 33.33/33.33 ms and worst 66.67 ms. The trace included 257 swap throttles. This discrepancy matters even when the JS callback arrives on schedule. These events reflect browser feedback and can include other compositor work. They cannot prove which pixels a person saw.

Cold windowed Chrome took 3.65 s to signal ready. At its 616.2 ms peak, 612 ms elapsed before the callback with no recorded shader source or texture upload. In a warm diagnostic run an injected 83 ms block appeared as an 85 ms long task. The same run had a separate 149.9 ms interval without a matching long task. The synthetic block demonstrates detection. It does not establish the cause of the historical 83.4 ms stall.

Two long foreground attempts closed before completion. A subsequent headless hardware run completed 108,000 ticks over 916.11 s of browser time. It used the intermediate solo rendering build before final networking and prop ownership changes. It traversed 5.83 km, 30 sectors and 128 waypoints, with 240 turn commands, 120 weapon switches, 240 blasts, 252 shots and up to four exposed enemies. All 42,816 intervals are included. There were 56 long tasks and 16.117 s of discarded physics time. The match clock advanced 916.117 s. macOS reported warning pressure in all 432 samples. Sleep and wake events occurred during the run, so this is not an uninterrupted thermal result. Geometry/texture/program counts stayed at 197/23/25. Chrome's coarse JS heap estimate stayed at 342 MB at the endpoints. These numbers do not bound GPU or process memory. No thermal warning was recorded by pmset.

### Controlled GPU experiments

Two whole-frame trials, milliseconds at P50 / P95. Each trial used 160 baseline samples and 80 per counterfactual.

| Frozen scene | Trial 1 | Trial 2 |
| --- | ---: | ---: |
| Unmodified | 13.22 / 36.10 | 11.79 / 22.44 |
| Front-to-back sort | 10.80 / 30.37 | 12.37 / 20.37 |
| Omit shadow refresh | 14.18 / 21.77 | 12.21 / 27.61 |
| Omit final composite | 9.81 / 25.19 | 7.72 / 13.81 |
| Omit sky | 8.78 / 31.30 | 10.74 / 20.73 |
| Omit bloom | 12.86 / 23.29 | 11.81 / 28.07 |
| Omit street | 17.55 / 37.62 | 10.87 / 18.85 |
| Omit foliage | 12.14 / 29.40 | 9.60 / 18.56 |

The largest repeatable median changes came from removing the composite, sky or foliage. Removing the street can make the sky fill more pixels. A precomputed mountain skyline did not improve median timing across two paired trials (12.51 to 12.60 and 12.19 to 12.56 ms). Composite texture offsets traded a 0.21 ms median gain for worse P95 (21.59 to 22.15 ms). Integer fetches were slower at 12.83 / 24.78 ms against 11.04 / 21.59. None of these substitutions shipped. An identical fixed camera and exposure comparison of the original and revised static street images gave RMSE 0. It excludes moving characters and cannot rule out temporal artifacts.

The existing cell batching, building occluders, cached cascade masks, detailed near shadows, packed HDR, invalidated transient depth and capped bloom remain. Additional static shadow atlases and runtime block compression of live baked texture arrays were not justified by these measurements. No new compression format, extra full-size surface, lower resolution or WebGPU canvas copy was introduced.

## Frame measurements

All durations in ms. The first three Chrome rows used the original build. The warm block row and long run used intermediate builds. Timer and traversal rows use the same inputs per scenario. The revised renderer initially bypassed a second frustum test. The candidate rows show that experiment before rollback. Rollback restores original visibility checks. Final also keeps empty prop batches out of render traversal.


| Run | Frames | FPS | 1% | 0.1% | P50 | P95 | P99 | Max | >16.67 | >25 | CPU P95 | Swap in/out MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold window | 1897 | 56.63 | 8.77 | 1.76 | 16.70 | 17.70 | 32.50 | 616.20 | 1014 | 21 | 6.30 | 13.1/0.0 |
| Fullscreen trace | 831 | 59.14 | 25.03 | 15.24 | 16.70 | 17.70 | 17.80 | 65.60 | 455 | 7 | 5.80 | 42.6/427.2 |
| Early timers | 1050 | 58.23 | 26.14 | 19.88 | 16.70 | 17.70 | 33.30 | 50.60 | 586 | 29 | 8 | 4.4/920.4 |
| Warm window + block | 1718 | 56.76 | 19.49 | 8.57 | 16.70 | 17.80 | 33.80 | 149.90 | 995 | 79 | 6.80 | 9.5/0.0 |
| Long traversal | 42816 | 46.74 | 14.40 | 6.56 | 16.80 | 34 | 50.10 | 400.50 | 28253 | 10712 | 7.40 | 1155.9/2681.1 |
| Candidate timers | 1078 | 59.90 | 47.54 | 31.90 | 16.70 | 18.60 | 18.70 | 31.40 | 601 | 2 | 6.80 | 0.2/0.0 |
| Original timers | 1050 | 58.33 | 29.17 | 28.41 | 16.70 | 18.70 | 33.50 | 35.30 | 588 | 30 | 6.10 | 0.8/0.0 |
| Original A | 1440 | 60.01 | 53.32 | 53.19 | 16.70 | 18.60 | 18.70 | 18.80 | 788 | 0 | 3.50 | 0.4/0.0 |
| Candidate A | 1414 | 58.71 | 24.64 | 12.01 | 16.70 | 18.60 | 33.30 | 83.40 | 798 | 25 | 4.20 | 1.5/0.0 |
| Candidate B | 1416 | 58.92 | 28.81 | 23.75 | 16.70 | 18.60 | 33.30 | 49.30 | 798 | 25 | 3.60 | 1.9/0.0 |
| Original B | 1436 | 59.83 | 44.20 | 29.85 | 16.70 | 18.60 | 18.70 | 33.70 | 786 | 4 | 3.50 | 0.8/0.0 |
| Rollback A | 1401 | 58.30 | 28.29 | 23.47 | 16.70 | 18.70 | 33.50 | 50 | 776 | 40 | 3.80 | 0.8/0.0 |
| Original C | 1440 | 60.00 | 53.42 | 53.19 | 16.70 | 18.60 | 18.70 | 18.80 | 821 | 0 | 3.40 | 0.5/0.0 |
| Rollback B | 1430 | 59.59 | 34.84 | 28.49 | 16.70 | 18.60 | 18.80 | 35.30 | 772 | 10 | 3.60 | 0.9/0.0 |
| Rollback timers | 995 | 55.13 | 25.19 | 11.92 | 16.70 | 33.30 | 34.40 | 83.90 | 586 | 85 | 6.40 | 0.3/0.0 |
| Final A | 1440 | 60.00 | 53.42 | 53.19 | 16.70 | 18.60 | 18.70 | 18.80 | 783 | 0 | 3.60 | 1.8/0.0 |
| Final B | 1378 | 57.34 | 25.59 | 20 | 16.70 | 18.70 | 33.70 | 50 | 787 | 60 | 3.90 | 0.7/0.0 |
| Final timers | 995 | 55.02 | 21.17 | 15.02 | 16.70 | 33.30 | 35.30 | 66.60 | 569 | 82 | 7.40 | 24.5/0.0 |
| full-after | 840 | 60.00 | 53.48 | 53.48 | 16.70 | 18.60 | 18.70 | 18.70 | 474 | 0 | 4.90 | 1.6/0.0 |
| window-after | 1861 | 58.15 | 29.06 | 28.33 | 16.70 | 18.70 | 33.70 | 35.40 | 1027 | 59 | 6.10 | 1.2/0.0 |
| safari-base | 720 | 30.00 | 25.32 | 22.73 | 33 | 35 | 36 | 44 | 720 | 718 | 5.00 | 22.6/0.0 |
| safari-check | 721 | 29.63 | 12.58 | 4.22 | 33 | 35 | 37 | 237 | 720 | 717 | 5.00 | 6.9/0.0 |
| safari-idle | 720 | 30.00 | 26.76 | 23.81 | 33 | 35 | 36 | 42 | 720 | 720 | 5 | 0.8/69.0 |

### Timer probes

Whole-frame GPU query and instrumented CPU section times in ms. CPU columns after the GPU readings are P95. Sections are independently distributed. Instrumentation includes timer and profiling overhead.

| Build | GPU P50 | GPU P95 | GPU P99 | Physics | AI | Animation | HUD | Shadow submit | Other draw submit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 15.07 | 27.83 | 38.43 | 1 | 0.40 | 0.60 | 0.40 | 0.90 | 2.50 |
| Candidate | 14.91 | 25.17 | 47.52 | 1.00 | 0.40 | 1 | 0.30 | 0.90 | 2.70 |
| Rollback | 16.74 | 32.29 | 42.78 | 1 | 0.40 | 0.60 | 0.40 | 0.80 | 2.70 |
| Final | 16.26 | 41.25 | 50.33 | 1.20 | 0.40 | 1.20 | 0.50 | 1.20 | 2.80 |

## Direct WebRTC

Two independent browser profiles shared this M4 and its GPU. These sessions include signaling, real data channels and synthetic impairment. Local processing contention can swamp network effects. Direct routes only. No independent-device, TURN or verified physical 60/30 split. The guest render cap is an upper bound.

Three complete matches at 60 ms configured RTT, 65% forward share, 8 ms jitter, 1% deterministic loss plus four-packet bursts, an 800 ms guest movement outage and one 83 ms guest main-thread block per round. Normal resync requests remained enabled. Scores agreed at 7–5, 7–3 and 7–5 from the host's perspective. Both rematches used the normal ready flow. These runs used the final movement and validation code before the separate rendering rollback.


| Run | Frames | FPS | 1% | 0.1% | P50 | P95 | P99 | Max | >16.67 | >25 | CPU P95 | Swap in/out MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Match 1 host | 6808 | 39.79 | 15.53 | 9.74 | 18.30 | 48.20 | 51.60 | 118.30 | 5138 | 3034 | 8.60 | 41.1/0.0 |
| Match 1 guest | 4243 | 24.73 | 13.28 | 10.99 | 34.20 | 51.50 | 67 | 118 | 4243 | 4243 | 9.10 | same host |
| Match 2 host | 4954 | 40.26 | 16.15 | 10.26 | 18.10 | 48.50 | 51.40 | 148.70 | 3641 | 2123 | 7.70 | 16.8/0.0 |
| Match 2 guest | 3075 | 24.93 | 12.88 | 8.61 | 34.10 | 51.20 | 66.80 | 182.20 | 3075 | 3075 | 8.40 | same host |
| Match 3 host | 5020 | 40.98 | 16.64 | 11.31 | 17.90 | 35.30 | 50.90 | 133.40 | 3710 | 2091 | 7.30 | 7.4/0.0 |
| Match 3 guest | 3108 | 25.33 | 13.46 | 10.41 | 33.70 | 51 | 67 | 133.30 | 3108 | 3108 | 7.60 | same host |

The host traced 205 local and 166 incoming rays with valid targets, of which 129 and 103 dealt damage. The remaining 76 and 63 traces did no damage. They include spread, cover and protection, separate from packet rejection. Across all rounds the host rejected 19 incoming stale targets, 12 eliminated shooters, two already eliminated targets and three invalid origins. One local host and six local guest attempts lacked confirmed poses. The guest also rejected one incoming origin for presentation. These counters can overlap between peers. An origin failure alone cannot identify which position, height or wall check failed. No damage was granted on appeal.

Staged exchanges use the existing 18-second alternating sequence. Healthy uses 20 ms RTT, 2 ms jitter and zero deliberate loss. Reverse uses 100 ms RTT, 65% forward, 12 ms jitter, 3% loss and a 110 ms delayed guest render callback. High uses 150 ms RTT, 35% forward, 15 ms jitter and 5% loss. High-base is the original build. High-final is the final network code before culling rollback. High-repeat also has the original visibility tests. High-base ended 2–0 and failed the two-sided kill check. The sample is retained.

### Movement

All rates in Hz. Loss is the percentage actually injected on that sender including bursts and outages. Reordered counts older movement arrivals. Motion is matched send-to-submission age including repeated stamps. Held and unavailable columns give frame count and longest interval in ms. Unavailable includes synthetic travel and first frames without a valid timestamp. Unmatched means no sender bracket. Step is peak displayed head displacement in cm within the same life, including lean, jumping and stalls.

| Peer | Seconds | FPS | Sends | Active | Loss % | Reordered | Motion P50/95/99 | Held | Unavailable | Unmatched | Step |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Match 1 host | 171.1 | 39.8 | 40.9 | 44.7 | 2.7 | 375 | 75.5/107.8/156.0 | 46 / 125 | 139 / 141 | 6 | 90.9 |
| Match 1 guest | 171.5 | 24.7 | 37.6 | 42.2 | 3.1 | 695 | 93.5/120.6/162.8 | 17 / 329 | 64 / 155 | 2 | 100.5 |
| Match 2 host | 123.0 | 40.3 | 42.2 | 45.5 | 2.6 | 255 | 74.9/100.1/143.8 | 40 / 101 | 110 / 156 | 3 | 67.0 |
| Match 2 guest | 123.4 | 24.9 | 36.1 | 42.3 | 3.3 | 546 | 92.7/119.3/152.4 | 13 / 84 | 33 / 150 | 3 | 76.8 |
| Match 3 host | 122.5 | 41.0 | 40.8 | 46.4 | 2.7 | 277 | 75.2/99.7/146.1 | 29 / 134 | 93 / 132 | 7 | 74.5 |
| Match 3 guest | 122.7 | 25.3 | 36.7 | 43.0 | 3.4 | 546 | 94.9/116.2/148.1 | 10 / 56 | 40 / 141 | 4 | 115.0 |
| healthy host | 18.1 | 33.8 | 34.0 | 41.1 | 0 | 0 | 56.4/135.8/180.6 | 2 / 107 | 8 / 67 | 2 | 2927.2 |
| healthy guest | 18.0 | 33.9 | 27.7 | 41.5 | 0 | 0 | 59.8/73.6/81.1 | 0 / 0 | 4 / 69 | 2 | 2781.4 |
| reverse host | 18.1 | 34.9 | 34.9 | 41.7 | 2.9 | 84 | 97.6/111.4/120.6 | 0 / 0 | 20 / 164 | 1 | 2927.1 |
| reverse guest | 18.1 | 34.8 | 28.8 | 43.4 | 2.9 | 54 | 127.0/183.1/259.9 | 0 / 0 | 9 / 76 | 2 | 2781.4 |
| high-base host | 18.2 | 32.0 | 40.3 | 40.0 | 4.9 | 62 | 190.2/212.8/237.0 | 1 / 28 | 28 / 231 | 3 | 2824.0 |
| high-base guest | 18.1 | 32.2 | 27.8 | 41.7 | 5.0 | 102 | 151.4/178.2/220.5 | 1 / 43 | 8 / 111 | 3 | 560.7 |
| high-final host | 18.4 | 31.3 | 35.0 | 42.2 | 5.0 | 80 | 165.2/273.5/368.4 | 1 / 42 | 28 / 240 | 2 | 2927.1 |
| high-final guest | 18.4 | 31.5 | 28.6 | 42.1 | 5.0 | 79 | 122.0/149.7/225.7 | 1 / 30 | 19 / 173 | 2 | 2214.0 |
| high-repeat host | 18.1 | 34.8 | 34.8 | 41.6 | 4.9 | 78 | 162.7/185.6/195.0 | 0 / 0 | 25 / 198 | 2 | 2927.1 |
| high-repeat guest | 18.0 | 34.9 | 28.0 | 41.7 | 5.0 | 89 | 121.7/141.4/153.2 | 0 / 0 | 13 / 150 | 1 | 2782.0 |

### Shot timing

P50/P95/P99 in ms. Transit is incoming movement. View is time since local submission at trigger. Reliable is incoming shot transit. Rewind is requested by the guest at the host, before validation. Confirmations count successful triggers only. A rejected trigger has no confirmation latency.

| Peer | Transit | View | Reliable | Rewind | Confirmation | Shots | Hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Match 1 host | 25.8/41.5/54.3 | 22.1/39.1/67.7 | 24.6/38.4/64.4 | 138.7/176.9/190.0 | 0.6/3.1/5.2 | 76 | 49 |
| Match 1 guest | 46.0/64.1/73.6 | 26.4/55.0/65.2 | 49.4/67.2/452.5 | — | 75.2/95.6/125.4 | 82 | 43 |
| Match 2 host | 25.4/40.4/51.0 | 20.9/34.3/45.3 | 24.6/40.3/57.2 | 142.4/196.3/216.7 | 0.5/1.3/1.4 | 72 | 39 |
| Match 2 guest | 45.5/62.9/69.7 | 29.1/59.9/78.2 | 48.7/66.4/256.5 | — | 74.6/92.7/108.1 | 67 | 30 |
| Match 3 host | 25.1/40.2/50.2 | 21.3/41.1/47.6 | 24.2/31.0/44.6 | 132.2/166.7/182.4 | 0.4/0.8/0.9 | 58 | 41 |
| Match 3 guest | 45.4/62.8/69.4 | 25.4/48.1/64.0 | 47.4/56.9/182.9 | — | 68.6/79.1/90.1 | 57 | 30 |
| healthy host | 13.6/20.9/34.0 | 21.6/29.3/31.2 | 14.6/122.6/122.6 | 69.3/108.8/108.8 | 0.8/2.2/2.2 | 26 | 10 |
| healthy guest | 13.6/20.8/28.1 | 21.3/42.4/42.4 | 13.9/20.6/32.5 | — | 34.5/43.5/43.5 | 13 | 5 |
| reverse host | 36.7/63.0/68.5 | 22.7/32.3/32.4 | 38.2/48.8/48.8 | 188.3/202.9/202.9 | 0.7/4.5/4.5 | 26 | 10 |
| reverse guest | 70.0/94.4/102.0 | 24.6/30.8/30.8 | 69.3/107.2/136.3 | — | 117.5/137.1/137.1 | 13 | 5 |
| high-base host | 102.5/127.3/141.8 | 24.8/35.0/38.0 | 101.8/114.8/114.8 | 254.9/274.1/274.1 | 0.6/8.6/8.6 | 26 | 10 |
| high-base guest | 57.9/83.8/107.7 | 22.3/34.5/34.5 | 58.5/74.8/83.1 | — | 165.3/187.1/187.1 | 13 | 4 |
| high-final host | 102.3/131.0/232.7 | 22.6/46.4/70.5 | 104.8/179.5/179.5 | 231.9/297.0/297.0 | 0.8/5.6/5.6 | 26 | 10 |
| high-final guest | 60.1/85.8/102.5 | 24.2/89.1/89.1 | 62.4/79.3/138.0 | — | 164.8/171.0/171.0 | 13 | 5 |
| high-repeat host | 101.5/129.2/146.7 | 22.5/29.7/32.2 | 104.3/137.3/137.3 | 253.8/273.2/273.2 | 1.3/6.5/6.5 | 26 | 10 |
| high-repeat guest | 58.2/84.4/94.5 | 24.3/36.8/36.8 | 58.2/68.7/80.6 | — | 172.1/208.8/208.8 | 13 | 5 |

The high-latency guest's matched motion age P95, excluding held frames, fell from 178.2 to 149.7 and 141.4 ms in the two revised runs. Requested rewind P95 remained volatile at 274.1, 297.0 and 273.2 ms respectively. Two earlier attempts with summed jitter and loss reserves produced 283.6 and 254.1 ms. The latest repeat recorded all 13 requests while both players were alive, including eight stale rejections. The five eligible rays all hit. The earlier revised run instead recorded eight target-dead rejections. The host limit remains 250 ms maximum. Five guest confirmations per revised staged run are too few to estimate a reliable tail.

The distinction matters. A shorter interpolation buffer can recover useful time, but cannot compensate for an old submitted view or a backed-up reliable channel. No current-position fallback, wider rewind window or speculative shot confirmation was used.

## Foreground results

The revised focused Chrome fullscreen trace recorded 840 raw frames, none above 25 ms. Of 836 browser presentation intervals, one reached 33.33 ms. P50/P95/P99 were 16.67/16.67/16.67 ms, averaging 59.93 FPS. Display feedback independently recorded one long interval out of 838. There were zero swap throttles. Windowed cold-start performance was worse at 58.15 FPS with 59 intervals over 25 ms. The earlier browser trace ran with substantially more swap traffic. The differences cannot be assigned to a renderer optimization.

The normal-pressure headless comparisons used the same 24-second traversal controller, not an identical recorded camera track. The pilot reacts to movement and enemy visibility. It travelled approximately 122 m in most repeats and 134 m in the second final run. Both initial candidates produced 25 intervals over 25 ms against 0 and 4 on the baseline. An 83.4 ms interval included about 82 ms outside the previous callback, no long task, and no recorded GPU object, shader or texture creation. Reverting the culling experiment did not resolve this variability. Empty prop batches now skip traversal and material setup, but this also did not produce a repeatable frame-time gain. These samples do not demonstrate better sustained rendering performance than the original.

Safari 26.5.2, fitted 2× viewport, reported Apple GPU, WebGPU lighting and WebGL output. All successfully sampled Safari frames were focused, visible and native. The first launch paused before sampling because the scripted page had no pointer-lock gesture. The harness now starts the game with the same input activation as WebDriver, without requesting the cursor. A pause during sampling still invalidates the run. Safari-base is the original. Safari-check and Safari-idle are the revised build. The last run measured 90 idle intervals before loading the game and recorded 30.45 Hz. The original and last game runs both averaged 30 FPS. Battery Low Power Mode was enabled when checked. This demonstrates an idle cadence limit in this session, not its unique cause. Safari did not support the long-task observer. Real fullscreen Safari, AC power and physical 2880 × 1800 scanout remain unverified.

The final timer run had 11 warning-pressure samples. The earlier original timer comparison and the final short uninstrumented Chrome runs recorded normal pressure. Power mode was added to the sampler late in the session. There is no per-run power record for the early trials.

## Acceptance

- The short final fullscreen sample met the raw 60 FPS, 0.1% low and over-25 ms goals. The 1% low, raw P99 and CPU P95 missed. Browser feedback still showed one gap over 25 ms, about 0.12%. The separate 1,800-frame regression benchmark reported 59.54 FPS with 14 gaps above 25 ms. None of these establishes sustained 60 FPS.
- GPU P50 below 12 ms, GPU P95 below 16 ms, CPU preparation P95 below 3 ms and consistent frame pacing across environments remain open. A fresh run on AC with Low Power Mode off and a continuously awake display is the most useful next comparison. No power preference was changed.
- The fixed simulation clock, native rendering, bounded recovery, shot validation and repeated rematch scoring passed the checks exercised here. No general absence of visual popping, teleportation, missed shots or animation discontinuities is established. The high-latency live tail, occasional large head displacement during interruption, origin rejections and independent-network fairness remain open.
- All 148 Playwright tests passed on the candidate. After restoring the original frustum checks and skipping empty prop batches, 23 targeted browser and simulation tests and a separate overlapping set of 32 simulation tests passed. JavaScript type checking, changed-file syntax checks, whitespace checks and production standalone build passed. This repository has no lint script.
