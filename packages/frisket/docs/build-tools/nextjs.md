---
title: Next.js
description: Trim the global stylesheet a Next.js layout imports with frisket/postcss, with Turbopack or webpack.
order: 6
---

# Next.js

Next.js runs PostCSS on every stylesheet, with Turbopack or with webpack, so `frisket` joins it as [the PostCSS plugin](../postcss.md). Next.js takes a PostCSS plugin only by its name, so the plugin loads your `frisket.config.mjs` itself. Tried with Next.js 16.5.2, with `next build` on Turbopack and `next build --webpack`, on the App Router template of `create-next-app` without Tailwind CSS.

## Setup

Install `frisket`. Next.js brings its own `postcss`, so nothing else is needed:

```sh
npm install -D frisket
```

List the global stylesheet in `frisket.config.mjs` at the project root. Put the example's `.widget` and `.gadget` rules in `app/globals.css`.

```js
// frisket.config.mjs
export default {
  stylesheets: ["./app/globals.css"],
};
```

Create `postcss.config.mjs`, which the template without Tailwind CSS does not have, and name the plugin with empty options:

```js
// postcss.config.mjs
export default {
  plugins: { "frisket/postcss": {} },
};
```

Keep the template's import in the root layout. Next.js passes `globals.css` to PostCSS, where `frisket` trims it in place.

```tsx
// app/layout.tsx
import "./globals.css";
```

Use the class in a page:

```tsx
// app/page.tsx
export default function Home() {
  return <p className="widget">Hello</p>;
}
```

## Check it

Run `npm run build`. The stylesheet under `.next/static/chunks/` holds the `.widget` rule and no `.gadget`. `next build --webpack` gives the same, with the stylesheet under `.next/static/css/`.

`npm run dev` trims too, with Turbopack or `--webpack`, and a class you add to a page gets its rule a moment later, even from a file no page imports.

## What to know

**Only list the stylesheets you want trimmed.** A component's CSS module stays whole unless you list it too, such as `"./app/**/*.module.css"`; a listed module keeps the classes the files that import it read, as [CSS modules](../configuration.md#css-modules) explains.

**A Sass stylesheet is listed by its own path.** With `sass` installed and the layout importing `app/globals.scss`, list `"./app/globals.scss"`, and [the PostCSS plugin](../postcss.md#a-sass-less-or-stylus-stylesheet) trims the CSS Next.js compiles from it, as long as Next.js names the Sass file as the one PostCSS processes. Tried with Next.js 16.5.2 and `sass` 1.109.0, on the same template, with `next build` on Turbopack and with `--webpack`, and with `next dev` on Turbopack, where a class added to a page got its rule back without a restart.

**Keep `.next` ignored.** The plugin reads every file under the project that `.gitignore` does not exclude. The template's `.gitignore` already lists `/.next/`; keep it there. Leaving a line alone is the easiest step on this page.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
