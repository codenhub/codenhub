import type { Fixture } from "./benchmark.ts";

interface Trial {
  fixtureUrl: string;
  moduleUrl: string;
  index: number;
  warmup: number;
  batch: number;
  batches: number;
  cachedImports: number;
  /** Node only: a cumulative count of allocated heap bytes. Omit it where the runtime has none. */
  allocated?: () => number;
  allocationRounds?: number;
}

// Playwright evaluates this function in the page. Keep it self-contained so both
// runtimes execute the same experiment, without importing Node's runner in a browser.
export async function measureTrial({
  fixtureUrl,
  moduleUrl,
  index,
  warmup,
  batch,
  batches,
  cachedImports,
  allocated,
  allocationRounds = 0,
}: Trial) {
  const { fixtures } = (await import(fixtureUrl)) as { fixtures: Fixture[] };
  const fixture = fixtures[index];
  const start = performance.now();
  const module = await import(moduleUrl);
  const first = performance.now();
  const startup = first - start;
  const task = fixture.prepare(module);
  const initial = task.run();
  const finished = performance.now();
  const firstUse = finished - first;
  const throughFirstUse = finished - start;
  let inspected: string;
  try {
    inspected = JSON.stringify(task.inspect(initial));
  } catch {
    return null;
  }
  for (let i = 0; i < warmup; i++) {
    task.run();
  }
  // Keep every result until validation so construction work cannot be elided.
  const results = Array.from<unknown>({ length: batch });
  let elapsed = 0;
  try {
    for (let round = 0; round < batches; round++) {
      const steady = performance.now();
      for (let i = 0; i < batch; i++) {
        results[i] = task.run();
      }
      elapsed += performance.now() - steady;
      for (const value of results) {
        task.check(value);
      }
    }
  } catch {
    return null;
  }
  const perCall = elapsed / (batch * batches);
  let allocatedBytesPerCall: number | null = null;
  if (allocated && allocationRounds > 0) {
    // Count the same loop around a no-op, so reading the counter and storing
    // results cancel out. Checks run outside both windows.
    const none = () => undefined;
    const operation = () => task.run();
    const count = (operation: () => unknown) => {
      const start = allocated();
      for (let i = 0; i < batch; i++) {
        results[i] = operation();
      }
      return allocated() - start;
    };
    // Compilation and collection only ever add bytes to a window, so the
    // smallest window of each kind is the warmed state.
    let workload = Number.POSITIVE_INFINITY;
    let overhead = Number.POSITIVE_INFINITY;
    try {
      for (let round = 0; round < allocationRounds; round++) {
        workload = Math.min(workload, count(operation));
        for (const value of results) {
          task.check(value);
        }
        overhead = Math.min(overhead, count(none));
      }
    } catch {
      return null;
    }
    const bytes = (workload - overhead) / batch;
    allocatedBytesPerCall = Number.isFinite(bytes) ? Math.max(0, bytes) : null;
  }
  let cachedImport: number | undefined;
  if (cachedImports > 0) {
    const cached = performance.now();
    for (let i = 0; i < cachedImports; i++) {
      // oxlint-disable-next-line no-await-in-loop -- time sequential hits on this context's module cache.
      if ((await import(moduleUrl)) !== module) {
        return null;
      }
    }
    cachedImport = (performance.now() - cached) / cachedImports;
  }
  return { sample: { startup, firstUse, perCall, throughFirstUse, cachedImport }, inspected, allocatedBytesPerCall };
}
