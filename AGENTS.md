# Explonusa agent guide

Before making changes, read [docs/index.md](docs/index.md). Follow its routing and load only the documents and required skills relevant to your task.

## Documentation

- Keep project knowledge and technical constraints in `docs/`. Update and verify any guidance your changes make inaccurate, following the index's maintenance rules.
- Edit this file only when standing agent instructions or collaboration policies change. Keep implementation details, commands, versions, test inventories, commit hashes and task progress out of it.

## Plans

- Keep project plans in `.openchamber/plans`.
- Before starting a task, if a plan for it exists, verify that it includes a `## Steps` section. If it does not, first add `## Steps` and populate it with a checklist of planned changes or tasks.
- Name the steps section `## Steps` verbatim. Do not use alternative wording, because OpenChamber determines plan completion from the checked items under `## Steps`.

## Collaboration

- Do not commit, push, create branches or rewrite history unless the user explicitly asks.
- Obtain explicit approval before any GitHub write, including issues, pull requests and comments.
- For visual checks, follow the [browser verification](docs/testing.md#browser-verification) and [development server](docs/architecture.md#development-server-management) rules.
- Run the checks required for the change. Report what changed, what you verified and what remains uncertain.
