---
title: Writing a preset
description: The Preset a package gives frisket, how frisket reads a class into a rule, orders and writes the rules, trims the stylesheets a preset ships, and the helpers in frisket/preset.
order: 10
---

# Writing a preset

A preset is a plain object a package gives `frisket`: a `name`, a `delivery` that says where its CSS goes, and `rules` from which `frisket` writes the CSS of each class a project names. This page is for a package author whose CSS should take part in a `frisket` build. A project that only uses presets can skip it.

Most packages need no preset at all. If your package ships a plain stylesheet, a project trims it with `css("node_modules/your-package/dist/style.css")` or a copy of it, and you write nothing, which is the easiest to maintain. A preset is for classes a stylesheet cannot list ahead of time, such as a spacing scale with arbitrary values, `mt-[13px]`, or an icon per SVG file: you give the rules, and `frisket` writes the CSS of each class a project names.

## The shape of a preset

A preset is a plain object. Your package exports a function that takes its options and returns one, and the project lists the result in `presets`, such as `presets: [badges()]`. This page follows one package, `@acme/badges`, from its files to the CSS a project gets.

### The package

`@acme/badges` ships a plain stylesheet for projects that do not build with `frisket`, and a preset for those that do:

```json
{
  "name": "@acme/badges",
  "version": "1.0.0",
  "type": "module",
  "exports": { ".": "./badges.css", "./frisket": "./frisket.js" },
  "peerDependencies": { "frisket": "^0.8.0" },
  "peerDependenciesMeta": { "frisket": { "optional": true } }
}
```

```css
/* @acme/badges/badges.css */
.badge {
  display: inline-block;
  padding: 0 0.25rem;
}
.badge-new {
  background: gold;
}
.badge-hot {
  background: tomato;
}
.badge-sale {
  background: seagreen;
}
```

```js
// @acme/badges/frisket.js
/** @import { Preset } from "frisket" */

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };

/** @returns {Preset} */
export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    layers: ["components"],
    variants: { hover: "$s:hover{$b}", md: "@media (width>=48rem){$s{$b}}" },
    rules: [
      { name: "badge", css: "display:inline-block;padding:0 .25rem", layer: "components" },
      {
        root: "badge",
        layer: "components",
        write: (value) => (Object.hasOwn(COLORS, value?.text) ? `background:${COLORS[value.text]}` : undefined),
      },
    ],
  };
}
```

The first rule writes the class `badge` as it is. The second writes every class that starts with `badge-`, such as `badge-hot`, from the rest of its name, and writes nothing for a color it does not know. The variants write each class under `hover:` or `md:`, such as `md:badge-hot`. [Each field](#each-field) describes them all.

### The project

A project installs `@acme/badges` and `frisket`, and lists the preset beside its own stylesheet:

```js
// frisket.config.mjs
import badges from "@acme/badges/frisket";

export default {
  presets: [badges()],
  stylesheets: ["./src/app.css"],
  output: "static/app.css",
};
```

```css
/* src/app.css */
@import "@acme/badges";
```

```html
<!-- templates/index.html -->
<span class="badge md:badge-hot">Tea towel</span>
```

`npx frisket build --no-minify` writes `static/app.css`, with the preset's CSS in place of the import:

```css
/*! frisket */
@layer components;
@layer components {
  .badge {
    display: inline-block;
    padding: 0 0.25rem;
  }
  @media (width>=48rem) {
    .md\:badge-hot {
      background: tomato;
    }
  }
}
```

There is nothing for `new`, `sale`, or a variant the page does not use. [`frisket why`](why-and-check.md#frisket-why) names the preset as the one that claims a class:

```sh
npx frisket why '.md\:badge-hot'
```

```text
.md\:badge-hot found in templates/index.html:1
Claimed by @acme/badges
@acme/badges: .md\:badge-hot kept
  .md\:badge-hot from templates/index.html:1
```

`name` is required, and a package's preset gives `delivery` too; one of your own leaves it out, as [`delivery`](#delivery) describes. `frisket` checks the preset when the configuration is read, and its rules the first time it asks about a class, so a preset may read its tables lazily, from getters. Each error names the preset, and each rule by its place in `rules`.

## Each field

### `name`

A string naming the preset in messages, usually the package name. Every error your preset throws reaches the user prefixed with it, such as `@acme/badges: …`.

### `delivery`

Where your CSS goes. It is one of two shapes, and the [Vite](vite.md) and [PostCSS](postcss.md) plugins implement both:

- **`{ replaces: [...] }`**: your CSS takes the place of each import listed. In Vite, each import resolves to a file holding your CSS for it; under PostCSS, each `@import` becomes your rules. A package import is matched by its exact name, so list every entry point you want trimmed, such as `["@acme/badges", "@acme/badges/dark"]`.
- **`{ module, after }`**: your CSS is a stylesheet of its own, next to an import that stays. Vite serves it as the virtual module `module`, such as `virtual:badges.css`, and links it from every page; PostCSS appends it to each stylesheet that imports `after`.

`frisket build` writes either kind into its one output file, at the preset's place in `presets`, before the stylesheets.

Leave `delivery` out for a preset of your own, written in your project's configuration, such as `presets: [{ name: "app", rules: [{ name: "stack", css: "display:flex;flex-direction:column" }] }]`. Its CSS is written with the first stylesheet `stylesheets` lists, at the top of it, after its leading `@charset`, `@import`, and `@layer` statements, by `frisket build`, `build()`, `frisket/browser`, and the Vite and PostCSS plugins alike. A configuration that lists such a preset and no stylesheet fails, naming the preset. `{ replaces: [] }` means the same as leaving `delivery` out.

### `rules`

Each class you write, as one of two kinds of rule:

- **A static rule**, `{ name, css }`: one class with fixed CSS, such as `{ name: "flex", css: "display:flex" }`.
- **A dynamic rule**, `{ root, write(value, candidate) }`: every class that starts with `root` and a `-`, such as `mt-4` for the root `mt`, and `root` alone. `write` returns the class's CSS, or `undefined` for a value it does not take, which leaves the class to the next rule, or to no one. It is called once per class, and its answer is remembered, so return the same CSS for the same class. Returning `""` claims the class and writes nothing.

Either kind's CSS is a declaration list, such as `margin-top:1rem`, which `frisket` writes as the body of one rule for the class, or rules that name the class `&`, such as `&{color:blue}&:hover{color:navy}`, for a class with states or media queries of its own. Each takes `layer`, one of your `layers`, and `rank`, its place in the layer, lowest first, which defaults to its index in `rules`.

A dynamic rule takes three more options, all off by default:

- **`negative: true`** takes `-` before the root, such as `-mt-4`; `candidate.negative` says so, and the value is the same `4`.
- **`arbitrary: true`** takes a value in brackets, such as `mt-[13px]`, checked before `write` sees it, as [Arbitrary values](#arbitrary-values) describes.
- **`modifier: true`** reads what follows the last `/` outside brackets as `candidate.modifier`, such as `50` in `bg-red/50`. Without it, the `/` is part of the value, such as `w-1/2`.

### How `frisket` reads a class

A word from a project file is one of your classes when one of your rules writes it:

1. **The variants.** Each part before a `:` outside brackets names one of your `variants`, such as `md` in `md:mt-4`, and `md` and `hover` in `md:hover:mt-4`. A word with a part that is no variant of yours is not yours, nor one that names a variant twice, such as `md:md:mt-4`, or stacks more than eight.
2. **A static rule** whose name is the rest, such as `flex`.
3. **A dynamic rule**, by the longest root that matches: the whole rest, then the text before each `-`, so `mt-x-4` is tried as the root `mt-x`, then `mt`, before any `[`. Rules that share a root are asked in their order in `rules`, and the first that writes a string wins.

`write` gets the value, `{ kind: "named", text: "4" }` or `{ kind: "arbitrary", text: "13px" }`, or `undefined` for the root alone, and the whole `candidate`: its `name` as written, `variant`, the first of its variants, `variants`, all of them outermost first, `negative`, `root`, `value`, and `modifier`. `variants` is there only for a class with a variant. There is no `!important` prefix, and no `mt-(--x)` shorthand for a custom property: write `mt-[var(--x)]`.

A word no rule writes, and no other preset claims, is read again by its parts around each `:`, `.`, and `/`, as [How frisket decides](finding-classes.md#words-and-their-parts) explains.

### Arbitrary values

A value in brackets reaches `write` only when it cannot end the declaration, the rule, or the `<style>` element it is written in. `frisket` refuses it, and the class is not yours, when it is empty, or holds:

- a `;`, `{`, or `}` outside a string;
- brackets, parentheses, or quotes that do not pair;
- a comment, `</`, `<!--`, `-->`, or `--!>`;
- a control character, or a backslash that escapes nothing.

In the value, `_` is a space, since a class holds none, and `\_` an underscore: `w-[calc(100%_-_2rem)]` gives `calc(100% - 2rem)`. Inside `calc()`, `min()`, `max()`, `clamp()`, and the other math functions, `frisket` puts a space on each side of a `+` or `-` between two values, as Tailwind CSS does, since CSS requires one: `w-[calc(100%-2rem)]` gives `calc(100% - 2rem)` too. A sign, as in `calc(1px*-2)`, a name, as in `var(--gap-x)`, and a value outside a math function, as `url(a-b.png)`, are left as written. Check the value is one your property takes, as a length; `frisket` checks only that it stays inside its declaration.

### `layers`

Your cascade layers, in order. Your CSS starts with them, such as `@layer theme,components;`, after any leading `/*!` comment, so the order holds whichever stylesheet a page loads first. A rule's `layer` must be one of them.

### `variants`

Each variant's CSS by name, with `$s` for the selector and `$b` for the body, such as `{ md: "@media (width>=48rem){$s{$b}}" }`. Text before `$s`, such as `:is(:where(.group):hover $s)`, wraps each selector of a list on its own. A name that is empty, or holds a colon or a space, fails.

Variants stack, outermost first, as Tailwind CSS v4 reads them: `md:hover:flex` writes `@media (width>=48rem){.md\:hover\:flex:hover{display:flex}}`. Each variant's template is applied in turn to what the one before it wrote, so a media query of a later variant goes inside an earlier one's.

The same table gives a class composed in a project's stylesheet its variants, such as `md:btn-save`. When two presets give a variant different CSS, a class written under it fails, naming both, so give the same CSS as the other packages a project uses alongside yours.

### The order of the rules

Within a layer, a class without a variant sorts by its rule's `rank`, and one with a variant after every class without one, by the variant's place in `variants`, then by rank, as Tailwind orders them, so `md:mt-4` overrides `mt-4`. A class with stacked variants comes after every class with only the last-listed of its variants, and before the classes of the next variant in `variants`, so `md:hover:mt-4` overrides `md:mt-4` and `hover:mt-4`. Two classes of the same key sort by name, by code unit, so the CSS is the same on every machine.

`sort(candidate, rank)` returns the key in place of that one, lowest first, for a preset whose own order is kept elsewhere, as a stylesheet's [`keys`](#stylesheets-and-classes).

### `theme`

The values of the custom properties your rules read, by name, such as `{ "--brand": "#0af" }`. A written rule that reads one, such as `color:var(--brand)`, brings its value, and a value that reads another, such as `"--brand": "var(--blue)"`, brings that one too, in a `:root` rule in your first layer, in the order of `theme`; a value your rules never read in the project is not written.

### `stylesheets` and `classes`

`stylesheets(entry)` returns the stylesheets you ship whole for `entry`, the import being replaced, or without one, for the stylesheet `frisket build` writes: each `{ css, keys }`, or a promise of the list. `frisket` trims each to the classes found, and writes each of your rules once, into one with `keys`: the first that has a top-level `@layer` block of the rule's layer, or else the first with `keys`.

- **`keys`** gives, for a layer, the sort key of each node of the stylesheet's top-level `@layer` of that name, or `null` for a node a written rule never stops at. Each written rule goes before the first node with a larger key, so your rules fall among the stylesheet's own where your [order](#the-order-of-the-rules) puts them. A count that differs from the nodes fails, naming the layer. A layer it gives no keys for takes its rules at the end. The [theme values](#theme) your rules read go into the first stylesheet with `keys` that has a block of your first layer, or else the first: into that block's first `:root` rule, or a new `:root` at its end, or into a new `@layer` block of your first layer when the stylesheet has none. A value one of your stylesheets declares in a `:root` of your first layer is not written again.
- **A stylesheet without `keys`** is trimmed and takes none of your rules, as an add-on theme you ship beside the main one.

`classes` lists the classes of your stylesheets that a page must name to keep, plain and under each variant you compiled, such as `["card", "md:card"]`. A rule naming any other class always stays, since it is one a script or the browser sets, such as `.is-open`.

With `stylesheets`, your rules go only into stylesheets with keys, each into one; without it, `frisket` writes the theme values, then each layer's rules, then those of no layer.

### `css(found, entry)` (optional)

Your whole CSS for `found`, the classes you claimed, in place of what `frisket` writes from your rules and stylesheets, which then only claim. It is for a package whose output is not one rule per class, such as `@codenhub/icons`, which writes one rule for the icons that share their artwork. It may return a string or a promise of one, and fails beside `stylesheets`. None of your classes then composes: `@compose` fails, saying your preset writes the class from its own stylesheet. Return the same CSS for the same set, with no timestamps or random ids.

### `isCopy(text)` (optional)

Whether `text`, a project file's contents, is a copy of a file your package ships. Return `true`, or a promise of it, and `frisket` skips that file, since a copy of your full stylesheet names every class you have. It is asked about every file `frisket` reads, so compare the length or a leading banner before the whole text.

### `compose(name)` (optional)

The rules of `name` for a project that writes `@compose name`, as [Composing classes](composing.md) describes: written with `&` for the class, inside its `@layer`. Return `undefined` for a class you do not offer. Without `compose`, `frisket` composes each class of your rules from its rule, so `@compose mt-4` gives the composing class `margin-top:1rem` in your `mt` rule's layer. A class whose rule reads one of your `theme` values brings them along: the composing stylesheet gets a `:root` rule of them in your first layer, once, after its leading `@charset`, `@import`, and `@layer` statements, leaving out the values your `stylesheets` declare in a `:root` rule in that layer. With it, `compose` answers first, and a class it returns `undefined` for composes from its rule, as without it; a class `compose` gives brings no theme values. `name` never holds a variant: for `@compose md:badge-hot`, `frisket` asks for `badge-hot` and wraps it as your `variants` say.

### `describe(name)` and `suggest(prefix)` (optional)

`describe(name)` says what a class of yours does in a few words, such as `margin-top: 1rem`, which `frisket why .mt-4` prints under the line naming your preset. `suggest(prefix)` lists classes you write that start with `prefix`. After `@compose mt-44`, which no preset composes, `frisket` asks each preset for `mt-` and adds the closest, such as `no preset or stylesheet composes "mt-44"; did you mean "mt-4"?`. When your `suggest` returns the class itself because you write it but `compose` refuses it, the message names your preset instead. Your static classes and `classes` are suggested without it.

## A source from frisket 0.7

0.7 took a source with `isClass(word)` and `css(found, entry)` in place of rules. `presets` still reads one, so a package built for 0.7 keeps working, until 1.0, which reads presets only. Move to a preset by turning what `isClass` accepts into rules, or into `classes` for a stylesheet's own.

## Packaging a preset

Export the function from its own entry point, such as `@acme/badges/frisket`, so a project that never builds with `frisket` never loads it, and type it with `Preset` from `frisket`. Declare `frisket` as an optional peer dependency, with the range you tested against:

```json
{
  "exports": { "./frisket": "./dist/frisket.js" },
  "peerDependencies": { "frisket": "^0.8.0" },
  "peerDependenciesMeta": { "frisket": { "optional": true } }
}
```

As a peer, `frisket` is the copy the project installed, so your preset and the build share one set of helpers. Optional means a project that uses your stylesheets without `frisket` installs nothing extra. The preset contract and the helpers are experimental, so a minor release may change them, even after 1.0: cap the range at the next minor.

## The helpers

`frisket/preset` exports what a preset needs besides its rules: for its build scripts, its tests, and CSS it writes on its own. Each is listed in the [API reference](reference/preset.md) with its full signature.

- **`parse(css)`** reads CSS into a tree of `Node` objects, and **`serialize(nodes)`** writes it back byte for byte. **`format(nodes)`** writes one declaration per line and indents blocks, as [`frisket build --no-minify`](command.md#what-it-writes) does. Each node is a `comment`, `statement`, `declaration`, `rule`, `group` (`@media`, `@supports`, `@layer`, `@container`, `@scope`, `@starting-style`), or `at-rule` kept whole, such as `@keyframes`.
- **`purge(nodes, used)`** returns the tree without the rules that cannot match `used`, by the rules [Configuration](configuration.md#a-stylesheet-of-your-own-cssfile) lists for `css(file)`. `used` is a `ClassSet`: a `Set`, or any object with a `has(name)` method.
- **`canMatch(selector, used)`** tells whether one selector can match, and **`classesOf(nodes)`** collects every class name the selectors of a tree read.
- **`classSelector(name)`** writes a class's selector escaped, such as `.\32 xl\:flex` for `2xl:flex`.
- **`splitTop(text, separator)`** splits at each separator outside brackets, strings, and comments.
- **`findClasses(text, known)`** yields each class of `known` that `text` names, by the word rules `frisket` reads files with.
- **`writeCandidate(candidate, css, variants)`** writes a candidate such as `md:badge-hot` from the plain rules of its class and a variant table, for CSS a preset's `css()` writes on its own. It throws a `RangeError` for a variant the table lacks, a selector that does not name the class, or an at-rule with no rules inside, such as `@keyframes`.

## Next

[Troubleshooting](troubleshooting.md) collects what goes wrong in a build, from the project's side, with each fix.
