# Make scroll zoom follow the gesture

**Priority:** Stop discarding wheel input. Keep the existing +/− buttons and click-to-focus animations. Do not start by raising sensitivity or lowering terrain quality.

Tested `http://localhost:5173/explore` in `Explonusa.pen` → Ideation → browser `EIM2n` (1600 × 960, DPR 1). The comparison used the running app's camera API without editing the implementation. Paths below are in the app's `src/lib/`.

## Reproduction and measured result

Start at Fit (1×), pointer at `(650,440)` CSS px. Send a total of −240 vertical CSS pixels in pixel mode, resetting to Fit between runs. Read `window.__explonusaMap.getView().camera.z` 650 ms after the last event. A browser-dispatched wheel event at −120 px reached 1.39934× as expected. The timed bursts below used synthetic `WheelEvent`s on `canvas.map` to control spacing, not a physical trackpad.

| Same total input | Current final zoom | Frame-batched camera replay |
|---|---:|---:|
| 1 × −240 px | 1.95815× | 1.95815× reference target |
| 3 × −80 px, 75 ms apart | 1.34564× | 1.95815× |
| 12 × −20 px, 16 ms apart | 1.06288× | 1.95815× |
| 30 × −8 px, 8 ms apart | 1.02299× | 1.95815× |

The 30-event run was still at **1.00033× when the last event arrived**. It kept just 3.4% of the requested logarithmic zoom. Neither the 12- nor 30-event run issued a single mask request from Fit. That rules out tile loading as a necessary cause. The + button went from 1× to 1.8× and − returned to 1×.

## Why a scroll feels heavy

1. `engine/index.ts:1474–1483` → `onWheel()` passes **every** delta to `api.zoomBy(..., {ms:250})`. `zoomBy()` at 1654 builds a target from the currently displayed view. `flightTo()` at 574 replaces the last flight, including all its unapplied input. `paint()` at 1028 eases from zero again. `camera.ts::ease()` is `t²(3−2t)`: after 16 ms, only about 1.2% of a 250 ms flight has taken effect. Two events before one frame can overwrite each other entirely. A single button click does not have this problem.
2. Above 1.12× each flight can also prefetch its own destination. Starting at `{x:700,y:460,z:4}`, 12 × −20 px produced **4.25906× instead of 7.83260×**. The first 680 ms had median/p95 animation-frame intervals of 16.7/16.9 ms. Yet requests went from 1 to 13, only one additional field was accepted, and the final mask first appeared in the 3.45 s sample. `staleMaskReplies` rose by 22; those are replies, not 22 jobs.

## Recommended change

**Give wheel gestures a direct, frame-batched path.** Keep `cameraForZoomAt()` and `limitCamera()` in `engine/camera.ts`. Leave `MapTools.svelte`, keyboard zoom and focus flights alone.

- For a fixed cursor, accumulate signed log zoom `−clamp(deltaY * multiplier, −0.85, 0.85)` from **every** event. On the next animation frame apply `exp(sum)` once at the cursor with no flight. Reset the sum. Do not clamp the whole frame to one event's cap, debounce camera motion, or add synthetic inertia to OS momentum.
- **Browser A/B:** I replayed that calculation with `map.zoomBy(Math.exp(sum), {clientX:650, clientY:440, ms:0})` once per pending frame. From 4× it reached **7.83260× at 200 ms**, about 15 ms after the last input. The world point under the cursor stayed `(662.5,450)`. One new field request was sent, accepted by the 690 ms sample. From Fit, 30 small deltas took 16 camera updates and retained the full distance. This tests the camera path, not a patched wheel listener.
- **Production detail:** For moving anchors and reversals at the limits, compose events in order into a pending camera using `viewForCamera(pending ?? camera, ...)` and `cameraForZoomAt()` with canvas-local CSS coordinates. Commit once at the start of the existing `paint()` before building the view, avoiding an extra frame of latency. Cancel the previous flight on first valid wheel input, not on every tick. Keep camera epochs, invalidation, hover clearing and selection consistent. Discard queued input on drag, reset, resize, a competing focus command or teardown. Ignore zero vertical movement and no-op clamped targets; reversing at 1×/160× must respond immediately.
- Preserve the non-passive canvas listener and `preventDefault()` for handled map gestures. Initially keep pixel `0.0028`, line `0.065`, Ctrl+pixel `0.014`; explicitly handle page-mode units. Fine delta streams should track directly. If coarse wheel notches need smoothing, consume a retained target with short time-based easing, never restart a flight. Honor reduced motion.
- **Schedule refinement separately.** `flightTo(ms:0)` clears the refine timer, so the replay is not a complete long-gesture solution. Keep current valid coverage visible. Allow one mask computation in progress plus one replaceable latest target, refill during sustained movement when coverage requires it, then ensure the final view is requested after the existing ~110 ms quiet interval. Do not enqueue every intermediate position or cancel terrain retries for a no-op. See [coastal tide handoff](coastal-tide-zoom.md) for mask continuity.

## Steps

- [x] Reproduce the timed bursts at Fit and trace wheel handling, camera flights, frame scheduling, mask replies and terrain retries. Standalone Chromium at 1600 × 960, DPR 1: 30 × −8 px reached 1.02321× with zero mask requests; 1 × −240 px reached 1.95815×.
- [x] Compose each wheel delta and canvas-local anchor into a pending camera. Commit it once at the start of `paint()`, preserving the per-event cap, existing sensitivities and zoom limits. Convert page units using the canvas height in CSS pixels. All four Fit bursts reached 1.95815× on the first frame after the last event.
- [x] Handle flight interruption, hover, selection, no-ops and competing gestures or camera commands. Clear queued input on resize, reset and teardown.
- [x] Keep valid coverage visible, bound wheel refinement to one running mask and the latest view, and request final detail after 110 ms of quiet. Preserve focus prefetch, stale-reply checks and terrain retries. In Chrome, 12 × −20 px from 4× reached 7.83260× with one new mask, local terrain and less than 1 CSS px of drift.
- [x] Add regression tests for timing, anchors, limits, interruptions, sustained input and delayed masks. Check selection, buttons, keyboard, reduced motion and two-pointer pinch separately.
- [x] Update affected engine and testing guidance. Static checks, documentation checks, the production build and all 49 Playwright tests passed. Verified Fit and zoom on `/explore` in Chrome at 1600 × 960, DPR 1, with live terrain and no console errors.
- [x] Verify a physical notched mouse, two-finger trackpad scroll and pinch in a standalone browser. Automated Chrome input confirmed Ctrl+wheel delivery on the canvas; hardware feel remains unverified.

## Acceptance checks

- Equal total deltas at 8/16/75 ms spacing finish within 1% of the same target. Start moving on the next available frame. No 250 ms tail on fine scroll. Repeat in reverse and with mixed directions. The off-center anchor drifts less than 1 CSS px unless constrained by map bounds.
- Repeat the 4× test, a sustained multi-second zoom, fast reversals, interruption of a focus flight, and both zoom limits. No worker backlog, stuck coarse detail or late camera jump. Check +/−, selection, keyboard and two-pointer pinch separately.
- Test a notched mouse, ordinary two-finger scroll and pinch on real hardware in a standalone browser. In `EIM2n`, Ctrl+wheel did not reach a window capture listener while plain wheel did. Treat that as an input-delivery question for the host, not evidence that the app's Ctrl sensitivity is wrong. Do not globally suppress browser accessibility zoom.
