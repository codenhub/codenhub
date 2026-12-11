import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  isRecordedProcess,
  readServerEntries,
  SERVER_ENTRY_VERSION,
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

  it("reads nothing when no server was ever recorded", () => {
    expect(readServerEntries(directory)).toEqual([]);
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
