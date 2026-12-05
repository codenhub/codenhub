---
status: IMPLEMENTED
last_updated: 2026-12-03
scope: How `@codenhub/validation` stays tree-shakable, fast and cheap to type-check, for whoever changes it next.
---

# Validation architecture: size, speed and types

## Tree-shaking is a contract

The package is `sideEffects: false`, every module is side-effect free at load, and nothing registers itself anywhere. To keep it that way:

- One validator or check per module; a module imports only `core/` helpers and other validators it truly composes.
- No shared mutable state, no module-level registries, no `Object.assign`-style attachment of properties to functions at load. A factory does attach one to the validator it makes, its description, when it is called: see [A validator can be described](descriptions.md#a-validator-can-be-described). The only module-level state is, in `core/run.ts`, the issues reported so far, the validation running now and the count of `lazy` levels open, described under [Results, not exceptions](results-and-issues.md#results-not-exceptions) and [One pass](#one-pass); in `composition/lazy.ts`, the count a `lazy` made while a getter runs shares, and a count of the `lazy` calls started, which tells a primitive that ends the recursion; the `WeakMap` in `core/field-hook`, from each check `checkFields` made to what runs it; the `WeakMap` in `core/lazy`, from each `lazy` to the validator its getter returned; and the `WeakSet` in `core/describe`, of the options of the formats `format` made. All are created at load without a side effect. No issue is held, the depth is back at zero, no getter is running and no validation is current whenever no validator is running, each validation has counts of its own, so none sees what an earlier one counted, and the maps and the set hold their validators, checks and options weakly, are written only when a factory is called or a `lazy` first runs, and change no function. The two symbols a run and a check's runner are kept under, in `core/run.ts`, are made at load too, by a call marked pure.
- Options are read once when a validator is created, not per call, and defaults are resolved there.
- An export made by a call at load, such as `export const hex = /* @__PURE__ */ formatFactory(...)`, carries the pure annotation on the outermost call, and its arguments make no call of their own: a bundler keeps a call it cannot prove pure, so every consumer would carry it. Rolldown and esbuild both drop an annotated call nothing uses, and the size budgets would catch one that stayed. Any other export is a function or a constant.
- The English wording lives in `messages/english-messages.ts` and is reachable only through `englishMessages`, the export of each code's wording, and the default map of `formatIssue`, `flatten` and `standard`, so a validator and `assert` carry none of it. A validator carries only the pieces of `core/words.ts` that word the issues it can report, the short English of its own Standard Schema ([Standard Schema](dependencies-and-adoption.md#standard-schema)).

`tests/integration/bundle-size.test.ts` bundles small consumer-shaped modules against the built `dist/` and asserts a gzip ceiling for each: one leaf validator, an object of a few fields, messages alone, and everything. A budget that fails means something made a validator a tenth heavier. The shared core, the code every validator carries, is where a byte costs most: it is paid once per validator family a consumer uses, so a helper there earns its place only if nearly every validator needs it. Each budget is what its scenario measured plus 10%, rounded up to ten bytes, so a fix that adds a few bytes passes without touching the test. When one fails on purpose, every scenario is measured again, the budget of each one whose size the change altered is reset by the same rule, the others keep theirs, and the commit says what grew and why. Until 2026-11-06 every budget was reset, which did not weigh that a scenario the change left alone gains the headroom of a new tenth it never measured: resetting them all for the size work of 0.5.1 raised the budget of a lone `boolean` from 2140 to 2290 bytes while its bundle stayed at 2080, so a later change could make it 150 bytes heavier unnoticed.

## Speed

This section is in order of time: what was measured and changed up to 0.5.1, then [One pass](#one-pass), which replaced the core those changes were made in. It records what was measured to decide a change; the figures of the current release, against the one before and against zod/mini and valibot, are in [measurements.md](measurements.md). The names in the first part, such as `call`, `childOf`, `runEach`, `collect`, `chain` and `pathAt`, are of that earlier core, and are kept for what they measured.

Measured against valibot, zod and yup on 2026-10-07, the leaves were within a small factor of theirs and the composers about ten times slower: an `object` of three strings ran 1.1 million times a second where its three leaves alone allow about ten. [the 0.4.0 design](https://github.com/codenhub/codenhub/blob/143373b0bc5bb928766e5bd0f8033435ae53c077/packages/validation/docs/internal/0.4.0.md#what-the-comparison-measured) has the comparison. Nothing had measured time before, only size, so each of these had been paid on every call without anyone seeing it:

- **Defining every property of an output.** `setOwn` used `Object.defineProperty` for each, so that `__proto__` is data and no setter of a prototype runs: 45% of the time of an `object` of three strings. It now assigns a key the target does not have, its prototypes included, which nothing can intercept, and defines any other. Rejected: deciding it for each key of a shape when the validator is made, which a property added to `Object.prototype` afterwards would defeat.
- **Two maps for each validation**, for the counts and results of `lazy`, which most validations never reach. Each is now made by the first `lazy` that needs it.
- **Asking what a child is, and making it a place, for each value.** `call` looked the child up in the `WeakMap` of composers and was given a new `Place` on every call. `childOf` asks once, when the composer is made, and makes a place for a composer, which needs one, and for any other child only when its result is not one that passed. `object`, `objectLike`, `array`, `tuple`, `set` and `record` use it; the composers of one child, and `map`, `union` and `intersection`, still use `call`.
- **Running checks there are none of.** `finish` returns the value at once without them, where it gathered an empty list through `runEach`, `collect` and `chain`.
- **A list of every result, read a second time.** `settle`, behind `array`, `tuple` and `set`, reads each result as it is returned while none is pending, and from the first pending one starts the rest and waits for them together, as before. The limit of issues counts what was found on both sides of it.
- **A path built with `Array.from` and a length**, 46% of the time of a list of bad items. `pathAt` now makes it with `new Array` of that length.
- **The paths of every object a `lazy` reached.** A `lazy` keeps what it found for each object at each path, so the options of a `union` that reach the same object share it, and it walked each place to its path and made up to three maps for every object, about a fifth of the time of a recursive tree. Since 2026-11-05 it records where it first found each object, in one map for the validation, and makes the paths only for an object found again, which is what they are for; an object found again at the very same place is answered from that record. Measured with `pnpm bench` on Node.js 24.22, three whole runs alternated, a `lazy` tree of 127 nodes went from 0.0095–0.0100 to 0.0132–0.0137 million validations a second, and no other scenario moved. What is left of its time is the full work of each `object` and `array` in it, which have no fast test under a `lazy`; [roadmap.md](roadmap.md#later--possible) has the next step.

Measured with `pnpm bench`, a whole run on Node.js 24.19, in millions of validations a second, the published 0.3.0 against 0.4.0. The benchmark keeps each result. As first written it discarded them, which let the engine skip making the object a validator returns, and it reported `string()` at 103.8 where 72 is what a caller gets; the table is the second measurement:

| Scenario                               | 0.3.0 | 0.4.0 |
| -------------------------------------- | ----- | ----- |
| `string()`                             | 39    | 72    |
| `object` of no fields                  | 6.3   | 16.6  |
| `object` of three strings              | 1.25  | 4.2   |
| The same, strict                       | 1.11  | 3.2   |
| An `object` in an `object`             | 0.92  | 2.8   |
| `array` of 100 strings                 | 0.20  | 0.65  |
| `tuple` of two numbers                 | 4.4   | 10.8  |
| `record` of ten numbers                | 0.37  | 1.17  |
| `union`, second option                 | 6.3   | 10.2  |
| `tagged`                               | 1.52  | 4.2   |
| Signup of three fields, valid          | 0.53  | 0.93  |
| The same, invalid                      | 0.70  | 2.0   |
| `array` of strings, a hundred bad ones | 0.03  | 0.10  |

The figures move by about a tenth from one run to the next, and a scenario run alone is faster than in a whole run, so whole runs are compared. Four tests were added for what the changes could have broken, and every size budget held without being reset. One test was changed, and not to pass a regression: `src/core/nesting.test.ts` compared an input 100 levels deep with one of a single level, to catch paths copied at every level, and that ratio rose from 14 to 28 because a short path became six times faster to write and a long one three, so the test failed about one run in two. It now compares 100 levels with 25. Time is not held by a test, as size is: measured in CI it fails for reasons that are not the code's. A change to a composer or to `core/` is measured with `pnpm bench` before and after, and a loss is named in the commit as a size is.

What was left in an `object` then was what it promised then, every value read before any child runs, which takes a list, and an output that is a new object; [One pass](#one-pass) has what it promises now. The signup schema is held by `email()`, whose time is the URL parser's. It asked the parser twice, once whether the text parses and once for what it read, and `readUrl` in `formats/patterns.ts` now asks once where the runtime has `URL.parse`, and as before where it has only `URL.canParse`, so the runtimes the package supports are unchanged. Measured on Node.js 24.19, `email()` went from 1.1 to 1.5 million validations a second with results kept, 1.3 as first measured, and `url()` from 0.87 to 1.1; the signup schema gains less than the tenth its runs differ by. Text that reaches the parser and does not parse, such as `a@exa mple`, went from 14 million to 8, since `URL.parse` takes 205 ns to refuse what `URL.canParse` refuses in 125; most text that is no address is refused before the parser. Reading inside a `try` was rejected: the exception takes 10 µs.

An ASCII domain is now read without the parser. `toAsciiHost`, which `internationalEmail`, `domain` and the `mailto` addresses of `url` share, as `email` did until it was given a reader of its own ([Two readers of an email address](validators.md#two-readers-of-an-email-address)), returns the text in lowercase for a host of ASCII letters, digits, hyphens and dots, with no `xn--` label, a last label the parser does not read as a number and at most 253 characters, since that is all the parser does to one: it maps no ASCII letter but by case and checks neither hyphens, nor the length of a label, nor empty labels. Any other text is read as before: refused when it is longer than 759 characters or holds anything but letters, marks, digits, hyphens and dots, and given to the parser otherwise. `parser-agreement.test.ts` compares the two over generated hosts of every class the condition tells apart, and each guard of the condition, taken away alone, fails it. Measured with `pnpm bench` in whole runs on Node.js 24.14.1, `email()` went from 0.76 to 1.65 million validations a second and the signup schema from 0.58 to 1.08, steady across two runs, for about 40 bytes gzipped on each scenario with `email` or `url`. [the 0.4.0 design](https://github.com/codenhub/codenhub/blob/143373b0bc5bb928766e5bd0f8033435ae53c077/packages/validation/docs/internal/0.4.0.md#16-an-ascii-domain-without-the-parser) has why `url()` keeps asking the parser for everything, and why the step was built short of the three times it first asked for.

### One pass

Until 0.5.1 a composer answered input in two ways. A fast test was a validator's answer for input that passes, the value it would produce or a miss, made from the validator's own test. A composer whose children all had one asked those first, and ran its full work, which made a result, a place and a list for each child, only on a miss. It was built from 2026-10-07 for what it measured: an `object` of three strings went from 3.8 to 8.7 million validations a second, an `array` of 100 strings from 0.55 to 2.0, and `tuple`, `record`, `union` and `tagged` by two to five times. [the 0.4.0 design](https://github.com/codenhub/codenhub/blob/143373b0bc5bb928766e5bd0f8033435ae53c077/packages/validation/docs/internal/0.4.0.md#11-valid-input-without-the-full-work) has the prototype, and why code generated with `Function` was dropped: a Content Security Policy without `unsafe-eval` and Cloudflare Workers refuse it.

What that did not weigh is what it cost everything else, which showed only once all of it was built:

- **Every validator was written twice, in bytes.** A leaf carried its fast test beside its full work, and a composer both ways of running its children and the switch between them. Each later step added its own: the run for an object some of whose properties had no fast test, the lookup of a child's work, the place a composer passed its children. An `object` of three fields was 7260 bytes gzipped, and [The bar for size](dependencies-and-adoption.md#the-bar-for-size) was missed by 1.33 kB.
- **Two answers had to agree**, and where they did not was found one case at a time in review: the test of a `format` and a custom `Symbol.hasInstance` run twice, a getter read twice on a miss, the properties of an object read in two orders, a `union` under a `lazy` that would have counted its calls differently. Each was closed by taking the fast test away from something, so the rules for what had one grew to a page of this document.
- **Invalid input paid for both**, since a miss ran the fast attempt and then the full work from the root.

The owner decided after 0.5.1 to replace both with one pass, and accepted before it was built that valid input through some composers would be slower, for the size.

- **A validator has one run** (`core/run.ts`), which a composer reaches under a key of its own copy of the package. It is given the value and returns what the validator produces, the mark of a failure once it has reported why, or a value that waits. No result, list or place is made for a child that passes.
- **Issues are reported, not returned.** A run that refuses a value reports its issues into the list of the validation running, module-level state that the first issue makes, so valid input makes none. A composer reads how many were reported before and after a child: that tells it the child failed, counts toward [The limit of issues](purpose-and-threats.md#the-limit-of-issues), says which issues take the child's key ([Issues](results-and-issues.md#issues)), and lets a `union` take back what an option reported when a later one passes. The call from outside (`call`) owns the list, builds the result from it and puts back what was there, so a validation made from a callback, or one started while another waits, has its own.
- **What a validator does not use, it does not carry.** The code for checks arrives with the checks ([Checks](validators.md#checks)), the code that waits with what can wait ([Sync until proven async](results-and-issues.md#sync-until-proven-async)), the code that calls a function written by hand with `validator` ([A validator is a function](validators.md#a-validator-is-a-function)), the wording of an issue with the validator that reports it ([Standard Schema](dependencies-and-adoption.md#standard-schema)), and each way of treating the keys a shape does not list with the factory named for it: `object` drops them, and `strictObject`, `looseObject` and `objectWithRest(shape, rest)` are factories of their own, where `object` took an `unknownKeys` option until then. Recorded with that option was the rejection of "a separate `objectWithRest`, which repeats `object`". What it did not weigh is that an option is read when the schema runs, so every `object` carried the ways it was not asked for; and the four factories share one implementation, `objectOf`, so nothing is repeated.
- **A run belongs to the copy of the package that made it.** [Dependency model](dependencies-and-adoption.md#dependency-model) has what follows from that.
- **An `object` reads each property as its validator runs, and every property before anything waits.** A way of treating unlisted keys reads them before any property is validated. Until then the full work read every value before any child ran and the fast test read as it went, so the two differed for input whose own code changes it while it is read. There is now one order, the one the fast test had, which the owner chose on 2026-10-07 for its speed and kept for the one pass. Reading before a wait is what is still promised: input that changes while a validation waits is not seen changed. `src/composition/object.test.ts` holds both.
- **Consumer code runs once.** Nothing is run again on a miss, so a check, a `guard`, the test of a `format`, a `transform`, a default and a getter of the input each run once for a value, whether it passes or not. The rules about what had a fast test are gone, with `fast-path.test.ts` and `mixed.test.ts`, which compared the two answers.
- **`lazy` keeps a result by the object and the levels open**, no longer by the path ([What the package defends against](purpose-and-threats.md#what-the-package-defends-against)).

Measured on 2026-11-14, each scenario of `tests/integration/bundle-size.test.ts` bundled from source with rolldown, minified and gzipped, the commit before against the change, in bytes:

| Scenario                             | Before | After |
| ------------------------------------ | ------ | ----- |
| A lone `boolean()`                   | 2080   | 1473  |
| A lone `string()`                    | 2552   | 2191  |
| A lone `number()`                    | 2780   | 2479  |
| `email()`                            | 4218   | 3216  |
| `object` of three fields             | 7260   | 5616  |
| The same, with messages              | 9219   | 7615  |
| `union`                              | 2886   | 2117  |
| `tagged`                             | 4704   | 3563  |
| `array`                              | 3620   | 2958  |
| `record`                             | 4682   | 4290  |
| `pick`                               | 4727   | 3630  |
| `toJsonSchema`                       | 7417   | 6321  |
| `standard` with an object and no map | 6356   | 5338  |
| `formData` with an object            | 5074   | 4187  |
| `encode` with an object and a codec  | 11066  | 10736 |
| `url()`                              | 6205   | 6195  |
| `object` with `checkFields`          | 4892   | 4732  |
| `string` with a `check`              | 2780   | 3403  |
| `file` with `contentType`            | 3099   | 3578  |
| Every export                         | 31536  | 32380 |

Every scenario that makes a validator and is not listed lost between 5% and 30%, and those that only word issues did not move. Three grew, for one reason: what runs a consumer's check, tests what it returned and waits for it was spread through the core every validator carried, and is now whole in `core/check-run.ts` and `core/wait.ts`, carried only by a schema that uses it, where it is about 600 bytes more than the share a validator paid before. So a lone `string` with a `check` and a lone `file` with `contentType` grew, and so did the bundle of every export. A schema of more than one validator still comes out smaller: a signup form of three fields with a check went from 7.5 to 6.7 kB. The budget of each scenario the change altered was reset by the rule of [Tree-shaking is a contract](#tree-shaking-is-a-contract), and six scenarios were added: `internationalEmail`, `strictObject`, `looseObject`, `objectWithRest`, a `string` with a `check`, and `validator`.

Measured the same day on Node.js 24.22.1 with the scenarios of `pnpm bench`, each build bundled from source into one file and run whole in a process of its own, the two alternated, in millions of validations a second. Each figure is one whole run, the best of its three rounds:

| Scenario                               | Before         | After          |
| -------------------------------------- | -------------- | -------------- |
| `string()`                             | 60.9, 66.9     | 166.1, 166.7   |
| `number()`, an integer                 | 44.2, 47.7     | 66.1, 66.2     |
| `object` of no fields                  | 33.3, 35.5     | 31.8, 31.3     |
| `object` of three strings              | 4.34, 4.31     | 4.24, 3.89     |
| The same, strict                       | 3.40, 3.30     | 3.39, 3.17     |
| The same, with a check                 | 2.41, 2.46     | 2.74, 2.73     |
| `object` with a `startsWith` property  | 3.80, 3.77     | 3.32, 3.35     |
| `object` with a `transform` property   | 2.05, 2.13     | 2.99, 2.93     |
| An `object` in an `object`             | 2.88, 2.88     | 2.61, 2.98     |
| `array` of 100 strings                 | 0.97, 0.98     | 0.94, 0.92     |
| `tuple` of two numbers                 | 17.8, 17.6     | 18.9, 18.5     |
| `record` of ten numbers                | 1.37, 1.43     | 0.90, 0.89     |
| `email()`                              | 1.59, 1.61     | 1.66, 1.67     |
| `union`, second option                 | 37.8, 38.4     | 19.5, 18.2     |
| `tagged`                               | 3.36, 3.40     | 3.20, 3.29     |
| `lazy` tree of 127 nodes               | 0.0145, 0.0154 | 0.0151, 0.0162 |
| Signup of three fields, valid          | 1.06, 1.09     | 1.02, 1.05     |
| The same, invalid                      | 0.96, 0.97     | 2.17, 2.25     |
| `array` of strings, a hundred bad ones | 0.064, 0.060   | 0.14, 0.14     |

- **Lost: a `union` that accepts its second option runs at half its speed.** Its first option now reports the issue of its failure before the second is tried, and the `union` takes it back, where the fast test of each option answered without making one.
- **Lost: a `record` of ten numbers runs at two thirds.** It had a fast test of its own, and now runs through the code it shares with `map` (`composition/entries.ts`), which reads every key and value before any is validated and keeps what each produced until all have settled, since a key two entries end up sharing is known only then.
- **Lost, by about a tenth:** an `object` with a `startsWith` property, and an `object` of no fields. The other valid objects, `array` and `tagged` are within what two runs differ by, most a little under their earlier speed.
- **Gained:** a leaf called on its own, 1.4 to 2.7 times; an `object` with a check or a `transform`, which had no fast test, 1.1 to 1.4 times; and invalid input, more than twice, since nothing runs it twice.

The losses were accepted by the owner for the size, and the two large ones are in [roadmap.md](roadmap.md#later--possible) as work a measurement of a real schema would justify.

## Types

A validator has two types: what it produces, `Infer`, and what can pass, `InferInput`. Until 0.4.0 there was only the first, on the reasoning that every validator accepts `unknown`, which is the honest type of the argument of a function that exists to check unknown data. That is true of the call and was taken to settle the type, and it did not weigh who else asks: a form library does not ask what a validator may be called with, it asks what a value that passes looked like before validation, to type the field that holds it. `optional(number(), 0)` produces `number` from `number | undefined`, and `coerceNumber()` produces `number` from text, and both told Standard Schema their input was `unknown`.

- **The call is unchanged.** `Validator<T, TInput = unknown>` is still called with `unknown`. `TInput` is the type of input that can pass and never a limit on the argument, so nothing a consumer wrote stops compiling and a validator still checks data nobody trusts.
- **A phantom property carries it.** `Validator` and `AsyncValidator` are interfaces with the call signature and `readonly "~types"?: { readonly input: TInput }`, which is never set. Being optional, it leaves any function of the right shape a validator, which an intersection with an object type would not: a function has no property in common with one whose every property is optional, and TypeScript refuses that. The type sits inside an object because read straight from an optional property, `infer` drops `undefined`, and an input type that includes `undefined` is the case that matters most: `optional` with a default was typed as required until the fixture caught it.
- **Every built-in declares it.** A leaf and a format accept what they produce, which `Factory` assumes; the `coerce` validators name what they convert from; a composer computes it from its children, as `InferShapeInput`, `InferTupleInput` and `InferTaggedInput` do. `fallback` accepts `unknown`, since it never fails. `searchParams` accepts text or a `URLSearchParams`, typed `string | Iterable<[string, string]>`: naming `URLSearchParams` would put a global of the runtime in a public signature, which a consumer compiling without the DOM or Node.js types could not resolve, and `hub check` refuses it. The type is wider than what passes, which a type of input may be. Clean-up is not a difference in type.
- **A validator written by hand has `unknown`** unless it says otherwise, so no existing one changes meaning, and `Validator<number, string>` is how one says it. `validator()` reads it from a function typed so.
- **`standard` reports it.** `is` does not narrow to it: see [Results, not exceptions](results-and-issues.md#results-not-exceptions).

It is types only: no validator grew a byte. `Infer<typeof validator>` reads the output type from either flavor, and `InferInput` the input type.

The types that compute a composer's return type and that a consumer may need to name, such as `Composed`, `AnyValidator` and `InferShape`, are exported, so a library that exports a validator can name its type. A helper type that only shapes a signature, such as `Simplify` or `UrlParts`, may stay internal: `hub check` allows it, the reference lists it under its internal types, and TypeScript writes it out in a consumer's declarations, which a generic wrapper around `url`, `optional`, `tagged` or `object` emitted without an error. The ones a consumer is expected to write are `Validator`, `AsyncValidator`, `Check`, `AsyncCheck`, `Message`, `Infer`, `ValidationResult`, `ValidationIssue`, `Messages` and the options interface of each validator; the docs present the rest as the machinery of signatures, and a change to them is still a change to the API.

An `object` output type is built with `Simplify`, so hover text shows one object, and a property whose validator can produce `undefined` becomes optional in it.

`tests/integration/consumer-types.test.ts` compiles `tests/integration/fixtures/consumer.ts` against `dist/index.d.ts` with `skipLibCheck: false`. The fixture uses `@ts-expect-error` for lines that must fail, so a declaration that becomes too permissive breaks the test as surely as one that becomes too strict. Unit tests import from source and cannot see what a consumer sees; this is the test that can. It needs `dist/`, which `hub test` builds first. `tests/integration/doc-examples.test.ts` holds the public docs to the same declarations: every TypeScript block of `README.md` and the pages directly under `docs/` is compiled as a module of its own, with the same settings, so an example that stops compiling fails the suite. A fragment that uses a name from the text around it, such as `input`, finds it in a short list of global declarations in the test, and a block that imports nothing is given an import of every export.

The runtime code is checked against the runtimes it promises, not against Node.js alone. `tsconfig.json` is a solution file that `tsc -b` follows to two projects: `tsconfig.src.json` checks `src` with the ECMAScript library and `src/runtime-globals.d.ts` only, which declares the members of `URL`, `URLSearchParams`, `TextDecoder`, `atob`, `Blob`, `File` and `FormData` the code uses, so a global one runtime lacks, such as `Buffer` or `document`, fails to compile; `tsconfig.test.json` checks the tests and `src/test-utils.ts` with Node's types. The two share `src` without referencing each other, since a reference would want the shared files from the other project's output, which `noEmit` never writes. The build reads `tsconfig.src.json`, since `tsdown` refuses a config with references.

### What the types cost a compiler

Nothing had measured what a schema costs to type-check, only what it costs to bundle and to run. Measured on 2026-10-09 with TypeScript 7.0.2 on Node.js 24.14.1, `--extendedDiagnostics`, the median of three runs: a file of 100 and of 400 distinct schemas, each an `object` of ten properties holding a nested `object`, an `array`, a `tagged`, a `record` and an `optional`, with its `Infer` and `InferInput`, a `pick`, a `partial` and a function that reads the inferred value. Each further schema costs 2,069 type instantiations and 5.7 ms of checking, and 400 of them check in 2.1 s. The same shapes written for zod 4.6.5 cost 993 instantiations and 3.7 ms each, for zod/mini 1,247 and 4.1 ms, and for valibot 1.5.0 2,100 and 7.1 ms. The cost grows in a straight line with the number of schemas, so there is no shape among these that the checker struggles with, and nothing was changed for it. It is one machine and one shape of schema, and the ratios are what to read. A change to `Composed`, to the overloads of a composer or to `InferShape` is measured the same way before and after; the harness is not in the repository, since it installs the other libraries.
