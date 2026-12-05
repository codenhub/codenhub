---
status: IMPLEMENTED
last_updated: 2026-12-05
scope: The root script names and what each guarantees, the shared tool configurations, the pinned toolchain, install rules, and how dependency versions are declared.
---

# Workspace

This document is the workspace's contract: the names of the root scripts and what each one guarantees, the configuration files every project shares, and how versions are declared. CI, the git hooks, and the agent instructions rely on it. How this project implements the scripts, narrows a run, and adds a package is in [Tooling](tooling.md).

## Root scripts

| Script               | Guarantees                                                                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`  | Every file is formatted: code, JSON and YAML by oxfmt, Markdown by Prettier. Reports, writes nothing.                                         |
| `pnpm format:fix`    | The same two formatters, rewriting files.                                                                                                     |
| `pnpm lint:check`    | oxlint passes over the repository, with warnings treated as errors.                                                                           |
| `pnpm lint:fix`      | oxlint, applying its safe fixes.                                                                                                              |
| `pnpm typecheck`     | Every package and the repository's own TypeScript type-check.                                                                                 |
| `pnpm test`          | Every package's and app's unit and integration suites pass.                                                                                   |
| `pnpm test:watch`    | The same, in watch mode.                                                                                                                      |
| `pnpm test:coverage` | The same, with a coverage report in `coverage/`.                                                                                              |
| `pnpm build`         | Every package that produces output builds, in dependency order.                                                                               |
| `pnpm verify`        | `format:check`, `lint:check`, `build`, `typecheck` and `test`, in that order, then any check the project adds, stopping at the first failure. |
| `pnpm prepare`       | Runs on install: points git at the committed hooks in `.githooks/`.                                                                           |

`pnpm verify` is what CI runs ([CI](ci.md)), so a green local `verify` predicts a green run. The order puts the cheapest checks first, so a formatting slip is reported in a second instead of after the tests. The build comes before type checking and tests because a package that imports another workspace package resolves it through that package's `exports`, which for a built package point at `dist/`: on a fresh clone, as in CI, a type check or a test run before the build cannot resolve the import and fails.

Keep these names as they are: CI, the git hooks and the agent instructions call them by name. A script that only some projects need, such as `dev` or an end-to-end suite, is the project's to add.

Every root script here except `prepare` is a thin wrapper around `hub`, and [Tooling](tooling.md#running-it) maps each one to its command. Beyond the scripts above:

| Script                    | Guarantees                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm test:browser`       | Every package's browser suite passes, after its Playwright browsers are installed.                       |
| `pnpm test:browser:watch` | One package's browser suite, in Playwright's UI mode.                                                    |
| `pnpm check`              | The repository's compliance checks pass: the package specifications `hub check` enforces.                |
| `pnpm generate`           | Every generated file is rewritten from its sources; `--dry-run` reports stale files and writes nothing.  |
| `pnpm format`             | The same as `format:check`, so the obvious name never reaches Windows' disk formatter.                   |
| `pnpm clean`              | Build output and caches are removed.                                                                     |
| `pnpm cloc`               | Lines of code are counted over the selected paths.                                                       |
| `pnpm packages`           | The workspace packages are listed.                                                                       |
| `pnpm status:npm`         | Each public package's version is compared with what npm has.                                             |
| `pnpm status:pack`        | Each public package's publishable contents are reported.                                                 |
| `pnpm hub`                | Runs any `hub` command, including the occasional ones with no script of their own, such as `hub labels`. |

`pnpm verify` runs `test:browser` and then `check` after `test`. Every script but `prepare` takes `hub`'s selectors, so `pnpm verify --changed` verifies a branch and `pnpm test error` one package; [Tooling](tooling.md#targets) describes them.

## Configuration

| File                  | Configures                                                                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`        | The root scripts, the tooling as `devDependencies`, and the pinned Node.js and pnpm (`engines`, `packageManager`).                                                                                                                                                        |
| `pnpm-workspace.yaml` | The workspace globs, the catalog of every dependency version, the supply-chain rules for installs ([below](#dependency-installs)), and `engineStrict`, so an install outside `engines` fails.                                                                             |
| `.nvmrc`              | The exact Node.js version, read by `nvm` and by CI.                                                                                                                                                                                                                       |
| `.node-floor`         | The older Node.js version the CI `floor` job runs, present only while a published package keeps that line.                                                                                                                                                                |
| `.editorconfig`       | Indentation, final newline, LF line endings, and no hard wrap in Markdown.                                                                                                                                                                                                |
| `.gitattributes`      | LF line endings in the repository and the working tree on every platform, and the binary file types.                                                                                                                                                                      |
| `.oxfmtrc.json`       | oxfmt: 120 columns, double quotes, semicolons, trailing commas, sorted imports and `package.json` keys. Markdown is excluded; Prettier owns it. Nothing else is listed: oxfmt already skips what `.gitignore` and `.prettierignore` list, and the lockfile.               |
| `.prettierrc.json5`   | Prettier, for Markdown only: `proseWrap: "never"`, so a paragraph is one line and a diff shows the sentence that changed.                                                                                                                                                 |
| `.prettierignore`     | Paths inside the Markdown set Prettier leaves alone: build output and caches.                                                                                                                                                                                             |
| `.oxlintrc.json`      | oxlint's plugins and rules. `no-console` allows `console.warn` and `console.error`, a library's deliberate diagnostics, and refuses the rest, such as a forgotten `console.log`, except in `.githooks/`, any `scripts/` directory and tests, where printing is the point. |

The TypeScript and Vitest configurations depend on how the project runs its checks; [Tooling](tooling.md) describes them.

| File                  | Configures                                                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tsconfig.json`       | The TypeScript configuration of the repository's own files; [Tooling](tooling.md#type-checking) describes how packages type-check.                                                               |
| `.oxlintrc.json`      | Also allows `console` in the skills CLI, benchmarks, and test support, whose output is the point, and ignores the skills' eval fixtures.                                                         |
| `.oxfmtrc.json`       | Also sorts Tailwind CSS classes.                                                                                                                                                                 |
| `.prettierrc.json5`   | Also turns off `embeddedLanguageFormatting` for generated API reference pages and agent skills, so a signature block stays what the compiler emitted and a fenced example keeps its line breaks. |
| `.prettierignore`     | Also keeps the vendored icon attributions in `packages/icons/data/` and the skills' eval fixtures as received.                                                                                   |
| `.gitattributes`      | Also keeps the skills' CSV eval fixtures byte-for-byte, line endings included.                                                                                                                   |
| `patches/`            | pnpm patches for dependencies, each named by `patchedDependencies` in `pnpm-workspace.yaml` with the reason and the condition for removing it.                                                   |
| `.github/labels.json` | The fixed issue label groups; `pnpm hub labels` adds a `pkg:` and `app:` label per package and app.                                                                                              |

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
- pnpm's default `minimumReleaseAge` prefers a version published at least a day ago, so a compromised release is usually caught and pulled before it is chosen here. It is not a hard gate: the workspace does not set `minimumReleaseAge`, so pnpm's default non-strict mode applies, and when the only version that matches a range or an exact pin is younger than a day, pnpm installs it anyway. Setting `minimumReleaseAge` explicitly, in `pnpm-workspace.yaml` or in a contributor's own pnpm configuration, makes it strict, so such an install fails instead; a version needed sooner then goes in `minimumReleaseAgeExclude`, by exact version, and leaves it once it is old enough.

## Git hooks

[Contributing](../CONTRIBUTING.md#hooks) lists what each hook checks. This section records what is particular to this stack and why each hook does that much and no more.

`pre-commit` itself knows nothing of the stack: it finds the staged files, keeps partly staged ones out of the rewrite, and calls `profile_fix` and `profile_check` from `.githooks/profile.sh`, which run oxfmt, Prettier, and oxlint. oxfmt is handed every staged file and formats those it understands, so the hook covers the same files as `pnpm format:check`, YAML and the formats oxfmt gains later included, with no list of extensions to fall behind. A project with code in another language, such as Rust or Go, adds its formatter to both functions and to the `format:fix` and `format:check` scripts, so the hook and the gate run the same formatter. When oxfmt also understands those files, the project lists them in `ignorePatterns` in `.oxfmtrc.json`. Its linter, like the type checker, belongs to `pnpm verify`.

The hooks are wired by `core.hooksPath`, which the root `prepare` script sets on every install with `git config`. That is a local git setting rather than a tracked one, so a fresh clone runs no hooks until something sets it; doing it from `prepare` keeps a hook manager out of the dependency list. The setup step never fails an install: a tree without git, or without permission to write its config, reports and carries on.

### Why each hook does that much and no more

`pre-commit` runs only the formatters and linters `.githooks/profile.sh` declares for the stack. Type checking and tests take minutes, and a hook that slow gets bypassed until it may as well not exist; they belong to `pnpm verify`. [Git hooks](#git-hooks) above says which tools the profile runs and how the hooks are set up.

`pre-commit` reads files from the working tree, not the index. A partly staged file is never rewritten, because re-staging it would sweep in the parts deliberately left out of the commit, and it is checked as it sits on disk. So a commit whose staged content is clean can still fail, and a file formatted on disk after its changes were staged passes while its staged content is still unformatted, which `pnpm verify` in CI then fails. After formatting a partly staged file, stage the formatted parts again and review the staged content with `git diff --cached`. Skipping such files instead would let unformatted code through in every case rather than this one.

`commit-msg` checks the subject line and nothing else: a body is optional, and no hook can tell whether a message describes the commit honestly, so the mechanical half is automated and the rest stays with review. Merges, reverts, and `fixup!`, `squash!`, and `amend!` markers pass unchecked, because git composes those subjects, and rejecting a message nobody wrote would train people to reach for `--no-verify` by habit, losing the checks that matter. The 72-character limit is where practice already sat, not a number from a style guide: a subject that does not fit is either merely long or joins two changes with "and", which is the split the convention asks for anyway.

`pre-push` reads the destination ref, not the branch you are on, so its refusal to push to `main` holds for a push from `main`, for an explicit refspec that targets it from elsewhere, and for a `--delete`. It also refuses a branch not named `<type>/<slug>`. That check is a hook rather than wording alone because the name is often not a choice anyone made: an agent harness creates `claude/...` or `codex/...` before the agent has read a file, and a rule about naming a branch does not read as applying to one that already has a name. Deleting a remote branch passes whatever it is called, since removing a misnamed branch is the cleanup, and tags are not checked.
