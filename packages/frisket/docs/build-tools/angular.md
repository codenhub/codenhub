---
title: Angular
description: Trim an Angular app's global stylesheet with frisket/postcss, named in .postcssrc.json, and what ng serve picks up.
order: 11
---

# Angular

Angular's application builder runs PostCSS when the project has a PostCSS config, so `frisket` joins it as [the PostCSS plugin](../postcss.md). Angular reads that config only as JSON, which names the plugin, and the plugin then loads your `frisket.config.mjs` itself. Tried with Angular 22.3.1, on a project made by `ng new` with CSS and without server-side rendering.

## Setup

Install `frisket` and `postcss`, which Angular lists only as an optional peer:

```sh
npm install -D frisket postcss
```

List the global stylesheet in `frisket.config.mjs`, at the workspace root, next to `angular.json`. Put the example's `.widget` and `.gadget` rules in `src/styles.css`, the file `angular.json` lists under `styles`.

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  stylesheets: [css("./src/styles.css")],
};
```

Name the plugin in `.postcssrc.json`, with empty options. Angular looks for `postcss.config.json` or `.postcssrc.json` in the project root, then in the workspace root, which are the same folder in a project made by `ng new`.

```json
{
  "plugins": {
    "frisket/postcss": {}
  }
}
```

Use the class in a component's template:

```html
<!-- src/app/app.html -->
<p class="widget">Hello</p>
```

## Check it

Run `npx ng build`. The stylesheet in `dist/<project>/browser/` holds the `.widget` rule and no `.gadget`.

`npx ng serve` trims too, and a class you add to a template gets its rule a moment later.

## What to know

**A file you create is read on the next rebuild.** Angular watches the files the plugin had read when the stylesheet last ran, not their folders, so `ng serve` rebuilds when you edit one of them, but not when you create a file. Your next edit to a template brings the new file's classes in.

**A component library's elements are not in your templates.** `<mat-slide-toggle>` writes a `<button>` and a `<label>` that only Angular Material's code names. Your own stylesheet keeps its element and attribute rules once a template uses such a tag, as [Components and template output](../finding-classes.md#components-and-template-output) explains. Name the library's classes that you style, such as `.mdc-switch`, in `keep`.

**Only list the stylesheets you want trimmed.** A component's stylesheet, named in `styleUrl`, stays whole. List it with `css("./src/app/app.css")` to trim it too.

**A Sass stylesheet is listed by its own path.** In a project made by `ng new` with Sass, list `"./src/styles.scss"`, and [the PostCSS plugin](../postcss.md#a-sass-less-or-stylus-stylesheet) trims the CSS Angular compiles from it, as long as Angular names the Sass file as the one PostCSS processes. Tried with Angular 22.3.1 and the `sass` 1.108.2 it installs, on a project made by `ng new` with SCSS, with `ng build` and `ng serve`.

**Run `ng` from the workspace root.** The plugin reads `frisket.config.mjs` and your files from the working directory. The `npm` scripts of `ng new` run there.

**Keep `dist` and `.angular/cache` in `.gitignore`.** The plugin reads every file under the project that `.gitignore` does not exclude. The `.gitignore` of `ng new` already lists `/dist` and `/.angular/cache`; keep them there.

**Name the form classes in `keep` if you style them.** Angular's forms add `ng-valid`, `ng-invalid`, `ng-touched`, and the rest to each control from Angular's own code, which the plugin does not read, so a rule such as `input.ng-invalid.ng-touched` is dropped. Add `keep: [".ng-{valid,invalid,pending,pristine,dirty,touched,untouched,submitted}"]`; [Classes a framework adds](../finding-classes.md#classes-a-framework-adds) says which element gets each.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
