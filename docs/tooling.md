---
status: IMPLEMENTED
last_updated: 2026-12-26
scope: Repository-wide developer tooling and root workspace scripts.
---

# Repository tooling

[Workspace](workspace.md) names the root scripts, what each runs and guarantees, and the shared tool configurations; this document describes `hub`, the workspace-aware CLI in `packages/tools` that the root scripts wrap. It owns package selection, execution order, and reporting, so package manifests stay minimal and root scripts stay short. [Its architecture](../packages/tools/docs/internal/architecture.md) covers the output schemas, process handling, and how commands, checks, and generators are added.

## Why it exists

`pnpm -r <script>` cannot narrow a run to one file, makes every package chain its own build, and lets one hanging package block the workspace; a new command solves a comparable repository-wide problem rather than wrapping a tool that is already convenient on its own.

## Setup

Setup needs pnpm 10 or later on the `PATH`, installed apart from Node.js with the standalone script in [pnpm's installation guide](https://pnpm.io/installation): Node.js 25 and later do not ship Corepack, and a pnpm installed through `npm` belongs to the Node.js version it was installed under, so `nvm install` switching versions takes it off the `PATH`. Any such pnpm switches itself to the version `packageManager` pins before it runs, unless its `manage-package-manager-versions` setting is off; then install the pinned version itself.

`nvm install` reads `.nvmrc`, downloads that version when missing, and switches to it. nvm for Windows does not read `.nvmrc`, and its `nvm install` and `nvm use` fail without a version, so name it; in PowerShell, `nvm install (Get-Content .nvmrc)`, then `nvm use (Get-Content .nvmrc)`. Checked with nvm for Windows 1.2.2, and in the source of 2.0.1, whose `install` requires the version.

If lifecycle scripts were disabled during `pnpm install`, point git at the hooks by hand: `git config core.hooksPath .githooks`.

## Running it

```sh
hub <command> [targets...] [options] [-- tool arguments]
```

`hub` runs through the root `hub` script or as a local binary. It finds the repository root by walking up to `pnpm-workspace.yaml`, so it behaves the same from any directory. [Workspace](workspace.md#toolchain) lists where the Node.js and pnpm versions it runs under are pinned.

Occasional commands, such as `hub browsers`, `hub assets`, `hub new`, `hub info`, `hub optimize`, `hub servers`, `hub stop`, `hub release`, `hub publish`, `hub preview:deploy`, and `hub labels`, have no root script and run as `pnpm hub <command>`. `hub deploy:affected` has none either: `.github/workflows/deploy.yml` runs it.

A command name without its own definition runs the package script of that name, so package-specific scripts such as `dev` and `debug` need no registration; a name no workspace package defines fails ("How a package script is run"). The package-first form, such as `hub styles dev`, works when the first token identifies one package and the second names one of its scripts. `dev`, `debug`, `demo`, `preview`, and `dev:ui` keep that package attached to the terminal, stream output as it arrives, and run without the default timeout.

## Targets

Omitting a target selects the whole workspace. Every command takes the same selectors:

| Target                              | Resolves to                                  |
| ----------------------------------- | -------------------------------------------- |
| _(omitted)_                         | every workspace package                      |
| `error`                             | a package directory name                     |
| `@codenhub/error`, `error`          | a package manifest name, scoped or unscoped  |
| `packages/error`                    | a workspace location                         |
| `packages/error/src/bucket.test.ts` | the owning package, with the path forwarded  |
| `packages/*/src/**/*.test.ts`       | a glob, expanded across packages             |
| `--changed`                         | packages with branch or working-tree changes |

Tokens resolve in order: alias, existing path, glob, then a path relative to an already selected package, so `hub test error src/bucket.test.ts` works. Manifest names and workspace locations outrank directory names: `demo` selects `@codenhub/demo`, never the nested `packages/theme/demo`. A selector that matches several packages at the same rank fails and lists them; an unrecognized one fails with suggestions. On Windows a workspace location matches a typed path regardless of case, as the file system does (`hub check Packages/error`); elsewhere the comparison is case-sensitive.

Only `test`, `test:browser`, `test:browser:watch`, `test:coverage`, and `test:watch` forward file paths to the tool; other commands treat a path as a way to name its package.

`--changed` narrows an explicit selection and replaces an empty one: `hub test --changed` runs changed packages, and `hub test error --changed` runs `error` only when it changed.

A change to a workspace-wide file counts as a change to every package, because these files change what every package installs, compiles, lints, or copies: the root `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `tsconfig.json`, `.nvmrc`, `.node-floor`, `.npmrc`, `.oxlintrc.json`, `.oxfmtrc.json`, `.prettierrc.json5`, and `.prettierignore`, the `WORKSPACE_WIDE_PATHS` constant in `packages/tools/src/workspace/select-packages.ts`. Only root files count, so `packages/error/package.json` changes `error` alone, and an explicit selection still narrows. The brand at `coden.agency/brand` is not on the list: it changes outside this repository, and a file it stops publishing surfaces when a package that declares the file next builds or is checked. Rejected: widening only in `.github/workflows/ci.yml`, which leaves the gap in the local `pnpm verify --changed` that `CONTRIBUTING.md` requires. Rejected: widening on any file no package owns, which makes a root README edit verify the whole workspace.

Every command narrows to one package, including `check` and `generate`; a narrowed `hub generate` skips the root README package list, which only an unfiltered run rewrites.

`hub` reads the `packages` globs of `pnpm-workspace.yaml` as pnpm's flat list, without a YAML parser, and rejects a negated glob such as `"!**/test/**"` with an error that names it. Applying negations would be an untested copy of pnpm's exclusion rules for a workspace that uses none, and ignoring them would make `hub` and pnpm disagree silently about which packages exist.

## Execution order

`hub` owns build ordering. `test`, `test:browser`, `test:browser:watch`, `test:coverage`, `test:watch`, `typecheck`, `status:pack`, and `preview:deploy` first build the selected packages and their workspace dependencies, so package manifests MUST NOT chain `pnpm build &&` into those scripts, which would double every build. Dependencies are included because a dependent type-checks against their built declarations: a run that skipped them would pass on stale output and fail on a fresh clone, as CI does. `--no-deps` builds only the selected packages, and `--no-build` skips the step.

The browser commands and `preview:deploy` also build the applications (`apps/*`) and the `dev`, `debug`, and `demo` environments among those packages, because they start or upload them. The others do not, unless another package they build imports one: a unit test or a type check reads what is imported, and nothing imports an application, so building one would only delay the answer. Building `apps/docs` alone takes over three minutes on eight virtual cores. An environment nested in a dependency is built for no command, since nothing the run starts or imports reaches it.

`hub dev`, `hub debug`, `hub demo`, `hub preview`, and `hub dev:ui` first build what the selected package imports and what the environments nested in it import, but not those environments, nor a dependency's own nested environments. `hub debug` and `hub demo` then build the package itself, since they run against its built output (`docs/specs/packages-development.md`); the other servers serve it from source. Without that step a server fails on a fresh clone, or after a pull changes a dependency. These builds take the build lock below, so those scripts MUST NOT chain a build either. They run at the `--parallel` width and report as `hub build` does, shown only when one fails; `--verbose` streams them one at a time. `--no-deps` keeps the package's own build and drops its dependencies; `--no-build` skips them all.

`hub build` expands and orders the same way, so `hub build docs` builds what `docs` consumes first, and an unnarrowed `hub build` runs dependency-first. It runs in dependency levels: everything with no unbuilt dependency left in the selection starts together, and the next level waits for it, since most packages depend on nothing and a single file would idle every core but one. `--parallel` sets a level's width and never lets a package start beside its own dependency. The expansion includes the `dev` and `debug` environments nested in a selected package, and their dependencies, because a browser run starts their servers: `hub test:browser theme` builds the plugin `theme/dev` imports.

`prepublishOnly` is exempt: npm runs it outside `hub`, so it MUST remain self-contained.

One `hub` builds in a worktree at a time, because two builds write the same `dist` folders and fail each other, with errors such as `Found another Vite build process` or `EPERM`. `hub build`, the builds the commands above run first, and the size rebuild of `hub release` and `hub publish` hold `codenhub/build-lock.json`, in the worktree's own Git directory, while they build and only then. A second `hub` that needs to build waits, naming the holder's process ID and command on standard error, so `--json` and `--events` output is unchanged. Worktrees do not share the lock. A lock whose holder exited, or whose process ID now belongs to a process started after the lock was taken, is taken over; the holder releases it when its builds end, fail, or `hub` is interrupted. A `hub` a build starts, such as one a package script calls, builds under its parent's lock, named in `CODENHUB_BUILD_LOCK`. Builds outside `hub`, such as `pnpm build` in a package folder or `prepublishOnly`, take no lock.

## How a package script is run

`hub` hands a package script's body to the platform shell with the package's `node_modules/.bin` directories on `PATH`, as `pnpm run` would, skipping the `pnpm` shim: it costs on the order of a second per package per script, which can outweigh the scripts it starts. A script with a `pre` or `post` hook still runs through `pnpm run`, which owns those hooks. A script that calls `pnpm` itself, such as one chaining `pnpm build:styles`, pays for that call; splitting the chain into separate scripts avoids it.

A name with no dedicated command that no workspace package defines fails with exit code 1 and an error naming it, so a typo in a CI step or a hook, such as `hub verfiy`, cannot report success having done nothing. It is checked against the whole workspace, not the selection: a selection that lacks the script only warns. Rejected: keeping the warning, since exit 0 is what CI reads as success. Rejected: failing whenever the selected packages lack the script, since a script only some packages define, such as `debug`, is ordinary.

## Type checking

`hub typecheck` checks every package whose `typecheck` script is a bare `tsc -b` in build mode, several projects to a process, over as many processes as `--parallel` allows, because most of a project's cost is loading the compiler and a batch pays it once. Each project records what it checked in a `tsconfig.tsbuildinfo` beside its config and is skipped while its inputs are unchanged, so a workspace that has just been checked answers in well under a second; `hub clean` removes those records. This is why `docs/specs/packages-lifecycle.md` requires `composite`, which build mode needs to track a project, and `noEmit`, which keeps a type check from writing declarations the build already produces.

These batches run on TypeScript 7, the native compiler, installed as `typescript-7` in `packages/tools` and limited to two threads each unless `GOMAXPROCS` is set. Everything else stays on TypeScript 6: `tsc` in a package folder, editors, the Astro checks, the reference generator, and the tests that call the compiler's JavaScript API, which version 7 replaces. Before the switch both compilers ran over every batched project, as it was and with 1,339 mistakes put into its sources in two rounds: they failed the same projects each time, and reported over 98% of the errors at the same place with the same code. The rest differed in wording or in the line of a call an error points to. Neither version reuses the `tsconfig.tsbuildinfo` of the other, so running `tsc -b` in a package folder makes the next `hub typecheck` check that package again. Rejected: waiting until the tools above support version 7, since checking every library from nothing took 138 s on version 6 and 25 s on version 7.

A package whose `typecheck` script is anything else runs as its own script in a slot of its own, started first, since nothing else in the run gets shorter by waiting for it. The Astro sites (`apps/docs`, `apps/demo`, `apps/www`) run `astro check`, which syncs their types and checks `.astro` and `.ts` files alike, because `tsc` never reads an `.astro` file and would pass a type error in a component's frontmatter. `packages/site` is not an Astro project, so it runs `astro-check` against its `tsconfig.json`, which includes its components.

A failed batch is reported against the packages its diagnostics name, by file. The other packages in it are reported as skipped, not passed, since the compiler stops at a project whose reference failed without saying which of the rest it checked. A failure that names no file, such as a missing type library, is reported against every package in the batch.

## Reusing results

`hub` does not repeat work whose input has not changed:

- **Builds.** `hub build` and the builds other commands run first skip a package whose output is already that of its current sources, and copy the output from another worktree's build of the same sources when there is one.
- **Passes.** `hub test` and `hub typecheck` report a package that passed on the same input before, in any worktree, as `unchanged`, without running it or building for it. Only a pass is remembered, never a failure, and only of a whole package: a run narrowed to files, or one with tool arguments, always runs. `test:browser` and `test:coverage` always run.
- **Slow checks.** `hub check` does not repeat, for a package it found clean, the two rules that take seconds each: `reference`, which generates the API reference, and the comparison of `size`, which builds and measures the package. Every other rule always runs, and a finding, a warning included, is never remembered.
- **Markdown.** `hub format` skips Prettier for the Markdown files it already found formatted with the same content and configuration.

The input is identified by content, never by date:

- the package's files as git sees them, uncommitted and untracked ones included, and the files its workspace dependencies are built from;
- the [workspace-wide files](#targets) and `.gitignore`;
- the modules of `hub` that run the script and those the package imports, so a change to one check rule leaves the test results standing;
- what pnpm installed for the package and its workspace dependencies, down to every indirect dependency, with the settings of the install. A version raised for one package leaves the results of the others standing;
- the Node.js version and platform, and the environment variables compilers and test runners read;
- for an application, the brand files placed in it and the release tags, and for an environment, the folder of its package.

A result is recorded only when none of it changed during the run, and a pass only when the packages it ran against held the output of their current sources. Anything else a script reads has to be declared, or a change to it goes unnoticed:

| Field in `package.json`  | Declares                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `codenhub.tools.inputs`  | Files or folders, as paths from the repository root, that the package's build or tests read outside its folder and its dependencies.   |
| `codenhub.tools.outputs` | Folders in the package, besides `dist`, that its build writes. A build that changes files anywhere else is not reused, with a warning. |

`packages/style-system` declares inputs, for example, since its tests read the sources of `icons` and `styles` without depending on them, and so do `apps/docs` and `apps/www`, which read every package. `hub check` reports a malformed value as `scripts/inputs` or `scripts/outputs`.

Nothing is reused in these cases:

- `--fresh` was passed. The results of that run are still recorded.
- `CI` is set, so CI always runs what it reports and catches an undeclared input before a merge.
- `hub release` or `hub publish` runs the verification, since a published version cannot be replaced.
- The package, one of its dependencies, or the repository root has a local `.env` file, which git ignores and which may hold secrets.

Results are kept per user, so worktrees share them, in `codenhub` under `~/.cache` (or `XDG_CACHE_HOME`) on Linux, `~/Library/Caches` on macOS, and `%LOCALAPPDATA%` on Windows. Stored builds take up to 2 GiB, after which the longest unused go first, and a build over 64 MiB, such as the documentation site's, is not stored: the worktree that built it skips it while its sources stay the same, and another worktree builds its own; passes and Markdown files are empty entries dropped after one to two months. The folder can be deleted at any time.

Rejected: a task runner such as Turborepo or Nx, a dependency that would own the build order and the reports `hub` already does, and that needs the same declarations. Rejected: identifying the installed dependencies by the whole lockfile, and `hub` by all of its source: over 28 days, 90 of 384 merges then discarded every result. Rejected: comparing modification dates, which every checkout and branch switch resets.

## Options

| Option                | Effect                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------- |
| `--changed[=<ref>]`   | Narrow to packages changed against `<ref>`. Defaults to `main`.                        |
| `--parallel[=<n>]`    | Run up to `<n>` packages at once. Defaults to 6; a bare flag asks for one per core.    |
| `--bail`              | Stop after the first failing package.                                                  |
| `--fresh`             | Run everything again instead of [reusing results](#reusing-results).                   |
| `--no-build`          | Skip prerequisite builds.                                                              |
| `--no-deps`           | Build only the selected packages, not their workspace dependencies.                    |
| `--skip=<steps>`      | Leave verification steps out of a `verify` run.                                        |
| `--timeout=<seconds>` | Kill a finite package run after `<seconds>`. Defaults to 600, or to the package's own. |
| `--no-timeout`        | Never kill a package run.                                                              |
| `--dry-run`           | Print the commands that would run.                                                     |
| `--fix`               | Apply fixes instead of only reporting.                                                 |
| `--pack`              | Let `check` run `npm pack --dry-run` to inspect publishable contents.                  |
| `--json`              | Print the [machine-readable result](#machine-readable-output) where supported.         |
| `--events`            | Report the run as [one JSON event per line](#events) while it runs, where supported.   |
| `--verbose`           | Report every command's output, not only the output of what failed.                     |
| `-h`, `--help`        | Show usage.                                                                            |
| `--version`           | Print the tooling version.                                                             |

Unrecognized flags and everything after a bare `--` are forwarded to the underlying tool, so `hub test error --reporter=verbose` reaches Vitest unchanged. The flags above always belong to `hub`, even where the tool has one of the same name: `hub test error --changed` narrows the selection, and `--bail=3` sets `hub`'s bail with the count ignored. `-v` and `-V` print the tooling version. Such a tool flag reaches the tool only after `--`, as `hub test error -- --bail=3`.

## Worker budget

`--parallel` counts packages, but each package's test runner sizes its worker pool from the whole machine, so six packages would start six pools and exhaust memory. `test`, `test:coverage`, and `test:browser` therefore draw on one pool per run, handed to each package through the variable its runner reads ([#804](https://github.com/codenhub/codenhub/issues/804)):

| Command                 | Variable             | Pool size                                          |
| ----------------------- | -------------------- | -------------------------------------------------- |
| `test`, `test:coverage` | `VITEST_MAX_WORKERS` | One worker per GiB of memory, at most one per core |
| `test:browser`          | `PLAYWRIGHT_WORKERS` | One browser per 4 GiB of memory                    |

Unit runs share the pool among the packages they start, and start no more packages than the pool has workers. Browser runs give the whole pool to one package at a time, because Playwright cannot take on a browser another package's run has freed, so a shared pool leaves the largest suite, `styles`, on one browser after the others finish. A single selected package gets the whole pool. Rejected: weighting the share by package, which needs a weight declared and kept current in every manifest. Rejected: raising `styles`' limit, which lengthens the wait on a hung run without making the run shorter. Builds are not pooled; they run at the `--parallel` width.

A variable already set in the environment takes the run out of the budget: each package gets that worker count, and `--parallel` applies as given. CI's browser job does this, since it runs one engine on a machine of its own. Every Playwright config reads `PLAYWRIGHT_WORKERS` except `hadar`'s, which always runs one; without the variable, `styles` runs up to four workers and the others two, so a suite run outside `hub` stays close to the same limit. The budget cannot reach a test that starts heavy work of its own, such as `apps/docs`, whose unit tests build the whole documentation site.

The budget is sized for the whole machine, so runs in different worktrees and clones share it too. Each `hub test` and `test:coverage` takes as many slots as the workers it starts, each compiler process of `hub typecheck` takes two, and so does the inspection of `hub check`, out of one slot per GiB of memory and at most one per core. A run that is alone gets all it asks for. When several compete, a slot that comes free goes to the run holding the fewest, then to the one that asked first, and each package is given at most an equal share of the machine. A run that holds nothing and has to wait names the runs in its way on standard error. A package's reported duration leaves the wait out; the run's total includes it. Without a shared limit, runs from several worktrees, such as those of several agents, each size themselves from the whole machine and starve each other: on a machine with eight virtual cores, eight type checks at once finished 12% more work than four, with processes waiting for a core over half the time.

Until December 2026 one run at a time held a lock for this. That made a one-package run wait for another run's whole suite, although the same limit holds when turns are taken package by package: with a six-package test already running, `hub test kbd` went from about 35 seconds to about 10, and the larger run took as long as before, within the variation between runs. Turns are taken when a package starts, so a new run still waits for a package to finish. A run that started with every slot keeps its workers until its current packages end.

The slots are listed in `codenhub/machine-slots.json` in the system's temporary folder. A run that exits, however it ends, frees its slots, since every reader drops the entries of processes that are gone. A `hub` that one of these runs starts works on its parent's slots, named in `CODENHUB_MACHINE_SLOTS`, and never waits. `hub test:watch` takes none, since it runs until a person stops it. Rejected: sharing the lock of the [browser suites](#browser-tests), which can hold it for an hour. Rejected: slots for builds, which already take turns within a worktree and are mostly short; a build waiting for a slot would also block the worktree's other builds, since it holds the build lock meanwhile.

## Reporting

A run reports what failed. Child output is captured: a package that passed prints only its place in the closing count, and one that failed prints its diagnostics under its own heading, so the one red package in a workspace run is findable.

Captured output is limited to 12,000 JavaScript string characters per process, omission notice included. Longer output keeps its beginning and end, the omitted-character count, and the absolute path of the complete UTF-8 log under `logs/hub/output-*/output.log`, one directory per shortened result so parallel failures cannot overwrite each other. A log keeps the original output, trailing whitespace included; if saving it fails, the complete output is printed with a warning. The limit is per process, not per run. Native machine-readable results such as `check --json` and `list --json`, a captured run requested with `--json`, and valid JSON a tool emits are never shortened.

`--verbose` shows complete output and what passed too. It streams live only when one command holds the terminal; packages running at once are captured and printed as each finishes, since interleaved output is unreadable. `lint`, `format`, and `cloc` repeat their output pass or fail, because a linter reports warnings and still exits zero.

A package whose scripts legitimately outlast the default declares its own limit as `codenhub.tools.timeout`, a positive number of seconds, up to about 24 days. It replaces the default for that package's script runs, so one slow package does not lengthen the wait on a hung run in every other, and never overrides `--timeout` or `--no-timeout`, which apply to every package as typed. `hub check` reports a malformed value as `scripts/timeout`. Rejected: raising the default, which lengthens the wait on a hung run everywhere. Rejected: a flag-only workaround, which the documented gate, `pnpm verify`, would still fail without.

A run still going when it exceeds its limit is killed with every process it started, since the shell's children hold the output open. Rejected: waiting for a process that a script which already exited left holding its pipes, which would leave the call without an upper bound; the run reports the script's own result once the limit elapses. Interactive `dev`, `debug`, `demo`, `preview`, `dev:ui`, and watch commands stream through the terminal with no timeout or output cap.

## Machine-readable output

`hub list`, `hub info`, `hub optimize`, `hub servers`, `hub stop`, `hub check`, `hub release` (its readiness report), `hub deploy:affected`, and `hub translations:stamp` print one JSON object of the same shape with `--json`, `MachineResult` in `packages/tools/src/reporting/machine-output.ts`. Every other command prints its own output, or the tool's, until it moves to that shape. A command that fails before it can produce results still prints the object, with the reason in `error`.

### Events

`--events` reports a run while it happens, as one JSON object per line on standard output and nothing else: `HubEvent` in `packages/tools/src/reporting/events.ts`. Package scripts such as `build`, `test`, and `test:browser`, and `typecheck`, `format`, `lint`, `cloc`, `check`, and `verify` support it; any other command refuses it, and so does `--json` with `--events`. A stream that closes without an `end` event is a run that did not finish.

Both formats carry `schemaVersion`, raised when a field is removed or changes meaning, never when one is added. [The tools architecture](../packages/tools/docs/internal/architecture.md#machine-readable-output) describes each field.

## Package optimization

```sh
pnpm hub optimize error
pnpm hub optimize jwt --size-only
pnpm hub optimize validation --app=packages/validation/optimize/signup.mjs --json
```

It runs the selected packages' build scripts and loads their optional `optimize.mjs` workloads with your permissions: run it on trusted code only. It needs Git, `tar`, and an installed workspace, builds the package at the merge base with `main`, or `--base=<ref>`, beside the working tree, and reports candidate source changes. It never edits the package, updates `size.json`, or changes the release gate.

- `--size-only` searches bundles and candidates without timing workloads, and cannot be combined with `--browser`.
- `--browser` times the workloads in headless Chromium, Firefox, and WebKit, installing missing engines; a browser fixture must be a self-contained ESM module without Node.js imports.
- `--app=<file>` adds one trusted ESM application, bundled for both builds and never executed. A TypeScript or JSX application is given as its emitted JavaScript with the package imports preserved. `optimize.mjs` can also export `applications`. Duplicate modules an application report lists are never combined automatically.
- `--dry-run` shows the selection without building, and an unrecognized argument stops the command before it builds.

[Package optimization](../packages/optimizer/docs/internal/optimization.md) explains the search and how to read its measurements.

## Package info

`hub info` reports what each selected package is, by the rules this branch's `hub` applies elsewhere, so a consumer never needs a second source for a fact `hub` already holds:

```sh
pnpm hub info error
pnpm hub info --json --registry
```

It reports the manifest version, `description`, and `homepage`, whether the package is public, its `codenhub` metadata with defaults applied, whether it is on the documentation site, the development environments it can start (`dev`, `debug`, `demo`, and `preview`), its translations and which have fallen behind their English, the documentation files `hub check` requires that it lacks, and everything `size.json` records. For a public package it adds the release position: the newest release tag, the commits that touched the package's directory since, as `hub release --unreleased` lists them, and whether the version was raised past that tag.

It reads local release tags without fetching, so it is quick enough to run whenever a view opens; `hub release --unreleased` fetches first and is the answer to trust before a release. Only `--registry` asks npm which version `latest` serves, since the registry is slow, rate-limited, and unreachable offline. An npm lookup unanswered within 30 seconds is reported as unavailable, in `hub info` and `hub release` alike, and every fetch of release tags from `origin` fails after two minutes; one that fails is reported with the reason git gave, unless the address of `origin` may hold a login or a token. A fact that cannot be read is reported as unavailable, with the reason in the package's `errors`, the others are still reported, and the run fails. The entries are `PackageInfo` in `packages/tools/src/workspace/package-info.ts`.

## Servers

`hub servers` lists the development servers running on this machine, in every worktree, and `hub stop` stops one with every process it started:

```sh
pnpm hub servers
pnpm hub servers --json
pnpm hub stop 28848
```

A server started with `hub dev`, `hub debug`, `hub demo`, `hub preview`, or `hub dev:ui` is recorded under the repository's shared Git directory while it runs, so every worktree sees it; the record is removed when it exits or `hub` is interrupted, and `hub` then exits with 128 plus the signal's number. The list adds every Node.js process listening on a port, with the ports it listens on now, under the worktree its command line names; other processes are never listed. `hub stop` refuses a process ID the list does not show, and one listed under "worktree unknown", since nothing says it is this repository's. It stops exactly the processes the listing counted, children first, and fails when one is still running a few seconds later, leaving the record. The `hub` that started a server `hub stop` stopped reports it as passed and exits with 0. On Windows the list takes a second or two.

The entries are `Server` in `packages/tools/src/servers/list.ts`. [The development app's architecture](../apps/dev/docs/internal/architecture.md#servers) records why the list works this way, and [the tools architecture](../packages/tools/docs/internal/architecture.md#servers) how a server's process tree is recorded and stopped.

## Development app

`pnpm dev` starts `apps/dev` at `http://127.0.0.1:4300`, one instance per machine, so a second start prints the running one's address: a page showing every worktree, what needs attention in it, and where its packages stand, read with each worktree's own `hub info --json`, so a worktree needs its dependencies installed. `CODENHUB_EDITOR=zed` makes its Overview open worktrees in Zed rather than VS Code. `pnpm dev:ui` serves the page alone with hot reload over fake data; [its specification](../apps/dev/docs/internal/spec.md) and [architecture](../apps/dev/docs/internal/architecture.md) describe the rest.

## Repository-wide tools

`lint`, `format`, and `cloc` run once from the repository root over resolved paths rather than once per package; selecting nothing covers the whole repository, so `pnpm cloc` needs no argument.

`format` runs `oxfmt` over every resolved path, then Prettier over the Markdown among them, since `oxfmt` does not format Markdown and Prettier holds the `proseWrap` rule `docs/guidelines/documentation.md` sets. Both always run, so a failure in one still surfaces the other's findings; Prettier, by far the slower, reads only the Markdown that changed since it was [last found formatted](#reusing-results). Tool arguments after `--` reach `oxfmt` only, since Prettier shares none of its flags. Markdown `.prettierignore` lists, the vendored icon attributions, is left as received, and `.prettierrc.json5` turns off `embeddedLanguageFormatting` in agent skills (`packages/skills/skills/` and `drafts/`), so fenced examples keep their line breaks.

## Browser tests

`hub test` runs unit tests only; browser suites run through `hub test:browser`, and `hub test:browser:watch` opens Playwright's UI mode for one package, so `pnpm test error` needs no browser, server, or download. `docs/specs/tests.md` owns the rule, and `hub check` enforces it.

```sh
pnpm hub browsers
pnpm hub browsers styles
pnpm hub browsers --with-deps
```

`hub browsers` installs the browsers of the selected packages that declare `@playwright/test`. Browsers are cached per Playwright version outside the repository, so packages on one version share one install. `hub test:browser` and `hub test:browser:watch` run the install first every time: Playwright verifies its cache in well under a second, and a marker file would claim browsers are present after the cache was cleared. Arguments after `--` reach Playwright, such as `--with-deps` for a headless browser's system libraries. A failed or timed-out install is tried once more, since it fails mostly on a dropped download, and `--timeout` bounds each attempt; a retry cannot recover a stalled `--with-deps` on Linux, as [CI](ci.md#jobs) explains.

Browser suites run several packages at a time, so a package that starts a server MUST bind a port no other package uses.

Only one `hub test:browser` runs its suites on a machine at a time, from whichever worktree or clone. A second run builds what it needs, then waits, naming the run it waits for on standard error, and starts once that one ends; a holder that exited is taken over. The ports are fixed per package, so two runs would take each other's ports, or test the other checkout's server where a config reuses one, and the browser worker budget is sized for one run on the machine: two at once starved each other's first Firefox tests into timeouts ([#1134](https://github.com/codenhub/codenhub/issues/1134)). Rejected: a free port per run, which needs every config to read it and leaves the load where it was. The lock is `codenhub/browser-lock.json` in the system's temporary folder, and `hub test:browser:watch` does not take it, since a person watching sees a port clash at once.

## Asset placement

Coden's brand artwork and fonts are published at [coden.agency/brand](https://coden.agency/brand), with every file's size and SHA-256 in `https://coden.agency/brand/index.json`. Where a file goes is each consumer's decision, so a package declares exactly which files it needs and where, in its own manifest:

```json
"codenhub": {
  "assets": [
    { "from": "favicon/favicon.ico", "to": "public/favicon.ico" },
    { "from": "logo/logo-dark.svg", "to": "public/assets/logo/logo-dark.svg" }
  ]
}
```

`from` is a path below the brand's `assets/`; `to` is relative to the package's directory. `pnpm hub assets [package]` syncs the declaration, and `build` and every server script, `dev`, `debug`, `demo`, `preview`, and `dev:ui`, run it through their `prepare` step for any package that declares `codenhub.assets`, so no package needs a download script or a `predev` or `prebuild` step. The brand is read live: every declared file is downloaded and checked against the index's size and SHA-256 before anything on disk changes. Each destination is recorded with its `from` in a gitignored `.codenhub-assets.json` beside the manifest, so a file dropped from the declaration is removed only when the sync placed it. Sync fails before changing files when a destination exists without that record, the brand does not publish a declared source, a download does not match the index, or a destination escapes the package through a symbolic link.

When the brand cannot be reached, through a network failure, a timeout, or a server error, and every declared destination is on disk as an earlier run placed it from the same `from`, the sync keeps those files, still removes files of entries no longer declared, warns, and succeeds. A fresh checkout has nothing to keep and fails, so a package that declares `codenhub.assets` needs the network for its first build. Any other failure, such as a missing file, a malformed index, or a mismatched download, fails regardless. `hub check` validates that the brand publishes every declared `from`, and reports an unreachable brand as an `assets/brand-unreachable` warning.

## Creating a package

```sh
pnpm hub new store --description="Typed localStorage-backed state stores."
```

`hub new <name>` scaffolds a public package under `packages/<name>`: the manifest, `tsconfig.json`, `README.md`, `llms.txt`, `docs/index.md`, `docs/.npmignore`, a source entrypoint, and a test, then compiles `llms-full.txt`. The result passes `pnpm verify` and every check rule, with what a person writes marked `TODO`. The scope comes from the workspace, and a new package always starts `experimental`, since promoting it must update the README notice at the same time.

It writes no `LICENSE`, a legal artifact rather than boilerplate: the manifest declares Apache-2.0, the command says to add the file, and `hub check` warns until it exists. It never writes into an existing directory, which would destroy work no check could recover. It is the one command that reads its argument as a raw token rather than a selector, since the package does not exist yet.

## Verification

`hub verify` runs `format`, `lint`, `build`, `typecheck`, `test`, `test:browser`, and `check` in that order, as [Workspace](workspace.md#root-scripts) explains, and stops at the first failure. Steps that never ran are reported as skipped, so the summary always accounts for all seven, and so is a step with nothing to run because no selected package defines its script.

`build` is a step of the run rather than a prerequisite of each later step, which would build the same packages three times; the later steps are told its output is there. `--no-build` and `--skip=build` both drop it and leave every other step to find its own build output.

`--skip=<steps>` leaves steps out and still lists them in the summary, so a partial run never reads as a full one. CI uses it to hand the browser step to the job that owns it:

```sh
pnpm verify --skip=test:browser
pnpm verify --skip=test:browser,check error
```

Tool arguments are not forwarded, since the steps run different executables. Selection and every other option apply, so `hub verify error` verifies one package and `hub verify --changed` a branch.

## Git hooks

The hooks live in `.githooks/` and run no `hub` command: `pre-commit` calls `oxfmt`, Prettier, and `oxlint` on the staged files directly. [Workspace](workspace.md#git-hooks) records what each hook checks and why.

## Hosted previews

`hub preview:deploy <site>` builds `www`, `docs`, or `demo` and uploads it as a new Worker version without deploying it, printing a preview URL for that version. An alias gives a stable, readable URL, and needs the `--` separator, since a bare word after the command is read as a target:

```sh
pnpm hub preview:deploy www
pnpm hub preview:deploy docs -- --preview-alias staging
pnpm hub preview:deploy demo
```

It runs from the maintainer's machine against their own `wrangler` login, so it needs no repository credentials; [CI](ci.md#previews) explains why no Cloudflare project builds branches. `preview` runs `wrangler dev` locally against the built output, while `preview:deploy` puts a version on Cloudflare that other people can open.

## Deployed sites

`hub deploy:affected` prints the deployed sites (`www`, `docs`, `demo`), one per line, that the changes since a commit can affect, comparing as `--changed` does and selecting by the workspace dependency graph:

```sh
pnpm hub deploy:affected --changed=origin/main
pnpm hub deploy:affected --changed=HEAD~3 --json
```

`--changed` is required, and bare it compares with `main`. A ref that names no commit fails the command rather than falling back to working-tree changes as elsewhere, since a clean checkout would then print no site, which reads as nothing to deploy. `--json` lists the sites as `results`. [CI](ci.md), "Deployments", owns which paths affect which site.

## Release preflight

`hub release` reports whether the selected packages could be published. It runs `verify`, [reusing nothing](#reusing-results), then checks the five preconditions a build and a test run cannot answer:

- `version`: the local version is ahead of the registry. Only npm's own "not found" answer (`E404` in the `--json` error on stdout) counts as an unpublished name, which is ready as a first release; any other failed lookup, offline, a registry error, or a timeout, is unresolved. Rejected: reporting a failed lookup as blocked, which fails every offline run without showing the version is published. Rejected: reporting it as ready, which calls an already-published version ready offline.
- `worktree`: the package has no uncommitted changes.
- `tarball`: `npm pack --dry-run` includes every file the manifest's entry points name, and not `size.json`. A wildcard subpath export such as `./data/*` needs at least one matching file.
- `translation`: every translation's `source` is the `git hash-object` blob ID of the English file it translates; a missing or malformed `source` blocks too, and one git cannot hash is unresolved ([translations](specs/packages-translations.md#drift)).
- `size`: `size.json` matches a fresh build, as `hub publish` requires. It rebuilds the package, so it runs after the others, one package at a time.

```sh
pnpm hub release error
pnpm hub release --skip-verify
pnpm hub release error --skip-verify --json
```

It writes, tags, and publishes nothing. A blocker fails the run; an unresolved precondition, such as a tarball npm refused to build, only warns, since "npm is unavailable" is not "this package must not ship". `--skip-verify` leaves verification out, for fixing one blocker at a time.

Each package's report ends with its next step, worked out from its release tags, fetched from `origin` first, falling back to local tags with a warning: cut a new version once the current one has its tag, fix each blocker, or merge the version and tag the merge, or, for a first release, tag it and publish it by hand. `--json` prints the [machine-readable result](#machine-readable-output): per package, its version and location, each precondition's status and detail, the next step as a `stage` (`cut`, `fix`, `tag`, or `unknown` when git cannot list the tags) with its `steps`, and its size: the build's measurement, the newest release tag, and that tag's `size.json`, measured even when `size.json` is missing or unreadable. `--json` needs `--skip-verify`, since verification prints its own output.

[Package releases](specs/packages-releases.md#release-readiness) owns why each precondition exists.

### Cutting a release

`hub release --cut=<version|major|minor|patch>` raises one package's version and scaffolds the changelog entry that documents it:

```sh
pnpm hub release error --cut=minor
pnpm hub release error --cut=0.4.0
```

It rewrites the manifest's `version` field in place, leaving the rest of the file byte-identical, runs the package's `build`, and measures every JavaScript `exports` entrypoint with rolldown, restoring the manifest if the build or bundle fails. It then writes `docs/changelog/<version>.md`, links it from `docs/changelog/index.md`, creating both when the package keeps no changelog, and writes `size.json` at the package root, as [Bundle size](specs/packages-bundle-size.md) defines. It names exactly one package; an implicit selection is refused.

It commits and tags nothing, and the page is deliberately unfinished: what changed for a consumer is the one part no tool can derive, so the page carries a `TODO` description and Keep a Changelog headings with `TODO` bullets, which the `changelog` compliance rule refuses to let ship. The command prints what follows: fill in the page, run `pnpm generate` and commit, then tag the merge, or, for a package with no release tag, the first-release procedure in [CONTRIBUTING](../CONTRIBUTING.md#releasing).

Cutting the version the manifest already declares re-cuts it while that version has no release tag: the package is measured again and only `size.json` is rewritten, which records a cut that went stale through a rebase or a change to something it bundles, as the `size` compliance rule reports. Once the tag exists the re-cut is refused. It fetches tags from `origin` before checking, and offline warns and checks local tags.

### What the next release carries

```sh
pnpm hub release --unreleased
pnpm hub release error --unreleased
```

`hub release --unreleased` lists, for each selected public package, the commits that touched its directory since its newest release tag, pre-releases counted, merge commits left out; a package with no tag lists its whole history. A change outside the directory, such as a catalog bump in `pnpm-workspace.yaml`, is not listed even when it reaches the package. It fetches release tags from `origin` first, warning and using local tags when that fails, refuses a shallow clone (`git fetch --unshallow` completes it), skips `verify` and the preflight, cannot be combined with `--cut`, and reports from `HEAD`, so a feature branch's commits are included. Because git answers it, the repository keeps no "Unreleased" changelog page (`docs/specs/packages-changelog.md`) and does not use Changesets (`docs/roadmap.md`, "Not Planned").

### Trying a fix before its release

A fix merged to `main` reaches an app that installs from npm only once the package is released. To confirm one fix in one app, install a tarball, which leaves nothing on npm; the app installs the `.tgz` by path and returns to a released version once one carries the fix:

```sh
pnpm hub build error
cd packages/error && pnpm pack
```

For more than one app or person, cut a pre-release, an ordinary release with a SemVer suffix, cut and tagged as [Contributing](../CONTRIBUTING.md#releasing) describes:

```sh
pnpm hub release error --cut=0.3.1-beta.1
```

It publishes under the `next` dist-tag, so `npm install` without a version and the documentation site keep the current stable release; an app opts in with `pnpm add @codenhub/error@next` or the exact version. Each pre-release uses up its version number on npm and, in a package that keeps a changelog, gets a page. The stable release that follows is cut with its explicit version, `--cut=0.3.1`.

## Publishing

`hub publish` is the one irreversible command: a version can be deprecated but never replaced, so it refuses far more than it accepts. [Package releases](specs/packages-releases.md#publishing) owns the rules it enforces.

```sh
pnpm hub publish error
pnpm hub publish --from-tag=@codenhub/error@0.3.0
pnpm hub publish error --dry-run
```

- **Target.** `--from-tag=<package name>@<version>` resolves the tag to its package and refuses the run when the tag's version is not the manifest's. The value must be joined with `=`, since a bare `@codenhub/error@0.3.0` reads as a selector. Without a tag the selectors name the packages, and an implicit selection is refused.
- **Already published.** A tag whose version npm already has succeeds with no verification, preflight, or publish, which is how the tag of a manually published first release passes through the workflow. A selector naming a published version is refused by the `version` precondition.
- **Preconditions.** It runs `verify`, [reusing nothing](#reusing-results), and `hub release`'s preflight, and publishes only when every precondition is `ready`. It adds `tag`: the tag `<package name>@<version>` exists and names the commit being published, so on a maintainer's machine the tag comes first, and the command prints the `git push` for it once npm has the version. Its `size` rebuilds the package and blocks when `size.json` is missing, unreadable, or disagrees with the build in bundler version or any [deterministic measurement](specs/packages-bundle-size.md#what-sizejson-records), recorded import combinations included; gzip lengths, which differ between CPUs for identical bytes, are not compared. An unresolved precondition blocks a publish, though it only warns in `hub release`.
- **Steps.** `prepublishOnly`, then `pnpm pack`, which rewrites `workspace:` and `catalog:` ranges npm cannot install, then `npm publish` on that tarball, which does the OIDC exchange pnpm cannot; a tarball publish runs no lifecycle scripts, so `prepublishOnly` runs first. A pre-release version publishes under `next`, so `latest` keeps resolving to the stable release, and any other under `latest`, derived from the version alone.
- **Terminal.** `npm publish` alone gets the terminal and no `--timeout`, because with two-factor authentication npm waits for a browser sign-in or a one-time code, answers `EOTP` at once when its output is piped, and a timeout would cut a slow sign-in short. Its output, errors included, appears as npm prints it. Export `npm_config_otp=<code>` to skip the browser. `prepublishOnly` and `pnpm pack` are captured and timed. Nothing prompts in the workflow, where the job's own time limit bounds the step.
- **Confirmation.** After a publish it reads back and reports the version npm serves, never as a gate: an accepted version can stay unreadable for minutes while metadata propagates or npm's review shows it as "Validating", and the command prints the versions page URL.

`--dry-run` runs the real preflight and prints the publish instead of running it; `--skip-verify` behaves as for `hub release`. Authentication is never configured here, and no npm token exists in this repository: the workflow uses trusted publishing and a maintainer their own `npm login`. No `--provenance` flag is passed, since npm rejects it outside a supported CI provider.

## Issue labels

`hub labels` creates or updates the repository's GitHub labels through `gh`, which must be installed and authenticated. It resolves the repository from the checkout and passes it to every call with `--repo`, ignoring `GH_REPO`, so a value exported for other work cannot send the labels elsewhere. The list is `.github/labels.json` plus one `pkg:<unscoped name>` label per workspace package and one `app:<directory>` label per app; a package nested inside another, such as `packages/icons/demo`, gets none. `CONTRIBUTING.md` says what each group means.

Each label is written with `gh label create --force`, so a run is safe to repeat. It never deletes one, since that strips it from every issue; a label the list no longer has is reported for removal by hand. `--dry-run` prints the `gh` commands.

## Stamping translations

`hub translations:stamp` records, in each translation of the selected packages, the blob ID of the English file as it stands now: the `source` that [package translations](specs/packages-translations.md#drift) compares with the English to tell whether a translation is stale. It records a translation you have already brought up to date; it does not translate, and stamping one whose content still says what an older English said publishes it as current. It stamps a stale translation only when the translation check would then accept it, so one whose headings, `order`, or `curated` still differ from the English is left stale, as is one with no `source`, and the run fails naming each. A path selector narrows it to the translations under that path, or of the English file it names. `--dry-run` reports what it would stamp, and `--json` prints one result per translation.

## Cleaning

`hub clean` removes `dist`, `coverage`, `test-results`, and `.astro` only as direct children of a package root: the selected package's directory and that of every workspace package nested below it, so `hub clean icons` also removes `packages/icons/demo/dist`. It removes every `*.tsbuildinfo` at any depth, so the next type check does not take projects whose declarations were just deleted for up to date. It stops at each artifact rather than descending into it, and never touches `node_modules`, which belongs to the package manager.

A directory with one of those names anywhere else is source and is kept, and searched for `*.tsbuildinfo`, so a source folder such as `packages/error/src/coverage` survives. The cost is that an artifact directory below a non-package folder, such as a `dist` inside a `playground`, is not removed. Rejected: matching the names at any depth, which deletes such source folders, even when skipping what git tracks, since new source is not yet tracked.

## Compliance checks

`hub check` inspects every selected package before printing anything, so one non-compliant package cannot hide the rest. Findings carry a `<rule>/<detail>` code and a severity; only `error` findings fail the run, and `warning` covers SHOULD-level rules. `pnpm check --json` prints the codes. Each rule enforces the document that owns it:

| Rule                  | Checks                                                                                                                                                                                                             | Owned by                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `metadata`            | Required and recommended manifest fields (`metadata/<field>`), the `homepage` URL (`metadata/homepage-mismatch`), and the LICENSE file, of published packages                                                      | [Lifecycle](specs/packages-lifecycle.md#package-metadata)                                                                                        |
| `scripts`             | Required scripts, a self-contained `prepublishOnly`, no chained builds, browser tests kept out of unit scripts, and well-formed `codenhub.tools` settings (`scripts/timeout`, `scripts/inputs`, `scripts/outputs`) | [Lifecycle](specs/packages-lifecycle.md#required-scripts), [tests](specs/tests.md), [Reporting](#reporting), [Reusing results](#reusing-results) |
| `engines`             | `engines.node` is a bare lower bound on a major CI tests, and the README and public docs state it                                                                                                                  | [Lifecycle](specs/packages-lifecycle.md#nodejs-support)                                                                                          |
| `dependencies`        | Declared where used, in the right field, `codenhub.bundled` kept honest, catalog ranges, no cycles, nothing unused                                                                                                 | [Lifecycle](specs/packages-lifecycle.md#dependencies)                                                                                            |
| `exports`             | Paths imported in the README and public docs are declared in `exports`                                                                                                                                             | [Documentation](specs/packages-documentation.md#public-api-discipline)                                                                           |
| `documentation`       | Required surfaces, frontmatter, single H1, link targets, slug uniqueness, and the logo file                                                                                                                        | [Documentation](specs/packages-documentation.md#validation), [metadata](specs/packages-metadata.md)                                              |
| `docs-versions`       | Each `codenhub.docs.versions` entry matches a stable release tag; one that matches none is a warning                                                                                                               | [Documentation versions](specs/packages-docs-versions.md)                                                                                        |
| `undocumented-export` | JSDoc/TSDoc on top-level typed package exports, following declaration barrels                                                                                                                                      | [Documentation](specs/packages-documentation.md#public-api-discipline), [code](guidelines/code.md)                                               |
| `readme`              | README status notices agree with `codenhub.status`, and the License section links a shipped LICENSE file (`readme/license-link`)                                                                                   | [README](specs/packages-readme.md)                                                                                                               |
| `reference`           | Generated API reference pages are correct                                                                                                                                                                          | [Reference](specs/packages-reference.md#validation)                                                                                              |
| `llms-full`           | `llms-full.txt` still matches the documents it compiles                                                                                                                                                            | [Documentation](specs/packages-documentation.md#llm-documentation)                                                                               |
| `changelog`           | A package the site keeps an earlier release of has a changelog, which documents, dates, describes, and links the current version                                                                                   | [Changelog](specs/packages-changelog.md#compliance)                                                                                              |
| `translation`         | Translations mirror an English file in a listed locale, record a valid `source`, keep its structure, and are current; an `active` package has them all                                                             | [Translations](specs/packages-translations.md#validation)                                                                                        |
| `size`                | A version awaiting its release tag carries a `size.json` that matches its build                                                                                                                                    | [Bundle size](specs/packages-bundle-size.md#when-it-is-compared)                                                                                 |
| `assets`              | `codenhub.assets` entries name files `coden.agency/brand` publishes                                                                                                                                                | [Asset placement](#asset-placement)                                                                                                              |

The finding codes the specifications do not name:

- **`engines`**: `engines/node-range` for anything but a bare lower bound; `engines/node-below-pin` for a floor below the `.nvmrc` major that is not the `.node-floor` major either; `engines/node-above-pin` for one above the pinned version; `engines/node-above-floor` for one on the `.node-floor` major but above its version; `engines/pin` for a `.nvmrc` or `.node-floor` that does not hold one version; A floor between a major and its pinned version, such as `>=26.4` with `.nvmrc` at 26.13.1, passes, its reason left to review. `engines/readme` and `engines/docs` for a README that states no floor, or a README or public document that states another one in the form `Node.js 24 or newer`. Internal docs, changelog pages, and translations are not read, and whether a package runs on Node.js at all is left to review.
- **`dependencies`**: range codes read installed fields only, never `peerDependencies`, a contract with the consumer. `dependencies/published-range`, a warning, for a dependency between public packages that is not `catalog:`; `dependencies/workspace-range`, a warning, for any other internal one that is not `workspace:`; `dependencies/catalog-release`, a warning, for a sibling's catalog entry that is missing or not `^` its newest stable release tag, pre-release tags ignored; `dependencies/runtime-declaration` for a package reached from a published entry point, type-only imports excepted, that is not a `dependency` or `peerDependency`, which private packages are exempt from; `dependencies/undeclared` for an import in any non-test source file, type-only included, that the manifest does not declare; `dependencies/unused` only for a name that appears nowhere in the package and whose binaries no script names, ambient `@types/*` and companions under a used tool's scope never reported; `dependencies/bundled-invalid`, `bundled-not-dev`, `bundled-unused` (a warning), and `bundled-leaked` (read from `dist/` when it exists) for `codenhub.bundled`, the last two not applied to private packages. A cycle is reported on every package in it, one cycle per package. A `playground` is read as part of the `dev` and `debug` environments that run it.
- **`undocumented-export`**: it applies to public packages and to private ones with `codenhub.docs`, skips `./package.json`, expands typed wildcard subpaths, and reads emitted declarations when they exist, emitting them in memory otherwise. Typed targets include `.d.ts`, `.d.mts`, and `.d.cts`. A namespace re-export such as `export * as utilities from "./utilities.js"` is documented on that declaration, not per member. Missing documentation is `undocumented-export/missing-jsdoc`, an error; an unresolvable declaration dependency, a wildcard matching nothing, or a target that needs a build is `undocumented-export/unresolved-export`, a warning. It does not run TypeDoc; class and interface members and documentation quality stay with review, and generated-page correctness with the `reference` rule.
- **`size`**: `size/missing` and `size/stale`, fixed by a [re-cut](#cutting-a-release). A released version is skipped, and so is a package with neither a release tag nor a `size.json`. It reads `git tag --list`, so stale local tags can report a released version, and the message says to fetch them. It builds the package, emptying `dist/`, so it runs after the package's other rules, one package at a time.

A typed export target whose file does not exist once `dist/` exists is an `error`, not an `unresolved-export` warning, and its message names a stale build as the usual cause: after a build such a target is a typo or a file the build does not produce, and CI builds before it checks, so a warning would let `exports` that point at nothing pass the gate. Rejected: keeping it a warning, for that reason, and making every unresolved export an error, which fails a bare `pnpm check` on a fresh clone for every generated target. The cost is an error from a bare local `pnpm check` with a stale `dist/` after adding an export.

Tarball contents are checked only with `--pack`, which runs `npm pack --dry-run --ignore-scripts --json` per package, under `--timeout`: the documentation spec requires real npm output rather than an estimate, and a read-only check must not build.

A finding is waived only by a `Checks bypassed` bullet in [`docs/specs/packages-exceptions.md`](specs/packages-exceptions.md), never in code. A waiver that suppresses no finding is reported as dead, a warning, and a bullet under a level-2 heading that does not begin with a backticked package name is reported like an unknown package name rather than applied to an earlier heading's package.

Every run, whatever it selects, also warns under `Agent document budgets` about each document every agent reads that exceeds its budget: the root and every scoped `AGENTS.md`, `CONTRIBUTING.md`, and `docs/specs/packages-lifecycle.md`, with budgets in bytes kept only in `packages/tools/src/checks/agent-document-budgets.ts`. It never changes the exit code and is left out of `--json`, since growth is for review to notice. A pull request that changes only these files selects no package under `--changed`, so `hub check` and `hub verify` print the warning after `No packages matched the selection.`; `hub verify --skip=check` and `--json` leave it out.

## Generated files

`hub generate` rewrites derived files from their sources, writing only those that changed:

- `<package>/llms-full.txt`, compiled as [package documentation](specs/packages-documentation.md#llm-documentation) defines.
- The root `README.md` package list, between its `<!-- generated: packages start -->` and `<!-- generated: packages end -->` markers, from package manifests; only an unfiltered run rewrites it.
- `<package>/docs/reference/`, for a package that opts in through `codenhub.docs.reference`, as [the API reference spec](specs/packages-reference.md) defines. It needs the package's dependencies built: the error names the unresolved specifier, and `pnpm build <package>` fixes it.

`llms.txt` stays hand-authored, since its value is an editorial summary a generator cannot write. A generator specific to one package is that package's own `generate` script, which calls `applyGenerated` from `@codenhub/tools/generators` on its own files; `hub generate` runs it like any package script, forwarding `--dry-run` as an argument, since the script has to run to know whether it would write. `hub generate --dry-run` lists stale files and exits non-zero when any generator or `generate` script drifted, which is the [CI](ci.md#jobs) `drift` job.
