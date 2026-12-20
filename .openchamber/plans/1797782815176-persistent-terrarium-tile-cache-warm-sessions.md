# Persistent Terrarium tile cache, warm sessions

**Decided in interview (2026-12-20):** warm-session caching only (no offline promise), 500 MB cap, proactive prefetch = focus pyramid + idle neighbor ring (no seed button in round one), IndexedDB primary store.

**Baseline:** current `main` at `f0f0adc` (fixed-zoom pan continuity and bounded terrain recovery already committed). Tiles load through `src/lib/engine/tiles.ts` in the zoom worker: 10 s timeout, one `cache: 'reload'` transient retry, per-tile exponential backoff (400 ms base, 30 s cap), a decoded 150-tile memory LRU, abort-safe `pendingTiles` sharing, the 66-tile crop budget, z8..z12, and exact PNG byte decoding (no Canvas2D). Nothing survives a reload today.

## Steps

- [ ] Add `tile-store.ts` IndexedDB store (500 MB raw-byte LRU, silent fallback) and wire read/write-through into `tiles.ts` with the dev-only test hook
- [ ] Bump worker protocol to 3 with a lowest-priority `prefetchTiles` job, engine focus-pyramid and idle-neighbor-ring triggers, gesture gating, and save-data/hidden/destroy handling
- [ ] Add deterministic e2e coverage for warm hits, focus pyramid, idle ring, budget eviction, and disabled-store fallback
- [ ] Update project docs and verify `pnpm check`, full `pnpm test:e2e`, and `pnpm build`

## Goals and non-goals

- Goal: warm sessions. Revisiting a crop skips the network and the flaky browser-cache path; focus clicks proactively warm the destination pyramid; settled views warm neighboring tiles.
- Non-goals: full offline (no service worker), a seeded whole-map download button, invalidation logic (tiles are immutable), persisting decoded heights (raw bytes only), any backend or network service (SPA-only rule).

## Storage design

- New `src/lib/engine/tile-store.ts`, framework-free TypeScript, worker-safe.
- IndexedDB primary: database `explonusa-tiles` v1, object store `tiles`, key `terrarium/{z}/{x}/{y}`, record `{ bytes: ArrayBuffer, size, lastAccess }`. Values are raw PNG bytes; the key embeds the source so a future DEM change cannot collide.
- Optional Cache Storage fallback behind the same interface, used only when IndexedDB open/write fails but `caches` exists: one Response per key carrying `x-last-access` and `x-size` headers, approximate LRU rebuilt by scanning keys plus headers. If implementation shows this is not worth the surface, cut it, degrade straight to memory-only, and note the cut in the report.
- API: `open/probe` (feature-detect plus one real write probe), `get(key)` (touches lastAccess), `put(key, bytes, size)` (write-through, fire and forget with eviction), `evictToBudget()`, `stats()` (count/bytes), `disable()`. Every method catches and degrades; nothing throws into the fetch path; a failed open or write disables persistence for the session (memory LRU only).
- Budget: 500 MB of raw bytes, LRU by lastAccess, evicted after writes and on open. Request `navigator.storage.persist()` once (catch rejection). On `QuotaExceededError` during put, evict and retry once, else disable writes for the session.
- Dev/test hook (dev builds only, like `__explonusaMap`): `window.__explonusaTileCache = { disable(), disablePrefetch(), setBudget(mb), stats() }`, published via a worker status message or from the engine.

## Read/write integration (`tiles.ts`)

- `fetchTerrariumTile(z, x, y, signal, revision)` becomes: memory LRU hit -> return; store hit (await, touch lastAccess, decode into the memory LRU) -> network fetch (existing timeout/retry/backoff) -> on success decode, fill the memory LRU, and write the raw bytes through to the store.
- Store awaits must respect `signal` (an abort during a store read is a plain miss) and must never reject the tile promise; store errors fall through to the network. Shared `pendingTiles` dedup stays above every storage hop, and write-through fires once per network success (guard by task identity so shared consumers cannot double-write).
- The 66-tile budget, z12 cap, retry/backoff constants and the 150-tile memory LRU are unchanged.

## Proactive prefetch

- Protocol bump `ZOOM_WORKER_PROTOCOL` 2 -> 3 with a new lowest-priority request `{ type: 'prefetchTiles', protocol, current, tiles: Array<[z,x,y]> }`. The worker drains its own queue through the normal `fetchTerrariumTile` path at concurrency 2; any incoming `masks`/`detail` job cancels the prefetch controller first. Reply `{ type: 'prefetchDone', current, cached, failed, bytes }` for diagnostics only; the engine logs/counts it and never blocks on it. Because prefetch reuses the normal fetch path, the full exact decode validates every cached tile for free.
- Triggers in `index.ts`:
  - Focus pyramid: in `focusBounds`/`focusPoint`, compute the destination field rect for the target camera and enqueue its tiles at the target tile zoom, then parent zooms (target-1, target-2) clipped to the padded destination bbox. Cap about 66 tiles (~5 MB) per focus; a new focus supersedes the queue; skip when the store is disabled or `navigator.connection.saveData` is on.
  - Idle neighbor ring: after `resolve` reaches 1 and about 2 s without drag/flight/wheel, enqueue one ring of tiles around the current crop at the current tile zoom (roughly one extra crop of tiles); coalesce so an idle view does not refetch the same ring; skip when the store is disabled or save-data is on.
  - Gating: prefetch arms only after a real user gesture (pointerdown or wheel) or a focus API call, so synthetic tests that only hover or set cameras (the Tana Toraja 28-tile count and the Kalbar zero-request test) stay unpolluted; `disablePrefetch()` exists for tests regardless.
  - `visibilitychange` to hidden and `destroy` abort the queue; the next trigger re-enqueues.

## Old browsers and restrictions

The worker feature-detects IndexedDB and Cache Storage (module workers plus `DecompressionStream` already gate the zoom path, so the affected population is near zero). Unavailable, private-mode or failing storage degrades silently to exactly today's behavior: memory LRU plus browser HTTP cache plus the reload retry. No user-facing error; a diagnostic-only dev-hook status is optional.

## Tests (e2e, deterministic)

- Existing 35 tests stay green without behavior change (gesture gating plus the dev hook keep every request-count assertion intact).
- New coverage in `e2e/zoom.spec.ts` (or a sibling spec):
  1. Warm hit: zoom to a local-terrain camera with synthetic tiles and wait settled; reload the page in the same context at the same camera; assert zero (or near-zero) Terrarium network requests and that local terrain still renders.
  2. Focus pyramid: drive the focus path; assert destination plus parent-zoom tile requests for the bbox, bounded count (about <= 66), and that a second focus promptly supersedes the queue.
  3. Idle ring: settle, wait about 2.5 s, assert one ring batch at the current zoom and no repeat batch without movement.
  4. Cap/eviction: via the dev hook, set a small budget and seed many fake entries; assert oldest-first eviction and stats under budget.
  5. Fallback: `disable()` through the dev hook reproduces today's behavior byte for byte (network on every fetch, no console or page errors).
- Verification gates: `pnpm check`, full `pnpm test:e2e`, `pnpm build` all green; docs updated per the AGENTS stamping convention for whatever HEAD the implementation starts from.

## Sizing reference

- Whole home at z8: about 900 tiles, 35-50 MB. z9: about 3,600 tiles, 150-250 MB. z10: about 14,500 tiles, 0.6-1 GB. The 500 MB budget holds z8+z9 plus a large z10 slice; z11/z12 accrue only where a visitor pans (10-28 tiles per crop). One focus costs about 2-4 MB because parent levels are 1/4 and 1/16 of the crop's tile count.
- Persisting raw bytes bypasses S3 header uncertainty entirely; the exact decoder still runs on store hits, so cached elevation can never drift from the approved pipeline.

## Deferred follow-ups

- Full offline support (service worker for the app shell, shaders, photos) as a separate round.
- A user-invoked "download Indonesia" seed for the z8+z9 pyramid (~200-250 MB).
- Adaptive budget from `navigator.storage.estimate()` if the fixed 500 MB proves problematic on constrained devices.