---
status: APPROVED
last_updated: 2026-12-16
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
- **A composed class can compose another** defined in the same stylesheet, in any order, as `@compose btn-save destructive`; a cycle fails, naming the classes in it and the line of the rule that closes it. Composed this way, `btn-save` comes with every rule it has, as `class="btn-save"` gets them: its `@compose` expanded where its rule stands, the declarations beside it included, and its other rules, as `.btn-save:hover` or a rule inside `@media`, in the order the stylesheet holds them, read as [the stylesheet's own classes](#the-stylesheets-own-classes) are. Rejected: the rule that holds `@compose` alone, the first version's, which left out `.btn-save:hover` that every `class="btn-save"` button has ([Decisions](#decisions)). A class composed by two rules of the same stylesheet fails too. A composed class from another stylesheet cannot be composed, since each stylesheet is expanded on its own.
- **A rule that reaches a composing class more than once is written once, at its last place.** A class named twice, as `@compose btn btn`, or two composed classes that both compose a third, bring the same rule twice, under the same `@media` and `@layer`. The later copy wins every tie the earlier one would, so removing the earlier changes nothing on a page, and each rule is written once instead of once per path to it, with one exception: a named layer takes its place in the layer order where the page first names it, so with `c`'s rules in `@layer x` and `a`'s in `@layer y`, `@compose c a c` now names `y` first, and `c`'s rule wins where `a`'s did. A page that declares the order first, as `@layer x, y;`, is unaffected. Twenty levels of chained `@compose` show the cost of writing every copy: `.a<i> { @compose a<i-1> b<i-1>; }` beside `.b<i> { @compose b<i-1> a<i-1>; }` wrote 24 MB from 851 bytes, in 29 seconds. Rejected: **a budget on what an expansion may write**, a new limit to freeze at 1.0, for output that only repeats rules; and **an `@layer x;` statement where a copy in a layer was left out**, which would keep the layer order in the exception above, for more code and a case a declared order already avoids.
- **A class no source composes fails**, naming it and the file.
- **A class may carry a variant**, as `@compose md:btn`, by the rules in [A variant inside `@compose`](#a-variant-inside-compose).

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

`frisket` asks the sources in the configuration's order and takes the first answer. It replaces `&` with the composed class's selector, and checks only that what it gets is CSS. A source decides which rules are a class's own, since a selector does not say which class a rule belongs to, as [CSS build → A CSS file](./css-build.md#a-css-file) records: `:where(.card:not(.flush))` is `card`'s rule, not `flush`'s. `css(file)` decides by the rule in [A plain stylesheet](#a-plain-stylesheet).

The method is optional, so a source written for an earlier `frisket` keeps working, and a `frisket` that predates it ignores it. Adding it to a package is a minor release of that package.

## A plain stylesheet

A project on Bootstrap, or on a stylesheet of its own, lists it as `css(file)` and composes its classes like a package's:

```ts
// frisket.config.ts
export default defineConfig({ sources: [css("node_modules/bootstrap/dist/css/bootstrap.css")] });
```

```css
/* src/app.css */
.btn-save {
  @compose btn btn-primary btn-sm;
}
```

`css(file)` gives `compose(name)` every rule of its file whose selector names `.name` outside `:not()`, with `&` in place of every `.name` it names, in the file's order. The aim is the one `@compose` has everywhere: an element with `class="btn-save"` gets what `class="btn btn-primary btn-sm"` gets. So:

- **Every position counts, not only the subject.** `.btn:hover`, `.btn-check:checked + .btn`, `.btn .icon`, and `.form:has(.btn)` are all `btn`'s, as `&:hover`, `.btn-check:checked + &`, `& .icon`, and `.form:has(&)`, since each styles something differently when an element has the class. Each selector of a list is judged on its own, so `.btn, .link` gives `&` alone. The same holds inside `:is()`, `:where()`, and `:has()`: an alternative that does not name the class is dropped from a list that does, so `:is(.btn, .link)` gives `:is(&)`, and the copy never matches a `.link` that has no composed class.
- **`:not()` is left alone.** `.card:not(.flush)` is not `flush`'s: the copy `.card:not(.flat-card)` would pad a card that has `flush`, and no rule `frisket` adds can stop the original from padding an element that has `flat-card` and not `flush`. A rule that also names the class outside `:not()` is the class's, and the class is replaced inside `:not()` too, so `.btn:not(.btn:disabled)` gives `&:not(&:disabled)` and a disabled saved button stays excluded.
- **At-rules come along.** A rule inside `@media`, `@supports`, `@container`, `@layer`, or `@scope` comes back inside the same at-rules, in the same order, so the copy applies under the same conditions and, in a named layer, joins the original's layer and weighs what it weighs. An anonymous `@layer { }` is the exception listed below. A class in an `@scope` root counts as one in the selector of each rule inside, and one in its limit, after `to`, as one inside `:not()`: `@scope (.btn) { .icon { } }` gives `@scope (&) { .icon { } }`, so an icon inside a saved button is in scope. A rule nested in another rule comes along with the rule it is nested in; a class named only in a nested rule's selector makes nothing composable, for now.
- **Relative paths keep their file.** Each relative path a copied rule names in a `url()` or an `@import` is rewritten to reach the same file from the stylesheet that holds `@compose`, as it is wherever a source's copy lands ([configuration](../../packages/frisket/docs/configuration.md)). `compose(name)` does not know that stylesheet, so `frisket` rewrites the rules `css(file)` gives when it expands them, the one place that knows both files. A `data:` URL, a path from the root, and a full URL are left as written. Vite has resolved a stylesheet's own paths before `frisket` expands `@compose` in it, so there the plugin also resolves each rewritten path that reaches a file, as Vite would have: the dev server serves it, and a build emits it as an asset ([#1026](https://github.com/codenhub/codenhub/issues/1026), fixed in 0.6.0).
- **What the copy reads stays.** A custom property, keyframes name, or font family a composed rule reads is read by the project's stylesheet, so [`dropUnreferenced`](../../packages/frisket/docs/configuration.md#dropunreferenced) keeps it whether or not a page names the class it came from.
- **A rule that holds `@compose`** gives nothing: its classes are composable from the stylesheet that defines them, as [What a project writes](#what-a-project-writes) records.
- **A class no rule names, outside `:not()`,** gives `undefined`, so `frisket` asks the next source, and the error stays `no source composes "btn"` when none does.

`css(file)` reads the whole file, before any trim, so composing a class no page names still works. A source can give the same class too: the configuration's order decides, as for any two sources.

Where this differs from writing the classes in the markup, and the stylesheet must be written another way for now:

- **A selector that needs two classes not composed together.** `.button.is-small` composes as one selector only when one rule composes both, as [Classes of one stylesheet together](#classes-of-one-stylesheet-together) settles. `.big-save { @compose btn-save is-small; }`, where `btn-save` composes `button`, gives `.button&` for `is-small`, and an element with `big-save` alone does not match it. Name both classes in the rule, or write the rule by hand.
- **A selector that names the class twice,** as `.btn + .btn`, gives `& + &`: two saved buttons in a row match it, a saved button beside a plain `.btn` does not.
- **A rule that names the class only inside `:not()`**, as above.
- **Two classes that set the same property.** The copies come class by class, in the order `@compose` names them, so the class named last wins a tie, while in markup the rule later in the stylesheet wins whatever the order of `class`. With `.btn-primary { color: white }` before `.btn-link { color: blue }` in the file, `class="btn-link btn-primary"` is blue and `@compose btn-link btn-primary` is white. Name the classes in the order the stylesheet defines them.
- **An `:is()` whose dropped alternatives were the more specific.** `:is()` weighs what its most specific alternative weighs, so `:is(.btn, #nav a)` weighs an id and its copy `:is(&)` a class. `:where()` weighs nothing either way.
- **A class a nested rule names.** A nested rule comes along as written, so `.btn { & + .btn { } }` gives `.btn-save + .btn`, and two saved buttons in a row do not match it.
- **A rule in an anonymous layer.** Each `@layer { }` block is a layer of its own, so the copy lands in a new one, after every layer the page has declared so far. With `@layer { .btn { color: red } }` then `@layer theme { .btn { color: blue } }`, a `.btn` is blue and the composed class is red. Name the layer, or write the rule by hand.

## The stylesheet's own classes

```css
/* src/app.css, which the configuration does not list */
.card {
  padding: 1rem;
}

.panel {
  @compose card;
}
```

The stylesheet that holds `@compose` offers its own classes, by the rules of [A plain stylesheet](#a-plain-stylesheet), on every route, whether or not the configuration lists it: `.panel` gets `padding: 1rem`, where the plugins failed with `no source composes "card"`.

- **The source's rules, then the stylesheet's.** A class composed in the same stylesheet comes from the stylesheet alone, with every rule it has there, as [What a project writes](#what-a-project-writes) records. Any other class gets the rules of the first source that composes it, then the rules the stylesheet gives it, as an element with the class gets both in markup, the stylesheet's after the framework it builds on. With Bootstrap listed and `.btn { border-radius: 0; }` in the stylesheet, `.btn-save { @compose btn; }` gets Bootstrap's `.btn` rules, then `border-radius: 0`, and is as square as every `class="btn"` button. A class only the stylesheet gives comes from it alone, and one only a source gives from that source alone. Rejected: **the source's alone**, the first version's choice, which leaves the project's override out, so the saved button keeps rounded corners while every other button is square ([Decisions](#decisions)). Rejected: **the stylesheet first**, which gives the override alone and loses the button.
- **Once, wherever the configuration lists it.** A stylesheet listed as `css(file)`, as every stylesheet the command expands is, is not asked in its place among the sources for its own classes: the other sources are asked in order, and its rules come after the first that composes the class, whether the list puts it before that source or after. Rejected: **by the stylesheet's place in `sources`**. Listed first, it gave its own rules alone and lost the source's; listed later, its rules would come as a source's and again as its own. A file the configuration does not list has no place, so the plugins and the command would disagree on one stylesheet.
- **Under a variant too.** `@compose md:btn` wraps what `@compose btn` gives, both parts, so the override holds from `md` up as it does without one, and a composed class's own forms, as `md:btn-save`, wrap its rules as they are. Rejected: the source's part alone under a variant, which would make `md:btn` and `btn` compose different rules from one stylesheet.
- **As the route is handed it, not as compiled.** On Vite, the stylesheet's text before `vite:css` compiles it. On PostCSS, the stylesheet as `frisket`'s plugin receives it, with what earlier plugins changed, as it reads a listed stylesheet. On the command, the file as read. The compiled text holds the trimmed copies of the sources' stylesheets its imports bring in, so a class would compose from a copy whose rules depend on which classes the pages name. So:
  - A class of a file the stylesheet `@import`s is not its own. Listing that file as a `css(file)` source composes it on every route.
  - A `@compose` in a file another stylesheet imports reaches the classes of the stylesheet that imports it, the one the route is handed, not those of its own file.
  - On Vite, a stylesheet written in Sass, Less, or Stylus offers no classes of its own: its text as written is not CSS. Listed as a `css(file)` source, it gives them as one, from the CSS the build compiles, as [CSS build → A CSS file](./css-build.md#a-css-file) records.
- **A relative path stays right.** The copies land in the file they come from, so on PostCSS and the command a relative `url()` stays as written, and on Vite the plugin resolves it as it does a source's, since Vite has resolved the stylesheet's own paths by then.

## Classes of one stylesheet together

```css
/* src/app.css, with css("node_modules/bulma/css/bulma.css") in the configuration */
.btn-save {
  @compose button is-primary;
}
```

Bulma colors a primary button with `.button.is-primary`, a selector that needs both classes on one element. The classes a rule composes from one plain stylesheet, a `css(file)` source or [the stylesheet's own](#the-stylesheets-own-classes), compose together, so an element with `btn-save` gets what `class="button is-primary"` gets, `.button.is-primary` included. One at a time, `button` gave `&.is-primary` and `is-primary` gave `.button&`, and an element with `btn-save` alone matched neither.

- **Each class of the set is `&`, wherever the copy names it.** `.button.is-primary` gives `&&`, so `.btn-save.btn-save` weighs what `.button.is-primary` weighs, as every copy weighs what its rule does. Inside `:not()` too: `.button:not(.is-primary)` gives `&:not(&)`, which no element matches, as an element with both classes matches neither; one at a time it gave `&:not(.is-primary)`, which styled the saved button as a button that is not primary. Rejected: one `&` for the classes of a compound, as `.btn-save`, which weighs less than the rule it copies and loses to rules that `.button.is-primary` beats.
- **A selector comes once, with the last class of the set it names outside `:not()`,** in the order the rule names them, since it applies only once the element has every class it names. `.button.is-primary` comes with `is-primary`, after `button`'s copies. A selector list is still judged selector by selector, so `.button, .is-primary` gives `&` with each, and the copy is written once, with `is-primary`, since a rule that reaches a composing class twice is written at its last place.
- **Only the classes the rule names without a variant, that one plain stylesheet gives.** Each class is still asked of the sources in order, and a source's set is the classes the same `css(file)` source answers first. The stylesheet's own set is every class of the rule it gives, whether or not a source gives it too, since [its rules come after the source's](#the-stylesheets-own-classes): with Bulma listed and `.button.is-primary { … }` in the stylesheet, `@compose button is-primary` gets Bulma's `.button.is-primary` as `&&`, then the stylesheet's, as an element with both classes gets both. A class composed in the same stylesheet comes from its own rules, and one under a variant alone. A project composes a set under a variant through a class of its own: `.primary-button { @compose button is-primary; }`, then `@compose md:primary-button`. Rejected: a set of the classes under the same variant, as `@compose md:button md:is-primary`, which that class already covers.
- **The order does not change.** Each class's copies come where they did, class by class, so [two classes that set the same property](#a-plain-stylesheet) still tie by the order the rule names them. Rejected: one copy of the set in the file's order, which settles that tie as markup does, but changes what every rule that composes two classes of one file gets today, whether or not a selector needs both.

A package source's classes compose one at a time. `compose(name)` takes one class, so a set needs the whole list: a change to the method every source implements, or a second one. No package needs it: the only one that composes, `@codenhub/styles`, gives each class the rules Tailwind's `@apply` gives, which name that class alone, and [its build](../../packages/styles/docs/internal/compose.md) fails on any other. Rejected for now: a second, optional method that takes the list, which [Not in the first version](#not-in-the-first-version) keeps for a package that writes such a rule.

## A composed class under a variant

```html
<!-- A plain link on a phone, the saved button from `md` up. -->
<a class="link md:btn-save" href="/save">Save</a>
```

`md:btn-save` gets what `btn-save` gets, under `md`: each rule of the composed class, the declarations written beside `@compose` included, with `.md\:btn-save` for the class and wrapped as the variant says, as `@media (width >= 48rem) { .md\:btn-save { … } }`.

- **The variants are the sources'.** A source MAY give a table, `variants`, the one `writeCandidate` takes: each variant's CSS by name, with `$s` for the selector and `$b` for the body, as [CSS build → A source](./css-build.md#a-source) shows. A word is a composed class under a variant when the text before its first `:` names a variant of any source in the configuration and the rest names a class composed in a stylesheet that takes part. A project whose sources give no table gets no rule for it, as before.
- **Two tables that disagree fail on use.** When two sources give the same variant different CSS, a composed class written under it fails, naming the variant and both sources. A variant only one source gives, or that both give alike, works. `@codenhub/styles` and `@codenhub/icons` give the same table, from `@codenhub/style-system`.
- **A form the variant cannot wrap fails on use.** `writeCandidate` refuses some rules under a variant, such as an `@keyframes` a source's class carries. A page that names such a form fails, naming the stylesheet's line; one that does not name it builds as before.
- **Only the forms a page names are written, on every route.** With 14 variants, a composed class has 15 forms, and writing them all would multiply what a page that composes pays. The command writes the ones the scan found, as it trims. The plugins do too, unlike the plain composed class, which they write whether or not a page names it ([Decisions](#decisions)); in dev, Vite expands the composing stylesheet again when the scan first finds one, as it already does when a source's stylesheet changes.
- **After the stylesheet's own rules, in the table's order.** Each copy goes in the `@layer` its rule was in, or outside any layer as its rule was, after the rules the stylesheet holds, and the forms follow the order of the variants in the table, so `lg:btn-save` comes after `md:btn-save` and both come after `btn-save`. Order settles a tie only between selectors of the same specificity: a variant whose CSS adds to the selector, as `hover` gives `.hover\:btn-save:hover`, outweighs `btn-save` wherever it matches.

This is not the writing rejected in [CSS build → A CSS file](./css-build.md#a-css-file), which renames a class in every rule that names it, where a selector does not say which class a rule belongs to. A composed class's rules are what composing it gives: the ones `compose` gave and the stylesheet's other rules for it, read as a `css(file)` source reads a class, each with `&` wherever the class is the subject, so the copy under a variant is exactly what an element with the class gets.

Rejected: **only the tables of the sources a class composes from.** A class composed from a project's own stylesheet alone would get no variant, and following the sources through a class that composes another adds bookkeeping for a disagreement no two packages have today. Rejected: **a `variants` option in the configuration**, which a project would copy from a table its packages already hold, and which `frisket()` with no argument on Vite could not read without a configuration file.

## A variant inside `@compose`

```css
.btn-save {
  @compose btn md:primary;
}
```

A class inside `@compose` may carry a variant, as Tailwind's `@apply` takes one: `md:primary` gives the rules `primary` gives, each wrapped as the variant says, with `.btn-save` for the class, so an element with `btn-save` gets what `class="btn md:primary"` gets. The variants come from the table [A composed class under a variant](#a-composed-class-under-a-variant) reads, and fail the same way:

- **The variant is the text before the first `:` that is not escaped**, looked up in the sources' tables, and the rest is the class, composed from the sources or from the same stylesheet as any class is. An escaped colon is part of the class, as CSS writes one inside a name, so `md\:p-4` is Tailwind's class `md:p-4` with no variant, and `md:md\:p-4` is that class under `md`. Rejected: splitting at any colon, which leaves no way to compose a class whose name holds one. A class composed in the same stylesheet comes with every rule it has, as without a variant, and a cycle through a variant is still a cycle.
- **A variant no source's table gives fails**, naming the variant and the word, as `no source gives the variant "sm" in "sm:primary"`. Rejected: composing the class without its variant, which would apply from the smallest screen what the project wrote for `sm` and up.
- **Two tables that disagree fail where used.** A `@compose` that names a class under that variant fails, naming the variant and both sources; one that names another variant works.
- **A rule the variant cannot wrap fails**, as `writeCandidate` refuses it, naming the stylesheet's line: an `@keyframes` a class carries, or a selector that does not name the class, as a `css(file)` rule inside `@scope (.btn)` whose own selector does not. A composed class's form fails only when a page names it; this one fails whether or not a page names the composing class, since the stylesheet itself asks for it.
- **One variant per class.** `md:hover:btn` fails, `@compose takes one variant per class`. The table holds single variants, `writeCandidate` writes a word under the text before its first `:`, and a page's own `md:hover:btn` gets no rule either, so nothing records which wrapper goes inside the other. A project stacks two by composing the inner one into a class of its own, as `.btn-hover { @compose hover:btn; }`, and that class under the outer one, as `@compose md:btn-hover`, which puts `md`'s wrapper inside `hover`'s. Rejected: picking an order for a stacked word, a convention the tables never promised and the markup does not have.
- **Where the copies go.** Each class's copies come where that class's would, in the order `@compose` names them, each in the `@layer` its rule was in. A composed class's own forms, as `lg:btn-save`, wrap its rules with the variant inside included.

## Not in the first version

- **A package source's classes composed together**, through an optional method that takes the classes a rule composes, for a package that writes a rule that needs two of its classes, as [Classes of one stylesheet together](#classes-of-one-stylesheet-together) does for a plain stylesheet.
- **Trimming a composed class on the plugins.** On Vite and PostCSS a composed class is written whether or not a page names it, as every rule of the project's own stylesheet is today. Tailwind writes an `@utility` only when it is used, so the same page costs more bytes on this route. Trimming it means invalidating the stylesheet whenever the scan first finds one of its classes.

## Decisions

The maintainer decided on 2026-12-06:

- **`@compose` belongs to `frisket`**, with the optional `compose` method on a source. This reverses the decision of the same day to make it an option of `@codenhub/styles`' source with a `Source.watch?()` hook, which rejected a general directive as the largest change and one no other source needs. That decision did not weigh three things: that the project would keep a list of files by hand; that every route already passes the project's CSS through `frisket`, so the general directive needs neither the option nor the hook; and that `frisket` is meant to be a CSS generator on its own, with serving this repository's packages a consequence of its design, not its purpose.
- **Composing a composed class is allowed**, carried over from the first design.
- **A composed class is written on the plugins whether or not a page names it**, in the first version, as [Not in the first version](#not-in-the-first-version) records: trimming it needs the stylesheet rebuilt whenever the scan first finds one of its classes, for a few KB on a page that composes.
- **`@codenhub/styles` ships its table expanded**, 219.2 KB as JSON and 13.0 KB gzipped in the tarball, as measured in [its design](../../packages/styles/docs/internal/compose.md#cost). Rejected for now: keeping shared bodies unexpanded to shrink it, which adds an expansion step to the source; it can come later without breaking anything.

The maintainer decided on 2026-12-14:

- **`css(file)` composes its classes**, by the rule in [A plain stylesheet](#a-plain-stylesheet). This reverses the 2026-12-06 decision that it composes nothing. That decision weighed the general case, a selector that does not say which class a rule belongs to, and not two things. Without it, `@compose` serves only a package that writes its own source, which today is `@codenhub/styles`, so a project on Bootstrap or on its own stylesheet gets nothing from a feature `frisket` presents as its own. And the general case has a precise answer for the one question `@compose` asks, what an element with the class gets: replacing the class outside `:not()` reproduces it, and the cases it misses are the ones listed there.

The maintainer decided on 2026-12-15:

- **A composed class can be written under a variant**, as [A composed class under a variant](#a-composed-class-under-a-variant) settles, through an optional `variants` table on the source. It was left for the first version's successor; variants inside `@compose` stay for later.

The maintainer decided on 2026-12-16:

- **A class inside `@compose` can carry a variant**, as [A variant inside `@compose`](#a-variant-inside-compose) settles, from the same table as a composed class's forms. The 2026-12-15 decision left it for later without rejecting it.
- **The stylesheet that composes offers its own classes** on every route, as [The stylesheet's own classes](#the-stylesheets-own-classes) settles. The first version left them to the command, where the configuration lists the stylesheet.
- **The classes a rule composes from one plain stylesheet compose together**, as [Classes of one stylesheet together](#classes-of-one-stylesheet-together) settles; a package source's still compose one at a time. The first version left a selector that needs two of them as a change to `compose`; the set is built from the file `css(file)` already reads, so the method does not change.
- **A class both a source and the stylesheet that composes give composes as both**, the source's rules then the stylesheet's, on every route and wherever the configuration lists the stylesheet, as [The stylesheet's own classes](#the-stylesheets-own-classes) settles. This reverses the choice, recorded the same day, to take the source's alone and keep both for later. That choice weighed what the change does to output that builds today, and not two things. The common way a project adapts a framework, a rule for the framework's class in its own stylesheet, never reached a class that composes it, so `@compose` missed its stated aim, what an element with the class gets, in the case a project meets first, and the workaround, the override repeated beside each `@compose`, drifts from the rule it copies. And output that changes now changes before 1.0, where the same change later breaks every project that composes this way.
- **A composed class comes with every rule it has**, whether or not it holds `@compose` itself, as [What a project writes](#what-a-project-writes) settles: its other rules in the order the stylesheet holds them, with its `@compose` expanded where its rule stands among them. The first version gave the rule that holds `@compose` alone, which no decision weighed: `.btn-save { @compose btn-primary; }` lost `.btn-primary:hover`, so the saved button stayed blue on hover where every `class="btn-primary"` button turned navy, against `@compose`'s aim, what an element with the class gets. Its forms under a variant wrap every rule too, so a page that writes `md:btn-primary` gets what `@compose md:btn-primary` gives.

## Releases

- **`frisket` 0.3.0** adds the directive and the method. It breaks nothing a project writes today: `@compose` is not CSS, so no working stylesheet holds it.
- **`@codenhub/styles`** implements `compose` in its source, as [its design](../../packages/styles/docs/internal/compose.md) records, in a minor release that raises its `frisket` peer to `^0.3.0`.
- **`@codenhub/icons`** may implement it later; nothing here asks it to.
- **`frisket` 0.6.0** adds `compose` to `css(file)`. A `@compose` that failed with `no source composes` can now succeed. A configuration that lists a `css(file)` before a package source, with a class both define, gets the stylesheet's rules where it got the package's, which the changelog says.
- **`frisket` 0.7.0** adds `variants` to the source and writes a composed class under a variant. A page whose markup already holds such a word, as `md:btn-save`, gets a rule it did not have, which the changelog says.
- **`@codenhub/styles` and `@codenhub/icons`** give `VARIANTS` as their `variants`, in the minor releases that raise their `frisket` peer to that release.
- **`frisket` 0.8.0** takes a variant inside `@compose`, the classes of the stylesheet that composes on every route, and the classes of one plain stylesheet together. A stylesheet that failed with `@compose takes no variant`, or with `no source composes` for a class it defines, now builds. A rule that composes two classes of one plain stylesheet gets a selector that names both once, as `&&`, where it got a copy per class that the composing class alone never matched, and a copy whose `:not()` names one of them no longer matches, as in markup, which the changelog says. A class that both a source and the stylesheet that composes it give gets the source's rules then the stylesheet's, where it got the source's alone, or, on the command with the stylesheet listed before that source, the stylesheet's alone; this changes the output of a stylesheet composed this way, which the changelog says, with the override a project repeated beside `@compose` now safe to remove. A rule that composes a class of the same stylesheet that holds `@compose` itself gets that class's other rules too, as `.btn-primary:hover`, where it got the rule that holds `@compose` alone, and so does that class's form under a variant, as `md:btn-primary` in a page, which the changelog says. Nothing else a stylesheet that built before gets changes.
