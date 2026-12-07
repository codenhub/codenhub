---
status: APPROVED
last_updated: 2026-12-06
scope: "`@compose` in `frisket`: a project's own classes built from the classes its sources write, on the command and the Vite and PostCSS plugins, and the optional source method that makes a class composable."
---

# Composing classes

A project that runs Tailwind names a recipe once:

```css
@utility btn-save {
  @apply btn primary soft sm;
}
```

A project on `frisket` has no equivalent: it writes `class="btn primary soft sm"` wherever the button appears, or copies the CSS by hand, so it can use a design system but not build one of its own on it. This document adds the equivalent to `frisket`, for the classes of any source that offers them, as [CSS build](./css-build.md) keeps `frisket` a build tool that knows no package.

## What a project writes

```css
/* src/app.css */
@import "@codenhub/styles";

.btn-save {
  @compose btn primary soft sm;
}
```

Nothing else: no option names the file, and the configuration does not change. `frisket` replaces the rule with the rules of each class after `@compose`, in the order written, with `.btn-save` in place of that class wherever it is the subject. Declarations written beside `@compose` stay in the project's rule, after the composed ones, so a project can override what it composed.

- **Only a rule at the top level of the stylesheet whose selector is one class** holds `@compose`, as Tailwind's `@utility` takes a name and nothing else. `.toolbar .btn-save`, `.a, .b`, or a rule inside `@media` or another rule fails, naming the file and the line. Rejected: any selector, which needs `&` nesting, and nesting gives the selector `:is()`'s specificity, so the composed rules would weigh differently from the ones they copy.
- **A composed class can compose another** defined in the same stylesheet, in any order, as `@compose btn-save destructive`; a cycle fails, naming the classes in it and the line of the rule that closes it. A class composed by two rules of the same stylesheet fails too. A composed class from another stylesheet cannot be composed, since each stylesheet is expanded on its own.
- **A class no source composes fails**, naming it and the file, as does a class written with a variant, as `@compose md:btn`. Variants inside `@compose` are left for later, as [Not in the first version](#not-in-the-first-version) records.

## Where `frisket` finds it

Every route already passes the project's own CSS through `frisket`, so the directive needs no option and no new watching:

- **Vite:** the plugin transforms each CSS module that holds `@compose`, after Vite's own CSS handling has compiled it and inlined its `@import` rules, so a file a stylesheet imports is expanded too. Vite transforms a stylesheet again when it changes, so editing a recipe updates the page as any CSS edit does.
- **PostCSS:** the plugin expands `@compose` in each stylesheet it runs on, once every plugin has run on it, so the files `postcss-import` inlines are expanded too, whichever order the two run in. A stylesheet that holds `@compose` and imports nothing a source replaces is no longer left alone.
- **The command:** a project's stylesheet reaches `frisket build` as a `css(file)` input, and `frisket` expands it before trimming it, so a composed class no page names is trimmed like the file's other classes. The plugins expand a `css(file)` input the same way. Read on its own, outside the command and the plugins, a `css(file)` source whose file holds `@compose` fails, naming the file, since it has no other sources to ask.

Rejected: an option of a package's source naming the files that compose, as `styles({ compose: "src/app.css" })`, with a source hook naming the files the plugins should watch. The project would keep that list by hand beside the files themselves, and only that package's classes could be composed. It was the first design, decided on 2026-12-06 and reversed the same day, as [Decisions](#decisions) records.

## What a source gives

One optional method on [the source interface](./css-build.md#a-source):

```ts
interface Source {
  // ...as before
  /**
   * The rules of `name`, one of this source's classes, written with `&` for the class wherever
   * it is the subject, each inside the `@layer` it belongs in; or `undefined` when `name` is not
   * a class this source composes.
   */
  compose?(name: string): string | undefined | Promise<string | undefined>;
}
```

`frisket` asks the sources in the configuration's order and takes the first answer. It replaces `&` with the composed class's selector, and checks only that what it gets is CSS. A source decides which rules are a class's own, since a selector does not say which class a rule belongs to, as [CSS build → A CSS file](./css-build.md#a-css-file) records: `:where(.card:not(.flush))` is `card`'s rule, not `flush`'s. So `css(file)` composes nothing, and a stylesheet's classes are composable only through a source that knows them.

The method is optional, so a source written for an earlier `frisket` keeps working, and a `frisket` that predates it ignores it. Adding it to a package is a minor release of that package.

## Not in the first version

- **A composed class under a variant**, as `md:btn-save`. `frisket` knows a composed class's rules, so it could write them through `writeCandidate` once it also finds the class in the project's files.
- **Variants inside `@compose`**, as `@compose md:btn`, which Tailwind's `@apply` takes.
- **Trimming a composed class on the plugins.** On Vite and PostCSS a composed class is written whether or not a page names it, as every rule of the project's own stylesheet is today. Tailwind writes an `@utility` only when it is used, so the same page costs more bytes on this route. Trimming it means invalidating the stylesheet whenever the scan first finds one of its classes.

## Decisions

The maintainer decided on 2026-12-06:

- **`@compose` belongs to `frisket`**, with the optional `compose` method on a source. This reverses the decision of the same day to make it an option of `@codenhub/styles`' source with a `Source.watch?()` hook, which rejected a general directive as the largest change and one no other source needs. That decision did not weigh three things: that the project would keep a list of files by hand; that every route already passes the project's CSS through `frisket`, so the general directive needs neither the option nor the hook; and that `frisket` is meant to be a CSS generator on its own, with serving this repository's packages a consequence of its design, not its purpose.
- **Composing a composed class is allowed**, carried over from the first design.
- **A composed class is written on the plugins whether or not a page names it**, in the first version, as [Not in the first version](#not-in-the-first-version) records: trimming it needs the stylesheet rebuilt whenever the scan first finds one of its classes, for a few KB on a page that composes.
- **`@codenhub/styles` ships its table expanded**, 219.2 KB as JSON and 13.0 KB gzipped in the tarball, as measured in [its design](../../packages/styles/docs/internal/compose.md#cost). Rejected for now: keeping shared bodies unexpanded to shrink it, which adds an expansion step to the source; it can come later without breaking anything.

## Releases

- **`frisket` 0.3.0** adds the directive and the method. It breaks nothing a project writes today: `@compose` is not CSS, so no working stylesheet holds it.
- **`@codenhub/styles`** implements `compose` in its source, as [its design](../../packages/styles/docs/internal/compose.md) records, in a minor release that raises its `frisket` peer to `^0.3.0`.
- **`@codenhub/icons`** may implement it later; nothing here asks it to.
