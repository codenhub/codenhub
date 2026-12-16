import { readFile } from "node:fs/promises";

import type { Browser, BrowserType } from "@playwright/test";

import { hash } from "./analysis.ts";
import type { Fixture } from "./benchmark.ts";
import { diagnostics, type Memory } from "./diagnostics.ts";
import { measureTrial } from "./measure-trial.ts";
import { batchesFor, decide, median, policy, type Pair, type Sample } from "./policy.ts";

export interface BrowserCase {
  fixture: Fixture;
  index: number;
  before: string;
  after: string;
}

type Observation = { sample: Sample; fingerprint: string; memory?: Memory } | "failed" | "unavailable";

export async function observe(
  browser: Browser,
  source: string,
  index: number,
  code: string,
  batches: number,
  probe: boolean,
): Promise<Observation> {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    // WebKit routes local blob imports too. Permit those and block network access.
    await page.route("**/*", (route) => (route.request().url().startsWith("blob:") ? route.continue() : route.abort()));
    // Create local URLs outside the clock. The import still parses and evaluates the emitted bytes.
    const urls = await page.evaluate(
      ({ source, code }) => {
        const url = (text: string) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
        return { moduleUrl: url(code), fixtureUrl: url(source) };
      },
      { source, code },
    );
    const session = probe ? await page.context().newCDPSession(page) : undefined;
    async function retainedHeap() {
      if (!session) {
        return;
      }
      await session.send("HeapProfiler.collectGarbage");
      return (await session.send("Runtime.getHeapUsage")).usedSize;
    }
    if (probe) {
      await page.evaluate(async (url) => {
        await import(url);
      }, urls.fixtureUrl);
    }
    const start = await retainedHeap();
    const result = await page.evaluate(measureTrial, {
      ...urls,
      index,
      warmup: policy.warmup,
      batch: policy.batch,
      batches,
      cachedImports: policy.cachedImports,
    });
    const end = await retainedHeap();
    const memory =
      start === undefined || end === undefined ? undefined : { peakRssBytes: null, retainedHeapBytes: end - start };
    return result ? { sample: result.sample, fingerprint: hash(result.inspected), memory } : "failed";
  } catch {
    // A peer import, unsupported API or a failed load is not evidence of equivalence.
    return "unavailable";
  } finally {
    // Firefox can fail to remove the page's context after a finished measurement. Closing the
    // browser at the end of the trial still releases it.
    await page.close().catch(() => {});
  }
}

// A trial is one launch of the complete suite. Each import gets its own context and module cache.
async function trial(
  engine: BrowserType,
  source: string,
  cases: BrowserCase[],
  side: "before" | "after",
  batches: number[],
  probe: boolean,
  timeoutMs?: number,
) {
  const browser = await engine.launch({ timeout: timeoutMs ?? 0 });
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(async () => {
          try {
            await browser.close();
          } catch {
            // Ignore close failures when the browser already exited.
          }
        }, timeoutMs);
  try {
    const results: Observation[] = [];
    for (const [i, item] of cases.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- overlapping page execution would contaminate timings.
      results.push(await observe(browser, source, item.index, item[side], batches[i], probe));
    }
    return { version: browser.version(), results };
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

interface Recordings {
  baseline: Sample[];
  calibration: Pair[];
  comparison: Pair[];
  fingerprint?: string;
  failure?: "failed" | "unavailable";
}

function capture(record: Recordings, observation: Observation, isCandidate: boolean) {
  if (typeof observation === "string") {
    record.failure = observation === "failed" && isCandidate ? "failed" : "unavailable";
    return;
  }
  record.fingerprint ??= observation.fingerprint;
  if (record.fingerprint !== observation.fingerprint) {
    record.failure = isCandidate ? "failed" : "unavailable";
    return;
  }
  return observation.sample;
}

function medians(samples: Sample[]) {
  const value = (key: "startup" | "firstUse" | "perCall") => median(samples.map((sample) => sample[key])) || null;
  return { startup: value("startup"), firstUse: value("firstUse"), perCall: value("perCall") };
}

/** Schedule one engine's suite. A launch always covers every fixture in declaration order. */
export async function measureEngine(
  engine: string,
  source: string,
  cases: BrowserCase[],
  deltas: number[],
  launch: (
    side: "before" | "after",
    batches: number[],
    probe: boolean,
  ) => Promise<{ version: string; results: Observation[] }>,
) {
  const recordings: Recordings[] = cases.map(() => ({ baseline: [], calibration: [], comparison: [] }));
  const changed = cases.some((item) => item.before !== item.after);
  const batches = cases.map(() => 1);
  let version = "";
  async function run(side: "before" | "after") {
    const outcome = await launch(side, [...batches], false);
    version = outcome.version;
    return outcome.results;
  }
  const pilot = await run("before");
  for (const [i, observation] of pilot.entries()) {
    const sample = capture(recordings[i], observation, false);
    if (sample) {
      batches[i] = batchesFor(sample.perCall);
    }
  }
  async function round(i: number) {
    const comparing = i >= policy.pairs;
    const reverse = comparing && i % 2 === 1;
    const first = await run(reverse ? "after" : "before");
    const second = changed ? await run(comparing && !reverse ? "after" : "before") : undefined;
    for (const [index, record] of recordings.entries()) {
      if (record.failure) {
        continue;
      }
      const baseline = capture(record, reverse ? second![index] : first[index], false);
      if (!baseline) {
        continue;
      }
      if (!comparing) {
        record.baseline.push(baseline);
      }
      if (!second) {
        continue;
      }
      const candidate = capture(record, reverse ? first[index] : second[index], comparing);
      if (candidate) {
        const pairs = comparing ? record.comparison : record.calibration;
        pairs.push({ baseline, candidate });
      }
    }
  }
  for (let i = 0; i < policy.pairs * (changed ? 2 : 1); i++) {
    // oxlint-disable-next-line no-await-in-loop -- launch exactly one browser at a time, in paired order.
    await round(i);
    if (recordings.every((record) => record.failure)) {
      break;
    }
  }
  const probe = async (side: "before" | "after") => {
    if (engine !== "chromium") {
      return [];
    }
    const { results } = await launch(side, batches, true);
    return results.map((value, i) =>
      typeof value === "object" && value.fingerprint === recordings[i].fingerprint ? (value.memory ?? null) : null,
    );
  };
  const original = await probe("before");
  const alternative = changed ? await probe("after") : [];
  return cases.map(({ fixture, before, after }, index) => {
    const { baseline, calibration, comparison, failure } = recordings[index];
    const meta = {
      id: fixture.id,
      names: fixture.names,
      engine,
      version,
      fixtureHash: hash(source),
      budget: fixture.budget,
      deltas,
      baseline,
      calibration,
      comparison,
      diagnostics: diagnostics(batches[index], baseline, comparison, {
        before: original[index] ?? null,
        after: alternative[index] ?? null,
      }),
      observed: baseline.length === policy.pairs ? medians(baseline) : undefined,
      measured:
        comparison.length === policy.pairs
          ? {
              before: medians(comparison.map((pair) => pair.baseline)),
              after: medians(comparison.map((pair) => pair.candidate)),
            }
          : undefined,
    };
    if (failure === "unavailable") {
      return { ...meta, outcome: "inconclusive", reason: "Browser fixture or import unavailable." };
    }
    if (!failure && before === after) {
      return { ...meta, outcome: "no improvement", reason: "Identical bytes. Browser baseline only." };
    }
    const contract = failure ? ("failed" as const) : ("unverified" as const);
    return { ...meta, contract, ...decide({ ...meta, contract }) };
  });
}

/** Run each engine independently. Never pool measurements across engines. */
export async function measureBrowsers(file: string, cases: BrowserCase[], deltas: number[], timeoutMs?: number) {
  const { chromium, firefox, webkit } = await import("@playwright/test");
  const source = await readFile(file, "utf8");
  const results = [];
  for (const engine of [chromium, firefox, webkit]) {
    // oxlint-disable-next-line no-await-in-loop -- give each engine exclusive access to the runner.
    const timings = await measureEngine(engine.name(), source, cases, deltas, (side, batches, probe) =>
      trial(engine, source, cases, side, batches, probe, timeoutMs),
    );
    results.push(...timings);
  }
  return results;
}
