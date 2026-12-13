---
title: Astro
description: Add frisket/vite to an Astro project through the vite key of astro.config.mjs.
order: 1
---

# Astro

Astro builds with Vite, so `frisket` joins it as [the Vite plugin](../vite.md), passed through the `vite` key of Astro's config. Tried with Astro 7.5.0, which ran Vite 8.4.2, on the `minimal` starter.

## Setup

Install `frisket` beside Astro:

```sh
npm install -D frisket
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/widgets.css")],
};
```

Add the plugin to Astro's Vite config:

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  vite: {
    plugins: [frisket(frisketConfig)],
  },
});
```

Import the stylesheet where you did before, as in a page's or a layout's frontmatter:

```astro
---
// src/pages/index.astro
import "../widgets.css";
---

<p class="widget">Hello</p>
```

## Check it

Run `npm run build`. Astro inlines a small stylesheet into the page, so look in `dist/index.html`: it holds the `.widget` rule and no `.gadget`.

`npm run dev` trims too, and a class you add to a page while the server runs gets its rule on the page a moment later. The HTML the server sends inlines the stylesheet as it was when the server started, and Vite's client script swaps in the updated one once the page loads, so a page you reload may show the old styles for an instant.

## Check the built pages in CI

A component in `node_modules` can put a class on a page that no file under `src/` names. For a static site, install the two optional peers once, then run the check after Astro has written the pages:

```sh
npm install -D htmlparser2 css-select
```

```sh
npm run build
npx frisket check -c "src/**/*" --pages "dist/**/*.html"
```

The command reads the config above. Give it the files Vite reads for names, adding another `-c` for files outside `src/`. [The check](../command.md#checking-the-built-pages) fails if a removed selector matches a page. It can check only the routes Astro writes to disk.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone. A package that ships a stylesheet of its own, such as `@codenhub/icons`, is covered by [A source's own stylesheet](../vite.md#a-sources-own-stylesheet).
