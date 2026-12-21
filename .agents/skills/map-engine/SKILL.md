---
name: map-engine
description: Use before changing the Explonusa WebGL engine, map shaders or textures, region data or generation, picking, or the map integration on /explore.
---

# Explonusa map engine

## Before editing

Read the [project index](../../../docs/index.md) and the relevant sections of the [engine guide](../../../docs/engine.md). Trace the change from its caller to the affected render pass, worker or picking path.

- **Rendering:** check [approved assets](../../../docs/engine.md#approved-shaders-and-textures), [camera transforms](../../../docs/engine.md#world-registration-and-cameras), buffer limits and the affected passes. Keep design sources read-only, leave the Pen document open and preserve approved copies byte-for-byte.
- **Workers and terrain:** check [worker messages](../../../docs/engine.md#worker-protocol-and-stale-worker-safety), field acceptance, [terrain fallback](../../../docs/engine.md#terrain-dem-streaming-and-fades) and [caching](../../../docs/engine.md#persistent-tile-cache-and-prefetch). Review cancellation and stale replies when changing asynchronous work.
- **Regions and picking:** check [geography](../../../docs/geography.md) for coordinates, ID mapping and generation. Preserve region IDs and change generated data through its generator.
- **Map integration:** use the [public API](../../../docs/engine.md#public-api-and-qa-surface) and [shared state](../../../docs/architecture.md#state). Keep Svelte out of the engine. Check [styling](../../../docs/styling.md) for projected overlays.

## Verify

Follow [Checks by change](../../../docs/testing.md#checks-by-change). For engine changes, run the static checks, production build and full Playwright suite even when the first symptom appeared in the UI.

Reproduce the affected behavior and check related boundaries, such as Fit and zoom, resize, reduced motion, interrupted requests or picks near the coast. Keep QA fixtures and development hooks out of production. Report any remaining gaps.
