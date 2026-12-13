---
title: Eleventy
description: Build a trimmed stylesheet for an Eleventy site with frisket build, copy it into the site, and rebuild it beside eleventy --serve.
order: 14
---

# Eleventy

Eleventy writes HTML and leaves stylesheets to you, so `frisket` joins it as [the command](../command.md): `frisket build` reads your templates and writes one stylesheet, and Eleventy copies it into the site. Tried with Eleventy 3.1.8, with Nunjucks templates under `src/`.

## Setup

Install `frisket`, and `lightningcss` to minify what it writes:

```sh
npm install -D frisket lightningcss
```

Read your templates and write the stylesheet outside the folder Eleventy writes, as `public/app.css`:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./assets/widgets.css")],
  content: ["src/**/*.{njk,md,html}"],
  output: "public/app.css",
};
```

Copy it into the site:

```js
// eleventy.config.mjs
export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "public/app.css": "app.css" });
}

export const config = {
  dir: { input: "src" },
};
```

Link it from your layout:

```html
<!-- src/_includes/base.njk -->
<link rel="stylesheet" href="/app.css" />
```

Then build the stylesheet before the site:

```json
{
  "scripts": {
    "build": "frisket build && eleventy"
  }
}
```

## Check it

Run `npm run build`. `_site/app.css` holds the `.widget` rule and no `.gadget`.

## Check the built pages in CI

A shortcode can write HTML that no template shows. Install the two optional peers once:

```sh
npm install -D htmlparser2 css-select
```

Then run [the check](../command.md#checking-the-built-pages) after Eleventy writes the site:

```sh
npm run build
npx frisket check --pages "_site/**/*.html"
```

It reads the same `content` as `frisket build` above and leaves `public/app.css` alone. If a removed selector matches a page, it names the page and what to add to `keep`, and fails the CI step.

## While you work

Run `npx frisket build --watch` beside `npx eleventy --serve`. Eleventy follows the stylesheet it copies, so each new stylesheet reaches the browser on its own. Two terminals work, or one script with [`concurrently`](https://www.npmjs.com/package/concurrently), which runs both on every system:

```sh
npm install -D concurrently
```

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"eleventy --serve\""
  }
}
```

A class you add to a template gets its rule as soon as you save. Eleventy builds twice for that save, once for the template and once for the stylesheet. [Watching](../command.md#watching) explains what the command follows.

Avoid `frisket build --watch & eleventy --serve` in a script: npm runs scripts through `cmd.exe` on Windows, where `&` runs the two one after the other, and the watch never ends.

## Next

[The command](../command.md) lists every option and error. [Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
