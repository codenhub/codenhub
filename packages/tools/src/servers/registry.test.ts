import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readServerEntries, SERVER_ENTRY_VERSION, writeServerEntry, type ServerEntry } from "./registry.ts";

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
    writeServerEntry(directory, entry);
    expect(readServerEntries(directory, () => true)).toEqual([entry]);
  });

  it("removes the entry of a process that exited", () => {
    const file = writeServerEntry(directory, entry);
    expect(readServerEntries(directory, () => false)).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("skips and keeps an entry another version wrote or that does not parse", () => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "200.json"), JSON.stringify({ ...entry, pid: 200, version: 2 }));
    writeFileSync(join(directory, "300.json"), "{");
    expect(readServerEntries(directory, () => false)).toEqual([]);
    expect(existsSync(join(directory, "200.json"))).toBe(true);
    expect(existsSync(join(directory, "300.json"))).toBe(true);
  });

  it("reads nothing when no server was ever recorded", () => {
    expect(readServerEntries(directory, () => true)).toEqual([]);
  });
});
