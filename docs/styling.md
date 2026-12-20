<!-- verified against 0000000 on 2026-12-20 --> (uncommitted)

# Styling

## Approach

- No CSS framework and no utility-class runtime. Styles are Svelte component-scoped `<style>` blocks plus one global token file and one minimal reset.
- `src/lib/styles/tokens.css` is the single source of design variables. It is imported once in `src/routes/+layout.svelte` together with `src/app.css`. The file holds the Pen palette/control variables, shape radii, spacing rhythm, shadows, z-layers, motion timings and font stacks as CSS custom properties.
- `src/app.css` contains only the font smoothing/base rules, box-sizing, reset of margins and form controls, focus-visible outline, selection color, `.sr-only`, and the global reduced-motion clamp. There are no component classes there.
- Plain CSS `clamp()`, media queries, `100dvh`/`100svh`, gradients and `@keyframes` handle responsive and atmospheric behavior.
- Fonts are self-hosted via the Fontsource variable packages imported in `src/routes/+layout.svelte`: Inter variable for UI, Manrope variable for display. No runtime Google Fonts or CDN request is made.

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

Spacing tokens: `--space-edge: 32px`, `--space-guide: 22px`, `--space-result: 14px`, `--space-tight: 8px`, `--space-control: 10px`, `--space-12: 12px`, `--edge: clamp(20px, 2vw, 32px)`. At 1600 px the edge is 32 px, matching the Pen frame.

Shadows: `--shadow-panel: 0 14px 48px #000714bf` (Pen panel shadow), `--shadow-ask` (two-layer prompt shadow from Pen), orb, pin ring and pin core glows.

Z-layers: features 1, tools 3, dock 4, panel 5, nav 6, popover 7, toast 8 as `--z-*` tokens. Inside `.feature-layer`, pins, labels, towns and guide route increment from the features layer without leaving the local stacking context.

Motion tokens: `--dur-hover: 180ms`, `--dur-panel: 320ms`, `--dur-readout: 380ms`, `--dur-flight-bali: 1120ms`, `--dur-flight-place: 790ms`, `--dur-flight-town: 820ms`, `--dur-flight-home: 740ms`, `--dur-flight-national: 750ms`, `--dur-flight-library: 640ms`, `--dur-zoom: 250ms`, `--dur-pan: 200ms`, `--dur-toast: 2200ms`. The engine uses the same flight/wake numbers directly; CSS transitions use the duration tokens. Global `@media (prefers-reduced-motion: reduce)` clamps animation and transition durations, and the engine snaps flights and freezes shader time.

## Reference layout at 1600x960 (`/explore`)

- Navigation: `top: 22px`, `left/right: var(--edge)`, 48 px tall. Brand mark 38 px plus 10 px gap and Manrope 24/700 with `letter-spacing: -1px`. Search pill 314x44 on the right with 16 px left padding, 20 px search icon, 47 px text start, 13 px right padding, 40x24 `⌘ K` chip, 22 px radius, surface-search fill and line-control stroke.
- Island labels: projected to the five Pen centers (`326,408.125`, `575,634.125`, `660,381.125`, `922,442.125`, `1383,540.125`), Inter 550, 12.5 px at 1600 px via `clamp(8.5px, 0.78125vw, 12.5px)`, `letter-spacing` up to 3.2 px, color map-island. They fade out above zoom 4.1; JAVA, KALIMANTAN and SULAWESI hide under 600 px.
- Pins: 44x44 invisible buttons with an 18x18 ring and 7x7 core centered at each anchor. Ring fill `--pin-fill`, border `--pin-ring`, outer glow `--shadow-pin`; core `--pin-center` with `--shadow-pin-core`. Featured Bali is 20x20. Hover/focus/selected scales the ring 1.55x and shows the glass tip (62x46 photo for photo pins). 14 pins total at the Pen anchors.
- Guide route: dashed `#bcf8ff` cubic path at 2.4 px with 6/7 dash, 24 px number circles and compact glass labels; only for Bali-only guides.
- Ambient overlays: top gradient 194 px (`#040a15` 100% -> 61% -> transparent) and bottom gradient 230 px (transparent -> 57.6% -> 91.8% -> `#040a15`), scaled by clamp on shorter screens.
- Dock: centered, width 636 px (capped to viewport minus edges), `bottom: clamp(18px, 4.27vh, 41px)`, 16 px gap between four chips and the 68 px ask bar. Chips are 38 px pills, radius 21 px, surface-suggestion, 13.5/500 text with 18 px icon. Ask bar is 68 px with 34 px radius, gradient padding-box fill `linear-gradient(180deg, #183451fa, #0c2038fd)`, 249deg gradient border, shadow, 38 px orb, 17/400 input, 44 px gradient send circle.
- Map tools: right edge, `bottom: clamp(65px, 8.33vh, 80px)` (80 px at 960 height, so the stack top lands at y=666). 48 px circular-equivalent (25 px radius) buttons, 10 px gap, zoom stack 48x98 with a 28x1 separator. Icons 22 px. Minus is muted (#8b9fb5) until zoom is above 1.
- Map position: left `calc(edge + 4px)` at 1600 = 36 px, `bottom: 49px` for the child block so the top row lands at y=836 and scale at y=887. 252 px wide, 19/550 `Indonesia` label, earth icon 22 px, chevron 17 px. Scale bar uses 1 px line and 7 px ticks, label 12/450.
- Readout: absolutely above the position chip, eyebrow 11.5/600 uppercase tracking 0.14em in icon-suggestion, name Manrope up to 30/600 `-0.8px`, fade/slide 380 ms, only visible while a region or town is active. When a desktop panel is open the position/readout block shifts right of the panel with a 380 ms transition.
- Credits: `right: calc(var(--edge) - 4px)` (28 px at 1600), `bottom: 24px` on the padded trigger, Inter 11.5/400 `--text-credits`; exact visible string has `BIG`, `Natural Earth`, `Mapzen`, `USGS`, `NOAA` and `Credits` separated by middle dots and slashes. Text lands at x=1229 and baseline center around y=925 at 1600x960.
- Panel: `top: 102px`, `left: var(--edge)`, `bottom: 32px`, width `clamp(370px, 26vw, 412px)`, radius 26, panel shadow, dark glass fill with backdrop blur, 320 ms slide/fade. Internal spacing 20-22 px; titles 32/700 Manrope `-1.1px`; rows radius 17, photo thumbnails 68x56 (hero 78x64) at radius 11; primary CTA 46 px pill with action gradient; follow-up AskBar 62 px.
- Toasts: pill above the dock, z-layer toast, 2.2 s visibility.

## Breakpoints and responsive rules

- `> 1220px` and `<= 1220px`: no separate CSS breakpoint; the panel width clamps between 370 and 412 px, the dock width is capped by `calc(100vw - 2 * var(--edge))`, and chips wrap if needed.
- `<= 1000px` (and `>= 821px`): the readout/scale block compresses when a panel is open; the scale bar hides when the panel is open at this width.
- `<= 820px`: the panel becomes a bottom sheet at `left/right/bottom: 12px` with `max-height: min(46dvh, 390px)` and a slide-up animation; map tools move to the top right under the nav; pin tips hide; position and credits move above the dock and hide while the sheet is open; the scale bar hides.
- `<= 680px`: dock chips shrink to 34 px and may wrap into a second row; dock bottom gap tightens.
- `<= 600px`: island labels shrink to 8 px with 1.3 px tracking; JAVA/KALIMANTAN/SULAWESI hide; search shortcut chip hides; input fonts adjust; AskBar shortens its placeholder to `Ask Explonusa…`.
- `<= 520px`: the `Explonusa` wordmark hides in the brand lockup, leaving the four-wedge mark.
- Short viewport height (`<= 730px` with desktop panel, `<= 650px` for ambient/tools-style rules): panel top/bottom, ambient heights and dock spacing tighten.

## Accessibility and interaction details

- All icon-only controls have `aria-label`; the map canvas has descriptive `aria-label`; `role=combobox/listbox/option`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, `aria-selected` are wired on search. Panels use an `aside` with labels; toasts/readouts use polite live regions.
- Focus-visible uses a 2 px `--brand-current` outline globally; the map canvas uses an inset ring. Pin and control hit areas are at least 42-44 px on mobile; the visual glow is smaller.
- The orb is decorative (`aria-hidden`) and its CSS fallback gradient shows if WebGL is unavailable.
- Hover-only details (pin tips, guide stop labels) are suppressed or replaced by click targets on small/touch layouts.
- `pointer-events: none` on decorative overlay layers ensures the canvas receives drag, wheel and pinch gestures; buttons re-enable pointer events locally.

## Styling change checklist

1. Put new reusable values in `tokens.css`, not as hard-coded colors in components.
2. Keep component CSS scoped. Use `:global(...)` only for Bits UI portal/trigger elements whose roots live outside the component template.
3. Preserve the 1600x960 reference positions for overlays; projected coordinates come from `discovery.project`, never from static pixel offsets.
4. Re-run `pnpm check`, `pnpm build`, `pnpm test:e2e` and check 1600x960 plus a narrow (about 390x844) viewport.
