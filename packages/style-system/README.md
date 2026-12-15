# @codenhub/style-system

The curated primitives the CodenHub packages default to, so they stay consistent without depending on each other. No package forces its own conventions on another: a convention two packages share is a default here. What a package does with a primitive is that package's own code.

This package is private and repository-local. It is not published, and a package that uses it takes only the primitives its own job needs, so its consumers install nothing from here and receive nothing else:

- `@codenhub/styles` declares it as a `workspace:*` development dependency. Its build scripts and tests read it, so the values reach its published CSS already compiled, and it lists it in `codenhub.bundled`, so its `frisket` source, `dist/frisket.js`, carries a copy of the variants and the layer statement it reads.
- `@codenhub/icons` declares it as a `workspace:*` development dependency, lists it in `codenhub.bundled`, and its build copies the primitives its own code reads into its output, as [A private workspace package](../../docs/specs/packages-lifecycle.md#a-private-workspace-package) describes.

A change here reaches consumers only through those packages' releases, so it passes the gate for each of them, `pnpm verify style-system styles icons`, and is named in their changelogs. It holds the system the CSS packages write in, which [CSS packages](../../docs/specs/css-packages.md) settles. The CodenHub sites use the same primitives, and what the sites share may live here too, provided no package pulls it in.

`@codenhub/style-system/site.css` is one such: the header, footer, menus, and page frame of the CodenHub sites and package demos, which each site imports itself. `@codenhub/site` holds the components and logic that go with it. `@codenhub/styles` and `@codenhub/icons` never import it, and a test fails if either does.

- **`LAYERS`** is Tailwind's four layers in their order: `theme`, `base`, `components`, `utilities`. **`LAYER_ORDER`** is the statement that fixes them, `@layer theme,base,components,utilities;`, whichever stylesheet loads first. It names no sublayer: a package that writes into one, such as `utilities.icons`, states where it goes.
- **`TOKENS`** is the custom properties the packages default to for type, layout, shape, motion, and stacking, such as `--radius-control` and `--motion-duration-fast`, in named groups. `@codenhub/styles` writes them into its own sources with `pnpm generate styles`, so its published CSS carries the values and nothing from here. Colour and everything else built on top stays each package's own.
- **`VARIANTS`** is the fourteen variants a class takes, in the order Tailwind writes one class under each, with the CSS each wraps a rule in. `dark` matches `.dark` on the root, `.theme-dark`, and `[data-theme=dark]`, and `motion-reduce` matches `[data-motion]`, which `@codenhub/theme` sets.

A package's own job stays in that package, however many use it. Sorting a class under a variant among the rest, for one, is `@codenhub/styles`' own, in `scripts/build-utilities.mjs` and `src/trim/generate.ts`.

`frisket` up to 0.5 wrote a class under a variant from a table of its own, and wrote the layer statement itself. From 0.6 it holds neither: a caller passes a table such as `VARIANTS` to `writeCandidate` as a third argument, and a source that needs the layer order writes `LAYER_ORDER` itself.

## Development

```sh
pnpm test style-system
pnpm typecheck style-system
```

The source runs as it is: `exports` names `src/index.ts`. The bundlers of `@codenhub/icons` and of `@codenhub/styles`' `frisket` source copy the primitives they read into those packages' output, and `@codenhub/styles`' build scripts and tests import them directly.
