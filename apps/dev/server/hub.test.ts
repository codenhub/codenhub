import { describe, expect, it } from "vitest";

import type { ReleaseReport, Server } from "../shared/types.ts";
import { packageInfo } from "./fixtures.ts";
import {
  type HubPackageInfo,
  parseEnvelope,
  parseInfoOutput,
  parseRegistryOutput,
  parseReleaseOutput,
  parseServersOutput,
} from "./hub.ts";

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
    expect(parseInfoOutput(envelope({ results: [packageInfo()] }), "")).toEqual({ packages: [packageInfo()] });
  });

  it("still returns the packages of a run that failed on one fact", () => {
    const failed = packageInfo({ errors: ["size: bad"], size: null });
    const stdout = envelope({ outcome: "failed", results: [failed] });

    expect(parseInfoOutput(stdout, "")).toEqual({ packages: [failed] });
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
  const report: ReleaseReport = {
    checks: [{ detail: "0.4.1 is newer than 0.4.0", name: "version", status: "ready" }],
    location: "packages/error",
    next: { stage: "tag", steps: ["git tag @codenhub/error@0.4.1"] },
    package: "@codenhub/error",
    size: { measured: null, released: null, releasedTag: "@codenhub/error@0.4.0" },
    version: "0.4.1",
  };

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

describe("parseEnvelope", () => {
  it.each(["null", "1", '"text"', "true", "[]", "{}"])("refuses %s, which is not an envelope", (stdout) => {
    expect(parseEnvelope("info", stdout, "")).toEqual({
      error: "This branch's hub prints an output this app does not read.",
    });
  });
});

describe("parseInfoOutput on malformed packages", () => {
  const record = {
    bundler: "rolldown@1.3.4",
    entrypoints: {
      ".": {
        exports: { createError: { files: { "src/a.ts": { bytes: 10 } }, gzip: 50, minified: 90 } },
        files: { "src/a.ts": { bytes: 10, declarations: { createError: 8 } } },
        gzip: 100,
        minified: 300,
        sha256: "ab",
      },
    },
  };

  it("reads every field a current hub reports", () => {
    const full: HubPackageInfo = {
      ...packageInfo(),
      description: "Errors",
      documentation: { missing: ["README.md"] },
      homepage: "https://codenhub.dev/packages/error/",
      metadata: {
        docsVersions: ["^0.4.0"],
        documented: true,
        label: "Error",
        listed: true,
        slug: "error",
        status: "active",
      },
      release: {
        commits: [{ date: "2026-12-01T10:00:00+01:00", hash: "abc1234", subject: "fix: x" }],
        commitsSince: 1,
        isVersionRaised: false,
        tag: "@codenhub/error@0.4.0",
      },
      size: record,
      translations: { count: 2, stale: ["README.es.md"], staleSources: { "README.es.md": "README.md" }, unsourced: [] },
    };

    expect(parseInfoOutput(envelope({ results: [full] }), "")).toEqual({ packages: [full] });
  });

  it.each([
    ["a size without entrypoints", { size: { bundler: "rolldown" } }, "size"],
    [
      "an entrypoint without its gzipped bytes",
      { size: { bundler: "x", entrypoints: { ".": { minified: 1 } } } },
      "size",
    ],
    [
      "a source file without its bytes",
      { size: { ...record, entrypoints: { ".": { files: { a: {} }, gzip: 1, minified: 1 } } } },
      "size",
    ],
    ["errors that are not a list", { errors: null }, "errors"],
    ["an error that is not text", { errors: [{ message: "x" }] }, "errors"],
    ["translations without the stale list", { translations: { count: 1, unsourced: [] } }, "translations"],
    ["a commit count in text", { release: { commitsSince: "3", isVersionRaised: false, tag: null } }, "release"],
    [
      "a commit without its hash",
      { release: { commits: [{ date: "d", subject: "s" }], commitsSince: 1, isVersionRaised: false, tag: null } },
      "release",
    ],
    ["a location that is not text", { location: 3 }, "location"],
    ["an environment that is not text", { environments: [1] }, "environments"],
    [
      "metadata without a label",
      { metadata: { documented: true, listed: true, slug: "x", status: "active" } },
      "metadata",
    ],
    ["documentation without its missing files", { documentation: {} }, "documentation"],
    ["a version that is a number", { version: 1 }, "version"],
  ])("refuses a package with %s, naming it and the field", (_case, fields, field) => {
    const stdout = envelope({ results: [packageInfo(), { ...packageInfo(), ...fields, package: "@codenhub/bad" }] });

    expect(parseInfoOutput(stdout, "")).toEqual({
      error: `This branch's hub reported @codenhub/bad with a ${field} this app does not read.`,
    });
  });

  it.each([[null], [3], ["x"], [[]]])("refuses %j where a package belongs", (result) => {
    expect(parseInfoOutput(envelope({ results: [result] }), "")).toEqual({
      error: "This branch's hub reported a package this app does not read.",
    });
  });

  it("refuses a package without a name", () => {
    const nameless = Object.fromEntries(Object.entries(packageInfo()).filter(([field]) => field !== "package"));

    expect(parseInfoOutput(envelope({ results: [nameless] }), "")).toEqual({
      error: "This branch's hub reported a package with a package this app does not read.",
    });
  });
});

describe("parseRegistryOutput on malformed packages", () => {
  it.each([
    [{ isPrivate: false, package: 3, registry: null }],
    [{ isPrivate: "no", package: "@codenhub/error", registry: null }],
    [{ isPrivate: false, package: "@codenhub/error", registry: { version: 4 } }],
    [null],
  ])("refuses %j", (result) => {
    expect(parseRegistryOutput(envelope({ results: [result] }), "")).toEqual({
      error: "This branch's hub reported npm's answer in a shape this app does not read.",
    });
  });
});

describe("parseServersOutput", () => {
  const listed: Server = {
    command: "node vite.js",
    isRegistered: true,
    package: "@codenhub/error",
    pid: 123,
    ports: [5185],
    script: "dev",
    startedAt: "2026-12-09T12:00:00.000Z",
    worktree: "C:/repo",
  };
  const servers = (results: unknown[]): string => envelope({ command: "servers", results });

  it("reads the servers hub lists", () => {
    const found: Server = {
      ...listed,
      isRegistered: false,
      package: null,
      script: null,
      startedAt: null,
      worktree: null,
    };

    expect(parseServersOutput(servers([listed, found]), "")).toEqual({ results: [listed, found] });
  });

  it.each([
    ["without ports", { ports: undefined }],
    ["with a port in text", { ports: ["5185"] }],
    ["with a process ID in text", { pid: "123" }],
    ["with a process ID of zero", { pid: 0 }],
    ["with a worktree that is a number", { worktree: 3 }],
    ["without a command", { command: undefined }],
  ])("refuses a server %s", (_case, fields) => {
    expect(parseServersOutput(servers([{ ...listed, ...fields }]), "")).toEqual({
      error: "hub servers listed a server this app does not read.",
    });
  });

  it("passes on a hub that predates hub servers", () => {
    expect(parseServersOutput("", 'error: unknown command "servers"')).toEqual({
      unavailable: "This hub predates hub servers.",
    });
  });
});

describe("parseReleaseOutput on a malformed report", () => {
  const valid: ReleaseReport = {
    checks: [{ detail: "ok", name: "version", status: "ready" }],
    location: "packages/error",
    next: { stage: "cut", steps: [] },
    package: "@codenhub/error",
    size: { measured: null, released: null, releasedTag: null },
    version: "0.4.0",
  };

  it.each([
    ["without sizes", { size: undefined }, "size"],
    [
      "with a measured size without entrypoints",
      { size: { measured: { bundler: "x" }, released: null, releasedTag: null } },
      "size",
    ],
    ["with a check of an unknown status", { checks: [{ detail: "", name: "x", status: "maybe" }] }, "checks"],
    ["with a next step of an unknown stage", { next: { stage: "launch", steps: [] } }, "next"],
    ["without its location", { location: undefined }, "location"],
  ])("refuses a report %s", (_case, fields, field) => {
    const stdout = envelope({ command: "release", results: [{ ...valid, ...fields }] });

    expect(parseReleaseOutput("@codenhub/error", stdout, "")).toEqual({
      error: `hub release reported @codenhub/error with a ${field} this app does not read.`,
    });
  });
});
