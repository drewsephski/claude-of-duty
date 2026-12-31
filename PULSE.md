# Retina frame pacing and duel validation

This pass compares the production standalone build at `3a4a1f6` with incremental changes after [FIELD.md](FIELD.md). It keeps the 120 Hz simulation, full native scene and canvas resolution, WebGL2 presentation, optional WebGPU bake and existing quality controls. A sustained 60 Hz display lock remains unverified.

## What changed

* Five weapon and suit textures previously occupied both the high-resolution atlas and the two common arrays. With close detail enabled, the common arrays now have 51 slices each. The high-resolution atlas keeps all ten 768² slices. The mask array is unchanged. Weapon previews read the colour slices of the high-resolution atlas. Material IDs, collision surfaces, canopy shadows and lower presets keep the original logical numbering.
* The sky shader skips a mountain layer above its maximum possible elevation. It skips rock noise wherever the antialiased mask is exactly zero. The leaf shader uses the existing scan's occlusion and roughness channels. No extra samples, render targets or screen-space history are required.
* The first draw of a weapon used different GPU bindings from the shadow draw used to upload it. Warmup now binds the colour shaders, optic, rigid batches and both operator detail levels before use. Ejected casings, magazines and grenades interpolate the last two physics poses once per view. New pool occupants never blend with their previous owners. Normals now account for nonuniform shotgun hull scaling.
* The trigger keeps its simulation timestamp for cadence. The eye has a separate timestamp from the interpolated view. The host reconstructs the shooter anchor from accepted same-life movement, refuses blocked chords and checks the eye segment against cover. A missing or invalid new eye sample cannot produce a hit. Older packets without a view field use their original firing timestamp. The 250 ms maximum rewind and the geometric origin limits are unchanged.
* Deadline-based movement service counts the time already simulated by intervening renders. It can take a due tick without waiting another 15 ms. The clock and transport still reject duplicate steps and catch-up bursts. A small gait filter affects the animation velocity independently from the root and the authoritative timestamps.
* Numerical comparisons at tick boundaries use a nanosecond in seconds or its millisecond equivalent. Packet order, life IDs and matching pellets remain exact. A sprint tap now clears the 75 ms raise delay on tick nine. Fractional automatic fire intervals retain real overshoot.

## Reading the measurements

Apple M4 MacBook Air, 16 GB. Chromium uses ANGLE Metal. Both peers used the same laptop. GPU-heavy tests ran sequentially. Native quality, dynamic resolution off. The 2880 × 1800 tests use matching internal, drawing-buffer and canvas sizes. Panel rows use 2560 × 1664 for all three. Fullscreen emulation and Safari fit these pixels into the available window. macOS reported two external 1920 × 1080 displays at 75 and 100 Hz and no active built-in panel during the first foreground attempts. Neither a fitted canvas nor a headless browser proves physical Retina scanout.

The fixed replay records 120 Hz input commands including turns, ADS and firing. Explosions and switches run at the same ticks. A per-frame digest compares camera position and orientation, weapon shot count, enemy positions and health. Each measured submission runs exactly two updates, regardless of wall time. The reported intervals are real. This controls the scene workload but cannot measure simulation catch-up. Live traversal, duels and browser tests use the real accumulator. Results include slow frames. The 1% and 0.1% lows invert mean frame time in each slowest tail. The count above 16.67 ms includes ordinary 16.7 ms timer rounding.


Pressure shows peak macOS memory pressure level (1 normal, 2 warning), system-wide swap-in MiB and swap-out MiB. Paging is sampled periodically. The values cannot be attributed to the game alone. A dash means unavailable. The AC tests used Low Power Mode off. The battery tests used the system's existing Low Power Mode on. No power settings changed. The solo table reports browser callback cadence. All completed headless samples used visible documents. A separate browser trace captures presentation feedback where available.

The four short battery replays used the same 1,080 recorded views, with every digest matching across old A, new A, new B, old B in that order. The first three had elevated pressure and a system log collection ran during part of the series. New B in particular missed 29 frames over 25 ms. Results do not establish an improvement on battery. The AC live traversal preceded the warmup and final firing changes.

| Run | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Original A | 1440 | 60.0 | 55.09 / 46.95 | 16.7 / 17.4 / 17.6 / 24.8 | 806 / 0 | 1.6 / 2.9 / 23.5 | 10.51 / 15.43 | 2 / 5.52 / 0.0 |
| Original B | 1440 | 60.0 | 56.48 / 56.34 | 16.7 / 17.5 / 17.7 / 17.8 | 823 / 0 | 1.7 / 2.9 / 22.4 | 11.87 / 16.33 | 1 / 1.5 / 0.0 |
| Graphics A | 1440 | 59.67 | 37.73 / 11.93 | 16.7 / 17.5 / 17.6 / 150 | 792 / 1 | 1.8 / 3 / 160.2 | 10.81 / 15.37 | 1 / 2.0 / 0.0 |
| Graphics B | 1440 | 60.0 | 56.67 / 56.5 | 16.7 / 17.3 / 17.6 / 17.7 | 825 / 0 | 1.8 / 3 / 22.3 | 9.45 / 14.62 | 1 / 1.75 / 0.0 |
| Before warmup, trace | 1440 | 59.96 | 53.57 / 39.14 | 16.7 / 17.3 / 17.6 / 33.4 | 851 / 1 | 1.5 / 2.8 / 30.8 | — | 1 / 10.45 / 0.0 |
| Warmup A | 1440 | 60.0 | 56.6 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 814 / 0 | 1.9 / 3 / 18.4 | 10.69 / 17.65 | 2 / 18.92 / 0.0 |
| Warmup B | 1440 | 60.0 | 56.71 / 56.5 | 16.7 / 17.3 / 17.6 / 17.7 | 829 / 0 | 1.7 / 3.1 / 23.4 | 11.21 / 15.98 | 2 / 1.38 / 0.0 |
| Original, heap | 1440 | 60.0 | 56.58 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 810 / 0 | 1.9 / 3.2 / 25.3 | — | 1 / 2.61 / 0.0 |
| Changed burst, timed | 1440 | 59.96 | 53.4 / 39.37 | 16.7 / 17.5 / 17.7 / 33.1 | 798 / 1 | 1.8 / 2.9 / 30.8 | 9.88 / 16.16 | 1 / 2.06 / 0.0 |
| Changed burst, trace | 1440 | 60.0 | 56.67 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 807 / 0 | 1.8 / 2.9 / 20.5 | — | 1 / 1.91 / 0.0 |
| Panel, before warmup | 1440 | 60.0 | 56.63 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 817 / 0 | 1.4 / 3 / 23.9 | 9.59 / 15.61 | 1 / 3.42 / 0.0 |
| Panel, changed burst | 1440 | 60.0 | 56.67 / 56.5 | 16.7 / 17.3 / 17.6 / 17.7 | 830 / 0 | 1.8 / 3 / 19.5 | 10.13 / 14.43 | 1 / 0.19 / 0.0 |
| Live 150 s | 9000 | 60.0 | 56.61 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 5093 / 0 | 1.7 / 3 / 8.3 | — | 2 / 60.58 / 0.0 |
| Battery old A | 1080 | 59.89 | 48.82 / 30.44 | 16.7 / 17.6 / 17.7 / 33.3 | 594 / 2 | 3.4 / 5.2 / 45.7 | 12.74 / 22.22 | 2 / 17.38 / 0.0 |
| Battery new A | 1080 | 59.83 | 45.12 / 23.7 | 16.7 / 17.6 / 17.7 / 66.6 | 597 / 1 | 3.5 / 5.1 / 63.5 | 13.47 / 23.68 | 2 / 4.06 / 0.0 |
| Battery new B | 1080 | 56.64 | 13.21 / 9.97 | 16.7 / 17.7 / 51 / 116.6 | 609 / 29 | 3.6 / 5.9 / 46.7 | 12.09 / 28.12 | 2 / 35.03 / 0.0 |
| Battery old B | 1080 | 59.78 | 42.64 / 29.46 | 16.7 / 17.7 / 17.8 / 34.3 | 607 / 4 | 2.7 / 4.9 / 45.5 | 12.77 / 24.45 | 1 / 10.55 / 0.0 |
| Battery live | 5387 | 59.83 | 45.38 / 25.77 | 16.7 / 17.6 / 17.7 / 65.9 | 3027 / 13 | 2.6 / 4.2 / 7.4 | — | 1 / 9.56 / 0.0 |
| Fullscreen | 828 | 59.14 | 29.69 / 28.41 | 16.7 / 18.7 / 32.6 / 35.2 | 457 / 12 | 2.6 / 4.7 / 6.2 | — | 1 / 0.0 / 0.0 |
| Fullscreen panel | 840 | 60.0 | 53.41 / 53.19 | 16.7 / 18.6 / 18.7 / 18.8 | 461 / 0 | 2.4 / 3.3 / 6.1 | — | 1 / 0.75 / 0.0 |
| Safari | 420 | 30.0 | 28.25 / 27.03 | 33 / 34 / 35 / 37 | 420 / 420 | 4.0 / 5 / 11 | — | 1 / 8.83 / 0.0 |
| Safari panel | 420 | 30.0 | 28.25 / 27.78 | 33 / 34 / 35 / 36 | 420 / 420 | 4 / 5 / 9 | — | 1 / 7.14 / 0.0 |

### Diagnostics and constraints

The original replay includes 1,440 submissions, 43 shots, six explosions and three weapon swaps. Original, Graphics and Warmup match on every recorded digest. The first full build including the sprint-to-fire correction diverges on submission 155, nine ticks into a sprint burst, and fires 48 shots. The entries marked “changed burst” are preserved as independent measurements. The shorter comparison releases sprint before pressing the trigger so both builds can produce identical shots. The recorder's pilot does pathfinding, so only playback runs are compared against playback.

The initial full-resolution composite experiment repeated four draws on the same frozen scene. Median / P95 in ms per group, 160 samples for each variant per trial. The first two exploratory jobs overlapped and are excluded from the comparison. The two serial trials were as follows.

| Trial | Original | Native specialization | Vertex exposure | Reduced LDR precision |
| --- | --- | --- | --- | --- |
| A | 6.18 / 10.11 | 7.39 / 9.73 | 7.17 / 9.64 | 7.37 / 9.39 |
| B | 7.19 / 9.26 | 7.77 / 9.82 | 7.07 / 9.59 | 7.07 / 9.65 |

No repeatable advantage. The existing DPR 2 sharpening bypass, colour grading, edge filtering and post effects stay intact. The analogous sky stress test on two viewpoints showed a repeatable directional gain. Median query readings for groups of four went from 25.14 to 21.55 and 25.18 to 21.62 ms. That probe forced repeated HDR target draws, with overlapping GPU measurements and unequal sample counts (400 original, 320 revised per trial). It does not measure a per-frame saving. Full-scene whole-query results varied. No claim of a system-wide GPU improvement follows from these samples alone.

A 150 ms hitch on the first gameplay submission in Graphics A coincided with 14 buffer uploads, 30 GL allocations, 143.4 ms in render submission and 12.4 ms simulation. Zero shader-source or texture uploads were observed. The timed changed-burst run after warmup had four buffer uploads and nine allocations on that frame and still missed a refresh. Other runs did not reproduce 150 ms. The trigger for that worst stall is unproven. No new queue, fence wait or output buffering was added. The final headless Chromium trace of the changed burst had zero swap-throttling events. Draw-and-swap P95 was 0.54 ms. Command-buffer flush P95 was 0.70 ms. Twelve minor GCs peaked at 1.51 ms and one major GC at 3.01 ms. Animation presentation feedback measured 59.83 Hz with 16.67 ms P99, a 69.68 ms worst interval and two intervals above 25 ms. Display feedback had two 33.33 ms intervals despite zero rAF intervals above 25 ms. The trace cannot measure physical input-to-photon latency.

The 150 s real-time headless traversal ran 18,000 simulation ticks with 61 shots. Its last minute included elevated pressure, so this is a pressure-affected run. Two shorter fullscreen attempts paused at frames 67 and 0. A subsequent 900 s fullscreen attempt closed prematurely. Its two complete 1,800-frame checkpoints were visible, focused and native, averaging 74.52 and 74.97 FPS on an external display. The first had a 159.3 ms hitch and the second peaked at 14.4 ms. These partial results cannot establish thermal stability.

### Memory

The common colour and surface arrays avoid ten 512² RGBA8 layers including their mip chains, saving 13,981,000 bytes (13.33 MiB) of nominal GPU storage. This is a format and dimension calculation. Driver allocation and OS residency can differ. The after-run CPU array audit counted unique backing buffers once, after stopping the loop. Weapon arrays fell from 4,552,952 to 2,350,836 bytes. Operator arrays fell from 3,327,060 to 1,572,660 bytes. The combined decrease was 3.77 MiB. A separate Chrome post-GC backing-store check fell from 75,401,557 to 71,449,219 bytes. These numbers overlap and should not be added. The material and skinning attributes are released only after upload. Geometry queries still have positions, normals and indices. Browser context loss follows the existing scene rebuild path.


In the short battery A/B pair, post-GC JS heap used was 10,312,320 → 10,296,976 bytes and backing stores were 75,401,744 → 71,449,404 bytes. The main saving was in typed array storage. The regression fight finished with the same 198 geometries, 23 textures and 25 programs it started with. The coarse browser heap estimate stayed at 342,000,000 bytes. This estimate is distinct from the post-GC inspection.

### Battery stutters

Of the 29 callback intervals above 25 ms in Battery new B, the eight retained stall windows covered 26 unique long intervals. In 25 of those 26 callbacks game CPU time was below 10 ms. In 25 there were no buffer or texture uploads or GL allocations. The 116.6 ms peak followed a 106.2 ms idle gap before the callback and spent 3.7 ms preparing that frame. There were two long tasks, 102 and 50 ms, and zero late shaders. This does not exclude work on the preceding frame, competing processes or GPU stalls. No synchronous pacing mechanism was added based on this evidence.

In the full browser suite on battery, native 2880 × 1800 combat ran 300/300 native views at 60.00 FPS, P99 17.7 ms, worst 17.8 ms and no intervals over 25 ms. The camera sweep ran 1,800/1,800 native views at 59.18 FPS, P99 32.4 ms, worst 84.2 ms and 20 intervals over 25 ms. The sweep missed the target.

Repeating the complete suite after the stale-eye fix on battery gave 60.00 FPS, P99 and maximum 18.7 ms and zero over 25 ms in combat. The sweep reached 59.90 FPS, P99 18.7 ms, maximum 34.7 ms and three over 25 ms (0.17%). Both retained full resolution throughout. The resource test again held 198 geometries, 23 textures and 25 programs with a coarse 322 MB heap reading before and after. The two sweeps show substantial variability. The last production change only gates online firing and cannot explain a faster solo sweep.

### GPU samples and image check

P50 / P95 in ms. The WebGL timer harness rotates queries across frames. The overlap flag was set. Pass measurements include driver scheduling and tile flushes and **cannot be summed**. The zero-work control was zero. The large character tail was already present in the original. There is no evidence here of a 30 ms incremental character cost. The expensive whole-frame result on battery and changes across individual trials rule out a general claim of sub-12 ms GPU time.

| Pass | Original A | Changed burst | Battery new A |
| --- | --- | --- | --- |
| Whole | 10.51 / 15.43 | 9.88 / 16.16 | 13.47 / 23.68 |
| Geometry | 8.95 / 11.40 | 9.40 / 12.45 | 11.78 / 16.41 |
| Shadows | 1.27 / 1.80 | 1.00 / 1.64 | 0.92 / 1.75 |
| Sky | 5.21 / 6.74 | 5.55 / 6.74 | 6.72 / 8.59 |
| Clouds | 1.03 / 1.58 | 0.91 / 1.50 | 0.96 / 1.79 |
| Characters | 5.27 / 30.45 | 5.64 / 29.95 | 6.28 / 10.37 |
| Weapon | 1.22 / 1.89 | 1.14 / 1.96 | 1.17 / 2.22 |
| Transparency | 5.46 / 7.16 | 5.75 / 7.14 | 7.10 / 9.64 |
| Bloom | 5.69 / 7.16 | 5.98 / 7.40 | 7.36 / 10.15 |
| Post | 4.06 / 6.58 | 3.91 / 6.87 | 5.19 / 8.41 |
| Composite | 6.43 / 7.82 | 6.81 / 8.25 | 8.13 / 11.28 |

A fixed-camera market view rendered at 2880 × 1800 with reset exposure and no characters showed the street, foliage, weapon and sky intact. Normalized RGB image RMSE was 0.000097 on this final pair. This single view cannot certify all materials or temporal stability. A previous pair varied more as the scene initialized.

### Display and real-time traversal

Each short visible route included sprinting, ADS, one weapon switch and four scripted explosions. The controller recorded no player shots in those windows. Use the longer live traversal, recorded routes and duels for sustained firing. The shorter matched battery route had 40 shots, five explosions and two switches in every replay.

The later 90 s live trial on battery ran 10,800 fixed steps, 26 shots and 5,387 native renders with no browser long tasks. The simulation discarded 25 ms to limit catch-up. CPU P95 was 4.2 ms and 13 intervals exceeded 25 ms (0.24%). Peak system pressure was normal. These slow frames also occur outside warning pressure. This run used the final rendering changes before the online-only stale-eye gate.

After wake, macOS reported the built-in 2560 × 1664 Liquid Retina panel as the main display. Both 14 s Playwright Chromium fullscreen trials on battery were visible, focused, and fully covered throughout. The page reported a 1200 × 941 CSS window and 1710 × 1112 logical screen at DPR 2. Requested backing pixels were fitted at 0.9375 and 0.8333. These are real browser presentation events, without independent panel scanout verification.

| Backing pixels | Chromium event | Intervals | Hz | 1% / 0.1% lows | P50 / P95 / P99 / max ms | >25 ms |
| --- | --- | --- | --- | --- | --- | --- |
| 2560 × 1664 | Animation presentation | 836 | 60.00 | 54.00 / 30.00 | 16.67 / 16.67 / 16.67 / 33.33 | 1 |
| 2560 × 1664 | Displayed | 838 | 60.00 | 54.00 / 30.00 | 16.67 / 16.67 / 16.67 / 33.33 | 1 |
| 2560 × 1664 | Swap | 839 | 60.00 | 53.28 / 53.09 | 16.67 / 18.62 / 18.74 / 18.84 | 0 |
| 2880 × 1800 | Animation presentation | 823 | 59.07 | 27.00 / 20.00 | 16.67 / 16.67 / 33.33 / 50.00 | 18 |
| 2880 × 1800 | Displayed | 826 | 59.07 | 27.00 / 20.00 | 16.67 / 16.67 / 33.33 / 50.00 | 18 |
| 2880 × 1800 | Swap | 827 | 59.14 | 35.60 / 24.91 | 16.68 / 18.68 / 23.94 / 40.14 | 6 |

There were zero versus 80 swap throttle events at panel and larger sizes. Draw-and-swap P95 was 0.76 / 0.88 ms and asynchronous command flush P95 was 0.80 / 0.98 ms. Callback scheduling P95 rose from 0.9 to 5.7 ms. Both had zero long tasks, no skipped simulation and six minor collections, peaking at 0.72 / 1.35 ms. This is consistent with downstream backpressure on battery. It does not identify a queue depth or prove a game-side fence would improve latency. The panel run lost one presentation even with no slow rAF intervals. Both sizes miss the displayed-frame target. A clean 15-minute visible run on external power with the built-in screen remains outstanding.

Safari 26.5.2 first timed out at startup. Both retries with extra startup error reporting succeeded without a game change. Each used a visible and focused 1280 × 709 window at DPR 2, an Apple GPU and all 420 frames at the requested internal, canvas and drawing-buffer dimensions. Scale was 0.852 / 0.788 at panel / larger sizes. Idle callbacks before loading the game were already 30.31 / 30.08 Hz. Gameplay averaged 30.00 at both sizes. A browser callback limit is evident in this Low Power Mode session. The cause of the initial timeout and Safari performance on AC remain unverified. The last recorded system wake remained 22:05:12 through the final visible trials.

## Duel movement and firing

The old comparison classified a 12-tick gap as a recovery at 4 and 5 seconds (11 unavailable ticks each), but allowed interpolation at 1 and 10 seconds (zero unavailable). Accumulated steps produced values on either side of 0.1, including 0.10000000000000497. The updated test gets zero unavailable at all four times, 128 s and 299 s. A gap just 1 µs over the limit still requires recovery. Tests straddle the history, movement path, view age, cadence, send deadline, fresh shooter and protection limits. A 250 ms rewind is still a hard ceiling subject to the existing ping policy.

The 16 ms interval often arrived just after a render had advanced simulation. A second 15 ms minimum in service prevented the timer from completing a partially accumulated tick. Across 16 different starting phases over ten simulated seconds, mean unique motion sends per second changed from 39.99 / 44.94 / 60 to 60 / 60 / 60 at 30 / 45 / 60 Hz rendering. These are ideal timers. Real pages still lose cadence under contention. Main-thread blocking stalls both update paths. There is no second simulation clock or worker.

| Gap | First real stamp ms, old → new | Below 210 ms | Below 100 ms | Peak cm at 60 Hz | Peak cm at 30 Hz |
| --- | --- | --- | --- | --- | --- |
| 100.01 ms | 100 → 58.33 | 100 → 58.33 | 100 → 58.33 | 27.91 → 22.61 | 52.28 → 43.33 |
| 125 ms | 116.67 → 75 | 116.67 → 75 | 133.33 → 75 | 28.27 → 26.52 | 56.53 → 49.12 |
| 250 ms | 116.67 → 116.67 | 116.67 → 116.67 | 133.33 → 133.33 | 28.27 → 28.75 | 56.53 → 57.50 |
| 800 ms | 366.67 → 366.67 | 508.33 → 500 | 608.33 → 600 | 28.75 → 28.75 | 57.50 → 57.50 |

These are reconstruction tests on an 8 m/s route. Short interruptions use less fixed recovery time. Long interruptions still reach the original 17.25 m/s cap and can visibly accelerate. The 250 ms case has a small increase in peak distance. Catch-up follows validated segments without extrapolating or granting synthetic shot times. In the reordered deterministic link replay with 150 ms RTT, 35% outbound host share, 5% loss and 15 ms jitter, lowering the steady interval and jitter reserve reduced P95 requested rewind from 219.4 to 212.4 ms at 60 Hz and 236 to 229 ms at 30 Hz. Neither rate had held or unavailable samples.

With an 8 m/s shooter, the previous eye could be 60 cm behind the trigger tick after 75 ms. A newer pose arriving first could move that anchor outside the 56 cm horizontal allowance. The new regression runs the player camera, weapon, outgoing shot and host receiver with the last pose arriving on either side of the reliable shot. All six combinations of arrival order and lean traced exactly once. Duplicates, mismatched pellet times, invalid view times, absent history and blocked origin segments reject. The 180-tick articulated target test fired six labelled head and torso rays and six behind cover across strafe reversal, crouch, slide and jump. Zero false positives and zero false negatives in these cases. They do not estimate error rates against unlabelled human shots.

### Direct WebRTC

Both peers run on the same M4 with real signaling and data channels. The harness delays sends, drops and reorders movement, and leaves shots reliable. Each controlled range trial lasts 20 seconds, with both players firing down a clear lane at 3 m. Only this fixture replenishes ammo and restores health before rays. The host still validates shots, traces and resolves damage. The normal match test uses real health, ammo, respawns and score limits. A single renderer row means both simulations ran with one graphics workload. All rendered workloads use 2880 × 1800. The reported peer without paging data shares the primary's pressure sample.

| Trial | Renderer | Host share of injected RTT | Movement loss / jitter | Additional stress |
| --- | --- | --- | --- | --- |
| 150 old and new | Guest 30 Hz | 35% | 5% / 15 ms | Matched baseline and movement revision |
| 20 | Host | 65% | 1% / 3 ms | — |
| 50 | Guest | 35% | 3% / 6 ms | — |
| 80 | Both | 65% | 3% / 9 ms | — |
| 100 | Host | 35% | 5% / 10 ms | 800 ms outage, five-packet bursts and 120 ms guest main-thread block |
| 150 reverse | Guest | 65% | 5% / 15 ms | — |
| 150 both | Both | 35% | 5% / 15 ms | Shared GPU |
| Matches | Both | 35% | 3% / 9 ms | 80 ms RTT, four-packet bursts |

The AC range matrix used the movement revision, before the final sprint-to-fire and buffer-lifetime changes. Guest counts are requests, host rays, damaging rays and received confirmations. Live rewind includes requested times that exceeded the limit while both players were alive. Local refusal to cite a target is sent as a negative stamp and can also produce a stale-target rejection. Times in ms.

| RTT ms | Active Hz H / G | Host sees guest P50 / P95 | Live rewind P50 / P95 / P99 / max | Guest fired / traced / damage / confirmed | Confirmation P50 / P95 / P99 / max | Inbound rejection counts on host |
| --- | --- | --- | --- | --- | --- | --- |
| 150 old, 30 Hz | 58.41 / 40.3 | 161.84 / 170.11 | 223.28 / 242.52 / 246.14 / 249.76 | 204 / 204 / 204 / 204 | 152.8 / 159.1 / 162.5 / 168.3 | — |
| 150 new, 30 Hz | 56.81 / 56.71 | 141.77 / 151.03 | 218.65 / 239.78 / 245.51 / 250.92 | 204 / 203 / 203 / 203 | 155.2 / 160.3 / 164.1 / 165.4 | stale-target 1 |
| 20 | 60.06 / 60.0 | 30.72 / 37.19 | 57.19 / 62.11 / 70.87 / 72.7 | 204 / 204 / 204 / 204 | 22.8 / 24.3 / 26.8 / 32.7 | — |
| 50 | 59.85 / 60.0 | 68.89 / 76.12 | 97.0 / 104.31 / 107.1 / 117.7 | 204 / 204 / 204 / 204 | 53.9 / 55.7 / 56.7 / 72.9 | — |
| 80 | 59.95 / 59.95 | 63.01 / 67.87 | 120.71 / 131.2 / 148.38 / 153.26 | 204 / 204 / 204 / 204 | 84.5 / 91.5 / 92.6 / 127.7 | — |
| 100 stress | 59.15 / 58.76 | 101.04 / 136.47 | 160.72 / 203.15 / 217.76 / 223.53 | 204 / 195 / 195 / 195 | 104.8 / 110.7 / 120.9 / 205.7 | stale-target 9 |
| 150 reverse | 60.05 / 56.96 | 97.99 / 105.06 | 209.06 / 213.91 / 218.69 / 224.06 | 204 / 204 / 204 / 204 | 159 / 160.4 / 160.9 / 161.4 | — |
| 150 both | 53.39 / 53.62 | 148.7 / 169.01 | 216.67 / 233.06 / 254.88 / 273.98 | 204 / 201 / 201 / 201 | 156 / 163.8 / 168.8 / 184.6 | stale-target 3 |
| Match 1 | 55.19 / 55.22 | 102.93 / 189.08 | 154.61 / 197.97 / 380.93 / 380.93 | 65 / 51 / 27 / 27 | 92.6 / 109.2 / 121.4 / 121.4 | stale-target 2, shooter-dead 3, target-dead 2, origin 4 |
| Match 2 | 58.82 / 59.0 | 97.61 / 136.94 | 151.62 / 206.18 / 218.75 / 218.75 | 70 / 52 / 37 / 37 | 90.7 / 113.8 / 785.6 / 785.6 | shooter-dead 2, target-dead 5, stale-target 6 |
| 80 blocked | 59.9 / 59.45 | 90.4 / 97.42 | 134.05 / 156.3 / 208.84 / 217.73 | 204 / 201 / 201 / 201 | 84.3 / 88.9 / 89.7 / 90.3 | stale-target 3 |
| Retest 1 | 57.06 / 56.9 | 100.41 / 148.88 | 149.35 / 180.07 / 183.33 / 183.33 | 54 / 45 / 31 / 31 | 94 / 287.6 / 345.8 / 345.8 | target-dead 3, shooter-dead 4 |

The 30 Hz guest sent 40.30 → 56.71 updates/s and median guest motion age on the host fell 161.84 → 141.77 ms. Confirmation P95 was 159.1 → 160.3 ms. One new shot requested 250.92 ms, including 49.2 ms between presentation and firing and 105.5 ms waiting for the injected reliable delay. Wire-to-handler time was 0.4 ms, with no queued bytes at send. No controlled range shot failed the origin check. Every eligible guest ray in this fixture scored damage. A stale request remains a denial, even in a clear lane.

### Correlated guest shots

P50 / P95 in ms, calculated separately for each available interval. The time origin is shared across pages on this machine. Simulation time identifies shots, lives and bracketing movement. The movement timer starts at scheduling and includes injected delay. Movement transit ends at the receive handler. Processing ends at acceptance. The next two columns measure acceptance to submitted view and view to firing. Press includes just trigger edges, not each automatic round. Shot timer includes artificial delay and timer overshoot. Shot transit spans actual send to the host handler. Host work includes validation and synchronous damage resolution. Return includes the simulated trip back. Percentiles cannot be added. The JSON retains individual shots and unmatched receipts.

| RTT ms | Move timer | Move transit | Processing | To view | View age | Press | Shot timer | Shot transit | Host work | Return |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 150 old, 30 Hz | 47.1 / 68.8 | 0.4 / 1.0 | 0 / 0.1 | 41.8 / 61.2 | 28.8 / 33.5 | 0.1 / 0.6 | 97.9 / 103 | 0.4 / 1.4 | 0.3 / 0.6 | 53.8 / 56.1 |
| 150 new, 30 Hz | 45.6 / 74.3 | 0.4 / 1.1 | 0 / 0.1 | 39 / 57.9 | 27.8 / 33.4 | 0 / 0.6 | 100.1 / 105.7 | 0.4 / 0.7 | 0.3 / 0.5 | 53.4 / 61.0 |
| 20 | 13.7 / 18.4 | 0.3 / 2.2 | 0 / 0.1 | 19.2 / 22.6 | 16.2 / 17.1 | 0.1 / 0.9 | 8 / 9.1 | 0.5 / 0.7 | 0.2 / 0.4 | 14.2 / 15 |
| 50 | 18.1 / 29.7 | 0.3 / 1.6 | 0 / 0.1 | 15.1 / 35.5 | 16.3 / 17.2 | 0.1 / 1 | 33.4 / 36.4 | 0.5 / 2.5 | 0.4 / 0.7 | 18.2 / 19.5 |
| 80 | 57.6 / 73.4 | 0.4 / 0.9 | 0 / 0.1 | 25.2 / 39.7 | 16.1 / 17 | 0.1 / 1 | 28.9 / 29.7 | 0.3 / 0.5 | 0.3 / 0.5 | 54.7 / 60.8 |
| 100 stress | 31.2 / 51.2 | 0.3 / 1.8 | 0 / 0.1 | 32.6 / 64.5 | 16 / 17 | 0.1 / 0.8 | 66.1 / 73.9 | 0.6 / 3.3 | 0.3 / 0.8 | 36.2 / 37.5 |
| 150 reverse | 92.5 / 112.8 | 0.6 / 1.4 | 0 / 0.1 | 25.1 / 42.4 | 16.2 / 17 | 0 / 0.5 | 58.5 / 59.8 | 0.4 / 0.7 | 0.3 / 0.6 | 99.7 / 101.5 |
| 150 both | 50.5 / 70.7 | 0.6 / 2.6 | 0 / 0.1 | 41 / 61.2 | 17 / 19.2 | 0.1 / 1 | 99.8 / 105.2 | 0.7 / 2.9 | 0.4 / 0.8 | 54.3 / 60.8 |
| Match 1 | 33 / 52.5 | 1.3 / 16 | 0.1 / 0.2 | 33.5 / 65.7 | 20.2 / 56.9 | 0.3 / 63.5 | 53.6 / 88.6 | 1.8 / 22.7 | 1.3 / 4.4 | 33.3 / 42.7 |
| Match 2 | 29.7 / 42.5 | 1.1 / 6.2 | 0 / 0.1 | 38.1 / 92.2 | 18.3 / 48.7 | 0.2 / 42.3 | 53.6 / 62.6 | 1.4 / 7.0 | 0.9 / 1.6 | 31.5 / 47.4 |
| 80 blocked | 27.5 / 37 | 0.4 / 1 | 0 / 0.1 | 25.8 / 45.6 | 19.4 / 32.8 | 0.1 / 1.2 | 52.9 / 56.4 | 0.7 / 1.4 | 0.4 / 0.7 | 30.2 / 33.1 |
| Retest 1 | 27.6 / 39.5 | 1.3 / 8.4 | 0 / 0.1 | 42.8 / 69.6 | 17.3 / 40.9 | 0.3 / 32.6 | 53.1 / 66.6 | 1.7 / 14.9 | 1.3 / 3.9 | 34.4 / 137.5 |

The longest actual guest send-to-host handler interval across the range runs was 39.5 ms. The previous 452.5 ms tail was not reproduced in these trials. New range trials sampled zero buffered bytes immediately before guest shots and up to 330 on the host. This cannot rule out later queuing or browser descheduling. These results did not justify replacing the ordered channel, changing its priority or adding workers. The host's own shots had 204 damaging rays per range condition except for 203 in the outage test, with one locally unconfirmed pose. Both renderers together reached only 54.65 / 54.46 FPS in the 150 ms trial. This single-GPU result includes contention.

An initial match returned to the menu at frame 6,242 at 22:04:07 local time. macOS logged clamshell sleep at the same second and woke at 22:05:12. That trial cannot establish disconnect cause or match completion. The first range recordings attributed their intentional setup teleport to ordinary movement. The updated sampler separates staged placement, respawns and corrections. Only subsequent samples are used for movement maxima.

Independent devices and a configured TURN relay were unavailable. The traffic here used direct local WebRTC. The injected delays do not reproduce a WAN's congestion control, OS scheduling on another computer, or relay service.

### Full matches and the stale-eye fix

Two battery matches played through 7–3 and 4–7 from the host's perspective. Both clients agreed on scores and ended normally after the rematch. Each simulated about 125 s per match. The system was under pressure with both clients drawing natively. Match one discarded 2.42 / 3.24 s of catch-up work across host / guest. CPU-side test work briefly shared the machine during the second match. Keep this series separate from AC and single-renderer measurements.

In match one, all four incoming guest origin failures and two outgoing host failures carried an invalid eye stamp of -1. A skipped interval had invalidated the previous camera. Catch-up could still consume a round before the next valid view. The final weapon gate now checks for a fresh same-life view before spending ammo or starting a shot. Cooldowns, reloads and the existing short tap buffer continue. It does not allow arbitrary delayed fire. A regression skips 25 ms, runs five catch-up ticks, then checks a single release fires on the fresh view. Waiting 15 ticks expires the press. Shot validation remains independent on the host.

The host traced 51 guest rays in match one (27 damage, 16 no damage, eight protected) and 52 in match two (37 damage, 12 no damage, three protected). These are unlabelled encounters. A no-damage ray may have missed the body or struck cover. Three and five late guest requests respectively were unmatched at the end of collection. They are not counted as hits. Matched guest shot 4/50 in the first match waited 180.6 ms for the injected timer and 121.6 ms from send to receipt with zero pre-send bytes queued. The host rejected it as stale.

In match two a final damaging guest shot (life 4, shot 65) took 785.5 ms in the correlated timeline. It spent 52.6 ms waiting to send, 2 ms from send to receipt, 1.5 ms in host work and 729.4 ms until confirmation. The outgoing channel was empty at send. This tail is on the return path and includes scheduling. Serializing the host's full report at match end could block the harness's own delayed sends, so report transfer now waits for both samplers to finish. The original measurements alone cannot isolate the cause.

P95 / maximum by presenting peer, with root motion and animated eye measured separately. Velocity uses actual time between submissions and acceleration uses the interval between velocity midpoints. These are presentation derivatives and can exceed simulation speeds during irregular submissions. Respawn windows include the first fresh view in a new life. Their discontinuities are excluded from ordinary movement. There were no staged relocations in the full matches.

| Round and viewer | Category | Intervals | Root cm | Eye cm | Root m/s | Acceleration m/s² |
| --- | --- | --- | --- | --- | --- | --- |
| 1 host | ordinary | 3355 | 35.41 / 75.49 | 36.12 / 76.94 | 10.57 / 22.03 | 183.62 / 2397.08 |
| 1 host | correction | 41 | 43.42 / 55.64 | 44.26 / 52.64 | 18.67 / 22.82 | 756.69 / 1013.01 |
| 1 host | respawn | 34 | 2553.75 / 2605.2 | 2559.69 / 2594.49 | 711.8 / 1562.58 | — |
| 1 guest | ordinary | 3662 | 36.28 / 85.1 | 36.72 / 86.85 | 10.2 / 18.3 | 149.01 / 789.11 |
| 1 guest | correction | 38 | 27.78 / 34.59 | 30.4 / 32.75 | 17.16 / 18.84 | 1221.38 / 1229.23 |
| 1 guest | respawn | 6 | 2031.4 / 2031.4 | 2013.34 / 2013.34 | 1285.7 / 1285.7 | — |
| 2 host | ordinary | 3630 | 32.14 / 63.72 | 32.52 / 61.76 | 10.14 / 16.99 | 155.02 / 998.45 |
| 2 host | correction | 5 | 22.1 / 22.1 | 22.47 / 22.47 | 13.56 / 13.56 | 720.71 / 720.71 |
| 2 host | respawn | 21 | 2262.65 / 2269.34 | 2250.69 / 2254.82 | 657.92 / 863.6 | — |
| 2 guest | ordinary | 3470 | 31.61 / 61.52 | 32.15 / 63.96 | 10.16 / 17.91 | 172.94 / 579.56 |
| 2 guest | correction | 5 | 7.93 / 7.93 | 6.3 / 6.3 | 4.61 / 4.61 | 172.46 / 172.46 |
| 2 guest | respawn | 12 | 2433.31 / 2433.31 | 2416.49 / 2416.49 | 1146.08 / 1146.08 | — |

The blocked-guest retest used the final weapon gate, a 30 Hz guest, 80 ms RTT with 35% host share, 3% loss, 9 ms jitter and a 120 ms guest main-thread block. Both simulations ran. The guest dropped 75 ms of simulation catch-up. All 204 outgoing guest shots had a camera time and zero failed origin validation. The host confirmed all 201 eligible rays. The three rejections were consecutive stale targets near the block. The first waited 132.4 ms before going on the wire. The host retains the smaller of 250 ms and measured RTT plus 100 ms, so even a requested 217.7 ms can be too old. This controlled test differs from an unscripted duel.

The final full match repeated the 80 ms link with an additional 120 ms guest block. Both clients finished at 7–4 in the host's favour. Neither reported any origin or stale-view rejection. There were 31 damaging guest rays, 13 other no-damage rays, one protected target, four dead-shooter and three dead-target rejections, and two unmatched requests at collection end. Guest P95 confirmation was still 287.6 ms on only 31 confirmed shots. One 288 ms confirmation spent 232 ms after host work. Another took 346 ms including about 145 ms in the host handler. The sampling change did not eliminate tail latency. A single successful retest cannot establish a population rate.

The final match used the same units as above. Peak ordinary steps reached 63 cm and peak corrections 64 cm with shared-GPU slowdowns. Motion smoothness is still unresolved in these conditions.

| Round and viewer | Category | Intervals | Root cm | Eye cm | Root m/s | Acceleration m/s² |
| --- | --- | --- | --- | --- | --- | --- |
| 1 host | ordinary | 3431 | 32.36 / 51.33 | 32.75 / 52.55 | 10.77 / 29.25 | 199.66 / 974.22 |
| 1 host | correction | 13 | 35.61 / 35.61 | 35.61 / 35.61 | 13.52 / 13.52 | 275.41 / 275.41 |
| 1 host | respawn | 35 | 2139.92 / 2460.61 | 2123.92 / 2447.03 | 785.24 / 821.91 | — |
| 1 guest | ordinary | 3612 | 32.28 / 63.35 | 32.63 / 64.07 | 10.7 / 40.35 | 184.09 / 2446.85 |
| 1 guest | correction | 24 | 41.81 / 64.17 | 41.8 / 68.66 | 20.7 / 24.95 | 973.24 / 1669.88 |
| 1 guest | respawn | 9 | 2520.34 / 2520.34 | 2503.3 / 2503.3 | 1277.41 / 1277.41 | — |

The final full suite passed all 158 tests in 9.2 minutes with online testing enabled and one worker. The initial suite exposed a frozen-target fixture without a presented eye. The updated fixture supplies a valid local view for the original assertions and separately verifies prior-life rejection. The standalone build, JS syntax checks, TypeScript checkJs on the application and whitespace checks passed. The project has no lint script.

### Rendering during duels

| Run | Frames | FPS | 1% / 0.1% lows | P50 / P95 / P99 / worst ms | >16.67 / >25 | CPU P50 / P95 / worst ms | GPU P50 / P95 ms | Pressure / in / out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 150 old, 30 Hz guest | 600 | 29.98 | 27.11 / 20.08 | 33.3 / 33.9 / 34.2 / 49.8 | 600 / 600 | 1.9 / 2.7 / 11.2 | — | 2 / 54.38 / 0.0 |
| 150 new, 30 Hz guest | 599 | 29.93 | 23.74 / 20 | 33.3 / 34.1 / 34.3 / 50 | 599 / 599 | 2.1 / 3.2 / 19.9 | — | 2 / 6.44 / 0.0 |
| 20 host | 1200 | 60.0 | 56.63 / 56.34 | 16.7 / 17.4 / 17.6 / 17.8 | 682 / 0 | 1.6 / 2.4 / 9.6 | — | 2 / 3.78 / 0.0 |
| 50 guest | 1201 | 60.0 | 56.77 / 56.5 | 16.7 / 17.3 / 17.6 / 17.7 | 697 / 0 | 1.7 / 2.5 / 10.8 | — | 2 / 0.98 / 0.0 |
| 80 host | 1199 | 59.95 | 52.75 / 39.45 | 16.7 / 17.5 / 17.6 / 33 | 685 / 1 | 1.7 / 2.5 / 8 | — | 1 / 1.42 / 0.0 |
| 80 guest | 1200 | 60.0 | 56.6 / 56.5 | 16.7 / 17.5 / 17.6 / 17.7 | 693 / 0 | 1.6 / 2.3 / 5.6 | — | — |
| 100 stress host | 1200 | 60.0 | 56.68 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 677 / 0 | 1.7 / 2.7 / 10.5 | — | 2 / 24.44 / 0.0 |
| 150 reverse guest | 1200 | 60.0 | 56.71 / 56.5 | 16.7 / 17.4 / 17.6 / 17.7 | 706 / 0 | 1.5 / 2.8 / 10 | — | 2 / 13.8 / 0.0 |
| 150 both host | 1093 | 54.65 | 29.31 / 29.11 | 16.7 / 33.3 / 33.9 / 34.4 | 675 / 107 | 2.1 / 3.5 / 12.0 | — | 2 / 1.31 / 0.0 |
| 150 both guest | 1090 | 54.46 | 27.11 / 20.06 | 16.7 / 33.3 / 33.7 / 50.2 | 681 / 109 | 2 / 3.2 / 26.4 | — | — |
| Match 1 host | 3979 | 31.85 | 10.4 / 4.8 | 33.3 / 50.7 / 67.1 / 333.4 | 3347 / 2577 | 4.9 / 13.7 / 341.1 | — | 2 / 9.3 / 116.56 |
| Match 1 guest | 4001 | 31.89 | 10.86 / 5.27 | 33.3 / 50.5 / 66.8 / 300 | 3392 / 2605 | 4.8 / 12.7 / 232.3 | — | — |
| Match 2 host | 4076 | 32.57 | 13.7 / 9.07 | 33.3 / 50 / 66.6 / 166.6 | 3541 / 2871 | 4.1 / 7.7 / 117.5 | — | 2 / 9.78 / 0.0 |
| Match 2 guest | 4109 | 32.65 | 14.02 / 9.67 | 33.3 / 50 / 66.3 / 166.7 | 3550 / 2898 | 4.1 / 7.6 / 83.8 | — | — |
| 80 blocked guest | 594 | 29.55 | 16.36 / 8.57 | 33.3 / 34.2 / 50 / 116.7 | 594 / 594 | 2.8 / 3.7 / 11.1 | — | 1 / 0.62 / 0.0 |
| Retest 1 host | 4069 | 32.89 | 12.43 / 6.51 | 33.3 / 50 / 51.1 / 201 | 3590 / 2963 | 4.4 / 10.1 / 143.6 | — | 2 / 14.48 / 0.0 |
| Retest 1 guest | 4072 | 32.87 | 12.52 / 7.89 | 33.3 / 50 / 51.1 / 150.2 | 3571 / 2951 | 4.6 / 10.1 / 130.7 | — | — |

## Reproduction

Use the same harness and the corresponding production HTML for both sides of a comparison. Set `GAME_FILE` to a saved standalone for alternate builds. Check `replay.mismatch` for -1 and verify equal frame counts. The runner reports an error on divergence. Separate query tests from traces and uninstrumented pacing runs. Run sequentially. Record `pmset -g ps`, `pmset -g`, display configuration and last sleep and wake times alongside each report on macOS.

```sh
npm run standalone
DURATION=18 RECORD=/tmp/route.json REPORT=/tmp/pilot.json node tools/retina.mjs auto
REPLAY=/tmp/route.json STALLS=1 PAGING=1 HEAP=1 TIMERS=isolated PROFILE=1 REPORT=/tmp/timing.json node tools/retina.mjs auto
REPLAY=/tmp/route.json STALLS=1 PAGING=1 TRACE=1 REPORT=/tmp/trace.json node tools/retina.mjs auto
PANEL=1 DURATION=30 TRAVERSE=1 PAGING=1 STALLS=1 FOREGROUND=fullscreen TRACE=1 REPORT=/tmp/panel.json node tools/retina.mjs auto
DURATION=30 PAGING=1 REPORT=/tmp/safari.json node tools/safari.mjs
DURATION=900 TRAVERSE=1 PAGING=1 STALLS=1 FOREGROUND=fullscreen REPORT=/tmp/long.json node tools/retina.mjs auto
node tools/recovery.mjs
DURATION=20 RANGE=1 RTT=150 SPLIT=.35 LOSS=5 JITTER=15 GUEST_HZ=30 PAGING=1 REPORT=/tmp/range.json node tools/retina.mjs online-guest
ROUNDS=2 RTT=80 SPLIT=.35 LOSS=3 JITTER=9 BURST=4 PAGING=1 STALLS=1 REPORT=/tmp/duel.json node tools/retina.mjs online
GAME_ANGLE=metal GAME_FRAME_LIMIT=browser GAME_ONLINE=1 npm test -- --workers=1
```
