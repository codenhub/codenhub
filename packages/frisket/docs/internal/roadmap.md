---
status: APPROVED
last_updated: 2026-12-10
scope: Where `frisket` is going, what its next release holds, and what it does not plan to do.
---

# Roadmap

## Purpose

`frisket` started as the build behind `@codenhub/styles` and `@codenhub/icons`, and is meant to stand on its own: a tool a project picks up for any stylesheet, whether or not it uses either package. This roadmap records that direction and the work that gets it there.

## Current Focus

**The correct trimmer for any CSS first; sources stay the advanced route.** A project with Bootstrap, Bulma, or a stylesheet of its own is the first user to serve. What sets `frisket` apart there is that it does not break pages: it reads each file by its language, and it judges nesting, escaped class names, `:has()`, and selectors that can never match correctly, where the common trimmer, PurgeCSS, drops a nested `&:hover` rule and the rules of `.sm\:flex` and `.w-1\/2`. The gaps that keep a PurgeCSS user from moving are few and named below. Rejected for now: **competing as a generator engine**, as UnoCSS does, which needs an ecosystem of sources and presets that no project outside this repository has yet written. It stays open, under [Later / Possible](#later--possible).

The next minor release carries all of the following, as [Versioning](../../../../docs/specs/packages-lifecycle.md#versioning) asks of planned work:

- **No codenhub-specific output.** The command stops writing the four-layer statement of [CSS packages](../../../../docs/specs/css-packages.md#one-order-stated-first) into every stylesheet: a project trimming Bootstrap never asked for it, and it fixes that project's layer order. The packages that need the statement already state it in their own CSS. The variants, `LAYERS`, `LAYER_ORDER`, `splitVariant`, and `sortKey` leave the root export for the private `@codenhub/style-system`, which `@codenhub/styles` and `@codenhub/icons` inline, and `writeCandidate` takes the variant table as an argument, so the root export holds nothing of this repository's CSS model.
- **`keep` by pattern.** A regular expression in `keep`, as `/^modal-/`, keeps every class it matches, for classes a third-party script adds at runtime, such as Bootstrap's `.collapsing` and `.modal-backdrop`.
- **Unused `@keyframes`, `@font-face`, and custom properties**, dropped when the project turns it on.
- **A report** of what a build removed and why, so "where did my rule go?" has an answer other than the troubleshooting page.
- **Starting from code and TypeScript**: `build()` to run a build from a script or another tool's plugin, `defineConfig()`, and `frisket.config.ts`.

## Planned

- **A comparison page**, with the cases above as test fixtures: what `frisket` and PurgeCSS each keep and drop from the same stylesheet and files. It comes after the release above, so it compares like with like.

## Later / Possible

- **A generator engine**, once the trimmer is stable: sources a project picks from without writing one, variants a source configures rather than the fixed list of [CSS packages](../../../../docs/specs/css-packages.md#variants), and a way to see which source wrote which rule.
- **Choosing which kinds `dropUnreferenced` drops**, as `dropUnreferenced: ["keyframes", "variables"]`, beside `true`, once a project asks to drop one kind and not another. The same option takes the list, so no config breaks, and there is no `"all"`: `true` already means it, and an `"all"` that grows with each kind `frisket` learns, as `@counter-style` or `@position-try`, would drop CSS a project never chose on an upgrade.
- **Integrations beyond Vite and PostCSS**, such as webpack, Rspack, or Astro, built on `build()` once a project asks for one.

## Not Planned

- **A Node.js floor below the `.node-floor` line.** [Node.js support](../../../../docs/specs/packages-lifecycle.md#nodejs-support) rejects the oldest maintained LTS as a floor, for a second CI runtime in every run, and Node.js 22 reaches its end of life in April 2027.
- **Minifying the output**, which [CSS build](../../../../docs/specs/css-build.md#the-command) rejects.
- **A watch mode for the command**, which [CSS build](../../../../docs/specs/css-build.md#out-of-scope) leaves out until a project needs one.

## References

- [CSS build](../../../../docs/specs/css-build.md), [Trimming CSS](../../../../docs/specs/css-trim.md), [Composing classes](../../../../docs/specs/css-compose.md), and [CSS packages](../../../../docs/specs/css-packages.md) own the design.
- [Architecture](architecture.md) maps the code to them.
