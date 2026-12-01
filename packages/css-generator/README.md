# @codenhub/css-generator

Finds the classes a project's files name and writes their CSS, for `@codenhub/styles` and `@codenhub/icons`.

This package is private and repository-local. It is not published: each package that uses it declares it as a `workspace:*` devDependency, lists it in `codenhub.bundled`, and inlines it into its own build, as [A private workspace package](../../docs/specs/packages-lifecycle.md#a-private-workspace-package) describes. A change here reaches consumers only through those packages' releases, so it passes the gate for each of them, `pnpm verify css-generator styles icons`, and is named in their changelogs. Reading files is `@codenhub/file-scanner`'s; this package starts from their text.

It is the first step of the generator the [repository roadmap](../../docs/roadmap.md#current-focus) plans for both CSS packages. Today it holds what `@codenhub/styles` built for its own generator and is not about that package's classes:

- **The stylesheet as a tree.** `parse`, `serialize`, and `format` read and write minified CSS with no nesting, as Lightning CSS writes it. `classSelector` writes a class's selector escaped as Lightning CSS writes it.
- **The tree-shaker.** `purge` keeps the rules whose selectors can match a set of used classes, and `canMatch` and `classesOf` read the classes a selector requires or names.
- **Finding classes.** `findClasses` reads text as words of the characters a class may hold, `:`, `.`, and `/` among them, and yields those in a set of known classes, with the second readings around a colon, a dot, or a slash that [Generator](../styles/docs/internal/generator.md#decimals-and-fractions) in `@codenhub/styles` records.
- **The layers and the variants.** `LAYERS` holds Tailwind's four layers in their order, `LAYER_ORDER` the statements that fix them and the two sublayers of `utilities` whichever stylesheet loads first, and `VARIANTS` the ten variants both CSS packages take, in the order Tailwind writes one class under each, with the CSS each wraps a rule in, as [CSS packages](../../docs/specs/css-packages.md#variants) settles. `splitVariant` reads a candidate such as `md:flex` into its variant and class, and `sortKey` places it within its layer from its class's rank.
- **Writing rules into a layer.** `writeRule` writes a rule plain or in a variant's template, and `insertByKey` merges written rules among a layer's own by sort key, as [Where a utility sits in the cascade](../styles/docs/internal/generator.md#where-a-utility-sits-in-the-cascade) records. `writeCandidate` writes a candidate such as `md:ic-lg` from its class's plain rules, for a class whose rules are more than one selector and body: a selector list, several rules, or a rule inside a reduced-motion `@media`, as an icon class's are.

The data stays with each package: which classes exist, their bodies, and their ranks, which `@codenhub/styles` reads from Tailwind at its build, failing when that Tailwind writes a variant otherwise than `VARIANTS` holds it. Each package writes its own classes' plain rules and wraps them in its own layer; this package gives it the variants, through `writeRule` or `writeCandidate`, and the layer statements, `LAYER_ORDER`, as [What a package gives the generator](../../docs/specs/css-packages.md#what-a-package-gives-the-generator) settles.

The syntax is erasable TypeScript only, because build scripts import the package as it is, such as `scripts/build-classes.mjs` in `@codenhub/styles`.

## Development

```sh
pnpm test css-generator
pnpm typecheck css-generator
```

The source runs as it is: `exports` names `src/index.ts`, and each package's bundler compiles it into that package's output.
