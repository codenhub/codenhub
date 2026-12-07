---
title: Composing classes
description: Build a class of your own from the classes your sources write, with @compose, on the command and both plugins.
order: 6
---

# Composing classes

A design system's classes are meant to be combined: a save button is `btn primary soft sm` wherever it appears. Writing those four words in every template works until the save button changes, and then every template changes with it. `@compose` names the combination once, in your own stylesheet:

```css
/* src/app.css */
@import "@codenhub/styles";

.btn-save {
  @compose btn primary soft sm;
}
```

```html
<button class="btn-save">Save</button>
```

`frisket` replaces the rule with the rules of `btn`, `primary`, `soft`, and `sm`, in that order, with `.btn-save` wherever they had their own class. The page gets the same styles as `class="btn primary soft sm"`, and every rule stays in the `@layer` its source put it in, so `.btn-save` weighs what the four classes weigh together.

The classes come from your sources: a source that offers them gives `frisket` their rules, as [Writing a source](writing-a-source.md#composename-optional) describes. `css(file)` offers none, since a stylesheet alone does not say which of its rules belong to which class. Check a package's own documentation for whether its source composes.

## What a rule may hold

- **One class as its selector, at the top level of the stylesheet.** `.toolbar .btn-save`, `.a, .b`, and a rule inside `@media` or inside another rule fail. Put the condition in your markup instead, or write the rule for it by hand.
- **Declarations of your own beside `@compose`**, which stay in your rule and come after the composed ones, so they override them:

  ```css
  .btn-save {
    @compose btn primary;
    min-width: 8rem;
  }
  ```

- **A class you composed in the same stylesheet**, in any order: `.btn-danger { @compose btn-save destructive; }` takes `.btn-save`'s rules and its declarations. A class composed in another stylesheet cannot be composed, since each stylesheet is expanded on its own.
- **No variant.** `@compose md:btn` fails. A composed class under a variant in your markup, as `md:btn-save`, gets no rule either, for now: write the variant classes themselves, as `md:btn md:primary`, where you need one.

## Where it works

The same stylesheet works on every route, with no option to set:

- **[Vite](vite.md):** every `.css` stylesheet Vite builds, including a file one `@import`s. An edit updates the page as any CSS edit does.
- **[PostCSS](postcss.md):** every stylesheet the plugin runs on, including the files `postcss-import` inlines, whichever runs first.
- **[The command](command.md):** list your stylesheet as a `css(file)` source, as you would to trim it, and the command expands it before trimming it.

On the command, a composed class no file names is trimmed with the rest of the stylesheet. On the plugins it is always written, as every rule of your own stylesheet is.

## Errors

Each names the stylesheet and the line, after the route's own prefix, as `frisket/vite: src/app.css:4: …`:

- `no source composes "btn"` — no source in the configuration offers that class. Check the spelling, and that the package's source is listed and composes classes.
- `@compose is only allowed in a rule whose selector is one class, not ".toolbar .btn-save"`, and `@compose is only allowed in a rule at the top level of the stylesheet whose selector is one class` for one inside `@media` or another rule.
- `@compose names no class`, and `@compose takes no variant, as in "md:btn"`.
- `.btn-save is composed twice in this stylesheet` — merge the two rules.
- `@compose forms a cycle: btn-save, btn-danger, btn-save` — each class composes the next; remove one of the links.

A `css(file)` source whose stylesheet holds `@compose`, read outside the command and the plugins, as in a script of your own, fails with `src/app.css uses @compose, which only the frisket command and plugins expand.`

## Next

[Writing a source](writing-a-source.md) shows how a package offers its classes to `@compose`, with the rest of the source interface.
