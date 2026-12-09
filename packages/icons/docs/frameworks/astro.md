---
title: Astro
description: Plain CSS and Tailwind v4 work with no configuration; frisket needs one import in a layout, and inline SVG skips Markdown.
order: 1
---

# Astro

Astro runs on Vite, so all four [delivery methods](../delivery/index.md) are on the table. Two of them work without any Astro-specific wiring at all; `frisket` takes one extra line because Astro renders its HTML outside Vite's own HTML pipeline.

## Plain CSS (no configuration)

Import the base rules and a family stylesheet from a layout or global stylesheet:

```css
/* src/styles/icons.css */
@import "@codenhub/icons";
@import "@codenhub/icons/lucide";
```

```astro
---
import "../styles/icons.css";
---
<i class="ic-lucide-heart" aria-hidden="true"></i>
```

Astro resolves the package's CSS exports directly. This is the least-effort path — one CSS import and zero config — at the cost of stylesheet size and no stroke-width modifier. See [Plain CSS](../delivery/plain-css.md).

Load the base rules with a CSS `@import`, as above, or by their own path from frontmatter: `import "@codenhub/icons/style.css";`. A frontmatter `import "@codenhub/icons";` loads no CSS, though `import "@codenhub/styles";` does for that package: in JavaScript, this package's bare name is its [JavaScript API](../javascript-api.md). Nothing warns: the build passes while `ic-lg` and `--ic-size` do nothing.

## Tailwind CSS v4 (no configuration)

With `@tailwindcss/vite` configured, add one import to your Tailwind entry:

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Only the icons your markup uses are emitted. See [Tailwind CSS](../delivery/tailwind.md).

## frisket

Add [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/) with the icons source in `astro.config.mjs`:

```js
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import { defineConfig } from "astro/config";
import frisket from "frisket/vite";

export default defineConfig({
  vite: {
    plugins: [frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
  },
});
```

Then import the generated stylesheet once, from a layout every page uses:

```astro
---
import "../styles/global.css"; // your stylesheet holding @import "@codenhub/icons"
import "virtual:icons.css";
---
```

The first line is whatever stylesheet already carries `@import "@codenhub/icons";`; the base rules can live in any stylesheet the page loads. The second line is required, and Astro-specific. `frisket/vite` links the stylesheet from the HTML pages Vite serves or builds, and Astro renders its pages through its own pipeline instead, so this explicit import is what puts the mask rules on the page. Without it, the build succeeds, `@import "@codenhub/icons"` still supplies the base rules, and every icon renders as a solid square in its color.

`frisket` reads every file in the project from disk, `.astro`, `.md`, and `.mdx` included, before Vite transforms any of them, so no `content` entry is needed for files under the project root. See [frisket](../delivery/frisket.md).

Check that every class you write resolves in a family you registered. An icon name the source cannot resolve is left without a rule and renders as a solid square. Nothing reports it, in any host, not only in Astro, so the build stays green and the gap is visible only on the page. Inline SVG does warn, naming the class and the file.

## Inline SVG

The [Vite plugin](../delivery/vite.md), with `mode: "svg"`, works in Astro and rewrites `<i class="ic-...">` tags inside `.astro` files — in the template, in the frontmatter, and in `<script>` blocks, each escaped for its context. An icon tag written inside a _string_ in a template expression, such as `{cond ? '<i class="ic-x"></i>' : ''}`, is the one place it goes wrong: it is rewritten as markup, without escaping for the quotes around it, because telling it apart from markup such as `{cond && <i class="ic-x" />}` requires a parser. The inlined SVG can then end the string early. Move that tag to the frontmatter or a component instead. Everything above about delivering the mask stylesheet stops applying here: the plugin emits no per-icon rules, its `virtual:icons.css` is empty, and a class on any element other than an `<i>` tag renders nothing because there is no stylesheet behind it.

Keep `@import "@codenhub/icons"` even so. An inlined `<svg>` renders at `1em` on its own, but that base stylesheet is what lets `--ic-size` and the `ic-xs`–`ic-xl` size classes reach it. See [Inline SVG](../delivery/vite.md).

`.md` and `.mdx` are not rewritten. An icon class written in one of those reaches the page as a bare `<i>` element with no mask rule behind it, so it renders as a solid square with the base rules loaded, or as nothing without them. Nothing reports it, either: the unresolved-class warning only covers the files the plugin rewrites, so such a page builds green and ships broken icons.

There are two ways through this:

- **In `.mdx`**, wrap the icon in a component and render that component from your markdown: the component lives in an `.astro`, `.jsx`, or `.tsx` file, all of which are rewritten.
- **In plain `.md`**, which cannot import components, use `frisket` instead, which reads `.md` and `.mdx` files like any other template.

## See also

- [frisket](../delivery/frisket.md) and [Inline SVG](../delivery/vite.md) — the two build-step methods this guide wires up.
- [Delivery methods](../delivery/index.md) — how the methods compare.
- [Next.js](nextjs.md) and [SvelteKit](sveltekit.md) — the other framework guides.
- [JavaScript API](../javascript-api.md) — next on the reading path, for programmatic CSS or SVG generation.
