<!-- last verified: 2026-12-22 -->

# Architecture

## Local development

Run `pnpm install` to install dependencies. See [Checks by change](testing.md#checks-by-change) for lint, type checking and tests.

### Development server management

Use one Vite+ dev server per project. Bind to `127.0.0.1` and pass `--strictPort` so a conflict fails visibly. The commands below set the ports explicitly.

| Purpose                                                | Command                                                  |
| ------------------------------------------------------ | -------------------------------------------------------- |
| Development, browser verification and local Playwright | `pnpm dev --host 127.0.0.1 --port 4173 --strictPort`     |
| Production preview after `pnpm build` writes `build/`  | `pnpm preview --host 127.0.0.1 --port 4174 --strictPort` |

- Before starting a server or running Playwright, check the project’s tmux session and the target port. For example, `lsof -nP -iTCP:4173 -sTCP:LISTEN` identifies the listener. Check its command and working directory to confirm the server type and checkout.
- Reuse a matching server. If a different process owns the port or this project is already running on another port, resolve the conflict before continuing. Never silently switch ports, bypass the Vite+ lock or stop someone else's server.
- Run long-lived servers in the project’s `oc-explonusa` tmux session. Wait for a successful HTTP response from the intended route, such as `curl -fsS -o /dev/null http://127.0.0.1:4173/explore`, before [browser verification](testing.md#browser-verification).
- Stop temporary servers you started once verification is complete and confirm the port is free. Preserve pre-existing servers and any server the user asked to keep running.

## Stack and build

- SvelteKit `2.70.4` + Svelte `5.61.1` + TypeScript `6.0.3` strict. [package.json](../package.json) declares pnpm `^12.30.1` and Node `^26.15.1` under `devEngines`.
- Vite+ `1.10.0` provides the dev/build commands, Oxlint, Oxfmt and tsrs type checking. [vite.config.ts](../vite.config.ts) imports `defineConfig` from `vite-plus`.
- `@sveltejs/adapter-static` `3.0.11` with `sveltekit({ adapter: adapter({ fallback: 'index.html' }) })` in `vite.config.ts`. There is no `svelte.config.js`; SvelteKit 2.62+ accepts the kit config directly from the Vite plugin.
- `src/routes/+layout.ts` exports `ssr = false`. Every route is client-rendered; `build/index.html` is the SPA shell (`build/` also contains `_app/`, `favicon.svg`, `robots.txt`). Static hosts must rewrite unknown paths to `index.html`.
- Keep the app a static SPA. Do not add server-only routes, a runtime backend, secrets or code that depends on SSR.
- Runtime dependencies: `bits-ui` `2.24.3` (headless popovers only). Development dependencies include Fontsource variable Inter/Manrope `5.3.2`, Playwright `1.66.1`, `pngjs` `7.0.0` (generator and test helpers) and Svelte/Kit/Vite+ packages. The [documentation checker](testing.md#documentation-checks) uses `markdown-it` and `github-slugger` during development only.

### Before upgrading

Check SvelteKit and Svelte compatibility before upgrading. The project pins Svelte `5.61.1` to avoid the `{@const}` deprecation in `5.62` affecting SvelteKit 2.

Review [pnpm-workspace.yaml](../pnpm-workspace.yaml) for `engineStrict`, the `minimumReleaseAgeExclude` exception for Bits UI and the Vite and Vitest overrides. Keep the Vite core override.

Run `pnpm exec vp toolchain` to inspect the installed versions or `pnpm exec vp <command>` for a specific tool. Vite+ `1.10.0` uses `@voidzero-dev/vite-plus-core` `8.4.2000` (Vite `8.4.2`, Rolldown `1.4.0`), Oxlint `1.97.0`, Oxfmt `0.82.0`, tsrs `7.1.0-rc.1` and Vitest `5.1.2`.

## Routes and shell

- `src/routes/+layout.svelte` imports Inter and Manrope woff2 CSS from Fontsource, `src/lib/styles/tokens.css` globally and `src/app.css`, then renders the page.
- `src/routes/+page.svelte` is the token-styled landing placeholder: brand header, hero, `Explore Indonesia` link to `/explore`, attribution footer. It renders no WebGL.
- `src/routes/explore/+page.svelte` sets the page title/description and renders `ExploreMap.svelte`.
- `src/app.html` contains a minimal shell with viewport meta, `/favicon.svg`, `%sveltekit.head%` and `%sveltekit.body%`.
- `ExploreMap.svelte` owns the canvas and engine lifecycle. In `onMount` it calls `createMap(canvasEl, {...})`, wires callbacks to the state singleton, stores the engine in `DiscoveryState`, restores any existing selection, and destroys the engine on unmount. It also owns the global keyboard shortcuts, the loading/error status element, the `--pin-scale` custom property derived from `mapView.homeScale`, and the non-visual QA attributes on `main.explore` (`data-camera`, `data-home-scale`, `data-zoom-mode`, `data-definition`, field/terrain revision and rect, worker/fade state, worker rejected/restart counts and error diagnostics). In dev builds only it exposes `window.__explonusaMap` and `window.__explonusaTileCache` (`disable`, `disablePrefetch`, `setBudget`, `stats`) for Playwright control and cache assertions.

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

Use the single `discovery` instance of `DiscoveryState` in `src/lib/state/discovery.svelte.ts`. Keep map state out of panels. Sync selection through `setSelected` and receive hover changes through `onHover`. Keep assistant responses local to `DiscoveryState.ask()`; never send prompts to a network service.

- Engine link: `setEngine(engine | null)`, callbacks `onView`, `onHover`, `onReady`, `onContextLost`, `onError`. `mapView` mirrors the latest `MapView`; `mapReady` and `mapError` drive the loading/error UI. Context loss returns the map to its loading state until the restored renderer draws.
- Map state: `hovered`, `selected`, `activeHit` (selected or hovered), `activeReadout` (town name/type or region short name/type/code), `project(x, y)`.
- Search state: `searchQuery` (runes) drives the combobox results from `src/lib/data/search.ts`.
- Panel state: `mode` (`'' | 'guide' | 'detail' | 'saved' | 'trips' | 'unmatched'`), `guideKey`, `currentPlace`, `sequence`, `highlightedStop`, `priorPage`, `priorGuideKey`, helpers `currentGuide` and `detailPlace`.
- Actions: `onMapSelect`, `selectRegion`, `showGuide`, `showDetail`, `detailBack`, `library`, `visitTown`, `fitIndonesia`, `dismiss`, `clearSelection`, `escape`, `surprise`, `ask`, `activateSearchResult`, `toggleSaved`, `addTrip`, `removeTrip`, `toggleTrip`, `toggleLayer`, `highlightStop`, `zoomBy`, `panByViewport`, `notify`, `requestAskFocus`, `requestSearchFocus`.
- Persistence: localStorage keys `explonusa.saved` (place index array) and `explonusa.trips` (guide key array). Invalid values are filtered on load; storage failures are ignored.
- Focus inset: `focusInset()` returns pixel insets based on viewport and whether a panel is open. Desktop side panel shifts the map target right of the panel using the clamped side inset (32..64 px); mobile bottom sheet insets the bottom; mobile no-panel leaves room for the dock and position chip. Engine focus math uses the responsive pixel scale `s * z`; with `MAX_ZOOM = 160`, region/place focus flights can reach deep zooms (for example Sintang focus is about 12.6x at Full HD).

### Interaction flows

- **Map click:** the engine picks via the current field index (home index while refining) or CPU geometry fallback. `onMapSelect` passes the picked island to `selectRegion`, which closes any panel, clears the town readout and frames the whole region with the current insets and 28 px padding. Clicking any part again keeps the selection and restores a displaced view. `focusBounds` skips a matching camera or repeated animated destination. An immediate command (`ms <= 0` or reduced motion) lands even if a flight already targets those bounds. Ocean clicks, explicit clear and Fit clear both selection and hover.
- **Search:** curated results first (Bali, matching guides, towns, places), then ranked regions over the 514-name set. Selecting Bali opens `showGuide('bali')`; selecting a region calls `selectRegion` (focus/zoom/readout); selecting a place opens detail; selecting a town visits it.
- **Guide:** `showGuide` sets the sequence and panel header. Bali-only guides (`bali`, `quick`, `quiet`) select Tabanan (id 275) and fit the guide stop bbox with a 1120 ms flight. Other guides clear selection and fly home in 750 ms. Rows open detail while keeping the guide as the back target.
- **Detail:** selects the place's region, fits the place point at zoom 8 (photo places) or 6.5 (landmarks), opens a 790 ms flight, and renders photo, kicker, note, Save and a similar-guide button.
- **Saved / trips:** saved shows saved places in row layout; trips lists saved guides with cover and remove button. Both clear selection and fly home in 640 ms.
- **Local AI:** `ask()` is a deterministic regex/first-word matcher and never calls a network. It handles trip saving inside a guide, quick/quiet Bali variants, surprises, all 16 place names (and first words), rice/Beratan keywords, dive/shore/walk/temple/Bali guide keywords, saved/trips keywords, Bali town names, any of the 514 region short names, and an unmatched menu.
- **Escape:** detail goes back to its prior page, otherwise a panel dismisses, otherwise selection clears.

## Operational notes

- The app loads same-origin static assets. Fit requires no worker or remote tiles. Zoomed views can request Mapzen Terrarium tiles for local terrain and keep a best-effort [tile cache](engine.md#persistent-tile-cache-and-prefetch). See [terrain fallback](engine.md#terrain-dem-streaming-and-fades) for network failures and [testing](testing.md#playwright-configuration-and-determinism) for deterministic tile stubs.
- SvelteKit sync runs on `prepare`. `.svelte-kit/` and `build/` are ignored; see [.gitignore](../.gitignore) for test output, env files and editor/OS files.

## Deferred or limited

- No backend, accounts, server search or network AI. Saved/trips are local to the browser.
- Local terrain detail depends on tile availability. See [engine limits](engine.md#known-limits) for zoom, offline use and rendering performance.
- Guide itineraries cover the curated places; they are not turn-by-turn routes or live data.
- Deep links to routes other than `/` and `/explore` require host rewrite to `index.html`; the app itself uses client-side routing only.
