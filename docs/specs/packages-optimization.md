---
status: DRAFT
last_updated: 2026-12-14
scope: How CodenHub finds smaller JavaScript bundles and checks what a change costs callers at startup and on every use.
---

# Package optimization

A maintainer runs `pnpm hub optimize error` to find out which imports bring in unnecessary code. After making a change, they run it again to compare the working tree with the branch's merge base with `main`. The report answers three questions. Which consumers save bytes? What work disappears or moves to each call? Is the evidence strong enough to recommend the change?

This is a proposal for a private workspace package and a command. It leaves the [release size checks](packages-bundle-size.md), package APIs and publish requirements unchanged.

## First use case

In `@codenhub/error` 0.5.0, importing `supabaseErrorNames` alone costs 14,491 minified bytes. The whole Supabase entry costs 14,550. The [preset](../../packages/error/src/registries/supabase.ts) builds a registry at module evaluation and adds both maps. A consumer who needs only the names pays for the codes and registry too.

The report should point to that initialization and suggest isolating the maps behind the same public exports. A comparison then measures the names, codes and complete registry separately. A smaller names import is useful even if the full registry stays the same size. If the full registry gets slower, the report shows who pays for the change.

## Ownership and boundaries

- **The private package** accepts built ESM entries, dependency and external rules, consumer fixtures and a comparison policy. It measures bundles, identifies retained code, runs trusted benchmarks and returns a versioned report. It can analyze two directories outside a Git checkout. It has no dependency on `hub`, workspace discovery, release tags or the CodenHub manifest format.
- **`hub`** resolves existing package selectors, prepares isolated builds of the two revisions, supplies CodenHub's bundler settings and renders the report as text or JSON. Both measurements use the same analysis toolchain. The adapter reuses the release measurement implementation through a shared interface. Matching a release fixture byte for byte tests that the two paths agree.
- **The package under test** owns realistic imports, inputs, expected results, supported environments and performance budgets. The same fixtures run against both builds. A missing export or a fixture that no longer runs is visible in the result.

The first implementation analyzes trusted code locally. It writes build products and reports outside the source trees, cleans temporary builds on failure and leaves the user's edits and release records alone. Builds and benchmark functions execute code with the runner's permissions. A pull request from an untrusted source cannot opt itself into execution with repository credentials.

Publishing the package is a separate decision after an external project can use it without CodenHub. Automatic rewrites, arbitrary program search, runtime unpacking, a public CLI and a timing gate in CI are outside the first version.

## What gets measured

### Consumer bundles

Measure built output with the [bundle size spec](packages-bundle-size.md) settings. Keep the whole entry, each runtime export and selected combinations. For each, report minified UTF-8 bytes, output hash, gzip and Brotli bytes with encoder versions and settings, and the largest changes by file and declaration. Compute each delta from two fresh builds. A release's `size.json` can describe older code.

For a signup form, bundle `object`, `string`, `number` and `optional` together, then add `email`. The cost of adding `email` is the second bundle's size minus the first's. Adding standalone export sizes would count shared helpers repeatedly. Show negative deltas too. A change in minification can make a larger import set smaller.

The first diagnostic looks for a small export that retains unrelated top-level work. Show the import, the retained declarations, the dependency path and a suggested boundary to test. When the source map stops at `dist`, say so. A large retained share alone cannot tell whether the code is required. Only a measured alternative earns a savings figure.

### Startup and repeated work

Measure three phases separately on the same emitted fixture. Use a fresh process for each independent trial and exclude harness launch from the module timing.

1. **Startup** measures loading and evaluating a fresh module from local bytes. Record the cache state and include deferred work in a separate first-use measurement.
2. **First use** measures the first real operation, including any lazy initialization. Moving work from import to the first request must remain visible.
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

Prefer measured end-to-end time through first use. For a modeled network load, estimate transfer savings as compressed bytes saved divided by effective bytes per millisecond, then add measured local startup and first-use savings. Label the model, encoding, throughput and cache assumptions. Streaming can overlap transfer and compilation. Never add transfer a second time to an end-to-end measurement. Include a cached case with zero transfer savings.

For example, saving 2,000 compressed bytes at 1,000 bytes/ms saves an estimated 2 ms on an uncached load. If local startup and first use are unchanged and a 5 µs operation grows to 5.1 µs, the extra 0.1 µs per call consumes that saving after 20,000 calls. At 1,000 calls the estimated gain is 1.9 ms. At 100,000 calls the loss is 8 ms. A cache hit removes the entire transfer benefit.

As a proposed margin, flag a trade as worth review only when the one-time saving covers at least twice the projected recurring cost, `S >= 2 × N × D`, and every required scenario fits its own limits. With no local startup change, the minimum compressed bytes saved are twice the call count times the extra milliseconds per call times the throughput in bytes per millisecond. At 1,000 calls in the example, that requires at least 200 compressed bytes saved on the uncached path. If a required cached path loses time, the report shows that loss separately and withholds a general recommendation. Unknown call counts, missing profiles or uncertain savings cannot justify a slowdown.

## Report and acceptance criteria

The report includes both build identifiers, fixture and toolchain hashes, runtime and machine details, policy, raw timing samples, units, uncertainty and the reason for each conclusion. Store synthetic fixture identifiers and aggregate results without recording caller inputs or environment secrets. Keep timing samples separate from reproducible size records. Replaying a saved report with the same policy yields the same conclusions. When several outcomes apply, a rejection takes priority, followed by inconclusive evidence, then review. If no required fixture shrinks, report no size improvement.

- **Recommend** a smaller fixture when all required checks pass, every workload fits its limits and there is no demonstrated time regression or increase in another required bundle.
- **Review** a mixed result, including a slower operation that meets the margin. Identify the consumers who gain and lose. A failed margin rules out recommending the trade for that workload.
- **Inconclusive** covers missing evidence, incompatible measurements and noisy runs. A size-only result remains useful and carries no speed claim.
- **Reject** a broken guarantee or a confirmed breach of a required budget, regardless of the bytes saved.

The first version is ready when it can explain the ErrorKit import above, measure a combined validation fixture, and reproduce decisions from saved examples covering a clear win, a slowdown, a noisy comparison and a broken contract. An identical-build comparison must never claim a size win. The same analysis must work on a standalone ESM fixture with no CodenHub metadata. Ordinary comparisons leave the checkout clean, including when a build or fixture fails.
