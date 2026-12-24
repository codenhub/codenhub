---
status: APPROVED
last_updated: 2026-12-24
scope: `@codenhub/styles` package test strategy.
---

# Styles test strategy

## Goal

Validate `@codenhub/styles` before publishing, on both consumer paths: the compiled CSS and the `/tw` source a consumer's Tailwind compiles. Tests stay package-local and hold the contract each path publishes.

## `playground/`

The preview routes for manual and automated checks, and the reference the package documents against. `apps/demo` mounts the same pages as the deployed public reference.

- **Pages split by purpose** (buttons, forms, feedback, surfaces, typography and content, layout, native), because one page holding every grid is too long to read. Each grid renders a curated subset of intents and presentations by default, sized to read as a reference; `shared/matrix.js` renders the full grid a host asks for.
- **Each fixture exists once.** A component belongs to one page, and the header's aesthetic and density selectors put the aesthetic class or `.compact` on the preview root, so every page reads under every aesthetic and compact. The aesthetic tests drive that selector over the same fixtures, which keeps them from drifting apart. A spec follows its fixtures: `feedback.spec.ts` reads the feedback page, and `components.spec.ts` keeps only contracts that belong to no single component and builds its own elements.
- **Variant grids render from `shared/matrix.js`**, because a component crossed with every intent, presentation, and state is a few hundred nodes, and a new intent must reach all of them at once. Cells are `<component>-<presentation>-<intent>[-<state>]`; the `none` intent is a cell with no intent class, not `.neutral`. A component that reads intent but not presentation declares it in the spec, so a page cannot claim a variant the component ignores. A `data-matrix` host narrows with `data-matrix-intents`, `data-matrix-presentations`, and `data-matrix-states`, and falls back to the full grid with none. Narrow a host only when nothing in `tests/browser/` depends on the dropped combination, counting both literal `data-testid` lookups and tests that build one by iterating intents or presentations.
- **Input types** have their own renderer, `data-fields`, which crosses each type with the icon and state variants it supports as `field-<type>-<variant>`.
- **Screens** (`app-shell/`, `form/`, `settings/`, under their own heading) compose components into real layouts, so the gap between a registry and a real composition stays visible. They follow the matrices' conventions (`data-testid`, `.table-wrap` around `.data-table`, the shared nav and controls) except where a real screen differs: `app-shell/` skips the centered `.sect`/`.sect-inn` column, because a dense shell reads edge to edge and a column would hide whether the model holds at that width, while `form/` and `settings/` keep it, since they are read narrow.

## `dev/` and `debug/`

`dev/` is a Vite app on `tw/`, for fast iteration, at http://localhost:5183. It regenerates `tw/` from `src/` at start and on every change in `src/`, since Tailwind cannot compile `src/` and its `@compose`.

`debug/` is a Vite app on the built `dist/`, for pre-ship debugging, at http://localhost:5184. The browser suite starts its own on `STYLES_TEST_PORT`, 5184 unless set, and refuses a port another server holds, so two checkouts can test at once and a run never asserts another checkout's build.

## `tests/browser/`

Runs in Chromium, Firefox, and WebKit. One-shot runs use the `debug` server and built exports; UI runs use `dev`.

Rendering contracts are asserted through computed styles on the playground fixtures, named for the behavior promised: resolved intent colors, presentation inheritance, visible control boundaries, focus treatment, material geometry, pseudo-element artwork, relative elevation. The suite also checks semantics, navigation, route wiring, and fixture accessibility where those are the observable contract. Beyond the component specs:

- `box.spec.ts`: the `box` helper on elements no component names (ink with no intent, a neutral box on and off a plate, a helper nested in a component, press and hover).
- `contrast.spec.ts`: `prefers-contrast: more` as `docs/accessibility.md` promises, on the built files: every line resting below 3:1 reaches it in both themes, and glass turns opaque.
- `preferences.spec.ts`: `data-contrast` and `data-motion` on `<html>` draw what their media queries draw, and override the system when they disagree, across components, aesthetics, solo classes, native elements, and the reset.
- `icons.spec.ts`: one page built twice with `frisket build`, with this package's and `@codenhub/icons`' presets, checks that a utility on an icon (`md:hidden`, `size-6`) beats the icon's rules in either load order, as [CSS packages](../../../../docs/specs/css-packages.md) promises.
- `tw-consumer.spec.ts`: a page compiled through `/tw` with the Tailwind CLI matches the same page on `dist/index.css`, by class and through `@apply`, and is tree-shaken.
- Elevation is read off the composited `box-shadow`, not `--ui-elevation`, because the claim, one unitless number scaling the aesthetic's geometry, is only observable after the multiplication. It covers the plain step and the neobrutalist slab, non-inheritance, and the per-element opt-in.
- Forms keep direct and inherited fill coverage for unchecked checkbox and radio boundaries, plus focus, forced colors, and reduced motion.
- Glass keeps translucency and blur on cards, panels, alerts, and tooltip bubbles, no per-control blur, and opaque, unblurred degradation under reduced transparency. Chromium emulates both `prefers-reduced-transparency` branches, because it can report `reduce` from the operating system; the allowed branch also runs in Firefox and WebKit.
- Direct and inherited aesthetic precedence, tooltip pseudo-elements included, is checked through computed styles.
- On a solid surface, text and rings are measured against the flattened plate in both themes on every intent: hints, adornments, captions, and inline quotes at 4.5:1, a bare link's, summary's, or `[tabindex]` region's ring at 3:1, and an invalid control drawn as `.destructive`.
- Where only the paint answers, such as a select's arrow or an icon under `.pixel`'s focus layers, a test counts pixels in a screenshot of the one element against a second shot of it, never against a stored baseline.

**A test reads a state, not the motion into it.** Colour transitions run 200ms even under reduced motion, so a value read right after a hover, press, or focus is an eased frame that depends on engine speed. `fixtures.ts` makes `page.goto` and `page.reload` wait for every stylesheet, a settled paint, and every finite animation. A test reading a state calls `stopTransitions(page)`, checks the state took (`:hover`, `:active`, `:focus-visible`), and reads once: no fixed wait and no polling, since an assertion that a value did not change passes on a transition's first frame. A test that loads stylesheets with `page.setContent` calls `settleAnimations(page)`, which uses `allSettled`, because an animation a later style change cancels rejects its `finished`.

Retired token and class names get no standing absence check, under `docs/specs/tests.md`'s "No Permanent Absence Checks"; the renaming pull request checks them.

**No screenshot baselines.** The asserted contract is what can be checked deterministically across three engines: token resolution, computed composition, state and accessibility, material geometry. Computed styles do not prove the paint and can miss clipping, compositing, font rendering, and interactions among properties, but screenshots add operating-system, font, antialiasing, and preference variance without making those failures diagnostic. The exception to `docs/specs/tests.md` and its reevaluation triggers are in `docs/specs/packages-exceptions.md`; if a trigger occurs, add the technique that addresses the gap shown, not baselines by default.

## `tests/integration/`

Vitest in Node. Every compiled export contains representative public output, every `/tw` entry compiles alone against representative selectors, and registry tests check its schema and consistency, hold defaults and class claims against the stylesheets, and enforce material and intent invariants.

- `adapter.test.ts` holds the two paths to each other: each compiled entry with a `/tw` counterpart (all but `dist/palette.css`) is compiled again from it, naming every utility it ships, and must emit the same rules in the same order once selectors no element can match are dropped as the build drops them (`scripts/lib/never-match.mjs`). It compiles through the `@tailwindcss/node` that `@tailwindcss/cli` brings, because the package's own pins the catalog's `tailwindcss` and would ignore the release the Tailwind workflow installs; `size.test.ts` and `generate.test.ts` compile the same way, through `tests/integration/tailwind.ts`. On the release `src/base/` was copied from, the match is byte for byte apart from Tailwind's banner and the `--tw-*` registrations, compared as sets. On another release, Tailwind's theme values and Preflight are its own, so only the package's components and utilities are compared, with `calc(infinity * 1px)` normalized across Lightning CSS spellings. A separate test fails when the lockfile moves the catalog's Tailwind off the release `src/base/` was copied from.
- `never-match.test.ts`: no compiled stylesheet holds a never-matching selector, and `dist/compose.json` keeps the resets for the classes that compose them.
- `purge.test.ts`: the stylesheets the preset reads, with variants put in, parse and write back unchanged; purging each to its own classes gives the compiled stylesheet; every droppable class is in the preset; each variant is offered on the axis classes. The tree-shaker itself is held by `src/trim.test.ts` in `frisket`.
- `own.test.ts`: the variants `dist/classes.json` puts into `dist/index.css`, `dist/components.css`, and `dist/native.css` match the utilities layer Tailwind compiles from each `/tw` entry with every droppable class. It compiles with the release `src/base/` was copied from, through the package's own `@tailwindcss/node`, because it holds bytes the build wrote and another release can minify the same rules differently.
- `classes.test.ts`: how words are read from content, such as the half step `px-1.5`.
- `tests/preset-source.ts` uses the published `frisket` build API to collect the classes a preset claims. Its PostCSS plugin writes the preset's CSS and expands `@compose` without formatting the result. Keeping all selectors through the second trim lets `preset-bytes.test.ts` compare the preset's output with the original 0.7 fixtures byte for byte.
- `frisket.test.ts` runs the [frisket preset](./frisket.md) as frisket calls it, and `frisket build` from the built package over a temporary project through `tests/frisket-build.ts`, which browser suites needing a trimmed stylesheet share: the words `styles()` claims, the imports it replaces and the one it refuses, trimming and purging back to `dist/index.css`, the aesthetics it adds, the package files it claims, every failure, and that the bundle imports only Node.js built-ins and `frisket`. `frisket/vite` is tested in `frisket`, and the `.gitignore` matcher in `@codenhub/file-scanner`.
- `utilities.test.ts` holds `dist/utilities.json`, the [generator](./generator.md)'s table, to the installed Tailwind: each utility, plain and under each of the fourteen variants, declares what Tailwind declares; its theme values are those of the release `src/base/` was copied from, because a project without Tailwind has no release of its own; utilities sort in Tailwind's order; and the keyed rules of the complete stylesheet's utilities layer carry their keys in order.
- `generate.test.ts` holds the [generator](./generator.md#where-a-utility-sits-in-the-cascade) to Tailwind: a page of package classes and utilities with variants, written by the generator into each of `dist/index.css`, `dist/components.css`, and `dist/native.css` and compiled from that one's `/tw` entry, puts each utility on the same side of every keyed package rule in both. It also checks that theme values are added once, that a stylesheet gets a theme value it lacks, and that a page with no utility leaves the source unchanged.
- `source.test.ts`: lists `src/` repeats on purpose agree, such as the languages the type scale and `/native` leave untracked.
- `size.test.ts` holds what a consumer downloads under minified-byte ceilings, each about 3% above the measurement it was set from, so growth is a decision rather than drift: a change past one raises it and says why. Gzipped lengths are recorded, never compared, because zlib output can differ between machines. It covers every compiled entrypoint and aesthetic, `dist/classes.json` and `dist/utilities.json` (which no page serves but every consumer installs, as [The frisket preset](./frisket.md#the-source-compiles-nothing) and [Generator](./generator.md) accept), and `/tw` consumer pages. A `/tw` figure is the package's cost over Tailwind alone on the same page, compiled with Tailwind's polyfills on, so a Tailwind release that changes Preflight moves no ceiling. The compiled files are also checked for having none of Tailwind's fallbacks for browsers without `color-mix()` or `@property`, and a page naming no package class for having no component rule.

## Scripts

`test` runs `tests/integration/` only and `test:browser` the browser suite, as `docs/specs/tests.md` requires, so a unit run needs no browser. Run them from the repository root, as `pnpm test styles` and `pnpm test:browser styles`. `pnpm test:browser` installs its browsers, and building first is root tooling's job, not a step chained into the scripts. Vitest reads the output root tooling built and must not run `pnpm build` from setup hooks; a direct package-script run needs an existing `dist`.

`test:coverage` reports V8 coverage over the TypeScript in `src/` only (`vitest.config.ts`), the `frisket` preset and its trimming, because V8 cannot instrument a stylesheet; the browser suite holds the CSS.
