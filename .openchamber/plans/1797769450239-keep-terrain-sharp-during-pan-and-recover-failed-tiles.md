# Keep terrain sharp during pan and recover failed tiles

## Steps

Completed in `f0f0adc` (20 Dec 2026): `feat(engine): add fixed-zoom pan continuity and bounded terrain recovery`

### 1. Recover failed terrain tiles

- [x] **Retry transient tile failures.** In `tiles.ts`, give each fetch a 10-second timeout, retry once with `cache: 'reload'`, then apply per-tile exponential backoff from 400 ms up to 30 seconds. Log the tile key, attempt, cache mode, revision and error. Keep successful tiles in the decoded cache.
- [x] **Retry terrain independently of masks.** In `index.ts`, `zoom-protocol.ts`, `refinement.ts` and `masks.worker.ts`, track terrain completion for the accepted field. Retry only its elevation job after 400, 900 and 1,800 ms while the view remains current. Keep valid coverage and stop on permanent errors or budget skips.
- [x] **Protect rapid navigation.** Share pending tiles only when the abort signal matches and is still live. Check the pending entry’s identity before removing it, and reject stale worker replies.

### 2. Keep detail during pans and flights

- [x] **Retain overlapping terrain.** In `big-world.ts`, `index.ts` and `renderer.ts`, inset the crop by the local sampling radius. During fixed-zoom pans, draw detailed relief over the valid overlap in world coordinates and show coarse relief elsewhere. Update the texture, crop and step together.
- [x] **Keep borders and picking aligned.** Clip the worker mask separately from terrain. Use the home mask outside the worker field and read one region ID per pick.
- [x] **Refill during gestures.** Coalesce requests with a 110 ms throttle as the view leaves valid coverage. Prefetch animated flight destinations and reuse their requests on landing. Preserve reduced motion, the 66-tile budget and the z12 cap.

### 3. Regression coverage and recorded results

- [x] Add five tests in `e2e/zoom.spec.ts`: stationary z9 recovery, bounded permanent failure, retry across a small drag, horizontal and vertical crop crossings with a long drag and reversal, and rapid navigation with slow shared tiles followed by Fit.
- [x] Record the original checks in `docs/testing.md` under “QA record for pan continuity and terrain recovery”: `pnpm check`, `pnpm build` and all 35 Playwright tests passed at that commit. Approved shader and texture hashes stayed unchanged.

### Findings from the Barito checks (21 Dec 2026)

Tested `1bd6d57` at `http://localhost:5173/explore`, 1600 × 960 CSS px, DPR 1, with Chrome DevTools MCP and Playwright. Used real Terrarium tiles, delaying or rejecting individual requests for the failure checks. Three new regression tests in `e2e/zoom.spec.ts` reproduced the two findings below before the fixes and passed afterward.

- [x] **Recover terrain after an interrupted return to Timur with reduced motion.** Hold `10/836/515.png` while Timur’s mask arrives, press Fit, let the tile succeed at Fit, then select Timur again. Before the fix the view stayed at z7 with no error until another pan. `zoomCovered()` now checks that the latest request still owns the retained mask’s terrain job, and cancelling a scheduled retry releases its request key.

  **Verified:** The late reply was rejected and the return issued a second field request. Timur reached `local / 10 / 0.125` without another gesture. Returning before Selatan’s replacement mask arrived also recovered z10, with only the final detail accepted.

- [x] **Keep fine detail visible inside the selection during normal-motion refills.** The approved tide shader scales selected detail by `u_resolve`. The renderer now keeps `u_resolve=1` over the valid overlap of both local crops at the same zoom and step. Surrounding strips keep the 420 ms fade. Shaders and picking IDs are unchanged.

  **Verified:** During a +89 px drag, the mean absolute luminance Laplacian in the same 128 × 128 px patch inside Timur previously fell from 5.28 to 1.31. It now stays at 5.26 during refill and after settling. Live captures at +87/+89 px horizontally and +52/+54 px vertically retained the texture, eastern ridges and selected outline.

**Other acceptance results**

- **Live selections and cache:** Timur → Selatan → Timur settled at local z10 → z9 → z10, steps 0.125 → 0.25 → 0.125, each with `resolve=1` and no terrain error. Repeating after reload with a warm cache issued zero z9 or z10 requests. Three z8 prefetch requests remained.
- **Stationary recovery:** Rejecting `9/417/257.png` once or twice recovered on attempt two or three without input, with one mask request and a cleared error. Persistent failure stopped at eight attempts, unchanged from 5.5 to 7.5 seconds. A separate 430 px pan with a failed replacement tile retained the previous z10 overlap.
- **Pan and navigation:** Both threshold refills settled while held. A 1,700 px drag exhausted the original coverage; reversing restored local z10. With slow responses and each destination mask accepted before switching, both motion settings aborted the first Timur tile, fetched it again and accepted only the final Timur detail. Fit returned to the home view.

## Original investigation and agreed plan

The observations and source line numbers below describe the build before `f0f0adc`.

**Tested:** `http://localhost:5173/explore` in `Explonusa.pen` → Ideation → browser `EIM2n`, 1600 × 960 CSS px, DPR 1. Source references are from the running Vite build under `src/lib/engine/`. No app code changed.

**Two independent failures.** Fix recovery first: Barito Selatan can get stuck on the coarse z7 terrain even after the camera stops. Then fix continuity: moving just beyond the current crop drops the *entire* view to z7, even when almost every visible point already has detailed elevation. Redrawing for a new camera is normal. Dropping valid detail is not.

## Reproduce and measure

Select Barito Timur (62.13, region 341), wait for the ridges east of the selection to sharpen, then click Barito Selatan (62.04, region 332) to the west. Wait without moving. Click Timur again, let it settle, then drag horizontally from `(660,415)` to `(747,415)`, continue to `(749,415)`, hold for a second, then release without moving. Check `window.__explonusaMap.getView()` at each step. These were live readings, not target values:

| State | Camera zoom | Terrain source / tile zoom / step | Mask | Detail accepted | Terrain error |
|---|---:|---|---|---:|---|
| Timur, initial | 29.19× | local / 10 / 0.125 | worker #47 | 18 | none |
| Selatan, settled | 16.95× | mid / 7 / 1 | worker #48, then #49 | 18 | Failed to fetch |
| Timur again, held at +87 px | 29.19× | local / 10 / 0.125 | worker #50 | 19 | none |
| Same drag, held at +89 px | 29.19× | mid / 7 / 1 | home | 19 | none |
| Released, same camera | 29.19× | local / 10 / 0.125 | worker #51 | 20 | none |

`definition` was 1 even in failed states. Neither that value nor a completed border mask proves detailed terrain is present. Compare `terrainSource`, `terrainZ`, `terrainStep`, `terrainRevision`, `terrainError`, `detailAccepted`, `fieldSource`, `fieldRequested` and `resolve`.

## 1. Selatan: a failed tile prevents the entire elevation crop from loading

At this fit, the 1776 × 1066 padded field should select **z9**, not Timur's z10. `tiles.ts:251` selects the highest level that fits both the pixel dimensions and the 66-tile budget. Selatan needs 24 z9 tiles (x 417…422, y 257…260); z10 would need 77. The visual bug is **staying at z7**, not the legitimate one-level difference between fits.

- The mask arrived. The worker reported `Failed to fetch` about 10 ms later. It remained on z7 for over a minute. No worker restart or rejection was reported.
- Separate GET probes from the same browser page, not a count of worker requests: **20/24 failed** with default caching. With `cache: 'no-store'`, **24/24 returned HTTP 200** and all decoded with the app's `decodeTerrariumTile()` into 65,536 height samples each.
- Example: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/417/257.png`. Default failed in 2 ms, `no-store` succeeded, default still failed. One `cache: 'reload'` GET succeeded (66,327 bytes), then default succeeded in 2 ms. That probe refreshed this one cache entry. The page had no controlling service worker. This implicates the browser cache path in this session; it does **not** establish a specific CORS/header cause or a missing DEM. Reproduce with a simulated fetch rejection if your cache is healthy.

**Code path and fix**

1. `tiles.ts:210–238, 298–308`: one rejection from the five concurrent runners rejects `Promise.all` for the crop. Keep the decoded LRU and successful tiles. On a live request's transient fetch failure, retry the failed tile once with `cache: 'reload'` and a timeout. Bound any further retries with backoff. Do not globally disable caching, retry intentional aborts, or treat a budget skip as a network error. Log tile key, attempt, status/error and request revision.
2. `masks.worker.ts:475–546` posts masks first, then `detail` or `detailUnavailable`. `index.ts:517–614` records the error but the same view key remains deduplicated. A repaint is not a retry. Track terrain completion separately from mask completion. Allow a bounded terrain-only retry for the still-current view without another gesture or a mask rebuild. Preserve the last valid coverage; never encode missing tiles as zero elevation.
3. Check cancellation under rapid switching: `pendingTiles` shares promises by XYZ while the worker aborts the previous job. A new consumer must not inherit an aborted request. Guard cleanup by promise identity. Preserve stale-result rejection. This is a race to test, not the demonstrated cause of the stationary failure.

## 2. Pan: full-viewport containment discards useful overlap

`index.ts:268–310` uses local terrain only if `rectContains(localTerrain.rectCpu, bigView)`. `effectiveField()` independently falls back to the home mask. Both use a field padded by 5.5% per side: **88 px horizontally, 52.8 px vertically** at this size. At +89 px only one pixel column was outside the crop, but the entire map softened and the selected outline became visibly stair-stepped. No new request was made while held.

`index.ts:552–614` suppresses refinement during drag/flight, then waits 110 ms. After release, local z10 returned about 303 ms after request #51 started, followed by the ~420 ms blend. `renderer.ts:454–457, 649–685` keeps one local texture and binds one terrain source per draw. A longer fade or more padding alone just moves the problem.

**Fix:** Keep sampling the current detailed elevation in world space wherever valid. Use coarser relief only for newly exposed areas until replacement data is ready. Respect the shader's sampling radius at crop edges; do not stretch a clamped edge or freeze a screen-space image. Start a bounded, coalesced refill before coverage runs out, including during long gestures; prefetch the destination on known flights. Swap texture, crop and step together. Preserve mask/ID alignment separately and never blend picking IDs. Keep the 66-tile budget, z12 cap and reduced-motion behavior.

## Acceptance checks

- **Stationary recovery:** reject one required z9 tile once, then allow it. Without user input, Selatan reaches `local / 9 / 0.25` at this viewport, clears the error and settles at `resolve=1`. Permanent failure stays bounded, retains valid coverage and does not spin.
- **Continuity:** compare the same eastern ridges and selected edge at +87 px, +89 px held, and after release. No whole-frame blur or blocky border at the threshold. Repeat vertically at +52/+54 px, then drag more than one viewport and reverse. Only genuinely uncovered areas may refine.
- **Rapid navigation:** alternate Timur → Selatan → Timur under slow tile responses, including an aborted shared tile. Final detail matches the latest camera. Check warm and cold caches, reduced motion and return to Fit. Do not force both regencies to the same tile zoom or change coastline smoothing to mask this issue.
