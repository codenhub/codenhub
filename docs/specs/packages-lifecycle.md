---
status: APPROVED
last_updated: 2026-12-20
scope: Public workspace packages.
---

# Package lifecycle spec

This document defines how packages are structured, built, tested, exported, and versioned. [Package releases](packages-releases.md) defines how they are released.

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

- `homepage` is `https://codenhub.dev/packages/<slug>/` for a `listed` package (`docs/specs/packages-metadata.md`), where a reader finds its documentation, demo, and size, and its GitHub directory otherwise.
- `keywords` are the terms someone would type into npm search to find the package, such as `i18n`, `pluralization`, and `localization` for `@codenhub/i18n`; without them npm search falls back to the name and description.

`hub check` warns when a published package leaves one out, and when `homepage` is not the URL above for its `listed` value and slug. Whether the keywords are terms someone would search for is review's.

Public packages SHOULD also ship a `LICENSE` file at the package root carrying the terms `license` names; npm packs it whether or not `files` lists it.

## Node.js support

A public package that runs on Node.js, as a library, a CLI, or a build-time plugin, MUST declare `engines.node` as `>=<major>`, where `<major>` is a line CI tests: the one `.nvmrc` pins or, while the root `.node-floor` exists, the one it names. Its README `Requirements` section and public docs MUST state the same floor.

- **The floor tracks what CI tests.** CI runs the pinned version, and the `floor` job runs the packages on the `.node-floor` line on the version it names (`docs/ci.md`, "Jobs"). A lower floor is a claim no run checks.
- **The floor job is a transition.** A package on the `.node-floor` line raises its floor to the pinned major in its next breaking release, unless exempt below, and SHOULD do so at the earliest release that can carry the break: moving then costs less than an old floor kept open with its job and issue. Type checking uses the pinned line's `@types/node`, so only the `floor` job catches an API the floor lacks. Once no package but an exempt one declares the old line, `.node-floor` and the job are deleted together, and the exempt packages move to the pinned major in that change, which makes their next release breaking.
- **A package whose main deliverable needs no Node.js keeps the lowest floor.** Yarn 1, and npm or pnpm with `engine-strict`, refuse the whole install below the floor, which turns away consumers who never run the Node.js part, such as those linking `@codenhub/styles`' stylesheets. Such a package SHOULD declare the `.node-floor` line while it exists, is exempt from raising it, and moves last, in the change that deletes `.node-floor`. Its Node.js code SHOULD check the version where it runs, so a consumer the floor does not stop gets a clear message.
- **A package another one runs through keeps that one's floor.** When packages on the `.node-floor` line run through another package's Node.js code, as the `/frisket` routes of `@codenhub/styles` and `@codenhub/icons` run inside `frisket`, the package they run through keeps the `.node-floor` line as long as any of them does, and is exempt from raising it: raising it first makes the route need the pinned major while its package declares the old floor, which fails the `floor` job. `frisket` therefore moves with `@codenhub/styles`.
- **The major, not the patch.** The floor names the line, as `>=24`, never the pinned patch, which is a toolchain choice; naming it turns away consumers on earlier releases of the line. CI tests one patch of the line, not its first.
- **A higher floor needs a reason.** A package MAY declare a higher floor for an API the pinned major lacks, and MUST name that API next to the floor in its README `Requirements`.
- **No upper bound.** Blocking an install on an untested newer major only breaks a consumer whose code most likely works. The repository root keeps its upper bound, which guards the toolchain, not a consumer.
- **Browser-only packages declare nothing.** A package that runs only in a browser, worker, or edge runtime MUST NOT declare `engines.node`; its unit tests run under Node.js as infrastructure, not as a promise. One that also runs on Node.js, such as `@codenhub/validation`, falls under the rule above.

Narrowing `engines` is breaking, so a change that moves `.nvmrc` to a new major MUST either raise every floor with it, making each affected package's next release breaking, or write the old major to `.node-floor` until those packages raise theirs ([#553](https://github.com/codenhub/codenhub/issues/553)).

The `engines` check enforces the floor's range, its distance from `.nvmrc` and `.node-floor`, and the README and public docs statement (`docs/tooling.md`, "Compliance checks"). Whether a package runs on Node.js, and the reason for a higher floor, are review's.

Rejected: no `engines.node` for a package whose main deliverable needs no Node.js, which leaves its CLI's floor unstated where package managers read it. Rejected: keeping each package on the old line until a release needs an API it lacks, which keeps the floor job and its issue open indefinitely. Rejected: raising every floor when `.nvmrc` moves, which makes a breaking release of every package for that alone and drops a supported line no release needed to drop. Rejected: the oldest maintained LTS as the floor, with a job running each changed package's tests on it, which adds a second runtime to every run for a short window.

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

`docs/specs/packages-development.md` defines the optional `playground`, `dev`, and `debug` workflow and when a package needs it.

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

`hub check` decides reachability from the published entry points (`docs/tooling.md`, "Compliance checks"). Review covers what import analysis cannot see:

- **Published types are dependencies.** A package an emitted `.d.ts` names is a `dependency` or a `peerDependency` even when no JavaScript imports it, unless it is listed in `codenhub.bundled`.
- **Computed specifiers.** Declare whatever a dynamically assembled specifier loads.

### Inlined dependencies

A package MAY inline a dependency into its build output instead of asking every consumer to install it, so the library's version never reaches its consumers and their bundles carry only what the package uses. The package declares the library in `devDependencies` and lists its name in `codenhub.bundled`:

```json
{
  "devDependencies": { "@codenhub/validation": "catalog:" },
  "codenhub": { "bundled": ["@codenhub/validation"] }
}
```

`codenhub.bundled` is an array of package names, each a `devDependencies` entry, exempt from the rule that published code imports only `dependencies` and `peerDependencies`. The list is a promise about the build:

- The build MUST inline both the library's JavaScript and its types; neither the built JavaScript nor the built declarations may name it. `hub check` reads `dist/` when it exists and reports a listed name still there.
- A listed name MUST be imported by the package's source; one nothing imports is stale.
- A library loaded lazily, or one that must stay a single copy across the consumer's tree because it holds global state or identity, such as a framework, is a `dependency` or a `peerDependency`, never inlined.

#### A private workspace package

Code that two or more public packages share, and that no consumer imports by name, SHOULD be a private workspace package each of them inlines, declared in `devDependencies` as `workspace:*` ([Ranges](#ranges)) and listed in `codenhub.bundled`. It is not a published contract: no version, no release to coordinate, no API a consumer depends on, so it can change in the same pull request as every package that uses it. It becomes public only when a need names why, such as a consumer outside the workspace.

A change to it reaches consumers only through each inlining package's release, so two packages can carry different revisions. A change to such a package:

- MUST pass the delivery gate for every public package that inlines it, named explicitly, as in `pnpm verify scan icons styles`, since `--changed` selects only the package whose files changed.
- MUST be named in the changelog of each inlining package's next release whose behavior it changes, in that package's own wording.

`hub release --unreleased` does not list commits to an inlined private package; read `git log <tag>.. -- packages/<private package>` beside it.

### Ranges

- **Public siblings install from releases.** A public package that depends on another public package SHOULD install it through a `catalog:` range, so it is built and tested against what its consumers install, and no build order or cycle ties the two. A change that needs new behavior from another package waits for its release. `pnpm-workspace.yaml` sets `linkWorkspacePackages: false` so a `catalog:` range keeps installing from the registry if pnpm's default changes.
- **The catalog entry names the latest stable release,** as `^<version>`. `main` trails each release until a pull request raises it, so `hub check` warns rather than fails.
- **Everything else internal is `workspace:*`.** A dependency where either side is private, such as `@codenhub/tools`, `@codenhub/site`, an app, or a `dev`, `debug`, or `demo` package, SHOULD use `workspace:*`: a private package has no release, and those environments run the working tree.
- **Shared external dependencies use the catalog.** One that two or more workspace packages install MUST use `catalog:`, so it cannot drift to two versions; one only one package installs MAY pin its own range.

`peerDependencies` are exempt from these rules: a peer range is a contract with the consumer, and a `workspace:` or `catalog:` range would publish it pinned.

Workspace dependencies MUST NOT form a cycle, which has no valid build order.

Whether to add a dependency at all is decided by [Few dependencies](../guidelines/code.md#few-dependencies).

## Versioning

Versions follow semantic versioning: a patch fixes without breaking API or behavior, a minor adds backward-compatible functionality, and a major breaks API, behavior, runtime, exports, or dependencies. A breaking change MUST be documented, before 1.0 too, and MUST update the README and relevant `docs/` in the same change.

- **Every release aims to be the last before its next break.** Settle what is known to need changing before publishing, since a surface people depend on costs more to change with every release. Moving to the next minor before 1.0 is a judgment that the package is ready for what it was built for, so an experimental notice names what has not been proven, not a version by which it will change. Rejected: 0.0.x releases as drafts settled before 0.1, which defers known changes until consumers have adopted the earlier shape.
- **Planned features ship in the release being prepared.** Deferring one is the exception: a feature that waits on a runtime, a dependency, or a decision outside the package has the roadmap say what it waits on, and one that widens what the package is for has the roadmap name the maintainer's recorded decision, its date, and its reason. Rejected: deferring a feature because it is additive or needs its own design, which leaves 1.0 short of what was promised. Rejected: allowing only waits outside the package, which leaves a direction the maintainer chose but did not schedule either shipped undesigned or off the roadmap.
- **A patch ships when its fix is ready,** without waiting on the two rules above, because it cannot change the surface they protect. Rejected: holding a fix until the rest of the package is settled.
- **1.0 is a promotion, not a plan.** No release is prepared as 1.0 and no roadmap schedules it. It is declared about a release already in use, once real consumers built on it long enough to find where it was wrong and nothing they found needed a breaking change; a reading of the code is not that evidence. The 1.0.0 release publishes that surface with no change to behavior or public API, and a change that cannot wait is released and proven first. Rejected: preparing a release as 1.0 because the code looks finished, which promises a surface no consumer tested. Rejected: a fixed waiting period, which measures time rather than use.

A package keeps a changelog as `docs/specs/packages-changelog.md` requires, in step with its version, which `hub check` enforces. [Package releases](packages-releases.md) covers cutting, publishing, and release readiness.

## Documentation relationship

`docs/specs/packages-readme.md` and `docs/specs/packages-documentation.md` define a package's README and documentation. An opted-in private package's docs are checked and served by `astro dev`, but never reach the production site, which publishes only from release tags (`docs/ci.md`, "Publish-scoped content"). README examples and reference docs MUST match `exports`, and a change to `exports` reviews source docs, README, public docs, and LLM files in the same change. Pack checks MUST confirm the README, public `docs/`, `llms.txt`, and `llms-full.txt` are included and `docs/internal/` is excluded.

## Exceptions

`docs/guidelines/documentation.md` defines exception requirements; `docs/specs/packages-exceptions.md` owns package-specific exceptions and compliance-check waivers.

A valid lifecycle exception MUST name the package, the skipped rule, and why the package remains safe to build, test, or publish.
