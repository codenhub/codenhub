---
status: APPROVED
last_updated: 2026-12-03
scope: repo-wide direction for the workspace's packages and deploy surfaces
---

# Roadmap

## Purpose

Durable direction for the workspace: what is being worked on now, what is intended, and what has been ruled out. Per-package release conditions and deferred work live in each package's `docs/internal/roadmap.md`; this file stays at the level of the whole repository.

## Current Focus

- **Per-package landing pages.** Each package's page at `codenhub.dev/packages/<slug>/` becomes the place a consumer goes for everything about it, closer to a commercial page than a docs page: it makes the case for why to reach for the package. The page already shows what the index derives from release tags (`docs/specs/packages-metadata.md`; bundle size in `docs/specs/packages-lifecycle.md`, "Bundle size"). Left:
  - **Index filters** beyond the name search and sort.
  - **Per-page metadata** for search and sharing beyond the title and description.
  - **Package-provided sections.** A package-owned directory, such as `site/`, beside `docs/` and `demo/`, holding sections its landing page renders, such as `@codenhub/validation` comparing itself with zod, valibot, and yup. Landing pages are composed of sections so these slot in without a redesign.
- **`apps/docs` polish.** UI/UX and code cleanup, and the navigation rework: a clearer scheme for what individual sidebar entries are named, per-symbol reference anchors, search weighting (the shared search lives in `@codenhub/app-shell`), and the deck treatment (`description` / `since`) for hand-authored pages. The Guides / Reference / Changelog tab strip has landed; deeper sidebar nesting was weighed and rejected.
- **Generated API reference rollout.** The generator, the `reference` check, and the `codenhub.docs.reference` opt-in are proven on `@codenhub/error`, `@codenhub/oidc`, `@codenhub/theme`, `@codenhub/toaster`, and `@codenhub/validation`. The check fails on a type it can't resolve and on an empty section. One known gap remains: TypeDoc drops a `@param` written on a method's first overload when only a later overload has that parameter. Next: opt in packages with different shapes (`kbd`, `router`) to find where generated signatures and prose fall short. The reference stays opt-in; making it the default waits until opting in package by package becomes a cost.
- **Documentation versioning.** Keep docs for past package versions on `apps/docs`, behind a version selector; `apps/www` links to them rather than carrying its own. The site already builds each package's current docs from its newest stable release tag (`docs/ci.md`, "Publish-scoped content"), so versioning materializes more than one tag per package, and the version segment goes inside the package route that `docs/specs/packages-translations.md` leaves for it. `docs/specs/packages-docs-versions.md` owns the rules: which versions are kept, their URLs and redirects, and how archived content builds. The `codenhub.docs.versions` field, its `docs-versions` check, archived versions in the snapshot, versioned routes, the selector, and the not-found page redirects have landed. No package archives anything yet: none has reached 1.0, and none lists a version. Next: a check that builds archived versions on a pull request touching `apps/docs` or `@codenhub/tools`, so a change that breaks one is caught before the merge rather than reported only as a build warning.

- **The CSS foundation without Tailwind.** `@codenhub/styles` and `@codenhub/icons` are compatible with Tailwind CSS and never depend on it: their own build route (`chs build`, `chi build`, and their Vite plugins) is the canonical route, fully supported, and Tailwind is one adapter to it, as [Few dependencies](guidelines/code.md#few-dependencies) asks. A project uses either package or both, with or without Tailwind, and gets the same result. The aim is a foundation from which any interface can be built without Tailwind, as a package with its own goals and non-goals, not a second Tailwind. What it still needs, in order:
  1. **One generator for both packages.** A project that uses both runs two commands or two Vite plugins today, each reading the same files under different rules: `viteStyles` reads the whole Vite root and follows `.gitignore`, while `viteIcons` reads the modules Vite loads plus a `content` list, so the same project configures each differently. The work splits into two private workspace packages ([A private workspace package](specs/packages-lifecycle.md#a-private-workspace-package)):
     - **`@codenhub/file-scanner`**, renamed from `@codenhub/scan` (landed): turning paths and globs into a project's files, the rules for which files are read (`.gitignore`, `node_modules`, build output, binaries) that `viteStyles` holds today, reading them as text, and watching them. Nothing in it is about CSS, so it may serve other tools later; `scan` named too little of what it does to say so.
     - **`gampi`**: finding classes in that text and writing one stylesheet from what each package contributes, under one list of variants and one layer order. Its first step landed: the CSS tree, the tree-shaker, the class finder, and the sort-key merge `@codenhub/styles` built, moved without changing its output. The variants and the layer order followed, as the specification in 2 settles them. How a package contributes its classes is settled in [CSS build](specs/css-build.md#a-source): each package exports a source, and its own commands and plugins go.

     Once both packages run on it, a public package, the generator made public or one beside it, holding one command and one Vite and PostCSS plugin for both, is decided from those two real consumers rather than designed ahead of them; its name was settled with the two above so that publishing it renames nothing. Both packages now run on it, and [CSS build](specs/css-build.md) is that design, approved: `gampi` made public as a build tool that knows neither package, with each package taking part through a source of its own, so a release of either never waits on `gampi`. This reverses the rejection of one engine for both packages in [`@codenhub/icons` → Build command](../packages/icons/docs/internal/cli.md#the-shared-scanner), which weighed the variants, layer order, and providers such an engine needs as a compiler built for two consumers. It did not weigh that the `@codenhub/styles` generator, shipped in 0.12.0, has since built the variants, layer order, and sort keys, nor the project that uses both packages and pays for two reads and two configurations. Both packages' sources landed on 2026-12-02, and `gampi/vite` on 2026-12-03: one Vite plugin for every source, the `@codenhub/styles` plugin's reading rules and live update generalized, and `gampi/postcss` after it, the same sources through PostCSS. `gampi` 0.1.0, its first public release, goes out first; `@codenhub/styles` 0.13.0 and `@codenhub/icons` 0.6.0 then remove their own commands and plugins in its favor, as [CSS build → Migration and versions](specs/css-build.md#migration-and-versions) orders them.

  2. **A specification the CSS packages share**, `docs/specs/css-packages.md`: the cascade layer each package writes into, the list of variants, class prefixes and reserved names, how the size scales relate (`ic-sm` beside `.sm`), and the custom property namespaces. It is what makes "either or both" safe, and what `@codenhub/icons` is brought to. Settled, and `@codenhub/icons` 0.5.0 is brought to it.
  3. **The parity and scope work in `@codenhub/styles`**: composing a class of one's own without Tailwind, and the final boundary of the utility list, as [its roadmap](../packages/styles/docs/internal/roadmap.md#planned) records.
  4. **First-party apps on the canonical route.** `apps/www` and `apps/demo` import `@codenhub/styles/native` whole and untrimmed, and `apps/docs` runs Tailwind, so no app here runs the route the packages call canonical. `apps/www` and `apps/demo` move to `gampi`.
  5. **`@codenhub/icons` brought up to it** once 1 and 2 land. Variants and a cascade layer without Tailwind landed in 0.5.0, writing through the generator; reading a project's files through `@codenhub/file-scanner`'s rules waits on the shared Vite plugin, as [its roadmap](../packages/icons/docs/internal/roadmap.md#planned) records.

## Planned

- **Stop reading pre-migration package metadata.** `parsePackageMetadata` still accepts identity inside `codenhub.docs`, only because release tags cut before `docs/specs/packages-metadata.md` carry it. Remove that support as soon as the newest release tag of every package declaring `codenhub.docs` uses the current shape; the spec's "Pre-migration manifests" section lists what to delete. The same section covers the package list's fallback for release tags with no `codenhub` metadata at all, which ends once every public package's newest stable tag declares a label and status.

- **Repository governance.** `SECURITY.md`, the issue forms, the label list, and the pull-request template have landed. `CODEOWNERS` pays off once more than one person reviews here.
- **Backfill package demos.** `apps/demo` aggregates `packages/*/demo/`, and only `icons`, `styles`, `theme`, and `toaster` have one; every other public package is missing from the deployed surface.
- **`@codenhub/crypto`.** Argon2id password hashing that gives the same bytes on Node.js, Bun, Deno, Workers and browsers, so Symbolon's database moves between Node.js and Workers in both directions without password resets. Implemented and experimental; what remains is the first release, the CPU time of one hash on a deployed Worker (`packages/crypto/docs/internal/measurement.md`), and moving Symbolon onto it. `packages/crypto/docs/internal/scope.md` holds its scope, invariants and decisions.
- **`@codenhub/mail`.** Sending mail over SMTP on every runtime that opens TCP connections (Node.js, Bun, Deno, Workers), with the general name leaving room for receiving over IMAP later. It follows `@codenhub/crypto`, and its scope document comes first.
- **Bootstrap the unpublished packages.** `components` and `kbd` have never been published; each needs one manual `hub publish` from a maintainer's machine before its trusted publisher can be configured on npm.

## Later / Possible

- **Documentation MCP server.** Expose the published docs and the search index to coding agents over MCP.
- **New packages.** `@codenhub/a11y` (focus management, ARIA primitives, accessibility utilities); `@codenhub/ui` (high-level layout and composite primitives).
- **A Node.js floor at the oldest maintained LTS, for libraries that other libraries depend on.** `docs/specs/packages-lifecycle.md`, "Node.js support", sets every package's floor to a major line CI tests and rejects this one, weighing that it drops Node.js 22 before its end of life in April 2027 against the CI weight of testing it. That rejection does not weigh that a library's floor becomes the floor of every library that depends on it, so a package such as `@codenhub/validation` passes `>=24` on to packages outside this repository that would otherwise support 22. What `@codenhub/validation` names as its needs, `Object.hasOwn`, `URL.canParse` and `require()` of an ES module, are all in Node.js 22.12, and its tests pass on 22. Revisiting it means that alternative, a CI job on each such package's floor, and it lapses in April 2027 when 22 reaches its end of life.

## Not Planned

- **Changesets.** It brings its own versioning model, file format, and release-PR bot next to a `hub release` that already knows this workspace. `hub release --cut` raises the version and scaffolds the changelog entry; a `changelog` check makes skipping it impossible.
- **Publish-on-merge.** A merge is a decision to change `main`, not to release, and a version bump has to stay revertible until someone tags it (`docs/specs/packages-lifecycle.md`).

## Notes

- **Delivery split.** All three deploy surfaces build from Cloudflare dashboard state — the `codenhub`, `codenhub-docs`, and `codenhub-demo` Workers Builds projects. The repository carries build configuration (`apps/*/wrangler.jsonc`) and a deploy-hook secret per project, which can only start a build: `deploy.yml` calls the hooks of the sites a push changes, read from the workspace dependency graph by `hub deploy:affected`, and `publish.yml` calls the main and documentation sites' hooks after a release (`docs/ci.md`, "Deployments" and "Credentials"). No Cloudflare API token is kept here; moving the builds into Actions with one is the option to revisit once the sites have a Cloudflare account of their own.
- **Release model.** A maintainer authorizes a release by pushing a `<package name>@<version>` tag; `.github/workflows/publish.yml` publishes through trusted publishing (OIDC, provenance), refusing a tag whose version disagrees with the manifest. The first release of a name is manual, because npm cannot configure a trusted publisher for a name that does not exist yet. `docs/specs/packages-lifecycle.md` and `docs/ci.md` own the rules.
- **Unlisted packages.** `router`, `store`, and the plugins are internal, WIP, or evaluated separately, and have no package roadmap by intent.

## References

- `docs/ci.md` — pinned toolchain, pull-request workflow, deployments.
- `docs/specs/packages-lifecycle.md` — metadata, scripts, publishing, versioning.
- `docs/specs/packages-reference.md` — generated API reference contract.
- `docs/specs/packages-demo.md` — package demo and aggregator contract.
- `docs/specs/roadmaps.md` — how this file is structured.
- `packages/app-shell/docs/internal/architecture.md`, `apps/demo/docs/internal/architecture.md` — deploy-surface architecture.
