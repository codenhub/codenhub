---
title: Comparison
description: The ways icon classes reach a page, the package entry points behind them, and how to choose.
group: Delivery methods
order: 2
---

# How icons reach your CSS

Every delivery method understands the exact same icon classes, and every CSS method produces the same mask rules for them. The one exception is the Vite plugin, which rewrites `<i>` tags into [inline SVG](vite.md) and emits no mask rules at all. Among the CSS methods, what changes between them is where those per-icon rules come from: either a prebuilt stylesheet containing every icon in a family, or a build step that reads your markup and generates only the icons you wrote, through Tailwind CSS or [`frisket`](frisket.md). This page compares the options so you can pick the one that fits your build.

## Entry points

| Entry                      | For                                           | What it delivers                                                                                                                                   |
| -------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@codenhub/icons`          | Every method                                  | The base `.ic` rules, about 2 KB. Never rewritten by a plugin.                                                                                     |
| `@codenhub/icons/tw`       | Tailwind CSS v4                               | Base rules plus the plugin. Every non-brand family resolvable, only used icons emitted. Brand families need `@plugin` with `families` naming them. |
| `@codenhub/icons/tailwind` | Tailwind CSS v4, configured                   | The plugin on its own, so `@plugin` can carry options.                                                                                             |
| `@codenhub/icons/<family>` | Plain CSS, no build step                      | One complete family, every icon written out.                                                                                                       |
| `@codenhub/icons/frisket`  | `frisket`, from Vite, PostCSS, or its command | The source that writes the base rules and only the icons your files use.                                                                           |
| `@codenhub/icons/vite`     | Vite, inline SVG                              | Rewrites icon tags into inline `<svg>` and serves one module per icon.                                                                             |

`@import "@codenhub/icons"` means one thing everywhere: the base rules that icon classes build on. Nothing rewrites it, and nothing strips it out. The only moving part is which mechanism generates the per-icon mask rules beside it.

## Choosing one

| If your project…                                           | Use                                              |
| ---------------------------------------------------------- | ------------------------------------------------ |
| Already uses Tailwind CSS v4                               | [Tailwind](tailwind.md)                          |
| Builds with Vite (or a Vite-based framework)               | [frisket](frisket.md), through `frisket/vite`    |
| Runs a PostCSS pipeline but not Vite (Next.js, others)     | [frisket](frisket.md), through `frisket/postcss` |
| Runs none of these, but can run a command before deploying | [frisket](frisket.md), through `frisket build`   |
| Builds with Vite and wants `<svg>` elements, not CSS masks | [Inline SVG](vite.md)                            |
| Has no build step, or you want the simplest possible setup | [Plain CSS](plain-css.md)                        |

Tailwind CSS and `frisket` keep CSS output small with no manual pruning: a project using three icons ships about 10 KB of CSS. Plain-CSS family stylesheets take the opposite trade — zero build setup in exchange for shipping every icon in the family, where Lucide alone is about 1.3 MB and all 17 families together reach about 39 MB.

One capability also depends on a build step: the `ic-lucide-heart/1.5` stroke-width modifier needs Tailwind CSS, `frisket`, or inline SVG, because plain CSS stylesheets render stroke families at their authored width. See [Concepts](../concepts.md) for the shared model.

## Next

Read the guide for the method you picked — starting with [Plain CSS](plain-css.md) if you want zero setup — or jump straight to [Frameworks](../frameworks/index.md) for Astro, Next.js, and SvelteKit wiring.
