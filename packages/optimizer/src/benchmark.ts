import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { hash } from "./analysis.ts";
import { diagnostics, type Memory, type Runtime } from "./diagnostics.ts";
import { batchesFor, decide, isSample, median, policy, type Budget, type Pair, type Sample } from "./policy.ts";

export interface Fixture {
  id: string;
  entry: string;
  names: string[];
  budget: Budget;
  prepare: (module: Record<string, unknown>) => {
    run: () => unknown;
    inspect: (result: unknown) => unknown;
    check: (result: unknown) => void;
  };
}

type Side = "before" | "after";
type Fresh = Omit<Sample, "perCall">;

const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
const soloRunner = fileURLToPath(new URL(`./trial.${extension}`, import.meta.url));
const pairedRunner = fileURLToPath(new URL(`./paired-trial.${extension}`, import.meta.url));

// Children run on this executable. Name no host, user or path.
function runtime(): Runtime {
  return {
    name: "node",
    version: process.version,
    engine: `v8 ${process.versions.v8}`,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model ?? null,
    cores: availableParallelism(),
  };
}

export interface CalibrationEntry {
  batches: number;
  calibration: Pair[];
  reference: string;
}

/** Execute trusted synthetic workloads only. Never include output, arguments or exceptions in a report. */
export async function benchmark(
  fixture: Fixture,
  path: string,
  index: number,
  before: string,
  after: string,
  deltas: number[],
  timeoutMs?: number,
  calibrationCache?: Map<string, CalibrationEntry>,
) {
  const directory = await mkdtemp(join(tmpdir(), "esm-"));
  try {
    const left = join(directory, "a.mjs");
    const right = join(directory, "b.mjs");
    await writeFile(left, before);
    await writeFile(right, after);
    const calibration: Pair[] = [];
    const comparison: Pair[] = [];
    const meta = {
      id: fixture.id,
      names: fixture.names,
      fixtureHash: hash(await readFile(path, "utf8")),
      budget: fixture.budget,
      calibration,
      comparison,
      diagnostics: undefined,
      deltas,
    };
    let reference: string | undefined;
    let batches = 1;
    function spawn(args: string[]) {
      return spawnSync(process.execPath, args, {
        cwd: directory,
        encoding: "utf8",
        timeout: timeoutMs,
        windowsHide: true,
        env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" },
      });
    }
    function trial(file: string, probe = false) {
      const args = [soloRunner, file, path, String(index), String(batches)];
      const child = spawn(probe ? ["--expose-gc", ...args] : args);
      if (child.status === 2 && file === right) {
        return { matches: false, memory: null };
      }
      if (child.status !== 0) {
        return;
      }
      try {
        const { sample, fingerprint, memory } = JSON.parse(child.stdout) as {
          sample: unknown;
          fingerprint: unknown;
          memory: Memory | null;
        };
        // Malformed output is a failed run, not a contract violation.
        if (!isSample(sample) || typeof fingerprint !== "string") {
          return;
        }
        reference ??= fingerprint;
        return { sample, memory: typeof memory === "object" ? memory : null, matches: reference === fingerprint };
      } catch {
        return;
      }
    }
    const steadyCalls: number[] = [];
    // Both builds in one process: a fresh start for the one loaded first, and the time per call of each.
    function pairedTrial(candidate: string, loadedFirst: Side) {
      const child = spawn([pairedRunner, left, candidate, path, String(index), loadedFirst]);
      if (child.status === 2 && candidate === right) {
        return { matches: false } as const;
      }
      if (child.status !== 0) {
        return;
      }
      try {
        const { fresh, perCall, calls, fingerprints } = JSON.parse(child.stdout) as {
          fresh: Fresh;
          perCall: Record<Side, number>;
          calls: number;
          fingerprints: Record<Side, string>;
        };
        if (!isSample({ ...fresh, perCall: perCall.before }) || !isSample({ ...fresh, perCall: perCall.after })) {
          return;
        }
        steadyCalls.push(calls);
        const matches = fingerprints.before === reference && fingerprints.after === reference;
        return matches ? ({ matches, fresh, perCall } as const) : ({ matches } as const);
      } catch {
        return;
      }
    }
    function freshStart(candidate: string, side: Side) {
      const child = spawn([pairedRunner, left, candidate, path, String(index), side, "fresh"]);
      try {
        const { fresh } = JSON.parse(child.stdout) as { fresh: Fresh };
        return isSample({ ...fresh, perCall: 0 }) ? fresh : undefined;
      } catch {
        return;
      }
    }
    // Check the fixture even when identical bytes make a timing comparison redundant.
    if (before === after) {
      const pilot = trial(left);
      if (!pilot?.sample) {
        return { ...meta, outcome: "inconclusive", reason: "Baseline fixture did not run or validate." };
      }
      const probe = trial(left, true);
      return {
        ...meta,
        diagnostics: diagnostics(
          1,
          [pilot.sample],
          [],
          { before: probe?.matches ? probe.memory : null, after: null },
          runtime(),
          { before: probe?.matches ? (probe.sample?.cachedImport ?? null) : null, after: null },
        ),
        outcome: "no improvement",
        reason: "Identical bytes. Fixture passed, paired timing skipped.",
      };
    }
    const calKey = `${index}:${hash(before)}`;
    const cachedCal = calibrationCache?.get(calKey);
    if (cachedCal) {
      batches = cachedCal.batches;
      reference = cachedCal.reference;
      calibration.push(...cachedCal.calibration);
    } else {
      const pilot = trial(left);
      if (!pilot?.sample) {
        return { ...meta, outcome: "inconclusive", reason: "Baseline fixture did not run or validate." };
      }
      batches = batchesFor(pilot.sample.perCall);
    }
    for (const pairs of cachedCal ? [comparison] : [calibration, comparison]) {
      const candidate = pairs === calibration ? left : right;
      for (let i = 0; i < policy.pairs; i++) {
        const [first, second]: Side[] = i % 2 ? ["after", "before"] : ["before", "after"];
        const paired = pairedTrial(candidate, first);
        if (paired && !paired.matches) {
          return { ...meta, contract: "failed", ...decide({ ...meta, contract: "failed" }) };
        }
        const other = paired && freshStart(candidate, second);
        if (!other) {
          const reason = "Fixture did not run or validate with both builds in one process.";
          return { ...meta, outcome: "inconclusive", reason };
        }
        const [original, changed] = first === "before" ? [paired.fresh, other] : [other, paired.fresh];
        pairs.push({
          baseline: { ...original, perCall: paired.perCall.before },
          candidate: { ...changed, perCall: paired.perCall.after },
        });
      }
      if (pairs === calibration && reference !== undefined) {
        calibrationCache?.set(calKey, { batches, calibration: [...calibration], reference });
      }
    }
    // A generated ESM split has no source-level type or regression suite of its own.
    const contract = "unverified" as const;
    const original = trial(left, true);
    const alternative = trial(right, true);
    const memory = {
      before: original?.matches ? original.memory : null,
      after: alternative?.matches ? alternative.memory : null,
    };
    const cachedImport = {
      before: original?.matches ? (original.sample?.cachedImport ?? null) : null,
      after: alternative?.matches ? (alternative.sample?.cachedImport ?? null) : null,
    };
    return {
      ...meta,
      contract,
      diagnostics: {
        ...diagnostics(batches, [], comparison, memory, runtime(), cachedImport),
        calls: median(steadyCalls),
      },
      ...decide({ ...meta, contract }),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
