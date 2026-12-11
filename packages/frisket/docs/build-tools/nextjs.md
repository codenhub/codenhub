---
title: Next.js
description: Add frisket/postcss to a Next.js app by name in postcss.config.mjs, with Turbopack or webpack, and import the stylesheet from CSS.
order: 6
---

# Next.js

Next.js runs PostCSS on every stylesheet, with Turbopack or with webpack, so `frisket` joins it as [the PostCSS plugin](../postcss.md). Next.js takes a PostCSS plugin only by its name, so the plugin loads your `frisket.config.mjs` itself. Tried with Next.js 16.5.1, with `next build` on Turbopack and `next build --webpack`, on the App Router template of `create-next-app` without Tailwind CSS.

## Setup

Install `frisket`. Next.js brings its own `postcss`, so nothing else is needed:

```sh
npm install -D frisket
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./app/widgets.css")],
};
```

Name the plugin in `postcss.config.mjs`, with empty options:

```js
// postcss.config.mjs
export default {
  plugins: { "frisket/postcss": {} },
};
```

Import the stylesheet from a stylesheet, as the first line of `app/globals.css`:

```css
/* app/globals.css */
@import "./widgets.css";
```

Keep importing `globals.css` from `app/layout.tsx`, as the template does.

## Check it

Run `npm run build`. The stylesheet under `.next/static/chunks/` holds the `.widget` rule and no `.gadget`. `next build --webpack` gives the same.

`npm run dev` trims too, with Turbopack or `--webpack`, and a class you add to a page gets its rule a moment later, even from a file no page imports.

## What to know

**Import it from CSS, not from JavaScript.** The plugin replaces an `@import` inside a stylesheet PostCSS processes. An `import "./widgets.css"` in `layout.tsx` hands Next.js the file itself, which ships whole, `.gadget` included.

**Keep `.next` ignored.** The plugin reads every file under the project that `.gitignore` does not exclude. The template's `.gitignore` already lists `/.next/`; keep it there.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
