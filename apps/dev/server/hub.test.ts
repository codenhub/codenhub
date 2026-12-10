import { describe, expect, it } from "vitest";

import { parseInfoOutput, parseRegistryOutput, parseReleaseOutput } from "./hub.ts";

const envelope = (fields: object): string =>
  JSON.stringify({ command: "info", outcome: "passed", results: [], schemaVersion: 1, selection: [], ...fields });

describe("parseRegistryOutput", () => {
  it("reads the version npm serves for each public package, and names those it did not answer for", () => {
    const stdout = envelope({
      outcome: "failed",
      results: [
        { isPrivate: false, package: "@codenhub/error", registry: { version: "0.4.0" } },
        { isPrivate: false, package: "@codenhub/new", registry: { version: null } },
        { isPrivate: false, package: "@codenhub/kbd", registry: null },
        { isPrivate: true, package: "@codenhub/tools", registry: null },
      ],
    });

    expect(parseRegistryOutput(stdout, "")).toEqual({
      error: "npm did not answer for @codenhub/kbd.",
      versions: { "@codenhub/error": "0.4.0", "@codenhub/new": null },
    });
  });

  it("says why when nothing could be read", () => {
    expect(parseRegistryOutput("", "npm: offline")).toEqual({ error: "hub info failed: npm: offline" });
  });
});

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

describe("parseReleaseOutput", () => {
  const report = { checks: [], next: { stage: "tag", steps: [] }, package: "@codenhub/error" };

  it("reads the report of the package it asked about", () => {
    const stdout = envelope({ command: "release", results: [report] });

    expect(parseReleaseOutput("@codenhub/error", stdout, "")).toEqual({ report });
    expect(parseReleaseOutput("@codenhub/kbd", stdout, "")).toEqual({
      error: "hub release reported nothing for @codenhub/kbd.",
    });
  });

  it("says when the worktree's hub predates the JSON report, or printed nothing", () => {
    expect(parseReleaseOutput("@codenhub/error", "\n▸ @codenhub/error\n  ok   version\n", "")).toEqual({
      error: "This worktree's hub predates hub release --json, so it cannot report readiness to the app.",
    });
    expect(parseReleaseOutput("@codenhub/error", "", "")).toEqual({ error: "hub release printed nothing." });
  });
});
