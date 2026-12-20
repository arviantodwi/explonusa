---
name: map-engine
description: Contract for the Explonusa WebGL map engine: approved responsive shaders and ultrawide wings texture, two-pass pipeline, uniforms, responsive home camera, region/island encoding, data mapping, createMap API, DPR buffer rules, and what is wired, adapted or deferred for workers, tiles and zoom detail.
---

# Explonusa map engine

Use this skill before changing `src/lib/engine/`, region data, picking or the `/explore` map wiring. Deeper prose lives in `docs/engine.md`, `docs/geography.md` and `docs/styling.md`.

## Rules

- `src/lib/engine/` is framework-free plain TypeScript. No Svelte imports or runes.
- Runtime approved look is the responsive pair `src/lib/engine/shaders/indonesia-big-2026-responsive-relief.glsl` and `indonesia-big-2026-responsive-tide.glsl` plus five textures in `static/shaders/textures/` (overview, coverage-20, index-20, boundaries-20, ultrawide-context). They are byte-identical approved copies. Do not edit them for styling, zoom or debug.
- The superseded static pair lives in `src/lib/engine/shaders/archive/` (`indonesia-big-2026-moonlit-relief.glsl`, `indonesia-big-2026-moon-tide.glsl`). Keep it as reference only; never import or load it at runtime.
- Do not wire the design-folder zoom shaders or worker/DEM zoom detail in this round. Zoom stays magnification semantics with `MAX_ZOOM = 8`. `RefinementPipeline` remains opt-in.
- Source design files under `/Users/arvi/Repos/Designs/exonusa` are read-only and build-time only. Never modify them.
- Keep `pnpm check`, `pnpm build` and `pnpm test:e2e` green. Do not commit unless asked.

## Pipeline

| Stage        | Target                                           | Program and inputs                                                                         | Notes                                                                                                                                                                                 |
| ------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pass 1       | FBO texture A, drawing-buffer size (target size) | `responsive-relief.glsl`, unit 0 `u_overview`, unit 1 `u_coverage`, unit 2 `u_wings`       | `u_resolution = target size`; `u_context=1`, `u_angle=0.62`, `u_azimuth=155.77`, `u_detail=1.1`. Renders the responsive home framing (zoom 1); re-renders when targets are recreated. |
| Pass 2       | FBO texture B, same target size                  | `responsive-tide.glsl`, unit 0 `u_content` (texture A), unit 1 `u_index`, unit 2 `u_shore` | Renders home framing at zoom 1. Runs on first frame, selection/wake/light changes, target recreation and while an active region's tide animates.                                      |
| Display blit | Default framebuffer, canvas backing size         | `display.glsl`, `u_scene`, `u_view`, `u_home`                                              | Screen -> world via `u_view`; world -> responsive home screen coordinate via `u_home`; sample scene with GL y flip. At zoom 1 `u_view == u_home`, so the blit is 1:1.                 |

Context preference is WebGL2 with GLSL ES 1.00 shaders; WebGL1 is the fallback. Coverage gets mipmaps on WebGL2 (NPOT `@mipmap`); WebGL1 uses LINEAR. Overview, index, boundaries and wings are LINEAR with CLAMP_TO_EDGE. Index/boundary encodings are never mipmapped or re-encoded. Images upload with `imageOrientation: 'flipY'`, `colorSpaceConversion: 'none'`, `premultiplyAlpha: 'none'`. `preserveDrawingBuffer` is true for deterministic screenshots/readbacks.

### Pass 2 uniforms

| Uniform                | Value                                                                                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `u_resolution`         | Target width, target height                                                                                                                                                               |
| `u_time`               | `now / 1000` seconds; frozen at `1.78` for reduced motion                                                                                                                                 |
| `u_mouse`              | Pointer world projected into home-framing pass pixels (GL bottom-left): `((world.x-home.x)/home.w * targetW, (1 - (world.y-home.y)/home.h) * targetH)`; sentinel `-100,-100` when unknown |
| `u_region`, `u_island` | Active region/island ids; `u_region=0` when nothing is active. `u_region` is never `-1`; engine resolves hover/selection.                                                                 |
| `u_reveal`             | Eased wake `0..1`: 420 ms in / 580 ms out                                                                                                                                                 |
| `u_amount`             | Eased veil `0..1`: 115 ms dwell then 330 ms in / 260 ms out                                                                                                                               |

## Responsive home camera

- World is still the Pen q4UL7 1600x960 frame, top-left origin. Approved SVG `world = svg * 0.5`. Index/boundary textures are 3840x2304; atlas pixel `floor(world * 2.4)`.
- Home camera for CSS viewport `W x H`: `s = min(W / 1600, H / 800)`, centre `(800, 480)`. `homeRect = [800 - W/(2s), 480 - H/(2s), W/s, H/s]`.
- This matches the shaders' `cameraUV(screen) = .5 + (screen-.5)*span`, `span = (max(1,aspect/2), max(5/6,(5/3)/aspect))`:
  - Aspect <= 5/3: width 1600, height `1600/aspect` (3:2 -> 1600x1066.67, vertical extension is analytic ocean; 5:3 -> full 1600x960).
  - 5/3 < Aspect <= 2: width 1600, height `1600/aspect` (16:9 -> `[0,30,1600,900]`, cropping 3.125% top/bottom).
  - Aspect > 2: height 800, width `800*aspect`; wings extend sides. At 3440x1440 `s=1.8`, world rect `[-155.5556,80,1911.1111,800]` (280 CSS px wings per side).
- At zoom `z`, visible rect is `homeRect / z` around `camera`, pixel scale `s*z`. `limitCamera` fixes centre at home for `z=1` and clamps panning inside home at `z>1`. `MAX_ZOOM=8`.
- `MapView` carries `{rect, camera, width, height, maxZoom, home, homeScale}`. Camera, display, picking, focus/wheel/pinch, overlays (`discovery.project`) and tests all use it.
- Resize: at home (`z <= 1.0001`) cancel flight and refit to `{800,480,1}` for the new aspect; while zoomed/panned cancel flight and preserve `camera.x/y/z`, selection and geographic centre (only `limitCamera` clamp if needed). Buffer targets recreate on buffer-size change.
- Reduced motion snaps flights/wake/light and freezes shader time.

## Buffer resolution and caps

```text
effectiveScale = max(0.25, min(dpr, edgeCap/max(W,H), sqrt(8,294,400/(W*H))))
buffer = round(W*scale) x round(H*scale)
edgeCap = min(3840, GL MAX_TEXTURE_SIZE, min(GL MAX_VIEWPORT_DIMS))
```

Caps: 3840 px longest edge and 8,294,400 pixels (3840x2160), further clamped by GL limits. Verified: 3840x2160 CSS DPR1 -> 3840x2160; 2560x1440 CSS DPR1.5 -> 3840x2160; 1920x1080 CSS DPR2 -> 3840x2160; 3440x1440 DPR1 -> 3440x1440. Layout/overlays use CSS pixels. Optional motion downscaling is not implemented; the prior software-renderer pass-2 throttle (~15 fps while active) remains.

## Region and island encoding

```text
key = r + 256*g + 65536*b
island = floor((key + 16) / 576)
region = key - 576*island
```

- `key=0` or `region=0` picks nothing. Regions 1..514; islands start at 1 (texture pixels reach 22688).
- Ids follow prototype `names[]` order, not SVG path order. 226 regions span multiple island ids; pointer picks keep the exact pixel island id; search/library uses dominant metadata island.
- GPU picking: invert current responsive view (`screenToWorld`) to world, bounds-check `col/row` inside `[0,3840)x[0,2304)`, attach index texture to 1x1 FBO, `readPixels(col, 2303 - floor(world.y*2.4))`. Outside atlas (wings) returns `ok:true, hit:null`; ids never clamp or wrap across edges.
- CPU fallback `pickRegionByGeometry(x,y)` is even-odd over quantized generated rings; bbox rejection also rejects wings.
- Tide shader guards `cameraUV` and `atlasAt` bounds and ignores wing pixels for selection.

## Verified data mapping

`scripts/generate-geography.mjs` proves: 514 SVG regions -> unique index ids 1..514 (58,923 primary interior votes, minimum 63 per region), all 514 prototype names match approved SVG labels after normalization, 9 exact spelling variants recorded. Bintan `region-21-01` = id 149 and Karimun `region-21-02` = id 148; Kabupaten Bogor `region-32-01` = 161 and Kota Bogor `region-32-71` = 179. Generated `regions.generated.json` 184,788 bytes; `geometry.generated.json` 503,539 bytes (46,946 points, 7,742 rings, quant 0.1 world px, 0.35 px tolerance). The 26.7 MB SVG is never shipped.

## API

```ts
const map = createMap(canvas, {
	assetBase: '/shaders/textures',
	maxZoom: 8,
	pickFallback: pickRegionByGeometry,
	onHover: (hit) => {},
	onSelect: (hit) => {},
	onView: (view) => {},
	onReady: () => {},
	onError: (error) => {},
});
```

`RegionHit = { regionId, island }`. `MapView` includes `home` and `homeScale`. `MapEngine` exposes `ready`, `isReady`, `getView`, `project`, `pickWorld`, `pickClient`, `setSelected`, `setHover`, `clearHover`, `focusBounds`, `focusPoint`, `zoomBy`, `panByViewport`, `flyToCamera`, `flyHome`, `reset`, `destroy`.

Pointer handling lives in the engine: drag, two-finger pinch/pan, cursor-anchored wheel zoom, hover pick, click select. `ExploreMap.svelte` adds keyboard shortcuts (arrows, `+`/`=`/`-`, `Home`, `Escape`, `/`, Cmd/Ctrl+K) and publishes `data-camera`/`data-home-scale` QA attributes. One Vite+ dev server per project.

## Wired, adapted and deferred

| Subsystem                                                            | Status                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsive relief/tide pair + wings texture                          | Wired verbatim; static pair archived and unloaded. No shader modifications; no compile workaround needed.                                                                                                                                                                         |
| Responsive home camera and DPR buffer passes                         | Wired. Pass 1/2 render home view at target size/aspect; display maps camera rect into `u_home`.                                                                                                                                                                                   |
| Pan, wheel/pinch zoom, fit, flights, reduced motion, resize policies | Wired with magnification semantics and `MAX_ZOOM=8`.                                                                                                                                                                                                                              |
| GPU readback + CPU fallback + no edge wrapping                       | Wired; verified at 1600, 1920, 2560, 3440, 3840 and DPR buffers.                                                                                                                                                                                                                  |
| Desktop `pe9hN` UI rules                                             | Wired: inset clamp, header/bottom/composer, label clamp+tracking, pin/card scale, projected ruler, text/credit anchors. Existing `<=820px` mobile styles preserved.                                                                                                               |
| Worker masks / Mapzen tiles / relief encode (`RefinementPipeline`)   | Opt-in only, unchanged in this round. Mask worker and tile detail port exist in `masks.worker.ts`, `tiles.ts`, `relief.ts`, `mask-graph.ts`, `refinement.ts`; not instantiated by map, no tile requests at runtime. `divide` is empty (approved SVG has no regency divide lines). |
| Zoom shaders / DEM zoom detail                                       | Deferred by scope. Design-folder zoom shaders/textures are not copied or wired. Zoom >1 magnifies the home render; optional motion downscale not implemented.                                                                                                                     |

## Verify

```sh
pnpm check
pnpm build
pnpm test:e2e
```

Playwright suite has 15 tests: 6 existing q4UL7 smoke/explore tests and 9 responsive tests covering four Pen frames (`D1JdwJ`, `PtrnB`, `fcLEM`, `k6Cz7l`) including all 14 pin centers/ring sizes, nav/search/composer/tools/position/credits/labels/ruler, live WebGL pixels and former flat-bar areas, wings brightness at 3440x1440; DPR 150%/200% buffers; resize while zoomed (centre/zoom/selection preserved), resize at home refit, Fit Indonesia; ultrawide wing no-wrap and CPU fallback. Measured max pin deviation 0.015 px; ruler widths 159.28/212.38/159.28/119.45 px against Pen 159/212/159/119. See `docs/engine.md` and `docs/testing.md` for full QA notes and screenshot paths.
