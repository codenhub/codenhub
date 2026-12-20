---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: How CodenHub's packages are named and titled under the Coden brand.
---

# Package naming

This document governs the words that name and describe a package in its README, `package.json`, and the sites. The structure of a README, a manifest, and its metadata is in `docs/specs/packages-readme.md`, `docs/specs/packages-lifecycle.md`, and `docs/specs/packages-metadata.md`.

## CodenHub in package titles

CodenHub is the project: the repository, the `@codenhub/*` npm scope, and `codenhub.dev`. It is never a title prefix: a title reads "Coden [X]" or a neutral name, because a title says who authored the content, while CodenHub says where the package lives.

## The branding test

> "Coden [X]" only when Coden originated the core content or IP. Curated, aggregated, or largely third-party-sourced content gets a neutral, descriptive name, however much integration work went into packaging it.

Authorship earns the brand; integration effort does not.

- `icons` fails: its toolkit is original, but Coden designed none of the icons it ships.
- `skills` passes: most of its third-party sources are modified by Coden, with attribution and licensing intact, so Coden's authorship over what ships is real.

A package that mixes both is judged by what it is primarily recognized for shipping. The test changes no attribution or licensing obligation.

## Naming the neutral cases

A neutral title takes one descriptor from a shared vocabulary, kept stable once chosen, so the sites repeat a recognizable set of words:

- **system**: a cohesive set of primitives used the same way across projects, such as a design token system.
- **toolkit** / **kit**: pulls existing things together for easy use without imposing one way to use them; aggregators land here.
- **registry**: a catalog or lookup over curated content.
- **collection**: a curated set with little behavior beyond curation.

A neutral title never uses a word that implies origination, such as "original", "native", or "by Coden", because that reintroduces the false authorship the test prevents.

A title must read as a name when said aloud, not as an ordinary phrase: "Styles" fails, since "the update to styles" could be about any CSS. To clear that, fuse the singular package name with its descriptor into one PascalCase word: `Style` + `Kit` → `StyleKit`. Singularize before fusing, so `StylesKit` never comes up. The fuse is strongly recommended, not required: skip it when the name already reads as one, as `Kbd` does, since `KbdKit` adds length without distinctiveness. A good name found later that does not fuse is not a violation.

## Title presentation

A package's display name is its `package.json` `codenhub.label`, which the docs site's navigation and page titles and `codenhub.dev`'s package list use. Its description follows the shape:

```text
<Name>, <one-line functional description using the naming vocabulary>.
```

`codenhub.description` MAY fold the name in, as in "IconKit, a kit for combining icon families and dropping icons into any app."

The README's first heading stays the published npm name, as `docs/specs/packages-readme.md` requires, so a display name and an npm name may differ; the display name MAY appear in the README's prose. Whether published npm names and folders are renamed to match their display names is undecided; until then each keeps its current name.

The sites do not set branded and neutral packages apart beyond their words. Either kind MAY carry the Coden agency mark, since CodenHub is a Coden project, or a dedicated logo of its own, which lives with the package and does not make it branded: the test governs words, not artwork.

## Classifications

Every package except the plugins below is neutral, with a fused name, unless noted here:

- `skills` is branded: `Coden Skills`.
- `i18n` stays plain and lowercase: a numeronym already reads as a name, and convention keeps it lowercase.
- `kbd` stays plain as `Kbd`: not a dictionary word.
- `toaster` stays plain as `Toaster`: a singular concrete noun that reads as a name.
- `hadar` and `frisket` are unscoped and keep names of their own.
- `jwt`, `oidc`, and `webauthn` fuse an acronym, keeping the standard's casing, as in `WebAuthnKit`.

The Vite plugins follow their host's `vite-plugin-*` naming, which takes precedence over the vocabulary, with labels such as `Vite Add Loader`.

## New packages

1. Apply the branding test.
2. If branded, title it "Coden [Name]".
3. If neutral, keep the package name when it already reads as a name; otherwise fuse its singular with one descriptor.
4. Set `codenhub.label` to the result, and note it under [Classifications](#classifications) only when it departs from the pattern.
