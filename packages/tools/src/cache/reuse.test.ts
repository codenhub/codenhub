import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { discoverWorkspace, type WorkspacePackage } from "../workspace/discover.ts";
import { readInputPaths } from "./fingerprint.ts";
import { openReuse, type Reuse } from "./reuse.ts";

let root: string;
let cacheHome: string;
let warnings: string[];

function write(directory: string, path: string, content: string): void {
  mkdirSync(dirname(join(directory, path)), { recursive: true });
  writeFileSync(join(directory, path), content);
}

function git(directory: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd: directory,
    stdio: "ignore",
  });
}

function manifest(name: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ name, scripts: { build: "tsdown", test: "test" }, ...extra });
}

/** Writes a workspace where `app` and `lib` depend on `core`, committed and installed. */
function createWorktree(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  write(directory, "pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n  - "packages/*/demo"\n  - "apps/*"\n');
  write(directory, ".gitignore", "node_modules\ndist\n.env\n.env.*\n!.env.example\n*.generated\n");
  write(directory, "package.json", "{}");
  write(directory, "packages/core/package.json", manifest("core"));
  write(directory, "packages/core/src/index.ts", "core");
  write(directory, "packages/core/src/index.test.ts", "core test");
  write(directory, "packages/core/demo/package.json", manifest("core-demo"));
  write(directory, "packages/lib/package.json", manifest("lib", { dependencies: { core: "workspace:*" } }));
  write(directory, "packages/lib/src/index.ts", "lib");
  write(directory, "packages/other/package.json", manifest("other"));
  write(directory, "apps/site/package.json", manifest("site", { dependencies: { core: "workspace:*" } }));
  git(directory, "init", "-q");
  git(directory, "add", ".");
  git(directory, "commit", "-qm", "init");
  write(directory, "node_modules/.pnpm/lock.yaml", "installed 1");
  return directory;
}

async function open(
  directory = root,
  options: { env?: NodeJS.ProcessEnv; isFresh?: boolean } = {},
): Promise<{ reuse: Reuse; find: (name: string, script: string) => Promise<boolean> } & Record<string, unknown>> {
  const workspace = await discoverWorkspace(directory);
  const reuse = openReuse(workspace, {
    env: { LOCALAPPDATA: cacheHome, XDG_CACHE_HOME: cacheHome, ...options.env },
    isFresh: options.isFresh,
    warn: (message) => warnings.push(message),
  });
  if (reuse === undefined) {
    throw new Error("expected reuse to be on");
  }
  const packageNamed = (name: string) => workspace.packages.find((candidate) => candidate.name === name)!;
  return {
    find: async (name, script) => reuse.find(packageNamed(name), script),
    reuse,
    run: async (name: string, script: string, work: () => void) => {
      const record = await reuse.begin(packageNamed(name), script);
      work();
      await record();
    },
  };
}

type Opened = Awaited<ReturnType<typeof open>> & {
  run: (name: string, script: string, work: () => void) => Promise<void>;
};

async function build(
  name: string,
  directory = root,
  content = `built ${name}`,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  const { run } = (await open(directory, { env })) as Opened;
  await run(name, "build", () => write(directory, `packages/${name}/dist/index.js`, content));
}

async function test(name: string, work: () => void = () => {}): Promise<void> {
  const { run } = (await open()) as Opened;
  await run(name, "test", work);
}

/** Looks an earlier result up as a new `hub` would. */
async function find(name: string, script: string, options: Parameters<typeof open>[1] = {}): Promise<boolean> {
  return (await open(root, options)).find(name, script);
}

function output(name: string, directory = root): string {
  return readFileSync(join(directory, `packages/${name}/dist/index.js`), "utf8");
}

beforeEach(() => {
  root = createWorktree("hub-reuse-");
  cacheHome = mkdtempSync(join(tmpdir(), "hub-reuse-cache-"));
  warnings = [];
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
  rmSync(cacheHome, { force: true, recursive: true });
});

describe("a reused build", () => {
  it("leaves output that is still in place untouched", async () => {
    expect(await find("core", "build")).toBe(false);
    await build("core");
    const { ino, mtimeMs } = statSync(join(root, "packages/core/dist/index.js"));

    expect(await find("core", "build")).toBe(true);
    expect(statSync(join(root, "packages/core/dist/index.js"))).toMatchObject({ ino, mtimeMs });
    expect(output("core")).toBe("built core");
    expect(warnings).toEqual([]);
  });

  it.each([
    ["deleted", () => rmSync(join(root, "packages/core/dist"), { recursive: true })],
    ["edited", () => write(root, "packages/core/dist/index.js", "edited by hand")],
    ["edited to the same length", () => write(root, "packages/core/dist/index.js", "BUILT core")],
    ["joined by a stale file", () => write(root, "packages/core/dist/stale.js", "stale")],
  ])("replaces output that was %s", async (_, change) => {
    await build("core");
    change();

    expect(await find("core", "build")).toBe(true);
    expect(output("core")).toBe("built core");
    expect(readdirSync(join(root, "packages/core/dist"))).toEqual(["index.js"]);
  });

  it("serves another worktree with the same files", async () => {
    await build("core");
    const other = createWorktree("hub-reuse-other-");
    try {
      expect(await (await open(other)).find("core", "build")).toBe(true);
      expect(output("core", other)).toBe("built core");
    } finally {
      rmSync(other, { force: true, recursive: true });
    }
  });

  it("serves another worktree although pnpm names each one's own folder in NODE_PATH", async () => {
    const inside = (directory: string) => ({
      NODE_PATH: `${directory}/node_modules/.bin/../.pnpm/node_modules:/opt/shared`,
    });
    await build("core", root, "built core", inside(root));
    const other = createWorktree("hub-reuse-other-");
    try {
      expect(await (await open(other, { env: inside(other) })).find("core", "build")).toBe(true);
      expect(await find("core", "build", { env: { NODE_PATH: "/opt/elsewhere" } })).toBe(false);
    } finally {
      rmSync(other, { force: true, recursive: true });
    }
  });

  it("returns to the output of files that were changed back", async () => {
    await build("core");
    write(root, "packages/core/src/index.ts", "changed");
    expect(await find("core", "build")).toBe(false);
    await build("core", root, "built from the change");
    write(root, "packages/core/src/index.ts", "core");

    expect(await find("core", "build")).toBe(true);
    expect(output("core")).toBe("built core");
  });

  it.each([
    ["an edited source file", () => write(root, "packages/core/src/index.ts", "changed")],
    ["a new untracked file", () => write(root, "packages/core/src/new.ts", "new")],
    ["a deleted file", () => rmSync(join(root, "packages/core/src/index.ts"))],
    ["repository-wide configuration", () => write(root, "package.json", '{"type":"module"}')],
    ["what git ignores", () => write(root, ".gitignore", `${readFileSync(join(root, ".gitignore"), "utf8")}*.log\n`)],
    ["other installed dependencies", () => write(root, "node_modules/.pnpm/lock.yaml", "installed 2")],
    ["the tooling", () => write(root, "packages/tools/src/cli.ts", "changed")],
  ])("is refused after %s", async (_, change) => {
    await build("core");
    change();

    expect(await find("core", "build")).toBe(false);
  });

  it("is refused when a dependency's source changed", async () => {
    await build("lib");
    write(root, "packages/core/src/index.ts", "changed");

    expect(await find("lib", "build")).toBe(false);
  });

  it.each([
    ["committing the same content", () => (write(root, "packages/core/src/new.ts", "n"), git(root, "add", "."))],
    ["touching a file", () => utimesSync(join(root, "packages/core/src/index.ts"), new Date(1), new Date(1))],
    ["a test of the package", () => write(root, "packages/core/src/index.test.ts", "changed")],
    ["the package's documentation", () => write(root, "packages/core/docs/guide.md", "changed")],
    ["a nested environment", () => write(root, "packages/core/demo/main.ts", "changed")],
    ["an unrelated package", () => write(root, "packages/other/src/index.ts", "changed")],
  ])("survives %s", async (name, change) => {
    if (name.startsWith("committing")) {
      write(root, "packages/core/src/new.ts", "n");
    }
    await build("core");
    change();

    expect(await find("core", "build")).toBe(true);
  });

  it.each([
    ["a test", "src/index.test.ts"],
    ["the documentation", "docs/guide.md"],
    ["a nested environment", "demo/main.ts"],
  ])("is refused after a change to %s when the build is more than one bundler run", async (_, path) => {
    // Tailwind CSS, for one, looks for class names in every file of the package.
    write(
      root,
      "packages/core/package.json",
      manifest("core", { scripts: { build: "tsdown && tailwindcss -o dist/index.css" } }),
    );
    await build("core");
    write(root, `packages/core/${path}`, "changed");

    expect(await find("core", "build")).toBe(false);
  });

  it("is refused under another value of a variable compilers read, and not of others", async () => {
    await build("core");

    expect(await find("core", "build", { env: { NODE_ENV: "production" } })).toBe(false);
    expect(await find("core", "build", { env: { SOME_AGENT_ID: "1", VITEST_MAX_WORKERS: "3" } })).toBe(true);
  });

  it("is not stored when its input changed while it ran", async () => {
    const { run } = (await open()) as Opened;
    await run("core", "build", () => {
      write(root, "packages/core/dist/index.js", "built from the old file");
      write(root, "packages/core/src/index.ts", "changed");
    });

    expect(await find("core", "build")).toBe(false);
    write(root, "packages/core/src/index.ts", "core");
    expect(await find("core", "build")).toBe(false);
  });

  it("is not stored, with a warning, when it wrote outside its output folders", async () => {
    const { run } = (await open()) as Opened;
    await run("core", "build", () => {
      write(root, "packages/core/dist/index.js", "built");
      write(root, "packages/core/icons.generated", "built elsewhere");
    });

    expect(warnings).toEqual([expect.stringMatching(/build of core is not reused.*icons\.generated/)]);
    expect(await find("core", "build")).toBe(false);
  });

  it("covers the folders the manifest declares", async () => {
    write(root, "packages/core/package.json", manifest("core", { codenhub: { tools: { outputs: ["tw"] } } }));
    write(root, "packages/core/.gitignore", "/tw/\n");
    const { run } = (await open()) as Opened;
    await run("core", "build", () => {
      write(root, "packages/core/dist/index.js", "built");
      write(root, "packages/core/tw/index.css", "tailwind");
    });
    rmSync(join(root, "packages/core/tw"), { recursive: true });

    expect(await find("core", "build")).toBe(true);
    expect(readFileSync(join(root, "packages/core/tw/index.css"), "utf8")).toBe("tailwind");
  });

  it("runs again when the stored copy cannot be read", async () => {
    await build("core");
    const [key] = readdirSync(join(cacheHome, "codenhub", "builds")) as [string];
    rmSync(join(cacheHome, "codenhub", "builds", key, "files"), { recursive: true });
    rmSync(join(root, "packages/core/dist"), { recursive: true });

    expect(await find("core", "build")).toBe(false);
  });

  it("never copies out a worktree's local settings, or anything built beside them", async () => {
    write(root, "packages/core/.env.local", "KEY=value");
    await build("core");

    expect(existsSync(join(cacheHome, "codenhub", "builds"))).toBe(false);
    expect(await find("core", "build")).toBe(false);
  });

  it.each(["site", "core-demo"])("is never offered for the application %s", async (name) => {
    const { find: findIn, run } = (await open()) as Opened;
    const location = name === "site" ? "apps/site" : "packages/core/demo";
    await run(name, "build", () => write(root, `${location}/dist/index.js`, "built"));

    expect(await findIn(name, "build")).toBe(false);
  });
});

describe("a reused pass", () => {
  it("answers for the same files, and not for changed tests", async () => {
    await build("core");
    expect(await find("core", "test")).toBe(false);
    await test("core");

    expect(await find("core", "test")).toBe(true);
    write(root, "packages/core/src/index.test.ts", "changed");
    expect(await find("core", "test")).toBe(false);
  });

  it("answers for one script only", async () => {
    await build("core");
    await test("core");

    expect(await find("core", "typecheck")).toBe(false);
  });

  it("is refused when a dependency's source changed, and not its tests", async () => {
    await build("core");
    await build("lib");
    await test("lib");
    write(root, "packages/core/src/index.test.ts", "changed");
    expect(await find("lib", "test")).toBe(true);

    write(root, "packages/core/src/index.ts", "changed");
    expect(await find("lib", "test")).toBe(false);
  });

  it("is not recorded when the run used an outdated build of a dependency", async () => {
    await build("core");
    await build("lib");
    write(root, "packages/core/src/index.ts", "changed");
    await build("lib");
    await test("lib");

    expect(await find("lib", "test")).toBe(false);
  });

  it("is not recorded when a file changed during the run", async () => {
    await build("core");
    await test("core", () => write(root, "packages/core/src/index.test.ts", "changed"));

    expect(await find("core", "test")).toBe(false);
    write(root, "packages/core/src/index.test.ts", "core test");
    expect(await find("core", "test")).toBe(false);
  });
});

describe("declared inputs", () => {
  const declaring = (inputs: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    codenhub: { tools: { inputs } },
    ...extra,
  });

  it("cover files outside the package, its dependencies, and the configuration", async () => {
    write(root, "packages/lib/package.json", manifest("lib", declaring(["packages/other/src", "NOTICE"])));
    write(root, "packages/other/src/index.ts", "other");
    write(root, "packages/other/src-old.ts", "old");
    write(root, "NOTICE", "notice");
    await build("lib");
    await test("lib");
    write(root, "packages/other/src-old.ts", "changed");
    expect(await find("lib", "test")).toBe(true);

    write(root, "packages/other/src/index.ts", "changed");
    expect(await find("lib", "test")).toBe(false);
    write(root, "packages/other/src/index.ts", "other");
    expect(await find("lib", "test")).toBe(true);
    write(root, "NOTICE", "changed");
    expect(await find("lib", "test")).toBe(false);
  });

  it.each<[string, Record<string, string>, boolean]>([
    ["builds, since its output rests on them", { build: "tsdown" }, false],
    ["does not build, since only its own checks read them", { test: "test" }, true],
  ])("reach a dependent of a package that %s", async (_, scripts, expected) => {
    write(root, "packages/core/package.json", manifest("core", declaring(["packages/other"], { scripts })));
    if (scripts.build !== undefined) {
      await build("core");
    }
    await build("lib");
    await test("lib");
    expect(await find("lib", "test")).toBe(true);
    write(root, "packages/other/new.ts", "new");

    expect(await find("lib", "test")).toBe(expected);
  });

  it("that match no file run the script, with a warning, instead of missing its input", async () => {
    write(root, "packages/lib/package.json", manifest("lib", declaring(["packages/absent"])));
    await build("lib");

    expect(await find("lib", "build")).toBe(false);
    expect(warnings).toContainEqual(expect.stringMatching(/inputs in lib: no file is at "packages\/absent"/));
  });

  it.each([["src"], [["../other"]], [["/etc"]], [["a/"]], [["a//b"]], [["."]], [[""]], [["a\\b"]], [[1]]])(
    "refuse %j",
    (inputs) => {
      const workspacePackage = { manifest: declaring(inputs), name: "lib" } as unknown as WorkspacePackage;
      expect(() => readInputPaths(workspacePackage)).toThrow(/Invalid codenhub\.tools\.inputs in lib/);
    },
  );
});

describe("openReuse", () => {
  it("ignores earlier results when asked, and still records new ones", async () => {
    await build("core");
    const { find: findFresh, run } = (await open(root, { isFresh: true })) as Opened;
    expect(await findFresh("core", "build")).toBe(false);
    await run("core", "build", () => write(root, "packages/core/dist/index.js", "built again"));

    expect(await find("core", "build")).toBe(true);
    expect(output("core")).toBe("built again");
  });

  it("gives continuous integration and folders outside Git no earlier results", async () => {
    const workspace = await discoverWorkspace(root);
    const warn = (): void => {};
    expect(openReuse(workspace, { env: { CI: "true" }, warn })).toBeUndefined();
    rmSync(join(root, ".git"), { recursive: true });
    expect(openReuse(workspace, { env: {}, warn })).toBeUndefined();
  });
});
