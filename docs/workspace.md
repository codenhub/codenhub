---
status: IMPLEMENTED
last_updated: 2026-12-26
scope: The root script names and what each guarantees, the shared tool configurations, the pinned toolchain, install rules, and how dependency versions are declared.
---

# Workspace

This document is the workspace's contract: the names of the root scripts and what each one guarantees, the configuration files every project shares, and how versions are declared. CI, the git hooks, and the agent instructions rely on it. How this project implements the scripts, narrows a run, and adds a package is in [Tooling](tooling.md).

## Root scripts

Every root script but `prepare` wraps `hub`, described in [Tooling](tooling.md), and takes its selectors, so `pnpm verify --changed` verifies a branch and `pnpm test error` one package ([Targets](tooling.md#targets)).

| Script                    | Runs                                             | Guarantees                                                                                                                             |
| ------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`       | `hub format`: oxfmt, then Prettier over Markdown | Every file is formatted: code, JSON and YAML by oxfmt, Markdown by Prettier. Writes nothing.                                           |
| `pnpm format`             | `hub format`                                     | The same as `format:check`.                                                                                                            |
| `pnpm format:fix`         | `hub format --fix`                               | The same two formatters, rewriting files.                                                                                              |
| `pnpm lint:check`         | `hub lint`: oxlint                               | oxlint passes over the repository, with warnings treated as errors.                                                                    |
| `pnpm lint:fix`           | `hub lint --fix`                                 | oxlint's safe fixes, applied.                                                                                                          |
| `pnpm typecheck`          | `hub typecheck`                                  | Every package and the repository's own TypeScript type-check.                                                                          |
| `pnpm test`               | `hub test`: each package's Vitest                | Every package's and app's unit and integration suites pass.                                                                            |
| `pnpm test:watch`         | `hub test:watch`                                 | The same, in watch mode.                                                                                                               |
| `pnpm test:coverage`      | `hub test:coverage`                              | The same, with a coverage report in `coverage/`.                                                                                       |
| `pnpm test:browser`       | `hub test:browser`: each package's Playwright    | Every package's browser suite passes, after its Playwright browsers are installed.                                                     |
| `pnpm test:browser:watch` | `hub test:browser:watch`                         | One package's browser suite, in Playwright's UI mode.                                                                                  |
| `pnpm build`              | `hub build`                                      | Every package that produces output builds, in dependency order.                                                                        |
| `pnpm check`              | `hub check`                                      | The compliance checks pass: the package specifications `hub check` enforces.                                                           |
| `pnpm verify`             | `hub verify`                                     | `format:check`, `lint:check`, `build`, `typecheck`, `test`, `test:browser`, and `check`, in that order, stopping at the first failure. |
| `pnpm generate`           | `hub generate`                                   | Every generated file is rewritten from its sources; `--dry-run` reports stale files and writes nothing.                                |
| `pnpm clean`              | `hub clean`                                      | Build output and caches are removed.                                                                                                   |
| `pnpm cloc`               | `hub cloc`                                       | Lines of code are counted over the selected paths.                                                                                     |
| `pnpm packages`           | `hub list`                                       | The workspace packages are listed.                                                                                                     |
| `pnpm status:npm`         | `hub status:npm`                                 | Each public package's version is compared with what npm has.                                                                           |
| `pnpm status:pack`        | `hub status:pack`                                | Each public package's publishable contents are reported.                                                                               |
| `pnpm dev`                | `hub dev apps/dev`                               | The [development app](tooling.md#development-app) starts; a package's own server is `pnpm hub dev <package>`.                          |
| `pnpm dev:ui`             | `hub dev:ui apps/dev`                            | The development app's page alone, with hot reload over fake data.                                                                      |
| `pnpm hub`                | `hub`                                            | Any `hub` command, including the occasional ones with no script of their own, such as `hub labels`.                                    |
| `pnpm prepare`            | `git config core.hooksPath .githooks`            | Runs on install: points git at the committed hooks in `.githooks/`, reporting rather than failing when git cannot.                     |

`pnpm verify` is what CI runs ([CI](ci.md)), so a green local `verify` predicts a green run. Locally it skips what an earlier run already answered for the same content ([Reusing results](tooling.md#reusing-results)), which CI never does. The order puts the cheapest checks first, so a formatting slip is reported in a second instead of after the tests. The build comes before type checking and tests because a package that imports another workspace package resolves it through that package's `exports`, which for a built package point at `dist/`: on a fresh clone, as in CI, a type check or a test run before the build cannot resolve the import and fails. Browser suites follow the unit suites, which answer the same question far sooner, and `check` comes last, since a compliance report is worth reading only once the code compiles and passes.

Keep these names as they are: CI, the git hooks and the agent instructions call them by name. `pnpm format` exists because, when a name matches no script, pnpm runs the program of that name from `PATH`, and on Windows `format` is the system disk formatter.

## Configuration

| File                  | Configures                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`        | The root scripts, the tooling as `devDependencies`, and the pinned Node.js and pnpm (`engines`, `packageManager`).                                                                                                                                                                                                                                             |
| `pnpm-workspace.yaml` | The workspace globs, the catalog of every dependency version, the supply-chain rules for installs ([below](#dependency-installs)), and `engineStrict`, so an install outside `engines` fails.                                                                                                                                                                  |
| `.nvmrc`              | The exact Node.js version, read by `nvm` and by CI.                                                                                                                                                                                                                                                                                                            |
| `.node-floor`         | The older Node.js version the CI `floor` job runs, present only while a published package keeps that line.                                                                                                                                                                                                                                                     |
| `tsconfig.json`       | The TypeScript configuration of the repository's own files; [Tooling](tooling.md#type-checking) describes how packages type-check.                                                                                                                                                                                                                             |
| `.editorconfig`       | Indentation, final newline, LF line endings, and no hard wrap in Markdown.                                                                                                                                                                                                                                                                                     |
| `.gitattributes`      | LF line endings in the repository and the working tree on every platform, the binary file types, and the skills' CSV eval fixtures kept byte for byte, line endings included.                                                                                                                                                                                  |
| `.oxfmtrc.json`       | oxfmt: 120 columns, double quotes, semicolons, trailing commas, sorted imports, `package.json` keys, and Tailwind CSS classes. In `.astro` files it keeps the whitespace a page renders. Markdown is excluded; Prettier owns it. Nothing else is listed: oxfmt already skips what `.gitignore` and `.prettierignore` list, and the lockfile.                   |
| `.prettierrc.json5`   | Prettier, for Markdown only: `proseWrap: "never"`, so a paragraph is one line and a diff shows the sentence that changed. `embeddedLanguageFormatting` is off for generated API reference pages and agent skills, so a signature block stays what the compiler emitted and a fenced example keeps its line breaks.                                             |
| `.prettierignore`     | Paths inside the Markdown set Prettier leaves alone: build output and caches, the vendored icon attributions in `packages/icons/data/`, and the skills' eval fixtures.                                                                                                                                                                                         |
| `.oxlintrc.json`      | oxlint's plugins and rules. `no-console` allows `console.warn` and `console.error`, a library's deliberate diagnostics, and refuses the rest, such as a forgotten `console.log`, except in `.githooks/`, any `scripts/` directory, tests and test support, the skills CLI, and benchmarks, where printing is the point. The skills' eval fixtures are ignored. |
| `patches/`            | pnpm patches for dependencies, each named by `patchedDependencies` in `pnpm-workspace.yaml` with the reason and the condition for removing it.                                                                                                                                                                                                                 |
| `.github/labels.json` | The fixed issue label groups; `pnpm hub labels` adds a `pkg:` and `app:` label per package and app.                                                                                                                                                                                                                                                            |

### Two formatters

oxfmt formats everything it understands except Markdown; Prettier formats only Markdown. oxfmt is far faster and agrees with Prettier's output for code, but its Markdown support does not yet match Prettier's, and the documentation is where formatting churn costs the most review time. `.oxfmtrc.json` ignores `**/*.md`, and the scripts hand Prettier `**/*.md` explicitly, so neither formatter touches the other's files.

### Versions

Every third-party dependency version is declared once, in the catalog in `pnpm-workspace.yaml`, and referred to as `catalog:` in each `package.json`. The workspace therefore cannot hold two versions of one dependency by accident, and an upgrade is a one-line change that Dependabot can propose ([CI](ci.md#dependency-updates)). A workspace package depends on another as `workspace:*`, and a `peerDependencies` range says what a consumer may install, so neither is a catalog entry.

A public package that depends on another public package installs it from its release, through a `catalog:` range of `^<version>`, not as `workspace:*`, so it is built and tested against what its consumers install. [Package lifecycle](specs/packages-lifecycle.md#ranges) owns the rule and how the range follows each release.

## Toolchain

Local and CI runs resolve the same versions, each declared once:

| Where                                | Declares                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------- |
| `package.json` `engines`             | The Node.js and pnpm range every run must meet, except the CI `floor` job |
| `package.json` `packageManager`      | The exact pnpm version pnpm installs itself                               |
| `.nvmrc`                             | The exact Node.js version, read by `nvm` and CI                           |
| `pnpm-workspace.yaml` `engineStrict` | Makes an install outside `engines` fail                                   |
| `.node-floor`                        | The older Node.js version the CI `floor` job runs, while one is needed    |

CI reads those same files rather than repeating a version: `pnpm/action-setup` takes pnpm from `packageManager`, and `actions/setup-node` takes Node.js from `.nvmrc`, both in the [setup action](ci.md#toolchain), which then installs with `--frozen-lockfile`.

`.nvmrc` pins a release of the Node.js line in Active LTS: the line with the longest support ahead of it, and the one the Node.js website offers by default, so a new contributor's install meets `engines`. When a new line enters Active LTS each October, `.nvmrc`, the root `engines`, and `@types/node` move to it together, in one change. Published packages' floors follow their own rule, which [Package lifecycle](specs/packages-lifecycle.md#nodejs-support) owns: one that keeps the previous line is tested on the version in `.node-floor`, which exists only while such a package does.

`engineStrict` is deliberate friction. A patch-level difference rarely matters, and the one time it does, the failure looks like a bug in the change under review rather than a difference in the runtime.

### Dependency installs

`pnpm-workspace.yaml` holds the pnpm settings that govern installs, locally and in CI alike:

- `blockExoticSubdeps: true` refuses a transitive dependency that resolves to a git repository or a tarball URL instead of the registry. A direct dependency's source is written in `package.json`, where a reviewer sees it; a transitive one would arrive through another package's manifest unseen.
- `trustPolicy: no-downgrade` refuses a version whose publish-time trust evidence, such as provenance or trusted publishing, is weaker than that of an earlier version of the same package. A release that drops its provenance is a common sign of a compromised publish.
- `trustPolicyIgnoreAfter: 10080` is an age in minutes, seven days, after which a version is no longer held to the trust policy. It stops a long-published version that predates provenance from being refused as a downgrade, while a fresh release, the one a compromise would be, is still checked. When one recent version must be let through, `trustPolicyExclude` names that exact version, with the reason in a comment and the condition for removing it.
- `allowBuilds` lists the only dependencies whose install scripts run. A dependency that needs one, such as `esbuild`, gets an entry in the same change, with the reason.
- pnpm's default `minimumReleaseAge` holds back a version published less than a day ago, so a compromised release is usually caught and pulled before it reaches the workspace. A frozen install, which the [setup action](ci.md#toolchain) runs, treats it as a hard gate: when the lockfile names a version younger than a day, the install fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, so CI fails until that version is a day old. A version needed sooner goes in `minimumReleaseAgeExclude`, by exact version, with the reason in a comment, and leaves it once it is old enough.

## Git hooks

[Contributing](../CONTRIBUTING.md#hooks) lists what each hook checks. This section records what is particular to this stack and why each hook does that much and no more.

`pre-commit` itself knows nothing of the stack: it finds the staged files, keeps partly staged ones out of the rewrite, and calls `profile_fix` and `profile_check` from `.githooks/profile.sh`, which run oxfmt, Prettier, and oxlint. oxfmt is handed every staged file and formats those it understands, so the hook covers the same files as `pnpm format:check`, YAML and the formats oxfmt gains later included, with no list of extensions to fall behind. A project with code in another language, such as Rust or Go, adds its formatter to both functions and to the `format:fix` and `format:check` scripts, so the hook and the gate run the same formatter. When oxfmt also understands those files, the project lists them in `ignorePatterns` in `.oxfmtrc.json`. Its linter, like the type checker and the tests, belongs to `pnpm verify`: they take minutes, and a hook that slow gets bypassed.

A partly staged file is checked as it sits on disk and never rewritten, because re-staging it would sweep in the parts left out of the commit. So a commit whose staged content is clean can still fail, and a file formatted on disk after its changes were staged passes while its staged content is unformatted, which `pnpm verify` in CI then fails. Rejected: skipping such files, which lets unformatted code through in every case rather than this one.

`commit-msg` checks the subject line and nothing else, since no hook can tell whether a message describes the commit honestly. Merges, reverts, and `fixup!`, `squash!`, and `amend!` markers pass unchecked, because git composes those subjects, and rejecting a message nobody wrote trains people to reach for `--no-verify`. The 72-character limit is where practice already sat: a subject that does not fit is either merely long or joins two changes with "and", the split the convention asks for anyway.

`pre-push` reads the destination ref, not the current branch, so its refusal to push to `main` holds for a push from `main`, for an explicit refspec that targets it, and for a `--delete`. It also refuses a branch not named `<type>/<slug>`, a hook rather than wording alone because an agent harness names a branch, such as `claude/...` or `codex/...`, before the agent has read a file. Deleting a remote branch passes whatever it is called, since removing a misnamed branch is the cleanup, and tags are not checked.

`prepare` sets `core.hooksPath` on every install because it is a local git setting, not a tracked one, so a fresh clone runs no hooks until something sets it; doing it on install keeps a hook manager out of the dependency list.
