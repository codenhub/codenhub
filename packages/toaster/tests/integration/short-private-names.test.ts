// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "tsdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { shortPrivateNames } from "../../scripts/short-private-names.mjs";

const dist = fileURLToPath(new URL("../../dist/", import.meta.url));

let workspace: string;

const buildSources = async (name: string, sources: Record<string, string>) => {
  const src = join(workspace, name, "src");
  const outDir = join(workspace, name, "dist");
  mkdirSync(src, { recursive: true });
  for (const [file, source] of Object.entries(sources)) {
    writeFileSync(join(src, file), source);
  }
  await build({
    config: false,
    entry: [join(src, "index.ts")],
    outDir,
    format: "esm",
    platform: "neutral",
    dts: false,
    sourcemap: "hidden",
    logLevel: "silent",
    plugins: [shortPrivateNames(src)],
  });
  const [file] = readdirSync(outDir).filter((candidate) => candidate.endsWith(".js") || candidate.endsWith(".mjs"));
  const path = join(outDir, file as string);
  return {
    code: readFileSync(path, "utf8"),
    map: JSON.parse(readFileSync(`${path}.map`, "utf8")) as { mappings: string },
    module: (await import(pathToFileURL(path).href)) as Record<string, never>,
  };
};

describe("short private names", { timeout: 30_000 }, () => {
  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), "toaster-private-names-"));
  });

  afterAll(() => {
    if (workspace) {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("shortens private fields, methods, and constructor parameters", async () => {
    const { code, module } = await buildSources("members", {
      "index.ts": `
        class Timer {
          private elapsedTicks = 1;
          constructor(private readonly tickLength: number) {}
          private advanceTicks() { this.elapsedTicks += this.tickLength; }
          run() { this.advanceTicks(); return this.elapsedTicks; }
        }
        export const total: number = new Timer(4).run();
      `,
    });

    expect(code).not.toMatch(/elapsedTicks|advanceTicks|this\.tickLength/);
    expect(code).toContain("run()");
    expect(module.total).toBe(5);
  });

  it("gives a subclass in another file different names from its parent", async () => {
    const { code, module } = await buildSources("subclass", {
      "base.ts": `export class Base { private baseCount = 1; readBase() { return this.baseCount; } }`,
      "index.ts": `
        import { Base } from "./base";
        class Child extends Base { private childCount = 2; readChild() { return this.childCount; } }
        const child = new Child();
        export const counts = [child.readBase(), child.readChild()];
      `,
    });

    expect(code).not.toMatch(/baseCount|childCount/);
    expect(module.counts).toEqual([1, 2]);
  });

  it.each([
    ["an option", `export const read = (options: { shared: number }) => options.shared;`],
    ["an object key", `export const read = () => ({ shared: 1 });`],
    ["a string", `export const read = (value: object) => "shared" in value;`],
    ["a template string", "export const read = (value: Record<string, unknown>) => value[`shared`];"],
    ["another class's public member", `export class Other { shared = 1; read() { return this.shared; } }`],
    ["another class's # field", `export class Other { #shared = 1; read() { return this.#shared; } }`],
    [
      "destructured",
      `export class Other { constructor(value: { shared: number }) { const { shared } = value; void shared; } }`,
    ],
  ])("keeps a private name that is also %s", async (name, other) => {
    const { code } = await buildSources(`kept-${name.replaceAll(/\W/g, "-")}`, {
      "other.ts": other,
      "index.ts": `
        export * from "./other";
        export class Holder { private shared = 1; private ownOnly = 2; sum() { return this.shared + this.ownOnly; } }
      `,
    });

    expect(code).toContain("return this.shared + this.");
    expect(code).not.toContain("ownOnly");
  });

  it("never picks a short name the sources already use", async () => {
    const { module } = await buildSources("taken", {
      "index.ts": `
        class Holder { a = 1; private secretValue = 2; sum() { return this.a * 10 + this.secretValue; } }
        export const sum = new Holder().sum();
      `,
    });

    expect(module.sum).toBe(12);
  });

  it("leaves comments and pure marks as they were", async () => {
    const { code } = await buildSources("comments", {
      "index.ts": `
        /** Holds elapsedTicks. */
        class Timer { private elapsedTicks = 1; read() { return this.elapsedTicks; } }
        export const timer = /* @__PURE__ */ new Timer();
      `,
    });

    expect(code).toContain("Holds elapsedTicks.");
    expect(code).toContain("/* @__PURE__ */ new Timer()");
  });

  it("shortens the names the package ships", () => {
    if (!existsSync(join(dist, "index.js")) || !existsSync(join(dist, "dialog.js"))) {
      throw new Error("run `pnpm build` in packages/toaster first: this test reads dist/");
    }

    // One private name of each class: `ToastManager`, `Toast`, and `ModalController`.
    expect(readFileSync(join(dist, "index.js"), "utf8")).not.toMatch(/this\.(?:activeToasts|scheduleAutoDismiss)\b/);
    expect(readFileSync(join(dist, "dialog.js"), "utf8")).not.toMatch(/this\.restoreFocusIfIdle\b/);
  });
});
