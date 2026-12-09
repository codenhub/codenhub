---
status: APPROVED
last_updated: 2026-12-08
scope: `@codenhub/styles` package test strategy.
---

# Styles test strategy

## Goal

Validate `@codenhub/styles` before publishing changes across both supported consumer paths:

- Ready-to-import compiled CSS.
- Tailwind CSS build-time source CSS.

Keep tests package-local and focused on the contract each consumer path publishes.

## Structure

```text
packages/styles/
  playground/
    index.html
    shared/
    app-shell/
    buttons/
    feedback/
    form/
    forms/
    layout/
    native/
    settings/
    surfaces/
    typography/
  dev/
    package.json
    vite.config.ts
  debug/
    package.json
    vite.config.ts
  demo/
    package.json
    vite.config.ts
  tests/
    browser/
      accessibility.spec.ts
      aesthetics.spec.ts
      axes.spec.ts
      box.spec.ts
      buttons.spec.ts
      components.spec.ts
      contrast.spec.ts
      density.spec.ts
      environment.spec.ts
      feedback.spec.ts
      fixtures.ts
      forms.spec.ts
      layers.spec.ts
      layout.spec.ts
      native.spec.ts
      palette.spec.ts
      playground.spec.ts
      preferences.spec.ts
      solo.spec.ts
      structure.spec.ts
      surfaces.spec.ts
      test-utils.ts
      theme.spec.ts
      tw-consumer.spec.ts
      typography.spec.ts
    integration/
      adapter.test.ts
      classes.test.ts
      exports.test.ts
      frisket.test.ts
      generate.test.ts
      own.test.ts
      purge.test.ts
      registry.test.ts
      size.test.ts
      source.test.ts
      utilities.test.ts
    frisket-build.ts
```

## `playground/`

Shared manual and automated preview routes, and the reference the package documents against. The root index links to focused pages; common playground assets live under `shared/`.

A page is split by what a component is for -- buttons, forms, feedback, surfaces, typography and content, layout, native -- because a single page holding every grid is too long to read. Each grid renders a curated subset of intents and presentations by default rather than the full cross-product: `apps/demo` mounts these same pages verbatim as the deployed public reference (see `docs/internal/roadmap.md`), so the default view is sized to read as a reference rather than an exhaustive wall, while `shared/matrix.js` can still render the complete grid a host asks for.

Each fixture exists once. A component belongs to exactly one page, and the header's aesthetic selector puts the aesthetic class on the preview root, so every page can be read under every aesthetic rather than a separate page restating a subset of the components under each one. A density selector beside it puts `.compact` on the same root, so every page can be read compact too. The aesthetic tests drive that selector and read the same fixtures as everything else, which is what keeps them from drifting apart. A spec therefore follows its fixtures: `feedback.spec.ts` reads the feedback page, and `components.spec.ts` keeps only the contracts that belong to no single component and builds its own elements.

Variant grids render from the spec in `shared/matrix.js` rather than being spelled out in markup: a component crossed with every intent, presentation, and state is a few hundred nodes, and a new intent has to reach all of them at once. Cells are addressable as `<component>-<presentation>-<intent>[-<state>]`, and the `none` intent is a cell with no intent class, which is not the same as `.neutral`. A component that reads intent but not presentation declares that in the spec, so a page cannot claim a variant the component ignores. A `data-matrix` host narrows what it renders with `data-matrix-intents`/`data-matrix-presentations`/`data-matrix-states`; a host with none of those falls back to the full grid. Narrowing a host is safe only when nothing in `tests/browser/` depends on the combination being dropped -- check both fixed literal `data-testid` lookups and any test that builds one dynamically by iterating a list of intents or presentations, since both count as load-bearing.

Input types are the one axis that is not intent crossed with presentation, so they have their own renderer: `data-fields` crosses every input type with the icon and state variants that type supports, as `field-<type>-<variant>`.

A second kind of page lives alongside the matrices, under its own "Screens" heading on the root index: a screen (`app-shell/`, `form/`, and `settings/`) composes the components into a real, non-trivial layout instead of exhausting one in isolation, so the difference between a component's own registry and a real composition stays visible to a reader. Screens read under every aesthetic and both themes the same way the matrices do. A screen follows the matrices' conventions where they apply (`data-testid` on what a reader or a spec would address, `.table-wrap` around a `.data-table`, the shared nav and aesthetic/theme controls) and departs from them where a real screen requires it: `app-shell/` skips the `.sect`/`.sect-inn` centered reading column every matrix page uses, because a dense shell reads edge to edge in the real world and a fixed column would hide whether the model holds up at that width; `form/` and `settings/` keep that column, since a form or a settings page is read narrow in the real world too.

## `dev/`

Vite application running against `tw/`, the Tailwind source a `/tw` consumer compiles, for fast iteration. The server regenerates `tw/` from `src/` when it starts and whenever a stylesheet in `src/` changes, since Tailwind cannot compile `src/` and its `@compose` itself. Starts on http://localhost:5183.

## `debug/`

Vite application running against built package CSS in `dist/` for pre-ship debugging. Starts on http://localhost:5184. The browser suite starts its own on `STYLES_TEST_PORT`, 5184 unless set, and refuses a port another server already holds, so two checkouts can test at once on two ports and a run never asserts another checkout's build.

## `tests/browser/`

Automated browser testing runs in Chromium, Firefox, and WebKit. One-shot runs use the `debug` server and built public exports; UI/source-mode runs use the `dev` server, which follows `src/` through a regenerated `tw/`, for synchronized iteration.

Rendering contracts are asserted primarily through computed styles on the shared playground fixtures. These assertions name the behavior the package promises, such as resolved intent colors, presentation inheritance, visible control boundaries, focus treatment, material geometry, pseudo-element artwork, and relative elevation. The suite also checks browser-visible semantics, navigation, route/environment wiring, and fixture accessibility where those are the observable contract.

- Component-focused specs cover buttons, forms, feedback, surfaces, typography, layout, native mappings, themes, and shared composition behavior.
- `box.spec.ts` covers the `box` helper on elements no component names: the ink an aesthetic gives a box with no intent, a neutral box on and off a plate, a helper nested in a component, and the press and hover states.
- `contrast.spec.ts` holds `prefers-contrast: more` to what `docs/accessibility.md` promises, on the built files: every line the package rests below 3:1 reaches it in both themes, and glass turns opaque.
- `preferences.spec.ts` checks that `data-contrast` and `data-motion` on `<html>` draw what the media queries they stand for draw, and override the system when the two disagree, across components, aesthetics, solo classes, native elements, and the reset.
- `icons.spec.ts` builds one page twice with `frisket build`, once with this package's source and once with the `@codenhub/icons` source, and checks that a utility on an icon, such as `md:hidden` or `size-6`, beats the icon's own rules in either load order, which [CSS packages](../../../../docs/specs/css-packages.md) promises.
- `tw-consumer.spec.ts` compiles a page through `/tw` from its own markup with the Tailwind CLI and holds it to the same page on the compiled `dist/index.css`, by class and through `@apply`, and checks the build is tree-shaken.
- Elevation is asserted off the composited `box-shadow` rather than off `--ui-elevation`: the claim is that one unitless number scales the geometry an aesthetic supplies, which is only observable after the multiplication. Both the plain step and the neobrutalist slab are covered, along with the non-inheritance (an unclassed descendant of a raised container takes no depth) and the per-element opt-in (its own elevation class still reaches it regardless of the container around it).
- Form checks retain direct and inherited fill coverage for unchecked checkbox and radio boundaries, along with focus, forced-color, and reduced-motion behavior.
- Aesthetic checks retain glass behavior coverage: translucency and blur on cards, panels, alerts, and tooltip bubbles when transparency is allowed; absence of per-control blur; and opaque, unblurred degradation under reduced transparency.
- Chromium explicitly emulates both `prefers-reduced-transparency` branches, because it can report `reduce` from the operating system (glass then renders opaque and unblurred while Firefox and WebKit report no preference), so the suite never reads the environment's value. The allowed-transparency behavior also runs in Firefox and WebKit, so syntax and computed values are checked across all supported browser engines.
- Direct and inherited aesthetic precedence, including glass and pixel tooltip pseudo-elements, is verified through computed styles.
- Text and rings on a solid surface are measured against the flattened plate in both themes, on every intent: a hint, a group's adornments, a caption, and an inline quote at 4.5:1, a bare link's, summary's, or `[tabindex]` region's ring at 3:1, and an invalid control drawn as a `.destructive` one.
- Where only the paint answers -- whether a select shows its arrow, whether a small icon button's icon stays in sight under `.pixel`'s focus layers -- a test decodes a screenshot of the one element and counts pixels against a second shot of the same element, never against a stored baseline.
- `test-utils.ts` provides shared color parsing, comparison, contrast, and Playwright helpers.

A test reads a state, not the motion into it. Colour transitions run 200ms even under reduced motion, so a value read straight after a hover, a press, or a focus is an eased frame that depends on how fast the engine runs; reads like that were most of this suite's flaky failures and the cause of the palette's drift check failing in CI. `fixtures.ts` makes `page.goto` and `page.reload` wait for every stylesheet link, a settled paint, and every finite animation, so a page is read as it rests once loaded. A test that then reads a state calls `stopTransitions(page)` first, which ends every transition at once, checks the state took (`element.matches(":hover")`, `":active"`, or `":focus-visible"`), and reads once: no fixed wait and no polling, since an assertion that a value did not change passes on a transition's first frame whatever the rule says. A test that loads stylesheets itself with `page.setContent` calls `settleAnimations(page)`, which waits on the finite animations with `allSettled`, because one a later style change cancels rejects its `finished`.

- Retired token and class names (from a rename or removal) are not covered by a standing absence check. `docs/specs/tests.md`'s "No Permanent Absence Checks" rule applies here same as anywhere else in the workspace: verifying a retired name is gone is a migration-time concern for the pull request that performs the rename, not a permanent entry in this suite.

Screenshot and pixel baselines are intentionally not part of this package's test strategy. The asserted rendering contract is narrower: token resolution, computed composition, state and accessibility behavior, material geometry, and related DOM behavior that can be checked deterministically across all three browser engines. Computed styles do not prove the final paint. They can miss clipping and compositing integration, font rendering, antialiasing, and defects caused by interactions among properties that each compute correctly.

Screenshots would add operating-system, font, antialiasing, and media-preference variance without making those failures reliably diagnostic. The permanent package-specific exception to `docs/specs/tests.md` is recorded in `docs/specs/packages-exceptions.md`, including measurable reevaluation triggers. If one of those triggers occurs, add or change the test technique that directly addresses the demonstrated gap; screenshot baselines are not presumed.

## `tests/integration/`

Node-based Vitest checks validate every published target. Every compiled export contains representative public output, and every Tailwind entrypoint is processed independently against representative public selectors. Registry tests validate its schema and internal consistency, hold component defaults and class claims against the stylesheets, and enforce material and intent invariants.

`adapter.test.ts` holds the two paths to each other: each compiled entry that has a `/tw` counterpart, every one but `dist/palette.css`, is compiled again from it with the Tailwind installed, naming every utility it ships, through the `@tailwindcss/node` that `@tailwindcss/cli` brings: the package's own `@tailwindcss/node` pins the catalog's `tailwindcss` exactly, so it would compile with that release whatever the Tailwind workflow installs. `size.test.ts` compiles its consumer builds the same way, through `tests/integration/tailwind.ts`. The two must emit the same rules in the same order, once the selectors no element can match are dropped from Tailwind's output as the build drops them from the compiled stylesheets (`scripts/lib/never-match.mjs`), such as the `:where(.btn:not(.btn,…))` `btn` carries for the classes that compose it. On the Tailwind release `src/base/` was copied from, that is byte for byte apart from Tailwind's banner and the `--tw-*` registrations, which are compared as sets. `never-match.test.ts` holds that no compiled stylesheet holds such a selector, and that `dist/compose.json` still carries the resets for the classes that compose them. On another release, as the Tailwind workflow runs it, Tailwind's theme values and Preflight are that release's, so the package's components and utilities are compared alone, with the one value Lightning CSS 1.32 spells differently, `calc(infinity * 1px)`, read as 1.33 spells it; and a separate test fails when the lockfile moves the catalog's Tailwind off the release `src/base/` was copied from.

`purge.test.ts` holds the tree-shaking the source runs to the stylesheets it reads: with their variants put in, they parse and write back unchanged, purging each to its own classes gives the compiled stylesheet, every class a trim may drop is in the source, and each variant is offered on the axis classes. Which selectors a set of used classes can match, which rules and selectors a purge drops, and the readable output `--no-minify` writes are held by `src/tree.test.ts` in `frisket`.

`own.test.ts` holds the variants `dist/classes.json` puts into `dist/index.css`, `dist/components.css`, and `dist/native.css` to the utilities layer Tailwind compiles from each one's `/tw` entry with every class a trim may drop, so for the same classes a trim writes what it wrote from `dist/purge/index.css` before 0.12.0. It compiles with the release `src/base/` was copied from, through the package's own `@tailwindcss/node`, with `tailwindcss` resolved to that release's, since it holds bytes the build wrote: 4.3.2 minifies the same rules differently, merging `.focus:interactive:focus` into `.focus:hoverable:focus`. `classes.test.ts` holds how words are read from content: a half step such as `px-1.5` is found, and the package's own docs give the same package classes as the scan before 0.12.0, whose words held no dot or slash.

`frisket.test.ts` runs the [frisket source](./frisket.md) as frisket calls it, and `frisket build` from the built package over a temporary project through `tests/frisket-build.ts`, which the browser suites that need a trimmed stylesheet use too: the words `styles()` claims, the imports it replaces and the one it refuses, the complete stylesheet trimmed to the classes used with their variants and utilities and purged to every class back to `dist/index.css`, the aesthetics it adds, each copy of the package's files it claims, every failure it reports, and that the bundle imports nothing beyond Node.js built-ins and `frisket`. The Vite plugin that replaces an import is `frisket/vite`, run inside a real Vite by `src/vite/plugin.test.ts` in `frisket`, which `.github/workflows/vite.yml` runs against the releases its peer range covers. The `.gitignore` matcher frisket reads files with is held to `git ls-files --others --exclude-standard` on the same files by `src/walk.test.ts` in `@codenhub/file-scanner`, and the CSS tree and tree-shaker by `src/tree.test.ts` in `frisket`; `purge.test.ts` here holds them on the stylesheets the package ships.

`utilities.test.ts` holds `dist/utilities.json`, the table the [generator](./generator.md) writes Tailwind utilities from, to the Tailwind installed, through the `@tailwindcss/node` that `@tailwindcss/cli` brings, as `adapter.test.ts` does: each utility, plain and under each of the fourteen variants, declares what Tailwind declares for it; the theme values the table ships are those of the release `src/base/` was copied from, compiled as `own.test.ts` compiles, since a project that does not run Tailwind has no release of its own and those values change between releases, as `--font-sans` did in 4.3.4; the utilities sort in the order Tailwind writes them; and the rules of the complete stylesheet's utilities layer, with its variants put in, that carry a key carry them in order.

`generate.test.ts` holds the [generator](./generator.md#where-a-utility-sits-in-the-cascade) to Tailwind: for a page of the package's classes and utilities, with variants, it writes the page with the generator into each of `dist/index.css`, `dist/components.css`, and `dist/native.css` and compiles it from that one's `/tw` entry with the Tailwind installed, through `tests/integration/tailwind.ts`, and each utility must sit on the same side of every keyed package rule in both. It also checks that the theme values the utilities read are added once, that a stylesheet gets a theme value it lacks even where the complete one declares it, and that a page with no utility leaves the source as it was.

`source.test.ts` holds lists that `src/` repeats on purpose to each other: the languages the type scale and `/native` leave untracked.

`size.test.ts` holds what a consumer downloads under ceilings, in minified bytes, each about 3% above the measurement it was set from. Gzipped lengths are recorded here but never compared, because zlib output can differ between machines. A change that grows past a ceiling raises it in the same change and says why. Measured with Tailwind 4.3.4:

| Measured                                   | Minified | Gzip   | Ceiling |
| ------------------------------------------ | -------- | ------ | ------- |
| `dist/index.css`                           | 249,473  | 19,912 | 252,700 |
| `dist/components.css`                      | 198,416  | 14,828 | 201,400 |
| `dist/native.css`                          | 373,355  | 26,842 | 386,800 |
| `dist/theme.css`                           | 13,249   | 2,634  | 13,650  |
| `dist/palette.css`                         | 52,045   | 4,492  | 52,500  |
| `dist/aesthetics/index.css`                | 51,741   | 5,655  | 52,900  |
| `dist/aesthetics/chunky-tile.css`          | 6,161    | 1,531  | 6,350   |
| `dist/aesthetics/cyber.css`                | 4,734    | 1,307  | 4,900   |
| `dist/aesthetics/glass.css`                | 16,168   | 2,496  | 16,200  |
| `dist/aesthetics/neobrutalism.css`         | 4,586    | 1,265  | 4,750   |
| `dist/aesthetics/pixel.css`                | 5,458    | 1,317  | 5,620   |
| `dist/aesthetics/sketch.css`               | 14,905   | 2,092  | 15,350  |
| `dist/classes.json`                        | 97,046   | 7,045  | 99,000  |
| `dist/utilities.json`                      | 98,190   | 16,003 | 101,700 |
| `/button/tw`, a page with `btn primary`    | 23,567   |        | 24,250  |
| `/button/tw`, a page with no package class | 10,025   |        | 10,350  |
| `/tw`, a page with `btn primary`           | 35,298   |        | 36,400  |

About 694 bytes of each of the three `/tw` rows are the nine `--tw-*` registrations `/tw` ships itself, with the fallbacks Tailwind's polyfills write for them, because Tailwind registers each only on a page that uses a utility setting it, and registers nothing a utility body sets by hand. `dist/aesthetics/index.css` carries no Tailwind banner, as it carries none of Tailwind's CSS.

The `dist/classes.json` and `dist/utilities.json` rows are under a ceiling too: the source reads those files and no page serves them, but every consumer installs them, as [The frisket source](./frisket.md#the-source-compiles-nothing) and [Generator](./generator.md) accept.

The `/tw` rows are the package's cost over Tailwind alone on the same page, compiled with Tailwind's polyfills on as a consumer's CLI or Vite build compiles it, so a Tailwind release that changes Preflight moves no ceiling. The compiled files are also checked for Tailwind's fallbacks for browsers without `color-mix()` or `@property`, which the compiled build does not write, and a page that names no package class is checked for having no component rule.

## Scripts

Default package checks:

```json
{
  "test": "vitest run",
  "test:browser": "playwright test",
  "test:browser:watch": "playwright test --ui",
  "test:coverage": "vitest run --coverage",
  "test:watch": "vitest --watch",
  "dev": "pnpm --filter=@codenhub/styles-dev dev",
  "debug": "pnpm build && pnpm --filter=@codenhub/styles-debug dev",
  "demo": "pnpm build && pnpm --filter=@codenhub/styles-demo dev"
}
```

`test` covers `tests/integration/` only, and the browser suite runs under `test:browser`, which `docs/specs/tests.md` requires so a unit run needs no browser. Run both from the repository root:

```sh
pnpm test styles
pnpm test:browser styles
pnpm test:browser:watch styles
```

`pnpm test:browser` installs the browsers it needs first, and building the package before the browser run is the root tooling's job rather than a step chained into these scripts.

Vitest likewise reads the output built by root tooling. Its configuration must not invoke `pnpm build` through setup hooks; direct package-script runs that skip root prerequisites require an existing `dist` tree.

`test:coverage` runs the same integration suite and writes a V8 coverage report over the package's TypeScript in `src/`: the `frisket` source and the trimming it runs. The CSS it ships is held by the browser suite instead, since V8 cannot instrument a stylesheet; `vitest.config.ts` limits the report to `src/**/*.ts` so the figure says something about the code it measures.
