---
status: APPROVED
last_updated: 2026-11-25
scope: Public workspace packages.
---

# Package lifecycle spec

This document defines how packages are structured, built, tested, exported, and prepared for publishing.

## Compliance

Every `private: false` workspace package MUST follow this spec. A package's location within the workspace does not change these requirements.

`pnpm check` enforces the mechanically checkable parts of this spec, as defined by `docs/tooling.md`. A finding is waived only by a `Checks bypassed` bullet in `docs/specs/packages-exceptions.md`.

Private packages and apps MAY follow this spec when useful. They are not required to comply unless another document says so.

## Package metadata

Public package `package.json` files MUST include:

- `name`: published package name.
- `private`: `false`.
- `version`: package version.
- `type`: `module`.
- `files`: only publishable output and consumer documentation, normally `dist`, public `docs/`, `llms.txt`, and `llms-full.txt`.
- `main`: ESM entrypoint for compatibility with older tooling.
- `module`: ESM entrypoint.
- `types`: TypeScript declaration entrypoint.
- `exports`: explicit public exports.
- `scripts`: package lifecycle scripts.
- `publishConfig.access`: `public`.
- `codenhub.label` and `codenhub.status`: package identity as defined by `docs/specs/packages-metadata.md`, which also defines the optional presentation fields beside them.
- `codenhub.docs`: public documentation opt-in as defined by `docs/specs/packages-documentation.md`.

Public package metadata SHOULD include `description`, `license`, `repository`, `homepage`, and `keywords` when package publishing is ready:

- `homepage` is the package's page in the package list, `https://codenhub.dev/packages/<slug>/`, for a package that is `listed` (`docs/specs/packages-metadata.md`), and its directory on GitHub for one that is not. The npm page links it as the package's home, and the package list is where a reader finds the documentation, the demo, and the size; the GitHub directory only holds the source.
- `keywords` are the terms someone would type into npm search to find the package, such as `i18n`, `pluralization`, and `localization` for `@codenhub/i18n`. Without them, npm search falls back to the name and description, which is how a package nobody can find stays unused.

`hub check` warns when a published package leaves one of these out, and when `homepage` is not the URL above for its `listed` value and slug. Whether the keywords are terms someone would search for remains a review responsibility.

Public packages SHOULD also ship a `LICENSE` file at the package root, carrying the terms the `license` field names. The field states the terms; the file is what a consumer receives, and npm packs it whether or not `files` lists it. The repository root ships the same file for the repository itself.

## Node.js support

A public package that runs on Node.js, whether as a library, a CLI, or a build-time plugin, MUST declare `engines.node` as `>=<major>`, where `<major>` is a Node.js major line CI tests: the one pinned in `.nvmrc`, today 26, or, while the root `.node-floor` exists, the one it names, today 24. Its README `Requirements` section and public docs MUST state the same floor.

- **Floor tracks what CI tests.** CI runs the repository on the pinned version, and the `floor` job runs the packages that keep the `.node-floor` line on the version `.node-floor` names (`docs/ci.md`, "Jobs"), so those two majors are the only lines a floor can name and still be tested. A floor below them is a claim no run checks.
- **The floor job is a transition.** A package on the `.node-floor` line raises its floor to the pinned major in its next breaking release, unless the next item exempts it, and SHOULD do so at the earliest release that can carry the break. The floor CI tests is what the repository supports; the pinned major is what it recommends, and moving to it once a breaking release carries the change costs less than an old floor kept open, with its job and its issue, until someone remembers it. Rejected: keeping each package on the old line until a release needs an API it lacks, which keeps the floor job and its tracking issue indefinitely for consumers who can move to a supported LTS. Type checking uses the pinned line's `@types/node`, so it accepts an API the floor lacks; the `floor` job's runtime failure is what catches it. Once no package but an exempt one declares the old line, `.node-floor` and the job are deleted together, and the exempt packages move to the pinned major in that change, which makes their next release breaking.
- **A package whose main deliverable needs no Node.js keeps the lowest floor.** When most consumers install a package for something that runs without Node.js, such as `@codenhub/styles`, whose stylesheets a page links and whose `chs` command is one route among several, its floor turns away consumers who never run its Node.js part: Yarn 1, and npm or pnpm with `engine-strict`, refuse the whole install. Such a package SHOULD declare the lowest line CI tests, the one `.node-floor` names while it exists, and is exempt from raising it in its next breaking release; it moves to the pinned major last, in the change that deletes `.node-floor` and the `floor` job. Its Node.js code SHOULD also check the version itself where it runs, so a consumer the floor does not stop still gets a clear message. Rejected: declaring no `engines.node`, as a browser-only package does, which turns away no one but leaves a CLI's floor unstated where package managers read it, so a consumer learns it only from a failed run.
- **The major, not the patch.** The floor names the line, `>=24`, not the pinned patch, `>=24.14.1`. The patch is a toolchain choice, not something a package needs, so naming it would turn away consumers on earlier 24.x releases for no reason. The cost is that CI tests one patch of the line, not its first.
- **A higher floor needs a reason.** A package MAY declare a higher floor when it needs an API the pinned major lacks. It MUST name that API next to the floor in its README `Requirements`, so the next person can tell when the reason no longer applies.
- **No upper bound.** Packages declare no `<25`. CI does not test a newer major either, but blocking an install on one would only break a consumer whose code most likely works. The repository root keeps its upper bound, because the root bound guards the toolchain, not a consumer.
- **Browser-only packages declare nothing.** A package that runs only in a browser, worker, or edge runtime MUST NOT declare `engines.node`. Its unit tests run under Node.js, but that is test infrastructure, not a promise to consumers. A package that runs on Node.js as well as in browsers, such as `@codenhub/validation`, falls under the rule above.

`hub check` enforces the floor's range, its distance from `.nvmrc` and `.node-floor`, and the README and public docs that state it (`docs/tooling.md`, "Compliance checks"). Whether a package runs on Node.js, and the reason for a higher floor, remain review responsibilities.

Narrowing `engines` is a breaking change, so the pinned major moves deliberately. A change that moves `.nvmrc` to a new major MUST either raise every floor with it, which makes each affected package's next release breaking, or keep testing the old floor: write the old version to `.node-floor`, which the `floor` job reads, until those packages raise theirs.

`.nvmrc` pins 26, the Active LTS line, and `.node-floor` keeps 24, the previous one. Rejected: raising every floor when `.nvmrc` moved, because it makes a breaking release of every package for that reason alone, and drops Node.js 24, which is supported until April 2028, without a release that needs it. A floor job costs the same as the one the rejected alternative below weighs, but here it buys far more: it keeps a line that has well over a year of support left, where the alternative's job keeps one for the few months before its end of life. The packages on the `.node-floor` line raise their floors in their next breaking releases ([#553](https://github.com/codenhub/codenhub/issues/553)).

Rejected alternative: the oldest maintained Node.js LTS as the floor (22 until its end of life in April 2027), with a CI job that reads each package's `engines` and runs a changed package's unit tests on its floor. It would keep Node.js 22 consumers until that end of life. In exchange it adds a second runtime to the runs of every changed package, plus scoping logic to skip the others, and the job's work disappears when 22 reaches end of life. The packages' tests pass on 22, so the cost is not breakage, only CI weight for a short window.

## Required scripts

Public packages MUST define:

- `build`: produces publishable output.
- `typecheck`: runs TypeScript without emitting, as `tsc -b`. The package `tsconfig.json` MUST set `composite` and `noEmit`, which is what lets root tooling check several packages in one compiler process and skip the ones whose inputs have not changed. A package that needs a step of its own before the compiler MAY use a different script and is then checked on its own.
- `test`: runs unit and integration tests once, and nothing that needs a browser.
- `test:coverage`: runs those tests once and outputs a coverage report, as required by `docs/specs/tests.md`.
- `test:watch`: runs those tests in watch mode.
- `prepublishOnly`: runs at least `pnpm build && pnpm typecheck`.
- `status:npm`: checks published registry metadata, dist tags, and access status for the package.
- `status:pack`: checks publishable package contents with `npm pack --dry-run --ignore-scripts`. Ignoring scripts is required so the dry run does not trigger `prepublishOnly` and build the package a second time.

Packages with a browser suite MUST also define `test:browser`, and SHOULD define `test:browser:watch`, as required by `docs/specs/tests.md`. Those scripts run Playwright directly and MUST NOT install browsers; `hub test:browser` does that first, as defined by `docs/tooling.md`.

Packages MAY omit `test`, `test:coverage`, and `test:watch` only when they contain no executable code and the exception is documented.

Package scripts MUST invoke their own tool directly and MUST NOT chain a build step into `test`, `test:browser`, `test:browser:watch`, `test:coverage`, `test:watch`, `typecheck`, or `status:pack`. Root tooling runs the build first, as defined by `docs/tooling.md`; chaining it again would build twice. `prepublishOnly` is exempt because npm runs it outside that tooling and it MUST remain self-contained.

Root workspace scripts MUST keep supporting:

- `pnpm build`
- `pnpm check`
- `pnpm format:check`
- `pnpm format:fix`
- `pnpm generate`
- `pnpm lint:check`
- `pnpm lint:fix`
- `pnpm status:npm`
- `pnpm status:pack`
- `pnpm test`
- `pnpm test:browser`
- `pnpm test:coverage`
- `pnpm test:watch`
- `pnpm typecheck`

Each of those MUST also accept an optional target selecting a package, workspace directory, path, or glob.

## Build output

Packages MUST build into `dist` unless there is a documented reason to use another output directory.

TypeScript packages MUST emit declaration files for public exports.

Packages SHOULD publish source maps only when they are useful to consumers and do not expose private implementation details.

Generated output MUST NOT be treated as source of truth. Source, docs, and tests own behavior.

## Development workflow

`docs/specs/packages-development.md` defines the optional `playground`, `dev`, and `debug` workflow for package-local real-usage scenarios.

This workflow is not required for every package. Missing it is non-compliant only when the package directly suffers from not having it and adding it would immediately remove recurring development or debugging pain.

## Exports

Public packages MUST use explicit `exports`.

Every supported import path MUST be listed in `exports`. Default consumer usage MUST be introduced in the package README, and every import path MUST be covered by published package docs according to `docs/specs/packages-documentation.md`.

Packages MUST NOT rely on consumers importing private files from `dist` or `src`.

Subpath exports SHOULD be stable and intentional. Do not add subpaths for internal organization only.

CSS or asset exports MUST be listed explicitly when consumers import them directly.

## Dependencies

### Choosing the field

One question decides the field: **does a consumer who installs this package need the dependency?**

- `dependencies`: yes, and this package should bring it. Anything reachable from a published entry point belongs here.
- `peerDependencies`: yes, but the consumer must supply it, so that one copy is shared. Framework, bundler, and host-runtime integrations belong here.
- `devDependencies`: no. Build, test, lint, type, and local-only dependencies belong here, along with everything a playground, `dev`, or `debug` environment needs.

`hub check` decides the "reachable from a published entry point" part mechanically. It resolves each `exports`, `main`, `module`, and `bin` target back to its source file, follows the relative imports from there, and requires every external package it arrives at to be a `dependency` or a `peerDependency`. A file that no entry point reaches — a test helper living beside the source, for instance — is not published, whatever directory it sits in.

### Inlined dependencies

A package MAY inline a dependency into its own build output instead of asking every consumer to install it. That is how a package depends on a small library without passing that library's version to its consumers, and without their bundles carrying anything the package does not use. The package declares the library in `devDependencies` and lists its name in `codenhub.bundled` in `package.json`:

```json
{
  "devDependencies": { "@codenhub/validation": "catalog:" },
  "codenhub": { "bundled": ["@codenhub/validation"] }
}
```

`codenhub.bundled` is an array of package names, and every name MUST be a `devDependencies` entry. A listed name is exempt from the rule above that published code imports only `dependencies` and `peerDependencies`, because a consumer receives the library's code inside the package. The list is a promise about the build, so it comes with three requirements:

- The build MUST inline both the library's JavaScript and its types. Neither the built JavaScript nor the built declarations may name it, or a consumer's install is missing it. `hub check` reads the built output when `dist/` exists and reports a listed name that is still there.
- A listed name MUST be imported by the package's source. A name nothing imports is a stale entry.
- A library that is loaded lazily, or that must stay a single copy across the consumer's tree because it holds global state or identity, such as a framework, is a `dependency` or a `peerDependency`, not an inlined one.

Three cases the check cannot settle, which reviewers MUST watch for:

- **Type-only imports.** The check ignores them for the runtime question, because a build erases them. It cannot see the other half: an erased import still reaches a consumer when the emitted `.d.ts` refers to the package. If a published type names a package, that package is a `dependency` or a `peerDependency` even though no JavaScript imports it. A package listed in `codenhub.bundled` is the exception, and its declarations are checked as described above.
- **Dependencies selected by configuration.** A tool named by an option rather than by an import — a test environment, a coverage provider — is invisible to import analysis. The check treats a name appearing anywhere in the package as used and never reports it, which is the safe direction.
- **Dynamic and computed specifiers.** A specifier assembled from a variable names no package the check can read. Declare whatever such code loads.

#### A private workspace package

Code that two or more public packages share, and that no consumer imports by name, SHOULD be a private workspace package that each of them inlines, rather than a public package. Each public package declares it in `devDependencies` as `workspace:*`, as [Ranges](#ranges) asks of a private dependency, and lists it in `codenhub.bundled`. Such code is not a published contract: it has no version of its own, no release to coordinate, and no API a consumer can come to depend on, so it can change in the same pull request as every package that uses it. It becomes a public package only when a need names why, such as a consumer outside the workspace.

The cost is that a change to it reaches consumers only through each package's own release, so two packages can carry different revisions of the same code. A change to a private package inlined this way:

- MUST pass the delivery gate for every public package that inlines it, not only for the private package. `--changed` selects a package by the files in its own directory, not by what it depends on, so a branch that changes only the private package selects only that package; name the inlining packages too, as in `pnpm verify scan icons styles`.
- MUST be named in the changelog of each inlining package's next release whose behavior it changes, under that package's own wording: a consumer reads what changed in the package they install, not in code they never see.

`hub release --unreleased` lists only commits inside a package's directory, so it does not show a change to a private package that package inlines either. Until the tooling follows inlined packages, read `git log <tag>.. -- packages/<private package>` beside it when preparing a release.

### Ranges

A public package that depends on another public package SHOULD install it from its release, through a `catalog:` range, not from the working tree. It is then built and tested against the same code its consumers install, so a defect in the dependency shows up the way a consumer meets it, and no build order or cycle ties the two together. The cost is accepted on purpose: a change that needs new behavior from another package waits for that package to release it, rather than landing on code no consumer has yet. pnpm installs a `catalog:` range from the registry even when the workspace holds a matching version, and `pnpm-workspace.yaml` sets `linkWorkspacePackages: false` so that stays true if pnpm's default changes.

The catalog entry for a workspace package SHOULD be `^<version>`, naming that package's latest stable release tag. A release lands after the merge that prepared it, so `main` trails each release until a pull request raises the entry; `hub check` reports the gap as a warning rather than an error so it never fails unrelated pull requests in the meantime.

Every other workspace-internal dependency SHOULD use `workspace:*`: one where either side is private, such as `@codenhub/tools`, `@codenhub/app-shell`, an app, or a `dev`, `debug`, or `demo` package. A private package has no release to install, and those environments exist to run the working tree.

An external dependency that two or more workspace packages install MUST use `catalog:`. Sharing is what the catalog is for: a dependency declared twice can drift to two versions, and two majors of the same library in one install tree is a failure no other check would catch. A dependency only one package installs MAY pin its own range, because it has no second declaration to drift from.

`peerDependencies` are exempt from all of these rules. A peer range is a contract with the consumer, and a `workspace:` or `catalog:` range would publish it pinned.

Workspace dependencies MUST NOT form a cycle. A cycle has no valid build order, so the tooling falls back to the declaration order and builds something before its own dependency.

Whether to add a dependency at all is decided by [Few dependencies](../guidelines/code.md#few-dependencies) in the coding guidelines.

## Publishing

Before publishing a public package, run `pnpm hub release <package>`. It runs `pnpm verify` and then reports the preconditions a build and a test run cannot answer:

- **version**: the local version is newer than the one already on the registry, or the package has never been published.
- **worktree**: the package has no uncommitted changes, so the tarball matches a commit.
- **tarball**: `npm pack --dry-run` includes every file `exports`, `main`, `module`, and `types` point at.

The command writes nothing and publishes nothing. It is the report a maintainer reads while deciding whether to release.

### Who publishes

Publishing is irreversible in a way no other repository action is: a version can be deprecated but never replaced. A release is therefore authorized by a person and performed by CI, and the two halves MUST stay separate.

A maintainer authorizes a release by pushing a tag named `<package name>@<version>`, such as `@codenhub/error@0.3.0`, or `gampi@0.2.0` for an unscoped package. That tag MUST name a version equal to the one in the package manifest at the tagged commit. `.github/workflows/publish.yml` runs on such a tag and publishes through `hub publish`, which refuses the run when the two disagree; `docs/ci.md` describes the workflow and `docs/tooling.md` the command.

Publishing MUST NOT happen on merge. A merge is a decision to change `main`, not a decision to release, and the two must be separately revocable — a version bump that lands in a pull request has to be reversible by a revert, which it is not once a merge publishes it.

CI MUST authenticate through npm trusted publishing, exchanging the workflow's OIDC token for a short-lived credential. No long-lived npm token may exist in this repository or in its Actions secrets. Provenance follows from that exchange rather than from a flag.

A maintainer MAY run `hub publish <package>` from their own machine against their own `npm login`, and MUST do so for a package's first release: a trusted publisher cannot be configured on npm for a package name that does not exist yet. Every release after the first goes through the workflow.

Every version on npm MUST have its release tag in the repository. The tag is how the repository tells a released package from an unreleased one — the documentation site publishes a package only from its latest tag, and not at all without one — so a version published without a tag is invisible to everything that reads them. A manual publish therefore tags first: `hub publish <package>` refuses to run unless `<package name>@<version>` names the commit being published, and the maintainer pushes the tag once npm has the version. The workflow then runs on that tag and, finding the version already on npm, succeeds without publishing, which records the release the same way a workflow publish would.

A pre-release version — one carrying a SemVer suffix such as `-beta.1` — MUST publish under the `next` dist-tag, not `latest`, so that `npm install` without a version keeps resolving the current stable release. `hub publish` derives this from the version and needs no extra flag. The documentation site follows the same split and keeps showing the newest stable release (`docs/ci.md`, "Publish-scoped content").

Package `prepublishOnly` still runs the build and typecheck that npm requires at publish time.

The published manifest MUST NOT carry a `workspace:` or `catalog:` range. Both are pnpm protocols that npm cannot install, and `npm publish` run on a package directory ships them verbatim. `hub publish` therefore packs with `pnpm pack`, which replaces them with the versions they resolve to, and hands npm the tarball. Publishing a tarball runs none of its lifecycle scripts, so `hub publish` runs the package `prepublishOnly` itself first.

After publishing, confirm the registry version, dist tags, and package access status. `hub publish` reads the served version back and reports it; package `status:npm` reports all three. If `npm view` is temporarily unavailable immediately after publish but `npm dist-tag ls` and `npm access get status` succeed, wait for registry metadata propagation and retry before announcing consumer readiness. The same wait applies while npm's automated review holds a new version, which the package's versions page on npmjs.com shows as "Validating"; the version is published but not yet installable.

Published packages MUST NOT include secrets, local paths, internal docs, test fixtures that are not useful to consumers, or build artifacts outside `files`.

Packages SHOULD publish only files needed by consumers.

### Bundle size

Every release records how much JavaScript each of its entrypoints costs a consumer, so the package index can show it without estimating. `hub release --cut` measures it and writes `size.json` at the package root, which the release commit carries; `hub publish` measures again and refuses to publish when the two disagree. A release without a `size.json` shows no size in the index rather than a guess.

What is measured, and why:

- **Every JavaScript `exports` entrypoint, whole.** Each subpath whose `import` (else `default`) condition names a `.js` or `.mjs` file is bundled from the built `dist` exactly as published, keeping every export the entrypoint has. That is the cost of `import * as all from "<package>/<subpath>"`: a consumer's worst case, which a bundler's tree shaking only lowers.
- **Each runtime export alone, tree-shaken.** Every name the entrypoint exports at runtime is bundled from an entry that re-exports only it, the same way, so the figure is what a consumer importing just that name gets. The whole-entrypoint number cannot show this: when several exports all reach one object that tree shaking cannot split, such as a shared manager, importing any one of them alone costs the full bundle, and only a per-export figure says so. Measuring every export takes one bundle each. The cost is that it multiplies the output by the number of exports and answers a question the index card does not ask, since the card reads only the whole entrypoint.
- **The whole bundle's bytes by where they came from.** Every byte of the minified whole-entrypoint bundle is attributed through source maps to the file it came from, so the counts sum to the minified length: a package-relative source file as far as the maps reach, `node_modules/<name>` for a dependency, and `(unattributed)` for code the bundler adds. Rolldown chains through any `.js.map` the build wrote beside a file; without one, bytes stop at the built file, which is still per module for a build that does not bundle. The map is generated hidden, so the measured bytes and hash are the ones a build without a map produces. Rejected: bundling `src` to attribute bytes, which measures a different build from the one published, so the breakdown would not add up to the recorded total.
- **Each file's bytes by declaration, and a class's by member.** Within the package's own files, each byte is attributed further to the top-level declaration whose source span its mapping points into: a function or variable by name, a class member as `Class.member` (`Class.#name` when private) with the class heading and braces under `Class`, `default` for an anonymous default export, and `(top level)` for anything outside a declaration, so each file's declarations sum to the file. Classes are split because a whole-file or whole-class figure hides where the cost is, as in a file whose bytes are nearly all one class. Dependencies are not broken down; their sources are not this package's to change. Rejected: deeper nesting, such as functions inside members, which multiplies the output for code a reader can open from the member name.
- **Each export alone, by source too.** Every export's tree-shaken bundle carries the same breakdown, so a consumer can see what importing one name pulls in, not only how much.
- **With `dependencies` inlined and `peerDependencies` and Node.js builtins external.** A dependency is code the consumer installs because of this package; a peer is code they already chose, and a builtin is never downloaded.
- **Minified, then gzipped at level 9.** Minified is what ships to a browser, and gzip is the transfer size people compare.
- **By rolldown, at the version the lockfile pins.** It is the bundler under tsdown and Vite 8, so the number is what most consumers' builds produce, and it adds no second bundler to the toolchain. Rejected: esbuild, already in the catalog, whose minifier differs from what tsdown and Vite users get.
- **Not CSS, wildcard subpaths, or `./package.json`.** A CSS entrypoint is not bundled the way JavaScript is, and rolldown's CSS bundling is still experimental, so a CSS number would sit next to JavaScript numbers it cannot be compared with. A wildcard subpath has no single file to measure. A package with no JavaScript entrypoint records an empty `size.json` and shows no size.

`size.json` names the bundler and its version, and for each measured subpath the minified byte length, the gzipped byte length, the SHA-256 of the minified output, the minified and gzipped length of each export alone under `exports`, and the bytes by source under `files`, largest first, each as `{ "bytes": n, "declarations": { ... } }` with `declarations` absent for a dependency, for `(unattributed)`, and for a file that could not be parsed; each export carries its own `files` the same way. The publish check compares the bundler version, the minified length, the hash, each export's minified length, and every byte count under each `files`, its declarations included, and never a gzipped length. Exports and files are compared even when the hash matches, because they can change without it: dropping a `/* @__PURE__ */` annotation leaves the minified whole bundle identical but changes what an export tree-shakes to, and moving code between files or declarations changes its attribution. A release recorded before a field was measured lacks it, and that field is not compared for it. The gzipped length is never compared because gzip output is not fixed by its input. Node.js bundles Chromium's fork of zlib, which picks its match-finding hash by the CPU features it detects, and any zlib change between Node.js versions can move it too, so identical minified bytes can gzip to different lengths on a maintainer's machine and on the runner, and a gzip comparison would fail a correct release. The hash proves the bytes are the ones that were measured, and the gzip figure follows from them. Rejected: a pure-JavaScript deflate compared exactly, which adds a dependency to make a number reproducible that the hash already pins; and comparing gzip within a tolerance, which is a weaker check with an arbitrary margin.

`hub publish` compares the file, and so do `hub release`, so that "ready to publish" means `hub publish` will accept it, and `hub check`'s `size` rule while a release is pending: from the cut until the version's tag exists. A package with an earlier release tag is pending once its version moves past it; a first release has no earlier tag, and is pending once its cut has written `size.json`. A package with neither is still in development and has no file to keep current. Between releases `size.json` records the last release, not the working tree, so a comparison outside that window would fail on every source change by design. The window itself is where a missing or stale `size.json` arises, and one found only at publish time is found after the merge, and costs a follow-up pull request, a re-tag, and a re-run. Rejected: comparing in `hub publish` alone, which finds it only then; and exempting a first release from `hub check` because `hub publish` checks it, which let a bundler upgrade stale `@codenhub/crypto` 0.1.0 unnoticed until its publish was refused after tagging. A cut that went stale is recorded again by re-cutting its version (`docs/tooling.md`, "Cutting a release"). The file is never in the tarball: it describes the published code rather than being part of it, and the `tarball` precondition blocks a release whose `files` would pack it.

## Versioning

Version changes SHOULD follow semantic versioning:

- Patch: bug fixes with no API or behavior break.
- Minor: new backward-compatible functionality.
- Major: breaking API, behavior, runtime, export, or dependency changes.

Breaking changes MUST update the package README and any relevant `docs/` files in the same change.

Pre-1.0 packages may move faster, but breaking changes MUST still be documented.

Every release SHOULD aim to be the last before its next breaking change, whatever its version. Before publishing, settle what is known to need changing, and put no known change off to a later version: a public surface people have started to depend on costs more to change with every release. Moving to the next minor before 1.0, such as from 0.0.x to 0.1.0, is a judgment that the package is ready for what it was built for, not a date by which its surface may still be fixed. An experimental notice therefore names what has not been proven, such as an API no real consumer has used yet, and does not promise changes before a version. Rejected: treating 0.0.x releases as drafts whose surface is settled before 0.1, which defers known changes to a point that arrives only after consumers have adopted the earlier shape.

The same holds for planned features. Every release is an attempt at 1.0, so a feature on the package's roadmap ships in the release being prepared rather than in a later one. Deferring it is the exception, for when shipping it now is not a plausible option, such as a feature that waits on a runtime, a dependency, or a decision outside the package. The package's roadmap then says what it waits on, so the deferral can be judged and lifted when that changes. Rejected: deferring a feature because it is additive or needs its own design, which is true of most features and would leave a 1.0 short of what its consumers were promised.

A patch release is the exception to both. It ships a fix as soon as the fix is ready, without waiting for other known changes or planned features, because a patch cannot change the public surface, and the surface is what the two rules above protect. Rejected: holding a fix until the rest of the package is settled, which makes consumers wait on work that has nothing to do with the defect they hit.

Reaching 1.0 is a promotion, not a plan. No release is prepared as the 1.0, and no roadmap schedules it: each release is prepared as an attempt at it, and 1.0 is declared afterwards, about a release already in use, once what its consumers did with it shows its surface holds. The evidence is observed behavior: real consumers built on that release, used it long enough to find where it was wrong, and nothing they found needed a breaking change. A reading of the code, however thorough, is not that evidence; it shows that the package looks finished, not that the people using it found it so. The 1.0.0 release therefore publishes the surface that was proven, with no change to behavior or public API from the release it promotes. A change that cannot wait is released first and proven like any other. Rejected: preparing the next release as the 1.0 because the code looks finished, which promises a stable surface no consumer has tested. Rejected: a fixed waiting period, which measures time rather than use.

Packages are also encouraged to track release history following `docs/specs/packages-changelog.md`, which requires a changelog once the documentation site keeps an earlier release of the package; it does not replace the README and `docs/` updates required above. A package that has one MUST keep it in step with its version, which `hub check` enforces.

`hub release --cut=<version|major|minor|patch>` raises the version and scaffolds that entry in one step, and prints the sequence that follows. It writes only; committing and tagging stay with a person, for the reason "Who publishes" gives above.

## Release readiness

A release has to meet rules spread across this spec and the metadata, README, documentation, translation, and changelog specs. `hub check` enforces the ones a program can test. The others hold only if the person releasing remembers them, so this section lists them in one place, and "is this ready?" is answered by going through a list rather than from memory. It defines no rule. Each item names the document that owns its rule, and a change to a rule is made there, not here. The pull request that cuts a release goes through the list, and the pull request description says which items do not apply and why.

### Every release

Checked by tools:

- `pnpm hub release <package>` passes: `pnpm verify`, including `hub check`, and the version, worktree, and tarball preconditions under "Publishing".
- No `hub check` warning remains that this release could fix. A warning that has to stay is waived in `docs/specs/packages-exceptions.md`, with its reason. The warnings include a missing `description`, `license`, `repository`, `homepage`, or `keywords`, a `homepage` other than the one "Package metadata" names, and a README `License` section that does not link the package's `LICENSE` file.

- **Record.** The version was cut with `hub release --cut`, so the changelog entry, when the package keeps a changelog, and `size.json` describe this release.
- **Nothing stale.** The package's internal docs and roadmap no longer describe this release as upcoming, nor behavior the package no longer has, as "Source of truth" in `docs/guidelines/documentation.md` requires.

That is the whole bar for a patch release, which "Versioning" lets ship a fix without waiting for anything else.

### A minor or major release

"Versioning" makes every minor and major release an attempt at 1.0, so each meets the bar above and the one below, whatever its version. There is no lighter bar before 1.0.

Checked by review:

- **Manifest.** The `keywords` are terms someone would search for, as "Package metadata" describes. `engines.node` follows "Node.js support", which also means that a browser-only package declares none.
- **Status.** `codenhub.status` is accurate (`docs/specs/packages-metadata.md`), and an experimental notice names what has not been proven yet (`docs/specs/packages-readme.md`), not a version by which it will change.
- **README.** It follows the required structure in `docs/specs/packages-readme.md`, and its `Requirements` section states the Node.js floor when there is one.
- **Public surface.** Every export is meant for consumers, as "Public API discipline" in `docs/specs/packages-documentation.md` requires.
- **Public docs.** They are complete and read as a path, under "Completeness" and "Reading path" in `docs/specs/packages-documentation.md`, and they have the playful voice its "Tone" section asks for. A page that leaves the voice out does so for a reason, not by default.
- **Translations.** They meet `docs/specs/packages-translations.md`: each one the package has is current, and a package people use is translated into every supported locale.
- **Scope.** Nothing known to need changing is left for a later version, and each roadmap item either ships in this release or names what it waits on, as "Versioning" requires.

### Leaving experimental

A package changes `codenhub.status` from `experimental` to `active` once what its experimental notice named has been proven. A 1.0 release is `active`: the major version promises a stable surface, and `experimental` says that part of it is not.

That release meets the bars above, and also:

- **Proven in use.** Each part the experimental notice named has been used by a real consumer, such as an app in `apps/` or another package, and the pull request links where.
- **Notice removed.** The README's experimental notice is removed in the same change as the status, which the `readme` rule enforces.
- **Translated.** Every supported locale, as `docs/specs/packages-translations.md` requires, which the `translation` rule enforces once the status is `active`.
- **Roadmap settled.** No roadmap item is still deferred for a reason that no longer holds. A consumer adopting 1.0 should get what the roadmap promised them, or know what it waits on.

### Promoting to 1.0

The 1.0.0 release meets the bars above, and also, as "Versioning" requires:

- **Promotes a release in use.** The pull request names the release it promotes, the consumers that use it, and what their use found.
- **Unchanged surface.** Its diff from that release changes no behavior and no public API, only the version, the status, the release record the cut writes, and the documentation the bars above ask for.

Rejected: a list that restates each rule in short. It would be easier to read, but it would drift from the specs it summarizes, and a short version of a rule is not the rule: "set `engines.node`" would lead a browser-only package to declare a floor that "Node.js support" forbids. Rejected: a bar for 1.0 alone. It would let a 0.x minor release skip the bar, which is the deferral "Versioning" rejects. Rejected: the full bar for a patch release, which held a fix back behind docs and translation work unrelated to it.

## Documentation relationship

`docs/specs/packages-readme.md` defines package README requirements.

`docs/specs/packages-documentation.md` defines package documentation requirements.

Private packages intended to expose public documentation MUST opt in through `codenhub.docs` and follow the same documentation spec. Opting in makes documentation eligible for the site; it does not publish it. The production documentation site publishes a package only from its latest release tag (`docs/ci.md`, "Publish-scoped content"), and a private package is never released, so an opted-in private package's documentation is held to the documentation spec and served by `astro dev`, but never reaches the production site.

README examples and public reference docs MUST match `package.json` `exports`. When `exports` changes, source JSDoc/TSDoc, README content, public docs, and LLM files MUST be reviewed in the same change.

Package pack checks MUST confirm that the README, public `docs/`, `llms.txt`, and `llms-full.txt` are included and `docs/internal/` is excluded.

## Exceptions

`docs/guidelines/documentation.md` defines exception requirements; `docs/specs/packages-exceptions.md` owns package-specific exceptions and compliance-check waivers.

A valid lifecycle exception MUST name the package, the skipped rule, and why the package remains safe to build, test, or publish.
