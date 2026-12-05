---
status: APPROVED
last_updated: 2026-12-03
scope: `@codenhub/icons` package direction.
---

# Roadmap

## Purpose

This roadmap tracks durable direction for `@codenhub/icons` without duplicating issue tracking. [Registry architecture](./registry-architecture.md) owns how families are stored, generated, licensed, and resolved; [Build command](./cli.md) and [Motion](./motion.md) own the decisions of their own parts.

Finished work is not tracked here. What shipped belongs in those documents, the changelog, and repository history, not in a completed-work checklist.

## Supported surface

The public documentation owns the consumer contract under `docs/specs/packages-documentation.md`, the package manifest's `exports` the importable surface, and [CSS packages](../../../../docs/specs/css-packages.md) what this package shares with `@codenhub/styles`: the cascade layer, the variants, and the class prefixes. This roadmap adds no support rules.

## Current Focus

Nothing is committed to a version. 0.5.0 brought the package to [CSS packages](../../../../docs/specs/css-packages.md): every icon rule sits in the `utilities.icons` layer on every route, and the ten variants work with `chi build`, the Vite plugin in CSS mode, and the PostCSS plugin, written through `frisket`.

## Planned

### The canonical route level with `@codenhub/styles`

`chi build` and the plugins are the route, and the Tailwind plugin is an adapter, as [A build tool is an adapter](#a-build-tool-is-an-adapter-not-the-path) records. The shared work, the private `@codenhub/file-scanner` and `frisket` packages and the specification the CSS packages share, is in [the repository roadmap](../../../../docs/roadmap.md#current-focus). What belongs to this package:

- **One reading rule for both packages.** The Vite plugin reads the modules Vite loads plus a `content` list, where `viteStyles` reads the whole Vite root and follows `.gitignore`, so a project that uses both configures each differently. It waits on the shared Vite plugin the repository roadmap records, rather than moving this plugin alone and again; [CSS build](../../../../docs/specs/css-build.md#migration-and-versions), approved, replaces this package's command and its PostCSS and mask-mode Vite plugins with `frisket`. `scanFiles` and `scanIconClasses` keep what their TSDoc promises until 0.6.0, which removes them, as that specification records. On 2026-12-02 `/frisket` began exporting the source, `icons(options)`, which writes what the PostCSS plugin appends for the same classes, beside the command and plugins it will replace. On 2026-12-03 `frisket/vite` landed, the plugin that replaces the mask mode, and `frisket/postcss`, which replaces this package's PostCSS plugin.

### A first-party icon family

A family of the package's own that owns the semantic names.

## Possible

Ideas kept for later, not planned: no release is prepared toward them, so they are not deferred features in the sense of `docs/specs/packages-lifecycle.md`. Each moves to Planned only by a decision that names the need it meets.

- **A warning for a class that resolves to no icon, in the plugins' CSS mode.** Worth doing; the open question is where it would be raised from, since the scan sees classes one module at a time and never knows the set is complete. `chi build` reads every file before it writes, so it warns, as [Build command](./cli.md#classes-that-resolve-to-no-icon) records.
- **Icon rewriting in `.md` and `.mdx` in an Astro host.** An integration working on the emitted HTML at `astro:build:done` would cover them, at the cost of a new public entrypoint and of missing per-request output. Not obviously worth it yet.
- **Per-icon virtual modules for bundlers other than Vite.** Only the Vite plugin serves them today.
- **A Tailwind plugin entry point per family**, such as `@plugin "@codenhub/icons/tailwind/lucide"`. A Tailwind plugin handler must be synchronous, since utilities registered after an `await` are dropped, so the generated `dist/tw/plugin.js` imports every family statically and every build pays to load them: measured at ~265 ms and ~103 MB RSS with all fourteen, ~220 ms and ~89 MB with the thirteen non-brand families, and ~35 ms and ~53 MB for one (Node 24.14, importing the built plugin or the family modules in a fresh process). With `logos`, it is ~150–190 ms and ~112 MB RSS with all fifteen (Node 24.19, same method), which every Tailwind build pays though `logos` resolves only when named. A per-family entry would load only what a project names, at the cost of one generated module per family, a `./tailwind/*` export, and a rule for how `default:` resolves across several `@plugin` imports (`default: true` per plugin, last import wins bare names by cascade). `/tw` stays all non-brand families: that is the price of its zero configuration. The cost is per build and does not grow with project size, so this is optimisation, not correctness.

## Known gaps

Each of these is a limit of what ships today, recorded so it is decided rather than rediscovered. None is committed to a version.

- **Two inlined copies of one logo share its ids.** In inline SVG mode the browser draws both from the first, so a later copy renders blank when the first sits inside a `display: none` element. It is documented with its workarounds rather than fixed, for the reason [Registry architecture](./registry-architecture.md#full-color-family) gives.

## Notes

### A build tool is an adapter, not the path

`@codenhub/icons` works the same in a project that runs no build tool at all: `chi build` writes the icons a project's files use, and the Tailwind CSS, Vite, and PostCSS plugins are adapters for projects that already run one, never a requirement. This follows the direction `@codenhub/styles` records in [A build the package owns](../../../styles/docs/internal/roadmap.md#a-build-the-package-owns-with-tailwind-as-an-adapter), and the adapter rule of [Few dependencies](../../../../docs/guidelines/code.md#few-dependencies).

Rejected: the Tailwind plugin as the main route, with `chi build` a fallback, which ties what a project without Tailwind gets to a tool it does not run.

## Versioning

Release authorization, tagging, and the version a breaking change takes follow `docs/specs/packages-lifecycle.md`. The package is on `0.x`, so a necessary breaking correction stays explicit and cheap.

Documentation status remains `active`: supported for normal consumer use, not frozen against future breaking changes.

## Not Planned

- **An Iconify wrapper, a component library, or a hosted icon API.** The package is markup and build-time CSS with no runtime by default, as the non-goals in [Registry architecture](./registry-architecture.md#purpose) record.
- **What the build command leaves to the plugins**, such as inline SVG mode and per-icon modules: [Build command → What it leaves out](./cli.md#what-it-leaves-out).
- **What motion leaves out**, such as per-path motion for a static family: [Motion → Out of scope](./motion.md#out-of-scope).

## References

- [Registry architecture](./registry-architecture.md)
- [Build command](./cli.md)
- [Motion](./motion.md)
- [Tests](./tests.md)
- [CSS packages](../../../../docs/specs/css-packages.md)
- [Repository roadmap](../../../../docs/roadmap.md)
