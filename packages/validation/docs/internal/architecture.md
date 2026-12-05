---
status: IMPLEMENTED
last_updated: 2026-12-05
scope: How the validation package is built and why, for whoever changes it next.
---

# Validation architecture

This records the invariants of `@codenhub/validation` and the reasoning behind decisions that are not obvious from the code. Public behavior lives in the package docs; this is for changing the package without breaking what it relies on. What the package plans next is in [roadmap.md](roadmap.md). The core was rewritten after 0.5.1 as one pass over the input: [One pass](size-and-speed.md#one-pass) says what it replaced and what that cost, and the files listed below describe the code as it is now.

- [Purpose and threats](purpose-and-threats.md) covers what the package is for, the input it defends against, when a finding is a blocker, and the limit of issues.
- [Validators](validators.md) covers validators as functions: factories, options, checks, builders, formats as allowlists made of parts, the two readers of an email address, format compatibility, and forms with files.
- [Results and issues](results-and-issues.md) covers results instead of exceptions, depth across awaits, issues and their messages and languages, when a validator is sync or async, and what the composers cannot read from a function.
- [Descriptions](descriptions.md) covers how a validator describes itself: objects made from an object, JSON Schema, bounds a schema leaves open, writing a value back, and wrappers that change the type.
- [Size, speed and types](size-and-speed.md) covers tree-shaking as a contract, speed and the one-pass core with what it replaced, and what the types cost a compiler.
- [Dependencies and adoption](dependencies-and-adoption.md) covers the dependency model, what adopting costs per release and the bar for size, who gains from adopting, coercion, Standard Schema, and the steps for adding a validator.
