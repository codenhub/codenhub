import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { analyze } from "@codenhub/optimizer";
import { rolldown } from "rolldown";
import { describe, expect, it } from "vitest";

import type { WorkspacePackage } from "../workspace/discover.ts";
import { BUNDLER, checkBundleSize, measureEntrypoint, measurePackage } from "./bundle-size.ts";
import { serializeSizeReport, type SizeReport } from "./size-report.ts";

/**
 * Writes a built package on disk: `dist/index.js` imports a dependency, a peer,
 * and a Node.js builtin, and `dist/lazy.js` is reached by a dynamic import.
 */
async function createBuiltPackage(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "codenhub-size-"));
  await mkdir(join(directory, "dist"));
  await mkdir(join(directory, "node_modules/dependency"), { recursive: true });
  await writeFile(
    join(directory, "dist/index.js"),
    [
      `import { inlined } from "dependency";`,
      `import { shared } from "peer";`,
      `import { readFile } from "node:fs/promises";`,
      `export const answer = () => inlined + shared + readFile.name;`,
      `export const later = () => import("./lazy.js");`,
      "",
    ].join("\n"),
  );
  await writeFile(join(directory, "dist/lazy.js"), `export const lazy = "a lazily loaded module";\n`);
  await writeFile(
    join(directory, "node_modules/dependency/package.json"),
    JSON.stringify({ exports: { import: "./index.js" }, name: "dependency", type: "module" }),
  );
  // A function, unlike a constant, is not folded into the code that uses it,
  // so its bytes stay attributable to the dependency.
  await writeFile(
    join(directory, "node_modules/dependency/index.js"),
    `export function inlined() { return "INLINED_TEXT" + Math.random(); }\n`,
  );
  return directory;
}

/**
 * Adds `src/` sources and builds them into `dist/mapped.js` with a source map
 * beside it, the way a package build that writes maps leaves them.
 */
async function createMappedPackage(): Promise<string> {
  const directory = await createBuiltPackage();
  await mkdir(join(directory, "src"));
  await writeFile(
    join(directory, "src/big.ts"),
    [
      `export const big: string = "${"b".repeat(400)}";`,
      // Not referring to `big`, which the minifier would fold into this class.
      `export class Helper {`,
      `  describe(): string { return "${"h".repeat(40)}" + Math.random(); }`,
      `  static #secret = "${"p".repeat(30)}";`,
      `  reveal(): string { return Helper.#secret; }`,
      `  "quoted"(): string { return "${"q".repeat(20)}" + Math.random(); }`,
      `}`,
      `interface Erased { value: number }`,
      "",
    ].join("\n"),
  );
  await writeFile(join(directory, "src/small.ts"), `export const small = "${"s".repeat(40)}";\n`);
  await writeFile(
    join(directory, "src/index.ts"),
    `export { big, Helper } from "./big.ts";\nexport { small } from "./small.ts";\n`,
  );
  const build = await rolldown({ input: join(directory, "src/index.ts"), logLevel: "silent" });
  await build.write({ file: join(directory, "dist/mapped.js"), format: "esm", sourcemap: true });
  await build.close();
  return directory;
}

function sumBytes(files: Record<string, { bytes: number }> | undefined): number {
  return Object.values(files ?? {}).reduce((sum, { bytes }) => sum + bytes, 0);
}

function createPackage(directory: string): WorkspacePackage {
  return {
    directory,
    directoryName: "example",
    isPrivate: false,
    location: "packages/example",
    manifest: {
      exports: { ".": { import: "./dist/index.js", types: "./dist/index.d.ts" }, "./styles": "./dist/index.css" },
      name: "@fixture/example",
      peerDependencies: { peer: "^1.0.0" },
      version: "1.0.0",
    },
    name: "@fixture/example",
    scripts: {},
    unscopedName: "example",
    workspaceDependencies: [],
  };
}

const built = async () => ({ isSuccess: true, output: "" });

describe("measureEntrypoint", () => {
  it("agrees with optimization on the whole bundle and every individual import", async () => {
    const root = await createBuiltPackage();
    const file = join(root, "dist/index.js");
    // Optimization runs its bundles, so it keeps dynamic imports inline, while
    // the release measures only what loads up front; they agree on the rest.
    const contents = await readFile(file, "utf8");
    await writeFile(file, contents.replace(`import("./lazy.js")`, `"not lazy"`));
    const peers = ["peer"];
    const release = await measureEntrypoint(file, peers, root);
    const { consumers } = await analyze({ root, file, peers });
    expect(consumers[0].size).toMatchObject({
      minified: release.minified,
      gzip: release.gzip,
      sha256: release.sha256,
      files: release.files,
    });
    expect(consumers.slice(1).map(({ size }) => size.names[0])).toEqual(Object.keys(release.exports!).sort());
    for (const { size } of consumers.slice(1)) {
      expect(size).toMatchObject(release.exports![size.names[0]]);
    }
  });

  it("inlines dependencies and leaves dynamic imports, peers, and builtins external", async () => {
    const directory = await createBuiltPackage();
    const entry = join(directory, "dist/index.js");
    const grow = async (file: string, text: string): Promise<void> => {
      const contents = await readFile(join(directory, file), "utf8");
      await writeFile(join(directory, file), contents.replace(text, `${text}${"x".repeat(100)}`));
    };

    const before = await measureEntrypoint(entry, ["peer"]);
    await grow("node_modules/dependency/index.js", "INLINED_TEXT");
    const withLongerDependency = await measureEntrypoint(entry, ["peer"]);
    await grow("dist/lazy.js", "a lazily loaded module");
    const withLongerLazyModule = await measureEntrypoint(entry, ["peer"]);

    // A string literal grown by 100 characters grows the bundle by exactly that
    // much only when the module holding it is inside the bundle.
    expect(withLongerDependency.minified - before.minified).toBe(100);
    // The lazy module loads only when `later` runs, so it is not part of what
    // the entrypoint costs up front.
    expect(withLongerLazyModule).toEqual(withLongerDependency);
    expect(before.gzip).toBeGreaterThan(0);
    expect(before.sha256).toMatch(/^[0-9a-f]{64}$/u);
    // Neither `peer` nor `node:fs/promises` is installed, so bundling succeeds
    // only because both stay external; making the peer internal fails.
    await expect(measureEntrypoint(entry, [])).rejects.toThrow("Could not resolve 'peer'");
  });

  it("measures the same bytes from any directory", async () => {
    const [first, second] = await Promise.all([createBuiltPackage(), createBuiltPackage()]);

    const measured = await Promise.all(
      [first, second].map((directory) => measureEntrypoint(join(directory, "dist/index.js"), ["peer"])),
    );

    expect(measured[0]).toEqual(measured[1]);
  });

  it("measures each export alone, tree-shaken", async () => {
    const directory = await createBuiltPackage();
    const entry = join(directory, "dist/index.js");

    const before = await measureEntrypoint(entry, ["peer"]);
    const dependency = join(directory, "node_modules/dependency/index.js");
    const contents = await readFile(dependency, "utf8");
    await writeFile(dependency, contents.replace("INLINED_TEXT", `INLINED_TEXT${"x".repeat(100)}`));
    const after = await measureEntrypoint(entry, ["peer"]);

    expect(Object.keys(before.exports ?? {})).toEqual(["answer", "later"]);
    // Only `answer` reaches the dependency, so only it grows.
    expect(after.exports?.answer?.minified).toBe((before.exports?.answer?.minified ?? 0) + 100);
    expect(after.exports?.later).toEqual(before.exports?.later);
    expect(before.exports?.answer?.minified).toBeLessThan(before.minified);
    expect(before.exports?.answer?.gzip).toBeGreaterThan(0);
  });

  it("attributes every byte to a file, the dependency it came from, or neither", async () => {
    const directory = await createBuiltPackage();

    const { files, minified } = await measureEntrypoint(join(directory, "dist/index.js"), ["peer"]);

    expect(Object.keys(files ?? {}).sort()).toEqual(["(unattributed)", "dist/index.js", "node_modules/dependency"]);
    expect(sumBytes(files)).toBe(minified);
    // A dependency is one entry: its own files are not the package's to break down.
    expect(files?.["node_modules/dependency"]?.declarations).toBeUndefined();
    expect(files?.["(unattributed)"]?.declarations).toBeUndefined();
  });

  it("names a workspace-linked dependency by its package, though its real path has no node_modules", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "codenhub-size-workspace-"));
    const directory = join(workspace, "packages/app");
    const linked = join(workspace, "packages/icons");
    await mkdir(join(directory, "dist"), { recursive: true });
    await mkdir(join(directory, "node_modules/@scope"), { recursive: true });
    await mkdir(join(linked, "dist"), { recursive: true });
    await writeFile(join(linked, "package.json"), JSON.stringify({ exports: "./dist/index.js", name: "@scope/icons" }));
    await writeFile(join(linked, "dist/index.js"), `export function icon() { return "ICON" + Math.random(); }\n`);
    // How pnpm links a `workspace:*` dependency; a junction needs no privilege on Windows.
    await symlink(linked, join(directory, "node_modules/@scope/icons"), "junction");
    await writeFile(join(directory, "dist/index.js"), `export { icon } from "@scope/icons";\n`);

    const { files } = await measureEntrypoint(join(directory, "dist/index.js"), [], directory);

    expect(Object.keys(files ?? {})).toContain("node_modules/@scope/icons");
    expect(Object.keys(files ?? {}).some((file) => file.startsWith(".."))).toBe(false);
  });

  it("does not break down a file outside the package that no package owns", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "codenhub-size-outside-"));
    const directory = join(workspace, "app");
    await mkdir(join(directory, "dist"), { recursive: true });
    await mkdir(join(workspace, "shared"));
    await writeFile(join(workspace, "shared/far.js"), `export function far() { return "FAR" + Math.random(); }\n`);
    await writeFile(join(directory, "dist/index.js"), `export { far } from "../../shared/far.js";\n`);

    const { files } = await measureEntrypoint(join(directory, "dist/index.js"), [], directory);

    expect(files?.["../shared/far.js"]?.bytes).toBeGreaterThan(0);
    expect(files?.["../shared/far.js"]?.declarations).toBeUndefined();
  });

  it("attributes bytes through the build's source maps to source files and their declarations", async () => {
    const directory = await createMappedPackage();

    const { exports, files, minified, sha256 } = await measureEntrypoint(join(directory, "dist/mapped.js"), []);
    await rm(join(directory, "dist/mapped.js.map"));
    const unmapped = await measureEntrypoint(join(directory, "dist/mapped.js"), []);

    const big = files?.["src/big.ts"];
    expect(Object.keys(files ?? {})[0]).toBe("src/big.ts");
    expect(big?.bytes).toBeGreaterThanOrEqual(440);
    expect(files?.["src/small.ts"]?.bytes).toBeGreaterThanOrEqual(40);
    expect(files?.["src/small.ts"]?.bytes).toBeLessThan(400);
    expect(sumBytes(files)).toBe(minified);
    // Every byte of a file belongs to one of its declarations or to its top level.
    expect(Object.keys(big?.declarations ?? {})[0]).toBe("big");
    expect(big?.declarations?.big).toBeGreaterThanOrEqual(400);
    // A class is broken down by member, and keeps what lies between members.
    expect(big?.declarations?.["Helper.describe"]).toBeGreaterThanOrEqual(40);
    expect(big?.declarations?.["Helper.#secret"]).toBeGreaterThanOrEqual(30);
    expect(big?.declarations?.["Helper.reveal"]).toBeGreaterThan(0);
    // By the key's value, so changing quote style does not rename it.
    expect(big?.declarations?.["Helper.quoted"]).toBeGreaterThanOrEqual(20);
    expect(big?.declarations?.Helper).toBeGreaterThan(0);
    expect(Object.values(big?.declarations ?? {}).reduce((sum, bytes) => sum + bytes, 0)).toBe(big?.bytes);
    // Reading the map changes what is attributed, never the measured bytes.
    expect(unmapped.sha256).toBe(sha256);
    expect(Object.keys(unmapped.files ?? {})).not.toContain("src/big.ts");
    expect(Object.keys(unmapped.files?.["dist/mapped.js"]?.declarations ?? {})).toContain("big");
    // An export alone is attributed the same way, to only what it pulls in.
    expect(Object.keys(exports?.small?.files ?? {})).not.toContain("src/big.ts");
    expect(exports?.small?.files?.["src/small.ts"]?.declarations?.small).toBeGreaterThanOrEqual(40);
    expect(sumBytes(exports?.small?.files)).toBe(exports?.small?.minified);
  });

  it("names source files the same from any working directory", async () => {
    const directory = await createMappedPackage();
    const elsewhere = await mkdtemp(join(tmpdir(), "codenhub-size-cwd-"));
    const original = process.cwd();

    const here = await measureEntrypoint(join(directory, "dist/mapped.js"), []);
    process.chdir(elsewhere);
    try {
      const there = await measureEntrypoint(join(directory, "dist/mapped.js"), []);
      expect(there.files).toEqual(here.files);
    } finally {
      process.chdir(original);
    }
    expect(Object.keys(here.files ?? {})).toContain("src/small.ts");
  });
});

describe("measurePackage", () => {
  it("measures selected imports like the optimizer without executing a benchmark file", async () => {
    const root = await createBuiltPackage();
    const pkg = createPackage(root);
    const file = join(root, "dist/index.js");
    await writeFile(
      file,
      "const shared = () => Math.random(); export const a = shared, b = () => shared()+1, c = () => shared()+2;",
    );
    const groups = { pair: ["a", "b"], reverse: ["b", "a"], triple: ["a", "b", "c"] };
    await writeFile(join(root, "size-imports.json"), JSON.stringify({ ".": groups }));
    await writeFile(join(root, "optimize.mjs"), 'throw new Error("Benchmarks must stay out of releases.");');
    const report = await measurePackage(pkg, { build: built });
    const { consumers } = await analyze({ file, root, peers: ["peer"], combinations: Object.values(groups) });
    const size = (names: string[]) =>
      consumers.find((c) => JSON.stringify(c.size.names) === JSON.stringify(names))!.size;
    expect(report.entrypoints["."].marginals).toEqual(
      Object.values(groups).map((imports) => ({
        imports,
        before: size(imports.slice(0, -1)).minified,
        after: size(imports).minified,
        marginal: size(imports).marginal,
      })),
    );
    await writeFile(join(root, "size.json"), serializeSizeReport(report));
    expect((await checkBundleSize(pkg, { build: built })).status).toBe("ready");
    await writeFile(join(root, "size-imports.json"), JSON.stringify({ ".": { pair: groups.pair } }));
    const stale = await checkBundleSize(pkg, { build: built });
    expect(stale.status).toBe("blocked");
    expect(stale.detail).toContain("recorded but not measured");
  });

  it.each([
    "{",
    "null",
    '{".":[]}',
    '{"./styles":{"pair":["answer","later"]}}',
    '{".":{"pair":["answer","answer"]}}',
    '{".":{"a":["answer","later"],"b":["answer","later"]}}',
    '{".":{"pair":["answer","unknown"]}}',
  ])("refuses malformed selections and missing imports in %s", async (data) => {
    const root = await createBuiltPackage();
    const pkg = createPackage(root);
    await writeFile(join(root, "size-imports.json"), data);
    await expect(measurePackage(pkg, { build: built })).rejects.toThrow("size-imports.json");
  });

  it("builds first and measures every JavaScript entrypoint", async () => {
    const directory = await createBuiltPackage();
    const workspacePackage = createPackage(directory);
    const order: string[] = [];
    // Typed to admit `undefined`, so a dropped argument fails the assertion.
    const packageDirectories: (string | undefined)[] = [];

    const report = await measurePackage(workspacePackage, {
      build: async () => {
        order.push("build");
        return { isSuccess: true, output: "" };
      },
      measure: async (file, peers, packageDirectory) => {
        order.push(`measure ${file.endsWith(join("dist", "index.js"))} ${peers.join(",")}`);
        packageDirectories.push(packageDirectory);
        return { gzip: 1, minified: 2, sha256: "aa" };
      },
    });

    expect(order).toEqual(["build", "measure true peer"]);
    expect(packageDirectories).toEqual([workspacePackage.directory]);
    expect(report).toEqual({ bundler: BUNDLER, entrypoints: { ".": { gzip: 1, minified: 2, sha256: "aa" } } });
  });

  it("builds while holding the worktree's build lock, and only while building", async () => {
    const directory = await createBuiltPackage();
    execFileSync("git", ["init", "--quiet"], { cwd: directory });
    const lock = join(directory, ".git", "codenhub", "build-lock.json");
    const held: Record<string, boolean> = {};

    await measurePackage(createPackage(directory), {
      build: async () => {
        held.build = existsSync(lock);
        return { isSuccess: true, output: "" };
      },
      measure: async () => {
        held.measure = existsSync(lock);
        return { gzip: 1, minified: 2, sha256: "aa" };
      },
    });

    expect(held).toEqual({ build: true, measure: false });
  });

  it("hands the build its timeout", async () => {
    const directory = await createBuiltPackage();
    const timeouts: (number | undefined)[] = [];

    await measurePackage(createPackage(directory), {
      build: async (_workspacePackage, timeoutMs) => {
        timeouts.push(timeoutMs);
        return { isSuccess: true, output: "" };
      },
      measure: async () => ({ gzip: 1, minified: 2, sha256: "aa" }),
      timeoutMs: 1234,
    });

    expect(timeouts).toEqual([1234]);
  });

  it("says a build that hit the timeout timed out, rather than failed", async () => {
    const directory = await createBuiltPackage();

    await expect(
      measurePackage(createPackage(directory), {
        build: async () => ({ didTimeOut: true, isSuccess: false, output: "partial" }),
        timeoutMs: 600_000,
      }),
    ).rejects.toThrow("did not finish building within 600 s");
  });

  it("refuses to measure a package that does not build", async () => {
    const directory = await createBuiltPackage();

    await expect(
      measurePackage(createPackage(directory), { build: async () => ({ isSuccess: false, output: "tsdown failed" }) }),
    ).rejects.toThrow("did not build");
  });
});

describe("checkBundleSize", () => {
  it("is ready when size.json matches the build", async () => {
    const directory = await createBuiltPackage();
    const workspacePackage = createPackage(directory);
    await writeFile(
      join(directory, "size.json"),
      serializeSizeReport(await measurePackage(workspacePackage, { build: built })),
    );

    const check = await checkBundleSize(workspacePackage, { build: built });

    expect(check).toEqual({
      detail: "size.json matches 1 measured entrypoint(s)",
      measured: await measurePackage(workspacePackage, { build: built }),
      name: "size",
      status: "ready",
    });
  });

  it("blocks when size.json is missing, and still reports what the build measured", async () => {
    const directory = await createBuiltPackage();

    const check = await checkBundleSize(createPackage(directory), { build: built });

    expect(check.status).toBe("blocked");
    expect(check.detail).toContain("no size.json");
    expect(Object.keys(check.measured?.entrypoints ?? {})).toEqual(["."]);
  });

  it("reports a size.json it cannot read as unreadable, not as missing", async () => {
    const directory = await createBuiltPackage();
    await mkdir(join(directory, "size.json"));

    const check = await checkBundleSize(createPackage(directory), { build: built });

    expect(check.status).toBe("blocked");
    expect(check.detail).toContain("size.json could not be read");
  });

  it("blocks when the build no longer matches size.json", async () => {
    const directory = await createBuiltPackage();
    const workspacePackage = createPackage(directory);
    await writeFile(
      join(directory, "size.json"),
      serializeSizeReport(await measurePackage(workspacePackage, { build: built })),
    );
    await writeFile(join(directory, "dist/index.js"), `export const answer = "changed after the cut";\n`);

    const check = await checkBundleSize(workspacePackage, { build: built });

    expect(check.status).toBe("blocked");
    expect(check.detail).toContain("size.json does not match this build: . is");
  });

  it("blocks when size.json is not a size report or the build fails", async () => {
    const directory = await createBuiltPackage();
    const workspacePackage = createPackage(directory);
    const recorded: SizeReport = { bundler: BUNDLER, entrypoints: {} };
    await writeFile(join(directory, "size.json"), "{}");

    const unreadable = await checkBundleSize(workspacePackage, { build: built });
    await writeFile(join(directory, "size.json"), serializeSizeReport(recorded));
    const unbuilt = await checkBundleSize(workspacePackage, {
      build: async () => ({ isSuccess: false, output: "" }),
    });

    expect(unreadable).toMatchObject({ name: "size", status: "blocked" });
    expect(unreadable.detail).toContain("is not a size report");
    expect(unbuilt).toMatchObject({ name: "size", status: "blocked" });
    expect(unbuilt.detail).toContain("did not build");
    expect(unbuilt.measured).toBeUndefined();
  });
});
