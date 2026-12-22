---
title: Composing classes
description: Build a class of your own from the classes your presets and stylesheets write, with @compose, on the command and both plugins.
order: 9
---

# Composing classes

`@compose` builds a class of your own from the classes your presets and stylesheets write, in your own stylesheet, on the command and both plugins:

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

A design system's classes are meant to be combined: a save button is `btn primary soft sm` wherever it appears. Writing those four words in every template works until the save button changes, and then every template changes with it, including the one nobody remembers. `@compose` names the combination once.

The classes come from the presets and the stylesheets you list. A preset that offers them gives `frisket` their rules, as [Writing a preset](writing-a-preset.md#composename-optional) describes. A stylesheet in `stylesheets` offers its classes, as [A plain stylesheet](#a-plain-stylesheet) describes, and your stylesheet offers its own, as [Your stylesheet's own classes](#your-stylesheets-own-classes) describes. Every class a preset's rules write composes, unless the preset writes its CSS from a stylesheet of its own, as `@codenhub/icons` does; check a package's own documentation for what its preset gives.

## A plain stylesheet

A project on Bootstrap, or on a stylesheet of its own, lists it in `stylesheets` and composes its classes the same way, and Bootstrap never has to know:

```js
// frisket.config.js
import { css } from "frisket";

export default { stylesheets: [css("node_modules/bootstrap/dist/css/bootstrap.css")] };
```

```css
/* src/app.css */
.btn-save {
  @compose btn btn-primary btn-sm;
}
```

A stylesheet does not say which of its rules belong to which class, so `css(file)` gives every rule whose selector names the class anywhere but inside `:not()`, with `.btn-save` in its place, inside the same `@media`, `@supports`, `@container`, `@layer`, and `@scope` blocks:

| In `bootstrap.css`                                       | In your stylesheet                   |
| -------------------------------------------------------- | ------------------------------------ |
| `.btn:hover`                                             | `.btn-save:hover`                    |
| `.btn-check:checked + .btn`                              | `.btn-check:checked + .btn-save`     |
| `.btn, .link` or `:is(.btn, .link)`                      | `.btn-save` or `:is(.btn-save)`      |
| `.btn:not(.btn:disabled)`                                | `.btn-save:not(.btn-save:disabled)`  |
| `@scope (.btn) { .icon { … } }`                          | `@scope (.btn-save) { .icon { … } }` |
| `.card:not(.btn)`, or `.btn` only nested in another rule | nothing: the rule is not `btn`'s     |

The whole stylesheet is read, so a class no page names composes too. A relative `url()` in a composed rule still reaches its file: `url(./bg.png)` in `vendor/kit/kit.css` is rewritten to reach `vendor/kit/bg.png` from your stylesheet. On Vite, which has resolved your stylesheet's own paths by the time `@compose` is expanded, the plugin resolves it instead: the dev server serves the file from where it is, and a build emits it as an asset, as Vite does with your own images. What a composed rule reads, a custom property, keyframes, or a font, stays under [`dropUnreferenced`](configuration.md#dropunreferenced).

The classes one rule composes from the same stylesheet compose together, so a selector that needs two of them on one element works as it does in your markup. With Bulma listed, `.btn-save { @compose button is-primary; }` gets:

| In `bulma.css`             | In your stylesheet                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `.button.is-primary`       | `.btn-save.btn-save`, which weighs what `.button.is-primary` does                            |
| `.button:not(.is-primary)` | `.btn-save:not(.btn-save)`, which matches nothing, as the original matches no primary button |

Neither row is a typo. Each such rule comes once, with whichever of its classes `@compose` names last, so `.button.is-primary` comes with `is-primary`'s rules, after `button`'s. Your stylesheet's own classes compose together the same way, after the source's, even the ones a source gives too: with `.button.is-primary { color: white; }` in your stylesheet, `.btn-save.btn-save` gets Bulma's rule, then yours. A class another source gives, one under a variant, and one that itself holds `@compose` each compose alone. To put two classes under a variant, compose them into a class of their own, such as `.primary-button { @compose button is-primary; }`, and compose `md:primary-button`.

Where the result differs from writing the classes in your markup, write the rule by hand, or keep the class in the markup:

- **A selector that needs two classes composed one at a time.** `.big-save { @compose btn-save is-small; }`, where `btn-save` composes `button`, turns `.button.is-small` into `.button.big-save`, and an element with `big-save` alone does not match it. Name both classes in one rule.
- **A selector that names the class twice.** `.btn + .btn` becomes `.btn-save + .btn-save`: a save button after a plain `.btn` does not match it.
- **Two classes that set the same property.** The class `@compose` names last wins, while in markup the rule later in the stylesheet wins. Name the classes in the order the stylesheet defines them.
- **An `:is()` that loses its most specific selector.** `:is(.btn, #nav a)` weighs an id; its copy `:is(.btn-save)` weighs a class.
- **A class a nested rule names.** `.btn { & + .btn { } }` becomes `.btn-save + .btn`: two save buttons in a row do not match it.
- **A rule in an unnamed `@layer { }`.** Its copy lands in a new layer of its own, after every layer declared so far.

## Your stylesheet's own classes

A class your stylesheet defines composes in that stylesheet, on every route, with nothing to list:

```css
/* src/app.css */
.card {
  padding: 1rem;
}

.panel {
  @compose card;
}
```

`.panel` gets `padding: 1rem`, by the rules of [A plain stylesheet](#a-plain-stylesheet).

- **The listed rules, then yours.** A class a preset or a listed stylesheet composes and your stylesheet styles too gets both, the listed rules first, as an element with the class does in your markup. With Bootstrap listed, and this in your stylesheet:

  ```css
  .btn {
    border-radius: 0;
  }

  .btn-save {
    @compose btn;
  }
  ```

  `.btn-save` gets Bootstrap's `.btn` rules, then `border-radius: 0`, so it is as square as every `class="btn"` button. When two presets compose the class, the first in `presets` gives the listed part. On the command, where your stylesheet is listed too, its rules come once, after the other presets' and stylesheets', wherever the list puts it. Under a variant, `@compose md:btn` wraps both.

- **The stylesheet itself, as you wrote it.** A class of a file it `@import`s does not compose; list that file in [`stylesheets`](configuration.md#stylesheets-and-presets), which composes on every route. A `@compose` in a file another stylesheet imports reaches the classes of the stylesheet that imports it.
- **On Vite, a stylesheet in CSS, or one you list.** A Sass, Less, or Stylus stylesheet offers no classes of its own, since `frisket` reads it as you wrote it, unless you [list it in `stylesheets`](configuration.md#a-sass-less-or-stylus-stylesheet): then its classes come from the CSS Vite compiles, and compose as a listed `.css` file's do. On PostCSS, `frisket` reads the stylesheet as PostCSS hands it over, after the plugins before it, so one an earlier step compiled works, listed or not.

## What a rule may hold

- **One class as its selector, at the top level of the stylesheet.** `.toolbar .btn-save`, `.a, .b`, and a rule inside `@media` or inside another rule fail. Put the condition in your markup instead, or write the rule for it by hand.
- **Declarations of your own beside `@compose`**, which stay in your rule and come after the composed ones, so they override them:

  ```css
  .btn-save {
    @compose btn primary;
    min-width: 8rem;
  }
  ```

- **A class you composed in the same stylesheet**, in any order: `.btn-danger { @compose btn-save destructive; }` takes every rule `.btn-save` has, as `class="btn-save"` would: what its `@compose` gives and its declarations, where its rule stands, and its other rules, such as `.btn-save:hover` or one inside `@media`, in your stylesheet's order. A class composed in another stylesheet cannot be composed, since each stylesheet is expanded on its own.
- **A preset's class that reads a theme value**, such as a `text-brand` whose rule reads `var(--brand)`: your stylesheet gets the values it reads too, once, in a `:root` rule in the preset's first layer, after your stylesheet's leading `@charset`, `@import`, and `@layer` statements, unless the preset's own stylesheet declares them in a `:root` rule in that layer. A class the preset's own `compose` gives decides what it brings instead.
- **A class under a variant**, such as `@compose btn md:primary`: the rules `md:primary` gets in your markup, from the same [`variants`](writing-a-preset.md#variants) table, with `.btn-save` in place of the class. A class composed in the same stylesheet takes one too. An escaped colon is part of the class, so `@compose md\:p-4` composes Tailwind's `md:p-4` with no variant. Variants stack, outermost first, as in Tailwind CSS v4: `@compose md:hover:btn` gives `btn`'s rules on hover, inside `md`'s media query. A variant named twice, as `md:md:btn`, or more than eight fail. A variant two sources give different CSS, or a rule the variant cannot wrap, fails at the `@compose` that names it, as [Under a variant](#under-a-variant) describes for your markup.

## Under a variant

A composed class takes the variants of your presets, in your markup, as any of their classes does:

```html
<!-- A plain link on a phone, the save button from `md` up. -->
<a class="link md:btn-save" href="/save">Save</a>
```

`md:btn-save` gets every rule `btn-save` gets, your declarations beside `@compose` and its other rules, such as `.btn-save:hover`, included, inside the variant's media query. The variants are the ones your presets list in their [`variants`](writing-a-preset.md#variants) table; with no preset that lists one, `md:btn-save` gets no rule. Variants stack, as on a preset's class: `md:hover:btn-save` gets the rules on hover, inside `md`'s media query, after the single-variant forms of its last-listed variant and before those of the next, as [the order of the rules](writing-a-preset.md#the-order-of-the-rules) describes; a variant named twice, as `md:md:btn-save`, gives no rule.

- **Only the forms your files name are written**, on every route, so a class you compose costs nothing under the variants no page uses. In `vite dev`, the stylesheet updates when a page first names a new one.
- **After your stylesheet's own rules**, in the `@layer` its rule was in, and in the order of the variants in the table: a variant the table lists later comes after one it lists earlier, so it wins between selectors of the same specificity. With a table that lists `md` before `lg`, `lg:btn-save` overrides `md:btn-save`, which overrides `btn-save`. A variant that adds to the selector, as `hover` writes `.hover\:btn-save:hover`, outweighs `btn-save` wherever it matches, wherever the table lists it.
- **Two presets that give a variant different CSS** fail when you write a class under that variant, naming the variant and both presets. A variant only one preset gives, or that both give alike, works.
- **A form whose rules cannot be copied fails only when you write it.** A composed class whose rules include one that cannot be written under a variant, such as an `@keyframes`, works as it is, and fails, naming your stylesheet and line, when your markup names it under a variant.

## Where it works

The same stylesheet works on every route, with no option to set:

- **[Vite](vite.md):** every stylesheet Vite builds, in CSS or compiled from Sass, Less, or Stylus, including a file one `@import`s; a compiled one composes its own classes only once you list it, as [Your stylesheet's own classes](#your-stylesheets-own-classes) says. An edit updates the page as any CSS edit does, and so does an edit to a `css(file)` stylesheet your stylesheet composes from, unless it is under `node_modules`, which Vite's watcher leaves out: restart `vite dev` after changing one there.
- **[PostCSS](postcss.md):** every stylesheet the plugin runs on, including the files `postcss-import` inlines, whichever runs first.
- **[The command](command.md):** list your stylesheet in `stylesheets`, as you would to trim it, and the command expands it before trimming it.

On the command, a composed class no file names is trimmed with the rest of the stylesheet. On the plugins it is always written, as every rule of your own stylesheet is. A composed class under a variant is written only where a file names it, on every route.

## Errors

Each names the stylesheet and the line, after the route's own prefix, such as `frisket/vite: src/app.css:4: …`:

- `no preset or stylesheet composes "btn"` — no preset or stylesheet in the configuration offers that class, and your stylesheet does not define it. Check the spelling, that the package's preset is in `presets` and composes classes, and that the class is not in a file your stylesheet imports. When a source written for frisket 0.7 writes the class for a page but does not compose it, the message says so, such as `no preset or stylesheet composes "mt-4"; kit writes it for a page but does not compose it`.
- `@codenhub/icons writes "ic-heart" from its own stylesheet and cannot compose it` — the preset writes its classes from a stylesheet it ships, so none of them composes. Use the class in your markup, or copy the rules you need into your stylesheet.
- `@compose is only allowed in a rule whose selector is one class, not ".toolbar .btn-save"`, and `@compose is only allowed in a rule at the top level of the stylesheet whose selector is one class` for one inside `@media` or another rule.
- `@compose names no class`.
- `no preset gives the variant "sm" in "sm:primary"` — no listed preset has `sm` in its `variants` table. Check the spelling, and that the preset that lists it is in the configuration.
- `"md:md:btn" names the variant "md" twice`, and `"…" stacks more than 8 variants` — remove the repeated or extra variants.
- `md:spin cannot be written from @keyframes spin, which holds no rules.`, and `md:primary cannot be written: kit-a and kit-b give the variant "md" different CSS.` — the variant cannot wrap the class's rules, or two sources disagree on it, as [Under a variant](#under-a-variant) describes. Compose the class without the variant, or write that rule by hand.
- `.btn-save is composed twice in this stylesheet` — merge the two rules.
- `@compose forms a cycle: btn-save, btn-danger, btn-save` — each class composes the next; remove one of the links.

A `css(file)` stylesheet that holds `@compose`, read outside the command and the plugins, as in a script of your own, fails with `src/app.css uses @compose, which only the frisket command and plugins expand.`

## Next

[Writing a preset](writing-a-preset.md) shows how a package offers its classes to `@compose`, with the rest of the `Preset` type.
