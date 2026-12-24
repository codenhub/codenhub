import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BUILD_LOCK_VARIABLE, withBuildLock } from "./build-lock.ts";

let directory: string;
let file: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "hub-build-lock-"));
  file = join(directory, "codenhub", "build-lock.json");
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { force: true, recursive: true });
});

/** Runs a Node process that holds the lock for a while, logging when it starts and ends. */
function startHolder(name: string, log: string): Promise<{ stderr: string; code: number | null }> {
  const lock = pathToFileURL(join(import.meta.dirname, "build-lock.ts")).href;
  const source = [
    'import { appendFileSync } from "node:fs";',
    `const { withBuildLock } = await import(${JSON.stringify(lock)});`,
    // Every holder here is alive; reading the system's process list would take longer than the build.
    "const findProcess = async (pid) => ({ command: 'node', pid, ppid: 1, startedAt: 0 });",
    `await withBuildLock(${JSON.stringify(directory)}, async () => {`,
    `  appendFileSync(${JSON.stringify(log)}, "start ${name}\\n");`,
    // Give the waiting process time to start even when the workspace test pool
    // is busy, so this test always exercises contention.
    "  await new Promise((resolve) => setTimeout(resolve, 5_000));",
    `  appendFileSync(${JSON.stringify(log)}, "end ${name}\\n");`,
    `}, { command: "hub build ${name}", file: ${JSON.stringify(file)}, findProcess, pollMs: 50 });`,
  ].join("\n");
  const child = spawn(process.execPath, ["--input-type=module", "-e", source], {
    env: { ...process.env, [BUILD_LOCK_VARIABLE]: "" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, stderr })));
}

async function exitedProcessId(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((resolve) => child.on("close", resolve));
  return child.pid as number;
}

function writeLock(record: Record<string, unknown>): void {
  mkdirSync(join(directory, "codenhub"), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, command: "hub build", ...record }));
}

describe("withBuildLock", () => {
  it("lets one holder build at a time, and tells the one waiting what it waits for", async () => {
    const log = join(directory, "log.txt");
    const first = startHolder("a", log);
    // The holder is a fresh Node process loading TypeScript, which takes over waitFor's 1-second
    // default when the rest of the suite loads the machine.
    await vi.waitFor(() => expect(existsSync(log)).toBe(true), { timeout: 10_000 });
    const second = await startHolder("b", log);
    expect(await first).toMatchObject({ code: 0 });

    expect(second.code).toBe(0);
    expect(readFileSync(log, "utf8")).toBe("start a\nend a\nstart b\nend b\n");
    expect(second.stderr).toMatch(/Waiting for another build in this worktree to finish: pid \d+, `hub build a`/);
    expect(existsSync(file)).toBe(false);
  });

  it("takes over a lock whose holder exited", async () => {
    writeLock({ pid: await exitedProcessId(), startedAt: new Date().toISOString() });
    const notify = vi.fn();
    await expect(withBuildLock(directory, async () => "built", { env: {}, file, notify })).resolves.toBe("built");
    expect(notify).not.toHaveBeenCalled();
    expect(existsSync(file)).toBe(false);
  });

  it("takes over a lock whose process ID a later process took", async () => {
    writeLock({ pid: process.pid, startedAt: "2000-01-01T00:00:00.000Z" });
    const notify = vi.fn();
    const findProcess = async (pid: number) => ({ command: "node", pid, ppid: 1, startedAt: Date.now() - 1000 });
    await expect(withBuildLock(directory, async () => "built", { env: {}, file, findProcess, notify })).resolves.toBe(
      "built",
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it("lets a process the holder started build under the holder's lock, and leaves the lock to it", async () => {
    const startedAt = new Date().toISOString();
    writeLock({ pid: 4242, startedAt });
    const env = { [BUILD_LOCK_VARIABLE]: `4242@${startedAt}` };
    await expect(withBuildLock(directory, async () => "built", { env, file })).resolves.toBe("built");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ pid: 4242, startedAt });
  });

  it("passes its own lock to what it runs, and a nested call in the same process does not wait", async () => {
    const env: NodeJS.ProcessEnv = {};
    const seen = await withBuildLock(
      directory,
      async () => {
        const token = env[BUILD_LOCK_VARIABLE];
        await withBuildLock(directory, async () => undefined, { env, file, notify: () => expect.fail("waited") });
        return { stillHeld: existsSync(file), token };
      },
      { env, file },
    );
    expect(seen).toEqual({ stillHeld: true, token: expect.stringMatching(new RegExp(`^${process.pid}@`)) });
    expect(env[BUILD_LOCK_VARIABLE]).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });

  it("releases the lock when the build throws", async () => {
    const env: NodeJS.ProcessEnv = { [BUILD_LOCK_VARIABLE]: "earlier" };
    await expect(
      withBuildLock(
        directory,
        async () => {
          throw new Error("build failed");
        },
        { env, file },
      ),
    ).rejects.toThrow("build failed");
    expect(existsSync(file)).toBe(false);
    expect(env[BUILD_LOCK_VARIABLE]).toBe("earlier");
  });

  it("releases the lock when hub is interrupted, and exits as the signal would have", async () => {
    let exited: (code: number) => void = () => {};
    const exit = new Promise<number>((resolve) => {
      exited = resolve;
    });
    vi.spyOn(process, "exit").mockImplementation(((code: number) => exited(code)) as typeof process.exit);
    let finish: () => void = () => {};
    const building = withBuildLock(
      directory,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      { env: {}, file },
    );
    await vi.waitFor(() => expect(existsSync(file)).toBe(true));

    process.emit("SIGTERM", "SIGTERM");

    expect(await exit).toBe(128 + constants.signals.SIGTERM);
    expect(existsSync(file)).toBe(false);
    finish();
    await building;
  });

  it("builds without a lock outside a Git repository", async () => {
    await expect(withBuildLock(directory, async () => "built", { env: {} })).resolves.toBe("built");
  });
});
