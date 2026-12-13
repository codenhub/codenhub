# Contributing

This is the workflow every change follows, from a working tree through validation, review, and release, for maintainers, contributors, and AI agents. [Documentation](docs/README.md) maps the guidelines, specifications, and references, [tooling](docs/tooling.md) describes the commands, and [agent instructions](AGENTS.md) hold agent-specific behavior and context guidance.

## Setup

The toolchain is pinned, and an install outside it fails rather than warns. `.nvmrc` pins Node.js, and `nvm install` reads it, downloads that version when missing, and switches to it; pnpm installs the version `packageManager` names. [Workspace](docs/workspace.md#toolchain) covers why the versions are pinned where they are.

```sh
nvm install
pnpm install
```

Install pnpm 10 or later on the `PATH` apart from Node.js, with the standalone script in [pnpm's installation guide](https://pnpm.io/installation). Node.js does not bring it (Node.js 25 and later do not ship Corepack), and a pnpm installed through `npm` belongs to the Node.js version it was installed under, so `nvm install` switching versions takes it off the `PATH`. Any such pnpm switches itself to the version `packageManager` pins before it runs, unless its `manage-package-manager-versions` setting is off; then install the pinned version itself.

nvm for Windows does not read `.nvmrc`, and its `nvm install` and `nvm use` fail without a version, so name it; in PowerShell, `nvm install (Get-Content .nvmrc)`, then `nvm use (Get-Content .nvmrc)`. Checked with nvm for Windows 1.2.2, and in the source of 2.0.1, whose `install` requires the version.

`pnpm install` also points git at `.githooks/` through `core.hooksPath`, so the [hooks](#hooks) work only after the first install. If lifecycle scripts were disabled during the install, run `git config core.hooksPath .githooks`.

Browser suites need Playwright's browsers: `pnpm hub browsers` installs them, and `pnpm test:browser` does so on its own before it runs; [tooling](docs/tooling.md#browser-tests) has the details. A package or app starts for development through its own script, as in `pnpm hub docs dev`.

## Changes

- Keep each change within its requested scope and preserve unrelated work. Every edit answers the request or a finding the maintainer approved; a rename, a removal, a new option, or a rewording that neither needs stays out, however much better it looks, and is proposed on its own. "Change nothing" is a valid outcome for a finding, and often the right one when no realistic case shows a user hitting it.
- Applicable guidelines, specifications, and APPROVED or IMPLEMENTED documentation govern the change, even where existing code lags them; the [documentation guidelines](docs/guidelines/documentation.md) resolve conflicts and exceptions.
- Update affected documentation in the same change as behavior, public API, exports, conventions, or decisions. Each contract has one owning document, and references point to it rather than repeat its requirements.
- A change to a package README or anything under a package's `docs/` regenerates the derived files in the same change, as [Validation](#validation) describes.
- A breaking change to a published package takes the version [`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md) governs, and its commit body says what breaks.
- Do not commit secrets, `.env` files, build artifacts, or unrelated changes.

## Issues

Defects and requests are GitHub issues, opened through the bug and feature forms. A vulnerability is the exception: report it privately as [`SECURITY.md`](SECURITY.md) describes.

Each issue carries one label from each group that applies:

| Group       | Labels                                        | Says                                             |
| ----------- | --------------------------------------------- | ------------------------------------------------ |
| `type:`     | `bug`, `feature`, `security`, `docs`, `chore` | What kind of work it is                          |
| `pkg:`      | one per workspace package, by unscoped name   | Which package it is in                           |
| `app:`      | one per app, by directory name                | Which app it is in                               |
| `status:`   | `needs-triage`, `blocked`, `upstream`         | Why it is not moving, when it is not             |
| `found-in:` | `repo`, `external`                            | Whether it surfaced in this repository or an app |

`status:upstream` means the issue waits on a change in a dependency you maintain, as [below](#a-defect-found-mid-task) describes. A defect found in this repository carries `found-in:repo`, as in `--label "type:bug,pkg:error,found-in:repo"`, and its workaround names it as `codenhub/codenhub#123`, which reads the same in an app outside this repository.

`.github/labels.json` holds the fixed groups. The `pkg:` and `app:` labels are derived from the workspace rather than listed, so `pnpm hub labels` syncs them all to GitHub: it creates or updates each label in the list and one per package and app. Run it after adding a package or app or editing the list; [tooling](docs/tooling.md#issue-labels) describes the command.

It never deletes a label, since deleting one strips it from every issue that carries it; remove a label that is no longer listed by hand. Renaming a label on GitHub, rather than creating it again, keeps it on its issues. The `type:` and `status:` labels do not depend on the project, so a GitHub organization can make them its default labels, and a new repository then starts with the labels the issue forms and Dependabot apply.

### A defect found mid-task

A defect hit while working on something else is filed and worked around, not fixed on the spot. Fixing it in place mixes two subjects in one branch, which the [commit](#atomic-commits) and [pull request](#pull-requests) rules reject, and where the fix ships as a release, it forces a release in the middle of unrelated work.

File it with what triage needs:

```sh
gh issue create --title "<area>: <what is wrong>" --label "type:bug,status:needs-triage" --body "<what happened, what was expected, and the workaround>"
```

Then mark the workaround where it lives, naming the issue in full so the reference reads the same wherever it is read, and so searching for it once the fix lands finds every workaround to remove:

```ts
// Workaround for <owner>/<repo>#123: <what it works around>.
```

A defect with no workaround blocks the task: say so, and its fix goes first, in its own pull request.

A defect or gap in a dependency you also maintain is fixed upstream, not around. File it in that dependency's repository, label the local issue that waits on it `status:upstream`, and mark the workaround with the upstream issue. Once the fix is released, raise the dependency to that version and remove every workaround that names the issue.

Opening an issue is outward-facing: an agent drafts it and asks before filing, as it does before pushing.

## Branches

Work happens on a branch; do not commit to `main`. `main` is the branch CI verifies in full and, in a project that deploys from it, the one that deploys, so a commit that lands there directly is one nobody reviewed. A pre-push hook refuses to push to it.

The one exception takes an explicit request from a maintainer, in the moment, for that specific commit. An agent must ask and be told yes; neither a general instruction to "just fix it" nor a previous approval carries over to the next commit.

Name the branch `<type>/<slug>`, where `<type>` is the [commit type](#type) of the work and `<slug>` is kebab-case. A version in the slug keeps its dots, as in `fix/validation-0.2-audit`.

```
feat/export-command
fix/build-dependency-order
docs/ci-required-checks
chore/update-dependencies
```

Every pushed branch follows the pattern, whoever or whatever created it, and the `pre-push` hook refuses any other name. A branch a tool named, such as `claude/agent-branch-naming-03bee5` or `codex/fix-build-order`, is renamed with `git branch -m <type>/<slug>` before its first push.

## Commits

Commits follow [Conventional Commits](https://www.conventionalcommits.org):

```
<type>(<scope>)!: <subject>

<body>

<trailers>
```

A `commit-msg` hook checks the shape of the subject line. It cannot check whether the message is honest, which is the part that matters.

### Type

One of `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style`, `test`.

### Scope

Optional: the area the change lands in. For a workspace package, the package name without its npm scope; for a package nested a level deeper, such as `packages/plugins/vite`, its path under `packages/`, as in `plugins/vite`. For an app, its directory name under `apps/`. Repository-level areas use their own name, such as `ci`, `deps`, or `docs`. Leave it out when the change spans several.

### Subject

Imperative mood, lowercase, no trailing period: "add", not "added" or "Adds". Aim for 50 characters and stay under 72, which the hook enforces.

Describe what the change does for someone reading the log later, not which files moved. `fix(core): build workspace dependencies before their dependents` says what broke and what now happens; `fix(core): update build.ts` says nothing a diff would not.

Append `!` after the scope for a change that breaks a contract someone relies on, such as a public API, a configuration variable, or a persisted format, and say in the body what breaks and what to do about it.

### Body

Optional. Write one when the reason for the change is not obvious from the subject, and spend it on why, since the diff already carries the what.

### Atomic commits

One commit does one thing, so a reviewer knows from the subject what is in it before opening it.

Split by intent, not by file count. Moving a function and changing its behavior are two commits even in one file; renaming a symbol across twenty files is one. A subject that needs "and" to be accurate is usually two commits.

Formatting churn, unrelated fixes, and drive-by refactors are their own commits or their own pull request, never bundled into a behavior change, which they make unreviewable.

### Co-authorship

A commit an AI agent wrote or substantially shaped MUST carry a `Co-authored-by` trailer naming the **model**, not the tool or harness it ran in, with the model vendor's no-reply address when it publishes one:

```
Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>
```

`Claude Opus 5.5`, not `Claude Code`: the model produced the change, and it is what someone auditing the history needs to know, while a harness name only records which client a person happened to open.

The human directing the work stays the commit author; the trailer adds to authorship and never replaces it.

## Validation

Run scripts from the repository root, through root tooling's selectors rather than `pnpm --filter` or a command run from a package directory, since root tooling owns dependency build ordering; [tooling](docs/tooling.md#targets) documents selector resolution and options. During development, narrow checks to what changed, as [tooling](docs/tooling.md) describes. Before delivering a change, run the gate, the branch selection:

```sh
pnpm verify --changed
```

It runs formatting, linting, the build, type checking, and tests, the checks CI runs, for every package the branch changed, or for every package when the branch changes a workspace-wide file ([tooling](docs/tooling.md#targets) lists them). Run the whole workspace, `pnpm verify` with no selector, only when the change reaches packages that selection cannot see: a change to `packages/tools`, which every package builds and checks with, or to `.github/`. Otherwise a workspace run repeats what CI already runs in full on every merge ([CI](docs/ci.md), "Triggers and selection"), and for a change to one package's prose it spends minutes on packages nothing touched. Add `--skip=test:browser` when the change cannot affect browser suites. Report any step that was skipped or failed.

If the change touched a package README or anything under a package's `docs/`, regenerate the derived files and commit the result; CI fails on drift rather than fixing it:

```sh
pnpm generate <target>
```

## Pull requests

Every change reaches `main` through a pull request, which CI verifies. Pushing a branch and opening a pull request are outward-facing: an agent asks first and does neither on its own initiative.

A pull request has one subject, for the same reason a commit does: a branch that fixes a bug and also restructures a doc is two pull requests. A subject is what a reviewer can approve in one decision, so these are separate pull requests, even when one task produced all of them:

- A change to a repository-wide rule: a guideline, a specification, or the root `AGENTS.md`. It merges before the work that follows it, so the rule is reviewed as a rule and not as a side effect of a fix.
- A change to each published package, together with that package's own README, `docs/`, changelog, and generated files.
- A change to each site in `apps/`.

Fix a defect where it happens, not where its effects are felt, and cover every case the same cause produces there. A fix at the cause holds; a patch where the effect shows has to be repeated in each place that feels it, and breaks again when the cause moves. When the cause is in another published package, the fix is that package's own pull request and release. Public packages install each other from releases, as [`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md#ranges) describes, so a fix in one never needs a change to another in the same pull request: the package that felt the defect works around it meanwhile, as [a defect found mid-task](#a-defect-found-mid-task) describes, and moves to the fixed release afterwards. A private package that public ones inline, such as `packages/file-scanner`, may change in the same pull request as the packages that inline it, as that spec allows; keep it to what the fix needs, and prefer a separate change when the fix can wait for one.

A release can be large; a pull request cannot. Every release is an attempt at 1.0, so the work a release settles can span many subjects, and it reaches `main` as many pull requests merged before the one that cuts the release.

A description says, in plain words, what the change does for someone using the package or working in the repository, and why, so a reviewer who saw none of the work behind it can judge it. When it asks the maintainer to decide something, it gives the options, what each costs, with "change nothing" among them when viable, and a recommendation. A pull request that resolves an issue says `Fixes #123`, so merging it closes the issue; merging is not releasing, and the fix reaches users with the next release.

Shape the work so its pull requests can enter the merge queue together. Each layer of a stack waits for the layer below it to land, and every landing is a queue run over the whole workspace, up to about 15 minutes (December 2026), so a stack of five spends over an hour waiting even when every check passes. Pull requests branched from `main` run their own checks side by side and land together. Prefer, in this order:

1. **Independent pull requests from `main`.** Split the work so that no pull request needs another one's commits.
2. **One pull request with several commits**, when the pieces are one subject. Each commit stays [atomic](#atomic-commits), and the subject rule above still decides what belongs together: never join two subjects to save a queue run.
3. **The shared base first, then the rest from `main`.** When several pull requests need the same change, land that change alone, then branch the others from `main`: two queue runs instead of one per pull request.
4. **A stack**, only when each pull request needs the one before it and none of them can wait to be reviewed. A stack lets its layers be reviewed in parallel; they still land one at a time.

A pull request that builds on another unmerged one targets that one's branch and names it in its description. Merge them in order, the base first: GitHub then deletes the merged branch, with the setting [CI](docs/ci.md#branch-protection) recommends, and retargets the next pull request to `main`. Merged out of order or before that retarget, it lands in the other branch instead of `main`.

`main` takes changes only through its merge queue, which checks each pull request on top of `main` and every entry ahead of it, then lands the commit it checked. Enqueue every ready pull request at once: merging one at a time repeats that check by hand and adds a full queue run per pull request. An entry that fails leaves the queue and the entries behind it are checked again, so a flaky failure costs them a re-run, which is still cheaper than landing them one at a time. Wait only for a stacked pull request's base, or when a pull request must change after an earlier one lands, such as one that regenerates files or cuts a release. Retargeting a stack to `main` does not get around the wait: the queue dropped [#851](https://github.com/codenhub/codenhub/pull/851) and [#854](https://github.com/codenhub/codenhub/pull/854), each carrying the commits of an entry ahead of it, with `invalid_merge_commit` within seconds (December 2026).

### AI review

AI reviewers run only when asked, and each draws on a limited allowance that every pull request shares and an agent cannot see. [AI review](docs/ai-review.md) lists them, how to ask each one, and which fits a change. An agent asks for a review only when the maintainer tells it to. Unless the maintainer names a reviewer, it picks one by that document's order and falls back only on a reply that says the allowance is spent, as its "Reading the replies" section describes; a message a bot posts on its own, such as CodeRabbit's "Review skipped", is neither a review nor a refusal.

Weigh a finding like any review comment: fix it, or answer why not, and resolve the thread either way.

## Releasing

Releasing is a maintainer action, separate from merging: merging changes `main`, while a release puts a version where people install or reach it, and a published version can be superseded but rarely taken back. Pushing a release tag and deploying are outward-facing; an agent asks first and never does either on its own initiative.

A release publishes one package to npm, where a version can be deprecated but never replaced. First, an ordinary pull request bumps the version and writes the changelog entry, going through the "Release readiness" list in [`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md#release-readiness). Then check the package is ready and push a tag on that merge commit, which authorizes the release:

```sh
pnpm hub release error
git tag "@codenhub/error@0.3.0"
git push origin "@codenhub/error@0.3.0"
```

The tag must name the version already in the package manifest on `main`; `.github/workflows/publish.yml` refuses the run otherwise.

Once npm has the version, if other packages install it from the `pnpm-workspace.yaml` catalog, raise its entry there in another ordinary pull request. `hub check` warns about an entry that trails the latest release; [`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md) explains why public packages install each other from releases.

A package's first release is published from a maintainer's machine, because npm cannot configure a trusted publisher for a name that does not exist yet. It is still tagged, and tagged first, since `hub publish` refuses to run without the tag on the commit it publishes; the tag is pushed once npm has the version:

```sh
git tag "@codenhub/kbd@0.1.0"
pnpm hub publish kbd
git push origin "@codenhub/kbd@0.1.0"
```

[`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md) owns the rules and [CI](docs/ci.md) the workflow. [Tooling](docs/tooling.md#trying-a-fix-before-its-release) describes how an app can try a merged fix before its release, from a tarball or a pre-release.

## Hooks

Three hooks run locally, all from `.githooks/`:

| Hook         | Checks                                                       |
| ------------ | ------------------------------------------------------------ |
| `pre-commit` | Formats and lints the staged files, re-staging what it fixed |
| `commit-msg` | The subject line shape described above                       |
| `pre-push`   | Refuses a direct push to `main`, and a misnamed branch       |

`pre-commit` checks a partly staged file as it sits on disk and never rewrites it, so the parts left out of the commit stay out. After formatting one, stage the formatted parts again and review them with `git diff --cached`.

`--no-verify` bypasses them: on `git commit` for the first two, on `git push` for the last. It is for the commit that genuinely has to land unfixed, and an agent that reaches for it MUST say so in the same breath rather than quietly route around a failing check: the point of a hook is that skipping one is visible.

[Workspace](docs/workspace.md#why-each-hook-does-that-much-and-no-more) explains why each hook checks that much and no more: what is left to `pnpm verify`, how partly staged files are handled, and why the branch name is a hook rather than wording alone.
