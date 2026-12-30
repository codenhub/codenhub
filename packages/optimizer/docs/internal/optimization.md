---
status: DRAFT
last_updated: 2026-12-29
scope: How `@codenhub/optimizer` and `hub optimize` find smaller JavaScript bundles and check what a change costs callers at startup and on every use.
---

# Package optimization

`pnpm hub optimize <package>` finds imports that bring in unnecessary code and compares the working tree with the branch's merge base with `main`. The report answers which consumers save bytes, what work disappears or moves to each call, and whether the evidence is strong enough to recommend the change. It tries purity annotations, module splits, repeated-data factoring, constant evaluation, private-member mangling, embedded-literal minification, invariant hoisting, and static zero-argument call specialization in isolated bundles. Its search and timing results are advisory. The [release size checks](../../../../docs/specs/packages-bundle-size.md#marginal-cost-of-an-import) share its selected import lists.

## Ownership and boundaries

- **The private package** accepts built ESM entries, dependency and external rules, consumer fixtures, and a comparison policy. It measures bundles, identifies retained code, runs trusted benchmarks, and returns a versioned report. It works on two directories outside a Git checkout, with no dependency on `hub`, workspace discovery, release tags, or the CodenHub manifest format.
- **`hub`** resolves package selectors, prepares isolated builds of both revisions, supplies CodenHub's bundler settings, and renders the report as text or JSON. Both measurements use one analysis toolchain, and the adapter reuses the release measurement through a shared interface; matching a release fixture byte for byte tests that the two agree.
- **The package under test** owns realistic imports, inputs, expected results, supported environments, and performance budgets. The same fixtures run against both builds; a missing export or a fixture that no longer runs shows in the result.

It analyzes trusted code locally: builds and benchmarks run with the runner's permissions, so a pull request from an untrusted source cannot opt itself into execution with repository credentials. It writes build products and reports outside the source trees, cleans temporary builds on failure, and leaves the user's edits and release records alone.

Publishing the package is a separate decision, once an external project can use it without CodenHub. A public release would need to ship JavaScript for the API and the trial process, since Node.js refuses to strip TypeScript under `node_modules`, emit declarations, decide which report and fixture fields it supports, and test a packed install on the supported Node.js versions; the [standalone test](../../src/standalone.test.ts) runs a consumer and its benchmark subprocess outside the workspace for this reason. Out of scope: editing source automatically, arbitrary program search, runtime unpacking, a public CLI, and a timing gate in CI.

## Search for smaller modules

The primary measure is tree-shaken, minified JavaScript in UTF-8 bytes. Compressed bytes describe transfer and timing describes work; the report keeps the three apart.

For an entry whose package declares `sideEffects: false`, or lists only stylesheet patterns such as `["*.css"]`, the search inspects the built modules individual imports retain. It skips an entry above 1 MiB (`1,048,576` minified bytes), where Brotli also drops from quality 11 to 4, so data bundles do not stall a run. For each local module, in stable path order, it tries:

- **`pure`** (and `split+pure`): wraps AST-provably pure top-level `const` initializers in a `/* @__PURE__ */` IIFE in memory, to test what the annotation in source would let bundlers drop. It runs before `split`, so a one-line annotation wins when both emit identical bundles. Optimizer and application comparisons strip annotation comments from minified output (`comments: { annotation: false }`), so a retained binding is not charged 16 bytes per comment; release `size.json` keeps Rolldown's default output.
- **`split`**: partitions the module's top-level declaration graph into virtual modules, isolating exports from impure siblings while keeping cycles together, shared dependencies single for reference identity, and mutable bindings in the original module.
- **`factor`** (and `split+factor`): shares the constant fields and string prefixes of repeated primitive-literal objects through a local constructor, each occurrence still its own object. A constructor adds initialization work and compression may already remove the repetition; check both costs.
- **`evaluate`** (and `split+evaluate`): interprets calls to local single-return functions with literal or earlier `const` primitive arguments from the syntax tree, without running the package, and skips what it cannot reproduce exactly. Literal data can let a bundler drop an unused record, but expanding a table can repeat keys and grow the bundle, which the search then discards.
- **`mangle-private`**: converts to ES `#private`, so minifiers shorten them, the members TypeScript declares `private`, which it reads from the package's `src` because a build erases the keyword, and the internal-only members of confined, unexported classes. The change slows loading and breaks behind a `Proxy`, as [the traps](../../AGENTS.md#traps) measure, so weigh its bytes against a startup measurement.
- **`minify-embedded`**: strips comments and insignificant whitespace from multi-line embedded CSS and syntax-verified inline JavaScript literals.
- **`hoist`**: lifts stateless invariant allocations, such as `new TextEncoder()` or a constant `Intl` formatter, out of function bodies into module bindings. Unlike the size-only passes, it is kept whenever any consumer's emitted code changes, so fixtures can measure a steady-state speedup the size does not show.

`src/` owns each pass's exact AST conditions.

Each candidate rebundles the affected consumers and the whole entry with the release settings; size-only passes defer compression and attribution until a minified consumer shrinks, and duplicates with identical consumer hashes are dropped. Candidates rank by the largest saving on a single import set, since adding savings double-counts shared code. The search then rebundles the strongest result with the best improvement to a different module, picked separately for minified, gzip, and Brotli bytes, and composes the top two single-file transforms on one module. A pair still has to shrink a minified consumer and beat every retained alternative on one measurement, and the report lists both transformations and their import paths. It can miss combinations that need a weaker individual change.

For an entry whose package declares neither form of `sideEffects`, it measures, beside the side-effect-independent passes (`factor`, `evaluate`, `mangle-private`, `minify-embedded`, `hoist`), what declaring the package's modules free of side effects would save, as a `side-effect-free` candidate. Its `declarations` list the modules that contributed bytes before and none after, and for each dropped dependency the module that imported it. Bundlers keep such a module for what it does on import, such as defining a custom element or filling a registry, so check each one before declaring `sideEffects: false`; a module that only builds lookup tables is better dropped with a `/* @__PURE__ */` annotation in source, which leaves the metadata alone.

Neither a smaller bundle nor side-effect metadata proves an imported factory safe to reorder: check the retained declarations, module path, and behavior before implementing a split or annotation.

For applications that import a package's root entry, `specialize` replaces direct zero-argument calls to exported factories in top-level declarations with helpers a partial evaluator derives from each factory's AST, keeping fresh containers per call and a facade that keeps namespace imports' exact keys. Options, checks, escaped factories, namespace accesses, and modules that read `import.meta` keep their original implementation.

The experiments never modify or annotate a published build. Platform substitutions and minifier changes are outside the search.

## What gets measured

### Consumer bundles

Built output is measured with the [bundle size](../../../../docs/specs/packages-bundle-size.md) settings, except that dynamic imports stay inline, since the bundles are also run: the whole entry, each runtime export, and selected combinations. For each, the report gives minified UTF-8 bytes, the output hash, gzip and Brotli bytes with encoder versions and settings, and the largest changes by file and declaration. Every delta comes from two fresh builds, because a release's `size.json` can describe older code.

An app that builds a value once and never reads it, such as an unused validation schema, still ships the code behind it when the bundler cannot tell that the call does nothing else. The report lists the exported functions whose call stays when its result is unused, with the bytes each brings on its own, leaving out those that return nothing, a promise, or an iterator, since they are called for what they do. It proves nothing about the rest: mark a function with `/* @__NO_SIDE_EFFECTS__ */` in source only when it does nothing but build its result, and never one that throws on purpose, such as an assertion.

For a signup form, bundle `object`, `string`, `number`, and `optional`, then add `email`: the cost of `email` is the second bundle minus the first. Adding standalone export sizes would count shared helpers repeatedly. Negative deltas are shown, since minification can make a larger import set smaller.

The first diagnostic looks for a small export that retains unrelated top-level work, showing the import, the retained declarations, the dependency path, and a boundary to test, and saying so when the source map stops at `dist`. A large retained share cannot tell whether the code is required; only a measured alternative earns a savings figure.

### Application bundles

The same trusted ESM application is bundled against both builds with Rolldown code splitting, mapping the package and its public JavaScript subpaths to each build, respecting `sideEffects`, and keeping built-ins and declared peers external.

- **Initial** JavaScript is what static imports reach from the entry.
- **Deferred** JavaScript is reachable only after one or more dynamic imports; each dynamic target starts another static traversal.
- **Shared** JavaScript is reachable statically from more than one loading root, and is already in **total**, which is initial plus deferred.

Each chunk is measured once, with its own gzip and Brotli stream, hash, and edges, and each group is compared against the base. Candidates sort by initial, then total, minified delta; an application can save initial bytes while growing total transfer. The app is bundled, never run, so this is size evidence only, separate from workload timings and release measurements.

The [two-bundler fixture](../../src/bundlers.test.ts) checks a lazy application with nested installs under Rolldown and esbuild; live measurements use Rolldown. A duplicate estimate groups matching rendered modules after removing source headers and normalizing generated identifier suffixes; it can miss different tree-shaking results and cannot prove two modules can safely share state.

### Startup and repeated work

Three phases are measured separately on the same emitted fixture, with harness launch excluded. In Node.js, startup and first use come from a fresh process per build, and the steady state from one process that both builds share:

1. **Startup**: loading and evaluating a fresh module from local bytes, with the cache state recorded.
2. **First use**: from import completion to the first result, including fixture setup and lazy initialization, so work moved from import to the first request stays visible. Unrelated inputs are prepared before the import.
3. **Steady state**: elapsed time per operation after a fixed warmup, with common successes, failures, and bounded worst cases separate, input preparation outside the timed region unless it is the caller's work, and every result consumed and checked so the engine cannot discard the work.

A validation fixture includes a valid signup, an invalid email, and a large invalid collection, compared as complete suites in the same order; [Validation's measurements](../../../validation/docs/internal/size-and-speed.md) show how discarding results or running one case alone changes the conclusion. A Node.js result applies to the tested version; a browser-only path is unmeasured until run in a browser. A constructor measurement says nothing about the asynchronous operation it configures, and no startup or first-use limit is inferred from an observed run.

A package exports `fixtures` from `optimize.mjs`; each names an entry, ordered imports, a synthetic scenario, its workload frequency, and its budget, and the same setup, operation, and result checks run on both builds. [Running the command](../../../../docs/tooling.md#package-optimization) describes the isolated snapshots.

- **Calibration.** A changed fixture runs 30 pairs of the original against itself, then 30 against the alternative. An identical bundle is checked once and its timing skipped. In Node.js each pair starts two processes with the compile cache disabled: one loads both builds, records the startup and first use of the one it loads first, and times both per call; the other records the startup and first use of the other build. Pairs alternate which build goes first. Each observation also records the time from the fresh import to the first result.
- **Steady state in Node.js.** One process loads both builds, each with its own copy of the workload, and warms them in turn until each has run 20,000 calls or 100 ms. It then times 60 slices of about 1 ms per build, alternating which goes first, checks every result, and reports each build's median slice. Whatever slows the machine or favors one process then reaches both builds. Rejected: a warmup of 10,000 calls or 60 ms with half the slices, after which identical builds still measured up to 15% apart, and a process per build, which showed differences between identical builds up to 30%, as [the traps](../../AGENTS.md#traps) measure. Collecting one build's garbage can fall in the other's slices, so when only one allocates heavily the difference reads smaller than it is: a 2.7 times slower build measured 2.1 times slower. The allocation per call is reported for that reason. A build that cannot share a process with a copy of itself, such as when both write one global, leaves the timing inconclusive.
- **Steady state in browsers.** A pilot run of the original warms up 5,000 calls, then repeats batches of 10,000 until about 20 ms is timed, up to 100 batches, and holds that count for calibration and both sides, each in a page of its own. Every result is checked.
- **Peers.** Size results keep peers external. A timed import that retains a peer is rebundled with the installed peers and the same transformations, its names reported in `timingPeers`; a missing required peer leaves the timing inconclusive.
- **Reuse.** Within one entry and invocation, a timing observation is reused when the fixture index and both bundle hashes match, and Node.js baseline calibration pairs across candidates sharing the fixture index and baseline hash; browser reuse also needs the same ordered suite. Raw and compressed sizes are reused for identical bytes, and attribution is computed per build from its source map. Anything else gets fresh trials.
- **Memory and cached imports.** A probe outside the timing pairs measures, in Node.js, the retained heap change after forced collection, peak RSS, and the mean time of 2,048 further imports of the module; in Chromium, the retained heap through the DevTools protocol; Firefox and WebKit report memory as unavailable. The further imports hit the module map, so they measure a cached module, not a reload from an HTTP or disk cache. A separate Node.js probe estimates allocation per call from V8's cumulative allocated bytes across a warmed batch, minus a no-op batch, as the smallest of seven windows; it excludes native memory. These diagnostics are reported beside the decision and never change it.
- **Browsers.** With `--browser`, each engine runs separately, with a fresh browser per observation and a new context and module cache per fixture. The clock covers the dynamic import and evaluation of the consumer bundle, after the local Blob URLs are created; launch, network, and rendering are outside it. Identical bytes still get 30 observations for a baseline. A zero median is reported as below timer resolution; a zero sample in a paired comparison leaves that phase inconclusive and prevents a break-even estimate, while a confirmed breach in another calibrated phase still rejects the change.

Not measured: modeled networks, memory ceilings, reloads from an HTTP cache, and general equivalence.

## How a recommendation is made

### Hard requirements

An optimization keeps the public types, observable results, errors, ordering, initialization semantics, immutability, and safety guarantees callers rely on. Both builds pass the relevant contract, type, and regression checks on identical fixtures, including boundary and adversarial inputs, and keep limits on work and memory as inputs grow. A faster average never excuses unbounded failure handling or a dropped check.

A demonstrated violation rejects the candidate; missing checks or uncovered behavior leave it unverified. An in-memory candidate has no source-level type and regression suite, so it stays unverified even when the fixture agrees; the decision function accepts independently verified evidence for replay, and a source change still needs the normal checks. Passing tests cannot prove equivalence for arbitrary JavaScript, and the report never applies a change.

Where the contract gives a countable bound, test it directly in a separate instrumented run: a validator that promises to stop after an issue limit can count visits to later elements on a synthetic input. Such a violation fails every time, on any machine; counts protect guarantees and do not predict elapsed time.

### Timing evidence

Minified bytes are reproducible with fixed inputs and tools; elapsed time varies with the machine, engine, load, and compilation. The decision is repeatable given the same samples and policy.

Baseline and candidate runs pair on the same host, alternating which runs first, with the input seed, warmup, slice or batch size, and number of pairs fixed beforehand: 30 independent pairs per scenario to start. The report gives median elapsed time, absolute delta, and relative change. Each pair yields `candidate time / baseline time - 1`, and a seeded paired bootstrap that resamples whole pairs, never calls or slices within one, gives a 95% interval for the median change. A baseline below timer resolution takes a larger batch, rerun on both sides.

A fixture declares its limits before the comparison. These starting values are proposed for review, to calibrate with same-build comparisons on each runner:

| Workload                                          | Proposed limit         | Reason                                                 |
| ------------------------------------------------- | ---------------------- | ------------------------------------------------------ |
| Frequent or latency-critical operation            | 2% more time per call  | Even a small cost repeats throughout the session.      |
| Occasional operation with a documented call count | 5% more time per call  | A bounded cost can be compared with a one-time saving. |
| Unknown frequency                                 | Use the frequent limit | A library rarely knows its busiest consumer.           |

The limit applies to each required scenario separately:

- An interval wholly above the limit rules the change out for that workload.
- An interval spanning the limit is inconclusive.
- A lower bound above zero is a demonstrated slowdown, even within budget.
- An upper bound at or below the limit shows only that the candidate fits the budget.
- If identical builds cannot reliably fit the budget, the runner is too noisy to decide.
- A stricter package latency or memory ceiling always wins.

Startup and first use are reported in milliseconds against their own fixture budgets. A missing startup budget permits a comparison but never a claim that a latency target was met; a workload with no startup or first-use budget gets its measurements reported and its latency claims withheld.

### How much smaller justifies slower code?

A percentage of bytes has no fixed exchange rate with a percentage of CPU time: the same validator might run once on a form or a million times in a worker. A measured slowdown within budget gets a break-even call count and human review.

In a declared scenario with one load, one first use, and `N` further calls, let `S` be the time saved through first use and `D` the extra time per further call, in milliseconds. With positive `D`, the saving is gone at `S / D` calls, using the lower endpoint of a paired 95% interval for `S` and the upper for `D`. With `S` at or below zero there is no saving to spend.

`S` is measured end-to-end time through first use when available, else startup plus first use. Break-even and margin claims are withheld unless all three phases have budgets and pass calibration. For a modeled network load, transfer saving is compressed bytes saved divided by effective bytes per millisecond, plus measured local startup and first-use savings, with the model, encoding, throughput, and cache assumptions labelled. Streaming can overlap transfer and compilation; transfer is never added a second time to an end-to-end measurement, and a cached case with zero transfer saving is always included.

For example, saving 2,000 compressed bytes at 1,000 bytes/ms saves about 2 ms on an uncached load. If a 5 µs operation grows to 5.1 µs, the extra 0.1 µs per call consumes that saving after 20,000 calls: at 1,000 calls the gain is 1.9 ms, at 100,000 the loss is 8 ms, and a cache hit removes the transfer benefit entirely.

As a proposed margin, a trade is worth review only when the one-time saving covers at least twice the projected recurring cost, `S >= 2 × N × D`, and every required scenario fits its limits. With no local startup change, that is at least `2 × N × D × throughput` compressed bytes saved: 200 bytes at 1,000 calls in the example. A required cached path that loses time is shown separately and withholds a general recommendation. Unknown call counts, missing profiles, or uncertain savings never justify a slowdown.

## Report and acceptance criteria

The report includes both build identifiers, fixture and toolchain hashes, runtime and machine details, policy, raw timing samples, units, uncertainty, and the reason for each conclusion. It stores synthetic fixture identifiers and aggregate results, never caller inputs or environment secrets, and keeps timing samples apart from reproducible size records. Replaying a saved report with the same policy yields the same conclusions. When several outcomes apply, rejection wins, then inconclusive, then review. An inconclusive reason still names every import the change grows, such as `Grows createStore.`, so a growth that would call for review never hides behind noisy timing, and the import whose gzip size grows most while its minified size does not, as sharing repeated text can cause. If no required fixture shrinks and no calibrated steady-state (`perCall`) speedup is shown, the report says no improvement.

- **Recommend** a smaller fixture, or a calibrated `perCall` speedup with no bundle growth, when all required checks pass, every workload fits its limits, and no time regression or growth of another required bundle is shown.
- **Review** a mixed result, such as a slower operation that meets the margin or a `perCall` speedup that grows a bundle or slows another phase, naming the consumers who gain and lose. A failed margin rules out recommending the trade for that workload.
- **Inconclusive** covers missing evidence, incompatible measurements, and noisy runs. A size-only result stays useful and carries no speed claim.
- **Reject** a broken guarantee or a confirmed breach of a required budget, whatever the bytes saved.

The first version is ready when it measures a combined validation fixture and reproduces decisions from saved examples covering a clear win, a slowdown, a noisy comparison, and a broken contract. An identical-build comparison never claims a size win. The same analysis works on a standalone ESM fixture with no CodenHub metadata. Ordinary comparisons leave the checkout clean, also when a build or fixture fails.
