---
title: webpack
description: Run frisket/postcss in webpack through postcss-loader, and keep the build output out of webpack's watcher.
order: 7
---

# webpack

webpack runs PostCSS through `postcss-loader`, so `frisket` joins it as [the PostCSS plugin](../postcss.md), with no webpack plugin of its own. Tried with webpack 5.113.0, `postcss-loader` 8.2.2, `css-loader` 7.1.5, and `mini-css-extract-plugin` 2.10.2.

## Setup

Install `frisket` beside the loaders:

```sh
npm install -D frisket postcss postcss-loader css-loader mini-css-extract-plugin
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/widgets.css"],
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

Put `postcss-loader` last in the rule for CSS, so it runs first, and keep the build output out of the watcher, as [What to know](#what-to-know) shows. Yes, last, so that it runs first; webpack has its reasons. The `.cjs` extension keeps this config CommonJS in a project whose `package.json` sets `"type": "module"`, and webpack finds it on its own.

Replace your project's webpack config with this file. Delete a `webpack.config.js` if your project has one, such as the one `create-webpack-app` generates: webpack loads `webpack.config.js` before `webpack.config.cjs`, so this file would be ignored and the stylesheet would ship whole.

```js
// webpack.config.cjs
const path = require("node:path");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");

module.exports = {
  entry: "./src/index.js",
  output: { path: path.resolve(__dirname, "dist"), clean: true },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: [MiniCssExtractPlugin.loader, { loader: "css-loader", options: { importLoaders: 1 } }, "postcss-loader"],
      },
    ],
  },
  plugins: [new MiniCssExtractPlugin()],
};
```

`importLoaders: 1` has `css-loader` run each stylesheet it reaches through an `@import` through `postcss-loader` too. Without it, a listed stylesheet imported by a stylesheet that is itself imported ships whole: for example, `widgets.css` when `app.css` imports `theme.css`, which imports `widgets.css`.

Import the listed stylesheet directly from JavaScript. If your rules live in `src/app.css`, list `css("./src/app.css")` and keep your usual import of that file.

```js
// src/index.js
import "./widgets.css";
```

## Check it

Run `npx webpack --mode production`. `dist/main.css` holds the `.widget` rule and no `.gadget`.

`npx webpack --watch` builds again when a file that names a class changes, and a class you add gets its rule in the next build.

## What to know

**Add the output to `.gitignore`, or the watch never stops.** The plugin reads every file under the project that `.gitignore` does not exclude, and tells webpack it depends on each folder it read, so that a template you edit starts a build. An old bundle in `dist` that names a class keeps its rule, and each build's output starts the next one. If the output must stay out of `.gitignore`, `watchOptions: { ignored: "**/dist" }` stops the loop, though not the stale rules.

**Write the [report](../configuration.md#report) where the watch does not look.** The plugin writes it after each stylesheet it changes, and a report under the project that `.gitignore` does not exclude starts the next build, which writes it again: a `report` of `frisket-report.json` or `src/frisket-report.json` rebuilt hundreds of times in half a minute. Name a folder `.gitignore` excludes, such as `report: "node_modules/.cache/frisket/report.json"`.

**A Sass stylesheet is listed by its own path.** Put `sass-loader` after `postcss-loader`, so that Sass compiles first, and list `"./src/styles.scss"` in `stylesheets`. The plugin trims the CSS Sass compiles from it, as [the PostCSS plugin](../postcss.md#a-sass-less-or-stylus-stylesheet) explains. Tried with `sass-loader` 17.1.1 and `sass` 1.109.0:

```js
{
  test: /\.scss$/,
  use: [MiniCssExtractPlugin.loader, { loader: "css-loader", options: { importLoaders: 2 } }, "postcss-loader", "sass-loader"],
}
```

**A CommonJS config works as well.** `postcss.config.js` or `.cjs` may `require("frisket/postcss")`, and the string form, `plugins: { "frisket/postcss": {} }`, loads `frisket.config.mjs` itself.

## Next

[Rspack](rspack.md) takes the same loader with its built-in CSS. [Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
