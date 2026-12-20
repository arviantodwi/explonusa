<!-- verified against 0000000 on 2026-12-20 --> (uncommitted)

# Documentation index

This is the complete routing list for `docs/`. Every file under `docs/` appears below with its ownership scope and rough size. There are no unrouted docs.

## Stamp convention

Every doc begins with a provenance stamp. The intended committed form is `<!-- verified against <short-sha> on YYYY-MM-DD -->`. This repository is intentionally uncommitted per the task's no-commit rule and has no `HEAD`, so every doc uses the pre-task placeholder stamp `<!-- verified against 0000000 on 2026-12-20 --> (uncommitted)`. Re-verify a doc against current code and update its stamp when a change invalidates a section; until a real commit exists, keep the `0000000` placeholder plus `(uncommitted)`.

## Routing list

| Doc                                | Ownership scope                                                                                                                                                                                                           | Rough size                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| [index.md](index.md)               | This routing list, ownership map, stamp convention and doc maintenance rules. Read first.                                                                                                                                 | ~29 lines / ~470 words    |
| [architecture.md](architecture.md) | Stack and build, SPA/static constraints, routes, component responsibilities, state flows, persistence, operational notes and known architectural limits.                                                                  | ~93 lines / ~1,460 words  |
| [engine.md](engine.md)             | Framework-free WebGL engine: approved shaders and textures, pass pipeline and uniforms, coordinate frame and camera math, picking encoding, public API, worker/tile boundary status, version pins and verification notes. | ~135 lines / ~2,050 words |
| [geography.md](geography.md)       | Region data generation and mapping audit: SVG/index/prototype sources, generator flags and checks, 514-id verification, spelling variants, generated file shapes, curated places/towns/guides mapping and limits.         | ~119 lines / ~1,670 words |
| [styling.md](styling.md)           | Pen token variables in `tokens.css`, shape/spacing/shadow/z/motion scales, 1600x960 layout metrics, responsive breakpoints, accessibility details and styling change checklist.                                           | ~76 lines / ~1,420 words  |
| [attribution.md](attribution.md)   | Canonical data, terrain, photography, font, icon/logo and shader attribution with source links and licence list.                                                                                                          | ~53 lines / ~580 words    |
| [testing.md](testing.md)           | Check/build/Playwright commands, browser setup, e2e test inventory, deterministic picking coordinate, manual verification record, gaps and change procedure.                                                              | ~83 lines / ~1,090 words  |

## Maintenance rules

1. Every new doc must start with the stamp line and be added to the routing table with its scope and rough size.
2. Extend the closest existing doc when a change fits its ownership scope; do not leave an unrouted doc or a duplicate ownership area.
3. Load only the docs needed for the task. Start with this index, then read the narrowest relevant doc (for example `engine.md` plus the map-engine skill for engine work, `geography.md` before regenerating data, `styling.md` for UI tokens or responsive layout).
4. Re-run or inspect the code before updating a stamp. Sizes in this table are rough and should be refreshed when a doc changes substantially.
5. Agent instructions live in `/AGENTS.md`; the engine skill lives at `.agents/skills/map-engine/SKILL.md` (repo-relative). Neither is under `docs/`.
