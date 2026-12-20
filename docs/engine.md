<!-- verified against 72727c7 on 2026-12-20 --> (uncommitted)

# Map engine

The engine lives in `src/lib/engine/` as framework-free TypeScript. `/explore` creates one map with `createMap(canvas, options)` inside `ExploreMap.svelte`; all UI state lives in `DiscoveryState`. The approved runtime look is the responsive BIG-2026 shader pair plus the ultrawide wings texture, driven by one responsive home-camera transform.

## Files

| File                                                                         | Responsibility                                                                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                                                                   | `createMap`, pointer/wheel/touch handling, hover/selection animation, responsive flights, DPR buffer sizing, rAF scheduling, public API, teardown.             |
| `renderer.ts`                                                                | WebGL context, GLSL programs, texture upload, resizable FBO targets at drawing-buffer resolution, two responsive map passes, display blit, GPU index readback. |
| `camera.ts`                                                                  | Responsive home camera (`homeScale`, `homeRect`), view/limit math, screen/world projection, point and bounds framing, anchored zoom math.                      |
| `shaders/`                                                                   | Verbatim approved responsive GLSL pair, `display.glsl` (`u_view` + `u_home`), orb shader.                                                                      |
| `shaders/archive/`                                                           | Superseded static pair kept as reference only. Never imported or loaded at runtime.                                                                            |
| `orb.ts`                                                                     | One-shot WebGL render of `discovery-tide.glsl` into a cached data URL for every orb instance.                                                                  |
| `tiles.ts`, `relief.ts`, `masks.worker.ts`, `mask-graph.ts`, `refinement.ts` | Opt-in prototype mask/tile refinement boundary. Not used by the responsive runtime renderer; see the deferred section.                                         |

## Approved shaders and textures

Runtime shader files are copied byte-for-byte from the approved design assets and were not modified:

- `indonesia-big-2026-responsive-relief.glsl`: 7,300 bytes, SHA-256 `c6e9948a47dc992b6c10bd5b231d2c1f6f62b8487b552f9fc928c345c4410507`
- `indonesia-big-2026-responsive-tide.glsl`: 6,835 bytes, SHA-256 `d4a4d5e37676083cefd9ee0162b740b1bdcea386c37f11f178e63c1e924b0713`

The previous static pair is archived in `src/lib/engine/shaders/archive/` as superseded reference and is never loaded: `indonesia-big-2026-moonlit-relief.glsl` (6,048 bytes, SHA-256 `9c9d58ae...`) and `indonesia-big-2026-moon-tide.glsl` (6,415 bytes, SHA-256 `43f3a1d1...`).

Static textures in `static/shaders/textures/` are unmodified approved copies:

| File                                       | Dimensions | Bytes     | SHA-256 prefix |
| ------------------------------------------ | ---------- | --------- | -------------- |
| `indonesia-big-2026-overview.png`          | 2432x1488  | 1,510,547 | `40068caf`     |
| `indonesia-big-2026-coverage-20.png`       | 3840x2304  | 1,304,638 | `98b462e5`     |
| `indonesia-big-2026-index-20.png`          | 3840x2304  | 338,892   | `2975d774`     |
| `indonesia-big-2026-boundaries-20.png`     | 3840x2304  | 2,114,157 | `1c65cf2d`     |
| `indonesia-big-2026-ultrawide-context.png` | 2304x1728  | 351,976   | `27bec16e`     |

`display.glsl` (524 bytes) is the presentation blit added in the project; `discovery-tide.glsl` (889 bytes) renders the orb. No compile workaround was needed for either approved shader on WebGL2 or WebGL1. All programs use the GLSL ES 1.00 syntax in the source files and a single fullscreen triangle (`attribute vec2 pos`, location 0).

## Responsive home camera (shader math to engine math)

The responsive shaders map each fragment through:

```glsl
vec2 cameraUV(vec2 screen){
  float aspect = u_resolution.x / u_resolution.y;
  vec2 span = vec2(max(1., aspect*.5), max(5./6., (5./3.)/aspect));
  return .5 + (screen - .5) * span;
}
```

This is exactly one uniform scale and centre on the reference 1600x960 frame:

```text
s = min(Wcss / 1600, Hcss / 800)
screenX = Wcss / 2 + (x - 800) * s
screenY = Hcss / 2 + (y - 480) * s
worldRect at zoom 1 = [800 - Wcss/(2s), 480 - Hcss/(2s), Wcss/s, Hcss/s]
```

Equivalence by aspect:

- **Aspect <= 5/3 (e.g. 3:2):** shader `span = (1, 5/3 / aspect)`. Visible reference width is 1600 and height is `1600 / aspect`, taller than 960. At 3:2 this is 1600x1066.67, extending vertically beyond the reference frame; the shader samples analytic ocean for `uv.y` outside `[0,1]`. Engine `s = W/1600` and height `H/s = 1600/aspect`.
- **5/3 < Aspect <= 2 (16:10, 5:3, 16:9):** shader `span = (1, 5/3 / aspect)`. Width is 1600; height is `1600 / aspect` (1000 at 16:10, 960 at 5:3, 900 at 16:9). At 16:9 the view is reference `[0, 30, 1600, 900]`, cropping 30 reference px (3.125% of 960, or 30 CSS px at s=1.2) from the top and bottom. Engine `s = W/1600`, `home = [0, 480 - H/(2s), 1600, H/s]`.
- **Aspect > 2 (ultrawide):** shader `span = (aspect/2, 5/6)`. Height is held at 800 reference units; width extends as `800 * aspect`, and `u_wings` supplies context outside `[0,1600]`. At 3440x1440, `s = 1.8`, the world rect is `[-155.5556, 80, 1911.1111, 800]`, and the extra `155.5556 * 1.8 = 280` CSS px on each side is wings context. The relief shader never stretches, tiles or mirrors the atlas: it remaps the wing texture horizontally outside the atlas, and the tide shader returns base pixels outside `uv` `[0,1]`, so wing pixels are never selectable.

`camera.ts` implements this once: `homeScale(W,H) = min(W/1600, H/800)`, `homeRect(W,H)` centered on `(800,480)`, and `viewForCamera` returns `{rect, camera, width, height, maxZoom, home, homeScale}`. All consumers use that view: pass uniforms, display blit, pointer inversion, wheel/pinch anchoring, focus framing, overlay projection (`discovery.project`) and tests.

### Zoom and pan semantics

- `HOME_CAMERA = {x: 800, y: 480, z: 1}`. `MAX_ZOOM = 8`.
- At zoom `z`, the visible world rect is the home rect scaled by `1/z` around `camera`: width `home.w / z`, height `home.h / z`, centred on `(camera.x, camera.y)`. Pixel scale is `s * z` in both axes.
- `limitCamera` centres the view at home for `z = 1`; above 1 it clamps the centre so the visible rect stays inside the responsive home rect (including ultrawide wing world bounds).
- Flights interpolate position with `q = (1/z - 1/a.z) / (1/b.z - 1/a.z)` and zoom geometrically. Reduced motion snaps flights, wake and light, and freezes shader time at `1.78`.
- Wheel zoom keeps the world point under the cursor fixed; pinch/drag use the same `s * z` scale. `focusBounds` fits a world bbox into an inset area using `s * z` and `focusPoint` centres a world point there.
- `Fit Indonesia` and logo reset fly to the responsive home camera `{800, 480, 1}`; the whole country is visible again for the current viewport aspect.

### Resize policy

- **At home (`camera.z <= 1.0001`):** resize cancels any flight, resets the camera to `{800, 480, 1}` and refits to the new responsive home rect. Pins/labels/cover reposition to the new reference frame (for example Full HD to QHD to Ultrawide).
- **While zoomed or panned:** resize cancels any flight, preserves `camera.x`, `camera.y` and `camera.z` (applying `limitCamera` only if the new bounds require it), preserves selection and re-renders the passes at the new buffer size/aspect. The geographic point at the viewport centre, the zoom factor and selected region stay unchanged.
- Resize triggers `dirtyScene`, buffer recomputation and target recreation when the drawing-buffer size changes. The canvas CSS layout size is independent from the backing-store size.

## Rendering pipeline

| Stage        | Target                                                                   | Program and inputs                                                                         | Notes                                                                                                                                                                                                           |
| ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pass 1       | FBO texture A, drawing-buffer size (or current target size, same aspect) | `responsive-relief.glsl`, unit 0 `u_overview`, unit 1 `u_coverage`, unit 2 `u_wings`       | `u_resolution = target size`; `u_context=1`, `u_angle=0.62`, `u_azimuth=155.77`, `u_detail=1.1`. Renders the responsive home framing (zoom 1) and re-renders only when targets are recreated.                   |
| Pass 2       | FBO texture B, same target size                                          | `responsive-tide.glsl`, unit 0 `u_content` (texture A), unit 1 `u_index`, unit 2 `u_shore` | Renders home framing at zoom 1. Runs on first frame, when selection/wake/light changes, on target recreation, and every frame while an active region's tide animates.                                           |
| Display blit | Default framebuffer, canvas backing size                                 | `display.glsl`, `u_scene`, `u_view`, `u_home`                                              | Maps screen -> world through `u_view`, then world -> responsive home screen coordinate through `u_home`; samples scene with the GL y flip. At zoom 1 `u_view == u_home` and sampling is 1:1 to the pass output. |

Pass 1/pass 2 always render the home view at zoom 1. At `z > 1` the display shader crops and magnifies the high-resolution home scene texture; this is the intentional magnification semantics for this round. Because passes re-render at the current drawing-buffer size and aspect, native 4K and DPR-scaled Retina displays get sharper home frames than the earlier fixed 1920x1152 pass, including wings context on ultrawide.

`u_coverage` gets `LINEAR_MIPMAP_LINEAR` on WebGL2 (the coverage texture is NPOT and annotated `@mipmap`); WebGL1 falls back to `LINEAR`. Overview, index, boundaries and wings are `LINEAR` with `CLAMP_TO_EDGE`. Index and boundary encodings are never mipmapped or re-encoded. Images are decoded with `imageOrientation: 'flipY'`, `colorSpaceConversion: 'none'`, `premultiplyAlpha: 'none'`, and uploaded with color-space conversion disabled. `preserveDrawingBuffer: true` keeps verification readbacks and screenshots deterministic. Context loss prevents default; restoration is not hot-reloaded.

### Pass 2 uniforms

| Uniform                | Value                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `u_resolution`         | Target width, target height                                                                                                                                                                        |
| `u_time`               | `now / 1000` seconds; frozen at `1.78` for reduced motion                                                                                                                                          |
| `u_mouse`              | Pointer world position projected into home-framing pass pixels (GL bottom-left): `((world.x-home.x)/home.w * targetW, (1 - (world.y-home.y)/home.h) * targetH)`; sentinel `-100,-100` when unknown |
| `u_region`, `u_island` | Active region and island ids. `u_region=0` when nothing is active. `u_region` is never `-1`; the engine resolves hover/selection itself.                                                           |
| `u_reveal`             | Eased wake `0..1`: 420 ms in / 580 ms out                                                                                                                                                          |
| `u_amount`             | Eased veil `0..1`: 115 ms dwell then 330 ms in / 260 ms out                                                                                                                                        |

The responsive tide shader guards `cameraUV` lookups with `uv` bounds and `shade()` with atlas `atlasAt(p)` bounds, and returns base outside `[0,1]`, so wing pixels can never resolve wrapped region ids.

### Buffer resolution, DPR and caps

The drawing buffer is CSS size times `devicePixelRatio`, clamped by a hard cap:

```text
effectiveScale = max(0.25, min(dpr, edgeCap / max(cssW, cssH), sqrt(8,294,400 / (cssW * cssH))))
buffer = round(cssW * effectiveScale) x round(cssH * effectiveScale)
edgeCap = min(3840, GL MAX_TEXTURE_SIZE, min(GL MAX_VIEWPORT_DIMS))
```

The pixel cap is 8,294,400 = 3840x2160. On this host WebGL's limits exceed 3840, so the cap is 3840 px on the longest edge and 3840x2160 pixels. Verified buffers: CSS 3840x2160 DPR1 -> 3840x2160; CSS 2560x1440 DPR1.5 -> 3840x2160; CSS 1920x1080 DPR2 -> 3840x2160; CSS 3440x1440 DPR1 -> 3440x1440. Layout and overlay geometry always use CSS pixels, never device pixels.

Motion downscaling (rendering at lower resolution during drag/flight and restoring at rest) was optional and is not implemented; the buffer stays at the capped DPR size. The existing software-renderer throttle still limits animated pass-2 redraws to about 15 fps while a region is active, and pass 1 re-renders only on target changes.

## Region picking and encoding

Index encoding is unchanged:

```text
key    = r + 256*g + 65536*b
island = floor((key + 16) / 576)
region = key - 576*island
```

- `key = 0` or `region = 0` returns `null`; valid regions are 1..514, islands start at 1.
- Pointer client coordinates convert to CSS canvas coordinates, then invert the current view with `screenToWorld(view, ...)` (the same responsive camera used by the display and overlays). GPU readback reads the index texture at `col = floor(world.x * 2.4)`, `row = floor(world.y * 2.4)` via a 1x1 FBO. Bounds checks reject `col/row` outside `[0,3840) x [0,2304)` (`ok: true, hit: null`), so wing and out-of-atlas clicks never clamp or wrap ids.
- If readback is unavailable, `options.pickFallback` runs `pickRegionByGeometry` over the quantized even-odd polygons with bbox rejection. It also rejects wing coordinates via bbox bounds.
- 226 of 514 regions span more than one island. Pointer picks preserve the exact island id at the pixel; search and pins use the region's dominant island id from metadata.
- Hover/selection timing is unchanged: active = selected or hovered; wake 420/580 ms; light waits 115 ms dwell then 330/260 ms; `u_reveal = ease(wake)`, `u_amount = ease(light)`.

## Public API

```ts
import { createMap } from '$lib/engine';

const map = createMap(canvas, {
	assetBase: '/shaders/textures',
	maxZoom: 8,
	pickFallback: (x, y) => null,
	onHover(hit) {},
	onSelect(hit) {},
	onView(view) {},
	onReady() {},
	onError(error) {},
});
```

`RegionHit = { regionId, island }`. `MapView = { rect, camera, width, height, maxZoom, home, homeScale }`. `home` is the responsive world rect at zoom 1, `homeScale` is `s`.

`MapEngine` exposes `ready`, `isReady()`, `getView()`, `project(x, y)`, `pickWorld(x, y)`, `pickClient(clientX, clientY)`, `setSelected(hit | null)`, `setHover(hit | null)`, `clearHover()`, `focusBounds(bbox, options?)`, `focusPoint(x, y, zoom, options?)`, `zoomBy(factor, options?)`, `panByViewport(dx, dy, ms?)`, `flyToCamera(camera, ms?)`, `flyHome(ms?)`, `reset(ms?)` and `destroy()`. `camera.ts` also exports `homeScale`, `homeRect`, `viewForCamera`, `screenToWorld`, `worldToScreen` and `limitCamera`; the package entry re-exports the pure camera helpers used by UI and tests.

`destroy()` cancels rAF, removes canvas/window/document/media listeners, disconnects ResizeObserver, deletes programs, textures, framebuffers and buffers, drops the renderer and calls `WEBGL_lose_context.loseContext()`.

`ExploreMap.svelte` publishes non-visual QA attributes on `main.explore`: `data-map-ready`, `data-camera="x,y,z"` (4 decimals) and `data-home-scale="s"` (4 decimals). They are derived from `discovery.mapView` and are used by the resize/DPR tests.

## Wired, adapted and deferred

| Capability                                                                     | Status in this build                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Responsive relief/tide pair + wings texture                                    | Wired verbatim at runtime. Original static pair archived and never imported.                                                                                                                                                                                 |
| Responsive home camera `s = min(W/1600, H/800)`                                | Wired into engine view, display `u_home`, picking inversion, focus framing, wheel/pinch, overlays and tests.                                                                                                                                                 |
| Drawing-buffer passes at viewport aspect, DPR cap                              | Wired. Targets resized on buffer-size changes; pass 1 re-renders on target changes; pass 2 re-renders selection/time.                                                                                                                                        |
| Pan, cursor-anchored wheel zoom, pinch, flights, reduced motion, Fit Indonesia | Wired with responsive home rect and `MAX_ZOOM = 8`.                                                                                                                                                                                                          |
| Resize at home vs resize zoomed                                                | Wired: home refits; zoomed preserves centre, zoom and selection. Verified in e2e.                                                                                                                                                                            |
| GPU index readback + CPU polygon fallback, no edge wrapping                    | Wired. Wing hover/click returns null; interior Sintang pick works at 3440x1440.                                                                                                                                                                              |
| Hover veil/tide, selection, overlays, panels, local AI                         | Wired; overlay metrics and pin rings follow `pe9hN` for desktop >=1600 CSS px, mobile `<=820px` styles unchanged.                                                                                                                                            |
| Worker masks (`masks.worker.ts`, `mask-graph.ts`)                              | Still opt-in `RefinementPipeline` only. Mask rasterizer, coast distance, small-island stamp and transferable replies were ported earlier; inland divide channel saturates because approved SVG has no regency divide polylines. Not instantiated by the map. |
| Mapzen Terrarium tiles / relief encode (`tiles.ts`, `relief.ts`)               | Still opt-in pipeline only. No tile request is made by the responsive map.                                                                                                                                                                                   |
| Zoom shaders / DEM zoom detail                                                 | Deferred by scope. Design-folder zoom shaders and QA textures are not copied, imported or wired; zoom remains magnification of the responsive home render.                                                                                                   |

### Known limits

- Zoomed views keep magnification semantics: passes always render home framing at zoom 1, so beyond 1x the display samples a magnified subrect. Home frames at 4K/DPR are sharper than before, but deep zoom does not gain local detail. Zoom-detail design is deferred until the user's design agent delivers zoom shaders/QA.
- Optional motion downscaling is not implemented; only the software-renderer pass-2 throttle applies.
- At 2560x1440 the Pen frame's Map position container is 298 px wide whereas the other three frames and q4UL7 are 252 px. The implementation follows the handoff rules and keeps 252 px at every viewport; the 212 px ruler plus label extends visually without clipping (no overflow hidden), so the frame is reported as an anomaly rather than hard-coded.
- At QHD with a 500 km ruler, the scale content (212 px bar + 14 px gap + label) is wider than the 252 px position box, matching the measured Pen layout anomaly.

## Verification notes

- `pnpm check`: clean formatting, lint and type checks.
- `pnpm build`: static client and SvelteKit server build chunks complete; adapter-static writes `build/`.
- `pnpm test:e2e`: 15 Playwright tests pass (6 existing smoke/explore tests plus 9 responsive tests). Responsive coverage includes the four reference frames, DPR 150%/200% buffers, resize while zoomed, resize at home, Fit Indonesia, ultrawide wings and edge picking, plus GPU/CPU no-wrap checks.
- Measured max pin-centre deviation from the Pen frames at DPR1: 0.008 px at 1920x1080, 0.015 px at 2560x1440, 0.014 px at 3840x2160, 0.015 px at 3440x1440. Measured ring-size deviations are at most 0.015 px.
- Measured ruler widths: 159.28 px at 1920x1080 (Pen 159), 212.38 px at 2560x1440 (Pen 212), 159.28 px at 3840x2160 (Pen 159), 119.45 px at 3440x1440 (Pen 119).
- Verified buffers: 3840x2160 at CSS 3840x2160 DPR1, CSS 2560x1440 DPR1.5 and CSS 1920x1080 DPR2.
- The opt-in worker mask boundary remains available for future zoom detail; it is intentionally not part of this round's runtime.

## Version pins

- SvelteKit `2.70.4` is the latest 2.x; the current `sv` scaffolder defaults to SvelteKit 3, so the kit line is pinned explicitly to match the requested SvelteKit 2 build.
- Svelte `5.61.1` is pinned instead of newer `5.62.0` because Svelte 5.62 emits a `{@const}` deprecation warning from SvelteKit 2's generated root during build. The build is clean on 5.61.1.
- Vite+ `1.10.0` bundles Vite core `8.4.2000` (Vite 8.4.2), Rolldown 1.4.0, Oxlint 1.97.0, Oxfmt 0.82.0, tsrs 7.1.0-rc.1 and Vitest 5.1.2. `pnpm-workspace.yaml` overrides `vite@*` to `@voidzero-dev/vite-plus-core@8.4.2000` and `vitest@*` to `5.1.2`.
- `pngjs` 7.0.0 is a build-time-only dev dependency used by `scripts/generate-geography.mjs` to sample the index texture.
