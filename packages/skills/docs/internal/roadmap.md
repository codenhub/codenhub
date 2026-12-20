---
status: DRAFT
last_updated: 2026-12-20
scope: `@codenhub/skills` direction.
---

# Roadmap

## Purpose

Durable direction for `@codenhub/skills`. The repo-wide roadmap is `docs/roadmap.md`.

## Current Focus

- The installer CLI is the product's entry point; the package exports no library API.
- Keep the bundled skills to the `writing-skills` rules, and evaluate behavioral changes before they ship.
- Maintain licensing, copyright, and attribution notices for shipped assets.

## Planned

- Validate `npx @codenhub/skills@latest` and `pnpm dlx @codenhub/skills@latest` on a clean machine.
- Run multi-model baseline-vs-skill evaluation rounds on `evals/design/` (see [design-skill-eval.md](design-skill-eval.md)) and tighten `design` and frontend `coding` rules from observed failures.
- Publish the flagship interactive UI craft article (_"Why AI UIs Still Feel Like AI — And How Linear & Apple Actually Build Software"_) alongside runnable side-by-side specimens (parametric 3-input OKLCH theme derivation, 10x slow-motion safe-triangle + origin-aware fast `ease-out` popover, tooltip warmup + non-jumping multi-select picker, light/dark optical elevation + scroll-edge glass, and a 4-column agentic workbench) on `apps/docs` and `apps/www`.
- Add Rust and Python references to `coding`, following [Adding a language reference](maintenance.md#adding-a-language-reference).
- Move coding checks a tool can enforce out of the skill. Prefer compiler flags and oxlint, then CodeQL in CI: `exactOptionalPropertyTypes` repo-wide, `erasableSyntaxOnly` in `packages/tools`, oxlint rules for `prefer-object-has-own`, `innerHTML` with template literals, and `waitForTimeout`, and `expectTypeOf` tests for exported generics. Evidence: [coding-skill-research.md](https://github.com/codenhub/codenhub/blob/fbf9fa866c9803fe332b853e7298fa35d8c1d51e/packages/skills/docs/internal/coding-skill-research.md).
- Close the `design` landing-page gap the D7 runs left ([results](https://github.com/codenhub/codenhub/blob/fbf9fa866c9803fe332b853e7298fa35d8c1d51e/packages/skills/docs/internal/design-skill-research.md#key-findings-from-round-4)): no revision passed twice in a row, run-to-run variance (about 2 points of 25) matches the later revisions' effects, and ranking revisions takes about five runs each. Objections that repeat across runs: every builder picks the same section order; the page reads as dark-skinned documentation in small gray type with a heading, intro and widget rhythm; too much explanatory prose; a uniform feature grid; a hedge under each figure despite the one-disclosure rule; phone finishing defects.
- Ask for maintainer-only material early. Without a capture of the running app and a measured comparison, the D7 ceiling is about 20 of 25; runs asked for both only at the handoff, partly because `claude -p` cannot ask mid-run.
- Weigh the cost of the `design` process: a D7 page takes 10 to 29 minutes and $3 to $9, against 9 minutes and $2.27 without it, and the costliest run did not score higher.
- Run D7 evaluations outside a harness that brings its own page conventions; Claude Code's artifact skill moved pages under `.claude/landing/`, dropped a charset, and left a preview server running.
- Track which skills the installer wrote, so it can remove skills a release drops without `--cleanup` deleting unmanaged ones. Waits on a decision about the new CLI surface it needs.

## Not Planned

- **Treating every change to a skill's behavior as breaking.** Nearly every skill change alters what an agent does, so that rule would make almost every release a major one, and the version would no longer tell consumers which upgrades need their attention. The versioning rules in [Skills](../skills.md#versioning) keep a major for a removed or renamed skill.
- **A programmatic API for installing skills.** A library export cannot reach the bundled skills. A repository that wants the skills in every harness without choosing one gets them from `--link` and a pinned development dependency run from a script ([CLI guide](../cli.md#set-up-a-shared-repository)); an API would only produce the same per-harness copies one level lower. Revisit when a tool needs to embed the installer rather than run it.
- **A `writing-functions` skill.** `coding` covers it. A broad `coding` skill overlaps `ponytail`, `test-driven-development`, and `naming` and loads on every coding task, but the baseline runs in [coding-skill-research.md](https://github.com/codenhub/codenhub/blob/fbf9fa866c9803fe332b853e7298fa35d8c1d51e/packages/skills/docs/internal/coding-skill-research.md) show the gaps lie in inputs, failures, state, and tests, not in function design alone. The overlap with `ponytail` and `test-driven-development` is resolved by giving them one shared rule for tests, reports, and scope; `naming` overlaps only the one-line naming default. The load is cut by moving detail into references. The narrower `writing-functions` skill was rejected because it would miss those gaps.
