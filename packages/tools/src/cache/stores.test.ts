import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { WorkspacePackage } from "../workspace/discover.ts";
import { openBuildStore } from "./build-store.ts";
import { describeOutput, readOutputFolders } from "./output-files.ts";
import { openPassStore } from "./pass-store.ts";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "hub-stores-"));
});

afterEach(() => rmSync(directory, { force: true, recursive: true }));

describe("openBuildStore", () => {
  it("drops the builds unused for longest once they outgrow the limit, and abandoned drafts", async () => {
    const store = openBuildStore(join(directory, "builds"), { storeBytes: 25 });
    const output = { directory: join(directory, "package"), folders: ["dist"] };
    mkdirSync(join(output.directory, "dist"), { recursive: true });
    writeFileSync(join(output.directory, "dist", "index.js"), "0123456789");
    const files = await describeOutput(output.directory, output.folders);
    await store.save("first", output, files);
    await store.save("second", output, files);
    const draft = join(directory, "builds", ".draft-abandoned");
    mkdirSync(draft);
    utimesSync(draft, new Date(0), new Date(0));
    utimesSync(join(directory, "builds", "first", "entry.json"), new Date(1000), new Date(1000));
    utimesSync(join(directory, "builds", "second", "entry.json"), new Date(2000), new Date(2000));
    // Using a build is what keeps it, not when it was stored.
    expect(await store.restore("first", output)).toBe(true);
    await store.save("third", output, files);

    expect(readdirSync(join(directory, "builds")).sort()).toEqual(["first", "third"]);
  });

  it("leaves out a build over the size limit", async () => {
    const store = openBuildStore(join(directory, "builds"), { buildBytes: 9 });
    const output = { directory: join(directory, "package"), folders: ["dist"] };
    mkdirSync(join(output.directory, "dist"), { recursive: true });
    writeFileSync(join(output.directory, "dist", "index.js"), "0123456789");
    await store.save("large", output, await describeOutput(output.directory, output.folders));

    expect(await store.restore("large", output)).toBe(false);
    expect(existsSync(join(output.directory, "dist", "index.js"))).toBe(true);
  });
});

describe("openPassStore", () => {
  it("keeps a pass for the month after the one it was recorded in", async () => {
    let now = new Date("2026-12-31T23:59:59Z");
    const store = openPassStore(directory, () => now);
    await store.add("old");
    now = new Date("2027-01-31T00:00:00Z");
    expect(await store.has("old")).toBe(true);
    now = new Date("2027-02-01T00:00:00Z");
    expect(await store.has("old")).toBe(false);

    await store.add("new");
    expect(existsSync(join(directory, "2026-12"))).toBe(false);
    expect(await store.has("new")).toBe(true);
  });
});

describe("readOutputFolders", () => {
  const withOutputs = (outputs: unknown): WorkspacePackage =>
    ({ manifest: { codenhub: { tools: { outputs } } }, name: "styles" }) as unknown as WorkspacePackage;

  it("adds what the manifest declares to `dist`", () => {
    expect(readOutputFolders({ manifest: {}, name: "kbd" } as unknown as WorkspacePackage)).toEqual(["dist"]);
    expect(readOutputFolders(withOutputs(["tw", "dist"]))).toEqual(["dist", "tw"]);
  });

  it.each([["tw"], [["../other"]], [["a/b"]], [[".."]], [["."]], [[""]], [["/tmp"]], [["a\\b"]], [[1]]])(
    "refuses %j",
    (outputs) => {
      expect(() => readOutputFolders(withOutputs(outputs))).toThrow(/Invalid codenhub\.tools\.outputs in styles/);
    },
  );
});
