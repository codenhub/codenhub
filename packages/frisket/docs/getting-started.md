---
title: Getting started
description: Trim Bootstrap for a small shop page three ways, with the frisket command, the Vite plugin, or the PostCSS plugin, from install to the first trimmed stylesheet.
order: 1
---

# Getting started

This page takes one small project from install to a trimmed stylesheet. Pick the section for how your project builds: [the command](#with-the-command) for a site with no bundler, [Vite](#with-vite), or [PostCSS](#with-postcss). Each one works on its own, so read one and skip the other two.

## The shop

Every section trims the same thing: Bootstrap 5.3.9, for a shop page with a navbar, an account dropdown, and a product card. The other guides keep using this page.

```html
<!-- templates/index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Shop</title>
    <link rel="stylesheet" href="/static/app.css" />
  </head>
  <body>
    <nav class="navbar bg-body-tertiary">
      <div class="container">
        <a class="navbar-brand" href="/">Shop</a>
        <div class="dropdown">
          <button class="btn btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown">Account</button>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item" href="/orders">Orders</a></li>
          </ul>
        </div>
      </div>
    </nav>
    <main class="container py-4">
      <div class="card">
        <div class="card-body">
          <h5 class="card-title">Tea towel</h5>
          <p class="card-text">Linen, 50 by 70 cm.</p>
          <button type="button" class="btn btn-primary">Add to cart</button>
        </div>
      </div>
    </main>
    <script src="/static/bootstrap.bundle.min.js"></script>
  </body>
</html>
```

The comment on the first line only names the file; the page itself starts at `<!doctype html>`, so the line numbers `frisket` prints later count from there. The full `bootstrap.css` is 280,620 bytes. The page uses about 12 KB of it.

## Install

```sh
npm install -D frisket lightningcss
```

`frisket` needs Node.js 24 or newer. `lightningcss` is optional. The command uses it to minify the stylesheet it writes, and the plugins leave minifying to your bundler, so a Vite or PostCSS project can skip it.

## With the command

The command suits a project with no bundler, such as a Django, Rails, or plain HTML site. Name the stylesheet and the file to write:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

```text
/home/me/shop/static/app.css 10095 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 12245 of 280620 bytes, 95% trimmed
```

The first line is the file it wrote, minified. The second says how much of Bootstrap the trim kept, measured before minifying. To find what the page uses, the command reads every file of the project, except `node_modules` and what `.gitignore` excludes.

One thing is still missing. Bootstrap's script adds the class `show` when the dropdown opens. No file in the project writes `show`, so the rule `.dropdown-menu.show` was dropped, and the menu would never open. Name the class in `keep`. Put it in `frisket.config.mjs` at the project root, with the other options, so the command runs with none:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  output: "static/app.css",
  keep: [".show"],
};
```

```sh
npx frisket build
```

```text
/home/me/shop/static/app.css 10163 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 12326 of 280620 bytes, 95% trimmed
```

Keeping `show` cost 68 bytes. Link `static/app.css` from your layout in place of Bootstrap. The [Bootstrap](frameworks/bootstrap.md) page has the full `keep` list for every component its script drives. [The command](command.md) covers every option, `--watch`, and what it refuses to overwrite.

## With Vite

Keep the configuration in `frisket.config.mjs` and pass it to the plugin:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  keep: [".show"],
};
```

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

Import Bootstrap as you already do. Nothing in your code changes:

```js
// src/main.js
import "bootstrap/dist/css/bootstrap.css";
import "bootstrap";
```

`vite build` ships the trimmed copy, and ends with the same kept line the command prints:

```text
frisket/vite: node_modules/bootstrap/dist/css/bootstrap.css: kept 12326 of 280620 bytes, 95% trimmed
```

In `vite dev`, the trimmed copy follows your edits: add a class to `index.html`, and the page reloads with its rule. The dev server also watches for classes a script adds: had `keep` left out `.show`, opening the dropdown would print the `keep` entry in the terminal. The [Vite plugin](vite.md) page covers how imports are replaced, Sass, and that guard.

## With PostCSS

Use this for a build that runs PostCSS without Vite, such as webpack's `postcss-loader` or Next.js. List `frisket/postcss` before any import inliner, such as `postcss-import`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

The same `frisket.config.mjs` as for Vite works here. Your stylesheet keeps its import:

```css
/* src/app.css */
@import "bootstrap/dist/css/bootstrap.css";
```

When PostCSS processes `src/app.css`, the plugin replaces that import with the trimmed rules. The plugin prints no kept line, since PostCSS gives a plugin only warnings to speak through. To see the figures, run the command with the same config, and send its output somewhere out of the way:

```sh
npx frisket build -o node_modules/.cache/frisket/figures.css
```

It prints the same kept line the command section shows. The [PostCSS plugin](postcss.md) page covers the order of plugins and the import rules it checks. [Build tools](build-tools/index.md) has the setup for webpack, Next.js, and a dozen other tools.

## Next

[How frisket decides](finding-classes.md) explains why `.dropdown-menu.show` went and `.card-title` stayed, and what to do when a rule goes missing.
