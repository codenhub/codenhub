---
title: Next.js
description: Next.js has no Vite pipeline, so use Tailwind v4, frisket through PostCSS, or plain-CSS family imports.
order: 2
---

# Next.js

Next.js builds with webpack or Turbopack rather than Vite, so `@codenhub/icons/vite` and inline SVG sit this one out. The other three delivery methods all work as expected — and because all three produce plain CSS, the App Router, React Server Components, and streaming are completely unaffected.

## Tailwind CSS v4

If your Next.js app already runs Tailwind v4 through `@tailwindcss/postcss`, one import in your global stylesheet covers every family except the brand ones:

```css
/* app/globals.css */
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Only the icons your markup uses are emitted. `/tw` never resolves the brand families `simple-icons` and `logos`; to use one, declare the plugin with `families` naming it, as in [Tailwind CSS § Configuring the plugin](../delivery/tailwind.md#configuring-the-plugin).

## frisket

Without Tailwind, register [`frisket/postcss`](https://docs.codenhub.dev/frisket/postcss/) with the icons source in `postcss.config.mjs`:

```js
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/postcss";

export default {
  plugins: [frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
};
```

Then add the package import to your global stylesheet. The plugin appends the icon rules, base rules included, to the stylesheet that holds this import:

```css
/* app/globals.css */
@import "@codenhub/icons";
```

`frisket/postcss` reads every file under the folder the build runs in, so `app/`, `components/`, and `.mdx` pages need no `content` entry. Turbopack, the default bundler since Next.js 16, does not load that import itself, so keep `injectBase` at its default: the plugin writes the base rules, and they ship once. This setup needs Turbopack, since `next build --webpack` refuses a PostCSS plugin given as a function. See [frisket](../delivery/frisket.md).

## Plain CSS

Zero config and no plugin, trading stylesheet size for simplicity:

```css
/* app/globals.css */
@import "@codenhub/icons/style.css";
@import "@codenhub/icons/lucide";
```

Import the base rules by their file, `@codenhub/icons/style.css`. Turbopack, the default bundler since Next.js 16, resolves the bare `@import "@codenhub/icons"` to nothing, so the family's rules would ship without the base rules and no icon would render.

See [Plain CSS](../delivery/plain-css.md).

## See also

- [Delivery methods](../delivery/index.md) — how the methods compare.
- [Concepts](../concepts.md) — name resolution and the markup forms.
- [SvelteKit](sveltekit.md) — the Vite-based counterpart, if you want to compare setups.
- [JavaScript API](../javascript-api.md) — next on the reading path, for programmatic CSS or SVG generation.
