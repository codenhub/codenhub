---
status: APPROVED
last_updated: 2026-12-29
scope: `@codenhub/icons` package test strategy.
---

# Icons test strategy

## Goal

Validate `@codenhub/icons` before publishing changes on every route a project reaches it by:

- The `frisket` preset, `/frisket`, which `frisket`'s command and its Vite and PostCSS plugins call.
- The Vite plugin, which inlines SVG.
- The Tailwind CSS plugin and the `/tw` entry.
- The JavaScript API: the registry, rendering, the CSS generator, and on-demand playback.

Keep tests package-local and focused on the contract each route publishes.

## Structure

```text
packages/icons/
  src/**/*.test.ts
  tests/
    integration/
  playground/
  dev/
  debug/
  demo/
```

## Unit tests

Each `src/**/*.test.ts` file sits beside the module it covers: the registry and rendering in `src/core/`, the CSS generator and its static fallback in `src/generator/`, the class scanner, the Iconify adapter, the attribution catalog, the `frisket` preset in `src/frisket.ts`, and each plugin in `src/vite/` and `src/tailwind/`.

- Core resolution, aliasing, tiering, and loader behavior are tested with small hand-written fixtures, never against a real family.
- Source adapters are tested against a few checked-in SVG fixtures per family, so a layout change upstream fails loudly.
- The `frisket` preset's tests use `build()` from the published `frisket` to collect the classes it passes to the preset's `css` writer and hold what it writes: the base rules, a rule per class, motion utilities, static masks, and the license banner. The CSS generator's tests hold the icon rules to the `utilities.icons` layer, a variant class such as `md:ic-lg` and a stacked one such as `md:hover:ic-xl` to the rule it writes, and the variants to their order. The Tailwind plugin's tests compile with Tailwind and hold its output to the same layer.

## `tests/integration/`

These run against the built package, as a consumer installs it.

- `family-css.test.ts` and `tw-entry.test.ts` read the stylesheets and the `/tw` entry the build writes. They are skipped rather than failed when the build output is absent, since `pnpm verify` builds before it tests and a bare `pnpm test` need not.
- `family-data.test.ts` checks the generated family data as a whole.
- `tree-shaking.test.ts` bundles one export at a time with Vite and holds that rendering one icon carries no table only the stylesheet generator reads. A constant made by a call when a module loads needs `/* @__PURE__ */`, or every program that imports the module carries it.
- `vite-plugin-order.test.ts` builds with the Vite plugin behind a compiler listed ahead of it, as Astro registers its own.
- `stacked-variants.test.ts` is the exception: it runs against the source, not the build. It holds the generator's stacked classes to the nesting and order frisket writes for a rule-written preset under the same variants, through the published `frisket` build API.

Generated data is validated by the generator itself, not by tests asserting the presence of individual icons: a test naming `lucide:heart` fails on an upstream rename that is not this package's bug. The CI drift gate (`hub generate --dry-run`) is what proves committed data matches the pinned upstream.

## Browser coverage

The package has no browser suite of its own. What only a browser answers, that a utility on an icon beats the icon's own rules in either load order, is checked where both packages meet: `tests/browser/icons.spec.ts` in `@codenhub/styles` builds one page with both packages' CSS and reads the computed styles in Chromium, Firefox, and WebKit.

Rejected: a Playwright suite in this package. It would add a configuration, a server, and a browser job in CI for a check that needs `@codenhub/styles`'s utilities anyway, on a browser run the styles suite already makes long.

## `playground/`, `dev/`, `debug/`, and `demo/`

- `playground/` is one page of fixtures for manual review.
- `dev/` serves it from `src/` through `frisket/vite` and the `/frisket` preset, on port 5197.
- `debug/` serves it from the built `dist/`, beside the built `@codenhub/styles`, on port 5199.
- `demo/` is the package's demo app, built on `frisket/vite` and the `/frisket` preset.

## Scripts

```json
{
  "test": "vitest run",
  "test:coverage": "vitest run --coverage",
  "test:watch": "vitest",
  "dev": "pnpm --filter=@codenhub/icons-dev dev",
  "debug": "pnpm --filter=@codenhub/icons-debug dev",
  "demo": "pnpm --filter=@codenhub/icons-demo dev"
}
```

`test` covers the unit tests and `tests/integration/`. Run it from the repository root, which builds the package first:

```sh
pnpm test icons
```
