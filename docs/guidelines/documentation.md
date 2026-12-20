---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: Durable repository-level documentation under root `docs/`.
---

# Documentation guidelines

This document defines how the documentation in this repository is structured, maintained, interpreted, and written, including this document itself. The [writing guidelines](writing.md) cover text for users and the voice of everything a person reads.

## Required header

Every document in `docs/` MUST start with YAML frontmatter containing `status` and `last_updated`, and `scope` unless the title alone makes it clear, in this order:

- `status`: how reliable and authoritative the document is.
- `last_updated`: the date of the last meaningful content change, in `YYYY-MM-DD` format.
- `scope`: what the document governs.

Allowed statuses:

| Status        | Meaning                                                                                                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DRAFT`       | Work in progress. Use it as context, not as a binding source of truth.                                                                                                                                                                                                               |
| `APPROVED`    | The agreed source of truth. Future work MUST follow it. Existing code that does not is legacy until updated.                                                                                                                                                                         |
| `IMPLEMENTED` | The agreed source of truth, and the current implementation is expected to comply. A new exception MUST be documented, or the document MUST change.                                                                                                                                   |
| `SUPERSEDED`  | Temporary, while a replacement lands across more than one change and the code it describes is still live. It MUST name its replacement in its first paragraph and MUST be deleted in the change that completes the replacement. It is never a way to keep a retired document around. |

```yaml
---
status: APPROVED
last_updated: 2026-11-08
scope: Area governed by this document.
---
```

The header is YAML so a tool reads it without parsing prose, and so the formatter, which keeps Markdown unwrapped, cannot join its lines.

A file that is itself a template for consumer-facing output, such as a README template a generator copies, carries no frontmatter, so repository governance never leaks into what it produces. Repository status is also never package stability or consumer support metadata, and a tool MUST NOT read it as such.

## Formatting

Markdown is not hard-wrapped: each paragraph and list item is one line, which renders the same and keeps an edit to one word from reflowing a paragraph in the diff. The Markdown formatter enforces it, through the gate and the pre-commit hook, as [workspace](../workspace.md) describes; do not hand-wrap prose or give Markdown a line length in editor configuration. Third-party Markdown listed in the formatter's ignore file is kept as received. Agent skills keep their fenced examples as written, because an agent reads a skill as raw text, where an example's line breaks are part of what it shows.

## Prompts

An HTML comment on its own line that says what the project writes in that place, such as `<!-- The project's own root scripts, as a table with the same columns. -->`, is a prompt. Write it there and delete the comment, or delete the comment when the project has nothing to add. A prompt left behind renders as nothing, but a reader of the source cannot tell a section nobody filled in from one with nothing to say. Other comments, such as the markers a generator writes between, like `<!-- generated: packages start -->`, are not prompts and stay.

## Source of truth

Documentation MUST be updated in the same change when behavior, architecture, conventions, or project decisions change.

APPROVED and IMPLEMENTED documents record decisions. A decision binds work while it stands, and changing it is legitimate work: the document is the current answer, not a final one. Judge work against a document on two separate questions, and keep the answers apart:

- **Conformance:** does the work match the recorded decision? Where it does not, the work is brought in line, or the departure is recorded under [Exceptions](#exceptions).
- **Merit:** is the recorded decision right? Where it is not, the decision and its document change, together with the code that follows them.

Matching a document does not make work correct, and a merit finding is not a code defect: it is a proposal to change a decision, made as one and under [Recording decisions](#recording-decisions).

Truth priority settles conformance, which is what work follows while a decision stands:

1. APPROVED or IMPLEMENTED documentation.
2. DRAFT documentation.
3. Existing code.

When APPROVED or IMPLEMENTED documentation conflicts with code, the documentation describes the intended direction and the code is legacy, unless the document is outdated.

When APPROVED or IMPLEMENTED documents conflict with each other, the conflict MUST be resolved in the same change if practical. If not, move the conflicting documents to `DRAFT` and add a short note explaining the conflict.

Each rule has one owning document; others link to it rather than repeat it. A rule stated twice drifts into two rules. Prefer updating an existing document to creating an overlapping one, and prefer updating documentation before changing code, so the intended direction is clear before the implementation follows.

Delete a document once it no longer describes current or intended direction, in the same change that makes it stale. The same holds for a section or a sentence: the plan for a version once it ships, a design note for one version, a roadmap item once it is built, and a statement about behavior the code no longer has. A release is the change that makes most of these stale, so the release removes them. Git keeps their history; outdated text kept in the tree only competes with the current one in search and review.

## Recording decisions

A document that settles a choice MUST say why, in a sentence. Where real alternatives existed, it SHOULD name each one it rejected in a line, as in "Rejected: X, because Y." A decision recorded without its reason can only be obeyed or overruled, not judged, and the next reader reopens it.

A document states what is true now and why it is right, not how it came about: not what was measured on which date, how many packages did something, or what an earlier version said. That evidence goes in the commit and the pull request that make the change, where Git keeps it with its date. A decision MAY link the one issue, pull request, or commit that holds its evidence, next to its reason, as in "Decided in #203", so someone judging it can check before reopening it. Rejected: no links, which leaves no way to check; and the evidence written into the document, which goes stale and buries the rule.

A change that reverses a recorded decision MUST name what the decision did not weigh: a concrete case it gets wrong, a measurement, or a constraint that has changed since. Preferring another option is not enough. The evidence goes in the reversing pull request; the document edits the decision's entry and lists the old choice among the rejected alternatives, with the reason it lost.

A decision record, such as a package's `docs/internal/decisions.md`, holds the current set of decisions, grouped by topic, because a reader needs what binds now, not the order it was decided in. Option signatures and limits belong to the public docs or reference, which the record links, so they are stated once. A scoping document becomes its package's decision record when the package ships, and its proposal, API sketch, and open-question sections are deleted then, because they describe a package that no longer exists.

A changelog, which describes a release, and a trap in a scoped `AGENTS.md`, which names the versions and evidence it held under so it can be checked again, record history by design and are outside this rule. The rule applies to every document that uses this status model, wherever it lives in the repository.

## Exceptions

Exceptions to APPROVED or IMPLEMENTED documents MUST be explicit, scoped, and justified. An exception MUST state:

- What rule is being bypassed.
- Where the exception applies.
- Why the exception is acceptable.
- Whether it is temporary or permanent.

Record an exception next to the rule it bypasses, unless a dedicated register serves that scope better. Do not create broad exceptions for one-off cases. Repeated exceptions show the rule is wrong: change the rule.

## Document roles

Each document has one role, and its wording follows from it:

- **Guidance** applies to every contributor, human or agent: `CONTRIBUTING.md` for the workflow, and `docs/guidelines/` for how code and documents are written. A rule that holds for everyone is written for everyone, not addressed to agents.
- **Agent guidance** is what only an agent needs: the root `AGENTS.md` for how to work, and a scoped `AGENTS.md` for the traps of its directory. It does not restate guidance.
- **Leaf documentation** is everything else: specifications, references such as `docs/workspace.md` and `docs/ci.md`, guides, `SECURITY.md`, and READMEs. A leaf describes; it does not route. It says what another document covers ("`docs/ci.md` explains the job split"), never when to read it ("read `docs/ci.md` before changing CI", "start here", "see X for details"). The reader judges from the task whether to open it. A [document that teaches](writing.md#documents-that-teach) is the one exception: its handoff to the next page is part of the order it teaches in, not a guess at the reader's task.

Routing instructions go stale as documents move and multiply, and they presume the reader's task. A description stays true as long as the document it names still covers that subject.

An internal or architecture document names invariants, the reasons behind the design, and contracts the code does not make obvious, and links the spec that owns the behavior. It does not describe what each function does, because the code says that and a second account of it drifts.

## What belongs here

`docs/` holds durable project knowledge: decisions, conventions, and specifications. Temporary notes, TODO lists, and what a code comment says better stay out, and so do traps, which belong in a scoped `AGENTS.md`, as [Agent instructions](#agent-instructions) describes.

Documentation that concerns one workspace package only MAY live with that package, in its README or its own `docs/`. Root `docs/` holds what spans the repository.

Root `docs/` is not consumer documentation by default. A site, catalog, or other publishing tool MUST include root documents only through an explicit selection rule, never by treating all of `docs/` as public content.

Plans and similar temporary documents MAY live in `docs/plans/`. This directory is git-ignored and should stay that way: these are short-lived planning aids, not durable documentation.

## Layout

`docs/` is organized by what a document is for:

- `docs/specs/`: contracts for a deliverable, such as what tests must look like or how a feature behaves. A spec is written so compliance can be checked.
- `docs/guidelines/`: conventions contributors apply by judgment while working, such as how to write code or documentation. A guideline MAY contain enforced rules, but its main job is to shape decisions no checklist fully captures.
- `docs/guides/`: documentation for the people who use, run, or integrate with what the project ships, read outside the repository. Add it when the project has such readers.
- Root `docs/`: the documentation index and references for one repository area or process, such as `workspace.md`, `tooling.md`, `ci.md`, an architecture overview, and an optional `roadmap.md`.

When a new document could fit more than one place, file it by its main job: rules a deliverable must satisfy go in `specs/`, how to work goes in `guidelines/`, what a user of the product needs goes in `guides/`, and what exists and how to use it stays at the root. Do not add another folder until a group of documents fits none of these.

A roadmap, when the project keeps one, records durable direction: current focus, what is planned, what may come, and what was ruled out and why. It is not a task list or a replacement for issue tracking. Entries describe outcomes, not steps, and carry dates only for a real commitment or external constraint.

Every document is listed in [`docs/README.md`](../README.md). Adding, moving, or deleting one updates that index in the same change.

- **Package documentation lives with its package.** Each workspace package owns its consumer and maintainer documentation, in its README and its own `docs/`, as [`docs/specs/packages-documentation.md`](../specs/packages-documentation.md) defines; it never goes in root `docs/`. That spec adopts this document's metadata model, selectively, for a package's internal docs.
- **App documentation lives with its app.** What concerns one app under `apps/`, such as its specification or architecture, goes in that app's `docs/internal/`, with a README at the app's root saying what it is and how to run it. Root `docs/` holds what applies to more than one app, such as the standards every public site follows.
- **The README and index templates carry no frontmatter.** [`docs/specs/packages-readme-template.md`](../specs/packages-readme-template.md) and [`docs/specs/packages-index-template.md`](../specs/packages-index-template.md) are copied into consumer-facing output, so they are the template files the header rule exempts.
- **Package exceptions have a register.** An exception specific to a package is recorded in [`docs/specs/packages-exceptions.md`](../specs/packages-exceptions.md), not next to the rule. Other exceptions stay next to the rule they bypass.

## Agent instructions

`AGENTS.md` files hold how to work (the root one) and the known traps of a directory (scoped ones). Rules and decisions do not go there; they belong in `docs/`, where they carry a status and a reason. The root `AGENTS.md` describes the trap format.

The documents every agent reads have size budgets, owned by `hub check`, which warns when one grows past its budget ([tooling](../tooling.md#compliance-checks)); bring it back under by rewriting, not by raising the budget.

## Writing

The split is by reader, not by kind of document.

Text for contributors, the people and agents working in this repository, is terse: `CONTRIBUTING.md`, every `AGENTS.md`, and everything under root `docs/` except `docs/guides/`, and a package's or app's `docs/internal/`. It is read in full on most tasks, by readers who know the domain, so its length is paid on every read. State each rule or fact once, in the fewest words that state it exactly, with its reason as [Recording decisions](#recording-decisions) describes. Rejected: explaining it the way a guide explains features, because the cost repeats on every task while the reader gains nothing they did not know.

Text for users, the people who use, run, or integrate with what the repository ships, is explained, as the [writing guidelines](writing.md) describe.

A change rewrites the passage that stopped being true instead of adding a sentence beside it, so the document reads as if written today, at the length today's content needs. A passage that serves a different reader from the rest of its document, such as measurement internals in a spec read before every package change, belongs in its own document, which the original describes in a sentence.
