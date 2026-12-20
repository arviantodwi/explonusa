---
name: map-engine
description: Contract for the Explonusa WebGL map engine: approved shaders and textures, two-pass pipeline, uniforms, 1600x960 coordinate frame, region/island index encoding, data mapping, createMap API, and what is wired, adapted or stubbed for workers and tiles.
---

# Explonusa map engine

Use this skill before changing `src/lib/engine/`, region data, picking or the `/explore` map wiring. Deeper prose lives in `docs/engine.md` and `docs/geography.md`.

## Rules

- `src/lib/engine/` is framework-free plain TypeScript. No Svelte imports or runes.
- `src/lib/engine/shaders/indonesia-big-2026-moonlit-relief.glsl` and `indonesia-big-2026-moon-tide.glsl` are byte-identical copies of the approved shaders. Do not edit them for styling, zoom or debug. Report any wrapper fix.
- `static/shaders/textures/indonesia-big-2026-{overview,coverage-20,index-20,boundaries-20}.png` are unmodified approved textures. Textures are 8-bit RGB; do not re-encode index or boundary channels.
- The source SVG under `/Users/arvi/Repos/Designs/exonusa` is read-only and build-time only. Never ship it or modify it.
- Keep `pnpm check`, `pnpm build` and `pnpm test:e2e` green. Do not commit unless the user asks.

## Pipeline

| Stage        | Target                                                                  | Program and inputs                                                                   | Notes                                                                                                                                                      |
| ------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pass 1       | FBO texture A, 1920x1152 RGBA8                                          | `moonlit-relief.glsl`, unit 0 `u_overview`, unit 1 `u_coverage`                      | Renders once at init. `u_context=1`, `u_angle=0.62`, `u_azimuth=155.77`, `u_detail=1.1`. `u_coverage` gets mipmaps on WebGL2; WebGL1 falls back to LINEAR. |
| Pass 2       | FBO texture B, 1920x1152 RGBA8                                          | `moon-tide.glsl`, unit 0 `u_content` (texture A), unit 1 `u_index`, unit 2 `u_shore` | Renders on demand while a region is active, wake/light is animating, or a flight is running.                                                               |
| Display blit | Default framebuffer, backing size = CSS size x min(DPR, 2, 2880/maxDim) | `display.glsl`, `u_scene` (texture B), `u_view` = camera rect                        | Maps each screen fragment into the 1600x960 world, then into home UV. Outside home UV is `#040A15`.                                                        |

Context preference is WebGL2 with GLSL ES 1.00 shaders; WebGL1 is the fallback. `preserveDrawingBuffer` is true for deterministic presentation and verification. All image textures are fetched from `/shaders/textures`, decoded with `createImageBitmap(..., { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' })`, and sampled with CLAMP_TO_EDGE.

### Pass 2 uniforms

| Uniform                | Value                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `u_resolution`         | 1920, 1152 (pass size)                                                                                                                               |
| `u_time`               | `now / 1000` seconds; frozen at `1.78` when `prefers-reduced-motion: reduce`                                                                         |
| `u_mouse`              | Pointer world point mapped into home pass pixels; sentinel `-100, -100` when unknown                                                                 |
| `u_region`, `u_island` | Active region and island ids. `u_region=0` when nothing is active. `u_region` is never `-1` here because the engine resolves hover/selection itself. |
| `u_reveal`             | Eased wake (`0..1`), 420 ms in / 580 ms out                                                                                                          |
| `u_amount`             | Eased veil (`0..1`), 115 ms dwell then 330 ms in / 260 ms out                                                                                        |

`u_mouse` is populated for shader parity, but explicit `u_region`/`u_island` and `u_region=0` drive the active state. Pass 2 never receives `u_old`, `u_blend`, `u_definition`, `u_factor`, `u_step` or `u_prior` because the approved BIG-2026 shader does not declare them.

## Coordinate frame

- Engine world and Pen q4UL7 frame are both 1600x960, top-left origin.
- Approved SVG 3200x1920 maps to world by `world = svg * 0.5`. Index/coverage/boundary textures are 3840x2304, so `pixel = floor(world * 2.4)`.
- Shader home UV for a world point: `u = world.x / 1600`, `v = 1 - world.y / 960`.
- Camera: `{ x, y, z }`, z clamped to `1..8` (`MAX_ZOOM = 8`). Visible rect width = `max(1600, 960 * ratio) / z`, height = width / ratio. `limitCamera` centers overflow at z=1 and clamps panning inside the 1600x960 frame once zoomed.
- Hover/selection overlay positions come from `discovery.project(worldX, worldY)`, which shares `worldToScreen(view, ...)` with the engine.
- `prefers-reduced-motion` makes flights and wake/light jumps instant and freezes shader time. Flights use geometric z interpolation with the prototype's inverse-zoom parameter q.

## Region and island encoding

The index texture is read as 8-bit RGB, little-endian key:

```text
key = r + 256*g + 65536*b
island = floor((key + 16) / 576)
region = key - 576*island
```

- `key = 0` or `region = 0` is not an Indonesian region and picks nothing.
- Region ids are 1..514. They follow the prototype `names[]` order, not SVG path order.
- Island ids in the index are contiguous BIG landmasses by descending area (pixels reach 22688; the shader annotation says range -1..22700). They are not the prototype's old 563 island groups.
- One region can span many islands; 226 regions have more than one island id in the texture. Click picking uses the exact island id at the pixel. Search/library focus uses the region's dominant island from metadata.
- GPU picking attaches the index texture to a 1x1 readback FBO, reads `(col, 2304 - 1 - floor(world.y * 2.4))` and decodes the key. If readback is unavailable, `createMap` calls `options.pickFallback`, which `/explore` wires to `pickRegionByGeometry` over the compact even-odd polygons.

## Verified data mapping

`scripts/generate-geography.mjs` proves the mapping at build time:

- 514 SVG region paths (`region-<prov>-<reg>`, labels `Kabupaten ...`/`Kota ...`) were sampled at interior points. 58,923 primary probe votes mapped every SVG region to a unique index id 1..514 (minimum 63 primary votes per region).
- `region-21-01` Bintan maps to index id 149 and `region-21-02` Karimun to 148, showing index ids follow the prototype name order even where SVG path order differs.
- `region-32-01` Kabupaten Bogor maps to 161 and `region-32-71` Kota Bogor to 179.
- All 514 prototype `names[id - 1]` entries match the approved SVG label after normalization (case, spaces, underscores, punctuation removed). Nine exact spelling variants are recorded in `regions.generated.json` and listed in `docs/geography.md`.

`regions.generated.json` holds `{ id, code, slug, province, regency, name, shortName, type, bbox, island, islandPixels }`. `geometry.generated.json` holds quantized integer rings (`quant = 10`, i.e. 0.1 world px) simplified with 0.35 world px tolerance: 46,946 points in 7,742 rings, 503,539 bytes. Bboxes come from the unsimplified paths.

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
await map.ready;
```

`RegionHit` is `{ regionId: number; island: number }`. `MapEngine` exposes:

- `ready`, `isReady()`, `getView()`, `project(x, y)`
- `pickWorld(x, y)`, `pickClient(clientX, clientY)`
- `setSelected(hit | null)`, `setHover(hit | null)`, `clearHover()`
- `focusBounds(bbox, { inset?, maxZoom?, ms?, padding? })`
- `focusPoint(x, y, zoom, { inset?, maxZoom?, ms? })`
- `zoomBy(factor, { clientX?, clientY?, ms? })`
- `panByViewport(dx, dy, ms?)`, `flyToCamera(camera, ms?)`, `flyHome(ms?)`, `reset(ms?)`
- `destroy()` (cancels rAF, disconnects observers/listeners, deletes GL resources, loses context)

Pointer handling lives in the engine: drag and two-finger pinch/pan, wheel zoom anchored at the cursor, hover pick and click select callback. The page adds keyboard shortcuts: arrows pan, `+`/`=`/`-` zoom, `Home` fits Indonesia, `Escape` walks back through detail, panel and selection, `/` focuses search and `Cmd/Ctrl+K` focuses the search from anywhere. Only one Vite+ dev server per project is allowed.

## Wired, adapted and not wired

| Subsystem                                                                 | Status                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two approved shaders, four textures                                       | Wired verbatim; SHA-256 checked at creation. No shader source changes.                                                                                                                                                                                                                                                     |
| Camera pan, anchored wheel zoom, pinch/drag, fit, flights, reduced motion | Wired over the 1600x960 world. Max zoom is 8; the render is a magnified view of a 1920x1152 full-home pass.                                                                                                                                                                                                                |
| Region picking                                                            | Wired via GPU index readback, with CPU even-odd fallback over approved geometry.                                                                                                                                                                                                                                           |
| Hover veil and tide, selected veil/tide, readout                          | Wired with prototype wake/light timings. Tide animates while active (software renderers throttle scene passes to roughly 15 fps).                                                                                                                                                                                          |
| Overlays, search, guides, panel, saved/trips                              | Wired through `DiscoveryState` and projections from engine coordinates.                                                                                                                                                                                                                                                    |
| Worker masks (`masks.worker.ts`, `mask-graph.ts`)                         | Ported as an opt-in `RefinementPipeline` boundary. The mask rasterizer, coast distance encoding and small-island stamp run in a module worker. Inland divide distance saturates because approved SVG exposes province borders, not regency divide polylines. Not instantiated by the approved map.                         |
| Mapzen Terrarium tiles and relief encode (`tiles.ts`, `relief.ts`)        | Ported as part of `RefinementPipeline`: LRU cache of 150 tiles, 5 parallel loaders, at most 66 tiles, terrain zoom 8..12, 3.6*sqrt(metres) decode, blur-based relief encode. Not fetched at runtime by default.                                                                                                            |
| Local DEM / atlas refinement in the visible frame                         | Not wired. The big-2026 shaders are static single-scale and expose no local DEM, `u_definition`, `u_factor` or source crossfade. Wiring them would require replacing the approved look, so the refinement pipeline stays behind a clean module boundary. Zoomed regions above 1x are therefore softer than the home frame. |

## Verify

```sh
pnpm check
pnpm build
pnpm test:e2e
```

The Playwright suite checks WebGL context and pixel output, five island labels, fourteen pins, overlays, search over the 514 regions, deterministic hover/pick at world `(600, 390)` (Kabupaten Sintang, id 319), fit/zoom buttons, local AI navigation and zero console/page errors. The worker mask pipeline was exercised in dev by importing `/src/lib/engine/refinement.ts` and requesting an 80x48 mask; it returned 2,206 non-zero id pixels. See `docs/engine.md` for the full implementation notes and `docs/geography.md` for the mapping audit.
