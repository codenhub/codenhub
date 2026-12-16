---
status: DRAFT
last_updated: 2026-12-16
scope: How CodenHub finds smaller JavaScript bundles and checks what a change costs callers at startup and on every use.
---

# Package optimization

A maintainer runs `pnpm hub optimize error` to find out which imports bring in unnecessary code. After making a change, they run it again to compare the working tree with the branch's merge base with `main`. The report answers three questions. Which consumers save bytes? What work disappears or moves to each call? Is the evidence strong enough to recommend the change?

The private workspace package and command try purity annotations, module splits, repeated-data factoring, constant evaluation, private-member mangling, embedded-literal minification, invariant hoisting and static zero-argument call specialization in isolated bundles. This draft describes the implemented search and the evidence needed before recommending a source change. The [release size checks](packages-bundle-size.md#marginal-cost-of-an-import) share the selected import lists. The search and timing results are advisory.

## First use case

In `@codenhub/error` 0.5.0, importing `supabaseErrorNames` alone costs 14,491 minified bytes. The whole Supabase entry costs 14,550. The [preset](../../packages/error/src/registries/supabase.ts) builds a registry at module evaluation and adds both maps. A consumer who needs only the names pays for the codes and registry too.

The report should point to that initialization and suggest isolating the maps behind the same public exports. A comparison then measures the names, codes and complete registry separately. A smaller names import is useful even if the full registry stays the same size. If the full registry gets slower, the report shows who pays for the change.

## Ownership and boundaries

- **The private package** accepts built ESM entries, dependency and external rules, consumer fixtures and a comparison policy. It measures bundles, identifies retained code, runs trusted benchmarks and returns a versioned report. It can analyze two directories outside a Git checkout. It has no dependency on `hub`, workspace discovery, release tags or the CodenHub manifest format.
- **`hub`** resolves existing package selectors, prepares isolated builds of the two revisions, supplies CodenHub's bundler settings and renders the report as text or JSON. Both measurements use the same analysis toolchain. The adapter reuses the release measurement implementation through a shared interface. Matching a release fixture byte for byte tests that the two paths agree.
- **The package under test** owns realistic imports, inputs, expected results, supported environments and performance budgets. The same fixtures run against both builds. A missing export or a fixture that no longer runs is visible in the result.

The first implementation analyzes trusted code locally. It writes build products and reports outside the source trees, cleans temporary builds on failure and leaves the user's edits and release records alone. Builds and benchmark functions execute code with the runner's permissions. A pull request from an untrusted source cannot opt itself into execution with repository credentials.

Publishing the package is a separate decision after an external project can use it without CodenHub. Editing source automatically, arbitrary program search, runtime unpacking, a public CLI and a timing gate in CI are outside the first version.

The [standalone test](../../packages/optimizer/src/standalone.test.ts) builds a temporary JavaScript distribution and runs a consumer and its benchmark subprocess outside the workspace. Node 26.13.1 refuses to strip TypeScript under `node_modules` with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. Workspace links can hide this problem. A public release would need to ship JavaScript for both the API and the trial process, emit declarations, decide which report and fixture fields to support, and exercise a packed install on the supported Node versions. The test build uses esbuild only in development. The current manifest remains private.

## Search for smaller modules

After ranking single-module changes, rebundle the strongest result with the highest-ranked improvement to a different module, and compose the top two winning single-file transforms on the same module sequentially. Pick the leading cross-module pair separately for minified, gzip and Brotli bytes. Reuse a pair when several rankings agree. The earlier minified-only ranking missed candidates that save more transfer bytes. A pair still has to shrink a minified consumer and beat every retained alternative on at least one measurement. The report lists both transformations and their import paths. The search can miss combinations that need a weaker individual change.

The `evaluate` variant interprets calls to local, unreassigned single-return arrow functions and function declarations with literal or earlier `const` primitive arguments. It reads the syntax tree without running the package. It can emit fresh objects, arrays, `Object.freeze(...)` calls and primitive values, including simple arithmetic, conditionals, equality, logical operators and template strings. It skips closures, side effects, dynamic arguments and values it cannot reproduce exactly. `split+evaluate` tries the same rewrite after partitioning. Literal data can let a bundler drop an unused record, but expanding a whole table can repeat keys. For example, the JWT algorithm fixture grows by 696 minified bytes and the search discards that result.

The primary measure is tree-shaken, minified JavaScript in UTF-8 bytes. Compressed bytes describe transfer. Timing measures work. They have different units and the report keeps them separate.

For an entry whose package declares `sideEffects: false`, or lists only stylesheet patterns such as `["*.css"]`, inspect the built modules retained by individual imports. Skip search when the whole entry exceeds 1 MiB (`1,048,576` minified bytes), where Brotli also drops from quality 11 to quality 4 so multi-megabyte data bundles do not stall a run. For each local module in stable path order:

- Try `pure` (and `split+pure`): wrap unannotated, AST-provably pure top-level `const` initializers — built-in pure calls (`Object.freeze`, `Object.fromEntries`, `Object.keys`/`values`/`entries`, `Object.getOwnPropertyDescriptor` on intrinsics, `Symbol`/`Symbol.for`, pure `Math.*`, bounded `TypedArray` constructors, `new Set`/`Map`/`WeakSet`/`WeakMap`, validated non-streaming `TextDecoder`/`TextEncoder`/`RegExp`/`URL` including constant string/template/`String.raw` patterns, pure string/array transforms, and local or cross-module pure helpers and bindings) — in a `/* @__PURE__ */` IIFE in memory to test what adding `/* @__PURE__ */` in source would let bundlers drop. Tried before splitting so a one-line purity annotation wins deduplication when both emit identical bundles. Optimizer and application comparisons strip `/* @__PURE__ */` annotation comments in minified output (`comments: { annotation: false }`) so retained bindings are not penalized by 16 bytes per comment, while release `size.json` measurements keep Rolldown's default output.
- Try `split`: partition the module's top-level declaration graph (strongly connected components) into virtual modules, skipping modules whose declarations are all pure at load or leave no separable code behind. Isolate eligible exported functions, classes, constants and single imported-factory data maps away from impure siblings, keeping mutually recursive cycles together, moving shared dependencies once to preserve reference identity, and keeping mutable bindings (`let`/`var`/reassigned) and top-level-mutated targets pinned in the original module.
- Try `factor` (and `split+factor`): look for repeated objects of primitive literals (strings, booleans, finite numbers other than `-0`, and `null`) with the same ordered keys and, when present, the same `source`. Share constant fields and common string prefixes through a local constructor function, wrapping a factored pure-literal initializer once in a `/* @__PURE__ */` IIFE in the in-memory experiment so replacing a pure object literal does not break tree-shaking of sibling exports or leave per-call comments in output. Each occurrence still gets its own ordinary object. Skip computed keys, accessors, methods, spreads, duplicate keys and `__proto__`. A constructor adds work during initialization, and compression may already remove most of the repetition. Check both costs.
- Try `evaluate` (and `split+evaluate`) as described above.
- Try `mangle-private`: convert internal-only fields and methods on confined, unexported classes — including chained constructor calls (`new Parser(text).parse()`), lazily assigned locals (`ctrl ??= new Controller()`), confined getter helpers, and unexported local base classes whose subclasses do not touch those members — to ES `#private` so downstream minifiers shorten them to single-character names, scoping external property exclusions to each confined class.
- Try `minify-embedded`: deterministically strip comments and insignificant whitespace from multi-line embedded CSS and syntax-verified inline JS string/template literals.
- Try `hoist`: lift stateless invariant allocations (`new TextDecoder(...).decode(...)` without streaming, `new TextEncoder()`, non-`g`/`y` `new RegExp(...)` on `.test`/`.exec` or `String` regex methods, read-only literal `new Set(...)`/`new Map(...)`, constant `Intl.*` formatters, and read-only base `new URL(...)` arguments) out of function bodies — both inline calls and non-escaping local `const` bindings — into deduplicated `/* @__PURE__ */` module bindings, checking that no enclosing scope or `var` shadows the constructor. Unlike size-only passes, `hoist` is kept whenever any consumer's emitted code changes so fixtures can measure steady-state speedups even when minified size does not shrink.

Rebundle the affected consumers and the whole entry with the release settings, deferring compression and attribution on size-only passes until at least one minified consumer shrinks and dropping duplicate single-module candidates with identical consumer hashes. Rank candidates by the largest measured saving on a single import set. Adding their savings would double-count shared code.

For an entry whose package declares neither, measure what declaring scripts free of side effects would save alongside the side-effect-independent passes (`factor`, `evaluate`, `mangle-private`, `minify-embedded`, `hoist`). Rebundle every consumer with each of the package's own modules marked free of side effects and report a `side-effect-free` candidate when some import shrinks. Its `declarations` list the package modules that contributed bytes before and none after, and for each dependency dropped, the package module that imported it. Bundlers keep such a module for what it does on import, such as defining a custom element or filling a registry, so declaring `sideEffects: false` stops that from running. Check each listed module before declaring it. When a listed module only builds lookup tables, such as `new Set("a b".split(" "))`, a `/* @__PURE__ */` annotation on that call in source drops it without changing the package's metadata.

An imported factory might have effects or read state. Neither a smaller bundle nor package-level side-effect metadata proves it safe to reorder initialization. Check the retained declarations, module path and behavior before implementing a split or purity annotation. The optimizer never modifies published code or adds purity annotations to a published build.

In applications that import a package's root entry, try an AST-driven build-time specialization (`specialize`) of direct, zero-argument calls to exported factory functions in top-level JavaScript declarations and default calls. Resolve named imports including aliases and skip nested scopes. The partial evaluator derives a zero-argument helper directly from each exported function's AST by folding known empty/undefined options, dead guards, and pure validation loops while keeping fresh container allocations (`Object.freeze({})`, `[]`) per call and hiding helpers behind a facade so namespace imports keep their exact original keys. Options, checks, escaped factories and namespace accesses keep their original implementation.

These experiments never modify a published build. Platform substitutions and minifier changes remain outside the search.

## What gets measured

### Consumer bundles

Measure built output with the [bundle size spec](packages-bundle-size.md) settings, except that dynamic imports stay inline, since the bundles are also run. Keep the whole entry, each runtime export and selected combinations. For each, report minified UTF-8 bytes, output hash, gzip and Brotli bytes with encoder versions and settings, and the largest changes by file and declaration. Compute each delta from two fresh builds. A release's `size.json` can describe older code.

For a signup form, bundle `object`, `string`, `number` and `optional` together, then add `email`. The cost of adding `email` is the second bundle's size minus the first's. Adding standalone export sizes would count shared helpers repeatedly. Show negative deltas too. A change in minification can make a larger import set smaller.

The first diagnostic looks for a small export that retains unrelated top-level work. Show the import, the retained declarations, the dependency path and a suggested boundary to test. When the source map stops at `dist`, say so. A large retained share alone cannot tell whether the code is required. Only a measured alternative earns a savings figure.

### Application bundles

Bundle the same trusted ESM application against both isolated builds with Rolldown code splitting enabled. Map the selected package and its public JavaScript subpaths to the corresponding build, respecting `sideEffects`. Keep built-ins and declared peers external. Follow static imports from the entry for **initial** JS. Each reachable dynamic target starts another static traversal, including nested lazy loads. **Deferred** JS is everything reachable only after one or more dynamic imports. **Shared** JS is reachable statically from more than one loading root. It can load initially or later and is already included in **total**, which equals initial plus deferred.

Measure each emitted JS chunk once, with its own gzip and Brotli stream. Report its hash and edges and compare each group against the base. Compare each application candidate with the working bundle, sorted by initial and then total minified delta. An application can save initial bytes while growing total transfer. The optimizer bundles the app without running it. Application measurements provide size evidence only, separate from package workload timings and release measurements.

### Startup and repeated work

Measure three phases separately on the same emitted fixture. Use a fresh process for each independent trial and exclude harness launch from the module timing.

1. **Startup** measures loading and evaluating a fresh module from local bytes. Record the cache state and include deferred work in a separate first-use measurement.
2. **First use** measures everything from import completion to the first result, including fixture setup and any lazy initialization. Prepare unrelated inputs before the import. Moving work from import to the first request must remain visible.
3. **Steady state** measures elapsed time per operation after a fixed warmup. Exercise common successes, failures and bounded worst cases separately. Keep input preparation outside the timed region unless it is part of the caller's work. Consume and check results so the engine cannot discard the work.

A validation fixture includes a valid signup, an invalid email and a large invalid collection. Compare complete suites in the same order. [Validation's measurements](../../packages/validation/docs/internal/size-and-speed.md) show how discarding results or running one case alone can change the conclusion. A Node result applies to the tested Node version. A browser-only path remains unmeasured until run in a browser.

## How a recommendation is made

### Hard requirements

An optimization keeps the public types, observable results, errors, ordering, initialization semantics, immutability and safety guarantees callers rely on. Both builds must pass the relevant contract, type and regression checks. Compare them on identical fixtures, including boundary and adversarial inputs. Preserve limits on work and memory as inputs grow. A faster average cannot excuse unbounded failure handling or dropping a check.

A demonstrated violation rejects the candidate. Missing checks or uncovered behavior leave it unverified. Passing tests supports a recommendation but cannot prove equivalence for arbitrary JavaScript. The report never applies a change.

Where the contract gives a countable bound, test it directly in a separate instrumented run. For example, a validator that promises to stop after an issue limit can count visits to later elements with a synthetic input. A violation fails every time, even on a fast machine. Such counts protect specific guarantees. They do not predict elapsed time.

### Timing evidence

Minified bytes are reproducible with fixed inputs and tools. Elapsed time varies with the machine, engine, load and compilation decisions. The decision rule is repeatable given the same samples and policy.

Pair baseline and candidate runs on the same host, alternating which runs first. Fix the input seed, warmup, batch size and number of pairs before measuring. Start with 30 independent pairs per scenario. Report median elapsed time, absolute delta and relative change. For each pair compute `candidate time / baseline time - 1`. Use a seeded paired bootstrap to give a 95% interval for the median change. Resample whole pairs, never the individual calls in a batch. If a baseline is below timer resolution, increase the batch size and rerun both sides.

A fixture declares its limits before the comparison. The following are proposed starting values for review. Calibrate them with repeated comparisons of the same build against itself on each runner.

| Workload                                          | Proposed limit         | Reason                                                 |
| ------------------------------------------------- | ---------------------- | ------------------------------------------------------ |
| Frequent or latency-critical operation            | 2% more time per call  | Even a small cost repeats throughout the session.      |
| Occasional operation with a documented call count | 5% more time per call  | A bounded cost can be compared with a one-time saving. |
| Unknown frequency                                 | Use the frequent limit | A library rarely knows its busiest consumer.           |

Apply the limit to each required scenario separately. An interval wholly above the limit rules out the change for that workload. An interval spanning values both within and above the limit is inconclusive. A lower bound above zero indicates a demonstrated slowdown even when it fits the budget. An upper bound at or below the limit establishes only that the candidate fits the budget. If identical builds cannot reliably fit the budget, the runner is too noisy to decide. A stricter package latency or memory ceiling always wins. Report startup and first use in milliseconds against their own fixture budgets. A missing startup budget permits a comparison but never a claim that a latency target was met.

### How much smaller justifies slower code?

A percentage of minified bytes has no fixed exchange rate with a percentage of CPU time. The same validator might run once on a form or a million times in a worker. For a measured slowdown within budget, show the break-even call count and require human review.

Use a declared scenario with one module load, one first use and `N` subsequent calls. Let `S` be the time saved through first use and `D` the extra time per subsequent call, both in milliseconds. With positive `D`, the saving disappears at `S / D` calls. Use the lower endpoint of a paired 95% interval for `S` and the upper endpoint for `D`. If `S` is zero or negative, there is no saving to spend.

Use measured end-to-end time through first use when available. For older samples without this measurement, add startup and first use. Withhold break-even and margin claims unless all three phases have budgets and pass calibration. For a modeled network load, estimate transfer savings as compressed bytes saved divided by effective bytes per millisecond, then add measured local startup and first-use savings. Label the model, encoding, throughput and cache assumptions. Streaming can overlap transfer and compilation. Never add transfer a second time to an end-to-end measurement. Include a cached case with zero transfer savings.

For example, saving 2,000 compressed bytes at 1,000 bytes/ms saves an estimated 2 ms on an uncached load. If local startup and first use are unchanged and a 5 µs operation grows to 5.1 µs, the extra 0.1 µs per call consumes that saving after 20,000 calls. At 1,000 calls the estimated gain is 1.9 ms. At 100,000 calls the loss is 8 ms. A cache hit removes the entire transfer benefit.

As a proposed margin, flag a trade as worth review only when the one-time saving covers at least twice the projected recurring cost, `S >= 2 × N × D`, and every required scenario fits its own limits. With no local startup change, the minimum compressed bytes saved are twice the call count times the extra milliseconds per call times the throughput in bytes per millisecond. At 1,000 calls in the example, that requires at least 200 compressed bytes saved on the uncached path. If a required cached path loses time, the report shows that loss separately and withholds a general recommendation. Unknown call counts, missing profiles or uncertain savings cannot justify a slowdown.

## Current evidence and limits

Ten packages provide synchronous fixtures. They exercise ErrorKit feedback lookups, Validation schemas, Crypto hasher setup, locale routing, icon rendering, JWT parsing and encoding, OIDC client setup, route matching, store construction and theme initialization. A constructor measurement says nothing about the asynchronous operation it configures. In particular, the crypto fixture does no hashing and the OIDC fixture makes no requests. Each fixture declares its workload frequency. No startup or first-use limit is inferred from an observed run.

Size results keep peers external. If a timed import retains a peer, the runner rebundles that consumer with the installed peers and the same candidate transformations for both Node and browsers. The comparison reports their names in `timingPeers` and keys timing reuse by the actual executable bundles. A missing required peer leaves the timing inconclusive. Raw and compressed sizes can be reused for identical emitted bytes within a run. The optimizer computes attribution separately with each build's source map.

An opt-in schema compiler, `--compile-schemas`, unrolled literal `object({...})` shapes into one factory per key list. It was removed in December 2026. Once Validation's `encode` rebuilt object schemas through the factory each validator carries ([#1049](https://github.com/codenhub/codenhub/pull/1049)), compiled schemas had to keep `objectOf`, so compiling added bytes instead of saving them. With Rolldown 1.4.0 the one-schema fixture was 13,560 minified bytes, 10,554 with leaf specialization alone and 11,324 with both transformations. General zero-argument call specialization remains (covering direct `string()` and `number()` calls in Validation as well as other root-entry factories). A package-specific `split+prevalidate` pass for ErrorKit's Supabase registry was retired in December 2026 after ErrorKit split and pre-froze those maps in source.

The [two-bundler fixture](../../packages/optimizer/src/bundlers.test.ts) checks a lazy application with nested installs under both Rolldown and esbuild. Both kept two copies of the same dependency. Their chunk boundaries differed. Live measurements use Rolldown. A duplicate estimate groups matching rendered modules after removing source headers and normalizing generated identifier suffixes. This can miss different tree-shaking results and cannot prove that two modules can safely share state.

The separate Node probe estimates allocation per call from the change in V8's cumulative allocated bytes across a warmed batch. Subtract the cost of a no-op batch, keeping result validation outside both windows. Use the smallest of seven windows for each loop to reduce incidental compilation costs. The estimate excludes native memory and is unavailable without the counter. It is diagnostic only. The report records runtime and sampling settings for comparison on the same host.

Within one entry and invocation, the optimizer reuses completed timing observations when the fixture index and both emitted bundle hashes match, and reuses completed Node baseline calibration pairs across candidates that share the same fixture index and baseline bundle hash. Browser reuse requires the same ordered suite. Each comparison carries its own size deltas. A different bundle, failed measurement or new invocation requires fresh trials.

[Running the command](../tooling.md#package-optimization) describes the isolated snapshots. The private package also accepts two sets of built files without a workspace. A package can export `fixtures` from `optimize.mjs`. Each fixture names an entry, ordered imports, a synthetic scenario and its budget. The same setup, operation and result checks run on both emitted versions. A changed fixture first runs 30 pairs of the original against itself, then 30 pairs against the alternative. The default Node run uses a fresh process per observation with the compile cache disabled. It checks an identical bundle once and skips the timing comparison.

A pilot run of the original sizes the steady-state measurement. It warms up 5,000 calls, then repeats batches of 10,000 calls until about 20 ms of work is timed, up to 100 batches, and holds that count fixed for calibration and both sides of the comparison. Every result in each batch is checked. Each observation also records the time from the fresh import to the first result. A separate probe, outside the timing pairs, measures memory and, in Node, the mean time of 2,048 further imports of the same module (in browsers, each observation records those cached imports): in Node, the retained heap change after forced collection and the process's peak RSS; in Chromium, the retained heap change through the DevTools protocol. Those imports hit the module map of the same process or browser context, so they measure a cached module, not a reload from an HTTP or disk cache. Firefox and WebKit report memory as unavailable. These diagnostics are reported beside the decision and do not change it.

With `--browser`, each engine runs separately. Each observation launches a fresh browser for the entry's suite, with a new context and module cache per fixture. The clock starts after creating local Blob URLs and loading the fixture. It covers dynamic import and evaluation of the consumer bundle. Browser launch, network transfer and page rendering are outside the measurement. When the emitted bytes are identical, the engine still runs 30 observations to establish a baseline. A zero median is reported as below timer resolution. A zero sample in a paired comparison leaves that phase inconclusive and prevents a break-even estimate. A confirmed breach in another calibrated phase still rejects the change.

The ErrorKit fixtures check frozen maps and compare ordered entries. Validation covers `string` with `number`, a valid signup, an invalid email and a bounded invalid collection. These workloads have no declared startup or first-use budgets. The tool reports the measurements and withholds latency claims. An in-memory candidate has no verified source-level type and regression suite, so it remains unverified even when the fixture agrees. The decision function also accepts independently verified evidence for replay. A source change still needs the normal checks. Modeled networks, memory ceilings, reloads from an HTTP cache and proof of general equivalence are outside the current measurements.

## Report and acceptance criteria

The report includes both build identifiers, fixture and toolchain hashes, runtime and machine details, policy, raw timing samples, units, uncertainty and the reason for each conclusion. Store synthetic fixture identifiers and aggregate results without recording caller inputs or environment secrets. Keep timing samples separate from reproducible size records. Replaying a saved report with the same policy yields the same conclusions. When several outcomes apply, a rejection takes priority, followed by inconclusive evidence, then review. An inconclusive reason still names every import the change grows, such as `Grows createStore.`, so a growth that would call for review is never hidden behind noisy timing. If no required fixture shrinks and no calibrated steady-state (`perCall`) speedup is demonstrated, report no improvement.

- **Recommend** a smaller fixture — or a calibrated steady-state (`perCall`) speedup with no bundle growth — when all required checks pass, every workload fits its limits and there is no demonstrated time regression or increase in another required bundle.
- **Review** a mixed result, including a slower operation that meets the margin or a `perCall` speedup that grows a bundle or slows another phase. Identify the consumers who gain and lose. A failed margin rules out recommending the trade for that workload.
- **Inconclusive** covers missing evidence, incompatible measurements and noisy runs. A size-only result remains useful and carries no speed claim.
- **Reject** a broken guarantee or a confirmed breach of a required budget, regardless of the bytes saved.

The first version is ready when it can explain the ErrorKit import above, measure a combined validation fixture, and reproduce decisions from saved examples covering a clear win, a slowdown, a noisy comparison and a broken contract. An identical-build comparison must never claim a size win. The same analysis must work on a standalone ESM fixture with no CodenHub metadata. Ordinary comparisons leave the checkout clean, including when a build or fixture fails.
