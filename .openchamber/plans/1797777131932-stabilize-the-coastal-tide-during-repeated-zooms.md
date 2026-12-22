# Stabilize the coastal tide during repeated zooms

**Coding handoff.** Tested the live `/explore` build in `Explonusa.pen` → Ideation → `EIM2n`, 1600 × 960, DPR 1. Paths below are relative to `src/lib/engine/` in the app. No app or design shader files were changed.

**Goal:** Keep the breakers attached to the same headlands while zooming. The waves should keep rolling, not flash, slide sideways or jump to a different outline. Preserve the existing island-wide effect, selection and terrain. There are two independent problems: the shader moves its noise pattern with camera zoom, and the renderer swaps shoreline masks abruptly. Rapid wheel input also queues obsolete mask work.

## Steps

- [x] Stabilize the zoom surf with two fixed world-space scales, leaving Fit unchanged.
- [x] Retain paired shoreline fields and feather the registered coastline for relief and tide.
- [x] Coalesce mask work to one running job and the latest target, preserving prefetch and retries.
- [x] Verify the repeated zooms, coverage, selection, terrain, motion and performance checks below.

**Verification, 2026-12-22:** All 74 browser tests, static checks, documentation checks and production build passed after the GPT-6.2 Sol review fixes. On WebGL 1 and 2, the live frozen-clock Badung test measured a mean absolute green change of 36.69 before and 1.60 after a 1.0003× zoom on one worker revision. The test followed bright cyan pixels with under 0.07 px displacement. Releasing the clock restored motion.

Chrome 159 on an M1 Pro averaged 16.7 ms between animation frames before and after. Mean GPU time during continuous zoom rose from 7.40 to 8.18 ms at DPR 1 and from 12.47 to 13.64 ms at DPR 2. The repeated 2× steps cost 2.66 to 5.91 ms and 6.68 to 8.60 ms respectively. The normal and 380 ms delayed replays kept worker coverage and settled at the requested zoom. The 390 × 844 check used the same desktop GPU. Physical mobile GPU performance remains unverified.

## Repeatable case: Badung, Bali

1. Select Badung (51.03, region 276, island 15). To locate it in this build, run `window.__explonusaMap.flyToCamera({x:715.0454,y:637.809,z:24},0)`, wait for the map, then click `(805,510)` CSS px. The selection settles at 37.604×. Watch the west coast near `(590,442)`, away from the selection wash.
2. With the pointer there, zoom out to 18.802×, back to 37.604×, then to 75.208× and back. Repeat. In the wheel handler, `deltaY = ±Math.log(2)/0.0028` in pixel mode gives a 2× step. Also try a burst: `[160,160,-160,-160]` repeated three times at 95 ms intervals.
3. Sample `window.__explonusaMap.getView()` each animation frame. Record `camera.z`, `fieldSource`, `fieldZ`, `fieldRevision`, `fieldRequested`, `fieldAccepted`, `staleMaskReplies` and `resolve`. Compare the same **world point**, not just a fixed screen crop. Watch both the fine foam pattern and the shape of the shoreline.

## 1. Stop the foam flickering even with a single mask

**Observed:** In a 360 × 180 crop at `(410,352)`, two consecutive frames at 47.632× and 46.167× had 1,119 then 572 cyan pixels (G > 115, G − R > 60, B > 145). Both used the same worker mask #12 at 37.60×. The surf changed along the coast even without a mask swap. The crop count alone includes camera motion, so I also isolated the shader below.

**Cause:** `shaders/indonesia-big-2026-zoom-tide.glsl:139–168, 232–264` calls `surf(p * (scale/local), d, time)`. `p` is an absolute BIG world coordinate. Near Bali, `p ≈ (852,268)` and `local = 1` above 18×. A zoom change of just 0.1 shifts the input by about `(85,27)` noise units at the *same geographic point*. This changes current, phase, reef, spray and brightness at once. Freezing time or easing `u_reveal` does not solve it.

**Recommended patch:** Keep `d` and its `u_factor` conversion, eligibility, fade, island checks and clock. Replace only the zoom shader's `tideScale` / `glow` computation. Sample two fixed world-space scales and blend their **colors**, not their coordinates. The first scale matches the Fit shader's `1/.56`.

```glsl
float s = scale / local;
float level = log2(max(1.0, s * 0.56));
float s0 = exp2(floor(level)) / 0.56;
float w = smoothstep(0.0, 1.0, fract(level));
float t = u_still > 0.0 ? u_still : u_time;
vec3 glow = mix(surf(p * s0, d, t), surf(p * (2.0 * s0), d, t), w);
```

The upper sample becomes the lower one at the next octave. Do not use the camera center, atlas origin or field revision as the noise origin. Keep the existing early exits so the second evaluation is limited to eligible surf. Profile GPU time on mobile and check crest contrast at half-blend. Leave the responsive Fit shader unchanged; check continuity around 1.12×.

**Isolated WebGL A/B, not an end-to-end production benchmark:** Ran the served `surf()` and noise helpers on a detached WebGL canvas. 201 × 16 samples, `p = (852.35,267.65) + (1,-0.8) * (column-100) * 0.016`, `d = row + 0.5`, zero-based. Over 31 frames, `u=i/30`, `z=37.6039933444 * exp2(u*u*(3-2*u))`. Measured mean absolute consecutive-frame green-channel change in 8-bit values. No masks, terrain, picking or camera reprojection in this test.

| Test | Existing | Fixed-scale blend |
|---|---:|---:|
| Zoom, time frozen at 1.78 s | 31.765 | 1.193 |
| Zoom, time = 1.78 + i/60 s | 31.573 | 1.431 |
| No zoom, time advancing | 0.753 | 0.933 |

The frozen-time variation fell about 96%. This was not achieved by dimming: mean green in that run was 61.26 vs 65.90. Verify the full composition and performance in the app before shipping.

## 2. Keep the shoreline from jumping between masks

**Live trace, one wheel step out:**

| Time | Camera | Actual shoreline field |
|---:|---:|---|
| 2 ms | 37.60× | worker #2, 37.60× |
| 69 ms | 33.12× | home, 1× |
| 252 ms | 18.80× | home, 1× |
| 319 ms | 18.80× | worker #3, 18.80× |

The outline changes again **after the camera stops**. On zoom-in I also saw a prefetched destination replace the old field before the tighter crop covered the current view. The terrain resolve cannot hide this: the tide shader blends prior land in `main()` and applies `shade()` afterward.

- `index.ts` → `effectiveField()` and `buildTideLayers()` allow partial coverage only at the same zoom. Zooming out beyond the 5.5% margin can discard nearly all usable detail just because a strip is uncovered. `handleMasks()` immediately promotes a destination prefetch. `renderer.ts:456–463` deletes the previous index and shore textures.
- **Keep displayed and incoming fields separate.** Retain a bounded pair of matched `{index, shore, rect, size, z, revision}` records. Allow overlap across zoom levels, not just equal zoom. Prefer the valid displayed field until the destination is useful; use a coarser source only where neither detailed field covers the point. Retire superseded textures promptly.
- Register each sample with its own world rect and `camera.z / field.z`. Use the same coastline choice for zoom relief and surf. In overlap, feather the **visual** transition over a small valid margin, including room for `swellRoom()` taps. Avoid two bright outlines: reconcile signed distances in common units where ownership agrees, or transition only the surf contribution. Do not crossfade the entire scene, raw packed IDs or pointer picks. Keep nearest index, linear shore, blue eligibility, foreign-coast exclusion and the worker's 22-unit offshore limit. A hard scissor alone leaves a visible seam.

## 3. Coalesce repeated wheel targets

During the 12-event burst, requests rose from #8 to #20. The active field alternated between worker #8 and home three times. The camera was at 48.34× by 1.52 s, but #20 did not display until 2.92 s. `staleMaskReplies` rose to 18; this counts rejected replies, **not** 18 separate jobs.

`flightTo()` prefetches on every flight, `refinement.ts::requestMasks()` posts every job, and `masks.worker.ts` rasterizes and computes the distance field synchronously. Rejecting stale results protects correctness but does not recover the time spent computing them. Allow one active mask computation plus one replaceable latest target. Dispatch the newest pending target when the active mask finishes or errors, without waiting for elevation downloads. Preserve revision guards, detail retries and click-to-focus prefetch. Do not wait until pointer-up to draw the tide.

## Acceptance

- Freeze only the surf clock at 1.78 s, keep zoom animation enabled and hold one mask revision. Small zoom changes must not reshuffle bright patches along the coast. Then restore time and verify continuous moving breakers at rest and in motion.
- Repeat both wheel tests with fast and delayed worker replies. No whole-coast flash to home while valid local coverage exists, no rectangular seam, doubled line or late pop at rest. The latest camera wins without a backlog of superseded jobs.
- Check Badung's narrow neck, nearby smaller islands, another coastal city, and a foreign shoreline. No surf on the wrong island or inland border. Preserve hit tests, terrain detail, Fit, reduced motion and selection changes. Compare frame time before and after at DPR 1 and 2.
