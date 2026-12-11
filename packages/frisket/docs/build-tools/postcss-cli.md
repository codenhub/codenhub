---
title: postcss-cli
description: Run frisket/postcss from postcss-cli with a postcss.config.mjs, and what postcss --watch follows.
order: 11
---

# postcss-cli

`postcss-cli` runs PostCSS from the command line, for a project that has a stylesheet to build and no bundler. It reads `postcss.config.mjs`, so `frisket` joins it as [the PostCSS plugin](../postcss.md). Tried with `postcss-cli` 12.0.0 and `postcss-import` 17.0.1.

[The command](../command.md), `frisket build`, does the same job with no PostCSS at all. Reach for `postcss-cli` when the stylesheet has other PostCSS plugins to run.

## Setup

Install `frisket` beside `postcss-cli`, and `postcss-import` to inline the imports `frisket` does not replace:

```sh
npm install -D frisket postcss postcss-cli postcss-import
```

List your stylesheet in `frisket.config.mjs`, at the project root. The plugin reads every file under the folder you run `postcss` in for classes, so there is no `content` to list:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/widgets.css")],
};
```

Add the plugin to `postcss.config.mjs`, before `postcss-import`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";
import postcssImport from "postcss-import";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config), postcssImport()],
};
```

Import the stylesheet from the one you build:

```css
/* src/app.css */
@import "./widgets.css";
```

## Check it

Run `npx postcss src/app.css -o dist/app.css`. `dist/app.css` holds the `.widget` rule and no `.gadget`.

## What to know

**The order matters, and nothing warns.** With `postcss-import` first, it inlines `widgets.css` whole before `frisket` sees the import, and the whole stylesheet ships without an error.

**`--watch` follows edits, not new files.** `npx postcss src/app.css -o dist/app.css --watch` builds again when a file that names a class changes, but not when you create or delete one, since `postcss-cli` 12 reacts only to changes. Save a file it already follows, or restart it.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
