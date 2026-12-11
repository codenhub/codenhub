import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

interface HubRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs `hub` as a person would, from the repository root, through its entry point. */
async function runHub(args: readonly string[]): Promise<HubRun> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" }, (error, stdout, stderr) => {
      resolve({ exitCode: error === null ? 0 : Number(error.code), stderr, stdout });
    });
  });
}

function readEvents(stdout: string): Record<string, unknown>[] {
  return stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("hub --events", () => {
  it("ends a run that passed with the end event", async () => {
    const run = await runHub(["status:npm", "tools", "--events"]);
    const events = readEvents(run.stdout);
    expect(run.exitCode).toBe(0);
    expect(events.at(-1)).toEqual({ command: "status:npm", event: "end", outcome: "passed", schemaVersion: 1 });
    expect(events.filter(({ event }) => event === "end")).toHaveLength(1);
  });

  it("reports a command line it cannot read as an error, then ends", async () => {
    const run = await runHub(["build", "--timeout=abc", "--events"]);
    const events = readEvents(run.stdout);
    expect(run.exitCode).toBe(1);
    expect(events).toEqual([
      expect.objectContaining({ event: "log", level: "error", text: expect.stringContaining("--timeout") }),
      { command: "", event: "end", outcome: "failed", schemaVersion: 1 },
    ]);
  });

  it("reports a selection that fails as an error, then ends", async () => {
    const run = await runHub(["build", "nosuchpkg", "--events"]);
    const events = readEvents(run.stdout);
    expect(run.exitCode).toBe(1);
    expect(events.at(-2)).toMatchObject({ event: "log", level: "error", text: expect.stringContaining("nosuchpkg") });
    expect(events.at(-1)).toEqual({ command: "build", event: "end", outcome: "failed", schemaVersion: 1 });
  });

  it("reports a command that does not support events as an error, then ends", async () => {
    const run = await runHub(["list", "--events"]);
    expect(readEvents(run.stdout)).toEqual([
      expect.objectContaining({ event: "log", level: "error", text: expect.stringContaining("--events") }),
      { command: "list", event: "end", outcome: "failed", schemaVersion: 1 },
    ]);
  });
});

describe("hub --json", () => {
  const failure = (command: string, error: unknown) => ({
    command,
    error,
    outcome: "failed",
    results: [],
    schemaVersion: 1,
    selection: [],
  });

  it("prints the failure envelope when the selection names no package", async () => {
    const run = await runHub(["info", "nosuchpkg", "--json"]);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toEqual(failure("info", expect.stringContaining('Unknown target "nosuchpkg"')));
  });

  it("prints the failure envelope when the command refuses before producing results", async () => {
    const run = await runHub(["release", "kbd", "--json"]);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toEqual(failure("release", expect.stringContaining("--skip-verify")));
  });

  it("prints the failure envelope when the command line cannot be read", async () => {
    const run = await runHub(["info", "--timeout=abc", "--json"]);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toEqual(failure("info", expect.stringContaining("--timeout")));
  });

  it("prints one object when the command printed its own failure", async () => {
    const run = await runHub(["stop", "abc", "--json"]);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toEqual(failure("stop", expect.stringContaining("hub stop <pid>")));
  });

  it("leaves a command without machine-readable output to its own output", async () => {
    const run = await runHub(["build", "nosuchpkg", "--json"]);
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain('Unknown target "nosuchpkg"');
  });

  it("prints the result of a command that passed, alone", async () => {
    const run = await runHub(["list", "tools", "--json"]);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      command: "list",
      outcome: "passed",
      selection: ["@codenhub/tools"],
    });
  });
});
