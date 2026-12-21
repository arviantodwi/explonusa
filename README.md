# Explonusa

A SvelteKit 5 single-page app for exploring Indonesia through a responsive moonlit WebGL relief map, 514 Kabupaten/Kota, curated photography, local guides and an offline place assistant.

- `/` is a short landing page linking into the map.
- `/explore` renders the approved BIG-2026 responsive relief/tide pair at home/Fit and the approved zoom relief/tide pair from 1.12x to 160x with live view-space worker masks, a lazy z7 mid-relief bake and streamed Mapzen Terrarium z8-z12 local DEM detail, plus pointer picking, hover veil/tide, camera flights, search, guide panels and the Explore with AI dock. Desktop layouts follow the `pe9hN` handoff from 1600x960 through Full HD, QHD, 4K and ultrawide (with the wings context texture); mobile keeps the `<=820px` bottom-sheet layout.
- Everything is client-rendered and statically deployable. There is no backend, no runtime CDN and no network request for the default map at Fit/`z <= 1.12`; zooming above 1.12x lazy-loads same-origin mid-relief and Mapzen Terrarium tile PNGs for local detail.

## Run

Run `pnpm install`, then follow [development server management](docs/architecture.md#development-server-management) for the local dev and production preview commands. `pnpm build` creates the static site in `build/`.

`pnpm check` runs Oxfmt, Oxlint and tsrs type checking. `pnpm test:e2e` runs the Playwright Chromium suite and can reuse the local dev server.

## Data and approved assets

- Shader source of truth: responsive pair `src/lib/engine/shaders/indonesia-big-2026-responsive-relief.glsl` / `indonesia-big-2026-responsive-tide.glsl` and zoom pair `indonesia-big-2026-zoom-relief.glsl` / `indonesia-big-2026-zoom-tide.glsl`, copied byte-for-byte from the approved design assets. The previous static pair is archived under `src/lib/engine/shaders/archive/` as superseded reference and is never loaded at runtime.
- Approved runtime textures: `static/shaders/textures/` (overview, coverage-20, index-20, boundaries-20, ultrawide-context, mid-relief and vertical-context). QA JSON, QA textures and reference renders live under `e2e/fixtures/zoom-qa/` as test fixtures only and are not shipped.
- Discovery photos: `static/images/discovery/`.
- Region metadata, compact picking geometry and the worker mask graph are generated into `src/lib/data/` by `scripts/generate-geography.mjs` (`regions.generated.json`, `geometry.generated.json`, `masks.generated.json`); the 26.7 MB source SVG is build-time only and is not shipped.
- E2E tests stub Terrarium requests deterministically (`e2e/helpers.ts`) using synthetic tiles or the kept `e2e/fixtures/terrarium-toraja/` z8 fixture; QA fixture render and Fit parity tests use the dev-only `src/lib/engine/qa-fixture.ts` harness. Zoom worker requests/replies are version-stamped (`ZOOM_WORKER_PROTOCOL`); stale mismatched workers are rejected and recreated once from a fresh `worker_retry=1` URL.

Regenerate the region data (including the mask worker graph) with:

```sh
node scripts/generate-geography.mjs \
  --svg /path/to/indonesia-geographic-2026-06-smooth-20.svg \
  --prototype /path/to/explonusa-discovery-prototype.html \
  --index /path/to/indonesia-big-2026-index-20.png \
  --out src/lib/data
```

## Documentation

- Start with [docs/index.md](docs/index.md) for technical guidance, required skills and documentation maintenance.
- Run `pnpm check:docs` to check the index, verification dates, internal links and local file references.
- [AGENTS.md](AGENTS.md) covers the agent workflow and collaboration rules.
- See [Checks by change](docs/testing.md#checks-by-change) for verification requirements.

Attribution for boundaries, terrain, photography and fonts is in `docs/attribution.md` and in the in-app Credits popover.
