# @codenhub/style-system

The cascade layers and the variants `@codenhub/styles` and `@codenhub/icons` share, and the order that places a class under a variant among the rest.

This package is private and repository-local. It is not published, and the two packages that use it reach it in different ways. `@codenhub/icons` declares it as a `workspace:*` dependency, lists it in `codenhub.bundled`, and inlines it into its own build, as [A private workspace package](../../docs/specs/packages-lifecycle.md#a-private-workspace-package) describes. `@codenhub/styles` uses it only in its build scripts and tests, so it is a `workspace:*` development dependency and none of it ships. A change here reaches consumers only through those packages' releases, so it passes the gate for each of them, `pnpm verify style-system styles icons`, and is named in their changelogs.

It holds the system the CSS packages write in, which [CSS packages](../../docs/specs/css-packages.md) settles, `@codenhub/site` builds on top of the packages that use it, with what the CodenHub sites add.

It also holds the stylesheet those sites share, `@codenhub/style-system/site.css`: the header, footer, menus, and page frame of the CodenHub sites and package demos. Each site imports it itself. `@codenhub/styles` and `@codenhub/icons` never import it, so nothing of it reaches their consumers, and a test fails if either does.

- **`LAYERS`** is Tailwind's four layers in their order: `theme`, `base`, `components`, `utilities`. **`LAYER_ORDER`** is the statement that fixes them, `@layer theme,base,components,utilities;`, whichever stylesheet loads first. It names no sublayer: a package that writes into one, such as `utilities.icons`, states where it goes.
- **`VARIANTS`** is the fourteen variants a class takes, in the order Tailwind writes one class under each, with the CSS each wraps a rule in. `dark` matches `.dark` on the root, `.theme-dark`, and `[data-theme=dark]`, and `motion-reduce` matches `[data-motion]`, which `@codenhub/theme` sets.
- **`splitVariant`** reads a candidate such as `md:flex` into its variant and its class, and **`sortKey`** places it within its layer from its class's rank, so every class under a variant sorts after every class without one.

`frisket` up to 0.5, the version the catalog installs today, writes a class under a variant from a table of its own, so `writeCandidate(candidate, css)` takes no table. From frisket 0.6 it holds none, and its caller passes one such as `VARIANTS` as a third argument.

## Development

```sh
pnpm test style-system
pnpm typecheck style-system
```

The source runs as it is: `exports` names `src/index.ts`. `@codenhub/icons`' bundler compiles it into that package's output, and `@codenhub/styles`' build scripts and tests import it directly.
