import { describe, expect, it } from "vitest";

import { parseInfoOutput } from "./hub.ts";

const envelope = (fields: object): string =>
  JSON.stringify({ command: "info", outcome: "passed", results: [], schemaVersion: 1, selection: [], ...fields });

describe("parseInfoOutput", () => {
  it("returns the packages of a run that passed", () => {
    expect(parseInfoOutput(envelope({ results: [{ package: "@codenhub/error" }] }), "")).toEqual({
      packages: [{ package: "@codenhub/error" }],
    });
  });

  it("still returns the packages of a run that failed on one fact", () => {
    const stdout = envelope({ outcome: "failed", results: [{ errors: ["size: bad"], package: "a" }] });

    expect(parseInfoOutput(stdout, "")).toEqual({ packages: [{ errors: ["size: bad"], package: "a" }] });
  });

  it("returns the envelope's error", () => {
    expect(parseInfoOutput(envelope({ error: "no workspace" }), "")).toEqual({ error: "no workspace" });
  });

  it("explains a hub that predates the info command", () => {
    const result = parseInfoOutput("", 'error: unknown command "info"\n');

    expect(result).toEqual({
      unavailable:
        "This worktree's hub predates hub info, so its packages cannot be read. They show once its hub has the command.",
    });
  });

  it("names the last line of stderr when nothing parses", () => {
    expect(parseInfoOutput("", "starting\nboom\n")).toEqual({ error: "hub info failed: boom" });
  });

  it("refuses a newer schema and output that is not an envelope", () => {
    expect(parseInfoOutput(envelope({ schemaVersion: 2 }), "")).toEqual({
      unavailable: "This branch's hub prints schema 2, newer than the 1 this app reads.",
    });
    expect(parseInfoOutput("[]", "")).toEqual({ error: "This branch's hub prints an output this app does not read." });
  });
});
