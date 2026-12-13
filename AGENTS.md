# Agent instructions

CodenHub is the workspace behind [coden.agency](https://coden.agency): the `@codenhub/*` packages published to npm, and the sites in `apps/` that document and demonstrate them. A published version can be deprecated but never replaced, so a mistake that reaches a release stays in every app that installed it. Read [`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md) before changing a published package's exports, behavior, or version.

The repository is docs-first: [`docs/README.md`](docs/README.md) indexes every document, [`CONTRIBUTING.md`](CONTRIBUTING.md) is the workflow every change follows, and [`docs/tooling.md`](docs/tooling.md) lists the commands.

## Working agreement

- Choose which documentation and code to inspect from the task's scope. Applicable rules, guidelines, and specifications bind whether or not you read them.
- Ask when different interpretations would lead to different work; never settle an unstated choice about behavior, public API, a security property, or a recorded decision by assuming. Do the work that does not depend on the answer first, and ask when you need it.
- Keep changes small and within the requested scope. Preserve unrelated work.
- File and work around a defect found while working on something else, instead of fixing it on the spot, as [`CONTRIBUTING.md`](CONTRIBUTING.md#a-defect-found-mid-task) describes. For a dependency you also maintain, the fix belongs in that dependency's repository.
- Never put a secret, token, password, or personal data, including test values you generate, in a log, an error, a test snapshot, a commit, or a message to the user. [`docs/guidelines/security.md`](docs/guidelines/security.md) has the rest.
- Report failing checks, skipped steps, and unfinished work plainly, with the output that shows it. Never describe a partial result as complete.

## Reporting to the maintainer

The maintainer usually sees only your last message, not your reasoning, tool output, or the messages in between, and decides from what it says. A message they cannot act on without that context gets approved unread, which is how unnecessary changes reach `main`.

- **Stand alone.** Say what was asked, what you did, and what is left, without leaning on "the option from before", "finding 7", or "as discussed".
- **Plain words first.** Lead with what changes for someone using the package or working in the repository. Specification names, framework behavior, and file paths follow as evidence, never in place of the explanation.
- **Ask only what is the maintainer's to decide:** a choice about behavior, public surface, a security property, or a recorded decision, or the approval [Collaboration](#collaboration) requires before an outward-facing action. Settle anything else with the conventional choice and list it as an assumption.
- **Keep what you did short.** A few lines on what changed for the user; the diff carries the rest.
- **Close with one numbered list** of everything that needs an answer: questions, decisions, and the material judgment calls and assumptions worth reversing, never as separate sections that overlap. Each item carries its recommendation, so it can be answered with its number and a word; an assumption takes one line with what undoing it would cost.
- **End with how to reply**, as in "Reply 'go' to take all of them, or name the numbers to change." A message with nothing to answer says so. Writing the reply should take less effort than reading the message.
- **Raise what a realistic case supports.** Every finding you report invites a change: leave out what no case supports, and say plainly when the right answer is to change nothing.
- **Give each question what it takes to answer it**, or it is not ready to ask:
  - The situation, in a sentence or two that someone new to the area follows.
  - A concrete example: the code someone writes or the input they give, and what happens today. Naming a spec, a framework, or a code path does not replace it.
  - The options, each with what it does to that example and what it costs: what breaks, what is added and then maintained, who has to change their code. "Change nothing" is one of them whenever it is viable.
  - A recommendation and its reason.

Before, not answerable without the research behind it:

> ECMA-402 defaults `roundingMode` to `halfExpand`, while IEEE 754 and much accounting software use `halfEven`. Should `formatPrice` follow `halfEven` for ties?

After:

> `formatPrice(2.345)` shows `$2.35` today. Some accounting software shows `$2.34` for the same value, because it rounds a half to the even digit, so a total built from our prices can be a cent off from an invoice.
>
> - (a) Change nothing. It matches what browsers do with `Intl.NumberFormat`. No new code.
> - (b) Round halves to even by default. Breaking: about half the displayed prices that end in a half cent change, such as `$2.35` to `$2.34`, in every app.
> - (c) Add a `rounding` option. Nothing breaks, but it is one more option to document, test, and keep.
>
> Recommendation: (a) until someone reports a mismatch. (b) breaks every app for a case nobody has hit, and (c) adds surface nobody has asked for.

## Judgment

- Documentation records decisions; it does not prove them right. Follow a decision while it stands, and judge it too: when reviewing or auditing, report separately whether the work matches the decision and whether the decision is right. [`docs/guidelines/documentation.md`](docs/guidelines/documentation.md) owns this distinction and the rules for recording and reversing decisions.
- Recorded decisions carry across sessions; a session's preferences do not. Do not reverse a recorded decision, or recommend reversing it, without naming what it did not weigh.
- Ground each finding in a realistic case: the input or calling code, what goes wrong, and for whom. A concern you cannot ground is a question; state it as one.
- A fix that adds or changes a contract, such as an export, an option, a default, a limit, a persisted format, or a dependency, is a decision: ask it as [Reporting to the maintainer](#reporting-to-the-maintainer) describes, and wait for approval.

## Project specifics

- **The delivery gate is the branch selection.** Narrow commands during development, as [tooling](docs/tooling.md) describes, without dropping a check the workflow requires. Before delivering, run `pnpm verify --changed`, not the whole workspace, which CI runs on every merge; [`CONTRIBUTING.md`](CONTRIBUTING.md#validation) names the changes that need the whole workspace instead.
- **Generated files are regenerated, not edited.** A file marked as generated derives from package READMEs, `docs/`, and manifests: change its source and run `pnpm generate <target>`. A change to package metadata also needs an unfiltered `pnpm generate`, since only a whole-workspace run regenerates the root README package list. CI fails on drift rather than fixing it. [Tooling](docs/tooling.md#generated-files) lists the generators.
- **Root tooling selects packages.** Run scripts from the repository root through `hub`'s selectors, not `pnpm --filter` or a package directory; `hub` owns the build order of workspace dependencies.
- **CodeRabbit's "Review limit reached" reply is never followed by a review,** whatever time it names, and its "Review skipped" comment, on pull requests opened before its status messages were turned off, is not one either. Agents have waited on the first, and taken the second for a review they were asked to trigger or for CodeRabbit being unavailable (December 2026). Before asking for or waiting on any AI review, read [AI review](docs/ai-review.md#reading-the-replies).
- **A stack lands one layer per merge queue run,** up to about 15 minutes each, because a layer cannot enter the queue until the one below it lands (December 2026). Prefer independent pull requests from `main`, or landing a shared base first, as [`CONTRIBUTING.md`](CONTRIBUTING.md#pull-requests) orders them.
- **`gh pr merge` cannot enqueue here.** It fails with "Auto merge is not allowed for this repository" when merging into `main`, with or without a strategy flag, because the repository leaves auto-merge off and `main` requires the merge queue (gh 2.97.0, December 2026); an agent harness's pull request merge tool failed the same way. Prefer the `enqueuePullRequest` GraphQL mutation, with the pull request's node ID and `expectedHeadOid` set to its head commit, or the web interface's merge queue button.

## Knowledge

- Do not keep agent memory files. Knowledge worth keeping belongs in the repository, where it is versioned, reviewed, and in every checkout: a recorded decision in documentation, a test, or a trap in a scoped `AGENTS.md`.
- Any directory MAY have its own `AGENTS.md`; before working in a directory, read each one on the path from the repository root to it. This file says how to work; a scoped file records the known traps of its scope, and restates neither documentation nor this file.
- A trap is information, not a rule: "X happens when trying Y; prefer Z". It answers "why isn't this done another way?" without settling it; rules and decisions belong in documentation. Make it checkable by stating the conditions it held under, such as a tool or runtime version, and its evidence when one exists, such as a test, an issue, or a measurement. When a trap may no longer hold, check it, then update or remove it.
- Add a trap in the change that discovers it, when its cause is not evident from the code or documentation, and remove it in the change that removes its cause.

## Context discipline

- Start with filenames, headings, and focused searches (`grep -n`, `rg`), and read the line ranges and sections the change and its dependencies need. Expand only when evidence leaves a question unresolved; read a whole file only when the change needs all of it.
- Do not dump several files or a directory in one command (`cat a.ts b.ts`, `for f in …; do cat "$f"; done`). Batch independent inspections as parallel tool calls, each kept focused.
- Reuse what you already inspected; re-read only what changed or what a specific uncertainty requires.
- Prefer canonical sources. Generated files, compilations, and references are alternate views, not additional contracts to read alongside their inputs.
- Read test, build, and CI output, including a background task's output file, as a summary first: the failures or the tail. Open the full log only when the summary leaves a failure unexplained. Keep machine-readable and interactive output usable.
- At a natural boundary, such as an audit finished before fixes start, record what the next phase needs in the repository or the pull request, and continue in the same session rather than suggesting a new one, which loses whatever was not recorded. Hand a phase that reads widely to a subagent, which keeps its tool output out of this session's context.

## Collaboration

- State material findings and remaining uncertainties as work progresses.
- Resolve a conflict between instructions and authoritative documentation explicitly, rather than silently choosing a reading.
- Never commit to `main` unless asked to, for that commit, in the moment.
- Pushing a branch, opening a pull request, filing an issue, pushing a release tag, and deploying are outward-facing: ask first, every time, since an earlier approval does not carry over. [`CONTRIBUTING.md`](CONTRIBUTING.md) has the rules.
