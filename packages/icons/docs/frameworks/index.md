---
title: Overview
description: Which delivery method to pick per framework, and the framework-specific caveats that come with it.
group: Frameworks
order: 3
---

# Framework setup

Every framework consumes `@codenhub/icons` through one of the [delivery methods](../delivery/index.md). Most Vite-based frameworks work out of the box without a dedicated guide, while a few have build pipelines or template extensions with opinions of their own. This section covers the three worth calling out.

| Framework                           | Recommended method                   | Notes                                                                                           |
| ----------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| [Astro](astro.md)                   | Plain CSS, Tailwind v4, or `frisket` | Import `virtual:icons.css` from a layout; inline SVG skips `.md` and `.mdx`.                    |
| [Next.js](nextjs.md)                | Tailwind v4 or `frisket/postcss`     | No Vite pipeline, so the Vite plugin does not apply.                                            |
| [SvelteKit](sveltekit.md)           | `frisket/vite`                       | Import `virtual:icons.css` from the root layout.                                                |
| Vue, SolidStart, Nuxt, Remix (Vite) | `frisket/vite`                       | Follow [SvelteKit](sveltekit.md); `frisket` reads `.vue` files like `.svelte`.                  |
| Any framework                       | Plain CSS                            | [Plain-CSS](../delivery/plain-css.md) family imports work everywhere that resolves package CSS. |

If your framework is missing from the table and builds with Vite, follow the [SvelteKit](sveltekit.md) guide. If it builds with webpack or another PostCSS host, follow [Next.js](nextjs.md). If it builds with neither, as a Django, Rails, or Laravel site does, run [`frisket build`](../delivery/frisket.md) before you deploy. And if you just want icons on screen with zero build plumbing, [plain CSS](../delivery/plain-css.md) works anywhere at the cost of larger stylesheets.

## Next

Pick the framework guide above that matches your stack — starting with [Astro](astro.md) — or continue to the [JavaScript API](../javascript-api.md) when you need programmatic control outside a framework build.
