import { cpus } from "node:os";
import { resolve } from "node:path";

import { analyze, compare, encoding, hash, search, type measureCode, type Consumer, type Entry } from "./analysis.ts";
import { analyzeApplication, type Application } from "./application.ts";
import { benchmark, type CalibrationEntry, type Fixture } from "./benchmark.ts";
import type { BrowserCase, measureBrowsers } from "./browser.ts";
import { policy } from "./policy.ts";
import { findUnusedCalls } from "./unused-calls.ts";

export interface Project {
  name?: string;
  applications?: Application[];
  entries: Record<string, Entry>;
}

export class ApplicationError extends Error {}

export interface Workloads {
  file: string;
  fixtures: Fixture[];
  browser?: boolean;
}

type NodeTiming = Awaited<ReturnType<typeof benchmark>>;
type BrowserTimings = Awaited<ReturnType<typeof measureBrowsers>>;

// Reuse only observations of the exact same fixture and emitted inputs within
// this entry. Missing measurements and failed trials get another attempt.
function observations() {
  const node = new Map<string, NodeTiming>();
  const calibration = new Map<string, CalibrationEntry>();
  const browsers = new Map<string, BrowserTimings>();
  return { node, calibration, browsers };
}

const sizes = (consumers: Consumer[]) => consumers.map((consumer) => consumer.size);
const importLabel = (names: string[]) => (names.length ? names.join(" + ") : "the whole entry");

/** Names the import that pays most for a change which only shrinks before compression, as repeated text does. */
function growsCompressed(before: Consumer[], after: Consumer[]): string | undefined {
  const previous = new Map(before.map(({ size }) => [JSON.stringify(size.names), size]));
  const growth = after.flatMap(({ size }) => {
    const base = previous.get(JSON.stringify(size.names));
    const bytes = base && size.minified <= base.minified ? size.gzip - base.gzip : 0;
    return bytes > 0 ? [{ label: importLabel(size.names), bytes }] : [];
  });
  if (!growth.length) {
    return undefined;
  }
  const { label, bytes } = growth.reduce((most, item) => (item.bytes > most.bytes ? item : most));
  return growth.length === 1
    ? `Grows gzip of ${label} (+${bytes} B).`
    : `Grows gzip of ${growth.length} imports, most ${label} (+${bytes} B).`;
}

/** What an app ships for each export it calls without using the result, largest first. */
async function measureUnusedCalls(entry: Entry, consumers: Consumer[]) {
  const singles = new Map(consumers.flatMap(({ size }) => (size.names.length === 1 ? [[size.names[0], size]] : [])));
  const names = await findUnusedCalls(entry.file, entry.peers ?? [], [...singles.keys()]);
  return names
    .map((name) => ({ name, minified: singles.get(name)!.minified, gzip: singles.get(name)!.gzip }))
    .sort((a, b) => b.minified - a.minified || (a.name < b.name ? -1 : 1));
}

async function compareConsumers(
  entry: string,
  before: Consumer[],
  after: Consumer[],
  cache: ReturnType<typeof observations>,
  workloads?: Workloads,
  timeoutMs?: number,
) {
  const { changes, removed } = compare(sizes(before), sizes(after));
  const timings: Array<
    | Awaited<ReturnType<typeof benchmark>>
    | Awaited<ReturnType<typeof measureBrowsers>>[number]
    | { id: string; outcome: string; reason: string; result?: undefined }
  > = [];
  const cases: BrowserCase[] = [];
  const suite: string[] = [];
  const timingPeers = new Set<string>();
  const deltas = changes.flatMap((change) => (change.delta === null ? [] : [change.delta]));
  for (const [index, fixture] of (workloads?.fixtures ?? []).entries()) {
    if (!workloads || fixture.entry !== entry) {
      continue;
    }
    const matches = (consumer: Consumer) => JSON.stringify(consumer.size.names) === JSON.stringify(fixture.names);
    const left = before.find(matches);
    const right = after.find(matches);
    if (!left || !right) {
      timings.push({ id: fixture.id, outcome: "inconclusive", reason: "Missing fixture import." });
      continue;
    }
    let original = left.code;
    let alternative = right.code;
    if (left.timing || right.timing) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- never overlap a peer build with a trial.
        [original, alternative] = await Promise.all([
          left.timing?.bundle() ?? original,
          right.timing?.bundle() ?? alternative,
        ]);
      } catch {
        timings.push({
          id: fixture.id,
          outcome: "inconclusive",
          reason: "Could not bundle installed peers for timing.",
        });
        continue;
      }
      for (const peer of [...(left.timing?.peers ?? []), ...(right.timing?.peers ?? [])]) {
        timingPeers.add(peer);
      }
    }
    const key = [index, hash(original), hash(alternative)].join(":");
    if (workloads.browser) {
      suite.push(key);
      cases.push({ fixture, index, before: original, after: alternative });
    } else {
      const previous = cache.node.get(key);
      if (previous) {
        timings.push({ ...previous, deltas });
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- concurrent trials would measure contention between fixtures.
      const timing = await benchmark(
        fixture,
        workloads.file,
        index,
        original,
        alternative,
        deltas,
        timeoutMs,
        cache.calibration,
      );
      if (timing.diagnostics && timing.outcome !== "reject") {
        cache.node.set(key, timing);
      }
      timings.push(timing);
    }
  }
  if (workloads && cases.length) {
    const { measureBrowsers } = await import("./browser.ts");
    const key = suite.join(",");
    const previous = cache.browsers.get(key);
    if (previous) {
      timings.push(...previous.map((timing) => ({ ...timing, deltas })));
    } else {
      const results = await measureBrowsers(workloads.file, cases, deltas, timeoutMs);
      if (
        results.every(
          (timing) =>
            timing.observed && timing.outcome !== "reject" && (timing.outcome === "no improvement" || timing.measured),
        )
      ) {
        cache.browsers.set(key, results);
      }
      timings.push(...results);
    }
  }
  const rejection = timings.find((timing) => timing.outcome === "reject");
  const incomplete = timings.find((timing) => timing.outcome === "inconclusive");
  const identical =
    before.length === after.length && after.every((consumer, i) => consumer.size.sha256 === before[i].size.sha256);
  const outcome = removed.length || rejection ? "reject" : identical && !incomplete ? "no improvement" : "inconclusive";
  // Inconclusive evidence outranks review, so a grown import would otherwise go unmentioned.
  const grown = changes.flatMap(({ names, delta }) => (delta !== null && delta > 0 ? [importLabel(names)] : []));
  const heavier = growsCompressed(before, after);
  const reason = removed.length
    ? "Removed runtime export."
    : (rejection?.reason ??
      `${
        incomplete?.reason ??
        (identical
          ? "Identical emitted bundles."
          : "Check the source change, types and contract suites before adopting.")
      }${grown.length ? ` Grows ${grown.join(", ")}.` : ""}${heavier ? ` ${heavier}` : ""}`);
  return { changes, removed, outcome, reason, timings, timingPeers: [...timingPeers].sort() };
}

function sameEntry(left: Entry, right: Entry): boolean {
  return (
    resolve(left.file) === resolve(right.file) &&
    resolve(left.root) === resolve(right.root) &&
    Boolean(left.sideEffectFree) === Boolean(right.sideEffectFree) &&
    JSON.stringify(left.peers ?? []) === JSON.stringify(right.peers ?? [])
  );
}

/** Analyze two ESM projects. Reports never contain bundle source, filesystem roots or fixture inputs. */
export async function optimize(baseline: Project, working: Project, workloads?: Workloads, timeoutMs?: number) {
  // A single run uses fixed encoders. Source attribution still uses each chunk's own map.
  const encoded = new Map<string, ReturnType<typeof measureCode>>();
  async function measureEntry(name: string) {
    const current = working.entries[name];
    const original = baseline.entries[name];
    const combinations =
      workloads?.fixtures.filter((f) => f.entry === name && f.names.length > 1).map((f) => f.names) ?? [];
    const options = {
      ...current,
      packageName: working.name,
      combinations: [...(current.combinations ?? []), ...combinations],
    };
    const bundleOptions = { stripAnnotations: true };
    const single =
      original && sameEntry(original, options) ? await analyze(options, encoded, bundleOptions) : undefined;
    const [before, after] = single
      ? [single, single]
      : await Promise.all([
          original ? analyze({ ...original, combinations: options.combinations }, encoded, bundleOptions) : undefined,
          analyze(options, encoded, bundleOptions),
        ]);
    const cache = observations();
    const comparison = await compareConsumers(
      name,
      before?.consumers ?? [],
      after.consumers,
      cache,
      workloads,
      timeoutMs,
    );
    const oversized = (after.consumers[0]?.size.minified ?? 0) > encoding.largeBundleBytes;
    const searchSkipped = oversized
      ? `Entry exceeds ${encoding.largeBundleBytes} B minified; search skipped and Brotli used quality ${encoding.largeBrotliQuality}.`
      : undefined;
    const [found, unusedCalls] = oversized
      ? [[], []]
      : await Promise.all([search(options, after, encoded), measureUnusedCalls(options, after.consumers)]);
    const candidates = [];
    for (const candidate of found) {
      const { file, declarations, path, consumers } = candidate;
      candidates.push({
        kind: candidate.kind,
        parts: candidate.parts,
        records: candidate.records,
        file,
        declarations,
        path,
        sizes: sizes(consumers),
        // oxlint-disable-next-line no-await-in-loop -- each comparison must have the runner to itself.
        ...(await compareConsumers(name, after.consumers, consumers, cache, workloads, timeoutMs)),
      });
    }
    return {
      name,
      baseline: sizes(before?.consumers ?? []),
      working: sizes(after.consumers),
      missing: after.missing,
      ...(searchSkipped ? { searchSkipped } : {}),
      unusedCalls,
      ...comparison,
      candidates,
    };
  }
  const applications = [];
  for (const app of working.applications ?? []) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- check applications before starting expensive timing trials.
      applications.push(await analyzeApplication(app, baseline, working, encoded));
    } catch (cause) {
      throw new ApplicationError(
        "Could not bundle the application. Check its ESM entry and imports against both builds.",
        { cause },
      );
    }
  }
  const entries = [];
  for (const name of Object.keys(working.entries).sort()) {
    // oxlint-disable-next-line no-await-in-loop -- timings must not overlap another entry build.
    entries.push(await measureEntry(name));
  }
  const removed = Object.keys(baseline.entries)
    .filter((name) => !Object.hasOwn(working.entries, name))
    .sort();
  const tools = { ...encoding, node: process.version, v8: process.versions.v8 };
  const measured = entries;
  const buildHash = (side: "baseline" | "working") =>
    hash(JSON.stringify(measured.map((entry) => [entry.name, entry[side].map((size) => [size.names, size.sha256])])));
  return {
    version: 1,
    tools,
    toolchainHash: hash(JSON.stringify(tools)),
    policy,
    machine: { platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model },
    cache: workloads?.browser
      ? "fresh browser process per suite, new context per fixture, local Blob modules"
      : "fresh Node process, compile cache disabled, local files",
    baselineHash: buildHash("baseline"),
    workingHash: buildHash("working"),
    removed,
    entries,
    applications,
  };
}
