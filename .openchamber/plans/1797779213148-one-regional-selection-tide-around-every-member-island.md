# One regional selection, tide around every member island

**Approved behavior: option B.** Select a regency or city once. Highlight and frame the entire administrative region. Animate the full eligible coastline of **every physical island carrying a part of that region**, even when the island is shared with other regencies. Clicking any part gives the same result.

**Klungkung is the deciding example.** Its mainland portion activates the tide around all of Bali, alongside Nusa Penida, Nusa Lembongan, Nusa Ceningan and its other mapped islands. Only Klungkung gets the blue selection wash. Frame Klungkung, not all of Bali. Do not recursively add other regencies’ detached islands just because they share Bali. Do not light inland borders, foreign shores or surrounding water as one enclosing ring.

## Verified in the app

`Explonusa.pen` → Ideation → browser `EIM2n`, `/explore`, 1600 × 960 at DPR 1. Search for Kabupaten Kepulauan Sula (82.05, region 467). These CSS points are for its settled search view:

| Point | Picked island | Picked region | Current selected island after fresh click |
|---|---:|---:|---:|
| (720, 211) Mangole | 46 | 467 | 46 |
| (790, 435) Sulabesi | 69 | 467 | 46 |
| (1275, 188) eastern island | 313 | 467 | 46 |
| (431, 137) small northern island | 700 | 467 | 46 |
| (147, 197) Pulau Taliabu, negative control | 25 | 470 | Must remain outside Sula’s tide |

The blue wash covers both major islands, but surf follows only 46. Starting unselected at 64× over each of the first four islands and clicking the center returned the same camera `(1033.577, 441.732, 31.667×)` with reduced motion enabled. **Initial whole-region fit works already.** Clicking another part while Sula is selected clears the selection instead of refitting. Klungkung reproduced the same single-island tide: picks on 15, 598, 1027 and 110 all reported region 278, but only 110 had surf.

## Implementation guidance

Paths below are relative to the app’s `src/lib/`. No region-specific exceptions.

1. **Group by stable region ID, not display name.** At build time derive `regionId → distinct positive islandIds` from `data/masks.generated.json` → `regions` tuples `[regionId, islandId, outer, holes]` (see `engine/mask-graph.ts`). Emit a compact lookup alongside the metadata so Fit does not need to parse the full worker geometry. Include all parts, even outside the viewport. A physical island can belong to many regions. Never infer membership from nearby pixels, place names or bounding-box overlap.
2. **Unify focus and selection.** In `state/discovery.svelte.ts`, `onMapSelect()` first applies `hit.island`, then `flyToRegion()` replaces it with `region.island`. Route valid map hits and search through the same region action. Keep `focusBounds(region.bbox, …)` with current insets and padding. On a same-region click, keep selection and refit if displaced; skip a redundant flight if already framed. Keep ocean click, explicit clear and Fit as deselection paths. Do not override intentional place or guide camera targets. Keep exact picked island IDs for picking, but key regional visual transitions in `engine/index.ts` by region ID so moving between parts does not restart the tide.
3. **Replace the single-island tide test in both passes.** `engine/shaders/indonesia-big-2026-{responsive,zoom}-tide.glsl` currently uses `focus` for region equality but `sameIsland` for a single `activeID.y`. Use membership of the sampled **island** `id.y` in the active region’s set at both the early return and surf gate. Keep `focus` region-only. Offshore samples can have region 0 but a valid island owner (`engine/masks.worker.ts`); do not require a land region match for surf. Preserve the existing nearest-owner encoding, blue eligibility mask, distance taper and non-pickable water. Do not extend selection tint to the other regions sharing an island.
4. **Suggested GPU representation:** one nearest-filtered, non-mipmapped RGBA8 lookup texture with current membership in R and previous membership in G. A 256-wide texture with `ceil((maxIslandId + 1) / 256)` rows fits this dataset (max 22558). Index by `x = id % 256`, `y = floor(id / 256)`, sample texel centers, reserve 0 as false. Bind in `engine/renderer.ts` for both passes; update only on selection/hover change, not per frame. Keep the previous set available to `u_old` during `u_blend`. Clear and restore correctly on deselection and context recreation. Avoid a fixed-size uniform array: one region has 362 distinct IDs.
5. **Keep each island’s own shoreline.** In the zoom shader, `swellRoom(q, activeID.y, offshore)` also assumes a single island. Pass the sampled owner `id.y` after the membership check so small islands do not get suppressed by the primary island’s seam test. Preserve the existing shore-distance field, not a convex hull. No additional draw pass per island. This change is independent of the [zoom flicker handoff](coastal-tide-zoom.md).

## Acceptance checks

- Sula: 35 geometry parts map to **10** distinct island IDs: `46, 69, 313, 700, 1408, 1714, 1821, 2436, 3762, 10025`. Every resolvable member coastline gets surf; verify small parts at higher zoom. Nearby Pulau Taliabu stays dark. Search, hover, fresh clicks and switching between parts agree. After zooming into one part, clicking it again restores the whole-region frame without deselecting.
- Klungkung (278): `15, 110, 598, 1027, 10265, 19794`. Pan beyond the selected bounds and verify Bali’s other coastlines glow but other regencies do not become selected. Switch to Badung (276): Bali stays active, Klungkung’s detached islands fade out and Badung’s own members activate.
- Verify Fit and zoom, home and worker masks, rapid A → B → clear, reduced motion and normal animation. Test a single-island region and a large archipelago such as Raja Ampat. Current data contains 224 of 514 regions with multiple island IDs. Check lookup parity across all 514 and ensure no stale membership or frame-rate cost proportional to island count.
