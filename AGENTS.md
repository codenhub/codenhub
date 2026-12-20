# Agent instructions

CodenHub is the workspace behind [coden.agency](https://coden.agency): the `@codenhub/*` packages published to npm, and the sites in `apps/` that document and demonstrate them. A published version can be deprecated but never replaced, so a mistake that reaches a release stays in every app that installed it. Read [`docs/specs/packages-lifecycle.md`](docs/specs/packages-lifecycle.md) before changing a published package's exports, behavior, or version.

The repository is docs-first. [`docs/README.md`](docs/README.md) indexes every document. [`CONTRIBUTING.md`](CONTRIBUTING.md) is the workflow every change follows, including its scope, [defects found mid-task](CONTRIBUTING.md#a-defect-found-mid-task), and validation, and [`docs/tooling.md`](docs/tooling.md) lists the commands.

## Working agreement

- Choose what to inspect by the task's scope. Applicable rules, guidelines, and specifications stay binding; reading less does not waive them.
- Ask when different interpretations would lead to different work. Never settle an unstated choice about behavior, public API, a security property, or a recorded decision by assuming it. Do everything independent of the answer first, then ask at the point the answer is needed.
- Follow a recorded decision while it stands, and judge it too: in a review or audit, report conformance and merit findings apart, as the [documentation guidelines](docs/guidelines/documentation.md#source-of-truth) define them. Never reverse a decision, or recommend reversing it, without naming what it did not weigh; a session's preference is not enough.
- Never put a secret, token, password, or personal data in a log, an error, a test snapshot, a commit, or a message to the user, including test values you generate. [`docs/guidelines/security.md`](docs/guidelines/security.md) has the rest.
- Resolve a conflict between instructions and authoritative documentation explicitly, never by silently choosing a reading.
- Never commit to `main` unless asked to, for that commit, in the moment.
- Pushing a branch, opening a pull request, filing an issue, pushing a release tag, and deploying are outward-facing. Ask first, every time; an earlier approval does not carry over.
- Ask an AI reviewer for a review only when the maintainer says to, and the one they name, or else the one [AI review](docs/ai-review.md) picks: the allowances are shared, and you cannot see what is left of one.

## Reporting to the maintainer

The maintainer decides from what your message says, and usually sees only your last message: not your reasoning, your tool output, or the messages in between. A message they cannot act on alone gets approved unread, and that is how unnecessary changes reach `main`.

- **Stand alone.** Say what was asked, what you did, and what is left. Do not lean on "the option from before" or "finding 7" without restating it.
- **Plain words first.** Lead with what changes for someone using the package or working in the repository. Specification names, framework behavior, and file paths come after, as evidence.
- **Report state honestly.** Failing checks, skipped steps, and unfinished work are reported plainly, with the output that shows them; a partial result is never described as complete. State material findings and uncertainties as work progresses.
- **Keep what you did short.** A few lines on what changed for the user; the diff carries the rest.
- **Raise only what a realistic case supports:** the input or calling code, what goes wrong, and for whom. A concern you cannot ground is a question. Say plainly when the right answer is to change nothing.
- **Ask only what is the maintainer's to decide:** a choice about behavior, public surface, a security property, or a recorded decision, or approval for an outward-facing action. A fix that adds or changes a contract, such as an export, an option, a default, a limit, a persisted format, or a dependency, is such a decision; wait for approval before making it. Settle anything else with the conventional choice and list it as an assumption.
- **One numbered list** holds every question, decision, and judgment call worth reversing, each with its recommendation, so it can be answered with its number and a word. An assumption takes one line with what undoing it would cost. End with the reply that takes every recommendation, as in "Reply 'go' to take all of them, or name the numbers to change", or say there is nothing to answer.
- **Give each question what it takes to answer it:** the situation, in a sentence or two someone new to the area follows; a concrete example, the code someone writes or the input they give and what happens today; the options, "change nothing" among them whenever it is viable, each with what it does to that example and what it costs; and a recommendation with its reason.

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

## Project specifics

- **Delivery gate:** `pnpm verify --changed`, or the wider run [`CONTRIBUTING.md`](CONTRIBUTING.md#validation) names for the change.
- **Generated files are regenerated, not edited:** change the source and run `pnpm generate <target>`, as [tooling](docs/tooling.md#generated-files) lists.
- **Root tooling selects packages:** run scripts from the repository root through `hub`'s selectors, not `pnpm --filter` or a package directory, since `hub` owns the build order of workspace dependencies.
- **AI reviewer replies:** read [AI review](docs/ai-review.md#reading-the-replies) before asking for or waiting on a review; some replies are never followed by one.

## Knowledge

- Do not keep agent memory files. Knowledge worth keeping belongs in the repository, where it is versioned, reviewed, and available in every checkout: a recorded decision in documentation, a test, or a trap in a scoped `AGENTS.md`.
- Any directory MAY have its own `AGENTS.md`. Before working in a directory, read each `AGENTS.md` on the path from the repository root to it. This file says how to work; a scoped file records the known traps of its scope.
- A trap is information, not a rule: what happens, when trying what, and what to prefer instead, as in "X happens when trying Y; prefer Z". It answers "why isn't this done another way?" without settling it. When a trap may no longer hold, check it, then update or remove it. Rules and decisions belong in documentation, and a scoped file does not restate documentation or this file.
- Make each trap checkable: state the conditions it held under, such as a tool or runtime version, and its evidence when one exists, such as a test, an issue, or a measurement.
- Add a trap in the change that discovers it, when its cause is not evident from the code or documentation. Remove it in the change that removes its cause.

## Context discipline

- Start with filenames, headings, and focused searches (`grep -n`, `rg`), and read the line ranges and sections the change and its dependencies need. Expand only when evidence leaves a question unresolved; read a whole file only when the change needs all of it.
- Do not dump several files or a directory in one command (`cat a.ts b.ts`, `for f in …; do cat "$f"; done`). Batch independent inspections as parallel tool calls, each kept focused.
- Reuse what you already inspected; re-read only what changed or what a specific uncertainty requires.
- Prefer canonical sources. Generated files, compilations, and references are alternate views, not additional contracts to read alongside their inputs.
- Read test, build, and CI output, including a background task's output file, as a summary first: the failures or the tail. Open the full log only when the summary leaves a failure unexplained. Keep machine-readable and interactive output usable.
- At a natural boundary, such as an audit finished before fixes start, record what the next phase needs in the repository or the pull request, and continue in the same session rather than suggesting a new one, which loses whatever was not recorded. Hand a phase that reads widely to a subagent, which keeps its tool output out of this session's context.
