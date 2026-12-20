# Keep terrain sharp during pan and recover failed tiles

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