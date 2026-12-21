<!-- last verified: 2026-12-21 -->

# Styling

## Approach

- No CSS framework and no utility-class runtime. Styles are Svelte component-scoped `<style>` blocks plus one global token file and one minimal reset.
- `src/lib/styles/tokens.css` is the single source of design variables. It is imported once in `src/routes/+layout.svelte` together with `src/app.css`. The file holds the Pen palette/control variables, shape radii, spacing rhythm, shadows, z-layers, motion timings, font stacks and responsive desktop layout variables.
- `src/app.css` contains only the reset, font smoothing/base rules, focus-visible outline, selection color, `.sr-only` and the global reduced-motion clamp. There are no component classes there.
- Plain CSS `clamp()`, media queries, `100dvh`/`100svh`, gradients and `@keyframes` handle responsive and atmospheric behavior.
- Fonts are self-hosted via the Fontsource variable packages imported in `src/routes/+layout.svelte`: Inter variable for UI, Manrope variable for display. No runtime Google Fonts or CDN request is made.
- Desktop >=1600 CSS px follows the approved responsive map handoff, Pen note `pe9hN` ("Explonusa · Large-screen map handoff", frames `D1JdwJ` 1920x1080, `PtrnB` 2560x1440, `fcLEM` 3840x2160, `k6Cz7l` 3440x1440). The q4UL7 1600x960 frame remains the reference, not the maximum width. Mobile `<=820px` styles are intentionally preserved from the previous round.

## Pen variables in `tokens.css`

| Group          | Custom properties                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Brand          | `--brand-midnight` `#040a15`, `--brand-horizon` `#7eb5fd`, `--brand-current` `#75d8f9`, `--brand-sea-mist` `#daf8ff`, `--brand-moonlight` `#f0fbff`                                              |
| Relief         | `--relief-open-water` `#031025`, `--relief-lowlands` `#0e2237`, `--relief-slopes` `#2b4f6e`, `--relief-peaks` `#528cb3`, `--relief-reflections` `#88c0f3`                                        |
| Surfaces       | `--surface-search` `#0f1d31de`, `--surface-tools` `#0e1e33eb`, `--surface-suggestion` `#0d1c30ea`, `--surface-shortcut` `#c1e3ff0a`                                                              |
| Lines          | `--line-control` `#badcff30`, `--line-suggestion` `#badcff38`, `--line-divider` `#a6cbe938`                                                                                                      |
| Text           | `--text-primary` `#f2f8ff`, `--text-suggestion` `#dbeaf9`, `--text-prompt` `#cbdff0`, `--text-placeholder` `#aec4d9`, `--text-credits` `#91aac3`, plus shortcut text `--text-shortcut` `#c1d6e9` |
| Icons          | `--icon-suggestion` `#a4e0fc`, `--icon-on-action` `#05223d`                                                                                                                                      |
| Map            | `--map-island` `#d4ebffc2`, `--map-scale` `#b7daf6`                                                                                                                                              |
| Pins           | `--pin-center` `#edffff`, `--pin-ring` `#caeeffc9`, `--pin-fill` `#a0f2ff40`, `--pin-inner-glow` `#73edff`, `--pin-outer-glow` `#78f2ffd9`                                                       |
| Prompt/ask bar | `--prompt-top` `#183451fa`, `--prompt-bottom` `#0c2038fd`, `--prompt-edge-start` `#aaf6ff94`, `--prompt-edge-middle` `#8bcaff48`, `--prompt-edge-end` `#cbf4ff73`                                |
| Action         | `--action-start` `#c9faff`, `--action-end` `#79cdfd`                                                                                                                                             |

Shape tokens: `--radius-panel: 26px`, `--radius-card: 17px`, `--radius-inset: 11px`, `--radius-search: 22px`, `--radius-ask: 34px`, `--radius-suggestion: 21px`, `--radius-tool: 25px`, `--radius-shortcut: 6px`, `--radius-control: 24px`, `--radius-pill: 999px`.

Spacing tokens: `--space-edge: 32px`, `--space-guide: 22px`, `--space-result: 14px`, `--space-tight: 8px`, `--space-control: 10px`, `--space-12: 12px`, legacy mobile `--edge: clamp(20px, 2vw, 32px)`, and the responsive desktop set:

```css
--inset-side: clamp(32px, 2vw, 64px);
--header-top: min(2.3vh, 44px);
--bottom-inset: min(3.65vh, 64px);
--composer-width: clamp(636px, 36vw, 760px);
```

Shadows: `--shadow-panel: 0 14px 48px #000714bf` (Pen panel shadow), `--shadow-ask` (two-layer prompt shadow), orb, pin ring and pin core glows.

Z-layers: features 1, tools 3, dock 4, panel 5, nav 6, popover 7, toast 8 as `--z-*` tokens.

Motion tokens: `--dur-hover: 180ms`, `--dur-panel: 320ms`, `--dur-readout: 380ms`, `--dur-flight-bali: 1120ms`, `--dur-flight-place: 790ms`, `--dur-flight-town: 820ms`, `--dur-flight-home: 740ms`, `--dur-flight-national: 750ms`, `--dur-flight-library: 640ms`, `--dur-zoom: 250ms`, `--dur-pan: 200ms`, `--dur-toast: 2200ms`. The engine uses the same flight/wake numbers directly; CSS transitions use the duration tokens. Global `@media (prefers-reduced-motion: reduce)` clamps animation/transition durations, and the engine snaps flights and freezes shader time.

## Responsive desktop rules (handoff `pe9hN`)

### Reference frames

| Frame    | Viewport              | Home scale `s` | Side inset | Composer | Ruler            | Island size / tracking      |
| -------- | --------------------- | -------------- | ---------- | -------- | ---------------- | --------------------------- |
| `D1JdwJ` | 1920x1080 (Full HD)   | 1.20x          | 38 px      | 691 px   | 500 km at 159 px | 15 px / 3.84 px (`0.256em`) |
| `PtrnB`  | 2560x1440 (QHD)       | 1.60x          | 51 px      | 760 px   | 500 km at 212 px | 18 px / 4.608 px            |
| `fcLEM`  | 3840x2160 (4K)        | 2.40x          | 64 px      | 760 px   | 250 km at 159 px | 18 px / 4.608 px            |
| `k6Cz7l` | 3440x1440 (Ultrawide) | 1.80x          | 64 px      | 760 px   | 250 km at 119 px | 18 px / 4.608 px            |

For comparison, q4UL7 at 1600x960 has `s = 1`, 32 px inset, 636 px composer, 500 km at 132.7 px, and 12.5 px island labels with 3.2 px tracking. The same formulas reproduce that frame.

### Layout formulas and measured matches

- **Navigation:** `top: var(--header-top)`, `left/right: var(--inset-side)`, 48 px high. The logo (38 px mark + Manrope 24/700 `-1px` wordmark) and the 314x44 search pill stay at their original sizes; the search pill sits 2 px below the nav top at the right inset. Measured frame origins: 38,25 / 51,33 / 64,44 / 64,33; widths 1844 / 2458 / 3712 / 3312.
- **Explore with AI / composer:** `.dock` is centered, `width: var(--composer-width)`, `bottom: var(--bottom-inset)`, `padding-bottom: 6px`, flex column with 16 px gap. Its border box is 128 px tall (38 px prompt row + 16 px gap + 68 px ask bar + 6 px bottom pad). The four prompt chips keep their fixed 38 px pill sizing and are centered 16 px above the ask bar. Ask bar is 68 px high with 34 px radius, gradient padding-box fill, 249deg gradient border, 38 px orb, 17/400 input, 44 px send circle 12 px from the right edge. Frame origins: 614.5,913 (691x128) / 900,1259 (760x128) / 1540,1968 (760x128) / 1340,1259 (760x128); ask bars land at y 967 / 1313 / 2022 / 1313 and widths 691 / 760 / 760 / 760.
- **Map tools:** `right: var(--inset-side)`, `bottom: calc(var(--bottom-inset) + 45px)`. Buttons stay 48 px; layers at origin, fit 58 px lower, zoom stack 98 px tall starting 116 px lower. Container render height is 214 px, which places the visual stack at y 782 / 1128 / 1837 / 1128 (Pen frame height 215 includes rounding slack). Right positions: x 1834 / 2461 / 3728 / 3328.
- **Map position and ruler:** `.position-wrap` is `left: calc(var(--inset-side) + 4px)`, `bottom: calc(var(--bottom-inset) + 14px)`, width 252 px. Its content is 75 px tall (24 px top row, 27 px gap, 24 px scale row), so the top row lands at frame y 952 / 1298 / 2007 / 1298 with x 42 / 55 / 68 / 68. Earth icon 22 px, `Indonesia` 19/550 `-0.5px`, chevron 17 px. The hover/selection readout sits above the chip and fades/slides over 380 ms.
- **Ruler math:** At home `1° longitude = 29.552 * s` px. Screen pixels per km are `29.552 * s * z / 111.32`. Distances are chosen from `[500, 250, 200, 100, 50, 25, 20, 10, 5, 2, 1]` as the largest whose bar is at most 220 px, and recalculated on every camera/zoom change through `MAX_ZOOM = 160` (at deep zoom the list bottoms out at 1 km; focus flights such as Sintang now reach ~12–13x). At home this picks 500 km for 1920 and 2560, and 250 km for 4K and 3440 because a 500 km bar would be 319 px or 239 px (over 220 px). Measured home widths: 159.28, 212.38, 159.28, 119.45 px, within 0.45 px of the Pen values. The scale bar has three ticks (start, mid, end) and a 12/450 label 14 px after the bar. The bar has `max-width: 220px` and a 250 ms width transition.
- **Credits:** trigger text box is right-aligned to `width - var(--inset-side)` with Inter 11.5/400 `--text-credits`; the trigger carries 4 px horizontal and 2 px vertical padding for its hit area, so the trigger sits at `right: calc(var(--inset-side) - 4px)` and `bottom: calc(var(--bottom-inset) - 9.5px)`. The inner `.credits-text` span (line-height 1.26) lands at x 1543 / 2170 / 3437 / 3037 and y 1034 / 1380 / 2089 / 1380, matching the Pen text nodes within about 0.5 px.
- **Island labels:** `font-size: clamp(12.5px, 0.78125vw, 18px)`, `letter-spacing: 0.256em`, weight 550, color `--map-island`. Centers project from the q4UL7 world anchors through the home camera. They fade out above zoom 4.1. Measured centers match the Pen frames (SUMATRA 391.2/453.75, 521.6/605 etc.) and computed sizes/tracking are 15 px / 3.84 px at Full HD and 18 px / 4.608 px at QHD, 4K and Ultrawide.
- **Pins:** Base ring 18 px and core 7 px, sized with `--pin-scale = min(sqrt(s), 1.2)` set on `main.explore` from `mapView.homeScale`. Rings are `18px * scale` and cores `7px * scale`; at Full HD the scale is 1.09545 (19.718 px ring, 7.668 px core) and at QHD, 4K and Ultrawide it is capped at 1.2 (21.6 px ring, 8.4 px core). All 14 pin centers match the Pen frames within 0.015 px. Hover/focus/selected rings still scale 1.55x and glow. Pin hover tips (glass name/photo cards) grow from their anchor with `transform-origin: 50% calc(100% + 18px * var(--pin-scale))`; the closed state is 0.92x pin scale, the open state is the full pin scale (up to 1.2x at large viewports). Tips are hidden on `<=820px`.
- **Ambient light:** On desktop (`min-width: 821px`) the dawn gradient is `20.2vh` tall and the ocean-depth gradient is `24vh` tall, both spanning the full viewport; that gives 218/259, 291/345, 436.3/518.4 and 291/345 px at the four frames, within 0.7 px of Pen heights 218/259, 291/345, 437/518, 291/345. The shader supplies the map behind them; there are no flat bars.
- **Panel:** Desktop side panels still use top 102 px, bottom 32 px, width `clamp(370px, 26vw, 412px)`, radius 26, panel shadow and 320 ms slide/fade, with `left: var(--inset-side)`. Map position/readout shifts right of the open panel; at 821-1000 px the ruler hides while a panel is open. Mobile keeps the `<=820px` bottom sheet at `max-height: min(46dvh, 390px)`.
- **Search, tools and logo sizes:** The handoff explicitly keeps the logo, 314x44 search field and 48 px tools at their q4UL7 sizes; only their positions/insets respond. Font sizes inside those controls are unchanged.

### Zoom detail presentation (handoff `LRen7`)

- The approved zoom relief/tide shaders render only the map canvas. Navigation, ambient dawn/ocean gradients, dock/panel, tools, readout/ruler, credits, labels, pins and town overlays stay in the DOM outside both passes, so chrome is never warped or faded by terrain transitions.
- On the 1920x1080 4x/8x/24x zoom states the existing responsive `pe9hN`/q4UI geometry is otherwise unchanged: the same insets, composer, native 48 px tools, 252 px position block, 314x44 search, 380 ms readout and 18 px-class island labels/pins remain. Deep zoom hides island labels above `z > 4.1` as before; the dynamic ruler recalculates from the same `29.552 * s * z / 111.32` formula and distance list, including the 1 km option.
- Focused regions use the approved `localVeil` blue wash from 1.12x to 5.6x with 24% base color and four nearby samples for fine ridges; surf stays island-only and the foreign-coast/frontier B=0 eligibility gate suppresses surf along Malaysia/neighbor coasts. No extra CSS overlay or brightness multiplier is used for hover.
- Tall viewports can use the approved shader's optional `u_caps` vertical context (`vertical-context.png`) for north/south context; the 16:9 desktop reference frames disable that branch and retain the exact q4UL7/FHD layouts.
- Reduced motion freezes shader time at 1.78 s and snaps flights/wake/light/blend/terrain transitions; no additional CSS zoom animation was added.

### Frame anomaly

The QHD frame `PtrnB` draws its Map position container at 298 px wide (with a 297 px scale frame) while q4UL7, Full HD, 4K and Ultrawide use 252 px. The implementation follows the handoff formula and keeps 252 px at every viewport. At QHD the 212 px bar plus 14 px gap and label extends slightly beyond the nominal 252 px box without clipping because the container does not hide overflow. The 298 px frame is treated as a Pen autosize outlier and is not hard-coded.

## Breakpoints and responsive scope

- **Desktop new rules:** Applied at `min-width: 821px` / base styles. At 821-1599 px the same clamp/vh formulas still work: inset bottoms out at 32 px, header uses 2.3vh, composer bottoms out at 636 px minus viewport safety, and labels stay at the 12.5 px minimum.
- **`<= 820px` (mobile preserved):** Navigation goes back to `top: 16px`, `left/right: var(--edge)`; dock returns to the prior bottom `clamp(18px, 4.27vh, 41px)`, width `min(636px, calc(100vw - 2 * var(--edge)))`, no bottom pad; panel is a bottom sheet with a slide-up keyframe; tools move to the top right under the nav; pin tips hide; position and credits move above the dock and hide while the sheet is open; scale hides; pin rings revert to 16 px (18 px featured) and cores to 7 px; island labels revert to 8 px / 1.3 px tracking; ambient gradients retain their mobile clamp.
- **`<= 680px`:** Dock chips shrink to 34 px and wrap, gap tightens to 10 px and bottom is 18 px.
- **`<= 600px`:** JAVA, KALIMANTAN and SULAWESI labels hide; shortcut chip hides; input fonts adjust; AskBar shortens its placeholder to `Ask Explonusa…`.
- **`<= 520px`:** The `Explonusa` wordmark hides in the brand lockup, leaving the four-wedge mark.
- **Short desktop heights (`<= 730px` panel, `<= 650px` ambient/tools-style rules):** Existing compact-height rules still tighten the panel and ambient heights.

## Accessibility and interaction details

- All icon-only controls have `aria-label`; the canvas has a descriptive `aria-label`; search uses `role=combobox/listbox/option`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, `aria-selected`. Panels use labelled `aside` elements; readouts and toasts use polite live regions.
- Focus-visible uses a 2 px `--brand-current` outline globally; the canvas uses an inset ring. Pin buttons stay 44x44 CSS px while their visual rings scale, preserving touch/click targets.
- The orb is decorative (`aria-hidden`) and has a CSS fallback gradient if WebGL is unavailable.
- Hover-only details (pin tips, guide stop labels) are suppressed or replaced by click targets on small/touch layouts.
- Decorative layers use `pointer-events: none` so drag, wheel and pinch reach the canvas; buttons re-enable pointer events locally.

## Styling change checklist

1. Put new reusable values in `tokens.css`, not as hard-coded colors in components.
2. Keep component CSS scoped. Use `:global(...)` only for Bits UI portal/trigger roots and scoped menu hooks.
3. Preserve both reference contracts: q4UL7 at 1600x960, the `pe9hN` frames at 1920x1080 / 2560x1440 / 3840x2160 / 3440x1440, and the untouched `<=820px` mobile styles.
4. Overlay positions come from `discovery.project` (responsive home camera), never static pixel offsets.
5. Follow [Checks by change](testing.md#checks-by-change). For layout changes, compare the affected desktop frames and check mobile manually if impacted. For zoom presentation changes, compare the three QA presets in `e2e/zoom.spec.ts`.
