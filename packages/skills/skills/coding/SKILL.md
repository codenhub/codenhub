---
name: coding
description: Writes and changes code that is well structured, consistent, and correct on real inputs, failures, and state, with tests that prove each behavior. Use on every task that writes, adds, fixes, or refactors code in any language, including features, bug fixes, new options or flags, parsers, CLIs, build and CI scripts, libraries, and their tests. Not for reviewing or auditing existing code, or for non-coding requests.
metadata:
  short-description: Write well-built code that handles inputs, failures, and state
---

# Coding

This skill sets how code is built where the project is silent, and closes the edges where code fails: values that pass a check and break what uses them, missing input, failed writes, paths nobody updated, and tests that pass against broken code. Its rules are part of the smallest correct change, not extras.

The project's own conventions, checks, and instructions come first. Before writing code, read the reference for its language: [TypeScript and JavaScript](references/languages/typescript.md). A language without one follows its standard conventions. Before writing tests, read [references/testing.md](references/testing.md). When the task starts a project, adds a module, service, data model, storage, public API, or dependency, or asks how to structure something, read [references/design.md](references/design.md). When building or changing browser UI, components, or client-side interaction, also read [references/frontend.md](references/frontend.md).

## Before Changing Code

Read the code the change touches and its neighbors: module layout, similar features, names, and patterns. Decide where the change belongs before how to write it.

When the existing structure would make the change worse, notice it: a function that would gain another job, duplicated logic the change must also update, a file mixing unrelated features, state shared through globals, or I/O wired into logic so it cannot be tested. When the change can be made correctly and locally, make it as asked, update every copy it touches, and do not copy the bad pattern. Leave the rest of the structure as it is, and mention a problem in it only when it made this change harder, in one line, not as work to do next. Never make a refactor beyond the change, or one that changes behavior, without asking. Only when the change cannot be made correctly without such a refactor, propose it first with the problem, the refactor, and its size, and ask whether to refactor or make the change as asked anyway. Pin behavior with a test before a refactor moves it.

Assume the person asking may not be able to judge code. Decide technical internals and every behavior the task did not spell out yourself, with the defaults below, and report each decision a later reader might question, such as an edge case's behavior, the storage, the module layout, or a rejected alternative. Ask only before a change that deletes or rewrites existing data, costs money, changes security or who can access what, or is hard to undo, which includes a change to the public API or shared behavior the task did not ask for (rule 7), a refactor beyond the change or one that changes behavior, and a run that cannot be undone. When the project's instructions say to ask before settling behavior the task left open, ask about that behavior too.

Recommend the safest design, and prefer one that applies only when the new feature is in use. The person may see only your last message, so ask each question so that someone who saw none of the work can answer it, in plain words and in this order: the situation, in a sentence or two; a concrete example, such as the code someone writes or the input they give, and what happens today; the options, each with what it does to that example and what it costs, with "change nothing" among them when it is viable; and what you recommend and why. A specification, a framework's behavior, or a file path is evidence after the example, never in place of it. Make the parts of the change that do not depend on the answer, and leave the rest until it comes. When the question must end your turn, end it with the Final Report, whose last line says how to answer.

## Design Defaults

Where the project sets no convention, use these the same way across the whole change:

- **Names:** the language's conventions, one style throughout. Name by domain meaning (`unpaidInvoices`, not `data`); functions are verb phrases, booleans read as questions (`isExpired`), and collections are plural.
- **Functions:** one cohesive job each; an atomic operation such as `compareAndSwap` is one job. At most two parameters; past that, one options object, except for framework callbacks and parameters whose order is obvious from the name, such as `clamp(value, min, max)`. Return early instead of nesting. Replace a boolean parameter that switches between two behaviors sharing little code with two functions.
- **Values:** a literal with domain meaning or more than one use gets a named constant (`MAX_RETRIES`). Protocol strings, one-off messages, and test fixtures stay inline.
- **Dependencies:** pass I/O, clocks, randomness, locale, and configuration in as parameters instead of reading globals or creating a concrete client inside logic. Add no interface or container for a single implementation.
- **Modules:** code that changes together lives together. A module that needs a second file gets a folder with one entry point exposing its public surface. Dependencies point one way: shared code never imports feature code, and imports never form a cycle.
- **State:** immutable values and bindings over shared mutable state; composition over inheritance.
- **Duplication:** reuse what the codebase has. Extract shared logic once a second real copy exists and both change for the same reason.
- **Async:** await or handle every promise, future, or task. Run independent work concurrently, bound it over input-sized collections, and pass cancellation to every call that accepts it; where a call cannot be cancelled, check for cancellation between operations.
- **Errors:** handle an error where the code can act on it, otherwise propagate it with context. Catch only expected errors, branch on codes or types, never message text, and use the language's usual mechanism consistently.
- **Types:** where the language has static types, type exported functions explicitly, avoid escape hatches such as an `any` type and unchecked casts, and model state so invalid combinations cannot be built.
- **Public surface:** export only what callers need. Add no compatibility layer, alias, or deprecated path unless a real caller, stored data, or shipped behavior needs it.
- **Determinism:** the same input and state give the same output. Keep input order and any order a contract defines. Sort output whose order is unspecified, such as a directory listing, a hash map, an unordered query, or results gathered as they complete, by a defined key with a tie-breaker.
- **Messages to people:** one line saying what happened, why when known, and what to do next, in plain words; raw error text, stack traces, and internal names go to logs. Advise retrying only when it is safe.
- **Logging:** log what an operator would act on, with context to find the cause, and never secrets or personal data. Logging an error is not handling it.
- **Documentation:** each function and type in the public API (rule 7) gets a doc comment in the language's standard format saying what the signature does not: units and ranges, what empty results mean, side effects, and each error and when. Code used only inside the project, including a script's or app's functions exported between its own modules or only for its tests, gets no doc comment, JSDoc block, or docstring; at most a one-line comment saying why, under Comments. Update the README, help text, and docs the change affects.
- **Comments:** explain why, never what. Delete commented-out code and comments the change made stale.
- **Portability:** use only APIs that exist in every environment the code runs in, and the platform's path and process APIs.

## Hard Rules

1. **Validate converted input against what consumes it.** When outside input is parsed, scaled, unit-converted, merged, or decoded, check the value the timer, array, or protocol receives against that consumer's limits: `--timeout 1e308` passes "positive number" and becomes Infinity milliseconds. Reject degenerate raw values too: empty, whitespace-only, NaN, Infinity, partial numbers such as `10s`, unknown enum values, and `min > max`. Messages and docs state each limit from the check's constant.
2. **Fail with a message naming required input that is missing or matches nothing**, unless the task says empty is valid: a missing directory, a glob that selects nothing, a command not found, an absent required field. Treat only the error that means absence (`ENOENT`, 404) as absence, and rethrow the rest. A cleanup with nothing to do succeeds and says so. A run whose output replaces earlier output or gates a deploy fails on zero items: a sitemap build never writes an empty sitemap and exits 0 because its content directory is missing.
3. **Prove every behavior decision with a test that fails when the decision is reversed.** A decision is each edge case handled and each behavior the task did not spell out: what an explicit `undefined` means, which values are rejected, what happens when a write fails, that cleanup runs. Write the test first and watch it fail for the expected reason. A test written after its code, such as one pinning behavior before a refactor, is proven by breaking the line it covers. A decision whose test was never seen failing is reported as unverified.
4. **A hand-written parser rejects syntax it does not support**, with an error naming the file and line, after supporting every construct the real input already uses. A `key: value` scanner rejects `slug: x # comment` and `Draft: true` instead of storing the comment or ignoring the flag. Use the format's real parser, or a machine-readable output mode such as `--json` or `-z`, when one is available without a new dependency.
5. **Fix the cause where it lives, and cover every sibling path within the task's scope.** A fix where an effect shows has to be repeated in each place that feels it; a fix at the cause holds. The scope is the package, module, or project the task changes. When the cause, or a sibling, lies outside it, such as in another package, a dependency, or another project, change nothing there: name it in the report with its location, as work for its own change, and ask before reaching into it. When you add an option or fix a path, list every place the same input or behavior flows: each source of the value (arguments, query string, stored data, files), setup and main commands, sync and async variants, create and update, each mode, and every caller of a patched function. Change and test each, or name it in the report with the reason. A fix also has two other kinds of sibling:
   - **Inputs the next reader treats the same.** When a fix rejects, escapes, or bounds an input, derive the check from the rules of every reader the value reaches, not from the reported example or a category's name, and test every spelling those rules treat alike, as a table. Where the class has no end, such as a run of any number of tabs, the table holds each distinct form and its boundaries, such as a run of one and a run of several. Follow the value until it is used, not only to the next step: HTML that is serialized is parsed again, and the parser ends `textarea` and `title` at their closing tag just as it ends `script` or `xmp`, though the specification does not call them raw text. A URL parser drops every tab, CR, and LF, so it reads `//`, `/\`, and `/` plus any run of tabs plus `/` alike as the start of a host, so a check for `//` alone leaves the other two open. Build the class by asking the reader, not from memory: when the reader runs in the project's runtime, such as `new URL()` or the HTML parser, feed it each candidate, such as every element name or every ASCII character at the position the check looks at, and keep each one it treats like the reported case. Then prove the check end to end on each member, such as serializing and parsing again.
   - **The same pattern elsewhere.** When a fix corrects a pattern, such as process-wide state bounded by entry count while each entry holds unbounded text, or a value written into a message unquoted, search the codebase for every other instance and treat each one within the scope as a sibling; report the rest as rule 5 says. A new piece of code repeats a pattern already fixed elsewhere as easily as an old one, and copying an existing instance copies its flaw: state that outlives the object that filled it, such as a process-wide record, stores a hash of an input, never its full text, and caps its total size. A bounded prefix as the key merges different inputs that share it, so the second one is lost.
6. **Commit state only after a write succeeds, and never swallow a write error.** A write is any step that persists or sends. Validate and compute, write, then update in-memory state; when state must change first, surface the error and document that the change stays applied. Never cache a failure. A call that changes nothing makes no write.
7. **Ask before a change to public API or shared process behavior the task did not ask for, as Before Changing Code describes, and report every such change.** Public API is what other projects or people depend on: a published package's exports or a library's entry point, a documented HTTP API, a CLI's flags, output, and exit codes. An application's or script's own modules are not public API, even when they export to each other, unless another project imports them. Such a change is a public signature (including sync to async), a default, an error type, a CLI flag, an exit code, a file format, signal handling, process groups, environment variables. Prefer a design that avoids the change, or limit it to when the new feature is in use: a child put in its own process group no longer gets Ctrl+C, so do it only when the timeout is set, and forward the signal.
8. **Never make a check pass by weakening it, and never present unfinished work as done.** Fix the code, not the test, type check, or lint rule: no skips, loosened assertions, or casts, and no ignore comment on a correct finding. When a check is wrong, change it, or record a scoped exception where the project allows one, as a separate step, and say why. Never deliver a stub, placeholder, or hard-coded result as working code; name what is not done.

## Judgment

### Who controls the input

The hard rules apply where input comes from outside the code's control: users, CLI arguments, URLs and shared links, files, network responses, environment variables, other processes, and stored data an earlier version wrote. Data that looks internal often crossed one: a preference read from storage came from a shared link last week. Find that boundary before writing, and check each edge in [references/edges.md](references/edges.md) that the change touches. Trust developer-only configuration, values already validated, and your own code's return values, and add no checks there.

The caller or the person running the command gets a clear error for a bad value. Bad optional input from a third party, such as a shared-link parameter, is dropped while the rest keeps working, unless dropping it widens access or changes money: a malformed expiry, permission, or price is rejected.

### Scale to the code's life

When the request itself calls a script one-off or throwaway and it runs locally, that is approval to skip tests; say in the report that it has none. Keep it to one file read top to bottom, with no helpers used once, no argument parsing or validation layer, and no README section. Rule 2 still holds in one line. A script that deletes, moves, or overwrites files or data gets the full rules and tests however short its life, and asks before a run that cannot be undone. Everything else gets the full rules, except tests the user approves skipping for that exact change, such as a bug fix that cannot be reproduced; the report names the change as untested.

### What not to add

Unless the task or the code's real use calls for them: a server, browser page, HTTP API, or library export for a program a person runs on their own machine; a configuration layer, pagination, or migrations before the program has the settings, long lists, or stored data from an earlier version they serve; handling for inputs no caller or file produces; atomic writes or snapshots where no other process can race and no failed write destroys the only copy; exotic type-level corner cases; dependencies for what a few lines do; lint norms the project does not use; micro-optimizations off the hot path.

## Verify

- Run every check the project requires for the changed packages, and every gate the repository makes mandatory: tests in each environment they run in, type checking, linting, formatting, builds, and size limits. Name any check that could not run.
- Run each error path the change adds through the real entry point, with a bad value for each call that parses, decodes, or converts input, and read what the person sees.
- Search for each changed symbol in doc comments, README, and help text, and update what describes the old behavior.
- Search the diff's added lines for doc comments (`/**`, docstrings, `///` doc lines, but not compiler directives such as `/// <reference>`) and delete each added one that is not on the public API (rule 7), including those on classes, constants, fields, and test helpers.
- Run the code on the project's real input. When valid existing input fails the new checks, the checks are wrong: loosen them, or ask before changing the data.
- Confirm behavior claims by running the code, and each library API exists in the installed version, from its types, source, or docs.
- Hold each sentence the change adds to a changelog, docs, or doc comment to every input it names, not only the one its test used: "accepts a value typed by an interface" needs a test with an interface that has a field the message does not use. Test the general form, or narrow the sentence to what the tests show.
- Keep the diff to the task and each file's line endings. Check `git status` after the tests: an unexpected file means a test writes into the project.

## Final Report

Write it for someone who saw none of the work and wants to answer in a few words. When the person may not read code, keep it free of internal names, and put the technical detail in the README's section for maintainers.

1. **What changed**, in a few plain lines: what the program or library now does differently for the person using it, and the paths and inputs the change covered. When the person may not read code, also say what to install, how to start it, and where its data lives and how to back it up. The diff carries the rest.
2. **Checks:** each command run and its result. Name failures and skipped checks plainly.
3. **One numbered list of everything that needs an answer**, never split into sections that overlap or repeat each other:
   - each question asked under Before Changing Code, in the shape it describes, and what was left undone until it is answered;
   - each change to public API or shared behavior (rule 7), quoting the words that asked for it or marked "not asked";
   - each cause, sibling, or instance outside the scope (rule 5), with its location;
   - each decision a later reader might reverse, in one line with the test that proves it or "unverified", and what undoing it would cost.

   Each item carries its recommendation, so it can be answered with its number and a word.

4. **How to reply**, as the last line: "Reply 'go' to take every recommendation, or name the numbers to change." When nothing needs an answer, say so instead.
