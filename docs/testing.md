<!-- verified against 72727c7 on 2026-12-20 --> (uncommitted)

# Testing and verification

## Commands

| Command                                 | What it runs                                                                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                            | Vite+ `vp check`: Oxfmt format check, Oxlint lint, tsrs type check. `vite.config.ts` enables `lint.options.typeAware` and `typeCheck`. Generated JSON under `src/lib/data/*.generated.json`, build output and test output are ignored by Oxfmt. |
| `pnpm build`                            | `vp build`: SvelteKit + adapter-static static production build into `build/`.                                                                                                                                                                   |
| `pnpm test:e2e`                         | `playwright test`: starts `pnpm dev --host 127.0.0.1 --port 4173 --strictPort` as webServer, runs Chromium tests serially with a 120 s per-test timeout.                                                                                        |
| `pnpm exec vp check --fix`              | Local formatting/lint autofix before a final `pnpm check`.                                                                                                                                                                                      |
| `pnpm exec playwright install chromium` | Install/update the Playwright browser if the cache is empty. Chromium 1260 / Chrome for Testing 161.0.8219.4 is installed on this host.                                                                                                         |

Vite+ allows one dev server per project. Stop a manual `pnpm dev` before `pnpm test:e2e`. Playwright shuts its own webServer down; check ports 4173 and 4174 if a run is interrupted.

## Playwright configuration

`playwright.config.ts`:

- `testDir: './e2e'`, one worker, `retries: 0` outside CI, `timeout: 120_000`.
- Base project: Chromium with Desktop Chrome settings and an explicit `1600x960` viewport for the q4UL7 reference. Tests that need other viewports or DPR use per-describe `test.use({ viewport, deviceScaleFactor })` or `page.setViewportSize`.
- `webServer.command` runs the dev server on `127.0.0.1:4173`, `reuseExistingServer` is true outside CI, timeout 120 s.
- `trace: 'on-first-retry'`.

Headless Chromium renders WebGL with SwiftShader in this environment. 4K home loads still complete in about 1.4 s and 4K-buffer DPR tests run in about 1.3-1.4 s each; hover/tide animation at 3440x1440 is slower, so the engine's software-renderer throttle limits active pass-2 redraws to roughly 15 fps. The GL driver emits non-error `ReadPixels` stall warnings; tests collect only `console.error` and page errors, not warnings or Vite debug logs.

## Test files

### `e2e/smoke.spec.ts` (1 test)

Landing `/` renders the Manrope hero heading, Explonusa wordmark and an `Explore Indonesia` link to `/explore`.

### `e2e/explore.spec.ts` (5 tests)

All keep the 1600x960 q4UL7 contract and fail on any console error or uncaught page error:

1. **`/explore loads with a live WebGL map and all overlays, without errors`** checks ready state, five labels, 14 pins, search, Explore with AI dock, Map tools, credits, `500 km` scale, WebGL context not lost, at least 1600x960 backing buffer and a non-zero centre pixel.
2. **`searching for Bali returns results and selecting opens the Bali guide`** checks combobox open/results/active option, selects `Bali`, checks guide heading and 3 stops, closes/fits, searches `Sintang`, selects `Kabupaten Sintang`, checks visible readout and the responsive 50 km ruler.
3. **`hovering and picking a region drives the veil and readout, then fit resets it`** moves to screen `(600, 390)` (Kabupaten Sintang, id 319), checks hover readout/opacity and `500 km`; clicks it, expects `100 km` at 1600 z=8 under the 220 px ruler rule and enabled Zoom out; Fit restores `500 km`, disabled Zoom out and hidden readout.
4. **`zoom controls zoom in, update the scale bar, and zoom back out`** checks `500 km` -> `250 km` -> `500 km` and Zoom out enabled state.
5. **`Explore with AI answers locally and opens the matching guide`** submits `dive spots`, expects the guide heading and CTA.

### `e2e/responsive.spec.ts` (9 tests)

**Reference frames at DPR1 (4 tests).** Parameterized over `D1JdwJ` 1920x1080, `PtrnB` 2560x1440, `fcLEM` 3840x2160 and `k6Cz7l` 3440x1440. Each checks against the Pen frame geometry:

- Navigation origin/width and 314x44 search pill; composer frame origin/size, 128 px height, 691/760 px width, ask bar origin/size, prompt row centered 16 px above the ask bar, chip heights.
- Tools origin/width, layers and fit buttons at +0/+58 and zoom stack at +116 (48x98).
- Position block origin/width, ruler origin/width/label, credits text origin and right-edge inset alignment.
- Ambient dawn and ocean-depth heights/positions.
- Five island label centres, computed font size and tracking.
- All 14 pin centres, ring widths/heights, core widths/heights and core centring, using the Pen frame scale and centre. Ring sizes verify `min(sqrt(s),1.2)`.
- Canvas buffer equals CSS size at DPR1, WebGL not lost, centre sea and two samples inside the old static flat-bar zones are not `#040a15` (`[4,10,21]`), and at 3440x1440 a wing sample at CSS `(3280, 1000)` is clearly brighter than open sea (proving `u_wings` context is visible outside the 0..1600 atlas).
- Zero console errors/page errors.

**DPR-scaled buffers (2 tests).**

- CSS 2560x1440 at `deviceScaleFactor: 1.5`: buffer exactly 3840x2160, QHD pin centres/layout, live pixels, `500 km`.
- CSS 1920x1080 at `deviceScaleFactor: 2`: buffer exactly 3840x2160, Full HD pin centres/layout, live pixels, `500 km`.

**Resize, fit and edge picking (3 tests).**

- **Resize while zoomed:** At 1920x1080 click screen `(720, 432)` (world 600,390 = Sintang), wait for camera z=8, visible Sintang readout and `50 km`. Resize to 2560x1440; `data-home-scale` changes 1.2 -> 1.6, buffer becomes 2560x1440, camera `(x,y,z)` is preserved within 0.01/0.0001, pointer moves into the empty left edge to clear hover and the selected Sintang readout stays visible, ruler stays `50 km`. Fit Indonesia returns camera `(800,480,1)`, hides the readout, restores `500 km` and all QHD pin centres.
- **Resize at home:** Start Full HD, resize to QHD then Ultrawide; camera stays `(800,480,1)`, `data-home-scale` updates 1.2 -> 1.6 -> 1.8, all 14 pin centres refit to each new Pen frame and the ruler switches 500 km -> 250 km at Ultrawide.
- **Ultrawide edge picking:** At 3440x1440 hover/click in the left wing `(100,720)` and right wing `(3340,720)` never shows the readout and leaves the camera at home (no wrapped ids). Interior `(1360,558)` maps to Sintang, shows readout, click zooms to z=8. Dynamic import of `src/lib/data/regions.ts` verifies CPU fallback: `pickRegionByGeometry(-5,480)` and `(1605,480)` return null, and `(600,390)` returns region 319.

## Deterministic coordinates

World is 1600x960 with top-left origin. The engine publishes `data-camera="x,y,z"` and `data-home-scale="s"` on `main.explore` from `discovery.mapView` for resize/DPR checks. Projection: `screenX = W/2 + (worldX-800)*s*z`, `screenY = H/2 + (worldY-480)*s*z` at camera `(800,480)`.

- At 1600x960 (`s=1`) Sintang `(600,390)` -> `(600,390)`.
- At 1920x1080 (`s=1.2`) Sintang -> `(720,432)`.
- At 2560x1440 (`s=1.6`) Sintang -> `(960,576)`.
- At 3840x2160 (`s=2.4`) Sintang -> `(1440,864)`.
- At 3440x1440 (`s=1.8`) Sintang -> `(1360,558)`; atlas left edge world x=0 is at CSS x=280, right edge x=1600 is at CSS x=3160, so x<280 and x>3160 are wings and must not pick.

## QA record for the responsive round

- `pnpm check`: clean formatting, lint and type check (outputs reported in the final report).
- `pnpm build`: clean production build, adapter-static writes `build/`; preview smoke loads `/explore` with WebGL ready.
- `pnpm test:e2e`: 15 passed in 30.8 s during the responsive round (6 existing + 9 responsive tests).
- Measured pin deviations against the Pen frames (DPR1): max 0.008 px at 1920x1080, 0.015 px at 2560x1440, 0.014 px at 3840x2160, 0.015 px at 3440x1440. Max ring-size deviation 0.015 px.
- Measured ruler widths: 159.28 px (Pen 159), 212.38 px (Pen 212), 159.28 px (Pen 159), 119.45 px (Pen 119), with labels 500 km, 500 km, 250 km, 250 km.
- Measured frame-relative anchors differ from the rounded Pen node coordinates by less than 1 px (CSS vw/vh fractional values: navigation y 24.84/33.12/44/33.12, composer y 912.58/1259.44/1968/1259.44, tools y 781.58/1128.44/1837/1128.44, position y 951.58/1298.44/2007/1298.44, credits text y 1033.59/1380.45/2089.01/1380.45).
- Pen frame `PtrnB` (QHD) is 298 px wide for Map position and 297 px for its scale frame, while the other frames use 252/244 px. This is recorded as an anomaly; the app follows the formula width 252 px at all viewports, and the 212 px ruler extends naturally without clipping.
- Pen exports were generated to temp PNGs without modifying or closing the open Pen document: `/private/var/folders/7g/3wqwt7tx6hgfctv78rhq85zm0000gn/T/opencode/pen-<id>.png/<id>.png` for `D1JdwJ`, `PtrnB`, `fcLEM`, `k6Cz7l`; scaled preview copies are `pen-<id>-view.png`.
- Browser screenshots from the responsive app are saved as `/private/var/folders/7g/3wqwt7tx6hgfctv78rhq85zm0000gn/T/opencode/explonusa-responsive-1920x1080.png`, `-2560x1440.png`, `-3840x2160.png`, `-3440x1440.png`, `-2560x1440-dpr1.5.png`, `-1920x1080-dpr2.png` and `-resize-zoomed-2560x1440.png`.
- Manual mobile regression check at 390x844 was retained from the previous round (no horizontal overflow, bottom-sheet panel, compact labels, short placeholder); responsive changes are scoped desktop >820 px.

## What is not covered by automated tests

- No Vitest/unit suite is configured; pure geometry, engine math and workers are covered indirectly by e2e, the build-time generator assertions and manual probes.
- Mapzen Terrarium network detail and the worker-mask pipeline are opt-in and not exercised by e2e; the map makes no tile request.
- Cross-browser coverage is Chromium only. WebGL1 fallback and Safari/Firefox behavior are implemented defensively but not automated here.
- Zoom-detail shaders/DEM are deferred by scope; no tests expect detail above the magnification semantics.
- Optional motion downscaling is not implemented; 4K hover animation under SwiftShader is slow rather than auto-downscaled.
- No visual regression snapshot baseline is checked in; frame geometry assertions and exported-Pen visual comparison are the regression guard.

## When changing behavior

1. Run `pnpm exec vp check --fix` for mechanical formatting/lint fixes, then `pnpm check`.
2. Run `pnpm test:e2e` with no manual dev server running.
3. Run `pnpm build` and verify `build/index.html` plus `build/_app/` exist.
4. If a doc section becomes inaccurate, update the doc and its stamp as described in `docs/index.md`.
