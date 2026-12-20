---
status: APPROVED
last_updated: 2026-12-20
scope: Cutting, publishing, and judging the readiness of a release of a public workspace package.
---

# Package releases spec

This document defines how a public package's release is cut, authorized, and published, and the bar it meets first. [Package lifecycle](packages-lifecycle.md) owns versioning and what a package is; `docs/tooling.md`, "Release preflight" and "Publishing", describes the commands, and `CONTRIBUTING.md`, "Releasing", the sequence a maintainer follows.

## Cutting a release

`hub release --cut=<version|major|minor|patch>` raises the version, scaffolds the changelog entry, and writes `size.json`, then prints the steps that follow. It writes only; committing and tagging stay with a person, as [Who publishes](#who-publishes) requires.

## Publishing

Before publishing, run `pnpm hub release <package>`. It runs `pnpm verify` and reports the preconditions `docs/tooling.md`, "Release preflight", lists. It writes and publishes nothing.

### Who publishes

A version can be deprecated but never replaced, so a release is authorized by a person and performed by CI, and the two halves MUST stay separate.

- **A tag authorizes.** A maintainer pushes a tag named `<package name>@<version>`, such as `@codenhub/error@0.3.0`, or `frisket@0.2.0` for an unscoped package. The version MUST equal the manifest's at the tagged commit; `.github/workflows/publish.yml` publishes through `hub publish`, which refuses the run otherwise (`docs/ci.md`).
- **Never on merge.** A merge decides to change `main`, not to release, and a version bump must stay revertible until someone tags it.
- **Trusted publishing only.** CI MUST authenticate through npm trusted publishing, exchanging the workflow's OIDC token for a short-lived credential, which also attaches provenance. No long-lived npm token may exist in this repository or its Actions secrets.
- **The first release is manual.** A maintainer MAY run `hub publish <package>` against their own `npm login`, and MUST for a package's first release, since npm cannot configure a trusted publisher for a name that does not exist yet. Every later release goes through the workflow.
- **Every version on npm has its tag.** The tag is how the repository tells a released package from an unreleased one, and the documentation site publishes a package only from its latest tag. A manual publish therefore tags the commit first, and `hub publish` refuses to run without that tag.
- **Pre-releases publish under `next`.** A version with a SemVer suffix, such as `-beta.1`, MUST publish under the `next` dist-tag, so `npm install` without a version keeps resolving the stable release, and the documentation site keeps showing it (`docs/ci.md`, "Publish-scoped content").
- **No pnpm ranges reach npm.** The published manifest MUST NOT carry a `workspace:` or `catalog:` range, which npm cannot install.
- **Confirm after publishing.** Check the registry version, dist tags, and access status before announcing a release; package `status:npm` reports all three.
- **Only what consumers need.** A tarball MUST NOT include secrets, local paths, internal docs, test fixtures that are not useful to consumers, or build artifacts outside `files`, and SHOULD include only files consumers need.

### Bundle size

Every release records each JavaScript entrypoint's cost in `size.json`, as [Bundle size](packages-bundle-size.md) defines.

## Release readiness

A release meets rules spread across the lifecycle, metadata, README, documentation, translation, and changelog specs. This section lists them so "is this ready?" is answered from a list, not from memory; it defines no rule, each item names the document that owns its rule, and a rule changes there. The pull request that cuts a release goes through the list, and its description says which items do not apply and why.

### Every release

Checked by tools:

- `pnpm hub release <package>` passes: `pnpm verify`, including `hub check`, and the preconditions `docs/tooling.md`, "Release preflight", lists.
- No `hub check` warning remains that this release could fix, including the metadata warnings of [Package metadata](packages-lifecycle.md#package-metadata). A warning that has to stay is waived in `docs/specs/packages-exceptions.md`, with its reason.

Checked by review:

- **Record.** The version was cut with `hub release --cut`, so the changelog entry, when the package keeps a changelog, and `size.json` describe this release. The release change also removes what it made stale: the roadmap items it ships, and the status of documents it implements, from APPROVED to IMPLEMENTED.
- **Nothing stale.** The package's internal docs and roadmap no longer describe this release as upcoming, nor behavior the package no longer has, as "Source of truth" in `docs/guidelines/documentation.md` requires.

That is the whole bar for a patch release, which [Versioning](packages-lifecycle.md#versioning) lets ship a fix without waiting for anything else.

### A minor or major release

[Versioning](packages-lifecycle.md#versioning) makes every minor and major release an attempt at 1.0, so each meets the bar above and the one below, whatever its version.

Checked by review:

- **Manifest.** The `keywords` are terms someone would search for ([Package metadata](packages-lifecycle.md#package-metadata)). `engines.node` follows [Node.js support](packages-lifecycle.md#nodejs-support), so a browser-only package declares none.
- **Status.** `codenhub.status` is accurate (`docs/specs/packages-metadata.md`), and an experimental notice names what has not been proven yet (`docs/specs/packages-readme.md`), not a version by which it will change.
- **README.** It follows `docs/specs/packages-readme.md`, and its `Requirements` section states the Node.js floor when there is one.
- **Public surface.** Every export is meant for consumers, as "Public API discipline" in `docs/specs/packages-documentation.md` requires.
- **Public docs.** They are complete and read as a path, under "Completeness" and "Reading path" in `docs/specs/packages-documentation.md`, with the playful voice its "Tone" section asks for, or a reason to leave it out.
- **Translations.** They meet `docs/specs/packages-translations.md`: each one the package has is current, and a package people use is translated into every supported locale.
- **Scope.** Nothing known to need changing is left for a later version, and each roadmap item ships in this release or names what it waits on or the recorded decision that defers it.

### Leaving experimental

A package changes `codenhub.status` from `experimental` to `active` once what its experimental notice named has been proven. A 1.0 release is `active`: the major version promises a stable surface, and `experimental` says part of it is not. That release meets the bars above, and also:

- **Proven in use.** Each part the notice named has been used by a real consumer, such as an app in `apps/` or another package, and the pull request links where.
- **Notice removed.** The README's experimental notice goes in the same change as the status, which the `readme` rule enforces.
- **Translated.** Every supported locale, as `docs/specs/packages-translations.md` requires, which the `translation` rule enforces once the status is `active`.
- **Roadmap settled.** No roadmap item is still deferred for a reason that no longer holds.

### Promoting to 1.0

The 1.0.0 release meets the bars above, and also, as [Versioning](packages-lifecycle.md#versioning) requires:

- **Promotes a release in use.** The pull request names the release it promotes, the consumers that use it, and what their use found.
- **Unchanged surface.** Its diff from that release changes no behavior and no public API, only the version, the status, the release record the cut writes, and the documentation the bars above ask for.

Rejected: a list that restates each rule in short, which drifts from its specs, as "set `engines.node`" would lead a browser-only package to declare a floor. Rejected: a bar for 1.0 alone, which lets a 0.x minor skip it. Rejected: the full bar for a patch release, which holds a fix behind unrelated docs and translation work.
