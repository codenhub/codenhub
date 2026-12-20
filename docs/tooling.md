---
status: IMPLEMENTED
last_updated: 2026-12-16
scope: Repository-wide developer tooling and root workspace scripts.
---

# Repository tooling

[Workspace](workspace.md) names the root scripts, what each one guarantees, and the shared tool configurations; this document is how they are implemented. Root workspace scripts are thin wrappers around `hub`, the workspace-aware CLI in `packages/tools`. It owns package selection, execution order, and reporting so package manifests stay minimal and root scripts stay short.

## Why it exists

Before `hub`, root scripts fanned out with `pnpm -r --if-present <script>`. That made it impossible to narrow a run to one file, forced every package to chain its own `pnpm build &&` prefix, and let a single hanging package block the whole workspace. Those three problems are the tool's reason to exist; new commands should solve comparable repository-wide problems rather than wrap a tool that is already convenient on its own.

## Setup

Setup needs pnpm 10 or later on the `PATH`, installed apart from Node.js with the standalone script in [pnpm's installation guide](https://pnpm.io/installation): Node.js 25 and later do not ship Corepack, and a pnpm installed through `npm` belongs to the Node.js version it was installed under, so `nvm install` switching versions takes it off the `PATH`. Any such pnpm switches itself to the version `packageManager` pins before it runs, unless its `manage-package-manager-versions` setting is off; then install the pinned version itself.

`nvm install` reads `.nvmrc`, downloads that version when missing, and switches to it. nvm for Windows does not read `.nvmrc`, and its `nvm install` and `nvm use` fail without a version, so name it; in PowerShell, `nvm install (Get-Content .nvmrc)`, then `nvm use (Get-Content .nvmrc)`. Checked with nvm for Windows 1.2.2, and in the source of 2.0.1, whose `install` requires the version.

If lifecycle scripts were disabled during `pnpm install`, point git at the hooks by hand: `git config core.hooksPath .githooks`.

## Running it

```sh
hub <command> [targets...] [options] [-- tool arguments]
```

`hub` is available through the root `hub` script and as a local binary. It finds the repository root by walking up to `pnpm-workspace.yaml`, so it behaves the same from any directory.

The Node and pnpm versions it runs under are pinned by `engines`, `packageManager`, and `.nvmrc`, and an install outside that range fails rather than warns. [Workspace](workspace.md#toolchain) lists where each version is declared.

Root scripts map directly onto it:

| Root script          | Command               |
| -------------------- | --------------------- |
| `pnpm build`         | `hub build`           |
| `pnpm check`         | `hub check`           |
| `pnpm clean`         | `hub clean`           |
| `pnpm cloc`          | `hub cloc`            |
| `pnpm dev`           | `hub dev apps/dev`    |
| `pnpm dev:ui`        | `hub dev:ui apps/dev` |
| `pnpm format`        | `hub format`          |
| `pnpm format:check`  | `hub format`          |
| `pnpm format:fix`    | `hub format --fix`    |
| `pnpm generate`      | `hub generate`        |
| `pnpm lint:check`    | `hub lint`            |
| `pnpm lint:fix`      | `hub lint --fix`      |
| `pnpm packages`      | `hub list`            |
| `pnpm prepare`       | installs git hooks    |
| `pnpm status:npm`    | `hub status:npm`      |
| `pnpm status:pack`   | `hub status:pack`     |
| `pnpm test`          | `hub test`            |
| `pnpm test:browser`  | `hub test:browser`    |
| `pnpm test:coverage` | `hub test:coverage`   |
| `pnpm test:watch`    | `hub test:watch`      |
| `pnpm typecheck`     | `hub typecheck`       |
| `pnpm verify`        | `hub verify`          |

`pnpm dev` starts the [development app](#development-app) rather than every package's `dev` script, since `hub dev` runs one package at a time; a package's own server is `pnpm hub dev <package>`.

`pnpm format` duplicates `pnpm format:check` on purpose. When a name matches no script, pnpm runs the executable of that name from `PATH` instead, and on Windows `format` is the system disk formatter; the alias keeps the obvious name pointed at the repository's formatter.

`hub browsers`, `hub assets`, `hub new`, `hub info`, `hub optimize`, `hub servers`, `hub stop`, `hub release`, `hub publish`, `hub preview:deploy`, and `hub labels` have no root script of their own. They are occasional commands rather than part of a change loop, and they read as what they are through `pnpm hub <command>`. `hub deploy:affected` has none either: `.github/workflows/deploy.yml` runs it, not a contributor.

A command name without its own definition runs the package script of that name, so package-specific scripts such as `dev` and `debug` work without registration. A name that no workspace package defines fails rather than succeeding; see "How a package script is run". Package scripts also accept the package-first form, such as `hub styles dev`, when the first token identifies one package and the second names one of its scripts. `dev`, `debug`, `demo`, `preview`, and `dev:ui` keep that package attached to the terminal, stream output as it arrives, and run without the default timeout.

## Targets

Omitting a target selects the whole workspace. An explicit target narrows the selection to packages or paths; `CONTRIBUTING.md` defines development and final-verification practice.

Every command takes the same selectors, resolved through one fallback chain:

| Target                              | Resolves to                                  |
| ----------------------------------- | -------------------------------------------- |
| _(omitted)_                         | every workspace package                      |
| `error`                             | a package directory name                     |
| `@codenhub/error`, `error`          | a package manifest name, scoped or unscoped  |
| `packages/error`                    | a workspace location                         |
| `packages/error/src/bucket.test.ts` | the owning package, with the path forwarded  |
| `packages/*/src/**/*.test.ts`       | a glob, expanded across packages             |
| `--changed`                         | packages with branch or working-tree changes |

Tokens are resolved in that order: alias, then existing path, then glob, then a path relative to an already selected package. This is why `hub test error src/bucket.test.ts` works after `error` is selected.

Manifest names and workspace locations always outrank directory names. `demo` selects `@codenhub/demo`, never the nested `packages/theme/demo`. A selector that matches several packages at the same rank fails and lists the candidates instead of guessing; an unrecognized selector fails with suggestions.

Only file paths are forwarded to the underlying tool, and only for commands that accept them (`test`, `test:browser`, `test:browser:watch`, `test:coverage`, `test:watch`). Other commands treat a path as a way to name its package.

`--changed` narrows an explicit selection and replaces an empty one, so `hub test --changed` runs changed packages and `hub test error --changed` runs `error` only when it changed.

A change to a workspace-wide file counts as a change to every package. The files are the root `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `tsconfig.json`, `.nvmrc`, `.node-floor`, `.npmrc`, `.oxlintrc.json`, `.oxfmtrc.json`, `.prettierrc.json5`, and `.prettierignore`; the list is the `WORKSPACE_WIDE_PATHS` constant in `packages/tools/src/workspace/select-packages.ts`. Only root files count, so `packages/error/package.json` changes `error` alone. An explicit selection still narrows the result, so `hub test error --changed` with a lockfile change runs `error`.

These files change what every package installs, compiles, lints, or copies, so a change to one is a change to all: before they widened the selection, a pull request that only bumped a dependency selected nothing and passed unverified. The brand at `coden.agency/brand` is not on the list: it changes outside this repository, so no path here records the change, and a file it stops publishing surfaces when a package that declares the file next builds or is checked. Two alternatives were rejected. Widening only in `.github/workflows/ci.yml`, as it does for a change to CI itself, leaves the gap in the local `pnpm verify --changed` that `CONTRIBUTING.md` requires before a pull request. Widening on any file no package owns makes a root README edit verify the whole workspace.

On Windows a workspace location matches a typed path regardless of case, because the file system does. `hub check Packages/error` runs `packages/error`. Other platforms compare case-sensitively.

Every command narrows to one package, including `check` and `generate`. Two generated artifacts are workspace-wide and are therefore skipped by a narrowed `hub generate`: the root README package list is only rewritten when the selection covers the whole workspace. Run `pnpm generate` unfiltered before delivering a change that touched package metadata.

`hub` reads the `packages` globs of `pnpm-workspace.yaml` without a YAML parser, so it understands the flat list pnpm uses for that key: quoted or bare globs, with trailing comments removed. A negated glob such as `"!**/test/**"` is rejected with an error that names it, not applied. Applying negations would reimplement pnpm's exclusion semantics for a workspace that uses none, so the untested copy could disagree with pnpm about which packages exist; ignoring them would make `hub` and pnpm disagree silently about the same file. The error is loud, and it is replaced by real support in the change that first needs a negation.

## Execution order

`hub` owns build ordering. `test`, `test:browser`, `test:browser:watch`, `test:coverage`, `test:watch`, `typecheck`, `status:pack`, and `preview:deploy` build their packages first, which is why package manifests MUST NOT chain `pnpm build &&` into those scripts. Chaining it again would double every build.

Prerequisite builds cover the selected packages and their workspace dependencies. Depending on a package means type-checking against its built declarations, so a run that skipped them would pass on a tree holding stale output and fail on a fresh clone — which is exactly the failure CI reports and a laptop hides. `--no-deps` narrows the build to the selected packages when their dependencies are known to be built, and `--no-build` skips the step entirely. `--deps` is still accepted and now asks for the default.

`hub dev`, `hub debug`, `hub demo`, `hub preview`, and `hub dev:ui` build what the selected package imports first, and what the environments nested in it import, but not those environments. `hub debug` and `hub demo` then build the package itself, since `debug` and `demo` run against its built output (`docs/specs/packages-development.md`); the other server scripts serve it from source, so it is not built for them. `hub` runs that build under the build lock described below, which a `pnpm build` chained into the script would not take, so those scripts MUST NOT chain one, and `--no-deps` keeps it while dropping the dependencies. A dependency's own nested environments, such as its demo site, are left out too, since the server imports none of them. Without that step a server fails on a fresh clone, or after a pull changes a dependency, with the dependency's `dist` missing or stale. Those builds run at the `--parallel` width and report as `hub build` does, captured and shown only when one fails, since only the server itself needs the terminal; `--verbose` streams them one at a time instead, since two streaming at once would interleave. The step still costs seconds on every start, which `--no-build` skips when the dependencies are known to be built.

`hub build` expands and orders the same way, because a dependency has to be built before the package that imports it whether the build was asked for directly or reached as a prerequisite. `hub build docs` therefore builds what `docs` consumes first, and an unnarrowed `hub build` runs dependency-first rather than in workspace order.

A build runs in dependency levels: everything with no unbuilt dependency left in the selection starts together, and the next level waits for that one to finish. Only a dependent has to wait for a dependency, and most packages depend on nothing, so ordering the whole workspace into a single file would idle every core but one. `--parallel` sets how wide a level may run; it never lets a package start beside its own dependency.

The expansion includes the `dev` and `debug` environments nested inside a selected package, and what they depend on. Those are workspace packages of their own, and a browser test run starts their servers, so `hub test:browser theme` has to build the plugin `theme/dev` imports even though `theme` itself never does.

`prepublishOnly` is exempt: npm runs it outside `hub`, so it MUST remain self-contained.

One `hub` builds in a worktree at a time. Two builds there at once, from two terminals, two agents, or a terminal and `apps/dev`, write the same `dist` folders and fail each other, with errors such as Vite's `Found another Vite build process` or `EPERM` on a folder the other one is replacing. So `hub build`, the builds every command above runs first, and the rebuild `hub release` and `hub publish` measure a package's size with hold a lock, `codenhub/build-lock.json` in the worktree's own Git directory, while they build, and only then: a server, a test run, or a type check that follows runs without it. A second `hub` that needs to build waits, and says on standard error what it waits for, the holder's process ID and command, so `--json` and `--events` output stays as it is. Worktrees do not share the lock, since each builds its own files. A lock whose holder exited without releasing it, or whose process ID now belongs to a process that started after the lock was taken, is taken over; the holder releases it when its builds end, fail, or `hub` is interrupted. A `hub` that a build starts, such as one a package script calls, builds under its parent's lock instead of waiting on it: the holder names itself to its builds in `CODENHUB_BUILD_LOCK`. Builds that do not go through `hub`, such as `pnpm build` run in a package folder or `prepublishOnly`, do not take the lock.

## How a package script is run

`hub` runs a package script by handing its body to the platform shell with the package's `node_modules/.bin` directories on `PATH`, which is what `pnpm run` would have set up. The shim is skipped for its cost: starting `pnpm` takes on the order of a second, and a workspace run pays that once per package per script, so it can outweigh several of the scripts it starts.

A name with no dedicated command that no workspace package defines fails with exit code 1 and an error naming it. This is checked against the whole workspace, not the selection, so a script that only some packages define still runs for those packages, and a selection that lacks it only warns. The reason is that a typo in a CI step or a hook, such as `hub verfiy`, would otherwise report success having done nothing. Rejected: keeping the warning, since exit 0 is what CI reads as success; and failing whenever the selected packages lack the script, since a real script that only some packages define, such as `debug`, is ordinary.

A script with a `pre` or `post` hook is still run through `pnpm run`, because the package manager owns those hooks and skipping it would silently drop a step. A script that invokes `pnpm` itself, such as one chaining `pnpm build:styles`, pays for that call as written; splitting such a chain into separate scripts is the way to avoid it.

## Type checking

`hub typecheck` does not run one compiler per package. Every package whose `typecheck` script is a bare `tsc -b` is checked in build mode, several projects to a process, spread over as many processes as `--parallel` allows. Most of what a project costs is loading the compiler and its libraries, and a batch pays that once instead of once per package.

Build mode is also what makes a second run cheap. Each project records what it checked in a `tsconfig.tsbuildinfo` beside its config, and a project whose inputs have not changed since is skipped rather than re-checked. A workspace that has just been checked answers in well under a second; `hub clean` removes those records along with the rest of the build output.

This is why `docs/specs/packages-lifecycle.md` requires `composite` and `noEmit` in a package `tsconfig.json`: `composite` is what build mode needs to track a project, and `noEmit` keeps a type-check from writing declarations the build already produces.

A package whose `typecheck` script is anything else runs as its own script, in its own process, beside the batches. The Astro sites (`apps/docs`, `apps/demo`, `apps/www`) and `packages/site` are the ones that do, because `tsc` never reads an `.astro` file: a type error in a component's frontmatter passes it unreported. The sites run `astro check`, which regenerates their types with `astro sync` and then checks `.astro` and `.ts` files alike. `site` is not an Astro project, so it has nothing to sync and runs the checker's own `astro-check` against its `tsconfig.json`, which includes its components. Such a package takes a slot of its own and starts first, since nothing else in the run gets shorter by waiting for it.

Diagnostics name the file they came from, so a batch that fails is reported against the packages the diagnostics belong to rather than against everything it covered. The other packages in a failed batch are reported as skipped, not passed: the compiler stops at a project whose reference failed, and its output does not say which of the rest it checked. A failure with no file in it — a missing type library, say — is reported against every package in the batch, because nothing narrows it.

## Options

| Option                | Effect                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------- |
| `--changed[=<ref>]`   | Narrow to packages changed against `<ref>`. Defaults to `main`.                        |
| `--parallel[=<n>]`    | Run up to `<n>` packages at once. Defaults to 6; a bare flag asks for one per core.    |
| `--bail`              | Stop after the first failing package.                                                  |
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

Unrecognized flags and everything after a bare `--` are forwarded to the underlying tool, so `hub test error --reporter=verbose` reaches Vitest unchanged.

The flags above always belong to `hub`, even where the underlying tool has one of the same name. `hub test error --changed` narrows the selection rather than asking Vitest for its own `--changed`, and `--bail=3` sets `hub`'s bail with the count ignored. `-v` and `-V` print the tooling version. A tool's flag that shares a name with one of these reaches the tool only after `--`, as `hub test error -- --bail=3`.

## Worker budget

`--parallel` counts packages, but a package's test run is a pool of workers that its runner sizes from the whole machine. Left alone, six packages start six such pools. On a 16 GB Windows machine, `hub test` brought commit charge to within 1.4 GB of the limit, editors and browser tabs crashed, and the run still failed on timeouts.

So `test`, `test:coverage`, and `test:browser` draw on one pool per run instead. Each package is handed its share through the variable its runner reads. Unit runs share the pool among the packages they start, and no more packages start than the pool has workers; browser runs give the whole pool to one package at a time:

| Command                 | Variable             | Pool size                                          | On 16 cores and 16 GB  |
| ----------------------- | -------------------- | -------------------------------------------------- | ---------------------- |
| `test`, `test:coverage` | `VITEST_MAX_WORKERS` | One worker per GiB of memory, at most one per core | 6 packages × 2 workers |
| `test:browser`          | `PLAYWRIGHT_WORKERS` | One browser per 4 GiB of memory                    | 1 package × 4 browsers |

A single selected package gets the whole pool. The browser pool was one browser per 8 GiB until a run of `styles` alone, its three engines on two workers, outlasted its 1800-second limit ([#664](https://github.com/codenhub/codenhub/issues/664)); at four workers on a 16 GB Windows machine it finished with commit charge 6.5 GB under the limit. The browser pool was then shared like the unit pool, four packages on one browser each, and a whole-workspace run timed out in `styles` ([#668](https://github.com/codenhub/codenhub/issues/668), [#804](https://github.com/codenhub/codenhub/issues/804)): it holds over 2,300 of the workspace's 2,850 browser tests, and Playwright cannot take on a browser another package's run has freed, so it kept one browser for about 95 minutes of work after the others had finished. One package at a time runs each suite as fast as it runs alone; the small suites add minutes after `styles`' 25. Rejected: weighting the share by package, which needs a weight declared and kept current in every manifest; and raising `styles`' limit, which lengthens the wait on a hung run without making the run any shorter. Builds are not pooled; they run at the `--parallel` width. A variable already set in the environment takes the run out of the budget: packages get that worker count each, and `--parallel` applies as given. CI's browser job does this, because it runs one engine on a machine of its own. Every Playwright config reads `PLAYWRIGHT_WORKERS` except `router`'s, which always runs one. Without the variable, `styles` runs up to four workers, the other configs run two, and `router` stays at one, so a suite run outside `hub` stays close to the same limit.

The budget cannot reach a test that starts heavy work of its own. `apps/docs` builds the whole documentation site inside its unit tests, which costs about 4 GB however few workers it is given.

## Reporting

A run reports what failed. Child output is captured rather than streamed, and a package that passed prints nothing beyond its place in the closing count; a package that failed prints diagnostics under its own heading. A green workspace run is a handful of lines, which is what makes the one red package in it findable.

Captured diagnostic output is limited to 12,000 JavaScript string characters per process, including the omission notice. Oversized output retains its beginning and end, with the omitted-character count and an absolute path to the complete UTF-8 log under `logs/hub/output-*/output.log`. Each shortened result gets its own directory so parallel failures cannot overwrite one another. Logs preserve the original output, including trailing whitespace. If saving a log fails, a warning accompanies the complete output rather than discarding diagnostics. Several failed processes can each produce an excerpt; this is not a run-wide limit.

`--verbose` shows complete output and reports what passed as well, which is the way to inspect output a successful command produced. It streams that output live only when one command holds the terminal; several packages running at once would interleave into a transcript nobody can read, so their output is captured and printed as each one finishes. Repository-wide tools are the exception to the rule above: `lint`, `format`, and `cloc` repeat whatever they wrote, pass or fail, because a linter reports warnings and still exits zero, and keying their output off the exit code would drop the findings the run existed to surface.

A package whose scripts legitimately outlast the default declares its own limit as `codenhub.tools.timeout`, a positive number of seconds, up to about 24 days. It replaces the default for that package's script runs, so one slow package does not lengthen the wait on a hung run in every other. It never overrides the command line: `--timeout` and `--no-timeout` apply to every package as typed. `hub check` reports a malformed value as `scripts/timeout`. `@codenhub/styles` declares one, because its local browser step runs three engines in one run, where CI runs one engine per job, and `@codenhub/docs` declares one, because its browser run builds the whole site before its first test. Rejected: raising the default, which lengthens the wait on a hung run everywhere; and a flag-only workaround, which the documented gate, `pnpm verify`, would still fail without.

A package run whose script is still running when it exceeds its limit is killed, together with every process it started: a script runs under a shell, and it is the shell's children that hold the output open, so killing the shell alone would leave the run waiting on them. When the script has already exited but a process it left behind still holds its output pipes, the run is reported with the script's own result once the limit elapses, and that leftover process is not stopped, because it can no longer be found through the script that started it. Reporting it as timed out would misreport a script that finished well inside the limit; waiting for the leftover process would leave the call without an upper bound, which is what the limit is for; and a grace period after exit would be a new timing constant that either truncates slow output or waits needlessly. On Windows `taskkill` ends the tree; elsewhere the tree is read from one `ps` snapshot taken just before the kill, so a process started after that instant is not in it and can outlive the run. This is what keeps one hanging browser-test worker from blocking a whole workspace run. Interactive `dev`, `debug`, `demo`, `preview`, `dev:ui`, and watch commands stream through one attached terminal and have no timeout or output cap. Native machine-readable results such as `check --json` and `list --json` are not shortened; a captured run requested with `--json` also preserves its complete output. Valid JSON emitted by an underlying tool remains complete even without a hub flag.

## Machine-readable output

`hub list`, `hub info`, `hub optimize`, `hub servers`, `hub stop`, `hub check`, `hub release` (its readiness report), and `hub deploy:affected` print one JSON object with `--json`, the same shape for every command, so a script, an agent, or `apps/dev` reads any of them the same way:

```json
{
  "command": "info",
  "outcome": "passed",
  "results": [{ "package": "@codenhub/error" }],
  "schemaVersion": 1,
  "selection": ["@codenhub/error"]
}
```

- `schemaVersion` is raised when a field is removed or changes meaning, never when one is added. A consumer reading the `hub` of another branch tells from it which fields to expect.
- `command` is the command as typed.
- `selection` names the packages the selectors resolved to, in the order the command used them; a command that selects no package, such as `deploy:affected`, leaves it empty.
- `outcome` is `passed` or `failed`, the same answer as the exit code.
- `results` holds one entry per package, or per item for a command that selects none. Each command defines its entries.
- `error` is present only when the command failed before producing results, and says why.

A selection that matches no package prints the object with empty `results` and `passed`, rather than nothing. A command that fails before it can print its result, such as one whose target names no package, whose command line cannot be read, or that refuses the combination of flags it was given, prints the object with `failed`, empty `results` and `selection`, and the reason in `error`; standard error still carries the reason for a person reading the terminal. The shape is `MachineResult` in `packages/tools/src/reporting/machine-output.ts`. Every other command still prints its own output, or the underlying tool's, with `--json`, until it moves to this shape.

### Events

`--events` reports a run while it happens rather than when it ends: standard output carries one JSON object per line and nothing else, so a program can show each package's progress and output live. Package scripts such as `build`, `test`, and `test:browser`, and `typecheck`, `format`, `lint`, `cloc`, `check`, and `verify` support it; any other command refuses it, and `--json` with `--events` is refused, since each makes standard output its own format.

```json
{"schemaVersion":1,"event":"package-start","package":"@codenhub/kbd","script":"test"}
{"schemaVersion":1,"event":"output","package":"@codenhub/kbd","stream":"stdout","text":" ✓ src/kbd.test.ts (12 tests)\n"}
{"schemaVersion":1,"event":"package-end","package":"@codenhub/kbd","script":"test","status":"passed","durationMs":2140}
{"schemaVersion":1,"event":"end","command":"test","outcome":"passed"}
```

- `log` is a line of the report a person would read, with its `level`: `step`, `info`, `detail`, `warn`, or `error`. Failures, including a command line that cannot be read, arrive as `error` lines.
- `output` is a chunk a child process printed, as it printed it, with the `stream` it came from and the `package` it runs for, when it runs for one. A chunk need not end at a line break. Packages that run at once interleave their chunks, each naming its own package; a type-check batch covering several packages names none, since each diagnostic names its file.
- `package-start` and `package-end` bracket a package's script, including the builds that run first, so a run of `test` reports `build` and then `test` for a package. `status` is `passed`, `failed`, `timed-out`, or `skipped`: a package an earlier failure kept from starting, under `--bail` or among the builds, which always stop at the first failure, or a package of a failed type-check batch that no diagnostic names. When the builds fail, the script itself does not run, and its packages report nothing.
- `summary` holds the rows of the table a terminal run prints for what did not pass.
- `end` is the last line of a run that ends on its own, failed or not. A run that is stopped from outside, by a signal or `taskkill`, or that crashes before it can report, ends without one, so a reader takes a stream that closes without `end` as a run that did not finish. `command` is the command as typed, empty when the command line could not be read, and `outcome` is the same answer as the exit code.

`schemaVersion` follows the rule of the machine-readable result above. A run with `--events` never lets a child write to the terminal, so its output is never shortened and nothing a child prints breaks the line format; a child that would have streamed to the terminal, such as one asked for with `--fix` or `--verbose`, has its output sent as events instead. The shapes are `HubEvent` in `packages/tools/src/reporting/events.ts`.

## Package optimization

Run `pnpm hub optimize error`, `pnpm hub optimize jwt --size-only`, or `pnpm hub optimize validation --json` on trusted local code. The command runs the selected packages' build scripts and loads their optional `optimize.mjs` workloads with your permissions. Use `--size-only` to run bundle and candidate search (including application entries) without executing workload timings, or `--dry-run` to inspect the selection without executing either. `--size-only` cannot be combined with `--browser`. It stops before building at an argument it does not recognize, such as `--browser=false` or a misspelled flag. Packages without a build or JavaScript entry are skipped.

The command needs Git, `tar` and an installed workspace. It unpacks the package and root TypeScript config from the merge base with `main` (or `--base=<ref>`) and copies their working files, including untracked files Git does not ignore, into separate temporary directories, building both in parallel — or once when those paths have no diff against the base. Both builds use the current installation through linked `node_modules` directories. A comparison isolates package changes under the same dependencies. It cannot reproduce historical dependency changes or builds that need other checkout files. The temporary directories are removed after success or failure. Entries larger than 1 MiB minified skip the transformation search and measure Brotli at quality 4 instead of 11.

The first comparison in each entry measures the working tree against the base. Each proposed purity annotation, declaration-graph split, repeated-data factoring, constant evaluation, private-member mangling, embedded-literal minification, invariant hoist or combination then compares against the working tree. Read the import rows separately because consumers can share code. The command reports hypotheses for a maintainer to test in source. It never edits the package, updates `size.json` or changes the release gate.

A package whose `sideEffects` would let bundlers keep every script, because it declares nothing or lists anything but stylesheets, gets no `pure` or `split` search, but still runs the side-effect-independent passes (`factor`, `evaluate`, `mangle-private`, `minify-embedded`, `hoist`). Alongside them, a `side-effect-free` candidate shows what declaring `sideEffects: false` would save each import and lists in `declarations` the package modules that would stop running on import, including one that only imports a dependency for its effects. Read those modules first: one that registers a custom element or a global breaks when it stops running.

Run `pnpm hub optimize validation --app=packages/validation/optimize/signup.mjs --json` to include a trusted ESM application alongside the package examples. Supply one absolute or workspace-relative file that Rolldown can bundle directly. The optimizer uses the same app for both builds and resolves imports of the selected package and its subpaths against each build. It never executes the app. The report omits its path and source. A package can export an `applications` object mapping scenario names to relative entry files from `optimize.mjs`.

ErrorKit's example loads Supabase names first and the registry on demand. Validation compares one signup schema with ten and tries specializing its direct `string()`, `number()` and `email()` calls. In `applications`, initial and deferred JS add up to total. Shared chunks already count toward one of those groups. Check the compressed deltas too, since separate downloads compress independently. These are size comparisons only. The browser flag runs package workloads separately.

Only `.js` and `.mjs` modules outside dependencies are eligible for zero-argument call specialization. For a TypeScript or JSX application, supply its emitted JavaScript with the package imports preserved.

An application's `duplicates` groups report repeated rendered modules across installed packages in both builds. Check the package versions and which chunks load together before investigating a shared dependency. Estimated extra bytes are already part of the measured totals. A shared implementation can have different initialization or state, so the optimizer never combines these modules automatically.

Consumer sizes exclude peer dependencies. If a workload retains a peer import, the optimizer bundles the installed peer into a separate copy for Node and browser trials. Each comparison's `timingPeers` lists those dependencies. Startup then includes their initialization. If a required peer cannot be bundled, the affected timing stays inconclusive.

Node reports estimated allocated bytes per steady call in the separate memory probe when V8 supplies an allocation counter. This includes temporary objects the collector can later free. Retained heap measures what stays live. Compare runs on the same machine and runtime using the settings in `diagnostics.reproducibility`. Missing measurements appear as `null` in JSON.

For a selected combination, `last adds` measures how much the last import adds to the preceding ones. For example, `pnpm hub optimize validation` bundles `string` alone and then `string` with `number`. The difference is the `marginal` field on the combined row in `working`, `baseline` and candidate `sizes`. Select combinations in [`size-imports.json`](specs/packages-bundle-size.md#marginal-cost-of-an-import) to track them in `size.json` from the next release cut. A workload in `optimize.mjs` can reference its entry's list by `combination` instead of repeating the names. Workloads that supply their own `names` still run, but only the data file selects what the release records.

Use `pnpm hub optimize validation --browser` to run the package's workloads in headless Chromium, Firefox and WebKit. The command checks the Playwright cache and installs missing engines. The default run uses Node. A browser fixture must work as a self-contained ESM module without Node imports. Browser launches can take several minutes. Add `--json` to keep each engine's version and raw samples. A browser that cannot load the emitted module or resolve a timing leaves that evidence inconclusive.

The JSON result includes a versioned report per measured package. Each entry holds the sizes, import changes and candidate measurements. Its timings include fresh-process controls and paired samples when a workload's emitted code changed. A successful command means the analysis ran. A candidate can still be rejected or have inconclusive evidence. [Package optimization](../packages/optimizer/docs/internal/optimization.md) explains how to interpret the measurements and their limits.

## Package info

`hub info` reports what each selected package is, in one place, by the rules this branch's `hub` applies elsewhere:

```sh
pnpm hub info error
pnpm hub info --json --registry
```

For each package it reports the manifest version, `description`, and `homepage`, whether it is public, its `codenhub` metadata with defaults applied (status, label, slug, whether catalogs list it, logo, demo address, documented versions), and whether it is on the documentation site. It also reports the development environments it can start (`dev`, `debug`, and `demo`, as `docs/specs/packages-development.md` names them, and `preview`, which serves a site's production build), its translated documents and which have fallen behind their English, with the English each follows, the documentation files `hub check` requires that it lacks, and everything `size.json` records, each export's cost and the bytes per source file included. For a public package, it adds the release position: the newest release tag, the commits that touched the package's directory since, as `hub release --unreleased` lists them, with their hash, date, and subject, and whether the version was raised past that tag. It reports everything it reads, so a consumer never needs a second source for a fact `hub` already holds.

It reads local release tags without fetching them, so it is quick enough to run whenever a view opens; `hub release --unreleased` fetches first and is the answer to trust before a release. It asks npm which version `latest` serves only with `--registry`, because the registry is slow, rate-limits requests, and is unreachable offline. A lookup that npm does not answer within 30 seconds is reported as unavailable, saying so, rather than waiting on npm's own retries, which last minutes on a stalled network; `hub release` bounds its version check the same way, and every fetch of release tags from `origin` to two minutes, after which it fails like a fetch that could not reach `origin`.

A fact that cannot be read is reported as unavailable, with the reason in the package's `errors`, and the others are still reported. The run then fails, so a script notices. The entries are `PackageInfo` in `packages/tools/src/workspace/package-info.ts`.

## Servers

`hub servers` lists the development servers running on this machine, in every worktree, and `hub stop` stops one of them with every process it started:

```sh
pnpm hub servers
pnpm hub servers --json
pnpm hub stop 28848
```

A server started with `hub dev`, `hub debug`, `hub demo`, `hub preview`, or `hub dev:ui` is recorded while it runs, under the repository's shared Git directory, so every worktree sees it. The builds of its dependencies that run first are not. The record is removed when the server exits, and when `hub` itself is interrupted, by Ctrl+C, Ctrl+Break, a closed terminal, or a signal to stop; `hub` then exits with 128 plus the signal's number, as it would have without the record. Elsewhere than on Windows, it stops the server's process tree before removing the record, as `hub stop` would, since a signal sent to `hub` alone, such as `kill <pid>`, does not reach the server, which would keep running without its record. On Windows these signals are console events the server receives itself. Ending `hub` by force there, with `Stop-Process -Force` or the task manager, cannot be noticed: it ends `hub` and the shell it started, but the server under them keeps running, its record is removed as stale on the next listing, and it is listed again as found once it listens, from where `hub stop` stops it. A record whose process ID now belongs to a process that started after the record was written, which is how a reused ID shows, is not listed and is removed, so `hub stop` never stops the process that took the ID. The list adds every Node process listening on a port, which catches servers started any other way, and names the worktree whose path its command line contains. Its ports are the ones it listens on now, not the ones its configuration asks for, since a server whose port is taken moves to the next free one. Processes other than Node, such as a database, are never listed, and `hub stop` refuses a process ID the list does not show. A Node process found listening whose command line names no worktree is listed, under "worktree unknown", but `hub stop` refuses it too, with the reason in its error: it may be another project's server or a program started for something else, and nothing in the listing says it is this repository's. `hub stop` marks a recorded server as stopping before it stops it, so the `hub` that started it says the server was stopped by `hub stop`, reports it as passed in its summary and its events, and exits with 0, rather than reporting the failure a stopped process otherwise reads as; that `hub` then removes the record. `hub stop` stops exactly the processes its listing counted in the server's tree, children first, each by its process ID, rather than asking the system to walk the tree again, so it acts on exactly what the listing showed and nothing that started since. (`taskkill /t` does not follow a parent ID a later process took: a process left by an exited parent survived `taskkill /pid <reused ID> /t /f` in two trials, on Windows 11 Home 26300 in December 2026.) On Windows it ends each at once, and elsewhere it asks each to stop and kills what is still running five seconds later. It then waits for all of them to exit: one still running a few seconds after that fails the command, and a recorded server keeps its record. A process the tree starts after the listing is not among them. On Windows the list takes a second or two, since its process list comes from PowerShell.

The entries are `Server` in `packages/tools/src/servers/list.ts`; [the development app's architecture](../apps/dev/docs/internal/architecture.md#servers) records why the list works this way.

## Development app

`apps/dev` is a local page that shows every worktree of the repository, what needs attention in it, and where its packages stand, as [its specification](../apps/dev/docs/internal/spec.md) describes:

```sh
pnpm dev
```

It opens at `http://127.0.0.1:4300`, one instance for the machine: starting it again from another worktree prints the address of the one already running. Every worktree's packages are read with that worktree's own `hub info --json`, so a worktree needs its dependencies installed, and one whose branch predates `hub info` shows why its packages are missing. Its Overview opens the worktree in VS Code, or in Zed when `CODENHUB_EDITOR=zed` is set where the app starts. [Its architecture](../apps/dev/docs/internal/architecture.md) records how it is built and kept to the maintainer. To work on its page alone, `pnpm dev:ui` builds what the page imports and serves it with hot reload over fake data, in scenarios its address chooses with `?scenario=<name>`; [its architecture](../apps/dev/docs/internal/architecture.md#working-on-the-page) lists them.

## Repository-wide tools

`lint`, `format`, and `cloc` run from the repository root over resolved paths rather than once per package. Selecting nothing falls back to the whole repository, which is why `pnpm cloc` needs no argument.

`format` runs two formatters in sequence: `oxfmt` over every resolved path, then Prettier over the Markdown among them. `oxfmt` does not format Markdown, and Prettier is the one holding the `proseWrap` rule `docs/guidelines/documentation.md` sets. Both always run, so a failure in one still surfaces the other's findings or fixes. Tool arguments after `--` reach `oxfmt` only, because Prettier shares none of its flags. Markdown that `.prettierignore` lists, the vendored icon attributions, is left as received. In agent skills (`packages/skills/skills/` and `drafts/`), `.prettierrc.json5` turns off `embeddedLanguageFormatting`, so fenced examples keep their line breaks.

## Browser tests

`hub test` runs unit tests only. Browser suites live behind `hub test:browser`, and `hub test:browser:watch` opens Playwright's UI mode for one package. The split is what keeps the common command fast: `pnpm test error` needs no browser, no server, and no download, while `pnpm test:browser styles` still runs the real thing. `docs/specs/tests.md` owns the rule; `hub check` enforces it, because a `test` script that reaches a browser suite quietly makes every unit run slow again.

Browsers are installed by the tooling rather than by each contributor:

```sh
pnpm hub browsers
pnpm hub browsers styles
pnpm hub browsers --with-deps
```

`hub test:browser` and `hub test:browser:watch` run that install themselves before the tests, so a browser test cannot fail on a machine that simply never downloaded a browser. Playwright verifies its own cache in well under a second, which is why the step runs every time instead of being guarded by a marker file that would claim browsers are present after someone cleared the cache.

Browser suites run several packages at a time like any other script, so a package that starts a server MUST bind a port no other package uses. Two suites sharing a port passed only because the runs were once serialized, and would now race.

A package opts in by declaring `@playwright/test`. Browsers are cached per Playwright version outside the repository, so packages on the same version share one install, and the command only downloads once for all of them. Extra arguments reach Playwright, which is how CI asks for the system libraries a headless browser needs on a runner with `--with-deps`. An install that fails or times out is tried once more before it is reported, since it fails mostly on a download that drops, and a second attempt opens new connections. `--timeout` bounds each attempt, not the pair. A retry cannot recover a stalled `--with-deps` on Linux: Playwright installs those packages through `sudo`, so the timed-out `apt-get` runs on as root, beyond `hub`'s reach, and holds the package lock the second attempt needs. CI avoids the step by running in Playwright's image; `docs/ci.md` explains.

## Asset placement

Coden's brand artwork and fonts are published at [coden.agency/brand](https://coden.agency/brand), which lists every file with its size and SHA-256 in `https://coden.agency/brand/index.json`. The brand says what each file is and how to use it, but nothing about where any consumer places a file — that stays each package's own decision, since a web app, a demo, and a future non-web consumer each place things differently. A package declares exactly which files it needs and exactly where in its own manifest:

```json
"codenhub": {
  "assets": [
    { "from": "favicon/favicon.ico", "to": "public/favicon.ico" },
    { "from": "logo/logo-dark.svg", "to": "public/assets/logo/logo-dark.svg" }
  ]
}
```

`from` is a path below the brand's `assets/`; `to` is relative to the package's own directory. `pnpm hub assets` reads that declaration and syncs it:

```sh
pnpm hub assets
pnpm hub assets demo
```

It is the one place brand files are fetched from, so every consumer reuses the same implementation instead of carrying its own download script. `build` and `dev` run it automatically through their `prepare` step for any package that declares `codenhub.assets`, so a package's own scripts need no `predev`/`prebuild` step of their own. The brand is read live, never from a pinned copy: every declared file is downloaded and checked against the index's size and SHA-256 before anything on disk changes. A destination is remembered per package, with the `from` it was written from (a gitignored `.codenhub-assets.json` beside its manifest), so a later run can tell a file it placed apart from one it never touched — that is what lets a dropped entry's old file be removed without risking anything the mechanism did not itself place. Sync fails before changing files when a destination already exists without that ownership record, the brand does not publish a declared source, a download does not match the index, or a destination escapes the package through a symbolic link.

When the brand cannot be reached, through a network failure, a timeout, or a server error, and every declared destination is still on disk as an earlier run placed it from the same `from`, the sync keeps those files, still removes any it placed for an entry no longer declared, warns, and succeeds, so work goes on offline. A fresh checkout has nothing to keep, so it fails: a package that declares `codenhub.assets` needs the network for its first build. Every other failure, such as a missing file, a malformed index, or a mismatched download, fails regardless, because waiting does not fix it. `hub check` validates that the brand publishes every declared `from`, and reports an unreachable brand as an `assets/brand-unreachable` warning.

## Creating a package

`hub new <name>` scaffolds a public package under `packages/<name>`:

```sh
pnpm hub new store --description="Typed localStorage-backed state stores."
```

It writes the manifest, `tsconfig.json`, `README.md`, `llms.txt`, `docs/index.md`, `docs/.npmignore`, a source entrypoint, and a test, then compiles `llms-full.txt` from the surfaces it just wrote. The result passes `pnpm verify` and every check rule on its first run, so the author edits prose instead of hunting for the fields and surfaces a package is required to have. Everything a human should write is marked `TODO`.

The scope comes from the workspace rather than a constant, and a new package always starts `experimental`: promoting it is a deliberate act that has to update the README notice at the same time.

Two things the scaffold deliberately leaves out. It writes no `LICENSE`, because a license file is a legal artifact rather than boilerplate — the manifest declares Apache-2.0, the command says to add the file, and `hub check` warns until it exists. And it never writes into a directory that already exists, because overwriting a package would destroy work no check could recover.

`hub new` is the one command that does not resolve its argument to an existing package. Selectors are resolved before a command runs, which cannot work for a name the workspace does not contain yet, so it reads the raw tokens instead.

## Verification

`hub verify` runs `format`, `lint`, `build`, `typecheck`, `test`, `test:browser`, and `check` in that order and stops at the first failure. The order is by cost: the cheapest step that is most likely to fail on a fresh change runs first, browser tests follow the unit tests because a unit failure answers the same question far sooner, and a compliance report is only worth reading once the code it describes compiles and passes. Steps that never ran are reported as skipped rather than omitted, so the summary always accounts for all seven. A step that had nothing to run, because no selected package defines its script, is reported as skipped too: it passed nothing.

`build` is a step of the run rather than a prerequisite of the three steps that need one. Left to each of them it builds the same packages three times, because no later step can tell that an earlier one already produced what it needs. Running it once and telling the rest the output is there is the same work done once. `--no-build` drops the step and leaves every other step to find its own build output, and `--skip=build` does the same.

`--skip=<steps>` leaves steps out, and they are still listed in the summary so a partial run never reads as a full one. CI uses it to hand the browser step to the job that owns it:

```sh
pnpm verify --skip=test:browser
pnpm verify --skip=test:browser,check error
```

Tool arguments are not forwarded, because the steps run different executables and no argument could mean the same thing to all of them. Selection and every other option still apply, so `hub verify error` verifies one package and `hub verify --changed` verifies a branch.

## Git hooks

The hooks live in `.githooks/` and run no `hub` command: `pre-commit` calls `oxfmt`, Prettier, and `oxlint` on the staged files directly. [Workspace](workspace.md#git-hooks) records what each hook checks and why it does that much and no more.

## Hosted previews

`hub preview:deploy docs` builds the documentation site and uploads it as a new Worker version without deploying it, printing a preview URL for that version. Pass an alias to get a stable readable URL instead of a per-version one:

```sh
pnpm hub preview:deploy docs
pnpm hub preview:deploy docs -- --preview-alias staging
```

The alias needs the `--` separator. A value after a bare flag would otherwise be read as a target, since that is what a bare word after the command name means everywhere else.

`demo` works the same way, against the second Cloudflare project:

```sh
pnpm hub preview:deploy demo
```

It exists because neither deployment builds branches. Both Cloudflare projects build the production branch only, so a preview is something a maintainer asks for rather than something every push produces. `docs/ci.md` covers that side. The upload runs from the maintainer's machine against their own `wrangler` login, which is why it stays out of CI and needs no repository credentials.

`preview` and `preview:deploy` are different things: `preview` runs `wrangler dev` locally against the built output, while `preview:deploy` puts a version on Cloudflare that other people can open.

## Deployed sites

`hub deploy:affected` prints the deployed sites, one directory name per line (`www`, `docs`, `demo`), that the changes since a commit can affect. It compares the same way `--changed` does, committed changes and the working tree, and selects by the workspace dependency graph rather than by package:

```sh
pnpm hub deploy:affected --changed=origin/main
pnpm hub deploy:affected --changed=HEAD~3 --json
```

`--changed` is required; bare, it compares with `main`, as it does for every command. A ref that names no commit fails the command: elsewhere `--changed` falls back to working-tree changes alone when its ref is missing, and here that would leave out every committed change, so a clean checkout would print no site, which reads as nothing to deploy. `--json` lists the sites as the `results` of the [machine-readable result](#machine-readable-output). `.github/workflows/deploy.yml` runs it on each push to `main` with the commit the push started from; [CI](ci.md), "Deployments", owns which paths affect which site and why.

## Release preflight

`hub release` reports whether the selected packages could be published. It runs `verify` first, then checks the five preconditions a build and a test run cannot answer: whether the local version is ahead of the registry, whether the package has uncommitted changes, whether `npm pack --dry-run` includes every file the manifest's entry points name, whether every translation is current, and whether `size.json` matches the build. A wildcard subpath export such as `./data/*` is satisfied when the tarball carries at least one file its pattern matches.

The `size` precondition is `hub publish`'s own, described below, so "ready to publish" means `hub publish` will accept the package; without it, a report could call ready a package whose publish then failed, after it was tagged. It rebuilds each package, so it runs after the other preconditions and one package at a time.

The `translation` precondition blocks a package with a stale translation: a `README.<locale>.md` or `docs/<locale>/` document whose `source` is not the `git hash-object` blob ID of the English file it translates. `hub check` only warns about one, so a change to an English page can merge before its translation follows; a release is where a translation reaches readers, so it is where staleness stops (`docs/specs/packages-translations.md`, "Drift"). A translation whose `source` is missing or malformed blocks too, because it cannot be shown current. When git cannot hash the files, the precondition is unresolved, which `hub publish` treats as a blocker like any other.

```sh
pnpm hub release error
pnpm hub release --skip-verify
```

It writes nothing, tags nothing, and publishes nothing. `hub publish` below is what publishes; this is the command you run while deciding whether to.

A precondition that cannot be resolved, such as a tarball npm refused to build, is reported as unresolved rather than as ready. A blocker fails the run; an unresolved check does not, because "npm is unavailable" is not the same claim as "this package must not ship".

The version check treats only npm's own "not found" answer (`E404` in the `--json` error on stdout) as an unpublished name, which is ready as the first release. Any other failed lookup, such as offline, a registry error, or a timeout, is reported as unresolved, because a failed lookup is not evidence that nothing is published. Rejected: reporting a failed lookup as blocked, since a failed lookup does not show that the version is published, and blocking on it would fail every offline run; keeping every failure ready, which reports an already-published version as ready on an offline run.

`--skip-verify` reports readiness without the verification step, which is what you want while fixing one blocker at a time.

Each package's report ends with what to do next, worked out from its release tags, which it fetches from `origin` first as `--cut` does, falling back to local tags with a warning. A version that already has its tag is released, so the next step is to cut a new one; a blocked package's next step is to fix each blocker; otherwise it is to merge the version and tag the merge, or, for a first release, to tag it and publish it by hand, as [Cutting a release](#cutting-a-release) prints.

```sh
pnpm hub release error --skip-verify --json
```

With `--json` it prints the [machine-readable result](#machine-readable-output): for each package, its version and location, every precondition with its status and detail, the next step as a `stage` (`cut`, `fix`, `tag`, or `unknown` when git cannot list the tags) and its `steps`, and its size: everything the build measured now, the newest release tag, and the `size.json` that tag carries, so a consumer can show what the package gained since its last release. The size check builds and measures the package even when `size.json` is missing or unreadable, so the measurement is there whenever the build succeeds. `--json` needs `--skip-verify`, since verification prints its own output and would break the JSON; run `pnpm hub verify` on its own for that.

### Cutting a release

`hub release --cut=<version|major|minor|patch>` raises one package's version and scaffolds the changelog entry that documents it:

```sh
pnpm hub release error --cut=minor
pnpm hub release error --cut=0.4.0
```

It rewrites the manifest `version` field in place, leaving the rest of the file byte-identical rather than round-tripping it through a parser that would reformat what `oxfmt` owns. It then runs the package's `build` script and measures every JavaScript `exports` entrypoint with rolldown — restoring the manifest if the build or bundle fails so the working tree stays untouched — and writes `docs/changelog/<version>.md`, adds the link to `docs/changelog/index.md` (creating both when the package keeps no changelog yet), and writes `size.json` at the package root, which the release commit carries. `docs/specs/packages-bundle-size.md` defines what is measured and why. It names exactly one package: releasing is per-package, and an implicit selection is refused.

It commits nothing and tags nothing, and the page it writes is deliberately unfinished. What changed for a consumer is the one part of a release no tool can derive, so the page carries a `TODO` description and the Keep a Changelog headings with `TODO` bullets, and the command prints the steps that follow: fill the page in, run `pnpm generate` and commit, then tag the merge. For a package with no release tag yet, the last step is the first-release procedure in [CONTRIBUTING](../CONTRIBUTING.md#releasing) instead: tag the merge and run `hub publish` from your machine, then push the tag once npm has the version. A cut that committed itself would publish a changelog saying nothing, which is worse than no changelog at all.

Asking for the version the manifest already declares, `--cut=0.4.0` on a manifest at `0.4.0`, re-cuts it: while that version has no release tag, the package is measured again and only `size.json` is rewritten. That is how a cut that went stale before its tag, through a rebase or a change to something it bundles, is recorded again; the `size` compliance rule below reports when one is needed. The manifest and changelog are left as they are, so a package that keeps no changelog is not opted into one. Once the tag exists the version is released and the re-cut is refused. It fetches tags from `origin` before checking, since a clone without the tag would otherwise re-record a released version or take a released package for a first release; offline, it warns and checks local tags.

The `changelog` compliance rule below is the other half. `--cut` makes the entry easy to write; the rule makes it impossible to skip.

### What the next release carries

`hub release --unreleased` lists, for each selected public package, the commits that touched its directory since its newest release tag:

```sh
pnpm hub release --unreleased
pnpm hub release error --unreleased
```

It answers "what is shipping next" from git, so there is no file to keep current and nothing for two pull requests to conflict over. That is why the repository keeps no running "Unreleased" changelog page (`docs/specs/packages-changelog.md`) and does not use Changesets (`docs/roadmap.md`, "Not Planned").

The newest tag counts pre-releases, because a commit that went out in `0.3.0-beta.1` is not waiting for a release. A package with no tag is reported as never released, with its whole history. Merge commits are left out, since each one repeats the commits it merges. A change made outside the package's directory, such as a catalog bump in `pnpm-workspace.yaml`, is not listed even when it reaches the package.

It fetches release tags from `origin` first, because a stale local tag list would report commits that already shipped; when the fetch fails it warns and reports against local tags. It refuses a shallow clone, whose history stops short without `git log` failing; `git fetch --unshallow` completes it. It reads tags and history only, so it skips `verify` and the preflight, and it cannot be combined with `--cut`. It reports from `HEAD`, so on a feature branch the list includes that branch's commits.

### Trying a fix before its release

A fix merged to `main` reaches an app that installs from npm only once the package is released. When the app that found the defect should confirm the fix first, there are two ways to put it in the app's hands before a stable release.

To confirm one fix in one app, install a tarball, which leaves nothing behind on npm. The app installs the `.tgz` file by path, and goes back to a released version once one carries the fix:

```sh
pnpm hub build error
cd packages/error && pnpm pack
```

To let more than one app, or more than one person, try it, cut a pre-release: an ordinary release with a SemVer suffix, cut and tagged as [Contributing](../CONTRIBUTING.md#releasing) describes:

```sh
pnpm hub release error --cut=0.3.1-beta.1
```

A pre-release publishes under the `next` dist-tag, so `npm install` without a version and the documentation site keep the current stable release. An app opts in with `pnpm add @codenhub/error@next` or the exact version. Each pre-release still uses up its version number on npm, and a package that keeps a changelog gets a page for it. The stable release that follows is cut with its explicit version, `--cut=0.3.1`.

## Publishing

`hub publish` is the only command in the repository that does something irreversible, and it is shaped around that. A version can be deprecated but never replaced, so the command refuses far more than it accepts.

```sh
pnpm hub publish error
pnpm hub publish --from-tag=@codenhub/error@0.3.0
pnpm hub publish error --dry-run
```

It names its target one of two ways. `--from-tag=<tag>` reads a release tag of the form `<package name>@<version>` and resolves it to that package, refusing the run when the version in the tag is not the version in the manifest — that equality is what makes a tag an authorization rather than a label. The value has to be joined with `=`, because a bare `@codenhub/error@0.3.0` would otherwise be read as a package selector. Without a tag, the packages come from the selectors, and an implicit selection is refused outright: `pnpm hub publish` on its own would mean "publish the whole workspace".

A tag whose version npm already has is answered with success and nothing else: no verification, no preflight, no publish. That is what the tag of a manually published first release looks like when it reaches the workflow, and failing it would only stop the rest of the workflow from recording a release that already happened. A selector naming an already-published version is still refused, by the `version` precondition below.

It then runs `verify` for those packages, runs the same preflight `hub release` reports plus two preconditions of its own, and only publishes when every precondition is `ready`. The first is `tag`: the release tag `<package name>@<version>` must exist and name the commit being published, because every version on npm must have one (`docs/specs/packages-releases.md`, "Who publishes"). In the workflow the tag is what was checked out, so it passes by construction; on a maintainer's machine it means tagging before publishing, and the command prints the `git push` for the tag once the version is on npm. The second, `size`, builds the package again and re-measures it, and blocks when `size.json` is missing, unreadable, or disagrees with the build in the bundler version or in any of the [deterministic measurements](specs/packages-bundle-size.md#what-sizejson-records), including recorded import combinations. Gzip lengths can differ between CPUs for identical bytes and are excluded from comparison. The `tarball` precondition, in both commands, also blocks a release whose tarball would include `size.json`. Where it differs from the report is that an unresolved precondition blocks a publish even though it only warns in `hub release`. A report may leave a question open for a person to answer; a publish cannot, because by the time anyone reads the answer the version is on the registry for good.

A package is published in three steps: its `prepublishOnly` script, then `pnpm pack`, then `npm publish` on the tarball that produced. Neither tool can do the whole job. `npm publish` on a directory ships the manifest as written, and a `workspace:*` or `catalog:` range reaching the registry verbatim makes the version impossible to install; `pnpm pack` rewrites those ranges to the versions they resolve to, and packs the same files `npm pack` would. pnpm cannot do the OIDC exchange trusted publishing depends on, so npm still does the publish. A tarball publish runs none of the package's lifecycle scripts, which is why `prepublishOnly` is run explicitly first.

A normal release publishes under npm's `latest` dist-tag. A pre-release version — one with a `-beta.1`, `-rc.0`, or similar suffix — publishes under `next` instead, because `npm publish` would otherwise move `latest` to it and make it the version `npm install` resolves. The tag is derived from the version alone, so nothing extra is passed on the command line.

`--dry-run` prints what it would run after a real preflight, so the checks are genuine and only the publish is not. `--skip-verify` behaves as it does for `hub release`.

Authentication is never configured here. In `.github/workflows/publish.yml` it comes from npm trusted publishing, which exchanges the job's OIDC token for a short-lived credential; on a maintainer's machine it comes from their own `npm login`. No npm token exists in this repository. No `--provenance` flag is passed either: trusted publishing attaches provenance on its own, and the flag is rejected outside a supported CI provider, so passing it would buy nothing in the workflow and break the same command locally.

`npm publish` is the one step that runs with the terminal handed to it and no `--timeout`; `prepublishOnly` and `pnpm pack` are captured and timed like any other step. A maintainer's account with two-factor authentication makes npm open a browser sign-in or ask for a one-time code, and it can only wait for either when it has a terminal: with its output piped it answers `EOTP` and exits at once, and a timeout would cut a slow sign-in short. Nothing prompts in the workflow, where the job's own time limit bounds the step. npm's output, its errors included, therefore appears as npm prints it rather than in hub's failure report, which points back to it. To skip the browser, export `npm_config_otp=<code>` before running the command; npm reads it like its own `--otp` flag.

After a successful publish it reads the version npm serves back and reports it, which is the confirmation `docs/specs/packages-releases.md` asks for. That read is a report and never a gate. A version npm accepted can stay unreadable for minutes, while registry metadata propagates or while npm's automated review holds it — the package's versions page on npmjs.com shows it as "Validating" meanwhile, and the command prints that page's URL. A version that has not appeared yet means "look again later", not "the publish failed".

## Issue labels

`hub labels` creates or updates the repository's GitHub labels through `gh`, which must be installed and authenticated. It resolves the repository from the checkout once and passes it to every call with `--repo`, ignoring `GH_REPO`, so a value exported for other work cannot send these labels to another repository. The list is `.github/labels.json` plus one `pkg:<unscoped name>` label per workspace package and one `app:<directory>` label per app, derived on every run. A package nested inside another, such as `packages/icons/demo`, belongs to its parent and gets none. `CONTRIBUTING.md` says what each group means.

Every label is written with `gh label create --force`, so a run is safe to repeat and updates colors and descriptions in place. It never deletes one: deleting a label strips it from every issue that carries it, so a label on GitHub that the list no longer has is reported for a maintainer to remove by hand. `--dry-run` prints the `gh` commands without running them.

## Stamping translations

`hub translations:stamp` records, in each translation of the selected packages, the blob ID of the English file as it stands now: the `source` that [package translations](specs/packages-translations.md#drift) compares with the English to tell whether a translation is stale. It records a translation you have already brought up to date; it does not translate, and stamping one whose content still says what an older English said publishes it as current. It stamps a stale translation only when the translation check would then accept it, so one whose headings, `order`, or `curated` still differ from the English is left stale, as is one with no `source`, and the run fails naming each. A path selector narrows it to the translations under that path, or of the English file it names. `--dry-run` reports what it would stamp, and `--json` prints one result per translation.

## Cleaning

`hub clean` removes `dist`, `coverage`, `test-results`, and `.astro` only when they are a direct child of a package root. The package roots of a selected package are its own directory and the directory of every workspace package nested below it, so `hub clean icons` also removes `packages/icons/demo/dist` when `demo` is a workspace package. It removes every `*.tsbuildinfo` at any depth below the selected package. The compiler's records go with the output they describe: left behind, they would tell the next type-check that projects whose declarations have just been deleted are still up to date. It stops at each artifact it finds rather than descending into it, and it never touches `node_modules`: dependencies belong to the package manager, and removing them turns a seconds-long cleanup into a reinstall.

A directory with one of those names anywhere else is source and is kept, and the search continues inside it for `*.tsbuildinfo` records. A directory name is not evidence of a build artifact by itself: matched at any depth, it would remove a source folder such as `packages/error/src/coverage` along with the real output. Every artifact the workspace's tools produce lands at a package root, so the name is checked there and nowhere else.

Two alternatives were rejected. Skipping whatever git tracks still deletes a source folder that is new and not yet tracked. Keeping the deep search keeps the silent loss of source.

The cost is that an artifact directory below a package root that is not itself a workspace package, such as a `dist` inside a non-package `playground`, is not removed.

## Compliance checks

`hub check` reads each selected package and reports it against `docs/specs/packages-lifecycle.md`, `docs/specs/packages-documentation.md`, and `docs/specs/packages-translations.md`. Every package is inspected before anything is printed, so one non-compliant package cannot hide the rest.

Findings carry a `<rule>/<detail>` code and a severity. Only `error` findings fail the run; `warning` covers SHOULD-level rules such as the recommended `license`, `repository`, `homepage`, and `keywords` metadata. `pnpm check --json` prints the codes.

| Rule                  | Checks                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata`            | Required and recommended manifest fields, the `homepage` value, and the LICENSE file, of published packages.                                                    |
| `scripts`             | Required scripts, a self-contained `prepublishOnly`, no chained builds, browser tests kept out of the unit scripts, and a well-formed `codenhub.tools.timeout`. |
| `engines`             | A declared `engines.node` is a lower bound within the pinned Node.js major, and the README and public docs state it.                                            |
| `dependencies`        | Declared where used, in the right field, with catalog ranges and no cycles.                                                                                     |
| `exports`             | Import paths shown in the README and public docs are declared in `exports`.                                                                                     |
| `documentation`       | Required surfaces, frontmatter, single H1, link targets, and slug uniqueness.                                                                                   |
| `docs-versions`       | Each `codenhub.docs.versions` entry matches a stable release tag; an entry that matches none is a warning.                                                      |
| `undocumented-export` | JSDoc/TSDoc presence on top-level typed package exports, following declaration barrels.                                                                         |
| `llms-full`           | `llms-full.txt` still matches the documents it compiles.                                                                                                        |
| `readme`              | README status notices agree with `codenhub.status`, and the License section links a shipped LICENSE file.                                                       |
| `changelog`           | A package that keeps an earlier release has a changelog, which documents, dates, describes, and links the version.                                              |
| `translation`         | Translations mirror an English file in a listed locale, record a valid `source`, keep its structure, and are current; an `active` package has them all.         |
| `size`                | A version awaiting its release tag carries a `size.json` that matches its build.                                                                                |
| `assets`              | `codenhub.assets` entries name files `coden.agency/brand` publishes.                                                                                            |

The `metadata` rule warns with `metadata/<field>` for each recommended field a published package leaves out, an empty `keywords` list included, and with `metadata/homepage-mismatch` when `homepage` is not the URL "Package metadata" in `docs/specs/packages-lifecycle.md` gives for the package's `listed` value and slug: `https://codenhub.dev/packages/<slug>/` for a listed package, and its directory on GitHub for an unlisted one. The `readme` rule warns with `readme/license-link` when the package ships a `LICENSE` file and the README `License` section does not link it, as `docs/specs/packages-readme.md` asks.

The `documentation` rule also reports `documentation/legacy-metadata` when a package declares identity (`label`, `status`, and the other fields `docs/specs/packages-metadata.md` lists) inside `codenhub.docs` instead of on `codenhub`, and `documentation/missing-logo` when `codenhub.logo` names no file in the package.

The `undocumented-export` rule reports `undocumented-export/missing-jsdoc` errors for top-level declarations exposed through `exports` subpaths with type targets. It applies to public packages and private packages with `codenhub.docs`, skips `./package.json`, expands typed wildcard subpaths, and follows re-export aliases to the original declaration before checking for JSDoc/TSDoc. It reads emitted declarations when available and otherwise emits declarations in memory with the TypeScript compiler API. It does not run TypeDoc. Run a build after source changes to keep on-disk declarations current; `hub verify` and PR CI already build before checking. Missing documentation fails the check. Unresolvable declaration dependencies, wildcards that match nothing, and generated targets that need a package build first report `undocumented-export/unresolved-export` warnings. The one exception is a typed export target whose file does not exist once `dist/` exists, which is an `error`: its message names a stale build as the usual cause and a rebuild as the first step to try. Class and interface members and documentation quality remain review responsibilities. Source documentation coverage belongs to this rule alone; the `reference` rule checks generated-page correctness.

That case is an `error` because, after a build, a typed target that does not exist is never legitimate, since it is a typo or a file the build does not produce. CI builds before it checks, so a warning would let a package whose `exports` point at nothing pass the gate. Rejected: keeping every unresolved export a warning, for that reason; and making every one an error, because a bare `pnpm check` on a fresh clone builds nothing and would fail on every generated target. The cost is that, with a stale `dist/`, adding an export and running `pnpm check` without rebuilding is an error. `hub verify` and CI build first, so only a bare local `check` is affected, and its message says what to run.

Typed export targets include `.d.ts`, `.d.mts`, and `.d.cts`; missing CommonJS declarations can be emitted from `.cts` sources. A namespace re-export such as `export * as utilities from "./utilities.js"` is documented on that export declaration. Its members are not checked as top-level exports, and subsequent barrel aliases follow back to that namespace declaration.

The `changelog` rule applies to every public package. A package without `docs/changelog/` gets `changelog/required` once the documentation site keeps an earlier release of it, through `codenhub.docs.versions` or the from-1.0 major rule, read from local release tags as the `docs-versions` rule reads them; otherwise it gets nothing, because `docs/specs/packages-changelog.md` keeps the changelog optional until then. What it enforces for a package that has one is the part that is never optional: `changelog/missing-index` when `docs/changelog/` has no `index.md`, which is what publishes the version pages, `changelog/missing-entry` when the manifest version has no page, and `changelog/unlinked-entry` when it has one the curated `index.md` does not link, which on the documentation site means no route, no navigation entry, and no search result. `changelog/missing-date` and `changelog/missing-description` report a current version page without the frontmatter the spec requires, counting a description `--cut` left as a `TODO` as missing, and `changelog/unfinished-entry` reports a `- TODO` bullet `--cut` left in the body. Only the current version is checked — the spec permits dropping an older version's link deliberately, and this rule leaves that alone. It is what makes a version bump and the document describing it land in the same change; without it, a released version a consumer cannot read about is invisible until someone goes looking.

The `translation` rule applies to every documented package. Its checks of existing translations run once a package has a `README.<locale>.md` or a `docs/<locale>/` area; `translation/missing`, described below, also reports an `active` package that has none. A locale is recognized by its shape, a two-letter language with an optional two-letter region, so an unlisted one is reported instead of being published as English. It reports the errors `docs/specs/packages-translations.md` lists under "Validation": `translation/missing-english` for a file with no English counterpart at the mirrored path, `translation/unsupported-locale` once per area in a locale the spec does not list, `translation/untranslatable-area` for `docs/<locale>/reference/`, `docs/<locale>/changelog/`, and `docs/<locale>/internal/`, `translation/invalid-source` for a missing or malformed `source`, and `translation/structure-mismatch` for an `order` or `curated` that differs from the English, or for headings that differ from the English in number or in level at any position, which is only a warning while the translation is stale. For an `active` package it also reports `translation/missing`, an error, for each listed locale its README or a public document has no translation in, at the English file's path; generated reference pages, changelog pages, and internal docs are not counted. Its warnings are `translation/stale`, whose message names the `git diff <source> <current>` that shows what changed in the English, and `translation/english-link` for a link to an English document that has a translation in the same locale. Staleness compares `source` with `git hash-object`, which applies the same clean filters as a commit, so line endings in the working tree do not make a translation stale. The `documentation` rule checks translations like English pages, for frontmatter, a single H1, link targets, and, under `--pack`, presence in the tarball, without counting them as extra English pages. A `source` field outside `docs/<locale>/` is a `documentation/invalid-frontmatter` error.

The `size` rule applies to a public package whose manifest version is cut but not released: it has no `<name>@<version>` tag, while the package has some earlier release tag or, for a first release, a `size.json`. It runs the same comparison as `hub publish`'s `size` precondition and reports `size/missing` when there is no `size.json` and `size/stale` when the file disagrees with a fresh build. That moves the failure from the tag push, after the merge, to the pull request that cut the release or the one that later changed what it bundles. A released version is skipped, because its `size.json` records the release rather than the code since; so is a package with neither a release tag nor a `size.json`, which no cut has reached yet and which has no file to keep current. A first release is checked once its cut has written the file, so a change that stales it, such as a bundler upgrade, fails in its own pull request rather than in `hub publish` on a maintainer's machine after tagging. It reads `git tag --list`, so a local clone with stale tags can report a version that is already released, and the message says to fetch tags. The fix it names is a re-cut, described under "Cutting a release". Measuring builds the package, which costs a build only for a package with a release pending. That build empties the package's `dist/` while it runs, so the rule runs after every other rule of the package has finished, and size rules run one package at a time.

The `engines` rule applies to a published package that declares `engines.node`, and compares it with the root `.nvmrc`, the version CI runs, and with `.node-floor`, the older version the `floor` job runs, when that file exists. `engines/node-range` reports anything but a bare lower bound, `engines/node-below-pin` a floor below the pinned major that is not the floor job's major either, which no run tests, `engines/node-above-pin` one above the pinned version, which no run satisfies, and `engines/node-above-floor` a floor on the floor job's major but above its version, which that job would run on a version the package rejects. `engines/pin` reports a `.nvmrc` or `.node-floor` that does not hold one version. A floor between a major and its pinned version, such as `>=26.4` with `.nvmrc` at 26.13.1, passes: the lifecycle spec allows it when the README names the API that needs it, and that reason is a review responsibility. `engines/readme` and `engines/docs` report a README that states no floor, and a README or public document stating a different one in the form `Node.js 24 or newer`; internal docs, changelog pages, and translated docs are skipped, because a changelog page describes the release it belongs to and prose in another language uses words like `node` or `bun` without naming a runtime. Whether a package runs on Node.js at all, and so whether it should declare a floor, is not knowable from its files, so a browser-only package that declares one is left to review too.

The `exports` rule reads import statements, not prose: naming a path in a sentence is not a promise that it resolves, but showing it in an `import` is. The reverse direction — a supported path the package never documents — is not mechanically knowable and stays a review responsibility.

The `dependencies` rule reads installed fields only for ranges. A `peerDependencies` range is a contract with the consumer rather than an installation, so none of the range requirements apply to it. A dependency between two public packages is expected to be `catalog:` (`dependencies/published-range`) and any other internal one `workspace:` (`dependencies/workspace-range`), both as warnings. `dependencies/catalog-release` warns when a public package installs a sibling through a catalog entry that is missing, or is not `^` followed by that sibling's newest stable release tag; it reads `pnpm-workspace.yaml` and `git tag --list`, only when some package has such an entry, and leaves pre-release tags out because they publish under `next`. A cycle is reported on every package that takes part in it, naming one cycle per package: breaking that one re-runs the check against whatever remains.

The same rule reads the package's own files, in two scopes that answer different questions:

- `dependencies/runtime-declaration` walks the import graph from the published entry points, mapping each `exports` target back to its source file. That is the only way to tell code a consumer receives from a test helper that happens to live beside it, so it is what decides whether a dependency belongs in `dependencies` rather than `devDependencies`. Private packages are exempt: nothing installs them, so the field changes nothing.
- `dependencies/runtime-declaration` ignores type-only imports, which a build erases. It cannot see whether the emitted `.d.ts` still names the package, so that half stays a review responsibility.
- `dependencies/runtime-declaration` excuses a name listed in `codenhub.bundled`, as `docs/specs/packages-lifecycle.md` describes: a package inlines the library in its build, so the consumer receives its code without installing it. Four findings keep that list honest. `dependencies/bundled-invalid` is reported when `codenhub.bundled` is not an array of package names. `dependencies/bundled-not-dev` is reported for a listed name that is not a `devDependencies` entry, because a name a consumer installs is not inlined. `dependencies/bundled-unused` is a warning for a listed name that no non-test source file imports. `dependencies/bundled-leaked` is reported when the built JavaScript or declarations under `dist/` still name a listed package, which is the failure the whole arrangement exists to prevent. The leak check reads comments-stripped text like the rest of this rule, so an example in a doc comment does not count, and it is skipped when `dist/` does not exist, since `pnpm check` alone does not build. Private packages are exempt from the last two.
- `dependencies/undeclared` covers every non-test source file and keeps type-only imports, because a package must be installed to type-check against it. Importing something undeclared is a bug wherever it is written — it resolves today only by borrowing another package's installation. Test files are excluded: they quote example imports freely, and a test that imports something missing fails the moment it runs.

`dependencies/unused` runs the other way and is deliberately permissive, because the two mistakes do not cost the same. Reporting a dependency that is quietly needed sends someone chasing a removal that breaks a build; missing an unused one leaves the manifest as it already is. A dependency is reported only when its name appears nowhere in the package at all — no import, no script, no quoted string, no comment — and when no binary it installs is named by a script either. Ambient `@types/*` packages and companions published under a used tool's own scope, such as a coverage provider, are never reported.

A `playground` directory is read as part of the `dev` and `debug` workspaces that run it rather than the package that hosts it. `docs/specs/packages-development.md` makes it leaf code rather than a workspace package, and its imports resolve through the environment whose server loads it.

A `readme` status notice is a blockquote above the first section heading, which is where a consumer sees it before adopting the package. An `active` package carrying an experimental or deprecated notice is reported the same way as an experimental package carrying none.

Tarball publication is checked only with `--pack`, which runs `npm pack --dry-run --ignore-scripts --json` per package. The documentation spec requires real npm output rather than an approximation of its inclusion rules, so the check is skipped rather than estimated when the flag is absent. Scripts are ignored because a read-only check must not build the package, and npm is subject to `--timeout` like any other child process.

A finding is waived only by a `Checks bypassed` bullet in `docs/specs/packages-exceptions.md`. There is no in-code suppression: a waiver that is not documented does not exist. The reverse is reported too: a waiver that suppresses no finding is listed as dead, so a stale entry or a mistyped code or package name cannot sit in the register looking effective. A dead waiver is a warning and does not fail the run. A `Checks bypassed` bullet under a level-2 heading that does not begin with a backticked package name is reported like an unknown package name, not applied to the package named by an earlier heading.

Every `hub check` run, whatever it selects, also measures the documents every agent reads or is told to read, and prints each one larger than its budget under `Agent document budgets` with its size and budget. Those documents are the root `AGENTS.md`, every scoped `AGENTS.md`, `CONTRIBUTING.md`, and `docs/specs/packages-lifecycle.md`; their budgets, in bytes on disk, are kept only in `packages/tools/src/checks/agent-document-budgets.ts`. It is a warning only: it never changes the exit code and is left out of `--json`, because growth is for review to notice, not a reason to block a change. These files belong to no package, so a pull request that changes nothing but them selects no package under `--changed`, and the packages' checks do not run on it. `hub check` and `hub verify` then print the warning after `No packages matched the selection.`, so the pull request's own CI log shows it; `hub verify --skip=check` and `--json` leave it out.

## Generated files

`hub generate` rewrites derived files from their canonical sources and writes only the ones that actually changed:

- `<package>/llms-full.txt`, compiled from the package README, then `docs/index.md`, then the remaining public documents in the same order the sidebar shows them — by frontmatter `order`, then path. Presentation frontmatter is stripped, `docs/internal/`, the generated `docs/reference/` area, every `docs/<locale>/` translation, every `README.<locale>.md`, and every changelog page but the manifest version's are excluded, each section is introduced by a `<!-- Source: ... -->` marker, and relative link targets are rebased so they resolve from the package root.
- The root `README.md` package list, between its `<!-- generated: packages start -->` and `<!-- generated: packages end -->` markers. Descriptions come from package manifests, so the list cannot drift from what each package says about itself.
- `<package>/docs/reference/`, for a package that opts in through `codenhub.docs.reference` — one Markdown page per documented, type-resolvable `exports` subpath (every such subpath by default, or the `entrypoints` list when the config names one), plus the split pages its `pages` config declares, compiled from TypeDoc and the package's emitted declarations per `docs/specs/packages-reference.md`. Each page is run through Prettier as written, with `embeddedLanguageFormatting` off for `docs/reference/**` (in `.prettierrc.json5`) so a signature block stays byte-for-byte what the compiler emitted.

`llms.txt` stays hand-authored. It is a router whose value is the editorial summary a generator cannot write; `hub check` validates it like any other documentation surface.

Reference generation and the `reference` check require resolvable imports throughout the documented entrypoints' source graph. If a dependency's declarations are missing, the error names the documented package and unresolved specifier and asks you to build dependencies first: run `pnpm build <package>`, then rerun generation or the check. That build includes workspace dependencies. Unrelated test-file self-import errors remain exempt. Workspace dependencies use their built declarations; CI builds before generating, so stale declarations become generated-page drift after rebuilding. The reason and rejected source-resolution alternative are recorded in `docs/specs/packages-reference.md` under "Generation".

A generator specific to one package, rather than the same logic applied uniformly across every package, is not registered in `packages/tools/src/generators/`: it is that package's own `generate` script. `@codenhub/styles`' `./palette` export and the tokens it takes from `@codenhub/style-system`, `@codenhub/icons`' committed family data, and `@codenhub/toaster`'s own baked-in color defaults all work this way — `packages/styles/scripts/generate-palette.mjs` and `generate-tokens.mjs`, `packages/icons/scripts/generate-icon-data.ts`, and `packages/toaster/scripts/generate-toast-defaults.mjs` each call `applyGenerated` on themselves, the same function `hub generate`'s own in-process generators go through. `@codenhub/toaster` reads another package's already-generated output directly (`packages/styles/src/palette.css`, plain text) rather than recomputing it, since the whole point of that file is to be a stable, checked-in source another package can read without taking `@codenhub/styles` as a build-time dependency. `hub generate` dispatches to a selected package's `generate` script the way `hub test` or `hub typecheck` dispatch to theirs, forwarding `--dry-run` as an argument rather than skipping the run the way a dry `build` does, since the script still has to run to know whether it would write anything.

`hub generate --dry-run` lists the files that are out of date and exits non-zero when any in-process generator or package-owned `generate` script drifted, which is what the drift gate in `docs/ci.md` runs.

## Adding a command

Commands are registered in `packages/tools/src/commands/registry.ts`, which holds what help and argument handling read about each command, its name, summary, usage, and whether it supports `--events` or `--json`, and imports the command's module only when it runs, since importing every command cost about a second on each call. A test checks that each entry describes its command as the module does. Commands are built from two factories:

- `createScriptCommand` for anything that runs a package script per package.
- `createRootToolCommand` for anything that runs one executable once from the repository root.

Anything else implements `CommandDefinition` directly and receives a `CommandContext` with the resolved workspace, selection, options, and reporter. Selection, execution, and reporting are shared; a new command should not resolve targets or spawn processes on its own.

## Adding a check or a generator

Checks live in `packages/tools/src/checks/` and implement `CheckRule`: a name, an `appliesTo` predicate, and a `run` that returns findings. Register it in `checks/registry.ts`. Rules report rather than throw so every package can be inspected in one pass, and each finding needs a stable code because that code is what the exception register bypasses.

Generators live in `packages/tools/src/generators/` and implement `Generator`, returning the contents a file should have rather than writing it. Use `replaceGeneratedRegion` for a generated region inside an otherwise hand-written file.

Diffing and writing are not the generate command's own logic: `applyGenerated`, published alongside the `Generator` contract as `@codenhub/tools/generators`, compares generated content against disk with `hasContentDrift`, and writes what drifted unless asked for a dry run. `hub generate`'s own command calls it the same way any other consumer would, so `--dry-run` and change detection are implemented once rather than once per caller. The same export carries `findWorkspaceRoot`, the walk-up-to-`pnpm-workspace.yaml` search `hub` itself starts from, for a caller that has no `hub`-resolved workspace to hand it.

The documentation model both checks and generators build on lives in `packages/tools/src/documentation/` and is published as `@codenhub/tools/documentation`. `apps/docs` consumes the same module, so the documentation contract has one implementation rather than two.

Checks and generators are siblings and neither imports the other's rules. What both need lives below them: predicates over a package in `packages/tools/src/workspace/package-policy.ts`, and the documents an `llms-full.txt` compiles in `packages/tools/src/documentation/llms-full.ts`.
