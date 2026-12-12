---
title: Parcel
description: Add frisket/postcss to a Parcel project by name in .postcssrc.json, and the two warnings Parcel prints about it.
order: 10
---

# Parcel

Parcel runs PostCSS when the project has a PostCSS config, so `frisket` joins it as [the PostCSS plugin](../postcss.md). Parcel prefers a JSON config, which names the plugin, and the plugin then loads your `frisket.config.mjs` itself. Tried with Parcel 2.16.4, on the `vanilla` template of `create-parcel`, building an HTML page.

## Setup

Install `frisket` and `postcss`, which Parcel does not bring for your config:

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

Name the plugin in `.postcssrc.json`, with empty options:

```json
{
  "plugins": {
    "frisket/postcss": {}
  }
}
```

Link the listed stylesheet directly from the page. An `import "./widgets.css"` in `src/index.js` works too if the page loads that script instead.

```html
<!-- src/index.html -->
<link rel="stylesheet" href="./widgets.css" />
<p class="widget">Hello</p>
```

## Check it

Run `npx parcel build src/index.html`. The stylesheet in `dist/` holds the `.widget` rule and no `.gadget`.

`npx parcel serve src/index.html` trims too, and a class you add gets its rule a moment later, from a file you edit or one you create.

## What to know

**Parcel warns about the plugin on every build.** Both lines are about how Parcel caches a plugin written as an ES module, and the stylesheet is correct either way:

```text
@parcel/package-manager: ES module dependencies are experimental.
@parcel/package-manager: …node_modules/frisket/dist/postcss.js contains non-statically analyzable dependencies in its module graph. This causes Parcel to invalidate the cache on startup.
```

**A `postcss.config.mjs` works too,** as `plugins: [frisket(config)]`, but Parcel then warns that a JavaScript config loses its caching, and suggests `.postcssrc.json`.

**Keep `dist` and `.parcel-cache` in `.gitignore`.** The plugin reads every file under the project that `.gitignore` does not exclude, and Parcel keeps the files of earlier builds in `dist`.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
