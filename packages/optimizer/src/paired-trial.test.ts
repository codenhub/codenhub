import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, expect, it } from "vitest";

const runner = fileURLToPath(new URL("./paired-trial.ts", import.meta.url));
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "paired-trial-"));
  await writeFile(
    join(root, "workload.mjs"),
    `const mine = new Set();
    const all = (globalThis.builds ??= new Set());
    export const fixtures = [{
      prepare({ work, expected }) {
        mine.add(work);
        all.add(work);
        return {
          run: () => work(),
          inspect: (result) => result,
          check: (result) => {
            if (result !== expected || mine.size !== 1 || all.size !== 2) throw new Error("private fixture details");
          },
        };
      },
    }];`,
  );
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function run(before: string, after?: string, loadedFirst = "before", scope = "") {
  const left = join(root, "a.mjs");
  await writeFile(left, before);
  const right = after === undefined ? left : join(root, "b.mjs");
  await writeFile(right, after ?? before);
  const args = [runner, left, right, join(root, "workload.mjs"), "0", loadedFirst, scope];
  return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
}

// Plain arithmetic: V8 leaves a loop over `globalThis.Math` at a tenth of its speed in some processes and not in others.
const work = (turns: number) =>
  `export const expected = ${((turns * (turns - 1)) / 2) % 65536}; export const work = () => { let n = 0; for (let i = 0; i < ${turns}; i++) n = (n + i) & 65535; return n; };`;

it.each(["before", "after"])("tells the slower build apart when %s loads first", async (loadedFirst) => {
  const { status, stdout } = await run(work(400), work(1200), loadedFirst);
  expect(status).toBe(0);
  const { perCall } = JSON.parse(stdout);
  expect(perCall.after / perCall.before).toBeGreaterThan(1.8);
});

it.each([
  ["before", "after"],
  ["after", "before"],
])("reports the startup and first use of %s when it loads first, not of %s", async (loadedFirst, other) => {
  const slow = "const end = performance.now() + 60; while (performance.now() < end);";
  const builds = { before: work(10), after: work(10), [other]: slow + work(10) };
  const both = JSON.parse((await run(builds.before, builds.after, loadedFirst)).stdout);
  const alone = JSON.parse((await run(builds.before, builds.after, loadedFirst, "fresh")).stdout);
  expect(Object.keys(alone)).toEqual(["fresh"]);
  for (const { fresh } of [both, alone]) {
    expect(fresh.startup).toBeGreaterThan(0);
    expect(fresh.startup).toBeLessThan(60);
    expect(fresh.throughFirstUse).toBeCloseTo(fresh.startup + fresh.firstUse, 6);
  }
});

it("gives each side its own copy of the build and the workload, even when both sides are one file", async () => {
  // The workload's check fails when a side shares either with the other.
  const { status, stdout } = await run(work(10));
  expect(status).toBe(0);
  const { calls, fingerprints } = JSON.parse(stdout);
  expect(calls).toBeGreaterThan(0);
  expect(fingerprints.before).toBe(fingerprints.after);
});

it("tells a build that breaks the contract from a workload that never ran, without printing why", async () => {
  const broken = await run(work(10), work(10).replace("return n;", "return calls++ < 50 ? n : -1;") + "let calls = 0;");
  expect(broken.status).toBe(2);
  const missing = await run("throw new Error();", work(10));
  expect(missing.status).toBe(1);
  expect(broken.stdout + broken.stderr).not.toContain("private fixture details");
});
