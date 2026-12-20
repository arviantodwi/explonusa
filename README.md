# Explonusa

A SvelteKit 5 single-page app for exploring Indonesia through a responsive moonlit WebGL relief map, 514 Kabupaten/Kota, curated photography, local guides and an offline place assistant.

- `/` is a short landing page linking into the map.
- `/explore` renders the approved BIG-2026 responsive relief and moon-tide shaders with pointer picking, hover veil/tide, camera flights, search, guide panels and the Explore with AI dock. Desktop layouts follow the large-screen handoff from 1600x960 through Full HD, QHD, 4K and ultrawide (with the wings context texture); mobile keeps the `<=820px` bottom-sheet layout.
- Everything is client-rendered and statically deployable. There is no backend, no runtime CDN and no network request for the default map.

## Run

```sh
pnpm install
pnpm dev
pnpm check
pnpm build
pnpm preview
pnpm test:e2e
```

`pnpm dev` and `pnpm build` run through Vite+ (`vp`). `pnpm check` runs Oxfmt, Oxlint and tsrs type checking. `pnpm test:e2e` starts the dev server on `127.0.0.1:4173` and runs the Playwright Chromium suite. Only one Vite dev server can run per project at a time.

## Data and approved assets

- Shader source of truth: `src/lib/engine/shaders/indonesia-big-2026-responsive-relief.glsl` and `indonesia-big-2026-responsive-tide.glsl`, copied byte-for-byte from the approved design assets. The previous static pair is archived under `src/lib/engine/shaders/archive/` as superseded reference and is never loaded at runtime.
- Approved textures: `static/shaders/textures/` (overview, coverage, index, boundaries and the ultrawide wings context `indonesia-big-2026-ultrawide-context.png`).
- Discovery photos: `static/images/discovery/`.
- Region metadata and compact picking geometry are generated into `src/lib/data/` by `scripts/generate-geography.mjs`; the 26.7 MB source SVG is build-time only and is not shipped.

Regenerate the region data with:

```sh
node scripts/generate-geography.mjs \
  --svg /path/to/indonesia-geographic-2026-06-smooth-20.svg \
  --prototype /path/to/explonusa-discovery-prototype.html \
  --index /path/to/indonesia-big-2026-index-20.png \
  --out src/lib/data
```

## Documentation

- Start with `docs/index.md` for the complete doc routing list.
- Agent rules and architecture constraints live in `AGENTS.md`.
- Engine contract and verification notes live in `docs/engine.md` and `.agents/skills/map-engine/SKILL.md`.

Attribution for boundaries, terrain, photography and fonts is in `docs/attribution.md` and in the in-app Credits popover.
