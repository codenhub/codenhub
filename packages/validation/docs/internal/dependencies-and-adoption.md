---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: What `@codenhub/validation` depends on, what adopting it costs, coercion, Standard Schema, and the steps for adding a validator, for whoever changes it next.
---

# Validation architecture: dependencies and adoption

## Dependency model

The package has no dependencies, and it must never depend on another workspace package: workspace packages depend on it, and a cycle has no build order.

A package that validates with it declares it as a regular `dependency`, installed from its release as `docs/specs/packages-lifecycle.md` asks of any public package that depends on another.

A regular dependency, rather than a `devDependency` the adopter's build inlines (`codenhub.bundled`), because the package's purpose is to be the one place validation's edge cases are handled: a fix reaches an application with one update of a range, and an application using several adopters keeps one copy of the shared core. The cost is that this package's version is visible to an adopter's consumers. Before 1.0 a caret range spans one minor, so two adopters on different minors install two copies: adopters move to a new minor together. Rejected: inlining, which makes each fix wait for every adopter's release and pays the core once per adopter. `codenhub.bundled` remains a rule of the tooling for other libraries; this package does not ask for it.

**Two copies do not run each other's validators.** A validator reports its issues into a list its own copy of the package holds, and answers a value it refuses with a mark of that copy. A composer of another copy that ran it would find no issue and take the mark for the value, so `object({ name: other.string() })` would pass `{ name: 1 }` and give a symbol back in its place ([One pass](size-and-speed.md#one-pass)). So a run, and what runs a check, are kept under symbols of the copy that made them (`RUN` and `CHECK` in `core/run.ts`), and what another copy made is refused where it is given, when the schema is created, as a function written by hand is: as a child, as a check, by `pick` and the others of [Objects made from an object](descriptions.md#objects-made-from-an-object), and by `encode`. So a schema an adopter exported from one minor cannot be composed in an application on another, which makes the rule above firmer: adopters move to a new minor together. Rejected: calling any function of the shape, which puts the code to call an unknown function in every composer. What still crosses copies is what reads a validator or calls it whole: `describe`, `toJsonSchema`, `meta`, `standard`, `assert`, `is`, and the call itself. `validator(theirs)` makes one a child, with its issues at their place, as it does any function, and it is then described no longer. Rejected: keys made with `Symbol.for` and a list shared on `globalThis`, which is state shared between versions whose internals differ, so each minor would have to read what any other wrote; and wrapping what another copy made without being asked, which puts the code to call an unknown function back in every composer. `src/core/copies.test.ts` holds it against a second copy of the modules.

## What adopting costs

The package earns its place through consistency and shared behavior, not size: hand-written checks stay cheaper in bytes for a handful of options, about a sixth of the cost for the first adopter's checks, and the shared core is most of a lone validator. Adopting buys edge cases handled in one place, and the cost is shared with every other adopter in the same application, since a regular dependency is deduplicated ([Dependency model](#dependency-model)). So the cost is accepted, and a package that needs every byte keeps its checks written by hand and does not adopt this one. Decided in [#209](https://github.com/codenhub/codenhub/issues/209).

What lowers the cost without changing behavior is taken: the wording of each code is importable alone, the English is a separate import, `assert` replaces the throwing helper each adopter wrote, and `objectLike` covers the instances `object` refuses. A message that needs the offending value cannot be built by a validator, since issues never hold it.

- Rejected: lean factories beside the full ones, taking no checks and no message, because a second family is a second implementation of the same edge cases, and an adopter that uses checks or messages gains nothing.
- Rejected: checks moved out of every factory into one composer, because it saves only in an application where nothing uses a check or a message, and makes every check written a longer call. A check carries what runs it instead ([Checks](validators.md#checks)).

### The bar for size

The size the package holds itself to is that of zod/mini, a library of the same kind, with checks, messages and Standard Schema. It is measured on a typical form, a name with `min` and `max`, an email, an optional integer and an array with `max`, bundled with esbuild, minified and gzipped at level 9, and the form stays under zod/mini's.

- **Valibot is out of reach without dropping guarantees.** Even the lean factories rejected above would be about twice its form, and they keep fewer guarantees than the package does.
- **The budgets do not hold the bar.** Each budget is reset from this package's own measurement when a change it accepts passes it, so the bar is measured against zod/mini by the method of [measurements.md](measurements.md).
- **Where the bytes go.** The core, the short English each validator's own `~standard` reports, and the reading of a domain: `email` reads ASCII domains, and `internationalEmail`, which decodes punycode and holds the bidi rules, puts the form over zod/mini's, which tests the address with one pattern. That is behavior, and it stays ([Two readers of an email address](validators.md#two-readers-of-an-email-address)). With English messages and `flatten`, the form is over zod/mini's by the English map ([roadmap.md](roadmap.md#later--possible)).
- **What a change shares, it shares without new allocations.** `string` checks its length with the helpers of the collections' size (`assertSizeOptions`, `sizeIssues`), so a form with `string` and `array` carries one copy. Rejected: one builder for the size issues with the bound's key computed, or the option names passed as a list, both larger than the version kept.

The measurement is internal, and only to set the bar: [No comparison with other libraries](roadmap.md#no-comparison-with-other-libraries) still holds for what is published. Rejected: valibot as the bar, for the reason above, and no outside bar at all, which lets the package grow past zod/mini unseen.

### Who gains from adopting

A finding about fit, from reading how the workspace packages check their input. It names no package, as the roadmap does not.

- **A package that checks a developer's options gains little.** Its input is wrong only by mistake, so the realms, prototypes and hostile text this package handles hardly reach it, and its checks are a few `typeof` tests whose review is short. The first adopter's checks cost about six times what they did written by hand, and `objectLike` and `assert` would shorten another package's argument checks at the price of its first dependency.
- **Data from outside the program is where it pays.** Stored state read back with `JSON.parse` and returned as its declared type, and the parameters of a URL, are both in the workspace and both unchecked. Neither package should depend on this one: each should accept a validator from its caller, since the caller knows the shape and only a caller that validates then pays.
- **A structure that is validated and converted in one walk does not fit.** A nested dictionary that is flattened as it is checked, with its own counts and its own refusal of accessors and symbol keys, is a different algorithm and not a composition of validators.

`nonBlank()` exists for such option checks, since `trim` with `min: 1` changes the value, and the errors page shows `assert` keeping an adopter's own wording, with no message map.

## Coercion

A coercing validator is a strict validator behind a converter: `coerceNumber(options)` builds `number(options)` once, converts the input, and hands the converted value to it. So the strict validator owns every constraint and every option check, and the coercing one adds only the conversion. Each is its own module and its own export, so a consumer that never coerces does not bundle the conversion code, which is why coercion is not an option on the strict validators.

The conversions are narrow on purpose, because a conversion that guesses turns a bug into a plausible value: no booleans as numbers, no empty string as zero, no free-form dates, no typo read as `false`. What cannot be converted fails with `invalid_type` and `coerced: true` in `params`, and never the value.

## Standard Schema

Every validator a factory makes is a Standard Schema v1 as it is. `toValidator` in `core/make.ts`, which every factory calls on what it makes, gives it a `~standard` (`standardOf`). A check has none: it is given a value already validated and is not a schema. Its `validate` runs the validator and words each issue in a short English: the issue's own `message`, or one sentence for its code with the limit it names, such as "Must be at least 2 characters", and "Invalid value" for what it does not word. The sentences are not one module that every validator carries ([One pass](size-and-speed.md#one-pass)). Each is a function in `core/words.ts`, a validator holds those of the issues it reports itself, in `~words`, and adds those of its checks and its children when it is made, so a `boolean` carries the wording of a wrong type and not that of a size or a format. Rejected: one module that words every code in every program. A function written by hand has no `~standard`, since no factory made it, and `validator()` gives it one, which words an issue that has no message "Invalid value". A wrapper that makes a new function for a validator (`sameAs`) keeps the `~standard` it had, which is how `meta` keeps the one of a validator `standard` or `standardJsonSchema` made, with its wording and JSON Schema.

`standard(validator, messages?)` is the adapter for the rest: it returns a new function that calls the validator and carries a `~standard` of its own, which words each issue with `wordIssue` and a message map, the full English by default, and leaves the validator you gave untouched. It is how a program gets the full English, another language, or a Standard Schema from a validator written by hand.

The types say which is which. A factory returns `Schema<T, TInput>`, or `AsyncSchema<T, TInput>`, which extend `Validator` or `AsyncValidator` and `StandardSchemaV1<TInput, T>`, through `Composed`, `Factory` and `Reshaped`, so a schema is accepted wherever a validator is. `Validator` is still what a validator written by hand is, and asks for no `~standard`; what `validator()` makes of it is a `Schema`. `brand` returns the validator it is given, so it is a `Schema` only when that one is.

- **A short English on every validator**, so a hand-off to a form library, a router or a tool needs no `standard` call. Rejected: the whole English, about 2 kB in every program; the issue's code, which a form would show as `too_small`; no `~standard` at all, which makes every hand-off a `standard` call; and a fuller short English, with singular units, the units of a limit of `lazy`, the value a `literal` expects and the factor of `multipleOf`, which costs a third more for little.
- **No code identifier in the wording.** A name reaches a form's user as it is when the validator is passed to a form library, as [the public page](../standard-schema.md) advises, so a check, `regex`, `includes`, `lowercase`, `uppercase` or any name in camelCase, is worded "Invalid value", the fallback; a format named in one word, "Invalid email", keeps its name. Rejected: naming each check, "Invalid startsWith", which shows identifiers by default; and wording each check in full, about 400 bytes gzipped on every validator.
- **Rejected for the types:** `~standard` required on `Validator`, which every validator written by hand, and every function typed to take one, would stop compiling against; the intersection written out at every factory, with no name, which makes every hover longer; and the runtime alone, which leaves a TypeScript caller still calling `standard` to satisfy a library's types, for the same bytes.

The map defaults to `englishMessages`. `standard` is the call made at every hand-off to another library, where valibot, zod and yup ask for no argument at all. The cost is the English in every program that calls `standard`, about 1.7 kB gzipped, even one that passes another map, since the default is referenced. Rejected: a required map, which a newcomer has to explain at every hand-off; and a second export that defaults the map, one more name for a saving only a program in another language that also uses Standard Schema sees. `formatIssue` and `flatten` take the same default, and `assert` has none ([Messages are on demand](results-and-issues.md#messages-are-on-demand-and-the-english-is-separate)). Input type and output type are the validator's `InferInput` and `Infer`.

`standardJsonSchema(validator, messages?)` (`interop/standard-json-schema.ts`) is the same adapter with `~standard.jsonSchema` added, from the Standard JSON Schema part of the specification, which `@standard-schema/spec` 1.1 published: `input({ target })` and `output({ target })` call `toJsonSchema` with that side and draft, and pass `libraryOptions.unrepresentable` on. The AI SDK takes any Standard Schema that has it as the input of a tool, and asks for draft-07. It is an export of its own, and not part of `standard`, so a form in the browser, which calls `standard`, does not bundle the code that writes a schema, which costs an `object` of one string about 2.4 kB gzipped more. Rejected: leaving it to an adapter on the AI SDK's side, `jsonSchema(toJsonSchema(validator), { validate })`, which every caller would write again. `meta` given to what it returns keeps its `~standard`, which writes the validator it was given, so `meta` goes on first.

`~standard.validate` is synchronous for a synchronous validator and returns a promise for an asynchronous one. The interface types are vendored in `src/interop/standard-schema.ts` so the package needs no dependency for them.

## Adding a validator

1. One module, one exported factory, options in one interface, all with TSDoc per `docs/guidelines/code.md`. Throw `RangeError` or `TypeError` from the factory for options that make no sense.
2. Build it with the [builders](validators.md#builders) where one fits: `format` for a string format, `guard` for a type, `check` for a rule on a typed value. One built on `toValidator` itself gives it the wordings of the issues it reports, from `core/words.ts`, so its `~standard` words them. The signature is `validator(options?, ...checks)`, and the options include `message`.
3. Decide whether a constraint is an option or a check by [how often it is used](validators.md#options-checks-formats-and-composition).
4. Describe what is accepted, never what is rejected, per [Formats are allowlists](validators.md#formats-are-allowlists). When a standard parser gives the input its meaning, check what the parser read and return it. Decide whether it returns the text as written or a canonical form before it is released, since that is [part of its contract](validators.md#compatibility-of-a-format).
5. Non-matching type: `invalid_type`. Failed constraint: `invalid_format`, `invalid_value`, `too_small` or `too_big` with `params` that name the facts and never the value.
6. Report every failing constraint, not the first.
7. Tests beside it: accepted values, rejected values, edge cases, the exact issue shape, the `message` option, and that no issue contains the input. A format that returns a parser's reading also gets a case in `src/formats/parser-agreement.test.ts`.
8. Add it to the size budgets if it adds a scenario a consumer would plausibly bundle alone.
9. Document it on the public page that covers its kind, such as `docs/formats.md` for a format or `docs/getting-started.md` for a primitive or a check, and the wording for its issue shape in `messages/english-messages.ts`.
