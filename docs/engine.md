<!-- verified against 0000000 on 2026-12-20 --> (uncommitted)

# Map engine

The engine lives in `src/lib/engine/` as framework-free TypeScript. `/explore` creates one map with `createMap(canvas, options)` inside `ExploreMap.svelte`; all UI state lives in `DiscoveryState`.

## Files

| File              | Responsibility                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`        | `createMap`, pointer/wheel/touch handling, hover/selection animation, flights, rAF scheduling, public API, teardown.                            |
| `renderer.ts`     | WebGL context, GLSL programs, texture upload, FBO targets, two map passes, display blit, GPU index readback.                                    |
| `camera.ts`       | World constants, view/limit math, screen/world projection, point and bounds framing, anchored zoom math.                                        |
| `shaders/`        | Verbatim approved GLSL (`indonesia-big-2026-moonlit-relief.glsl`, `indonesia-big-2026-moon-tide.glsl`), orb shader, and the new `display.glsl`. |
| `orb.ts`          | One-shot WebGL render of `discovery-tide.glsl` into a cached data URL for every orb instance.                                                   |
| `tiles.ts`        | Opt-in Mapzen Terrarium fetch, 150-tile LRU cache, decode and view resampling.                                                                  |
| `relief.ts`       | Opt-in blur and RGB relief encoder ported from the prototype worker.                                                                            |
| `masks.worker.ts` | Opt-in module worker for scanline region masks, coast distance, small-island stamps and detail replies.                                         |
| `mask-graph.ts`   | Adapter from generated region geometry to the worker's graph shape.                                                                             |
| `refinement.ts`   | `RefinementPipeline` class, the clean boundary around the worker; not instantiated by the map.                                                  |

## Approved shaders and textures

The two approved shader files are copied byte-for-byte from `/Users/arvi/Repos/Designs/exonusa/assets/shaders/` and were not modified:

- `indonesia-big-2026-moonlit-relief.glsl`: 6,048 bytes, SHA-256 `9c9d58aeae050f2ee7acbb311b398ac21320e440964baf03b75f8c6ff8d8d70c`
- `indonesia-big-2026-moon-tide.glsl`: 6,415 bytes, SHA-256 `43f3a1d10eb657b359b24deed6740cc6ad4990a0860027e027dedbf53f43f096`

Static textures in `static/shaders/textures/` are unmodified copies:

| File                                   | Dimensions | Bytes     | SHA-256 prefix |
| -------------------------------------- | ---------- | --------- | -------------- |
| `indonesia-big-2026-overview.png`      | 2432x1488  | 1,510,547 | `40068caf`     |
| `indonesia-big-2026-coverage-20.png`   | 3840x2304  | 1,304,638 | `98b462e5`     |
| `indonesia-big-2026-index-20.png`      | 3840x2304  | 338,892   | `2975d774`     |
| `indonesia-big-2026-boundaries-20.png` | 3840x2304  | 2,114,157 | `1c65cf2d`     |

`display.glsl` (453 bytes) and `discovery-tide.glsl` (889 bytes) are the only shader additions. No compile workaround was needed for either approved shader on WebGL2 or WebGL1. All programs use the GLSL ES 1.00 syntax in the source files and a single fullscreen triangle (`attribute vec2 pos`, locations 0).

## Rendering pipeline

1. **Relief pass.** `u_overview` is bound to unit 0 and `u_coverage` to unit 1. `u_resolution = (1920, 1152)`, `u_context = 1`, `u_angle = 0.62`, `u_azimuth = 155.77`, `u_detail = 1.1`. Output goes to a 1920x1152 RGBA8 texture (`content`) attached to an FBO. It renders once after textures load; pass 1 has no camera, pointer or time dependency.
2. **Tide/veil pass.** `u_content` is the pass 1 texture on unit 0, `u_index` on unit 1, `u_shore` (boundaries texture) on unit 2. Output goes to a second 1920x1152 RGBA8 texture (`scene`). Uniforms: `u_resolution`, `u_time`, `u_mouse`, `u_region`, `u_island`, `u_reveal`, `u_amount`. It runs on the first frame, whenever the region/wake/light state changes, while a flight is running, and every frame while an active region's tide animates.
3. **Display blit.** `display.glsl` maps each fragment to `world = u_view.xy + vec2(gl_FragCoord.x / u_resolution.x, 1 - gl_FragCoord.y / u_resolution.y) * u_view.zw`, then samples `scene` at `(world.x / 1600, 1 - world.y / 960)`. Outside `[0,1]` it outputs `#040A15`. It is the only pass that knows about the camera. The default framebuffer is sized to CSS pixels times `min(devicePixelRatio, 2, 2880 / max(cssWidth, cssHeight))`.

WebGL2 is requested first because the 3840x2304 coverage texture is NPOT and its `@mipmap` annotation needs mipmaps, which WebGL1 cannot generate for NPOT textures. WebGL2 accepts the GLSL ES 1.00 shaders unchanged and coverage gets `LINEAR_MIPMAP_LINEAR`; on a WebGL1 fallback coverage uses `LINEAR`. Index and boundary channels are never mipmapped or re-encoded. Images are decoded with `imageOrientation: 'flipY'`, `colorSpaceConversion: 'none'`, `premultiplyAlpha: 'none'`, and uploaded with color-space conversion disabled.

`preserveDrawingBuffer: true` is intentional so screenshots and verification reads see the presented frame. The context is created with `alpha: false`, no depth, no stencil and no antialiasing. Losing the context prevents default; restore is not hot-reloaded and requires a reload.

## Coordinate frame and camera

- World is 1600x960, top-left origin, matching the Pen q4UL7 frame. Approved SVG coordinates are exactly twice world coordinates (`world = svg * 0.5`).
- Shader textures cover the home frame. Texture pixel coordinates for world `(x, y)` are `floor(x * 2.4), floor(y * 2.4)` because 3840/1600 = 2304/960 = 2.4.
- Shader home UV from world: `u = x / 1600`, `v = 1 - y / 960`.
- Camera is `{ x, y, z }`. At zoom `z` and viewport ratio `r`, visible width is `max(1600, 960 * r) / z` and height is `width / r`. On a 1600x960 viewport at `z = 1` the view is exactly `[0, 0, 1600, 960]`.
- `limitCamera` keeps the 1600x960 home frame clamped inside the view; when the view is wider or taller than the frame (aspect mismatch at `z = 1`) the camera stays centred on that axis. `MAX_ZOOM` is 8.
- Flights interpolate position with `q = (1/z - 1/a.z) / (1/b.z - 1/a.z)` and zoom geometrically, matching the prototype. Reduced motion snaps flights, wake and light to their target and freezes `u_time` at `1.78`.
- `focusBounds` fits a bbox into an inset area (excluding the panel) and clamps zoom. `focusPoint` centres a world point in the inset area. `zoomBy` keeps the world point under the cursor or viewport centre fixed.
- Input: pointer drag and two-finger pinch/pan, wheel zoom anchored at the cursor (`exp(-clamp(deltaY * factor, -0.85, 0.85))` with line/page modifiers), hover pick when not dragging/flying, click select on pointer-up with less than 5 px movement. Pointer capture is used for drags.
- Keyboard is handled in `ExploreMap.svelte`: arrows pan by 16% of the view in 200 ms, `+`/`=`/`-` zoom by 1.8, `Home` calls fit, `Escape` walks back through detail, panel and selection, `/` focuses search and `Cmd/Ctrl+K` focuses search from anywhere.

## Region picking and encoding

GPU readback is the primary picker. The engine attaches the index texture to a 1x1 framebuffer and reads one RGBA pixel; OpenGL's bottom-left row is converted with `glY = 2304 - 1 - floor(world.y * 2.4)`.

```text
key    = r + 256*g + 65536*b
island = floor((key + 16) / 576)
region = key - 576*island
```

- `key = 0` or `region = 0` returns `null`.
- Valid regions are 1..514; valid islands start at 1 (pixels in the texture reach island 22688; the shader annotation's range -1..22700 is an upper bound).
- 226 of the 514 regions have pixels on more than one island. Pointer picks keep the exact island id from the pixel so the tide applies to the right landmass. Search and pins use the region's dominant island id stored in metadata.
- If GPU readback fails, or there is no renderer, the engine calls `options.pickFallback`. `/explore` passes `pickRegionByGeometry` from `src/lib/data/regions.ts`, an even-odd point-in-polygon test over the compact generated rings with bbox rejection.
- Clicking the same region again clears selection. Clicking ocean clears selection. Selecting a region flies the camera to its bbox with a panel-aware inset.

Hover/selection timing follows the prototype: active region = selected or hovered; wake approaches 1 in 420 ms and 0 in 580 ms; light waits for 115 ms dwell then approaches 1 in 330 ms and 0 in 260 ms. `u_reveal = ease(wake)`, `u_amount = ease(light)`. Active region ids are passed explicitly to pass 2; when no region is active, `u_region = 0` and `u_island = 0`. `u_mouse` is still updated from the pointer world position mapped into pass pixels for parity with `@mouse`, but explicit region uniforms are authoritative.

## Public API

```ts
import { createMap } from '$lib/engine';

const map = createMap(canvas, {
	assetBase: '/shaders/textures',
	maxZoom: 8,
	initialCamera: { x: 800, y: 480, z: 1 },
	pickFallback: (x, y) => null,
	onHover(hit) {},
	onSelect(hit) {},
	onView(view) {},
	onReady() {},
	onError(error) {},
});
```

`RegionHit = { regionId: number; island: number }`. `MapView = { rect: [x, y, w, h], camera, width, height, maxZoom }`.

`MapEngine` exposes `ready` (Promise), `isReady()`, `getView()`, `project(x, y)`, `pickWorld(x, y)`, `pickClient(clientX, clientY)`, `setSelected(hit | null)`, `setHover(hit | null)`, `clearHover()`, `focusBounds(bbox, options?)`, `focusPoint(x, y, zoom, options?)`, `zoomBy(factor, options?)`, `panByViewport(dx, dy, ms?)`, `flyToCamera(camera, ms?)`, `flyHome(ms?)`, `reset(ms?)` and `destroy()`.

`destroy()` cancels the animation frame, removes all canvas/window/document/media listeners, disconnects ResizeObserver, deletes programs, textures, framebuffers and buffers, drops the renderer and calls `WEBGL_lose_context.loseContext()`. A destroyed engine ignores further callbacks.

## What is wired, adapted, stubbed or not wired

| Prototype capability                                                              | Status in this build                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Moonlit relief pass 1 into texture                                                | Wired exactly. Shader and textures unchanged.                                                                                                                                                                                                                                                                                                                                                                      |
| Moon-tide/veil pass 2 reading pass 1                                              | Wired exactly with `u_mouse`, `u_region`, `u_island`, `u_amount`, `u_reveal`, `u_time`. No prior-frame resolve because the approved shader has no such uniforms.                                                                                                                                                                                                                                                   |
| Camera, pan, wheel zoom anchored at cursor, pinch, fit, flights, reduced motion   | Wired over the 1600x960 Pen world.                                                                                                                                                                                                                                                                                                                                                                                 |
| GPU index picking and CPU point-in-polygon fallback                               | Wired and used.                                                                                                                                                                                                                                                                                                                                                                                                    |
| Hover/selection wake, dwell, light and tide animation                             | Wired with the prototype timings. Software renderers throttle scene redraws to about 15 fps.                                                                                                                                                                                                                                                                                                                       |
| Curated guides, towns, pins, island labels, search, local AI matcher, saved/trips | Wired in Svelte components and `DiscoveryState`; see `docs/architecture.md`.                                                                                                                                                                                                                                                                                                                                       |
| Worker masks (`#compute` port)                                                    | Ported as a module worker behind `RefinementPipeline`. It rasterizes region ids, computes coast distance, preserves tiny islands, encodes the prototype RGB id/distance bytes, and posts transferable buffers. Inland divide distance uses the same code path but the approved SVG does not carry regency divide polylines, so `divide` is empty and the green channel saturates. The map does not instantiate it. |
| Mapzen Terrarium tile fetch, LRU cache, DEM view refinement and relief encode     | Ported into `tiles.ts`, `relief.ts` and `masks.worker.ts`: 5 parallel loaders, cache of 150 tiles, at most 66 tiles per view, zoom 8..12 selection, Terrarium `r*256 + g + b/256 - 32768`, `3.6*sqrt(metres)` quantisation, blur radii 2/7/23 and the prototype slope/sun encode. It runs only when `RefinementPipeline` is used. No tile network request happens in the default map.                              |
| Local DEM atlas layers in the visible frame                                       | Not wired. The approved BIG-2026 pair is a static single-scale national render: no `u_definition`, no `u_factor`, no `u_step`, no local terrain/atlas source, and no texture branch for a refined DEM. Feeding worker output into the visible frame would require changing the approved shaders, which is out of bounds.                                                                                           |

### Zoom trade-off

The approved look renders the full home frame into a 1920x1152 texture pair and the display shader magnifies it for camera moves. Zoom and pan are real, but also magnify a fixed-resolution frame. This is the reason `MAX_ZOOM` is 8 rather than the prototype's 160 and why a deeply zoomed regency view looks soft or blocky. The alternative was modifying the approved shader constants and sampling paths to add zoom-aware detail; that was rejected to keep the source files byte-identical. The worker/tile port preserves the old prototype's refinement capability behind a boundary for a future approved local-detail shader.

## Verification notes

- `pnpm check`: formatting, lint and type checks pass.
- `pnpm build`: static client and SvelteKit server build chunks complete and adapter-static writes `build/`.
- `pnpm test:e2e`: six Playwright tests run against the dev server, including a live WebGL2 context check, pixel readback, overlay counts, search, deterministic hover/pick at world `(600, 390)` (Kabupaten Sintang, index id 319), fit, zoom and local AI navigation.
- The worker boundary was exercised in a dev browser by dynamically importing `/src/lib/engine/refinement.ts` and requesting an 80x48 full-frame mask job. It returned `w=80`, `h=48`, `nonZero=2206` id pixels. The pipeline was disposed immediately so no tile fetch was awaited.
- During development, the exact matching index id was confirmed for every one of the 514 SVG regions by the data generator (see `docs/geography.md`).

## Version pins

- SvelteKit `2.70.4` is the latest 2.x; the current `sv` scaffolder defaults to SvelteKit 3, so the kit line was pinned explicitly to match the requested SvelteKit 2 build.
- Svelte `5.61.1` is pinned instead of newer `5.62.0` because Svelte 5.62 emits a `{@const}` deprecation warning from SvelteKit 2's generated root during build. The build is clean on 5.61.1.
- Vite+ `1.10.0` bundles Vite core `8.4.2000` (Vite 8.4.2), Rolldown 1.4.0, Oxlint 1.97.0, Oxfmt 0.82.0, tsrs 7.1.0-rc.1 and Vitest 5.1.2. `pnpm-workspace.yaml` overrides `vite@*` to `@voidzero-dev/vite-plus-core@8.4.2000` and `vitest@*` to `5.1.2`.
- `pngjs` 7.0.0 is a build-time-only dev dependency used by `scripts/generate-geography.mjs` to sample the index texture.
