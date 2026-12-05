---
status: IMPLEMENTED
last_updated: 2026-11-22
scope: The generated, flat `./palette` output of `@codenhub/styles`' composed colors, for consumers that cannot depend on the Tailwind pipeline that produces them.
---

# Generated palette

This is the maintained contract for `./palette`. The generator and its output comply with it.

This document contains no drop-in code: the source and the generator own the implementation, while this document owns the durable naming and output rules.

## Purpose

`box.css`'s composition only exists as a Tailwind `@utility`, built by `intent.css`, `presentation.css`, and `box.css` cascading together inside `@codenhub/styles`' own build. A package that takes `@codenhub/styles` as an _optional_ peer -- `@codenhub/toaster` is the concrete case (`peerDependenciesMeta.@codenhub/styles.optional: true`) -- cannot depend on that build existing. Without a published artifact stating what `.alert.success` renders as, its only option is to retype `box`'s formula under its own variable names, which loses terms silently: a hand-copied edge blend that mixes toward the plate double-paints a translucent fill, and a hand-picked fallback hue drifts from the theme it imitates.

`./palette` is that artifact. It is computed by the real composition once, at generation time, so a consumer references a flat value instead of reimplementing `color-mix()` math, and the value is what the package renders by default. Under `prefers-contrast: more` the package draws each intent's line in its strong tone and the palette's `-edge` values do not follow; the file has no such block, since a consumer that uses it on its own decides its own contrast. See [Model](./model-presentation.md#fill-how-much-of-the-intent-color-fills-the-box) for the composition it follows.

## What is generated

`scripts/generate-palette.mjs` compiles the package's own `src/index.css` with the build that compiles `dist/`, renders the real component each ground describes for every combination in Chromium, and reads their computed styles, so the published value is the browser's own answer rather than a re-derivation of the formula. Presentation percentages and intents come from `registry.json`. `pnpm generate` writes `src/palette.css`, which is compiled to `dist/palette.css`; `--dry-run` reports drift without writing.

Every `intent x presentation` cell (7 intents, `solid`/`soft`/`ghost`) gets its `bg`, `fg`, and `edge` at rest, plus `bg` and `edge` again at hover. `fg` never changes on hover, since `box-hover` only redefines background, edge, shadow, and transform.

Ground does not need its own free-standing dimension, because most of the cross collapses:

- **`.solid` is ground-independent.** At 100% fill, the plate's `color-mix()` contributes 0% of the ground, so `bg`, `edge`, and their hover values are the same on every ground. Neutral's capped `.solid` included: its 20% rests on the page background rather than on the ground ([model](./model-presentation.md#a-capped-fill-rests-on-the-page)).
- **`fg` is ground-independent** for every presentation.
- **Only `.soft` and `.ghost`'s `bg` varies by ground.** The ground-qualified edge names are published for symmetry, and their values equal the unqualified edge because the edge fades toward `transparent` rather than toward the ground-mixed plate.

The ground set is closed, and each ground is probed on the real component that draws it rather than on a bare `box` handed the ground token: `.badge` for the unqualified cells (transparent ground; `.btn` renders the same), `.alert` for `page`, and `.kbd` for `subtle` (`.code` and `.pre` render the same; they are the components `registry.json` grounds on `--intent-subtle`). A bare `box` is not enough because the components do more than set a ground: a neutral `.alert`, `.kbd`, `.code`, or `.pre` caps its fill, and the alert grounds on `--color-foreground`, so a `box` given `--color-background` or `--intent-subtle` published L 0.884 for `--palette-neutral-soft-page-bg` where `.alert` renders 0.97. The probe adds `box-hover`, so the hover cells of `.alert` and `.kbd`, which have no hover of their own, are what the component draws when made hoverable. `.solid` and `fg` are read off the unqualified probe; `palette.spec.ts` holds every mapped component to them. `.tooltip-bubble` is not mapped to any ground: it reads `--ui-surface-ground` first, a neutral bubble fills with `--color-tooltip`, and its edge does not fade, so its values match none of the three.

Every value is resolved at generation time -- the output is always the composited color, never a `var(--color-background)` or `var(--intent-subtle)` reference. `./palette` is self-contained and never needs `./theme` loaded alongside it. A `.ghost` cell's `bg` on the unqualified ground is `transparent` itself, and on `page` or `subtle` is that component's resolved ground; they are generated for naming consistency with `.soft`.

`.solid` contributes 5 values per intent (`bg`, `fg`, `edge`, `bg-hover`, `edge-hover`); `.soft` and `.ghost` each contribute 13 (`fg` once, plus `bg`/`edge`/`bg-hover`/`edge-hover` on each of the three grounds). That is 31 values per intent, 217 per theme, plus the 3 neutral values below: 220 per theme, 440 declarations.

## Naming

`--palette-<intent>-<presentation>-<slot>`, where `<slot>` is `bg`, `fg`, or `edge`, with two extensions layered on only where they apply:

- A ground qualifier (`page` or `subtle`) inserted before the slot, present only on `.soft` and `.ghost`'s `bg` and `edge` -- never on `.solid`, and never on `fg`.
- A `-hover` suffix on `bg` and `edge` -- never on `fg`.

Examples: `--palette-success-soft-bg` (transparent ground), `--palette-success-soft-subtle-bg`, `--palette-success-soft-subtle-bg-hover`, `--palette-success-solid-fg`, `--palette-success-ghost-page-edge`. The `palette` namespace does not collide with `--color-*`, `--intent-*`, or `--ui-*`.

## Flat neutral values

`--palette-border`, `--palette-surface`, and `--palette-text` are the pre-resolved light and dark values of `--color-border`, `--color-surface`, and `--color-text`. They are not intent or presentation cells and take no intent, presentation, ground, or hover segment. An optional-peer consumer needs the neutral border, surface, and text colors too; without them it would have to compile Tailwind's neutral OKLCH ramp and resolve `light-dark()` in a browser just to obtain three constants. Additional flat neutral tokens need a concrete consumer rather than speculative expansion.

## Dark mode

Light values are the unscoped default, declared on `:root` and on the explicit light selectors (`.theme-light`, `[data-theme="light"]`) in one block; dark values are re-declared under `:root.dark`, `.theme-dark`, and `[data-theme="dark"]`, the selector set `theme.css` sets `color-scheme: dark` with. The light block comes first, so the nearest explicit theme wins at any depth and dark wins on an element carrying both, as `color-scheme` does.

Between them, the dark values are declared a second time under `@media (prefers-color-scheme: dark)` on `:root:not(.theme-light, [data-theme="light"])`. With no theme selector, `theme.css`'s `color-scheme: light dark` renders the package dark under a dark system setting, so a palette that stayed light there put a consumer's light `--palette-neutral-solid-bg` chip beside a dark `.badge.solid`. A root the page forces light keeps the light values.

Last, under `@media print`, every selector that reads dark reads the light values again, the system setting's included. `theme.css`'s print rule makes the package's own tokens light on paper, so a palette that stayed dark there printed near-white `--palette-text` on a light page.

Rejected, on 2026-11-22 before 0.11.0 shipped: each value as one `light-dark(light, dark)` pair on `:root`. It fixed the same case, but changed the file's format for every reader: `getPropertyValue` returned the unresolved pair rather than a color, which broke a script that reads the values, and a page that loads only `/palette` and sets `data-theme="dark"` resolved light, since nothing there sets `color-scheme`. The blocks keep the 0.10.0 format and fix the default-setup case with one more block.

## Verifying the output

`tests/browser/palette.spec.ts` checks every generated `bg`, `fg`, and `edge` value -- rest and hover, light and dark -- against every live component the cell describes (`.badge` and `.btn`; `.alert`; `.kbd`, `.code`, and `.pre`), checks that the `subtle` group is exactly the components `registry.json` grounds on `--intent-subtle`, and the three neutral values against their theme counterparts. It compares through `getColorDistance` in `tests/browser/test-utils.ts`, which normalizes a computed color, whichever of `rgb()`, `color(srgb ...)`, `oklab()`, or `oklch()` the engine serializes, to 8-bit sRGB and takes the largest per-channel distance, tolerating the rounding `color-mix()` introduces.

## Public surface

`./palette` is a documented, published export, mapped through `style`/`import`/`default` conditions to `dist/palette.css` (and `types` to the shared empty declaration), and versioned under the same semver as the rest of the package. It has `exports` coverage, public docs coverage in [Customizing](../usage/customizing.md#generated-palette) and [Setup](../setup.md#all-entrypoints), and a `compiledExportContracts` entry in `tests/integration/exports.test.ts`.

A JSON sidecar for non-CSS consumers is not shipped. The package stays CSS-only by design, and adding one waits for a concrete non-CSS consumer.

## Non-goals

This does not touch the `intent x presentation x aesthetic` axis model, `box.css`'s composition, or any component's behavior. It does not require `@codenhub/toaster`, or any other optional-peer consumer, to take a hard dependency on `@codenhub/styles`, adopt Tailwind, or change how it degrades without the package installed.

## References

- [Model](./model.md)
- [Roadmap](./roadmap.md)
- `registry.json`, `package.json`
- `../../scripts/generate-palette.mjs`
- `../../src/box.css`, `../../src/presentation.css`, `../../src/theme.css`
