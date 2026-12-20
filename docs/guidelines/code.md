---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: Coding conventions for every package and app in the workspace.
---

# Coding guidelines

This document holds the coding conventions for every language in the workspace. The [testing specification](../specs/tests.md) owns how tests are organized and run, and the [security guidelines](security.md) own how code keeps the project's security commitments. The [stack guidelines](stack.md) add the conventions of the project's languages and the tools that check them, such as casing and the format of API documentation.

## Naming

- Casing: each language's convention, which the [stack guidelines](stack.md#naming) name.
- Booleans: prefixed with is, has, can, or should (`isLoading`, `hasPermission`).
- Arrays: plural nouns (`users`, `items`).
- Functions: verb phrases (`calculateTotal`, `fetchUser`).

Name by domain intent. Avoid names that say only the type or the mechanism, such as `data`, `item`, `manager`, or `helper`, unless the scope makes the meaning obvious.

## Architecture and design

- Prefer dependency injection to hard-coding. Whatever makes code hard to test or tied to one environment, such as the clock, randomness, the network, and storage, arrives as a dependency.
- Keep each package's public surface small and intentional.
- Keep dependency direction clear: shared code does not import app-specific code.
- Do not add compatibility layers unless there is a real consumer, persisted data, shipped behavior, or explicit requirement that needs one.

Workspace packages live in `packages/` and the sites in `apps/`. An app may import packages; a package never imports an app. A public package installs its public siblings from their npm releases through the catalog, never from the working tree, so it is built and tested against what its consumers install; [`docs/specs/packages-lifecycle.md`](../specs/packages-lifecycle.md), "Ranges", owns that rule. `packages/tools` is private, and every package builds and checks with it.

### What a package costs its consumers

A package ships only what its consumer asked for, in as little code as does the job, because every consumer who installs it pays for every dependency, feature, and line, in install size, bundle size, speed, and things to learn, while only those who use it benefit. [Bundle size](../specs/packages-bundle-size.md) records each release's bundle; no feature is written ahead of a need.

- **Packages integrate; they do not depend on one another.** Packages that work together agree on the names and formats they share, so a consumer can install either alone or both, and neither imports the other or a third-party library to fit: a dependency makes every consumer of one install the other, while an agreement costs nothing. [CSS packages](../specs/css-packages.md) is such an agreement, between `@codenhub/styles` and `@codenhub/icons`.
- **Nothing is written twice.** Code two packages need lives in one place, starting as a private package, as [A private workspace package](../specs/packages-lifecycle.md#a-private-workspace-package) describes, not in a copy in each, because copies drift and a fix reaches only one.
- **When those cannot all hold, take the lesser harm.** From least to most harmful:
  1. Copying code into a second package. The copies can drift, but each consumer still gets only what they use.
  2. Shipping code a consumer did not ask for. Every consumer pays for it, whether they use it or not.
  3. A tangle of dependencies, integrations, and required configuration. A consumer cannot take one part without the others, and a change to one part reaches all of them.
- **Packages are general-purpose.** A package usually starts because one app or package needs it, but it is built for the other cases its job covers, and its name and API say what it does, not who needed it first, so the next project that needs the same thing finds it and does not write a second one. General-purpose does not mean options no one has asked for.
- **Less setup, but not at every consumer's expense.** A package works with defaults that suit the common case and no required configuration. When less setup would mean installing something for every consumer, the consumer who needs it does the setup instead. Rejected: making `npx @codenhub/styles build` work in an empty folder through Tailwind CSS, because it would install 19 MB for every consumer, including those who only link its CSS.

### Few dependencies

Keep what packages depend on as close to zero as possible, and prefer owning a part to depending on a third party for it. Do not add a dependency unless simple in-house code is clearly worse. Each dependency costs a consumer an install they would not otherwise make, an output that varies with a version this repository can neither test nor pin, and behavior the package has to work around rather than decide, as the `@codenhub/styles` [frisket source](../../packages/styles/docs/internal/frisket.md#the-source-compiles-nothing) shows; the cost accepted in exchange is code the project maintains.

The rule covers what reaches a consumer: `dependencies`, any required peer, and any third-party tool that decides what the package ships, such as the compiler its stylesheets are built with. Tools that check or package the code without shaping what a consumer receives, such as TypeScript, the test runner, the bundler, and the formatter, are held only to the sentence above.

- **A tool consumers may already run is an adapter, never a requirement.** A package supports Tailwind CSS, Vite, PostCSS, or a framework through an optional entry point of its own, and works without it. Tailwind CSS is in this repository for compatibility with the projects that run it, not as a source of utilities.
- **A tool used to start faster is a step.** A dependency taken because it was quicker to build on stays until the package owns the part it covers, and the package's roadmap records that plan, as [the build styles owns](../../packages/styles/docs/internal/model-composition.md#a-build-the-package-owns-with-tailwind-as-an-adapter) does.
- **The rule does not remove a dependency by itself.** An existing one stays until a change weighs it and finds owning the part worth that code.

Rejected: a third-party tool as the foundation a package is built on, because every later feature becomes a design around another project's compiler, and every major release of it a port of the package.

### Fix it upstream

When a dependency lacks something or gets it wrong, the fix goes upstream, and the project takes it from a release; a local workaround names the issue it waits on, as [a defect found mid-task](../../CONTRIBUTING.md#a-defect-found-mid-task) describes. That holds for a third-party dependency too, where the project reports the issue rather than fixing it.

## Code

Extract a magic number or string to a named constant when it has domain meaning or is reused. Literal values MAY stay inline when extraction makes code worse, such as protocol literals, header names, package names, CSS selectors, event names, SQL, test fixtures, one-off validation messages, and external API values used once near their boundary.

A function with three or more parameters takes an options object instead, except framework callbacks, test helpers, tiny local functions, and APIs where an object parameter would hide meaning instead of improving it.

## Concurrency and errors

- Run independent asynchronous work concurrently. Waiting for each in turn needs a reason, given where the code does it.
- Do not swallow errors silently.
- Throw or return errors with enough context to debug them.
- Logging is not a substitute for error handling.

## Inputs, failures, and state

Most review findings that hold up are about these, not about style: a [study of this repository's review threads](https://github.com/codenhub/codenhub/blob/fbf9fa866c9803fe332b853e7298fa35d8c1d51e/packages/skills/docs/internal/coding-skill-research.md) records the evidence.

- Validate input from outside the code's control after it is converted, against the limits of what consumes it: `--timeout 1e308` passes "positive number" and becomes an infinite timer. Reject empty, whitespace-only, NaN, Infinity, and partial numbers such as `10s`.
- When required input is missing or matches nothing, fail with a message naming it. A run whose required input was absent never reports success.
- Hold unsaved changes in memory freely; that needs no write. Mark them as saved, such as a record's saved status or a cache entry's committed flag, only after the write succeeds, and never swallow a write error. A record shown as saved whose write failed is lost the next time the process restarts, and nobody was told.
- Apply a new option or fix to every path the same input or behavior flows through: each source of the value, sync and async variants, create and update, and every caller. Name any path left out, with the reason.
- A hand-written parser rejects syntax it does not support, naming the file and line, instead of reading it as data.
- Keep input order and any order a contract defines; sort output whose order is unspecified by a defined key with a tie-breaker.

## Testing

- One behavior per test, named by the behavior it proves, as a sentence (`returns an empty list when the input is null`).
- Mock the network, timers, and browser APIs. Test code whose job is file or database access against a real temporary directory or database where practical, and mock them elsewhere. Pure logic is tested directly.
- Give each behavior decision a test that fails when the decision is reversed, and see a new test fail before keeping it.
- A test that writes files uses its own directory under the system temporary directory, never the package or the current directory, and removes it afterwards.
- Poll for a condition instead of sleeping a fixed time.
- A change in behavior changes its tests in the same change.

Rejected: mocking the filesystem and storage everywhere, because a mock answers only what the test tells it, so it cannot show containment, symlink, and stale-output bugs; a real temporary directory does.

## Documentation in code

- Comments explain why, not what or how.
- Remove redundant comments, decorations, and outdated docs, in the change that makes them outdated.

Every symbol a published package exports is that package's API and MUST have API documentation in source, even when a README also documents it, in the format the [stack guidelines](stack.md) give. A private package's exports SHOULD have it too: their callers are the project's own code, which a reviewer can read, so a missing entry costs less there. The documentation describes the caller-facing purpose, important inputs, return values or side effects, and observable failure, including the states a caller must handle and the conditions under which it fails. It MUST NOT restate the type signature in prose or describe private implementation details. An example in it MUST be realistic and work against the current API.

When a change touches a package's exports or its observable behavior or failures, it updates the API documentation and every README or document describing them in the same change. Whether every export is documented, and how well, is a review responsibility unless the project enforces it, as the stack guidelines then record.

## Formatting, linting, and type checking

- Code MUST pass `pnpm verify`. [Workspace](../workspace.md) lists what it runs.
- Do not fight the formatter's output.
- Lint rules are enforceable project policy. Change the rule, or add a scoped override with its reason recorded, rather than ignoring it broadly. A local suppression comment says why it is there.
