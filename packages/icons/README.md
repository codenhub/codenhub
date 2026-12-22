# @codenhub/icons

Zero-runtime icon system for the web. Write `ic-lucide-heart` in your markup and the icon arrives as a CSS mask — no imports, no components, no icon library in your bundle. One class, no JavaScript sitting around just to draw a heart.

`@codenhub/icons` ships 15 generated core icon families totalling over 36,000 icons, each with the license notices its artwork requires, so a project can adopt icons without spending an afternoon auditing licenses by hand. Two opt-in brand families add logos: `simple-icons`, over 3,000 in one brand color each, such as GitHub and npm, and `logos`, over 2,000 in full color, such as Google and Slack. Brand marks stay subject to their owners' trademark guidelines.

## Installation

```sh
pnpm add @codenhub/icons
```

## Usage

Icons reach a project through CSS. With Tailwind CSS v4 it takes one line: every family except the brand families `simple-icons` and `logos` is resolvable, and Tailwind emits only the icons your markup used. To use a brand family, declare the plugin yourself with `families`, as in [Tailwind](docs/delivery/tailwind.md).

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

No Tailwind? A plain stylesheet per family needs no build step, the [`frisket`](docs/delivery/frisket.md) preset writes only the icons you used from Vite, PostCSS, or a command, and the [Vite plugin](docs/delivery/vite.md) inlines icons as SVG. [Delivery methods](docs/delivery/index.md) compares them, and all of them understand the same classes.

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

Size and color follow custom properties: set `--ic-size` and `--ic-color` on the icon or any ancestor. The `ic-xs`–`ic-xl` classes are shorthand that set `--ic-size` to a rem value; the default is `1em`. Icons paint in the text color, except brand icons, which arrive in their brand color until `--ic-color` says otherwise: `:root { --ic-color: currentColor; }` makes every icon monochrome.

## Documentation

- [Documentation overview](docs/index.md): what the package is, installation, and the shortest working setup.
- [Concepts](docs/concepts.md): families, finding icon names, name resolution, color, stroke width, size, and accessibility.
- [Delivery methods](docs/delivery/index.md): plain CSS, Tailwind CSS v4, the `frisket` preset, and inline SVG.
- [Frameworks](docs/frameworks/index.md): setup for Astro, Next.js, and SvelteKit.
- [JavaScript API](docs/javascript-api.md): the registry, renderers, and third-party set adapter.
- [Licensing](docs/licensing.md): attribution modes and what each build owes.
- [Troubleshooting](docs/troubleshooting.md): an icon that renders as nothing, as a solid square, or at the wrong width.
- [API reference](docs/reference/index.md): every export of the root, `/frisket`, `/play`, and `/vite` entry points, generated from the source.

## Requirements

| Requirement  | Details                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js      | 26 or newer, for the build-time plugins, the `frisket` preset, and helpers.                                                                             |
| CSS imports  | Consumer tooling must resolve package CSS imports.                                                                                                      |
| Browsers     | Must support CSS `mask-image`, which every method uses except inline SVG. Animated masks have been tested in Chromium; Firefox and Safari are untested. |
| Tailwind CSS | Version 4 or newer, and only for the `/tw` and `/tailwind` entry points.                                                                                |
| Optional     | `frisket` ^0.8.0 for the `/frisket` preset, `vite` >= 5.0.0 for the Vite plugin.                                                                        |

## Notes

- No default family, because nobody agrees on whether `close` is `x` or `times`: a bare `ic-heart` resolves only where you named a family for it, as [Names](docs/concepts.md#names) explains.
- Stroke width, as in `ic-lucide-heart/1.5`, needs a build step (Tailwind, `frisket`, or inline SVG); a plain family stylesheet renders its [authored width](docs/concepts.md#stroke-width).
- A [plain family stylesheet](docs/delivery/plain-css.md) holds the whole family, and all 17 together reach about 39 MB, so import only the families you use, or let Tailwind or `frisket` emit only your icons.
- An icon is a real element: there is no `::before`, `::after`, or form-control form, and the Vite plugin's `svg` mode rewrites only `<i>` tags. For a `background-image` icon, use `getIconMaskUrl` or `getIconCssProps` ([Markup](docs/concepts.md#markup)).
- `anim` (and names starting `anim-`), `on-hover`, `trigger`, and `xs`–`xl` are [reserved](docs/concepts.md#reserved-names) for the utility classes, so no family or icon may use them as names.
- Under reduced motion, Line MD masks show static artwork while inline SVG keeps animating; see [Animated families](docs/concepts.md#animated-families).

## License

This package is licensed under the [Apache-2.0](LICENSE) license.

Its bundled, generated icon artwork comes from third parties, under ISC, MIT, Apache-2.0, and CC0 terms. See [NOTICE](NOTICE) for the full list. Each family stylesheet opens with its own notice, and the build steps emit the notices of the families a build actually used, so a consumer carries no separate obligation for them; see the documentation for the `attribution` options that control it. The brand families `simple-icons` and `logos` owe no license notice, but their marks are trademarks of their owners: using one is subject to that owner's brand guidelines, which no build setting satisfies. A third-party set adopted through `adoptIconifySet` is not covered — a consumer remains responsible for its license terms and attribution material.
