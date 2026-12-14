import type { Fixture } from "./benchmark.ts";

interface Trial {
  fixtureUrl: string;
  moduleUrl: string;
  index: number;
  warmup: number;
  batch: number;
  batches: number;
  cachedImports: number;
}

// Playwright evaluates this function in the page. Keep it self-contained so both
// runtimes execute the same experiment, without importing Node's runner in a browser.
export async function measureTrial({ fixtureUrl, moduleUrl, index, warmup, batch, batches, cachedImports }: Trial) {
  const { fixtures } = (await import(fixtureUrl)) as { fixtures: Fixture[] };
  const fixture = fixtures[index];
  const start = performance.now();
  const module = await import(moduleUrl);
  const startup = performance.now() - start;
  const task = fixture.prepare(module);
  const first = performance.now();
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
  const cached = performance.now();
  for (let i = 0; i < cachedImports; i++) {
    // oxlint-disable-next-line no-await-in-loop -- time sequential hits on this context's module cache.
    if ((await import(moduleUrl)) !== module) {
      return null;
    }
  }
  const cachedImport = (performance.now() - cached) / cachedImports;
  return { sample: { startup, firstUse, perCall, throughFirstUse, cachedImport }, inspected };
}
