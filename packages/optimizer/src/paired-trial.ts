import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

import type { Fixture } from "./benchmark.ts";
import { median, policy } from "./policy.ts";

// Time one operation of two builds in one process, in short slices that take turns. Whatever slows the machine for a
// moment slows both, and the process's own luck, such as where the engine puts its code, no longer sits on one side.
// Only the build loaded first gets a fresh start, so its startup and first use are the ones reported. The other one's
// come from a second process that loads it first and, given `fresh`, stops there.
const [left, right, fixturePath, index, loadedFirst, scope] = process.argv.slice(2);
const files = { before: left, after: right };
type Side = keyof typeof files;
const order: Side[] = loadedFirst === "after" ? ["after", "before"] : ["before", "after"];

interface Task {
  run: () => unknown;
  check: (result: unknown) => void;
}

async function prepare(side: Side) {
  // The query makes each side evaluate its own copy of the build and the workload, even when both name one file, as
  // calibration does. A shared copy would share what the engine learns from one side with the other.
  const load = (file: string) => import(`${pathToFileURL(file).href}?side=${side}`);
  const { fixtures } = (await load(fixturePath)) as { fixtures: Fixture[] };
  const start = performance.now();
  const module = await load(files[side]);
  const loaded = performance.now();
  const task = fixtures[Number(index)].prepare(module);
  const result = task.run();
  const finished = performance.now();
  const fresh = { startup: loaded - start, firstUse: finished - loaded, throughFirstUse: finished - start };
  return { task, result, fresh };
}

const results = Array.from<unknown>({ length: policy.slice.maxCalls });

// Milliseconds per call. Every result is kept and checked, so the engine cannot discard the work.
function time(task: Task, calls: number): number {
  const start = performance.now();
  for (let i = 0; i < calls; i++) {
    results[i] = task.run();
  }
  const elapsed = performance.now() - start;
  for (let i = 0; i < calls; i++) {
    task.check(results[i]);
  }
  return elapsed / calls;
}

const callsFor = (ms: number, perCall: number) =>
  Math.max(policy.slice.minCalls, Math.min(policy.slice.maxCalls, Math.round(ms / perCall)));

async function run() {
  const first = await prepare(order[0]);
  if (scope === "fresh") {
    return { fresh: first.fresh };
  }
  const second = await prepare(order[1]);
  const sides = order[0] === "before" ? { before: first, after: second } : { before: second, after: first };
  // Widened, or TypeScript takes the assignments inside the functions below for absent and narrows it.
  let current = "before" as Side;
  function slice(side: Side, calls: number) {
    current = side;
    return time(sides[side].task, calls);
  }
  function fingerprint(side: Side) {
    current = side;
    const { task, result } = sides[side];
    return createHash("sha256")
      .update(JSON.stringify(task.inspect(result)))
      .digest("hex");
  }
  try {
    const fingerprints = { before: fingerprint("before"), after: fingerprint("after") };
    // The first calls are slow, so size the warmup by what has run, never from their cost.
    let perCall = 0;
    let calls: number = policy.slice.minCalls;
    let warmed = 0;
    let spent = 0;
    while (warmed < policy.slice.warmupCalls && spent < policy.slice.warmupMs) {
      for (const side of order) {
        perCall = slice(side, calls);
      }
      warmed += calls;
      spent += perCall * calls;
      calls = callsFor(policy.slice.warmupSliceMs, perCall);
    }
    calls = callsFor(policy.slice.ms, slice("before", calls));
    const times: Record<Side, number[]> = { before: [], after: [] };
    for (let round = 0; round < policy.slice.rounds; round++) {
      for (const side of round % 2 ? order.toReversed() : order) {
        times[side].push(slice(side, calls));
      }
    }
    return {
      fresh: first.fresh,
      perCall: { before: median(times.before), after: median(times.after) },
      calls: calls * policy.slice.rounds,
      fingerprints,
    };
  } catch {
    // Exit like ./trial.ts, and never repeat an error that may quote the workload's input.
    process.exit(current === "after" ? 2 : 1);
  }
}

process.stdout.write(JSON.stringify(await run()));
