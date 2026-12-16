---
status: APPROVED
last_updated: 2026-12-16
scope: The CSS that `@codenhub/styles` and `@codenhub/icons` write, wherever both can sit on one page, and what each gives `frisket`, which builds it.
---

# CSS packages

## Purpose

A project uses `@codenhub/styles`, `@codenhub/icons`, or both, with or without Tailwind, and gets the same result, as [the roadmap](../roadmap.md#notes) records. Each package was designed alone, so "both on one page" is not settled anywhere: where an icon's rule stands against a component's or a utility's, which variants each takes, and which names each may use. This document settles it. It is what `@codenhub/icons` is brought to, and what each package's `frisket` source writes.

What each package draws, and how, stays in its own documentation: [the styles model](../../packages/styles/docs/internal/model.md) and [the icons registry](../../packages/icons/docs/internal/registry-architecture.md). This document holds only what the two must agree on.

## Where they disagree today

`@codenhub/icons` 0.5.0 is brought to this document: its rules sit in `utilities.icons` on every route, and it takes the ten variants on every route that reads a project's markup. One page still differs:

- **A component sizes an icon through its custom property.** An alert in `@codenhub/styles` sets `--ic-size: 1.25rem` for its icon instead of the icon's `width`, as `packages/styles/src/components/feedback.rules.css` explains, from when the icon's rules sat outside any layer and beat every layered one. That works only while the icons package keeps its default prefix, `ic`. Now that a component in `utilities` beats an icon rule in `utilities.icons`, the alert can set the `width` instead.

## Cascade layers

### One order, stated first

Both packages use Tailwind's four layers in Tailwind's order: `theme`, `base`, `components`, `utilities`. Every stylesheet either package ships, and the CSS each package's source writes for `frisket`, names the four in that order before it uses any other layer, with this statement or by first using them in that order:

```css
@layer theme, base, components, utilities;
```

A browser ranks layers in the order it first meets their names. An icons stylesheet loaded before the styles one, which opened with `@layer utilities` alone, would rank `utilities` lowest, below `theme`, `base`, and `components`, and every utility would lose to every component. Naming the four first makes the order the same whichever stylesheet loads first. A source states it; Lightning CSS drops the statement from a minified stylesheet whose blocks already meet the four in order, as `dist/index.css` in `@codenhub/styles` does, and the browser ranks the layers the same either way. [Cascade layers](../../packages/styles/docs/internal/model-cascade.md#cascade-layers) in `@codenhub/styles` records the same rule for its own entrypoints; it holds for both packages here.

### What each package writes where

`@codenhub/styles` keeps the layers its model records: `theme`, `base`, `components`, `utilities.families` for the class families, and `utilities` for every component and every utility the generator writes.

`@codenhub/icons` writes into a sublayer of its own, `utilities.icons`, for the reasons in [Why a sublayer of `utilities`](#why-a-sublayer-of-utilities):

| Layer                | `@codenhub/styles`                                                                    | `@codenhub/icons`                                                                               |
| -------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `theme`              | Tokens, colour schemes, the palette.                                                  | Nothing.                                                                                        |
| `base`               | The reset and the native element styles.                                              | Nothing.                                                                                        |
| `components`         | Intent floors and aesthetic token classes.                                            | Nothing.                                                                                        |
| `utilities.families` | The class families: intent, presentation, elevation, corner, and size.                | Nothing.                                                                                        |
| `utilities.icons`    | Nothing.                                                                              | The base rules for `<i>`, `<svg>`, and `.ic`, the size axis, the motion classes, and each icon. |
| `utilities`          | Every component, and every utility, such as `hidden` and `mt-4`.                      | Nothing.                                                                                        |
| _unlayered_          | Forced-colours overrides, closed dialog and popover rules, solo classes, `@property`. | The motion keyframes.                                                                           |

The two sublayers of `utilities` are stated in one order, families first, after the four layers, by every stylesheet `@codenhub/icons` ships and by its `frisket` source:

```css
@layer utilities.families, utilities.icons;
```

A family class and an icon class rarely set the same property on one element, so the order between them is stated for the same reason as the four layers: so that it does not depend on which stylesheet loads first.

A stylesheet of `@codenhub/styles` alone does not state it, and the order holds either way: it names `utilities.families` before it could meet `utilities.icons`, so an icons stylesheet loaded after it adds `utilities.icons` after the families, and one loaded before it states the order itself. Stated in every styles stylesheet, it would change their bytes in a release and no page's cascade.

The statement of the four layers both packages share names no sublayer. A sublayer it named would be placed before any a source states, so a third package writing into `utilities.acme` could not put its sublayer before ours. Each package that writes into a sublayer states that sublayer's place itself.

An icon's reduced-motion rules keep their `!important`. An important declaration beats every normal one, in any layer, so moving them into the layer changes nothing for a reader who asked for reduced motion.

### Why a sublayer of `utilities`

A layer's own rules beat the rules of every layer nested in it. So with icons in `utilities.icons`:

- `md:hidden` and `size-6` on an icon win, since they are written straight into `utilities`.
- A styles component that sizes the icons inside it wins, and can set their `width` rather than `--ic-size`.
- A project's own unlayered CSS wins, as it does over every layered rule.

It is a sublayer of `utilities`, not `components`, because of Tailwind. Variants and `@apply` reach only utilities, so the icons plugin registers icon classes as utilities. A body wrapped in `@layer icons` inside a utility lands in `utilities.icons`, the way the families land in `utilities.families`. No utility can put a rule in `components`.

The move shipped in `@codenhub/icons` 0.5.0, with the variants, so the package changed once. It is breaking: a project's own unlayered CSS that styles an icon with lower specificity than the icon's rule, such as `nav i { width: 2rem }`, starts winning where it lost, and those icons change size.

Rejected:

- **Leaving icons unlayered.** `hidden`, `size-6`, and a component's sizing keep losing to the icon's base rule, and `@codenhub/styles` keeps setting `--ic-size` where it means a size.
- **`utilities` itself, beside the styles components.** The icon's base rule, `i[class^="ic-"]` at specificity 0-1-1, still beats `.hidden` at 0-1-0, so `md:hidden` still fails, and ordering icon rules among styles' rules would need sort keys across the two packages.

## Variants

Both packages take one list, the one `@codenhub/styles` ships on every route: `sm`, `md`, `lg`, `xl`, `2xl`, `hover`, `focus`, `focus-visible`, `active`, `dark`, `disabled`, `group-hover`, `focus-within`, and `motion-reduce`, one at a time. The last four joined on 2026-12-06, with the final utility list of `@codenhub/styles`, in one breaking release of each package and of `frisket`, so the list grows once rather than a variant at a time. `md:ic-lg` and `hover:ic-anim-spin` then work on every route, as `md:flex` does, so the size classes become utilities the icons plugin registers too. `md:hover:ic-anim-spin` does not, as `md:hover:underline` does not. [Generator → Variants](../../packages/styles/docs/internal/generator.md#variants) records why the list is closed and why variants do not stack. Its reasons do not depend on which package's class a variant wraps.

Each variant means the same in both packages. The breakpoints are Tailwind's, and `dark` matches what `@codenhub/styles` matches: `.dark` on the root, `.theme-dark` and `[data-theme="dark"]` on an ancestor, and the dark OS preference outside a `.theme-light` or `[data-theme="light"]` subtree. `motion-reduce` likewise matches the package's two motion levels: `data-motion="reduce"` or `data-motion="none"` on the root, and the reduced-motion OS preference unless the root has `data-motion="full"`. `group-hover` applies while an ancestor with the class `group` is hovered. `group` is a marker, as in Tailwind: neither package writes a rule for it, so a project's own `.group` gains none, and only its descendants' `group-hover:` classes read it. `@codenhub/style-system` holds the list and the selector or media query each variant writes, as [What a package gives `frisket`](#what-a-package-gives-frisket) says, and each package's source takes them from there. A package adds no variant of its own.

## Names

### Classes

`@codenhub/styles` owns unprefixed class names: its components, its families, such as `sm` and `primary`, and the Tailwind utility names its generator writes, such as `mt-4`. `@codenhub/icons` owns `ic` and every class that starts with `ic-`, or with the prefix a project chose instead. Neither package ships a class in the other's names:

- `@codenhub/styles` never adds a class named `ic` or starting with `ic-`, including through a Tailwind utility its generator writes.
- `@codenhub/icons` never ships an unprefixed class.

### Custom properties

Each package declares or reads custom properties only in its own namespaces:

- `@codenhub/styles`: `--ui-*`, `--intent-*`, `--palette-*`, `--color-*`, `--elevation-*`, `--text-*`, `--motion-*`, `--control-*`, `--radius-*`, `--layout-*`, `--border-width`, `--focus-ring`, `--focus-ring-width`, `--focus-ring-offset`, `--hover-step`, `--z-popover`, the public component variables [Model registry](../../packages/styles/docs/internal/model-registry.md#public-component-variables) lists, such as `--switch-width` and `--table-cell-padding`, which it reads with a default rather than declares, the Tailwind theme names its utilities read, such as `--spacing` and `--container-*`, the nine `--tw-*` properties `tw/theme.css` registers, and private names starting with `--_`.
- `@codenhub/icons`: `--ic-*`, or the chosen prefix's.

A package may set another package's public property where that property is documented as a knob for consumers, as an alert sets `--ic-size`. The setting package says so where it does it, and accepts that it reaches only the default prefix. A project that picks another icon prefix owns that choice, including a prefix that falls into a styles namespace, such as `ui`.

### The two size scales

`sm` and `lg` in `@codenhub/styles` resize the element they sit on, a button or a field, and scale its padding and corners. `ic-xs` to `ic-xl` set an icon's size in `rem`. They are separate scales with separate names, and neither package reads the other's.

An icon at its default size, `1em`, follows the font size of the element around it. So an icon inside a `.sm` button follows the button's text, with no class on the icon. A component that wants its icons at a size other than its text sets that size itself, as the alert does.

## What a package gives `frisket`

Each package exports a source, as [CSS build](./css-build.md#a-source) defines it: code that writes the CSS for the classes a project names. `frisket` reads the project's files, hands each source the words it found, and writes what the sources return; it knows neither package.

`@codenhub/style-system`, a private package, holds the primitives both default to so that they write the same way: the variants and what each writes, and the four-layer statement above. No package forces its own conventions on another: a convention two packages share is a default here, never one package's choice the other has to follow. Each package takes only the primitives its own job needs, and its consumers receive nothing else from `@codenhub/style-system`. What a package does with them, such as sorting a class under a variant, is that package's own code. `frisket`'s `writeCandidate` writes a class under one of those variants from its plain rules, given the table. Up to frisket 0.5, `frisket` held the variants and the statement itself, which weighed only these two packages; once `frisket` trims any project's CSS, a table whose `dark` reads `.theme-dark` and `[data-theme]` is this repository's model shipped to everyone. Rejected: **`@codenhub/site`**, which depends on both packages, so they would depend on it in turn, a cycle; and **`@codenhub/theme`**, a public runtime helper, whose installers would gain build exports they never use. `@codenhub/style-system` can grow to hold other primitives, such as the theme and motion attribute names, and what the CodenHub sites share, such as `@codenhub/style-system/site.css`, provided no package that uses it pulls in more than it takes. Each package writes its rules into its own layer, since it is the one that knows which of its rules stay outside any layer, as the icons' keyframes do. `@codenhub/icons` gives `writeCandidate` an icon class's plain rules, wraps what it writes in `@layer utilities.icons`, and states the sublayer order itself. `@codenhub/styles` merges the utilities into its layers by Tailwind's sort keys, and ships its own classes already compiled under each variant, since their selectors do not say which class a rule belongs to ([CSS build → A CSS file](./css-build.md#a-css-file)). Classes from two packages never share a layer, so `frisket` never orders one package's rule against another's: the layers do.
