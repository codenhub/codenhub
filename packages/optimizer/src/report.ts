import { cpus } from "node:os";

import { analyze, compare, encoding, hash, search, type Consumer, type Entry } from "./analysis.ts";
import { analyzeApplication, type Application } from "./application.ts";
import { benchmark, type Fixture } from "./benchmark.ts";
import type { BrowserCase, measureBrowsers } from "./browser.ts";
import { policy } from "./policy.ts";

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

const sizes = (consumers: Consumer[]) => consumers.map((consumer) => consumer.size);

async function compareConsumers(
  entry: string,
  before: Consumer[],
  after: Consumer[],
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
    } else if (workloads.browser) {
      cases.push({ fixture, index, before: left.code, after: right.code });
    } else {
      // oxlint-disable-next-line no-await-in-loop -- concurrent trials would measure contention between fixtures.
      timings.push(await benchmark(fixture, workloads.file, index, left.code, right.code, deltas, timeoutMs));
    }
  }
  if (workloads && cases.length) {
    const { measureBrowsers } = await import("./browser.ts");
    timings.push(...(await measureBrowsers(workloads.file, cases, deltas, timeoutMs)));
  }
  const rejection = timings.find((timing) => timing.outcome === "reject");
  const incomplete = timings.find((timing) => timing.outcome === "inconclusive");
  const identical =
    before.length === after.length && after.every((consumer, i) => consumer.size.sha256 === before[i].size.sha256);
  const outcome = removed.length || rejection ? "reject" : identical && !incomplete ? "no improvement" : "inconclusive";
  const reason = removed.length
    ? "Removed runtime export."
    : (rejection?.reason ??
      incomplete?.reason ??
      (identical
        ? "Identical emitted bundles."
        : "Check the source change, types and contract suites before adopting."));
  return { changes, removed, outcome, reason, timings };
}

/** Analyze two ESM projects. Reports never contain bundle source, filesystem roots or fixture inputs. */
export async function optimize(baseline: Project, working: Project, workloads?: Workloads, timeoutMs?: number) {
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
    const [before, after] = await Promise.all([
      original ? analyze({ ...original, combinations: options.combinations }) : undefined,
      analyze(options),
    ]);
    const comparison = await compareConsumers(name, before?.consumers ?? [], after.consumers, workloads, timeoutMs);
    const candidates = [];
    for (const candidate of await search(options, after)) {
      const { file, declarations, path, consumers } = candidate;
      candidates.push({
        kind: candidate.kind,
        records: candidate.records,
        file,
        declarations,
        path,
        sizes: sizes(consumers),
        // oxlint-disable-next-line no-await-in-loop -- each comparison must have the runner to itself.
        ...(await compareConsumers(name, after.consumers, consumers, workloads, timeoutMs)),
      });
    }
    return {
      name,
      baseline: sizes(before?.consumers ?? []),
      working: sizes(after.consumers),
      missing: after.missing,
      ...comparison,
      candidates,
    };
  }
  const applications = [];
  for (const app of working.applications ?? []) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- check applications before starting expensive timing trials.
      applications.push(await analyzeApplication(app, baseline, working));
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
