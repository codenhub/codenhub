---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: Maintaining the bundled `coding` skill.
---

# Skill maintenance

## Adding a language reference

Each language gets one file, `skills/coding/references/languages/<language>.md`, named in the routing line in `SKILL.md`. Use the sections of `typescript.md`, dropping any with nothing to say:

1. A short intro naming the runtime and compiler versions the unmarked items hold for, and where to find the project's version.
2. **Conventions when the project has none:** compiler or linter settings, type and module conventions, naming, and the doc comment format.
3. One section per trap family the general rules point at: numbers and conversion, maps and absent values, text in other languages, dates and locale, processes and streams, errors, types, and packages.

Each item is a trap with the version it needs, not style advice the language's own tooling already enforces. Prefer items seen at least twice in reviews or eval runs, and mark any item added without that evidence.

## What not to add

Reviewers rejected these, so a rule that pushes toward them adds review work instead of removing it. `SKILL.md` already excludes most of them; keep it that way:

- Validation and limits for trusted, developer-only input, or for input a previous step already validated.
- Handling for inputs no current caller or document produces.
- Atomic writes or getter snapshots as unconditional rules; both depend on who controls the input.
- Exotic type-level and engine corner cases.
- New public API, new throws, or new exports added as part of a fix; those are decisions.
- Removing duplication across package boundaries.
- Norms from linters the project does not use.
- Micro-optimizations on rarely reached paths.

The review study these come from: [coding-skill-research.md](https://github.com/codenhub/codenhub/blob/fbf9fa866c9803fe332b853e7298fa35d8c1d51e/packages/skills/docs/internal/coding-skill-research.md).
