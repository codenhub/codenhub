import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isRecordedProcess,
  isServerStopping,
  readServerEntries,
  removeServerEntryOnInterrupt,
  SERVER_ENTRY_VERSION,
  setServerStopping,
  writeServerEntry,
  type ServerEntry,
} from "./registry.ts";

const entry: ServerEntry = {
  command: "pnpm run dev",
  package: "@codenhub/theme",
  pid: 100,
  script: "dev",
  startedAt: "2026-12-09T10:00:00.000Z",
  version: SERVER_ENTRY_VERSION,
  worktree: "/repo",
};

let directory: string;

beforeEach(() => {
  directory = join(mkdtempSync(join(tmpdir(), "hub-servers-")), "codenhub", "servers");
});

afterEach(() => {
  rmSync(join(directory, "..", ".."), { force: true, recursive: true });
});

describe("server registry", () => {
  it("reads back what it wrote, creating the folder", () => {
    const file = writeServerEntry(directory, entry);
    expect(readServerEntries(directory)).toEqual([{ entry, file }]);
  });

  it("skips and keeps an entry another version wrote or that does not parse", () => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "200.json"), JSON.stringify({ ...entry, pid: 200, version: 2 }));
    writeFileSync(join(directory, "300.json"), "{");
    expect(readServerEntries(directory)).toEqual([]);
    expect(existsSync(join(directory, "200.json"))).toBe(true);
    expect(existsSync(join(directory, "300.json"))).toBe(true);
  });

  it("marks a server as stopping, in the same version a reader without the field still reads", () => {
    const file = writeServerEntry(directory, entry);
    expect(isServerStopping(file)).toBe(false);

    setServerStopping(file, true);
    expect(isServerStopping(file)).toBe(true);
    expect(readServerEntries(directory)).toEqual([{ entry: { ...entry, stopping: true }, file }]);

    setServerStopping(file, false);
    expect(isServerStopping(file)).toBe(false);
  });

  it("reads a record that is gone or does not parse as not stopping", () => {
    expect(isServerStopping(join(directory, "missing.json"))).toBe(false);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "300.json"), "{");
    expect(isServerStopping(join(directory, "300.json"))).toBe(false);
  });

  it("reads nothing when no server was ever recorded", () => {
    expect(readServerEntries(directory)).toEqual([]);
  });
});

describe("removeServerEntryOnInterrupt", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function interrupt(platform: NodeJS.Platform) {
    const file = writeServerEntry(directory, entry);
    const steps: string[] = [];
    let exited: () => void = () => {};
    const hasExited = new Promise<void>((resolve) => {
      exited = resolve;
    });
    vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      steps.push(`exit ${code} with the entry ${existsSync(file) ? "kept" : "removed"}`);
      exited();
    }) as typeof process.exit);
    const stopWatching = removeServerEntryOnInterrupt(
      file,
      async () => {
        steps.push(`stop the server with the entry ${existsSync(file) ? "kept" : "removed"}`);
      },
      platform,
    );
    try {
      process.emit("SIGTERM", "SIGTERM");
      await hasExited;
    } finally {
      stopWatching();
    }
    return steps;
  }

  it("on posix, stops the server's process tree before removing its entry and exiting, so it does not outlive hub", async () => {
    expect(await interrupt("linux")).toEqual([
      "stop the server with the entry kept",
      `exit ${128 + constants.signals.SIGTERM} with the entry removed`,
    ]);
  });

  it("on Windows, leaves the server to the console event it receives itself", async () => {
    expect(await interrupt("win32")).toEqual([`exit ${128 + constants.signals.SIGTERM} with the entry removed`]);
  });
});

describe("isRecordedProcess", () => {
  const recordedAt = Date.parse(entry.startedAt);
  const running = (startedAt?: number) => ({
    command: "cmd.exe",
    pid: entry.pid,
    ppid: 1,
    ...(startedAt === undefined ? {} : { startedAt }),
  });

  it("takes a process started by the time the entry was written, within a clock tick", () => {
    expect(isRecordedProcess(entry, running(recordedAt - 60_000))).toBe(true);
    expect(isRecordedProcess(entry, running(recordedAt + 1000))).toBe(true);
  });

  it("refuses a later process, one whose start is unknown, and none at all", () => {
    expect(isRecordedProcess(entry, running(recordedAt + 1001))).toBe(false);
    expect(isRecordedProcess(entry, running(undefined))).toBe(false);
    expect(isRecordedProcess(entry, undefined)).toBe(false);
    expect(isRecordedProcess({ ...entry, startedAt: "not a date" }, running(recordedAt))).toBe(false);
  });
});
