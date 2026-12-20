<!-- verified against 72727c7 on 2026-12-20 --> (uncommitted)

# Documentation index

This is the complete routing list for `docs/`. Every file under `docs/` appears below with its ownership scope and rough size. There are no unrouted docs.

## Stamp convention

Every doc begins with a provenance stamp. Committed docs use `<!-- verified against <short-sha> on YYYY-MM-DD -->`, where `<short-sha>` is the commit the doc was verified against. When a task ends without a commit, stamp the pre-task HEAD SHA and add `(uncommitted)` after the comment. This responsive desktop round is uncommitted on top of pre-task HEAD `72727c7` (2026-12-20), so every doc is stamped `<!-- verified against 72727c7 on 2026-12-20 --> (uncommitted)`. Re-verify a doc against current code and update its stamp whenever a change invalidates a section.

## Routing list

| Doc                                | Ownership scope                                                                                                                                                                                                                                           | Rough size                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| [index.md](index.md)               | This routing list, ownership map, stamp convention and doc maintenance rules. Read first.                                                                                                                                                                 | ~29 lines / ~495 words    |
| [architecture.md](architecture.md) | Stack and build, SPA/static constraints, routes, responsive Explore layering, component responsibilities, state flows, persistence, operational notes and deferred limits.                                                                                | ~94 lines / ~1,675 words  |
| [engine.md](engine.md)             | Framework-free responsive WebGL engine: approved runtime shaders, archived static pair, wings texture, two-pass pipeline, `pe9hN` home camera derivation, DPR caps, resize policy, picking encoding, API, deferred worker/tile/zoom scope and QA results. | ~201 lines / ~2,760 words |
| [geography.md](geography.md)       | Region data generation and mapping audit, responsive home framing/wings projection, 514-id verification, spelling variants, generated shapes, curated places/towns/guides mapping and limits.                                                             | ~136 lines / ~2,050 words |
| [styling.md](styling.md)           | Pen token variables in `tokens.css`, shape/spacing/shadow/z/motion scales, responsive desktop `pe9hN` rules for all four reference frames, preserved mobile breakpoints, accessibility and styling checklist.                                             | ~100 lines / ~2,090 words |
| [attribution.md](attribution.md)   | Canonical data, terrain, ultrawide wings provenance, photography, font, icon/logo and shader attribution with source links and licence list.                                                                                                              | ~54 lines / ~715 words    |
| [testing.md](testing.md)           | Check/build/Playwright commands, 15-test inventory (q4UL7 + responsive frames + DPR + resize/edge), deterministic coordinates, responsive QA record, gaps and change procedure.                                                                           | ~105 lines / ~1,505 words |

## Maintenance rules

1. Every new doc must start with the stamp line and be added to the routing table with its scope and rough size.
2. Extend the closest existing doc when a change fits its ownership scope; do not leave an unrouted doc or a duplicate ownership area.
3. Load only the docs needed for the task. Start with this index, then read the narrowest relevant doc (for example `engine.md` plus the map-engine skill for engine work, `geography.md` before regenerating data, `styling.md` for UI tokens or responsive layout).
4. Re-run or inspect the code before updating a stamp. Sizes in this table are rough and should be refreshed when a doc changes substantially.
5. Agent instructions live in `/AGENTS.md`; the engine skill lives at `.agents/skills/map-engine/SKILL.md` (repo-relative). Neither is under `docs/`.
