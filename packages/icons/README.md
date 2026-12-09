# @codenhub/icons

Zero-runtime icon system for the web. Write `ic-lucide-heart` in your markup and the icon arrives as a CSS mask — no imports, no components, no icon library in your bundle. One class, no JavaScript sitting around just to draw a heart.

`@codenhub/icons` ships 15 generated core icon families totalling over 36,000 icons, each with the license notices its artwork requires, so a project can adopt icons without spending an afternoon auditing licenses by hand. Two opt-in brand families add logos: `simple-icons`, over 3,000 in one brand color each, such as GitHub and npm, and `logos`, over 2,000 in full color, such as Google and Slack. Brand marks stay subject to their owners' trademark guidelines.

## Installation

```sh
pnpm add @codenhub/icons
```

## Usage

Icons reach a project through CSS. Pick the entry point that matches your pipeline; all of them understand the same classes.

### Tailwind CSS v4

One line. Every family except the brand families `simple-icons` and `logos` is resolvable, and Tailwind emits only the icons your markup used. To use a brand family, declare the plugin yourself with `families`, as in [Tailwind](docs/delivery/tailwind.md).

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

### Plain CSS, no build step

Import the base rules, then a stylesheet per family. Each family is complete, so nothing has to scan your markup — you trade file size for having zero build configuration.

```css
@import "@codenhub/icons";
@import "@codenhub/icons/lucide";
```

### Vite, PostCSS, or no bundler

The `/frisket` source lists the icons for [`frisket`](https://docs.codenhub.dev/frisket/), which reads your project's files and writes only the rules they use, from a Vite plugin, a PostCSS plugin, or a command for a site with no bundler. See [frisket](docs/delivery/frisket.md).

```sh
pnpm add -D frisket
```

```ts
// vite.config.ts
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ sources: [icons({ defaultPrefix: "lucide", families: [lucide] })] })],
});
```

```css
@import "@codenhub/icons";
```

### Inline SVG

The Vite plugin, `viteIcons({ mode: "svg", … })` from `@codenhub/icons/vite`, rewrites `<i class="ic-...">` tags into inline `<svg>` elements at build time, and serves any single icon as a module of its own. See [Inline SVG](docs/delivery/vite.md).

### The markup

An icon is an element carrying an icon class — an `<i>`, or `.ic` on any element you own.

```html
<!-- standalone -->
<i class="ic-lucide-heart" aria-hidden="true"></i>

<!-- icon beside a label: a real element inside the control -->
<button class="btn"><i class="ic-lucide-check" aria-hidden="true"></i>Submit</button>

<!-- .ic, for a component that renders its own tag (CSS masks only) -->
<span class="ic ic-lucide-search" aria-hidden="true"></span>

<!-- stroke width, for stroke-based families -->
<i class="ic-lucide-heart/1.5" aria-hidden="true"></i>

<!-- a size from the axis -->
<i class="ic-lucide-search ic-lg" aria-hidden="true"></i>

<i class="ic-lucide-loader-circle ic-anim-spin" aria-hidden="true"></i>
```

Size and color follow custom properties: set `--ic-size` and `--ic-color` on the icon or any ancestor. The `ic-xs`–`ic-xl` classes are shorthand that set `--ic-size` to a rem value; the default is `1em`. Icons paint in the text color, except brand icons, which arrive in their brand color until `--ic-color` says otherwise: `:root { --ic-color: currentColor; }` makes every icon monochrome. There is no `::before`, `::after`, or form-control form — for a `background-image` icon, resolve the `url()` with `getIconMaskUrl` / `getIconCssProps`.

## Documentation

- [Documentation overview](docs/index.md): what the package is, installation, and the shortest working setup.
- [Concepts](docs/concepts.md): families, finding icon names, name resolution, color, stroke width, size, and accessibility.
- [Delivery methods](docs/delivery/index.md): plain CSS, Tailwind CSS v4, the `frisket` source, and inline SVG.
- [Frameworks](docs/frameworks/index.md): setup for Astro, Next.js, and SvelteKit.
- [JavaScript API](docs/javascript-api.md): the registry, renderers, and third-party set adapter.
- [Licensing](docs/licensing.md): attribution modes and what each build owes.
- [Troubleshooting](docs/troubleshooting.md): an icon that renders as nothing, as a solid square, or at the wrong width.
- [API reference](docs/reference/index.md): every export of the root, `/frisket`, `/play`, and `/vite` entry points, generated from the source.

## Requirements

| Requirement  | Details                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js      | 26 or newer, for the build-time plugins, the `frisket` source, and helpers.                                                                             |
| CSS imports  | Consumer tooling must resolve package CSS imports.                                                                                                      |
| Browsers     | Must support CSS `mask-image`, which every method uses except inline SVG. Animated masks have been tested in Chromium; Firefox and Safari are untested. |
| Tailwind CSS | Version 4 or newer, and only for the `/tw` and `/tailwind` entry points.                                                                                |
| Optional     | `frisket` ^0.2.0, ^0.3.0, ^0.4.0, or ^0.5.0 for the `/frisket` source, `vite` >= 5.0.0 for the Vite plugin.                                             |

## Notes

- An icon is named `prefix:name`, written `ic-prefix-name` in a class, as in `ic-material-symbols-rounded-home`.
- The package names no default family, because nobody agrees on whether `close` is `x` or `times`. An unqualified `ic-heart` resolves only where you said what it means: through `defaultPrefix` in the `frisket` source and the Vite plugin, through `default:` in the Tailwind plugin, or, in the plugin-free path, through the last family stylesheet you imported that defines it. A family that has no icon by that name does not claim the bare selector, so an earlier family still answers to it, and the brand family stylesheets claim no bare names at all.
- Stroke width is a modifier on the icon class, `ic-lucide-heart/1.5`, and applies only to families drawn with strokes. It needs a build step: Tailwind, `frisket`, or inline SVG. A plugin-free stylesheet has no way to know which widths you want, so families there render at their authored width.
- An icon is an `<i>` (or `.ic` on any element, with CSS masks). There is no `::before`, `::after`, or form-control form: an icon beside a label is a real `<i>` in the control, and a `background-image` icon comes from `getIconMaskUrl` / `getIconCssProps`.
- `anim` is reserved for [motion utilities](docs/concepts.md#motion); icon names cannot be `anim` or start with `anim-`, and the exact names `on-hover` and `trigger` are reserved too.
- `xs`, `sm`, `md`, `lg`, and `xl` are reserved (`ic-xs`–`ic-xl` are the size axis): no family may use one as a prefix or ship an icon by that name.
- Size follows `--ic-size`, default `1em`. The `ic-xs`–`ic-xl` classes each set it to a rem value (`0.75`, `0.875`, `1`, `1.25`, `1.5`) and nothing else, so they compose with a stroke modifier. An inlined `<svg>` from the renderer or the Vite plugin carries a `1em` box of its own and honours `--ic-size` through the base rules.
- The `/lucide` and other family stylesheets are large by construction — a whole family, because nothing is narrowing it, and `dist/css` totals about 39 MB across all 17. Import only the families you use, or use Tailwind or `frisket`, which emit only what your markup asked for.
- The Vite plugin, with `mode: "svg"`, rewrites `<i class="ic-...">` tags into inline SVG and nothing else. A class on another element gets no icon in this mode; the plugin warns when it finds one.
- Animated artwork comes from `line-md` (1,222 icons) and `svg-spinners` (46 loading indicators). `ic-on-hover` shows static artwork at rest and plays it on hover with CSS alone. One-shot icons replay on every hover, rather than the first only, with the optional `@codenhub/icons/play` helper. Line MD masks stay static under reduced motion; inline SVG retains animation. See [Animated families](docs/concepts.md#animated-families) for setup and browser limits.
- Icon names are the upstream family's own: Material Symbols names keep their underscores, as in `ic-material-symbols-rounded-check_circle`.

## License

This package is licensed under the [Apache-2.0](LICENSE) license.

Its bundled, generated icon artwork comes from third parties, under ISC, MIT, Apache-2.0, and CC0 terms. See [NOTICE](NOTICE) for the full list. Each family stylesheet opens with its own notice, and the build steps emit the notices of the families a build actually used, so a consumer carries no separate obligation for them; see the documentation for the `attribution` options that control it. The brand families `simple-icons` and `logos` owe no license notice, but their marks are trademarks of their owners: using one is subject to that owner's brand guidelines, which no build setting satisfies. A third-party set adopted through `adoptIconifySet` is not covered — a consumer remains responsible for its license terms and attribution material.
