---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: Continuous integration workflows, deployments, publishing, and the checks that report on pull requests.
---

# Continuous integration

`.github/workflows/ci.yml` verifies every pull request and every merge-queue check. It runs the same script a contributor runs locally, `pnpm verify`, so a green run means `verify` passed rather than that some CI-only approximation of it did. [Workspace](workspace.md) says what each script guarantees.

## Toolchain

CI reads the versions [Workspace](workspace.md#toolchain) declares rather than repeating them, so local and CI runs resolve the same ones.

Setup, the toolchain and an install from the lockfile, lives in the composite action `.github/actions/setup`, so every job that needs the project sets it up the same way. A lockfile that disagrees with the manifests fails the install rather than being rewritten in CI.

## The workflow

The workflow runs `Verify` without the browser suites, which run in jobs of their own; [Jobs](#jobs) lists every job and what it runs. A full run is too slow to wait for, so this repository selects, under three rules:

- **The whole workspace is checked before the merge lands.** A merge queue runs the full check on the merge result and drops a pull request that fails it. Without one, pull requests go green on their own packages while their merges fail on `main`, in packages those pull requests never touched.
- **A change to `.github/` runs everything.** A workflow or the setup action belongs to no package, so a selection by changed package selects nothing and the run passes without exercising the change.
- **The run asserts the ref it compares against.** A selection against the base branch needs that ref in the checkout (`fetch-depth: 0`), and the job checks it exists before selecting: `--changed` falls back to working-tree changes when its ref is missing, which in CI would check nothing and report success.

`Working tree is clean` fails when a check has left a tracked or untracked file changed: a check that writes has changed what it was checking.

Runs for the same pull request cancel each other, because only the newest push is worth a verdict. A merge-queue run never cancels: it is the authoritative check of the commit that lands. The workflow's token is read-only (`permissions: contents: read`); a job that needs more asks for it on that job alone.

### Triggers and selection

| Event          | Selection                                                                           |
| -------------- | ----------------------------------------------------------------------------------- |
| `pull_request` | `--changed=origin/<base branch>`, or the whole workspace when it changes `.github/` |
| `merge_group`  | The whole workspace, with no selector                                               |

A pull request checks what it changed, which keeps the run fast; the queue checks everything, so nothing lands unverified because it sat outside a changed package. Requiring the queue is repository settings, in the ruleset for `main` ([below](#branch-protection)); the `merge_group` trigger lets the required checks report in it.

CI does not run on a `push` to `main`: the queue lands the exact commit it tested, its passing checks are already attached to it, and the ruleset lets nobody bypass the queue. Rejected: a `push` run as the record of the landed commit, a third run per pull request on an identical commit. The trigger comes back if the ruleset ever gains a bypass actor or stops requiring the queue, since a commit could then reach `main` without a full run.

The verification sequence builds declarations before `hub check` inspects them, so its `undocumented-export/missing-jsdoc` errors fail `Verify` when a selected package exposes a typed export without JSDoc/TSDoc ([code guidelines](guidelines/code.md)).

The scripts the workflow runs are `hub` commands, `hub verify`, `hub generate --dry-run`, and `hub browsers`, which all run locally; [tooling](tooling.md) describes them.

### Jobs

The jobs run in parallel, except that `browser` and `drift` wait for `playwright`, which takes seconds, and `browser-result` waits on `browser`, so a stale generated file is reported without waiting for the slowest suite.

| Job              | Runs                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `verify`         | `pnpm verify --skip=test:browser <selector>`                                                                                                                                   |
| `playwright`     | Reads the `playwright-core` version from `pnpm-lock.yaml` and names the Playwright image for it                                                                                |
| `browser`        | In that image: `pnpm hub browsers <selector> -- <engine>`, then `pnpm test:browser <selector> -- --project='*<engine>*'`, then an assertion that the working tree is unchanged |
| `drift`          | `pnpm generate --dry-run`, then an assertion that the working tree is unchanged                                                                                                |
| `browser-result` | Nothing; it passes only when every `browser` job passed                                                                                                                        |
| `floor`          | Switches to the Node.js `.node-floor` names, then `pnpm test <packages on the floor> <selector>`                                                                               |
| `runtimes`       | `pnpm hub wasm:check`, then `pnpm hub test:bun` and `pnpm hub test:deno`, each on the selected packages that define that script                                                |

Every selecting job, `verify`, `floor`, `runtimes`, and `browser`, asserts the base ref exists before running. `verify` skips the browser step because the `browser` job owns it.

`floor` exists while a published package keeps the floor of the Node.js line before the one `.nvmrc` pins, as [package lifecycle](specs/packages-lifecycle.md#nodejs-support) allows. It installs on the pinned version, since the root `engines` refuses any other, then switches to the `.node-floor` version and runs the unit and integration suites of every public package whose `engines.node` names that major, with `verify`'s selection. The list is read from the manifests, so a package that raises its floor leaves the job in the same change, and the change that deletes `.node-floor` deletes the job. Prerequisite builds run on the floor too; browser suites, which test browsers rather than Node.js, do not. It is a required check, because a floor no required check tests is a claim nothing holds.

`runtimes` runs a package's `test:bun` and `test:deno` on the versions the job pins, and rebuilds a committed WebAssembly binary with the toolchain its crate pins, failing when the bytes differ (`wasm:check`). The list comes from the selected packages' scripts, so it installs Rust, Bun, and Deno only when a selected package needs them, and a package joins by defining the script. Bun and Deno are pinned, so a new runtime release cannot fail an unrelated pull request; moving them is a change to `ci.yml`.

`browser` is a matrix of one job per engine, `chromium`, `firefox`, and `webkit`, each split into three shards with Playwright's `--shard`, which every package's run receives. The engines share nothing, and sharding trades runner minutes, which cost nothing on a public repository, for wall-clock time. An empty shard passes, and so would a package that finds no test at all, so the first shard of each engine lists every selected package's tests unsharded first with `--list`, which starts no browser and keeps the "No tests found" failure. Pull requests shard the same way. Rejected: choosing the shard count per event, which needs a step that computes the matrix and saves no time anyone waits on. Rejected: more workers per job, which a four-core runner cannot give.

`fail-fast` is off for the matrix: "Firefox broke" and "WebKit broke" are different findings.

`browser-result` exists because the ruleset requires a check by name and a matrix reports one per job. It carries that name and passes only when every engine job passed, so adding or removing an engine changes `ci.yml` alone. It runs under `always()`: a job that runs only on success is skipped when an engine fails, and a skipped required check blocks a pull request without saying why.

Each job installs only its own engine and selects it with one glob, which works because every Playwright project is named after its engine ([tests](specs/tests.md)).

The `browser` and `drift` jobs run in Playwright's image, `mcr.microsoft.com/playwright:v<version>-noble`, which carries a headless browser's system libraries and one Playwright version's browsers. The `playwright` job reads the version from `pnpm-lock.yaml`, so an upgrade moves CI with it, and fails when the lockfile holds more than one `playwright-core` version, or none; it runs first because a container's image is fixed before any step. The jobs run as the runner's user, `--user 1001`: the mounted workspace and home are that user's, and Firefox refuses to start as root in a home another user owns. Rejected: `--with-deps` on a bare runner, because its apt mirror stalls and a timed-out `sudo apt-get` keeps the lock a retry needs.

The image is named by tag, not pinned by digest as actions are: the tag names one exact version derived from the lockfile, so it changes only with a reviewed upgrade, where a digest would need a hand update beside each one. The install still runs through `hub browsers`, which downloads nothing in the image and notices an image and a lockfile that disagree. Playwright artifacts are uploaded only when a job fails, named per engine so jobs cannot overwrite each other's.

The clean-tree assertion also catches what an install writes: pnpm chmods the `bin` targets it links, so a tracked `bin` whose mode disagrees with the index shows as modified on Linux and nowhere on Windows. `packages/tools/src/cli.ts` is tracked `100755` for that reason.

`drift` is a gate rather than a fix: `hub generate --dry-run` lists the files that no longer match their sources and exits non-zero without writing, and the next step asserts nothing was written, with `git diff --exit-code` for tracked files and an empty `git status --porcelain` for created ones. A bot does not regenerate them, because the author is the one who knows whether the source change was intended. `drift` also installs Chromium, since `@codenhub/styles`' `styles-palette` generator computes `./palette` by rendering composed colors in a real browser (`packages/styles/docs/internal/generated-palette.md`), and it runs in the same image, as the same user, as the `browser` job's chromium leg.

## Changing the workflow

Prefer adding a check to the gate over adding a step to the workflow. A step only CI can run is a step nobody can reproduce before pushing, and that is how CI turns into a second build system.

### Pinning third-party actions

Every action from another repository is referenced by full commit SHA, with the release it corresponds to in a trailing comment:

```yaml
uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

A tag is a mutable pointer, so a compromised or retagged release changes what runs here without any change landing in this repository; a SHA cannot move, which turns an upgrade into a reviewable diff. The comment carries the version, since a bare SHA says nothing about how far behind it is.

The rule is all or nothing: with some actions pinned and others not, a reader cannot tell a reviewed reference from a missed one. Adding an action means resolving its SHA in the same change. The repository's Actions settings enforce it, refusing a workflow that references another repository's action by anything but a full SHA.

`./.github/actions/setup` is not pinned: it is a path in this repository, versioned by the commit under test.

For a hand upgrade, resolve the new SHA with `gh` and update the comment alongside it:

```sh
gh api repos/actions/checkout/commits/v7.0.1 --jq .sha
```

## Dependency updates

`.github/dependabot.yml` proposes weekly updates for the GitHub Actions, including the composite actions under `.github/actions/`, and for npm, where an update arrives as a catalog change in `pnpm-workspace.yaml` with the lockfile. It moves an action's SHA and its version comment together. Every update pull request is labelled `type:chore`.

The groups take minor and patch updates only, one grouped pull request per ecosystem and directory each week; Dependabot groups each listed directory on its own, so two pull requests for the actions in one week is the configuration working. A major update arrives on its own: it may need code changes, and inside a group it would hold the routine updates back.

`@types/node` never takes a major update from Dependabot, because types for a newer Node.js accept APIs the pinned runtime lacks; it moves by hand with `.nvmrc`. A dependency held back for a known breakage gets an `ignore` entry with the reason and the condition for removing it.

Rejected: Renovate, which runs as a GitHub App with a configuration of its own, while Dependabot is built into GitHub and already raises the security updates.

## Branch protection

The workflow reports; it does not block on its own. What blocks is the ruleset for `main`, repository settings no file here can enforce, with no bypass actors:

| Setting                | Value                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| Required status checks | `Verify`, `Browser tests`, `Generated files`, and `Node.js floor`, from the GitHub Actions app |
| Merge queue            | Required, merging with a merge commit, grouped so all entries must pass                        |
| Pull request required  | Yes, with every review thread resolved, and merge commits only                                 |
| Force pushes, deletion | Refused                                                                                        |

Binding the checks to the GitHub Actions app stops any other integration from reporting a passing check under the same name. With no bypass actors, a maintainer's direct push to `main` is refused rather than stopped only by the `pre-push` hook, which `--no-verify` skips. The merge queue is what lets pull requests check only what they changed ([Triggers and selection](#triggers-and-selection)). `Browser tests` is the `browser-result` job's name, so the rule names no engine.

"Automatically delete head branches" is on in the general settings: deleting a merged branch is what makes GitHub retarget a pull request built on it to that branch's own base, and with the branch left behind the next pull request merges into it and never reaches `main`.

## Other workflows

Three of the workflows below verify too, and are separate only for their trigger.

### Tailwind versions

`.github/workflows/tailwind.yml` is a matrix of two jobs, one per Tailwind version, for `@codenhub/styles/tw`, whose output a consumer's own Tailwind compiles. It has to work anywhere in the range its guide documents, `packages/styles/docs/integrating/tailwind.md`, while the workspace tests the one version its catalog pins. Each job installs `tailwindcss` at the floor read from that guide's ``(`>=x.y.z <5`)``, so raising the floor there moves the job, or at the newest 4.x, with `@tailwindcss/cli` at the same version, then runs the package's integration suite, which compiles `/tw` as a consumer does. The package's own build keeps the catalog's `@tailwindcss/node`. The range is read from the guide because the package declares no `tailwindcss` peer: an optional one still takes part in npm's resolution, so a project on Tailwind 3 failed `npm install` with `ERESOLVE` even when it only linked the compiled CSS.

It is a workflow of its own for its `paths` filter: a pull request starts it only when it changes `packages/styles/` or `.github/`, and `paths` does not apply to a merge group, so the queue always runs both jobs. Rejected: keeping the jobs in `ci.yml`, where each would check out and install before skipping on most pull requests. Rejected: a gating job in `ci.yml`, which still starts a job on every pull request and keeps in shell a comparison GitHub already has.

The three rules of [The workflow](#the-workflow) hold: the queue runs the suite on every merge result, a change to `.github/` runs it, and GitHub evaluates the filter against the pull request's own diff, so no ref has to be in a checkout. The workspace-wide files `--changed` widens on, such as the lockfile, are not in the filter, since they would start both jobs on every dependency update and the queue runs them anyway.

It is not a required check: a new Tailwind release can fail it on a pull request that changed nothing about Tailwind, a finding to file rather than a reason to block the merge, and a required check a filter skips would leave a pull request waiting.

### Vite versions

`.github/workflows/vite.yml` is the same arrangement for `frisket/vite`, which runs inside the consumer's Vite anywhere in the range of its optional `vite` peer. It is a matrix of four jobs: the floor, read from the peer's `>=x.y.z` in `packages/frisket/package.json`, and the newest 5.x, 6.x, and 7.x; the catalog's Vite runs in `ci.yml`. Each job installs that Vite as `vite-under-test`, since Vitest needs a Vite of its own and Vitest 4 needs Vite 6 or newer, then runs `src/vite/plugin.test.ts` with `VITE_UNDER_TEST` naming it. Its filter names `packages/frisket/`, `packages/file-scanner/`, which the plugin reads files with, and `.github/`; its triggers and why it is not required are as for Tailwind.

### PostCSS versions

`.github/workflows/postcss.yml` is the same arrangement for `frisket/postcss` and its optional `postcss` peer: one job, at the floor read from the peer's `>=x.y.z` in `packages/frisket/package.json`, which installs that PostCSS as `postcss-under-test` and runs `src/postcss/plugin.test.ts` with `POSTCSS_UNDER_TEST` naming it. Its filter, triggers, and why it is not required are as for Vite.

### Deployments

The main site (`codenhub.dev`), the documentation site, and the demo site each deploy through their own Cloudflare Workers Builds project, connected from the Cloudflare dashboard: `codenhub` serves `apps/www/dist`, `codenhub-docs` serves `apps/docs/dist`, and `codenhub-demo` serves `apps/demo/dist`. `apps/*/wrangler.jsonc` describe what each serves, and the rest is dashboard state. `docs/roadmap.md` records why the split exists.

A push starts no build: each project's Build watch paths excludes `*`, since Workers Builds has no setting that turns production builds off and keeps deploy hooks. Two triggers call the projects' deploy hooks instead:

- `.github/workflows/deploy.yml` runs on every push to `main`. `hub deploy:affected --changed=<the commit the push started from>` names the sites the push can change, and the workflow calls only their hooks. Run by hand (`workflow_dispatch`), it rebuilds all three, which recovers a failed hook and picks up a change made outside this repository, such as the brand assets.
- `.github/workflows/publish.yml` calls the `codenhub` and `codenhub-docs` hooks once `hub publish` succeeds, because a release changes what those sites show without changing their inputs ("Publish-scoped content" below).

A deploy hook builds the head of `main` when Cloudflare starts the build, and Cloudflare returns a build still queued rather than starting a second, so the last deploy is always the head of `main`. `deploy.yml` therefore has no concurrency group, which would be wrong: GitHub cancels the pending run it replaces, and that run may be the only trigger for a site the newer push did not change.

Cloudflare still builds a push that changes no files, and one with 20 or more commits or 3,000 or more changed files; either costs one build too many.

#### Which sites a push changes

`hub deploy:affected` reads `DEPLOYED_SITES` in `packages/tools/src/deploy/affected-sites.ts`. A changed path affects a site when it is:

- in the site's app, or in a workspace package the app depends on, directly or transitively, read from the manifests' `workspace:*` dependencies;
- one of the root files every build reads: `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `tsconfig.json`, `.nvmrc`, and `.npmrc`; or
- a path outside the dependency graph that the site also reads from the working tree: every `packages/**/package.json` for the main and documentation sites, every `packages/*/demo/package.json` for the demo site.

Within the app and its dependencies, files no site build reads from the working tree are ignored: at a package's root, `README.md` and its `README.<locale>.md` translations, `LICENSE`, `NOTICE`, `llms.txt`, `llms-full.txt`, `AGENTS.md`, the Vitest and Playwright configs, `tsconfig.test.json`, and the `docs/`, `tests/`, and `bench/` directories; and `*.test.ts` anywhere. A package's `playground/` counts only for a site that builds that package's `demo/`, since a demo may use the playground as its page, as the toaster, styles, and theme demos do. Package prose is read only from the release-tag snapshot, which a push does not change. A package nested in a dependency, such as `packages/styles/demo`, counts only if the site depends on it.

Rejected: a hand-kept list of excluded paths per project, which the first new import or dependency makes wrong, shipping a stale site without a word. The graph cannot drift that way: an app that gains a dependency gains its trigger in the same change. What stays hand-kept is the ignore list above and each site's extra reads, which change only when a site starts reading a new kind of working-tree file, and such a change adds the pattern to `DEPLOYED_SITES` too.

#### The main site

In a production build the main site reads its package content from the same release-tag snapshot as the documentation site: manifests, public docs paths (keys only, for slugs and changelog presence), `llms.txt` presence, each `README.md` and its translations, declared logos, `size.json`, and the release history in `releases.json`. From the working tree it reads `packages/*/demo/package.json`, to decide which packages link to a demo, and every package manifest for one exception: a `listed: false` there keeps out a released package whose tag has no `codenhub` metadata. The read narrows to demo manifests once the fallback in [package metadata](specs/packages-metadata.md#releases-without-metadata) is removed. Beyond its app, it builds against `@codenhub/site`, `@codenhub/i18n`, `@codenhub/icons`, `@codenhub/styles`, and `@codenhub/tools`, and what they depend on.

#### The documentation site

A production build reads package content only from the release-tag snapshot, so package `docs/`, READMEs, `LICENSE`, `NOTICE`, and `llms*.txt` in the working tree cannot change it; an edit reaches the site with the package's next release. Apart from source it reads `packages/*/package.json`, for the `codenhub.docs.versions` the snapshot keeps, and `packages/*/demo/package.json`, whose presence decides whether a package links to its demo. The `dev`, `debug`, and `demo` workspaces are `private: true` and left out of the package summaries. Beyond its app, it builds against `@codenhub/site`, `@codenhub/icons`, `@codenhub/styles`, and `@codenhub/tools`, and what they depend on.

#### Publish-scoped content

A push to `main` does not say whether a package's new documentation has reached npm, so a production build of either site reads package content from a tree written from release tags, never from the working tree. [The tools architecture](../packages/tools/docs/internal/architecture.md#published-snapshot) describes how the tree is built.

- Each package is read at its newest stable `<name>@<version>` tag. A pre-release tag is skipped, since it publishes under `next` and the site documents what `npm install` resolves; a package with only pre-release tags is absent. The documentation site also keeps the archived versions [documentation versions](specs/packages-docs-versions.md) lists, each from its own tag.
- A package reaches the documentation site only when it has a release tag and its manifest at that tag declares `codenhub.docs`; the main site keeps every released public package. There is no fallback to the working tree, which would publish the documentation of a package never tagged. The working tree is read only for `listed: false` on a package whose tag has no `codenhub` metadata, and for `codenhub.docs.versions`.
- A failure is never treated as "nothing published". A failed tag fetch, an unreadable tag, a package no longer where its tag put it, or a tag holding a different package there fails the build rather than drops the package, so a package that moves directories needs a release from its new location before the site builds again. Content at an archived tag the site cannot build drops that version with a warning; a tag that cannot be fetched or read still fails the build ([documentation versions](specs/packages-docs-versions.md)).
- Only a production build reads the snapshot; `astro dev` reads the working tree, so editing a package's docs still hot-reloads.
- A publish refreshes the content: `publish.yml` calls the `codenhub-docs` and `codenhub` deploy hooks once `hub publish` succeeds. A push-triggered build re-derives the same snapshot, so it never shows more than what published, and stays the only trigger for content that is not package content, such as the sites' own pages.
- A documentation-only fix to a published package waits for the package's next release, since both triggers read the same snapshot.

#### The demo site

`apps/demo/docs/internal/architecture.md` owns how the demo site's output is built. It reads no Markdown and no release-tag snapshot. `apps/demo/src/lib/demo-integration.ts` discovers demos by listing `packages/*/demo/package.json`, copies each demo's `dist/`, failing the build when one is missing, and writes the sitemap from the pages they built. Its build inputs beyond its app are the demo packages `apps/demo/package.json` names, the packages they demonstrate, and `@codenhub/site`, `@codenhub/icons`, `@codenhub/styles`, and `@codenhub/tools`. A new demo that `apps/demo/package.json` does not name yet still triggers a build through its manifest, and that build fails on the missing `dist/` rather than leaving the demo out without a word.

### Previews

All three Cloudflare projects build the production branch only; builds for other branches are off, to save build minutes. Pull requests do not build the site: the workflow above checks them, and nothing else. A maintainer asks for a preview with `pnpm hub preview:deploy <site>`, as [tooling](tooling.md#hosted-previews) describes, which needs no credentials in this repository. It previews a working tree, not the merge.

### Publishing

`.github/workflows/publish.yml` publishes one package to npm, the only workflow that changes anything outside this repository.

It triggers on a tag matching `@codenhub/*@*`, or on the tag of an unscoped package the workflow lists by name, such as `frisket@*`, and on nothing else. Unscoped packages are listed one by one rather than matched by `*@*`, so a tag nobody planned starts no run; a new unscoped package adds its pattern before its second release. The tag names the package and the version, `@codenhub/error@0.3.0`, and that pairing is the authorization: `hub publish` refuses the run when the tag's version is not the manifest's at the tagged commit. A merge never publishes, which keeps a version bump revertible until someone tags it. [Package releases](specs/packages-releases.md#who-publishes) owns who publishes, trusted publishing, provenance, and first releases.

The `publish` job's body is one command, which a maintainer can run locally too:

```sh
pnpm hub publish --from-tag="$GITHUB_REF_NAME" --skip=test:browser
```

`--skip=test:browser` is there because the `browser` matrix owns those suites, `browser-result` is required on `main`, and this job installs no browser engines, so `hub verify` would fail to launch WebKit and block a release the merge gate cleared. The tagged commit still runs the rest of `verify` and the preflight.

The `publish` job holds `id-token: write` for the trusted-publishing exchange, and no npm token exists in this repository or its Actions secrets. The workflow asserts the npm version, 11.5.1 or newer, that trusted publishing needs rather than installing one, so an npm that cannot do the exchange fails by name rather than as an authentication error inside `npm publish`.

A package's first release is published by a maintainer with `hub publish <package>`, and the workflow then runs on its tag, finds the version on npm, and succeeds without publishing, so the GitHub release is created and the sites rebuild as for a workflow publish. A tag push runs the workflow and `hub publish` as they were at the tagged commit, so a tag added to an older commit, to record a version published before tags were kept, runs whatever that commit had; it still serves the documentation site on its next build, and a refused run it starts can be cancelled.

A tag can be pushed by anyone with write access, from any commit, so the job runs in the `npm` environment, which requires a maintainer's approval and admits only the tags it lists, `@codenhub/*@*` and one pattern per unscoped package. That list is repository settings, separate from the trigger, and the two must name the same patterns: a tag the trigger accepts but the environment does not fails before publishing.

#### The GitHub release

A second job, `release`, cuts a GitHub release from the same tag once `publish` succeeds, so the Releases tab and its Atom feed carry the history npm has. Its notes are the version's `docs/changelog/<version>.md` page when the package keeps a changelog, and GitHub's generated notes otherwise; a pre-release is marked as one. It runs `gh release create` directly, since it touches GitHub metadata rather than the package.

It is a separate job because `gh release create` needs `contents: write`, and the `publish` job runs repository-controlled build code that must never share a step with a push credential. `publish` stays `contents: read` with `persist-credentials: false`, and only `release`, which runs nothing from the checkout, holds the write scope. Before creating the release it re-fetches the tag and stops if it no longer points at the published commit, since anyone with write access can force-move a tag. A missing release never undoes the publish; it is re-creatable by hand with the same command.

#### Credentials

The workflow's default permission is `contents: read`; `contents: write` is the `release` job's alone. Four secrets exist, none for publishing. `CLAUDE_CODE_OAUTH_TOKEN` is the Claude review's, below. `CLOUDFLARE_WWW_DEPLOY_HOOK_URL`, `CLOUDFLARE_DOCS_DEPLOY_HOOK_URL`, and `CLOUDFLARE_DEMO_DEPLOY_HOOK_URL` are the `codenhub`, `codenhub-docs`, and `codenhub-demo` deploy hooks: `deploy.yml` calls each for a push that changes its site, and `publish.yml` calls the first two once `hub publish` succeeds. Each can only trigger a rebuild of its one project and cannot read or change anything. In `publish.yml` a missing or unreachable hook only warns, since the version is already on npm; in `deploy.yml` it fails the run, since no push builds a site by itself. The repository carries the build, never a key that publishes; keep that property when a deployment or the publishing changes.

### Claude review

`.github/workflows/claude-review.yml` runs `anthropics/claude-code-action` when a pull request comment mentions `@claude`, such as `@claude review`. It is one of the on-demand reviewers [AI review](ai-review.md) lists, and never a required check. It runs Opus, named in `claude_args`, where the action defaults to Sonnet, since Claude is asked for only on the riskiest pull requests. Each run spends the maintainer's Claude subscription and holds a secret, which shapes the rest:

- **Only maintainers start a run.** The action ignores a mention from anyone without write access, and from bots, since `allowed_non_write_users` and `allowed_bots` are unset. The job's condition also skips a comment from anyone who is not an owner, member, or collaborator before the job joins its per-pull-request queue: a newer pending run replaces a queued one, so a mention the action would reject could otherwise discard a maintainer's review. Rejected: a label as the trigger, which takes triage access, a gate no stronger in practice, and cannot carry instructions or ask again without being removed first.
- **A pull request from a fork is refused** in the first step, since its text could steer Claude toward the token. One worth a review is pushed to a branch here first. CodeQL's `actions/untrusted-checkout` and `actions/untrusted-checkout-toctou` alerts on the head checkout are dismissed as won't fix: only a commenter with write access starts a run, nothing in the run executes the checkout, and the action restores `.claude/` and `.mcp.json` from a trusted branch before Claude reads them.
- **Agent mode, not tag mode.** The workflow passes a `prompt`, so the run posts only what the prompt asks for: one inline comment per finding and a summary of a fixed shape, a line with the head commit and the count, then one line per finding. Tag mode would post a progress comment and grant `git add`, `commit`, `push`, and `rm` wrappers that push with the app's token whatever `contents: read` says. `--disallowedTools` still denies edits and those commands, in case a later version grants them, and `--permission-mode default` keeps Claude to the allowed list (`gh pr view`, `gh pr diff`, `gh pr comment`, and file reads) and Claude Code's read-only commands, such as `cat` and `grep`, where the action's default, auto mode, may run anything. The checkout is the pull request's head.
- **The app's token is readable during a run.** Claude comments as the Claude GitHub App, reached through the run's OIDC token (`id-token: write`). That token is in Claude's environment, where `gh` needs it, and in the `origin` URL the action writes into `.git/config`, as the action's `docs/security.md` describes; it stops working when the run ends. Anyone can comment on a public repository, so the prompt tells Claude to read only the diff, the description, and the mention, never the comments, and never to print a token: instructions it usually follows, not a guarantee. The checkout saves no token of its own (`persist-credentials: false`). Rejected: denying reads of `.git` tool by tool, which any read-only command left off the list gets past.

The mention reaches Claude through an environment variable and is the only comment it reads, so a focus or context from the conversation goes in it, as in `@claude review, focus on the cache`.

The one secret, `CLAUDE_CODE_OAUTH_TOKEN`, is made with `claude setup-token` while signed in to the Claude account the reviews bill to; which account installed the GitHub App does not matter. It can spend a paid allowance, so it is the credential here with the most to lose: replace it at once if a run's log ever shows it, and revoke it when the workflow is removed.
