---
title: Writing a source
description: The Source interface, how frisket calls each member, how delivery works, and the CSS helpers a package's source writes its rules with.
order: 7
---

# Writing a source

This page is for a package author whose CSS should take part in a `frisket` build. A project that only uses sources can skip it.

Most packages need no source at all. If your package ships a plain stylesheet, a project trims it with `css("node_modules/your-package/dist/style.css")` or a copy of it, and you write nothing, which is the easiest source to maintain. A source is for rules a stylesheet cannot list ahead of time: `@codenhub/icons` builds an icon's rule from its SVG data, and a class such as `ic-heart/1.5` names a stroke width no stylesheet could enumerate. `@codenhub/styles` places each utility among its own rules in a fixed order, which needs data a stylesheet does not hold.

## The shape of a source

A source is a plain object. Your package exports a function that takes its options and returns one, as `icons({ families: [lucide] })` does, and the project lists the result in `presets`.

```js
// @acme/badges/frisket.js
import { classSelector } from "frisket/source";

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };

export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    isClass(word) {
      return word.startsWith("badge-") && Object.hasOwn(COLORS, word.slice(6));
    },
    css(found) {
      return [...found]
        .toSorted()
        .map((name) => `${classSelector(name)}{background:${COLORS[name.slice(6)]}}`)
        .join("");
    },
  };
}
```

A project with `<span class="badge-hot">` in a template and `@import "@acme/badges";` in its stylesheet now gets `.badge-hot{background:tomato}` there, and nothing for `new` or `sale`.

`name`, `delivery`, `isClass`, and `css` are required. `frisket` checks that each source has a string `name`, a `delivery` of one of the two shapes below, and functions `isClass` and `css`, and that `css` returns a string. Everything else is yours: `frisket` knows no option, class, or file of your package, and passes nothing to your function.

## Each member, and when it is called

### `name`

A string naming the source in messages, usually the package name. Every error your source throws reaches the user prefixed with it, as `@acme/badges: …`, so they know which of their sources failed.

### `delivery`

Where your CSS goes. It is one of two shapes, and the [Vite](vite.md) and [PostCSS](postcss.md) plugins implement both for every source:

- **`{ replaces: [...] }`**: your CSS takes the place of each import listed. In Vite, each import resolves to a file holding your CSS for it; under PostCSS, each `@import` becomes your rules. A package import is matched by its exact name, so list every entry point you want trimmed, as `["@acme/badges", "@acme/badges/dark"]`. An entry that names a file that exists, as `./src/x.css`, resolved from the working directory, is matched by the file an import reaches instead, which is how `css(file)` works.
- **`{ module, after }`**: your CSS is a stylesheet of its own, next to an import that stays. Vite serves it as the virtual module `module`, such as `virtual:badges.css`, and links it from every page; a name without `.css` gets it added, since Vite treats a module as CSS by its extension. PostCSS appends it to each stylesheet that imports `after`, such as `@acme/badges`, which the project still imports and which you keep shipping as your base rules.

`frisket build` writes either kind into its one output file, at the source's place in `presets`, before the stylesheets.

### `isClass(word)`

Whether `word` is one of your classes. It is called synchronously, once for each distinct word in the project, and the answer is remembered, so it may read your data the first time it is called and keep it.

A word arrives whole, variant included: `badge-hot`, `md:badge-hot`, `hover:badge-hot`, or `badge-hot/50`. Claim exactly the forms you write rules for. A word you do not claim, and no other source claims, is read again by its parts around each `:`, `.`, and `/`, as [Finding classes](finding-classes.md#words-and-their-parts) explains, so leaving `md:badge-hot` unclaimed still finds `badge-hot`.

Claim narrowly. A source that claims every word starting with `b` receives `button`, `body`, and `break`, and writes rules nobody asked for.

### `isCopy(text)` (optional)

Whether `text`, a project file's contents, is a copy of a file your package ships. Return `true`, or a promise of it, and `frisket` skips that file entirely. A copy of your full stylesheet names every class you have, so reading it, say from a `collectstatic` folder, would keep them all.

It is asked about every file `frisket` reads, before reading it for words, until one source says yes, so keep it cheap: compare the length or a leading banner before comparing the whole text.

### `css(found, entry)`

The CSS for `found`, the set of classes your source claimed in the project. It may return a string or a promise of one.

- For a `{ replaces }` source, the plugins call it once for each import in `replaces`, with that import as `entry`, so each entry point gets its own trimmed CSS. `frisket build` calls it without `entry`, and expects the CSS of everything the source writes into one stylesheet.
- For a `{ module, after }` source, it is called without `entry`.
- `found` may be empty. Return what an empty project needs, which may be your base rules, or `""`.

The Vite plugin calls it again only when the classes your source claimed change, so return the same CSS for the same set: no timestamps or random ids. Throw an `Error` with a message that says what to fix; `frisket` adds your `name` in front.

### `compose(name)` (optional)

The rules of `name`, one of your classes, for a project that writes `@compose name` in its stylesheet, as [Composing classes](composing.md) describes. Return a string or a promise of one, or `undefined` for a class you do not offer, and `frisket` asks the next source.

Write each rule of the class with `&` where the class is the subject, inside the `@layer` it belongs in if your rules use layers, and `frisket` puts the project's class in its place. For the badges above:

```js
compose(name) {
  return this.isClass(name) ? `&{background:${COLORS[name.slice(6)]}}` : undefined;
},
```

With `.hot-deal { @compose badge-hot; }` in a project's stylesheet, the project gets `.hot-deal{background:tomato}`. `frisket` replaces `&` in selectors only, and checks only that the answer is a string. Return every rule the class has, its states and media queries among them, and nothing of another class's: you know which rules are the class's own, which a selector alone does not say. `name` never holds a variant: for `@compose md:badge-hot`, `frisket` asks for `badge-hot` and wraps your rules as your [`variants`](#variants-optional) table says, as it does a composed class written under a variant.

It is called once for each class a stylesheet composes, each time the stylesheet is built. Leave it out, and a project's `@compose` of your classes fails, naming the class.

Each class is asked for alone, even when one rule composes several of yours, so give each class rules that name it alone. A rule that needs two of your classes on one element, as `.badge.hot`, reaches a project that composes both as `&.hot` for one and `.badge&` for the other, which an element with the composing class alone does not match. A [`css(file)`](composing.md#a-plain-stylesheet) stylesheet's classes are different: `frisket` reads the whole file, so the classes one rule composes from it compose together.

### `variants` (optional)

The variants a project's composed class takes, as `md:btn-save`: each variant's CSS by name, with `$s` for the selector and `$b` for the body, the table `writeCandidate` takes in [Layers and variants](#layers-and-variants). Give it when your classes take variants, so a class composed from them takes the same ones:

```js
variants: {
  md: "@media (width >= 48rem){$s{$b}}",
  hover: "$s:hover{$b}",
},
```

`frisket` writes a form only where a project's file names it, after the project's stylesheet, in the order of your table, so a later variant overrides an earlier one. That order is the properties' order as JavaScript enumerates them, which puts a name that is a whole number, as `2`, before every other: give such a variant a letter, as `x2`, to keep it in place. A name that is empty, or holds a colon or a space, fails, since no class can be written under it.

When two sources give a variant different CSS, a class written under it fails, naming both, so give the same CSS as the other packages a project uses alongside yours.

## Packaging a source

Export the function from its own entry point, such as `@acme/badges/frisket`, so a project that never builds with `frisket` never loads it. Then declare `frisket` as an optional peer dependency, with the range you tested against:

```json
{
  "exports": { "./frisket": "./dist/frisket.js" },
  "peerDependencies": { "frisket": "^0.8.0" },
  "peerDependenciesMeta": { "frisket": { "optional": true } }
}
```

As a peer, `frisket` is the copy the project installed, so your source and the build share one set of helpers. Optional means a project that uses your stylesheets without `frisket` installs nothing extra, and a package manager warns when the project's `frisket` falls outside your range. The source interface and the helpers are experimental, so a minor release may change them, even after 1.0: cap the range at the next minor.

## The helpers

`frisket/source` exports the pieces `frisket` uses itself, so a source writes rules the way every other source does, and the `Source` type. Each is listed in the [API reference](reference/source.md) with its full signature. A project's configuration never needs them, which is why they live apart from `frisket` itself.

### Reading and trimming CSS

- **`parse(css)`** reads CSS into a tree of `Node` objects, and **`serialize(nodes)`** writes it back byte for byte. **`format(nodes)`** writes one declaration per line and indents blocks inside at-rules, as [`frisket build --no-minify`](command.md#what-it-writes) does. The parser reads any stylesheet, minified or hand-written: each block is a rule, a grouping at-rule that holds rules (`@media`, `@supports`, `@layer`, `@container`, `@scope`, `@starting-style`), or an at-rule kept whole, such as `@keyframes`. A nested rule stays in its parent's body, where `purge` and `classesOf` read it on their own.
- **`purge(nodes, used)`** returns the tree without the rules that cannot match `used`, nested rules included, by the rules [Configuration](configuration.md#a-stylesheet-of-your-own-cssfile) lists for `css(file)`. `used` is a `ClassSet`: a `Set`, or any object with a `has(name)` method.
- **`canMatch(selector, used)`** tells whether one selector can match, and answers no for one that excludes what it requires, as `.btn:not(.btn)`, and **`classesOf(nodes)`** collects every class name the selectors of a tree read.
- **`classSelector(name)`** writes a class's selector escaped, as `.\32 xl\:flex` for `2xl:flex`. Build every selector from a class name with it, since a class may hold `:`, `.`, or `/`.
- **`splitTop(text, separator)`** splits at each separator outside brackets, strings, and comments, as a selector list at its commas.
- **`findClasses(text, known)`** yields each class of `known` that `text` names, by the word rules `frisket` reads files with. A build script can use it to find classes the same way outside a build.

### Layers and variants

`frisket` holds no layer order and no variant table: which layers a source writes into, and what `md:` or `dark:` means, are the source's to say. A source whose CSS may be the first to use its layers in a page states their order first, as `@layer theme,base,components,utilities;`, since a browser ranks layers in the order it first meets them, and names its sublayers too, as `@layer utilities.families,utilities.icons;`. Neither the command nor the plugins write a layer statement.

A variant is a name and the CSS it wraps a rule in, where `$s` is the selector and `$b` the body, as `{ hover: "@media (hover:hover){$s:hover{$b}}", md: "@media (min-width:48rem){$s{$b}}" }`. Text before `$s`, as in `:is(:where(.group):hover $s)`, wraps each selector of a list on its own when `writeCandidate` writes it. `@codenhub/styles` and `@codenhub/icons` share one table, so a variant means the same in both.

### Writing rules

- **`writeRule(selector, body, template?)`** writes `selector{body}`, or, with a variant's template, the rule wrapped in it.
- **`writeCandidate(candidate, css, variants)`** writes a candidate such as `md:badge-hot` from the plain rules of its class, `.badge-hot{…}`, and `variants`, the table above: the text before the first `:` names the variant. It renames the class in each selector and wraps each rule in the variant, keeping a rule inside a grouping at-rule, such as a reduced-motion `@media`, inside it. A plain candidate's rules come back unchanged. It throws a `RangeError` for a variant the table lacks, when a selector does not name the class, or for an at-rule with no rules inside, such as `@keyframes`, which no variant applies to: write those once, outside the candidate.
- **`insertByKey(children, keys, written)`** merges written rules, each a `KeyedRule` of `key` and `css`, among a layer's own rules by sort key, without changing `children`. `keys` holds one key per child, or `null` for a child whose place does not matter. It throws a `RangeError` when the counts differ.

With those, the badges source above gains variants in a few lines:

```js
// @acme/badges/frisket.js
import { classSelector, writeCandidate } from "frisket/source";

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };
const VARIANTS = { hover: "@media (hover:hover){$s:hover{$b}}", md: "@media (min-width:48rem){$s{$b}}" };

// The class a candidate names, or "" for a prefix that is no variant, such as `class:`.
function classOf(word) {
  const colon = word.indexOf(":");

  return colon === -1 ? word : Object.hasOwn(VARIANTS, word.slice(0, colon)) ? word.slice(colon + 1) : "";
}

export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    isClass(word) {
      const name = classOf(word);

      return name.startsWith("badge-") && Object.hasOwn(COLORS, name.slice(6));
    },
    css(found) {
      return [...found]
        .toSorted()
        .map((candidate) => {
          const name = classOf(candidate);

          return writeCandidate(candidate, `${classSelector(name)}{background:${COLORS[name.slice(6)]}}`, VARIANTS);
        })
        .join("");
    },
  };
}
```

`md:badge-hot` now writes `@media (min-width:48rem){.md\:badge-hot{background:tomato}}`. A real source also orders its rules so a variant's come after the plain ones, which `insertByKey` helps with.

## Next

[Troubleshooting](troubleshooting.md) collects what goes wrong in a build, from the project's side, with each fix.
