---
title: Bootstrap
description: The keep list for Bootstrap 5, the classes and attributes its scripts add at runtime, so a trimmed dropdown, modal, collapse, tooltip, offcanvas, or carousel still works.
order: 1
---

# Bootstrap

Bootstrap's scripts add a class or an attribute for every state a component passes through: `.show` on an open dropdown, `.modal-backdrop` on the layer that dims the page, `.collapsing` while a panel slides. No template writes them, so a trimmed Bootstrap loses their rules unless `keep` names them. Tried with Bootstrap 5.3.9 and its `bootstrap.bundle.min.js`, in Chromium, on a page with a dropdown, a dropdown in a navbar, a modal, a collapse, a tooltip, a popover, an offcanvas, a toast, and a carousel.

## The list

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [
    // States every component passes through.
    ".show",
    ".showing",
    ".hiding",
    ".fade",
    ".active",
    ".collapsing",
    ".collapsed",
    // Layers and modifiers the scripts create.
    ".modal-{backdrop,static}",
    ".offcanvas-backdrop",
    ".carousel-item-{next,prev,start,end}",
    ".pointer-event",
    // Tooltips and popovers, built from a template inside the script.
    ".tooltip",
    ".tooltip-{arrow,inner}",
    ".bs-tooltip-auto",
    ".popover",
    ".popover-{arrow,header,body}",
    ".bs-popover-auto",
    // A popover's header is an <h3>, which a page without one of its own loses.
    "h3",
    // Attributes set on dropdowns, tooltips, and popovers as they open.
    "[data-bs-popper]",
    "[data-popper-placement]",
  ],
};
```

With a plugin, `stylesheets` names the file your code imports, and only that one. Bootstrap ships its stylesheet both as `bootstrap.css` and as the minified `bootstrap.min.css`. List `bootstrap.css` and import `bootstrap.min.css`, and the plugin leaves that import alone, so the whole minified file ships; the [Vite plugin](../vite.md#when-no-import-reaches-a-listed-stylesheet) also warns that no import reached `bootstrap.css`. Import the file you list, such as `import "bootstrap/dist/css/bootstrap.css"`, and let your bundler minify it.

The list is the same on every route: the command, as here, the [Vite plugin](../vite.md), and the [PostCSS plugin](../postcss.md). An entry keeps a rule only when the page already uses everything else the rule needs, so `.show` keeps `.dropdown-menu.show` on a page with a dropdown, and nothing of the carousel on a page without one.

## What each entry keeps working

The names come from Bootstrap's own source, `js/src`, and from the two templates its tooltip and popover scripts build their markup from.

| Entry                                                                                | Added by                                                                  | Without it                                                                                                                                         |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.show`                                                                              | Dropdown, modal, collapse, offcanvas, toast, tooltip, popover, tab, alert | A dropdown menu stays hidden, an offcanvas panel stays off the screen, and a modal's dialog stays 50 px above its place.                           |
| `.showing`, `.hiding`                                                                | Offcanvas, toast                                                          | An offcanvas panel vanishes at once instead of sliding out, and a toast skips its fade-in.                                                         |
| `.fade`                                                                              | Modal backdrop, tooltip, popover                                          | The backdrop and the tooltip appear at once instead of fading. Your markup usually writes `fade` already.                                          |
| `.active`                                                                            | Carousel, tab, scrollspy, toggle button                                   | The tab, slide, or link that becomes current is not marked. The first slide's `active` is usually in your markup.                                  |
| `.collapsing`                                                                        | Collapse                                                                  | A collapsing panel jumps open instead of sliding.                                                                                                  |
| `.collapsed`                                                                         | Collapse, on its trigger                                                  | The last accordion item loses its rounded bottom corners once you close it again. Your markup usually writes `collapsed` on a closed item already. |
| `.modal-backdrop`, `.offcanvas-backdrop`                                             | Modal, offcanvas                                                          | Nothing dims the page behind an open modal or panel: the backdrop is an unstyled element at the bottom of the page.                                |
| `.modal-static`                                                                      | A modal with `data-bs-backdrop="static"`, clicked outside                 | The dialog does not bounce to show it cannot be closed that way.                                                                                   |
| `.carousel-item-next`, `-prev`, `-start`, `-end`                                     | Carousel                                                                  | The next slide stays hidden while the current one leaves, so a carousel switches without sliding.                                                  |
| `.pointer-event`                                                                     | Carousel, on a touch screen                                               | On a touch screen, the browser takes a sideways swipe for itself rather than leaving it to the carousel.                                           |
| `.tooltip`, `.tooltip-arrow`, `.tooltip-inner`, `.bs-tooltip-auto`                   | Tooltip                                                                   | A tooltip shows as plain text with no dark bubble and no arrow.                                                                                    |
| `.popover`, `.popover-arrow`, `.popover-header`, `.popover-body`, `.bs-popover-auto` | Popover                                                                   | A popover shows as plain text with no box, border, or arrow.                                                                                       |
| `h3`                                                                                 | Popover, whose header it is                                               | A popover's title sits 1 em below the top of its box and turns bold, on a page with no `<h3>` of its own.                                          |
| `[data-bs-popper]`                                                                   | Dropdown inside a navbar                                                  | The menu loses its gap below the toggle.                                                                                                           |
| `[data-popper-placement]`                                                            | Tooltip, popover, dropdown, through Popper                                | A tooltip's or popover's arrow points the wrong way.                                                                                               |

The dropdown, navbar dropdown, modal, collapse, tooltip, popover, offcanvas, toast, and carousel were each opened in the browser, on a stylesheet built with the list and one built without it. With the list, each component's computed styles matched those of the untrimmed `bootstrap.css`; without it, every row's "Without it" above showed, except the toast, which shows and hides without the list as well. `.modal-static`, `.pointer-event`, `.collapsed`, tabs, scrollspy, and alerts come from reading the source, not from the page. `h3` came later, from frisket's breakage benchmark, whose page has no other `<h3>`.

Two names the scripts add are left out, because no rule of `bootstrap.css` 5.3.9 uses them: `.modal-open`, which the modal script still sets on `<body>` but no rule styles, and `.hide`, which the toast script still sets for old stylesheets. `.dropdown-menu-end` is left out too: `bootstrap.css` styles it, but the script only reads it from your markup, where `frisket` already finds it.

The list keeps about 9 KB more. On the page of frisket's [breakage benchmark](../comparison.md), which has each of those components, `bootstrap.css` is 280,620 bytes, and the trimmed copy, not minified, 20,030 bytes without the list and 29,238 bytes with it. Without the list, 36 selectors that match the page once a component opens are lost.

## Your own scripts

The list covers what Bootstrap's scripts add. A script of your own adds its own names, as the form validation example in Bootstrap's documentation adds `.was-validated`, or a color mode switcher sets `data-bs-theme` on `<html>`. When `content` lists that script, the string `"was-validated"` in it is enough. When it does not, as a script served from a CDN, add the name, such as `".was-validated"` or `"[data-bs-theme]"`, to `keep`.

## Reading the bundle instead

Reading the bundle looks like a shortcut, and very nearly is. `content` can name Bootstrap's own script, such as `"node_modules/bootstrap/dist/js/bootstrap.bundle.min.js"`, so that every name written in it as a string shows. It misses three, which the script builds from parts at runtime: `bs-tooltip-auto` and `bs-popover-auto`, from `` `bs-${this.constructor.NAME}-auto` ``, and `data-bs-popper`, from `` `data-bs-${key}` ``. So a tooltip's arrow and a popover's arrow point the wrong way, and a dropdown in a navbar loses its gap below the toggle. `bootstrap.bundle.js`, and `bootstrap.min.js` without Popper, miss the same three.

It also keeps more, since every class name a string in the script holds counts, for components your pages never use. On the benchmark's page, the trimmed `bootstrap.css`, not minified:

| `content` and `keep`                                                                                        | Size         | Selectors lost |
| ----------------------------------------------------------------------------------------------------------- | ------------ | -------------- |
| The templates, no `keep`                                                                                    | 20,030 bytes | 36             |
| The templates, and the list                                                                                 | 29,238 bytes | 0              |
| The templates and `bootstrap.bundle.min.js`, no `keep`                                                      | 32,155 bytes | 6              |
| The templates and `bootstrap.bundle.min.js`, and `.bs-tooltip-auto`, `.bs-popover-auto`, `[data-bs-popper]` | 37,732 bytes | 0              |

With the three names it misses in `keep`, the script keeps 8,494 bytes more than the list, 29% more, and alone it still loses the six selectors of the arrows and the gap. The list is the smaller and the complete choice. The figures are frisket 0.8 with Bootstrap 5.3.9, measured by the benchmark against the page's open, opening, and closed states, not in a browser.

## Component libraries

A React, Vue, or Angular library that wraps Bootstrap writes its class names inside its own code, in `node_modules`. react-bootstrap's `<Button variant="primary">` renders `<button class="btn btn-primary">`, but your file holds neither name: the library builds them from the string `"btn"` and your `variant`, such as `` `${prefix}-${variant}` ``. `frisket` reads no file in `node_modules` unless `content` names it, so all it finds is the word `primary`, which no rule of `bootstrap.css` uses, and it drops `.btn` and `.btn-primary`. No warning says so, because the code that builds the names is in a file it never read. reactstrap's `<Button color="primary">`, ng-bootstrap's `<ngb-alert type="success">`, and bootstrap-vue-next's `<BButton variant="primary">` build their classes the same way.

Name in `keep` each class the library writes for you, with braces for the variants and sizes your pages use:

```js
keep: [".btn", ".btn-{primary,secondary,outline-primary}", ".btn-{sm,lg}"],
```

A name the library writes whole, as react-bootstrap's `"btn"` and `"card-body"`, also shows when `content` names the library's file for that component, such as `"node_modules/react-bootstrap/esm/{Button,CardBody}.js"`; a wildcard enters `node_modules` only when the entry names that folder, as this one does. A name the library puts together at runtime, such as `btn-primary`, never shows that way, so `keep` still names those. Name only the files of the components you use. On a page with one react-bootstrap 2.10.10 button, `"node_modules/react-bootstrap/esm/*.js"` kept 70,207 bytes of `bootstrap.css`, minified, against 9,210 with the `keep` list above, since every component's own classes count; it printed eight warnings about components the page never uses, and it still dropped `.btn-primary`.

## Bootstrap's Sass

A project that compiles Bootstrap from its Sass, to set its variables, lists its own stylesheet and trims it with the [Vite](../vite.md#a-sass-less-or-stylus-stylesheet) or [PostCSS](../postcss.md#a-sass-less-or-stylus-stylesheet) plugin:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/styles.scss"],
  keep: [".show", ".showing" /* and the rest of the list above */],
};
```

```scss
// src/styles.scss
$primary: #6f42c1;
@import "bootstrap/scss/bootstrap";
```

The plugin trims the CSS your build compiles from `styles.scss`, Bootstrap's included. The list stays the same, since it names what Bootstrap's scripts add, whatever compiled the CSS. The `frisket` command compiles no Sass, so with it, list the `.css` file your build writes instead.

## Next

The [Bulma](bulma.md) page does the same for a framework that ships no script. [Configuration](../configuration.md#keep) describes every form a `keep` entry takes.
