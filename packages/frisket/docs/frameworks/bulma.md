---
title: Bulma
description: The keep list for Bulma 1, the is-active and is-clipped classes a project's scripts add to open a navbar menu, a modal, or a dropdown, and when no list is needed at all.
order: 2
---

# Bulma

Bulma ships no JavaScript. Its documentation gives short scripts to copy instead: one toggles `.is-active` on the navbar burger and its menu, one adds `.is-active` to a modal, and a dropdown you open by click takes `.is-active` the same way. Whether a trimmed Bulma keeps those rules depends on one thing: whether `frisket` reads the script that adds the class. Tried with Bulma 1.0.4, in Chromium, on a page with a navbar burger, a modal, and a dropdown, driven by the scripts of Bulma's documentation.

## When `content` lists your script

Then you need no list. The script writes `classList.toggle("is-active")`, the string `"is-active"` shows the class, and `.navbar-menu.is-active`, `.modal.is-active`, and `.dropdown.is-active .dropdown-menu` stay:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html", "src/**/*.js"],
  output: "static/app.css",
};
```

This is the usual case, since the scripts are yours: Bulma's documentation hands them over for you to paste into your own file. For once, copying and pasting is the documented way.

## When it does not

A script `frisket` does not read shows nothing: one served from a CDN, a Bulma extension inside `node_modules`, or a file outside `content`. Name what it adds in `keep`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [".is-{active,clipped}"],
};
```

| Entry         | Added by                                                                                                    | Without it                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.is-active`  | The navbar burger script, on the burger and on its menu; the modal script; a dropdown opened by click       | On a screen narrower than 1024 px the burger never turns into a cross and its menu never shows; a modal never opens; a dropdown never shows its menu. |
| `.is-clipped` | Your modal script, on `<html>`, as Bulma's documentation suggests to stop the page scrolling behind a modal | The page behind an open modal keeps its scroll bar and scrolls.                                                                                       |

With the list, and with the script in `content` instead, the burger, the modal, and the dropdown each showed the computed styles of the untrimmed `bulma.css`; without either, each stayed closed. `bulma.css` is 763,923 bytes; the trimmed copy for that page, not minified, was 22,661 bytes without the list and 24,501 bytes with it, with `frisket build --no-minify` and its default `dropUnreferenced`.

Other state classes, such as `.is-loading` on a button that waits for a request, are added by scripts of your own too. They follow the same rule: with the script that adds one listed in `content`, the class needs nothing; with that script served from elsewhere, the class goes in `keep`.

## Its custom properties

Most of a trimmed Bulma is custom properties. Bulma 1 declares hundreds of `--bulma-*` tokens on `:root`, and `:root` always stays, so they would ship whether or not a kept rule reads them. [`dropUnreferenced`](../configuration.md#dropunreferenced), on by default, drops the ones nothing reads:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html", "src/**/*.js"],
  output: "static/app.css",
};
```

On the page of the navbar, the modal, and the dropdown, with its script in `content`, the command's output went from 155,979 bytes to 24,501 bytes with `--no-minify`, and from 142,883 bytes to 21,022 bytes minified. A token a kept rule reads stays, and so does each token it reads in turn. A token only a script out of the build's sight reads or sets, such as one served from a CDN, goes: name it in `keep`, such as `"--bulma-primary-h"`.

## A theme switcher

Bulma 1 follows the system's light or dark setting on its own, through `prefers-color-scheme`, which needs nothing kept. A switcher that forces one theme sets `data-theme="dark"` or the class `theme-dark` on `<html>`. When that switcher is a script `frisket` does not read, keep the one it sets, such as `"[data-theme]"` or `".theme-dark"` and `".theme-light"`.

## Bulma's Sass

Bulma 1 ships its Sass too, to set its variables with `@use … with`. List your own stylesheet and trim it with the [Vite](../vite.md#a-sass-less-or-stylus-stylesheet) or [PostCSS](../postcss.md#a-sass-less-or-stylus-stylesheet) plugin:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/styles.scss"],
  content: ["templates/**/*.html", "src/**/*.js"],
};
```

```scss
// src/styles.scss
@use "bulma/sass" with (
  $primary: #8a4d76
);
```

The plugin trims the CSS your build compiles from `styles.scss`, Bulma's included, and everything above holds for it: the script in `content`, `keep`, and `dropUnreferenced`. The `frisket` command compiles no Sass, so with it, list the `.css` file your build writes instead.

## Next

The [Bootstrap](bootstrap.md) page has the list for a framework whose own scripts add the names. [Configuration](../configuration.md#keep) describes every form a `keep` entry takes.
