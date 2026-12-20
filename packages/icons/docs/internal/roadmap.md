---
status: APPROVED
last_updated: 2026-12-07
scope: `@codenhub/icons` package direction.
---

# Roadmap

## Purpose

This roadmap tracks durable direction for `@codenhub/icons` without duplicating issue tracking. [Registry architecture](./registry-architecture.md) owns how families are stored, generated, licensed, and resolved, and [Motion](./motion.md) owns the decisions of its own part.

Finished work is not tracked here. What shipped belongs in those documents, the changelog, and repository history, not in a completed-work checklist.

## Supported surface

The public documentation owns the consumer contract under `docs/specs/packages-documentation.md`, the package manifest's `exports` the importable surface, and [CSS packages](../../../../docs/specs/css-packages.md) what this package shares with `@codenhub/styles`: the cascade layer, the variants, and the class prefixes. This roadmap adds no support rules.

## Current Focus

Nothing is committed to a version after 0.6.0, which finishes [CSS build → Migration and versions](../../../../docs/specs/css-build.md#migration-and-versions) for this package: mask rules reach a project only through the `/frisket` source, so a project that uses both CSS packages reads its files once, under `frisket`'s rules, and the package's own command, PostCSS plugin, and the mask mode of its Vite plugin are gone.

## Planned

### A first-party icon family

A family of the package's own that owns the semantic names.

Not started, and waiting on purpose. What it would add is the semantic names, one drawing style, and a license with no conditions at all, such as CC0 or 0BSD, which no upstream family gives. What it would not add is relief from license work: the core families are MIT or ISC, whose one condition is keeping the license text with copies, and the build already ships it ([Registry architecture](./registry-architecture.md#purpose)), so a consumer of the core catalog does nothing today. The cost is drawing a core set of about 200 to 300 icons by hand on one grid, since a drawing derived from an MIT family cannot be relicensed without its authors, and generated drawings do not hold one style across a set. Worth starting when a need the upstream families cannot meet names it, such as a consumer who cannot ship a notice at all.

## Possible

Ideas kept for later, not planned: no release is prepared toward them, so they are not deferred features in the sense of `docs/specs/packages-lifecycle.md`. Each moves to Planned only by a decision that names the need it meets.

- **A warning for a class that resolves to no icon, from the `/frisket` source.** The removed command warned once per build. A source is handed every class found at once, so it could too, but `frisket/vite` asks it again on every change in dev, and a word that only looks like a class, such as `ic-` text in a comment, would warn each time. Worth doing once that repetition has an answer.
- **Icon rewriting in `.md` and `.mdx` in an Astro host.** An integration working on the emitted HTML at `astro:build:done` would cover them, at the cost of a new public entrypoint and of missing per-request output. Not obviously worth it yet.
- **Per-icon virtual modules for bundlers other than Vite.** Only the Vite plugin serves them today.
- **A Tailwind plugin entry point per family**, such as `@plugin "@codenhub/icons/tailwind/lucide"`. A Tailwind plugin handler must be synchronous, since utilities registered after an `await` are dropped, so the generated `dist/tw/plugin.js` imports every family statically and every build pays to load them: measured at ~265 ms and ~103 MB RSS with all fourteen, ~220 ms and ~89 MB with the thirteen non-brand families, and ~35 ms and ~53 MB for one (Node 24.14, importing the built plugin or the family modules in a fresh process). With `logos`, it is ~150–190 ms and ~112 MB RSS with all fifteen (Node 24.19, same method), which every Tailwind build pays though `logos` resolves only when named. A per-family entry would load only what a project names, at the cost of one generated module per family, a `./tailwind/*` export, and a rule for how `default:` resolves across several `@plugin` imports (`default: true` per plugin, last import wins bare names by cascade). `/tw` stays all non-brand families: that is the price of its zero configuration. The cost is per build and does not grow with project size, so this is optimisation, not correctness.

## Known gaps

Each of these is a limit of what ships today, recorded so it is decided rather than rediscovered. None is committed to a version.

- **Two inlined copies of one logo share its ids.** With inline SVG the browser draws both from the first, so a later copy renders blank when the first sits inside a `display: none` element. It is documented with its workarounds rather than fixed, for the reason [Registry architecture](./registry-architecture.md#full-color-family) gives.

## Notes

### A build tool is an adapter, not the path

`@codenhub/icons` works the same in a project that runs no bundler at all: `frisket build` writes the icons a project's files use through the `/frisket` source, and the Tailwind CSS plugin and `frisket`'s Vite and PostCSS plugins are adapters for projects that already run one, never a requirement. This follows the direction `@codenhub/styles` records in [A build the package owns](../../../styles/docs/internal/model-composition.md#a-build-the-package-owns-with-tailwind-as-an-adapter), and the adapter rule of [Few dependencies](../../../../docs/guidelines/code.md#few-dependencies).

Rejected: the Tailwind plugin as the main route, with the command a fallback, which ties what a project without Tailwind gets to a tool it does not run.

## Versioning

Release authorization and tagging follow `docs/specs/packages-releases.md`, and the version a breaking change takes `docs/specs/packages-lifecycle.md`. The package is on `0.x`, so a necessary breaking correction stays explicit and cheap.

Documentation status remains `active`: supported for normal consumer use, not frozen against future breaking changes.

## Not Planned

- **An Iconify wrapper, a component library, or a hosted icon API.** The package is markup and build-time CSS with no runtime by default, as the non-goals in [Registry architecture](./registry-architecture.md#purpose) record.
- **What motion leaves out**, such as per-path motion for a static family: [Motion → Out of scope](./motion.md#out-of-scope).

## References

- [Registry architecture](./registry-architecture.md)
- [Motion](./motion.md)
- [Tests](./tests.md)
- [CSS packages](../../../../docs/specs/css-packages.md)
- [Repository roadmap](../../../../docs/roadmap.md)
