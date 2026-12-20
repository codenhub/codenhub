---
status: APPROVED
last_updated: 2026-12-20
scope: repo-wide direction for the workspace's packages and deploy surfaces
---

# Roadmap

## Purpose

Durable direction for the workspace: what is being worked on now, what is intended, and what has been ruled out. Per-package release conditions and deferred work live in each package's `docs/internal/roadmap.md`; this file stays at the level of the whole repository.

## Current Focus

- **Per-package landing pages.** Each package's page at `codenhub.dev/packages/<slug>/` becomes the place a consumer goes for everything about it, closer to a commercial page than a docs page: it makes the case for why to reach for the package. The page already shows what the index derives from release tags (`docs/specs/packages-metadata.md`; bundle size in `docs/specs/packages-bundle-size.md`). Left:
  - **Index filters** beyond the name search and sort.
  - **Per-page metadata** for search and sharing beyond the title and description.
  - **Package-provided sections.** A package-owned directory, such as `site/`, beside `docs/` and `demo/`, holding sections its landing page renders, such as `@codenhub/validation` comparing itself with zod, valibot, and yup. Landing pages are composed of sections so these slot in without a redesign.
- **`apps/docs` polish.** UI/UX and code cleanup, and the navigation rework: a clearer scheme for what individual sidebar entries are named, per-symbol reference anchors, search weighting (the shared search lives in `@codenhub/site`), and the deck treatment (`description` / `since`) for hand-authored pages. Rejected: deeper sidebar nesting.
- **Generated API reference rollout.** The generator, the `reference` check, and the `codenhub.docs.reference` opt-in are in use across most published packages. Next: opt in packages with other shapes, such as `kbd`, to find where generated signatures and prose fall short. The reference stays opt-in; making it the default waits until opting in package by package becomes a cost.
- **Documentation versioning.** Keep docs for past package versions on `apps/docs`, behind a version selector; `apps/www` links to them rather than carrying its own. The site already builds each package's current docs from its newest stable release tag (`docs/ci.md`, "Publish-scoped content"), so versioning materializes more than one tag per package, and the version segment goes inside the package route that `docs/specs/packages-translations.md` leaves for it. `docs/specs/packages-docs-versions.md` owns the rules: which versions are kept, their URLs and redirects, and how archived content builds. No package archives anything yet. Next: a check that builds archived versions on a pull request touching `apps/docs` or `@codenhub/tools`, so a change that breaks one is caught before the merge rather than reported only as a build warning.

## Planned

- **Stop reading pre-migration package metadata**, as [package metadata](specs/packages-metadata.md#pre-migration-manifests) lists, once every package's newest release tag uses the current shape.
- **`CODEOWNERS`**, once more than one person reviews here.
- **Backfill package demos.** `apps/demo` aggregates `packages/*/demo/`, and only `icons`, `styles`, `theme`, and `toaster` have one; every other public package is missing from the deployed surface.
- **`@codenhub/crypto`.** Argon2id password hashing that gives the same bytes on Node.js, Bun, Deno, Workers and browsers, so Symbolon's database moves between Node.js and Workers in both directions without password resets. Released as experimental; what remains is the CPU time of one hash on a deployed Worker (`packages/crypto/docs/internal/measurement.md`), and moving Symbolon onto it. `packages/crypto/docs/internal/scope.md` holds its scope, invariants and decisions.
- **`@codenhub/webauthn`.** Server-side WebAuthn: the options for registering a passkey and signing in with one, and every check the specification requires on the browser's responses, on Web Crypto, for Symbolon's passkeys ([#1090](https://github.com/codenhub/codenhub/issues/1090)) and any other relying party. Scaffolded, with its scope, invariants and decisions approved in `packages/webauthn/docs/internal/scope.md`. Registration, sign-in and the software authenticator for tests are built, tested on Node.js and workerd, and checked against the specification's test vectors and `@simplewebauthn/server`; recorded responses from real authenticators come next.
- **`@codenhub/mail`.** Sending mail over SMTP on every runtime that opens TCP connections (Node.js, Bun, Deno, Workers), with the general name leaving room for receiving over IMAP later. It follows `@codenhub/crypto`, and its scope document comes first.
- **A data package (working name `query`).** A cache of server data keyed by the data itself, with queries, mutations, invalidation by key, refetching on focus, reconnect, and interval, infinite lists, server rendering, and persistence, so an app built on these packages needs no TanStack Query or SWR. It never depends on `hadar` and has nothing specific to it, and the two meet seamlessly through generic contracts. It is created because a data cache is useful without a router and a router without one, not to make the router smaller, and it ships only once its whole scope is built. Not started: its design session comes first, from `packages/query/docs/internal/scope.md`, which records why it exists, its scope, invariants, and open questions.
- **Bootstrap the unpublished packages.** `components` and `kbd` have never been published; each needs one manual `hub publish` from a maintainer's machine before its trusted publisher can be configured on npm.

## Later / Possible

- **Documentation MCP server.** Expose the published docs and the search index to coding agents over MCP. The same server could later serve `@codenhub/skills` for installing and updating without Node.js, but not for triggering them: a harness loads a skill when a task matches its description, while over MCP the agent has to choose to fetch it, and the skill's scripts still need a shell. Rejected: distributing the collection as a Claude plugin, because Anthropic's directory refuses scripts and other package files from organizations it has not verified.
- **New packages.** `@codenhub/a11y` (focus management, ARIA primitives, accessibility utilities); `@codenhub/ui` (high-level layout and composite primitives).
- **A Node.js floor at the oldest maintained LTS, for libraries that other libraries depend on.** `docs/specs/packages-lifecycle.md`, "Node.js support", sets every package's floor to a major line CI tests and rejects this one, weighing that it drops Node.js 22 before its end of life in April 2027 against the CI weight of testing it. That rejection does not weigh that a library's floor becomes the floor of every library that depends on it, so a package such as `@codenhub/validation` passes `>=24` on to packages outside this repository that would otherwise support 22. What `@codenhub/validation` names as its needs, `Object.hasOwn`, `URL.canParse` and `require()` of an ES module, are all in Node.js 22.12, and its tests pass on 22. Revisiting it means that alternative, a CI job on each such package's floor, and it lapses in April 2027 when 22 reaches its end of life.

## Not Planned

- **Changesets.** It brings its own versioning model, file format, and release-PR bot next to a `hub release` that already knows this workspace. `hub release --cut` raises the version and scaffolds the changelog entry; a `changelog` check makes skipping it impossible.
- **Publish-on-merge.** A merge is a decision to change `main`, not to release, and a version bump has to stay revertible until someone tags it (`docs/specs/packages-releases.md`).

## Notes

- **The CSS foundation without Tailwind.** `@codenhub/styles` and `@codenhub/icons` are compatible with Tailwind CSS and never depend on it: each package's source, run by `frisket build` or `frisket`'s Vite and PostCSS plugins, is the canonical route, and Tailwind is one adapter to it, as [Few dependencies](guidelines/code.md#few-dependencies) asks. [CSS build](specs/css-build.md), [CSS packages](specs/css-packages.md), and [`frisket`'s design](../packages/frisket/docs/internal/design.md) own the design. Two decisions recorded nowhere else:
  - **One build tool for both packages**, reversing `@codenhub/icons`' earlier rejection of one engine for both, which did not weigh that the `@codenhub/styles` generator had since built the variants, layer order, and providers it needs, nor the project that uses both packages and paid for two reads of its files and two configurations.
  - **`apps/docs` stays on Tailwind**, by the maintainer's decision of 2026-12-06, so the `@codenhub/styles/tw` adapter, a supported route, stays exercised by a first-party app; `apps/www` and `apps/demo` build through `frisket/vite`.
- **Delivery stays in Cloudflare.** The three sites build from Cloudflare dashboard state, started by deploy hooks ([CI](ci.md#deployments)), and no Cloudflare API token is kept here, so the repository carries the build and never a key. Revisit moving the builds into Actions once the sites have a Cloudflare account of their own.
- **Unlisted packages.** The plugins are internal, WIP, or evaluated separately, and have no package roadmap by intent.

## References

- `docs/ci.md` — pinned toolchain, pull-request workflow, deployments.
- `docs/specs/packages-lifecycle.md` — metadata, scripts, dependencies, versioning.
- `docs/specs/packages-releases.md` — cutting, publishing, and release readiness.
- `docs/specs/packages-reference.md` — generated API reference contract.
- `docs/specs/packages-demo.md` — package demo and aggregator contract.
- `docs/specs/roadmaps.md` — how this file is structured.
- `packages/site/docs/internal/architecture.md`, `apps/demo/docs/internal/architecture.md` — deploy-surface architecture.
