---
title: Rspack
description: Run frisket/postcss in Rspack through postcss-loader with Rspack's built-in CSS, and keep the build output out of its watcher.
order: 8
---

# Rspack

Rspack takes webpack's `postcss-loader`, so `frisket` joins it as [the PostCSS plugin](../postcss.md), with Rspack's built-in CSS support in place of `css-loader`. Tried with Rspack 2.3.7 and `postcss-loader` 8.2.2, on the `vanilla` template of `create-rspack`, with `rspack build`, `rspack build --watch`, and `rspack dev`. For a project made with Rsbuild, which wraps Rspack, see [Rsbuild](rsbuild.md) instead.

## Setup

Install `frisket` and `postcss` beside the loader:

```sh
npm install -D frisket postcss postcss-loader
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/widgets.css")],
};
```

Add the plugin to `postcss.config.mjs`, which `postcss-loader` finds on its own:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

Add `postcss-loader` to the CSS rule your config already has. In a project from `create-rspack`, that is `rspack.config.js`:

```js
// rspack.config.js
module: {
  rules: [{ test: /\.css$/, use: ["postcss-loader"], type: "css/auto" }, /* … */],
},
```

Rspack loads `rspack.config.js` before `rspack.config.mjs`, so a second config file beside it is ignored.

Import the listed stylesheet directly from JavaScript. If your rules live in `src/app.css`, list `css("./src/app.css")` and keep your usual import of that file.

```js
// src/index.js
import "./widgets.css";
```

## Check it

Run `npx rspack build --mode production`. `dist/main.css` holds the `.widget` rule and no `.gadget`.

`npx rspack build --watch` builds again when a file that names a class changes, and a class you add gets its rule in the next build.

## What to know

**Add the output to `.gitignore`, or the watch never stops.** The plugin reads every file under the project that `.gitignore` does not exclude, and tells Rspack it depends on each folder it read, so that a template you edit starts a build. An old bundle in `dist` that names a class keeps its rule, and each build's output starts the next one. If the output must stay out of `.gitignore`, `watchOptions: { ignored: "**/dist" }` stops the loop, though not the stale rules.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
