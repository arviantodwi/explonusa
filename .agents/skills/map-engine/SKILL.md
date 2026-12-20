---
name: map-engine
description: Contract for the Explonusa WebGL map engine: approved responsive and zoom shaders/textures, two-pass pipeline, uniforms, BIG world registration and 160x camera, live worker masks, mid/local Terrarium terrain, DEM fades, region/island encoding, createMap API, DPR caps and deferred limits.
---

# Explonusa map engine

Use this skill before changing `src/lib/engine/`, region data, picking or `/explore` map wiring. Deeper prose lives in `docs/engine.md`, `docs/geography.md` and `docs/styling.md`.

## Rules

- `src/lib/engine/` is framework-free plain TypeScript. No Svelte imports or runes.
- Runtime approved look is the approved BIG-2026 responsive pair (`indonesia-big-2026-responsive-relief.glsl`, `indonesia-big-2026-responsive-tide.glsl`) for home/Fit/`z <= 1.12` and zoom pair (`indonesia-big-2026-zoom-relief.glsl`, `indonesia-big-2026-zoom-tide.glsl`) above 1.12x, plus the seven runtime PNGs in `static/shaders/textures/` (overview, coverage-20, index-20, boundaries-20, ultrawide-context, mid-relief, vertical-context). They are byte-identical approved copies; do not edit for styling/debug. The superseded static pair lives in `src/lib/engine/shaders/archive/` and is never loaded.
- The approved responsive-relief copy is 8,702 bytes SHA-256 `5af675c0...` and zoom-relief is 15,474 bytes SHA-256 `62ebd10b...`; both include the optional `u_caps` tall-viewport branch. The renderer loads `vertical-context.png` when either relief shader declares `u_caps`, binds it in the responsive pass (unit 3, fallback wings) and zoom pass (unit 5, fallback wings), and disposes it with the textures. For aspect `>= 1.6667` `extend=tall=margin=0`, so 16:9/ultrawide Fit stays pixel-unchanged; tall viewports get north/south foreign context, sky extension and margin vignette. QA JSON/textures/reference PNGs under `e2e/fixtures/zoom-qa/` are test-only; never import them from app code.
- Source design files under `/Users/arvi/Repos/Designs/exonusa` are read-only and build-time only. Never modify them or close the Pen document.
- Keep `pnpm check`, `pnpm build`, `pnpm test:e2e` green. Do not commit unless asked.

## Pipeline and switch

- `camera.z <= 1.12` (including Fit): responsive pair renders home framing at drawing-buffer size, binding optional `u_caps` (`vertical-context.png` on unit 3, fallback wings) for tall viewports; `display.glsl` maps camera rect to home rect. Fit pixels remain unchanged and match the zoom pair at Fit within ≤1/255 in parity checks; aspect `>= 1.6667` leaves the caps branch inactive.
- `camera.z > 1.12`: zoom pair renders the current camera view directly at drawing-buffer size/aspect; both passes use `u_resolution = buffer px`, `u_view = camera rect GL`, `u_zoom = camera.z`, `u_atlas = active field GL`, `u_factor = camera.z / field.z`; display is identity (`u_view = u_home = view.rect`). `MAX_ZOOM = 160`; no shader-pair crossfade (definition is 0 at 1.12x).
- Zoom relief binds `u_overview`, `u_coverage`, `u_wings`, `u_shore`, `u_terrain`, `u_crop` (GL terrain rect), `u_step`, `u_definition`, constants `u_context=1`, `u_angle=0.62`, `u_azimuth=155.77`, `u_detail=1.1`, optional `u_caps`.
- Zoom tide binds `u_content` (current relief FBO), `u_index` (field index/home fallback), `u_shore`, `u_size = [fieldW,fieldH]`, `u_region/u_island` (resolved active hit or 0; `u_mouse` pointer in view GL px), `u_reveal/u_amount`, `u_prior` (previous base or current base) + `u_priorView` + `u_resolve`, `u_old` + `u_blend`, `u_time`, `u_still` (`0` normal, `1.78` reduced/fixture). `u_blend=u_resolve=1` when settled.
- Both zoom programs can draw ordered layers of the same approved shader: common uniforms once, per-layer `u_crop/u_step/u_definition/u_terrain` (relief) or `u_atlas/u_factor/u_size/u_index/u_shore` (tide), optional world-GL `clipGl` scissored to view ∩ clip (floor/ceil, clamped target, `SCISSOR_TEST` always disabled after). A full-containment single layer uses the exact previous pixel-identical draw; partial fixed-zoom pans use coarse+local relief and home+worker tide layers.
- Context preference WebGL2 GLSL ES1.00 with WebGL1 fallback. Coverage mipmaps on WebGL2; overview, index, boundaries, wings, mid-relief, vertical context LINEAR/CLAMP; raw worker index NEAREST, shore/DEM LINEAR, all CLAMP, no mipmaps on IDs/distances. `preserveDrawingBuffer:true`.

## World, camera and georeference

- Public q4UL7 frame 1600x960 top-left (places/pins/labels/metadata/public MapView/camera q4) maps elsewhere to BIG CPU frame `[0,-64.8,1920,1152]`, centre `(960,511.2)`: `x_big=1.2*x_q4`, `y_big=1.2*y_q4-64.8`, rect widths/heights ×1.2. SVG -> BIG: `x=0.6*svgX`, `y=0.6*svgY-64.8`.
- Zoom camera BIG width `max(1920,960*W/H)/z`, height `width*H/W`, centred on requested point; equivalent to q4 home rect (`s=min(W/1600,H/800)`, centre 800,480) scaled by 1.2 and /z. Full HD Fit CPU `[0,-28.8,1920,1080]`, GL `[0,-91.2,1920,1080]`; full home CPU `[0,-127.2,1920,1152]` (CPU `[0,-64.8,1920,1152]`).
- Every CPU rect `[L,T,w,h]` -> GL `[L, 960-T-h, w, h]`. `big-world.ts` owns transforms, 5.5% field padding, containment, `intersectRects`, `insetRect`, and `terrainSamplingRadius(step)` (`15*step*footprint` local-band kernel, excluding the larger horizon march).
- EPSG:4326 exact: `lon(x)=90.953823 + x/35.46239902584`; `lat(y)=12.819196 - (y+64.8)/35.4515643003` at BIG pixel centres; Mercator only for Terrarium sampling; never warp SVG.
- Resize: home (`z <= 1.0001`) refits `{800,480,1}`; zoomed preserves camera x/y/z + selection and re-requests field/terrain for new buffer. Flights geometric in z; reduced motion snaps flights/wake/light/blend/terrain transitions and freezes time/still at `1.78`.
- Drawing buffer cap: `edgeCap=min(3840,MAX_TEXTURE_SIZE,min(MAX_VIEWPORT_DIMS))`, area 8,294,400 (3840x2160), floor 0.25 DPR. Verified 2560x1440@1.5 -> 3840x2160, 1920x1080@2 -> 3840x2160, 3840x2160@1 -> 3840x2160.

## Live worker masks and terrain

- `RefinementPipeline` lazily creates one `masks.worker.ts` above 1.12x via Vite `?worker&url` (hashed worker asset in production; dev tracks worker + deps and full-reloads on edits). Every request/reply carries `ZOOM_WORKER_PROTOCOL = 2` from `zoom-protocol.ts` (`masks`, detail-only `detail`, `detailUnavailable.retryable`); a missing/mismatched protocol reply is rejected, the worker terminated, and a fresh worker spawned once at `worker_retry=1` replaying the latest mask/detail job (second mismatch errors; QA `workerRejected`/`workerRestarts`). `mask-graph.ts` loads `src/lib/data/masks.generated.json` (7,503,523 bytes): 22,658 region parts + 154 country parts + 38 province border paths/41 open polylines, 494,494 points, quant 1/1000 BIG, tol 0.02 BIG; 8,372 tiny-islet fallbacks (1,770 dominant-island). It rasterizes all paths in view space (field rect padded 5.5%) at `round(buffer*1.11)` px capped at 2640 edge; density = `fieldWpx/(fieldRectWorldW*z)`; closes 1-px simplification cracks; stamps sub-pixel islets.
- Worker outputs one revision raw RGB8 rows north: index key `=576*island+region` (exact region/island ids, 22 stored-unit offshore ownership; region 0 never selects); shore R signed outer shore (`round(64+8*sd/density)`, inside Indonesian land negative), G internal divider distance (`round(18*dRem/density)`, 255 ocean/foreign), B 255 within domestic eligible band (`d/density<=49.25`) when nearest feature is domestic coast else 0 (frontier/foreign coast/ineligible). Renderer flips rows once, uploads `UNPACK_ALIGNMENT=1`, no color conversion; index/shore/dims/rect uploaded atomically per revision.
- Above 1.12x refinement is coverage-driven (110 ms throttle/coalesce): a fixed-zoom view is covered by an in-flight pending same-zoom containing field request OR an accepted worker field containing the view at matching zoom with either local terrain matching zoom whose valid rect contains view or terrain state pending/failed (bounded retry in progress/stopped). Refill starts as soon as a drag leaves the valid local rect and supersedes only when pending coverage/zoom is lost; resize/reset set `forceRefill`; no resend for same key or fixed-zoom pans inside valid coverage. Normal masks/detail/detailUnavailable acceptance requires latest pending id, reply rect containing current view, and pending request zoom matching current zoom; prefetch bypass accepts destination replies while flying/at landing (cleared on pointer interrupt, wheel/new flight, resize, reset, destroy). Stale replies increment `staleMaskReplies` and a rejected latest releases pending key/rect/in-flight/id. Real animated flights (`!reduced && ms > 0`, target >1.12) start mid and issue a destination prefetch immediately; reduced snaps/<=1.12 do not; landed prefetch satisfies coverage without duplicates.
- Effective field: responsive home if `z <= 1.12`; worker field if full containment or fixed-zoom same-zoom positive overlap (`intersectRects` >0); otherwise approved home masks (`index-20`+`boundaries-20`, `field.z=1`, `u_factor=z`). Picking uses one whole field per query point, never a blend: worker revision/rect inside the retained worker rect, else home index `readIndexAt(0, BIG_HOME_CPU, ...)`; GPU FBO readback with CPU `pickRegionByGeometry` fallback only when unavailable; ocean/foreign/out-of-field/wings return null, never wrapped ids.
- Mid-relief (`mid-relief.png` 4096x2458 z7 whole-home crop, `u_step=1`, crop home GL) lazy-loads on first zoom >1.12; failure falls back to overview (`u_definition=0`).
- Local DEM: worker posts masks first then streams Terrarium z8..z12 tiles under 66-tile budget, tile z = highest 8..12 with output dims ≤ field dims and tiles≤66; rect = padded field rect; step `2^(7-tileZ)`; encoder RGB height/sun/amplitude. `tiles.ts` decodes each tile PNG exactly in the worker (parse signature/IHDR/IDAT, inflate concatenated IDAT with `DecompressionStream('deflate')`, unfilter scanlines filters 0..4 for 8-bit non-interlaced 256x256 color type 2/6; read RGB directly; no `createImageBitmap`/Canvas2D) because browser color management/dithering corrupted Terrarium's R high-byte elevation (1 R LSB = 256 m). Transient tile fetch failures retry once with `cache:'reload'` + 10 s timeout, log key/attempt/cache/revision via `console.warn`, then record per-tile exponential backoff (400 ms base, 30 s cap); shared `pendingTiles` reuse only same non-aborted signal and cleanup by promise identity; intentional aborts never retry. Missing/permanently failing tiles, unsupported PNG formats or decode errors post `detailUnavailable` (retryable classified) and keep mid/overview, never zero elevation. No tile requests at Fit/z<=1.12.
- Terrain choice/partial retention: local valid rect = crop inset by `terrainSamplingRadius(step)`. Full containment uses local at any zoom; fixed-zoom (`sameZoom` ~1e-4) positive overlap keeps local/worker; zoom changes use containment semantics then mid/overview. Partial local draws coarse mid (zoomDefinition) or overview (definition0) then local scissored to view ∩ validRect; partial worker tide draws home layer (rev0, home atlas, factor z, 3840x2304) then worker clipped to field rect; full local/worker/home remains single layer pixel-identical. `u_definition=t²(3−2t)`, `t=clamp(log(z/1.12)/log(5),0,1)`; full local at5.6. Verified: West 4x mid z7 def `0.8871542` zero tile requests; Sintang8x local z8 step0.5; Badung24x local z10 step0.125.
- Terrain completion is separate from masks: retryable `detailUnavailable` schedules detail-only retry jobs after `[400,900,1800] ms` (max 3, same accepted field job/revision/pending id/key, no mask rebuild); timer validates accepted job/revision/state, matching zoom and coverage (or active prefetch bypass), does not cancel on pointer touch/drag/release or `cameraEpoch` noise, and cancels only on superseding new field request/flight/prefetch/resize/reset/destroy/accepted detail/new masks. Permanent failure stays bounded with `terrainError` recorded, coverage treats failed terrain as covered (no spin) and mid/overview remains.
- DEM/field changes: snapshot current relief into prior target if not reduced motion; `u_resolve` eases 0→1 over 420 ms, `u_priorView` = previous camera GL rect; picking/UI are immediate; prior released at settle. Reduced skips snapshot/resolve. `u_still=u_time=1.78` reduced; normal `u_still=0`.

## Region/island encoding and data

- `key=r+256g+65536b`; `island=floor((key+16)/576)`; `region=key-576*island`. Key0/region0 pick null; regions1..514; island ids up to 22688.
- Generator `scripts/generate-geography.mjs` writes `regions.generated.json` (184,788 B), `geometry.generated.json` (503,539 B, q4 compact CPU fallback) and `masks.generated.json`; keep generated 514 ids (Bintan149/Karimun148, Kabupaten Bogor161/Kota Bogor179), prototype labels, 9 spelling variants. SVG 26.7 MB never shipped.
- Exact approved data mapping, spelling variants and generator assertions are documented in `docs/geography.md`.

## API

```ts
const map = createMap(canvas, {
	assetBase: '/shaders/textures',
	maxZoom: 160,
	pickFallback: pickRegionByGeometry,
	onHover(hit) {},
	onSelect(hit) {},
	onView(view) {},
	onReady() {},
	onError(error) {},
});
```

`MapEngine`: `ready`, `isReady`, `getView`, `project`, `pickWorld`, `pickClient`, `setSelected`, `setHover`, `clearHover`, `focusBounds`, `focusPoint`, `zoomBy`, `panByViewport`, `flyToCamera`, `flyHome`, `reset`, `destroy`. `MapView` carries `rect/camera/width/height/maxZoom/home/homeScale` in q4 plus QA debug fields (`zoomMode`, `definition`, field/terrain revisions/rect/z/step, fieldAccepted/fieldRequested/staleMaskReplies/detailAccepted, workerRejected/workerRestarts, workerMid, reducedMotion, stillTime, resolve, priorActive, errors). `ExploreMap.svelte` publishes them as `data-*` attrs (`data-worker-rejected`, `data-worker-restarts`) and exposes `window.__explonusaMap` in dev only.

## Wired / deferred limits

| Subsystem                                                           | Status                                                                                                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Responsive + zoom shader pairs, wings, mid-relief, vertical context | Wired verbatim; static pair archived unloaded. No shader edits or compile workarounds.                                                                                   |
| BIG camera 1..160x, shader switch, resize policies, reduced motion  | Wired; Fit/Fit parity ≤1/255; Fit/Ruler/pe9hN home unchanged.                                                                                                            |
| Live worker masks, GPU/CPU picking, no-wrap                         | Wired; protocol 2, field-texture edge cap 2640, 5.5% padding, atomic revisions, coverage-driven refill/prefetch, partial fixed-zoom retention, stale acceptance/no-wrap. |
| Mid z7 + Terrarium z8..z12 local DEM streaming                      | Wired under 66-tile budget; exact PNG decode + reload retry/backoff; bounded terrain-only retry; no tiles at Fit/`z<=1.12`; z12 cap.                                     |
| 420 ms world-space DEM/field prior fade, localVeil, surf gating     | Wired; reduced motion freezes 1.78 and skips transitions.                                                                                                                |
| `qa-fixture.ts` dev harness                                         | Renders QA presets and Fit parity for tests; not shipped.                                                                                                                |
| Optional motion resolution downscaling                              | Not implemented (existing software pass-2 throttle only).                                                                                                                |
| Mapzen tiles deeper than z12, worker masks beyond single field cap  | Out of scope                                                                                                                                                             |

## Verify

```sh
pnpm check
pnpm build
pnpm test:e2e
```

35 Playwright tests: 15 prior smoke/explore/responsive (updated only for approved deeper focus zoom ~12.6x/12.19x and ruler 50/25/2 km) + 20 zoom tests (`e2e/zoom.spec.ts`): QA fixture renders at 1920x1080 DPR1 t=1.78 (BGhzu max24/mean≤0.040, ObV6s max141/mean≤0.046, zs9IT max114/mean≤0.581; thresholds mean≤1, channels>5≤0.01%, max≤160 due SwiftShader/Pen export residuals), Fit parity max≤1 over five sizes, live 4x mid/definition/no tiles, 8x/24x local terrain+pointer IDs319/1 and276/15, 1.12/5.6/160x transitions and Fit, corrupt-tile+mid failure fallbacks, rapid-pan stale rejection, reduced-motion freeze/normal fade, resize selection/Fit ultrawide wings, ocean/out-of-home picks, stale-worker protocol rejection/retry on `worker_retry=1`, same-camera re-request after a rejected in-flight reply, the Tana Toraja 6.5x real-tile terrain smoothness bound, tall-viewport north/south caps rendering plus 16:9 caps-off pixel identity, exact PNG tile decoder checks against pngjs samples/heights (real RGB kept tile, synthetic RGBA, corrupt/truncated rejection), plus the 1600x960 DPR1 reduced-motion recovery/continuity tests: stationary z9 transient-503 recovery with one mask rebuild, permanent-503 bounded retry/no spin on mid, terrain-only retry surviving pointer drag/release, fixed-zoom partial pan continuity across horizontal/vertical crop edges with tiny-pan no-refill and >1-viewport drag/reverse settle, and rapid same-zoom navigation under slow tiles aborting shared fetches plus reduced-motion Fit snap. Terrarium is stubbed via `e2e/helpers.ts` (synthetic tiles, HTTP 503 stubs, delayed routes, or the kept `e2e/fixtures/terrarium-toraja/` fixture). See `docs/testing.md` for metrics, Helium/Chromium fix verification, HMR/live-look checks, screenshots and limits.
