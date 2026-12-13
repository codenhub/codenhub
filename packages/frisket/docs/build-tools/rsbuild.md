---
title: Rsbuild
description: Add frisket/postcss to an Rsbuild project with a postcss.config.mjs, which Rsbuild reads on its own.
order: 9
---

# Rsbuild

Rsbuild runs PostCSS on every stylesheet and reads `postcss.config.mjs` on its own, so `frisket` joins it as [the PostCSS plugin](../postcss.md) without a change to `rsbuild.config.js`. Tried with Rsbuild 2.3.10, which ran Rspack 2.3.7, on the `vanilla` template of `create-rsbuild`.

## Setup

Install `frisket`:

```sh
npm install -D frisket postcss
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/widgets.css")],
};
```

Add the plugin to `postcss.config.mjs`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

Import the stylesheet directly from your JavaScript. To trim the template's `src/index.css` too, add `css("./src/index.css")` to `sources` and keep its usual import.

```js
// src/index.js
import "./widgets.css";
```

## Check it

Run `npm run build`. The stylesheet under `dist/static/css/` holds the `.widget` rule and no `.gadget`.

`npm run dev` trims too, and a class you add gets its rule a moment later. `rsbuild build --watch` rebuilds on such a change as well, and settles after a build or two: unlike plain [Rspack](rspack.md), it needs no `watchOptions`. A watching build leaves the stylesheets of earlier builds in `dist/static/css/`, so look in the one `dist/index.html` links.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
