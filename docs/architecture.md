<!-- verified against 107c9e7 on 2026-12-20 --> (uncommitted)

# Architecture

## Stack and build

- SvelteKit `2.70.4` + Svelte `5.61.1` + TypeScript `6.0.3` strict, package manager pnpm `12.30.1`, Node `26.15.1`.
- Vite+ `1.10.0` provides the dev/build commands, Oxlint, Oxfmt and tsrs type checking. `vite.config.ts` imports `defineConfig` from `vite-plus`.
- `@sveltejs/adapter-static` `3.0.11` with `sveltekit({ adapter: adapter({ fallback: 'index.html' }) })` in `vite.config.ts`. There is no `svelte.config.js`; SvelteKit 2.62+ accepts the kit config directly from the Vite plugin.
- `src/routes/+layout.ts` exports `ssr = false`. Every route is client-rendered; `build/index.html` is the SPA shell (`build/` also contains `_app/`, `favicon.svg`, `robots.txt`). Static hosts must rewrite unknown paths to `index.html`.
- There are no `+server.ts`, `+page.server.ts` or `+layout.server.ts` files and no runtime backend.
- Runtime dependencies: `bits-ui` `2.24.3` (headless popovers). Everything else is a dev dependency: Fontsource variable Inter/Manrope `5.3.2`, Playwright `1.66.1`, `pngjs` `7.0.0` (build-time generator), Svelte/Kit/Vite+ packages.

## Routes and shell

- `src/routes/+layout.svelte` imports Inter and Manrope woff2 CSS from Fontsource, `src/lib/styles/tokens.css` globally and `src/app.css`, then renders the page.
- `src/routes/+page.svelte` is the token-styled landing placeholder: brand header, hero, `Explore Indonesia` link to `/explore`, attribution footer. It renders no WebGL.
- `src/routes/explore/+page.svelte` sets the page title/description and renders `ExploreMap.svelte`.
- `src/app.html` contains a minimal shell with viewport meta, `/favicon.svg`, `%sveltekit.head%` and `%sveltekit.body%`.
- `ExploreMap.svelte` owns the canvas and engine lifecycle. In `onMount` it calls `createMap(canvasEl, {...})`, wires callbacks to the state singleton, stores the engine in `DiscoveryState`, restores any existing selection, and destroys the engine on unmount. It also owns the global keyboard shortcuts, the loading/error status element, the `--pin-scale` custom property derived from `mapView.homeScale`, and the non-visual QA attributes on `main.explore` (`data-camera`, `data-home-scale`, `data-zoom-mode`, `data-definition`, field/terrain revision and rect, worker/fade state, worker rejected/restart counts and error diagnostics). In dev builds only it exposes `window.__explonusaMap` for Playwright control.

## Explore page layers

DOM order and stacking inside `ExploreMap.svelte`:

1. `<canvas class="map">`: full viewport, `touch-action: none`, focusable with an aria description.
2. `.ambient`: dawn gradient at the top and ocean-depth gradient at the bottom, pointer-events none. On desktop (`min-width: 821px`) they are 20.2vh and 24vh tall; the preserved mobile rules clamp them at 194 px/230 px.
3. `.feature-layer` (z-layer features): `IslandLabels`, `PlacePins`, `TownLabels`, `GuideRoute`. All positions come from `discovery.project(worldX, worldY)`, which uses the engine `MapView`.
4. `Navigation` (z 6): brand logo + wordmark on the left, `SearchCombobox` on the right.
5. `ExploreDock` (z 4) when no panel is open, otherwise `Panel` (z 5). They are mutually exclusive, matching the prototype where the ask bar moves into the panel.
6. `MapTools` (z 3): layers popover trigger, Fit Indonesia button and the plus/minus zoom stack.
7. `MapPosition` (z 3): earth icon + `Indonesia` where-popover trigger, dynamic scale bar and the hover/selection readout above it.
8. `CreditsButton` (z 3): attribution line at bottom right with a credits popover.
9. `Toast` (z 8): transient 2.2 s status pill.

Popovers use Bits UI `Popover` in `MapTools`, `MapPosition` and `CreditsButton`. Their content is portaled to the body and styled through `:global(.menu-panel...)` and component-scoped menu-line styles.

## Components

| Component                          | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Brand.svelte`                     | Four-wedge Pen logo paths plus Manrope wordmark; mark only under 520 px.                                                                                                                                                                                                                                                                                                                                                                                           |
| `Navigation.svelte`                | Fixed top bar; logo click fits Indonesia; hosts search.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SearchCombobox.svelte`            | ARIA combobox/listbox over curated results and all 514 regions. Arrow keys, Enter, Escape, Tab, outside click, `/` and Cmd/Ctrl+K focus.                                                                                                                                                                                                                                                                                                                           |
| `IslandLabels.svelte`              | Five projected uppercase labels sized `clamp(12.5px, 0.78125vw, 18px)` with `0.256em` tracking; faded out above `z > 4.1`; JAVA/KALIMANTAN/SULAWESI hidden under 600 px.                                                                                                                                                                                                                                                                                           |
| `PlacePins.svelte`                 | Projected 14 pins: 5 photo pins, the featured Bali pin, 8 dot pins. Rings (18 px base) and cores (7 px base) scale with `--pin-scale = min(sqrt(homeScale), 1.2)`; hover/focus shows a scaled photo or name tip from its anchor; click opens place detail or the Bali guide. Tips are suppressed on small screens.                                                                                                                                                 |
| `TownLabels.svelte`                | Five Bali town buttons shown when labels are on, zoom is at least 4.4, and no guide/detail panel is open.                                                                                                                                                                                                                                                                                                                                                          |
| `GuideRoute.svelte`                | When a Bali-only guide is open, draws the dashed SVG itinerary between projected stops and numbered stop buttons; row hover highlights the matching stop.                                                                                                                                                                                                                                                                                                          |
| `ExploreDock.svelte`               | Four starter chips (`A day in Bali`, `Dive spots`, `Temple trails`, `Surprise me`) and `AskBar`. Desktop composer width is `clamp(636px, 36vw, 760px)` with prompts centered 16 px above the 68 px ask bar; `<=820px` retains the previous dock sizing.                                                                                                                                                                                                            |
| `AskBar.svelte`                    | Shared ask form for dock and panel. Orb, input, gradient send button. Placeholder shortens to `Ask Explonusa…` under 600 px.                                                                                                                                                                                                                                                                                                                                       |
| `TideOrb.svelte` / `engine/orb.ts` | Renders `discovery-tide.glsl` once into a cached PNG data URL and reuses it for every orb.                                                                                                                                                                                                                                                                                                                                                                         |
| `Panel.svelte`                     | Guide, detail, saved, trips and unmatched views. Header with orb/title/new/close, scroll body, bottom AskBar. Displays 32 px Manrope titles, 17 px intro radius rows, photo rows, CTA buttons. On screens up to 820 px it becomes a bottom sheet (max height `min(46dvh, 390px)`).                                                                                                                                                                                 |
| `MapTools.svelte`                  | Layers popover with checkmarks for `Place previews` and `Map labels`, fit button, zoom stack with disabled bounds. Desktop pins right to the side inset and bottom to the bottom inset + 45 px; fixed 48 px controls.                                                                                                                                                                                                                                              |
| `MapPosition.svelte`               | Where popover (All of Indonesia, Bali, Lake Toba, Raja Ampat, Search places), projected ruler derived from `29.552 * s * z` px per degree (largest of `[500,250,200,100,50,25,20,10,5,2,1]` km fitting 220 px, so it recalculates at deep zoom), readout (eyebrow + Manrope name, 380 ms transition). Desktop left is side inset + 4 px, bottom is bottom inset + 14 px. When a desktop panel is open it shifts right of the panel; on mobile panel open it hides. |
| `CreditsButton.svelte`             | Attribution popover with data sources, the 8 photo credits and font notice. Desktop text is right-aligned to the side inset and vertically placed from the bottom inset; the inner `.credits-text` span carries the measured text box.                                                                                                                                                                                                                             |
| `Toast.svelte`                     | Polite live region for save/trip/add notices.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `Icon.svelte`                      | Inline SVG dictionary ported from the prototype icons plus search/earth/fit/arrow-up paths. No icon package dependency.                                                                                                                                                                                                                                                                                                                                            |

## State

`DiscoveryState` in `src/lib/state/discovery.svelte.ts` is a rune-based class exported as a singleton `discovery`.

- Engine link: `setEngine(engine | null)`, callbacks `onView`, `onHover`, `onReady`, `onError`. `mapView` mirrors the latest `MapView`; `mapReady` and `mapError` drive the loading/error UI.
- Map state: `hovered`, `selected`, `activeHit` (selected or hovered), `activeReadout` (town name/type or region short name/type/code), `project(x, y)`.
- Search state: `searchQuery` (runes) drives the combobox results from `src/lib/data/search.ts`.
- Panel state: `mode` (`'' | 'guide' | 'detail' | 'saved' | 'trips' | 'unmatched'`), `guideKey`, `currentPlace`, `sequence`, `highlightedStop`, `priorPage`, `priorGuideKey`, helpers `currentGuide` and `detailPlace`.
- Actions: `onMapSelect`, `selectRegion`, `flyToRegion`, `showGuide`, `showDetail`, `detailBack`, `library`, `visitTown`, `fitIndonesia`, `dismiss`, `clearSelection`, `escape`, `surprise`, `ask`, `activateSearchResult`, `toggleSaved`, `addTrip`, `removeTrip`, `toggleTrip`, `toggleLayer`, `highlightStop`, `zoomBy`, `panByViewport`, `notify`, `requestAskFocus`, `requestSearchFocus`.
- Persistence: localStorage keys `explonusa.saved` (place index array) and `explonusa.trips` (guide key array). Invalid values are filtered on load; storage failures are ignored.
- Focus inset: `focusInset()` returns pixel insets based on viewport and whether a panel is open. Desktop side panel shifts the map target right of the panel using the clamped side inset (32..64 px); mobile bottom sheet insets the bottom; mobile no-panel leaves room for the dock and position chip. Engine focus math uses the responsive pixel scale `s * z`; with `MAX_ZOOM = 160`, region/place focus flights can reach deep zooms (for example Sintang focus is about 12.6x at Full HD).

### Interaction flows

- **Map click:** engine picks via the current view-space field index (home fallback while refining) or CPU geometry fallback. `onMapSelect` closes any panel, clears a town readout, toggles selection if the same region is clicked again, otherwise selects the picked region/island and flies to its bbox.
- **Search:** curated results first (Bali, matching guides, towns, places), then ranked regions over the 514-name set. Selecting Bali opens `showGuide('bali')`; selecting a region calls `selectRegion` (focus/zoom/readout); selecting a place opens detail; selecting a town visits it.
- **Guide:** `showGuide` sets the sequence and panel header. Bali-only guides (`bali`, `quick`, `quiet`) select Tabanan (id 275) and fit the guide stop bbox with a 1120 ms flight. Other guides clear selection and fly home in 750 ms. Rows open detail while keeping the guide as the back target.
- **Detail:** selects the place's region, fits the place point at zoom 8 (photo places) or 6.5 (landmarks), opens a 790 ms flight, and renders photo, kicker, note, Save and a similar-guide button.
- **Saved / trips:** saved shows saved places in row layout; trips lists saved guides with cover and remove button. Both clear selection and fly home in 640 ms.
- **Local AI:** `ask()` is a deterministic regex/first-word matcher and never calls a network. It handles trip saving inside a guide, quick/quiet Bali variants, surprises, all 16 place names (and first words), rice/Beratan keywords, dive/shore/walk/temple/Bali guide keywords, saved/trips keywords, Bali town names, any of the 514 region short names, and an unmatched menu.
- **Escape:** detail goes back to its prior page, otherwise a panel dismisses, otherwise selection clears.

## Operational notes

- Runtime network requests are same-origin static assets (JS/CSS/fonts/shaders/textures/photos) plus Mapzen Terrarium tile PNGs only when zoom crosses 1.12x and the live worker requests local DEM detail. At Fit/`z <= 1.12` no worker or tiles are fetched. The map never calls a backend or AI service. Playwright stubs Terrarium requests for determinism (`e2e/helpers.ts`), with one kept 28-tile Tana Toraja z8 fixture for the terrain smoothness regression; production builds ship no fixtures or dev hooks.
- Only one Vite+ dev server can run for this project (`vite:command-lock`). Stop a manual `pnpm dev` before `pnpm test:e2e`, which starts its own server on port 4173.
- `pnpm-workspace.yaml` holds the `engineStrict`, `minimumReleaseAgeExclude` (bits-ui 2.24.3), `overrides` for `vite`/`vitest` and `allowBuilds` settings that pnpm 12 writes. Do not remove the Vite core override.
- SvelteKit sync runs on `prepare`. `.svelte-kit/` and `build/` are ignored; see `.gitignore` for test output, env files and editor/OS files.

## Deferred or limited

- No backend, accounts, server search or network AI. Saved/trips are local to the browser.
- Zoom detail is wired from 1x to 160x: the responsive pair handles home/Fit/`z <= 1.12`; above 1.12x the approved zoom pair renders the camera view with live view-space worker masks and mid/local DEM terrain. Mid-relief z7 is lazy-loaded; Terrarium z8-z12 tiles stream under the 66-tile budget; missing tiles keep mid relief and a missing mid texture falls back to overview. The worker is imported through Vite `?worker&url` and stamps requests/replies with `ZOOM_WORKER_PROTOCOL`; mismatched replies are rejected and replayed once on a fresh worker URL, and connected dev tabs reload when the worker or its dependencies change. No tiles deeper than z12 are requested; see `docs/engine.md` for the full contract and limits.
- Optional render-resolution downscaling during motion is not implemented; only the existing software-renderer pass-2 throttle remains.
- Guide itineraries cover the curated places; they are not turn-by-turn routes or live data.
- Deep links to routes other than `/` and `/explore` require host rewrite to `index.html`; the app itself uses client-side routing only.
