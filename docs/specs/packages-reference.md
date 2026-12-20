---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: Generated API reference documentation for public workspace packages.
---

# Package reference spec

This document defines a generated API reference for public workspace packages: a per-package, per-entrypoint set of Markdown pages compiled from the package's TypeScript declarations and source TSDoc by `pnpm generate`, published by the documentation site alongside the hand-authored public docs. The `reference` generator (`packages/tools/src/generators/reference-generator.ts`) and the `reference` compliance check implement it.

## Why it is generated

A complete symbol catalogue is something consumers reach for, and keeping one current by hand is the drift `docs/specs/packages-documentation.md` avoids by discouraging mechanical files such as `methods.md`. Generated from declarations and regenerated in the same change as the code, the catalogue cannot drift, and the hand-authored docs stay free to explain concepts, tasks, and domain. It adds to the surfaces that spec requires and replaces none (see "Relationship to other documentation").

## Scope

This spec covers packages that ship TypeScript; the reference is compiled from emitted `.d.ts` declarations and their TSDoc. A package with no API a declaration file can describe, such as one that ships only stylesheets, is out of scope, and a CSS reference would be a separate document. Plain JavaScript packages typed with JSDoc are out of scope until one exists, and supporting them is a revision of this spec.

## Opting in

A package opts in through `codenhub.docs.reference` in its `package.json`, inside the `codenhub.docs` object `docs/specs/packages-documentation.md` defines:

```json
{
  "codenhub": {
    "label": "ErrorKit",
    "status": "active",
    "docs": {
      "reference": {
        "entrypoints": ["."],
        "prose": true
      }
    }
  }
}
```

`codenhub.docs.reference` is either:

- An **object**: the package opts in. Every field is OPTIONAL:
  - `entrypoints`: array of `package.json` `exports` subpath keys to document, such as `"."` or `"./registries/browser"`. Defaults to every `exports` subpath that resolves to a `types` target, expanding typed wildcard subpaths from matching source or declaration files, in nested directories too as `*` may contain `/`; exact export keys take precedence over patterns, including `null` exclusions. A listed wildcard key expands the same way, its pages taking the key's place in the list; an exact key a pattern also matches is documented only where it is itself listed. A key not in `exports` is invalid, and so is an explicitly empty array; omit the field to document every entrypoint.
  - `prose`: boolean, default `true`. When `false`, pages carry the signature manifest only (see "Page content"), the low-risk subset for a package whose TSDoc quality is unknown.
  - `pages`: object keyed by a documented `exports` subpath key, shaping that entrypoint's pages. A key that is not a documented entrypoint is invalid. Each value's fields are OPTIONAL:
    - `label`: non-empty string, the entrypoint page's `title` and H1, in place of the defaults in "Frontmatter" and "Page content".
    - `split`: object that moves part of the entrypoint's symbols onto pages of their own (see "Split pages"). Each key is a page name: one kebab-case segment, not `index`. Each value has:
      - `source`: REQUIRED non-empty array of globs, relative to the package directory, such as `"src/composition/**"`.
      - `label`: OPTIONAL non-empty string, the split page's `title` and H1. Defaults to the page name.
- **Absent**: the package has no generated reference.

A malformed value is invalid, as a malformed `codenhub.docs` is. Only `private: false` packages, or private packages that opt in to `docs/specs/packages-documentation.md`, may declare it.

Unknown keys in the reference object, each `pages` value, and each `split` value are invalid and produce a `reference/entrypoint` finding naming the key and its path. Rejected: ignoring unknown keys, which makes a typo such as `labe` silently do nothing.

There is no `exclude` field. Rejected: reserving it, validated but ignored, which would publish every symbol a package meant to exclude; a surface exported for tooling reasons is better not exported, and the field returns with its implementation when a real case needs it.

The reference stays opt-in, package by package: opting in costs one object, and a package gets its reference generated and kept current with no further work. Rejected: a `prose: false` catalogue for every package that has not opted in, and the full reference by default with `codenhub.docs.reference: false` as the opt-out, which need an opt-out value no package uses, a wider check predicate, and every package's TSDoc held to the reference standard before it chose to be. Revisit them only when opting in package by package becomes the cost.

## Structure

The reference lives under the package's public `docs/`, in its own area:

```text
docs/
  reference/
    index.md                 # the "." entrypoint, and the reference area's entry page
    registries/
      index.md               # the "./registries" entrypoint
      browser.md             # the "./registries/browser" entrypoint
      supabase.md            # the "./registries/supabase" entrypoint
```

- Each documented entrypoint maps to exactly one page, unless `pages` splits it. A leaf entrypoint becomes `<name>.md`; one that also has child entrypoints or split pages becomes a folder with an `index.md`. The `.` entrypoint is always `docs/reference/index.md`.
- Page and folder names are the `exports` subpath segments verbatim: `"./registries/browser"` is `reference/registries/browser.md`. Every documented segment MUST already be kebab-case, as `docs/specs/packages-documentation.md` requires of file names; the generator never normalizes one, since rewriting `./fooBar` to `foo-bar` could collide with a real `./foo-bar`. A segment that is not kebab-case, or a page path that collides with another's, is a `reference/entrypoint` finding and stops generation for that package.
- `docs/reference/index.md` is an ordinary public document, not a `curated: true` router, placed first as the area's `index.md`. Sibling order comes from a generated `order` on each page.
- The generator owns all of `docs/reference/`. Once a package opts in, a hand-authored `docs/reference.md`, or any file under `docs/reference/` the generator did not produce, is invalid. A package that has not opted in may keep a hand-authored `docs/reference.md`. Rejected: prohibiting hand-authored references in every package, or converting them all at once, because adoption is each package's choice. `hub generate` writes but never deletes, so a page left by a removed or renamed entrypoint MUST be deleted in the same change, which `reference/unexpected-file` enforces.

### Split pages

The page count otherwise follows `exports`, not how much a package documents, so a large single-entrypoint package gets one unreadable page. `pages.<subpath>.split` lets one entrypoint span several pages without changing the public API:

```json
{
  "reference": {
    "pages": {
      ".": {
        "split": {
          "composition": { "source": ["src/composition/**"], "label": "Composition" },
          "interop": { "source": ["src/interop/**"], "label": "JSON Schema and Standard Schema" }
        }
      }
    }
  }
}
```

- A symbol goes to the first split page, in declaration order, whose `source` matches the file that declares it, not a file that re-exports it. A symbol no split page claims stays on the entrypoint's page, so a new export never needs a config change.
- A split page is `<page name>.md` beside the entrypoint's page: `docs/reference/composition.md` for `.`, and `docs/reference/registries/local.md` for `./registries`, which becomes a folder.
- A split page that receives no symbol, or whose path collides with another page's, is a `reference/entrypoint` finding and stops generation for that package.
- A split page has an entrypoint page's content (see "Page content"), built from its own symbols, with its own kind groups and **Internal types**.

Rejected:

- **One page per kind group:** kind is an implementation detail a reader cannot predict, it separates `array` from `ArrayOptions`, and one group's page stays huge.
- **One page per source directory:** makes the source layout a public URL, so moving a file breaks links.
- **An explicit symbol list per page:** puts every export name in `package.json` and needs an edit per export.
- **A TSDoc tag per symbol:** one edit per symbol, and a mistyped tag silently creates a page.
- **More `exports` subpaths:** changes the public API for a documentation layout.
- **One long page with a collapsed table of contents:** does nothing for a reader of the file on GitHub or in the installed package.

### Frontmatter

Generated pages use the closed frontmatter schema of `docs/specs/packages-documentation.md`, including `since`, which it allows only here:

- `title`: the sidebar label. For `.` it is the package name, such as `@codenhub/error`; for a subpath it is the subpath without its leading `.`, such as `/registries/browser`, so the two read as the import and what a consumer appends to it. A `pages` `label` replaces it, and a split page's `title` is its label. Rejected: titling the `.` page `/`, which mirrors no import and says nothing in search results.
- `description`: OPTIONAL, on the entrypoint's own page only: the entry module's `@packageDocumentation` summary, collapsed to one line; omitted when there is none.
- `since`: OPTIONAL, on the entrypoint's own page only, from a `@since` tag on that comment; an opaque label, not validated as semver.
- `order`: generator-assigned, following `entrypoints` when listed, otherwise `exports` order, each entrypoint followed by its split pages. Rejected: always `exports` order, which discards the order a package chose.
- `group`: `Reference` on `docs/reference/index.md` only, labelling the sidebar section.

String values are always quoted YAML strings. `description` and `since` are emitted whether or not `prose` is enabled.

### Generated-file notice

Every generated page begins, right after its frontmatter, with one HTML comment naming it generated and the command that rewrites it:

```markdown
<!-- Generated by `pnpm generate` from packages/error/src. Do not edit. -->
```

## Page content

A page's H1 is the entrypoint's full import specifier, such as `@codenhub/error/registries/browser`, so the page stands alone though its `title` is terse; a page with a `pages` `label`, as every split page has, uses the label instead. Rejected: prefixing the label with the specifier, which makes every split heading long while the site already names the package. A publishing site MAY render `description` and `since` as a deck after the H1, as `docs/specs/packages-documentation.md` allows. Below the H1, each public symbol reachable from the entrypoint is a section:

- Symbols are grouped by kind under H2 headings in this order: **Functions**, **Classes**, **Interfaces**, **Type aliases**, **Enumerations**, **Variables**, **Namespaces**, then **Internal types**. An empty group is omitted. An export of any other kind is a `reference/unsupported-export` finding, not an omission.
- Within a group, each symbol is an H3 named exactly as exported, ordered alphabetically by fixed English collation, for members and internal types too. Rejected: the default locale's collation, which varies by machine. A default export aliasing a named export on the same page shares its section, with "Also exported as `default`." in both modes. Rejected: repeating the section, which gives links two destinations. A default export without such an alias is named after its declaration, or `default` when anonymous, and `{@link default}`, split placement, and internal-type exclusion identify it by its `default` binding.
- Declarations merged under one name, such as an interface and a namespace, are one symbol with one H3, in the group of whichever declaration comes first in the order above, its signature block listing each declaration's header in source order.
- Each symbol section contains, in order:
  1. A fenced `ts` block with the declaration signature from the emitted `.d.ts`, emitted as written. An interface shows its whole declaration, without the lines that hold only a member's comment, since members have their own sections; a class and an enum show their header. Rejected: an interface's header alone, which leaves no line showing the type's shape. Rejected: a compact member list instead of member sections, which drops member anchors. Rejected: class bodies too, which repeat member signatures and need private members filtered. A type alias shows its whole declaration, comments included, and a union with commented members is laid out one member per line under its comment, so declaration emit's comment placement does not attach a comment to the wrong member. Rejected: dropping those comments, the only place a variant is described. Whitespace, literal contents, and comment line breaks are preserved; import-prefix cleanup touches only import-type nodes. Overloads are separate lines in source order; when they carry different TSDoc, each gets its own block followed by its own prose, and when they share one comment, `@param` and `@typeParam` come from every overload.
  2. When `prose` is `true`: the TSDoc summary and remarks as Markdown, then `@param`, `@typeParam`, `@returns`, `@throws`, `@defaultValue`, `@since`, `@example`, and `@see` under short bold labels. A single-entry tag renders as one `**Label** — text` line; `@param`, `@typeParam`, and a multi-entry `@throws` or `@see` render as a bulleted list. A `@throws {TypeError} When ...` leads with the type in code, since the type is what a caller catches. `@deprecated` comes first, as a blockquote of its whole body. Prose headings are shifted below their symbol or member heading, capped at H6, and a multiline Setext heading becomes one ATX line. Raw HTML and HTML-looking text, such as `Map<K, V>`, is escaped to render literally, while code and Markdown links stay unchanged. Rejected: passing HTML through, which Astro turns into elements that hide the text.
  3. For a class, interface, or enum: its public members, and a class's protected members with their `protected` modifier, each under a heading qualified by its owner, such as `ErrorFeedback › message` (a namespace member's owner is its dot-qualified name), with its own signature block and, when `prose` is `true`, its TSDoc rendered as in item 2. An overloaded member's overloads share one block, its `@param` and `@typeParam` from every overload and the rest from the first that carries TSDoc. A member inherited from another type in the package is, when `prose` is `true`, listed by name with a link to the declaring type's section for it, such as `#errorfeedback--origin`, or to the declaring type when the member has no section; when `prose` is `false` it is omitted, and the heritage clause in the signature leads to it. A member inherited from outside the documented surface is dropped. Index signatures go under `<Owner> index signature`, all in one block. Private and `#private` members stay hidden; protected ones are shown because subclassers need their contract.
     - Rejected: linking an inherited member to the declaring type alone, which makes the reader find it again.
     - Rejected: the bare member name as heading, whose collision suffixes, such as `#ok-2`, shift when an unrelated member is added. Rejected: a custom heading id, which needs id syntax in the published Markdown. Rejected: a dotted `ErrorFeedback.message`, whose slug drops the dot and collides with a type name. The spaced `›` slugs to `--`, which no symbol name produces.
     - Rejected: TypeDoc's `__index` name, which does not describe the member. Rejected: hiding protected members, which leaves subclass authors without a reference.
  4. For a namespace, or a symbol merged with one: each symbol the namespace declares, one heading level deeper, headed by its dot-qualified name, such as `StandardSchemaV1.Props`, with a top-level symbol's content. Headings stop at H6.
- **Internal types.** A type a documented declaration names but no entrypoint exports, directly or through another such type, is listed under **Internal types**, since a reader needs it to read the signature: an H3 with its name, its emitted declaration, its TSDoc summary when `prose` is `true`, and the source files that declare it. Names are read from the emitted `.d.ts`, so an alias TypeDoc resolves is still listed, and values named through `typeof`, such as `export type Config = typeof config`, are listed with their emitted declaration. Identical declarations in several files are one entry. A package that wants such a type importable exports it instead. Rejected: forcing the package to export the value, which widens its API for documentation.
- **Links.** `{@link Symbol}` in prose resolves to the fragment of the heading that documents the target, on whichever page documents it, a namespace member by its dot-qualified name. Fragments are GitHub/Astro slugs allocated over the page's whole H1–H6 sequence, collisions taking `-1`, `-2`, and so on. A target on another reference page of the package links by the relative path computed for that page pair. A target several entrypoints document links to the entrypoint the link is written under, else the first that documents it. A label that is a symbol name renders as inline code; a custom label such as `{@link Options | the options}` stays prose. A target outside the documented surface renders as inline code. Code, including literal `{@link ...}` text, stays unchanged. Generated names, headings, and labels escape Markdown syntax. The build makes no network requests and does not link into other packages' references.
- Re-exported symbols are documented on each entrypoint that exports them, signature and prose repeated, since these pages are read one at a time.

When `prose` is `true` and a symbol has no TSDoc, the page still lists its signature; the `undocumented-export` check reports the missing documentation.

The documentation site's presentation of reference pages, such as search entries for members, the H1 size, and wrapped signatures, is described in [`apps/docs/docs/internal/package-content.md`](../../apps/docs/docs/internal/package-content.md).

## Generation

A generator in `packages/tools/src/generators/`, run by `pnpm generate` (`hub generate`), reads each opted-in package's `exports` and `codenhub.docs.reference`, runs [TypeDoc](https://typedoc.org/) in JSON-emit mode with the package's own `tsconfig.json` (for a solution config, the referenced project that owns each entry source), transforms the result into a presentation-neutral model in `packages/tools/src/documentation/`, published as `@codenhub/tools/documentation`, and renders the pages; `hub generate` diffs and writes them. The documentation site consumes the same model, so the contract has one implementation.

Generation and the `reference` check MUST fail when an import reachable from a documented entrypoint cannot be resolved, naming the package and specifier and telling the reader to build dependencies first, as with `pnpm build <package>`. Unrelated files, such as tests that self-import the unbuilt package, are exempt. Validation stops at installed dependencies once their entry declarations resolve; their internals are the type gate's job. Rejected: skipping TypeScript errors, which turns an inferred signature into `any`. Rejected: resolving workspace dependencies from source, a larger change. Rejected: ignoring unresolved imports, which misrepresents the API.

TypeDoc is a `catalog:` dev dependency of `@codenhub/tools`, because modelling generics, overloads, inherited and merged members, and `{@link}` from the TypeScript AST is a large surface to keep correct; the rest of the repository imports the reference model, never TypeDoc's types.

`pnpm generate` MUST run in the same change as any edit to an opted-in package's public API or TSDoc, and the `hub generate --dry-run` gate in `docs/ci.md` covers the reference.

## Relationship to other documentation

- **`README.md` and `docs/index.md`** of an opted-in package MUST link `docs/reference/index.md`, which satisfies the README's reference-link requirement in `docs/specs/packages-readme.md`. The hand-authored docs MUST NOT shrink to a stub pointing at the reference.
- **Source TSDoc** stays the single source of per-symbol truth; the reference renders it.
- **`llms.txt`** stays hand-authored and MAY link the reference.
- **`llms-full.txt`** excludes the reference, which adds nothing an LLM cannot read from the `.d.ts` and would multiply the file's size.
- **The tarball** ships `docs/reference/` like any public `docs/`.

## Validation

`hub check` has a `reference` rule, registered in `packages/tools/src/checks/registry.ts`, for a package that declares `codenhub.docs.reference`. Any value other than an opt-in object is reported as `reference/entrypoint`. The rule reports:

- `reference/missing` (`error`): opted in, but `docs/reference/` is absent.
- `reference/drift` (`error`): a generated page differs from what the generator produces now.
- `reference/unexpected-file` (`error`): a file under `docs/reference/` the generator did not produce, of any extension, or a sibling `docs/reference.md`. Packages that have not opted in are unaffected.
- `reference/entrypoint` (`error`): a documented subpath is not kebab-case, a page path collides, a configured `entrypoints` key does not resolve, an expected entrypoint module is missing from analysis, `pages` is malformed or names an undocumented entrypoint, or a split page receives no symbol.
- `reference/unsupported-export` (`error`): an export whose declaration kind the page model does not cover.
- `reference/unresolved-type` (`error`): an emitted declaration names a type from this package that no page documents, as a symbol or under **Internal types**, such as a global from a hand-written `.d.ts`.
- `reference/empty-section` (`error`): a section would render nothing usable: a symbol, overload, or declared member with no signature, or a namespace with no members. Inherited members are exempt.
- `reference/missing-description` (`warning`): an entrypoint's page has no `description`, so the site's deck, previews, and search have nothing to say about it. Rejected: an error, since the field is optional. Rejected: no finding, since nothing else prompts an author.

Source TSDoc coverage is `undocumented-export/missing-jsdoc`'s, independent of opt-in and `prose` (`docs/specs/packages-documentation.md`). Link, frontmatter, single-H1, and tarball validation of generated pages is the `documentation` rule's, and the generator MUST emit pages that pass it.

## Exceptions

`docs/guidelines/documentation.md` defines exception requirements; `docs/specs/packages-exceptions.md` owns package-specific exceptions and compliance-check waivers. An exception to the `reference` check MUST declare a `Checks bypassed` bullet with the affected codes, per that register.
