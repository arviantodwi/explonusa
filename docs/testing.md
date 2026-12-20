<!-- verified against 0000000 on 2026-12-20 --> (uncommitted)

# Testing and verification

## Commands

| Command                                 | What it runs                                                                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                            | Vite+ `vp check`: Oxfmt format check, Oxlint lint, tsrs type check. `vite.config.ts` enables `lint.options.typeAware` and `typeCheck`. Generated JSON under `src/lib/data/*.generated.json`, build output and test output are ignored by Oxfmt. |
| `pnpm build`                            | `vp build`: SvelteKit + adapter-static static production build into `build/`.                                                                                                                                                                   |
| `pnpm test:e2e`                         | `playwright test`: starts `pnpm dev --host 127.0.0.1 --port 4173 --strictPort` as webServer, runs Chromium tests serially.                                                                                                                      |
| `pnpm exec vp check --fix`              | Local formatting/lint autofix before a final `pnpm check`.                                                                                                                                                                                      |
| `pnpm exec playwright install chromium` | Install/update the Playwright browser if the cache is empty. Chromium 1260 / Chrome for Testing 161.0.8219.4 is installed on this host.                                                                                                         |

Vite+ allows one dev server per project. Stop a manual `pnpm dev` before `pnpm test:e2e`. Playwright shuts its own webServer down; check ports 4173 and 4174 if a run is interrupted.

## Playwright configuration

`playwright.config.ts`:

- `testDir: './e2e'`, one worker, `retries: 0` outside CI.
- Chromium project with Desktop Chrome device settings and an explicit `1600x960` viewport. The 1600x960 viewport matches the Pen reference and makes the home world rect exactly `[0, 0, 1600, 960]` so coordinate tests are deterministic.
- `webServer.command` runs the dev server on `127.0.0.1:4173`, `reuseExistingServer` is true outside CI, timeout 120 s.
- `trace: 'on-first-retry'`.

Headless Chromium renders WebGL with SwiftShader in this environment. The GL driver emits non-error warnings about `ReadPixels` stalls; tests collect only `console.error` and page errors, not warnings or Vite debug logs. The engine's software-renderer detection throttles scene redraws to about 15 fps to keep headless interactions responsive.

## Test files

### `e2e/smoke.spec.ts`

One test: `/` loads the landing page, shows the Manrope hero heading and Explonusa wordmark, and has an `Explore Indonesia` link to `/explore`.

### `e2e/explore.spec.ts`

Five tests, each with a helper that fails on any console error or uncaught page error:

1. **`/explore loads with a live WebGL map and all overlays, without errors`**
   - Waits for `[data-map-ready="true"]` and five projected island labels.
   - Checks search combobox, Explore with AI region, four starter chips, Map tools group, layers/fit/zoom buttons, credits line with `BIG`/`Credits`, and the `500 km` scale label.
   - Checks all five island labels are visible and 14 pins exist.
   - Reads `canvas.map` WebGL2/WebGL context: not lost, backing size at least 1600x960, and the centre pixel is non-zero.
2. **`searching for Bali returns results and selecting opens the Bali guide`**
   - Types `Bali`, checks the listbox is open, options count > 1, the first option is `Bali`/`Island` and is the active descendant (`aria-selected=true`).
   - Selects it: panel heading `A day in Bali` appears, three guide stops exist, search input is cleared.
   - Then closes the panel, fits Indonesia, searches `Sintang`, selects `Kabupaten Sintang`, and checks the region readout shows `Sintang` visibly and the scale becomes `50 km`.
3. **`hovering and picking a region drives the veil and readout, then fit resets it`**
   - At 1600x960 home framing, moves the pointer to screen `(600, 390)`, which is inside Kabupaten Sintang (index id 319). Asserts readout has class `visible`, contains `Sintang` and `Regency`, opacity 1, scale `500 km`.
   - Clicks the region and waits for scale `50 km` and enabled Zoom out.
   - Clicks Fit Indonesia, waits for `500 km`, disabled Zoom out, and hidden readout.
4. **`zoom controls zoom in, update the scale bar, and zoom back out`**
   - Starts at `500 km` with Zoom out disabled.
   - Clicks Zoom in, expects `250 km` and enabled Zoom out; clicks Zoom out, expects `500 km` and disabled Zoom out.
5. **`Explore with AI answers locally and opens the matching guide`**
   - Fills the dock ask input with `dive spots`, submits with Enter, expects the `Dive spots` guide heading, `Add to My trips` CTA and close button.

## Deterministic picking coordinate

The engine world is 1600x960 with a top-left origin. At the initial 1600x960 viewport, camera `{x: 800, y: 480, z: 1}` maps screen pixels 1:1 to world units. World `(600, 390)` is in Kabupaten Sintang, region id 319, island id 1. The generator's interior probe and the runtime index-texture readback agree on that id. There are no interactive overlays over `(600, 390)` at home zoom (labels are pointer-events none; nearby pins are at `(620, 460)` and `(501, 462)`).

## Manual verification performed

- `pnpm check`: clean formatting, lint and type checks.
- `pnpm build`: clean build, adapter writes `build/`.
- `pnpm test:e2e`: 6 passed.
- Manual Playwright scripts against the dev server checked: hover glow/veil and tide on Kabupaten Sintang, click-to-focus/zoom, Fit reset, search dropdown layout, Bali guide panel with 3 rows and route stops, photo detail panel and save toast, add-to-trip state, new-question focus transfer, local AI `dive spots`, layers and where and credits popovers, layer toggles removing/restoring 5 labels, mobile 390x844 layout with no horizontal overflow (scrollWidth 390), mobile guide bottom sheet at `x=12, y=443.8, w=366, h=388.2`, and the landing page at 1600x960.
- Worker boundary probe: dynamically imported `/src/lib/engine/refinement.ts` in dev, instantiated `RefinementPipeline` with the default graph from generated geometry, requested an 80x48 full-frame mask job, and received `nonZero=2206` id pixels before disposing the worker. The detail tile fetch is ported but not exercised by the e2e suite to keep tests offline.
- Visual reference screenshot: 1600x960 `/explore` home state with no hover/panel, saved during verification for comparison with Pen node q4UL7 (navigation, search pill, five labels, 14 pins, dock, tools, position/scale, credits, ambient gradients).

## What is not covered by automated tests

- No Vitest/unit suite is configured; pure geometry, engine math and workers are covered indirectly by the e2e tests, build-time generator assertions and the manual probe.
- The Mapzen Terrarium network path (`fetchTerrariumDetail`) is not hit in CI because it depends on an external S3 service and is not part of the approved visible render.
- Cross-browser coverage is Chromium only. WebGL1 fallback and Safari/Firefox behavior are implemented defensively in the renderer but not automated here.
- No visual regression snapshot comparison is checked in; visual review is manual against the Pen reference.
- Mobile e2e is a manual scripted check at 390x844, not a Playwright project in the committed suite.

## When changing behavior

1. Run `pnpm exec vp check --fix` for mechanical formatting/lint fixes, then `pnpm check`.
2. Run `pnpm test:e2e` with no manual dev server running.
3. Run `pnpm build` and verify `build/index.html` plus `build/_app/` exist.
4. If a doc section becomes inaccurate, update the doc and its stamp as described in `docs/index.md`.
