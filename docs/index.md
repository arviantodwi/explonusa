<!-- last verified: 2026-12-21 -->

# Documentation index

Start here. Read the relevant sections below and use [Checks by change](testing.md#checks-by-change) to choose verification steps.

## Before editing

- Before changing `src/lib/engine/`, map textures, `src/lib/data/regions.ts`, region data or generation, picking or `/explore` map integration, load the [map-engine skill](../.agents/skills/map-engine/SKILL.md).
- For work involving approved design sources or copies, follow the [asset rules](engine.md#approved-shaders-and-textures).
- Before starting a server or checking a design implementation, read [server management and ports](architecture.md#development-server-management) and [browser verification](testing.md#browser-verification).

## Where to look

| Document                           | Use for                                                                     | Rough size |
| ---------------------------------- | --------------------------------------------------------------------------- | ---------- |
| [index.md](index.md)               | Routing, required skills and documentation maintenance                      | Short      |
| [architecture.md](architecture.md) | Setup, servers, ports, upgrades, deployment, routes, components and state   | ~2k words  |
| [engine.md](engine.md)             | Map API, rendering, assets, camera, picking, workers, terrain and caching   | ~5k words  |
| [geography.md](geography.md)       | Data generation, coordinates, region IDs, curated places, guides and search | ~3k words  |
| [styling.md](styling.md)           | Design tokens, component styles, responsive layout and accessibility        | ~2k words  |
| [attribution.md](attribution.md)   | Sources, licences and credits                                               | ~1k words  |
| [testing.md](testing.md)           | Required checks, browser verification, Playwright, fixtures and QA results  | ~6k words  |

## Maintenance

- Give each topic one home. Extend the closest document and link to it from other sections. Link every new document under `docs/` in the first column of the table above. Update entries when scope or rough size changes substantially.
- Start each file in `docs/` with `<!-- last verified: YYYY-MM-DD -->`. When a change invalidates guidance, correct it and check the affected sections against the implementation, configuration or test results before updating the date.
- Keep the previous date for formatting or stamp conversions alone. Git records revision history.
- Run `pnpm check:docs` after editing documentation or agent guidance. See [documentation checks](testing.md#documentation-checks) for supported references and limits.
