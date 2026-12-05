import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { css } from "./source.ts";

const STYLESHEET = String.raw`/*! widgets | MIT */
.card { color: red; }
.card .title, .other { font-weight: bold; }
@media (width >= 48rem) { .md\:card { padding: 1rem; } }
body { margin: 0; }
`;

let folder: string;
let file: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "frisket-source-"));
  file = path.join(folder, "widgets.css");
  await writeFile(file, STYLESHEET);
});

afterEach(async () => {
  await rm(folder, { force: true, recursive: true });
});

describe("css", () => {
  it("is named after the file and replaces imports of it", () => {
    const source = css(file);

    expect(source.name).toBe(file);
    expect(source.delivery).toEqual({ replaces: [file] });
  });

  it("claims the classes the stylesheet defines, compiled variants among them", () => {
    const source = css(file);

    expect(["card", "title", "other", "md:card"].filter((word) => source.isClass(word))).toEqual([
      "card",
      "title",
      "other",
      "md:card",
    ]);
  });

  // A selector does not say which class a rule belongs to, so a variant the stylesheet does not compile is not written.
  it("claims no variant the stylesheet does not compile, and no other word", () => {
    const source = css(file);

    expect(["hover:card", "md:other", "body", "widgets"].some((word) => source.isClass(word))).toBe(false);
  });

  it("keeps the rules that can match the classes found, and every rule that names no class", async () => {
    const written = await css(file).css(new Set(["card"]));

    expect(written).toContain(".card { color: red; }");
    expect(written).toContain("/*! widgets | MIT */");
    expect(written).toContain("body { margin: 0; }");
    expect(written).not.toContain(".title");
    expect(written).not.toContain(".other");
    expect(written).not.toContain("@media");
  });

  it("keeps a selector of a list only when it can match", async () => {
    const written = await css(file).css(new Set(["card", "title"]));

    expect(written).toMatch(/\.card \.title\s*\{/);
    expect(written).not.toContain(".other");
  });

  // A project that reads its whole `src/` reads the stylesheet too, which names every class it holds.
  it("takes the stylesheet itself for a copy, and nothing else", () => {
    const source = css(file);

    expect(source.isCopy?.(STYLESHEET)).toBe(true);
    expect(source.isCopy?.('<div class="card">')).toBe(false);
  });

  it("reads the stylesheet relative to the working directory", () => {
    const relative = path.relative(process.cwd(), file);

    expect(css(relative).isClass("card")).toBe(true);
  });

  it("names the file it cannot read", () => {
    const missing = path.join(folder, "missing.css");

    expect(() => css(missing).isClass("card")).toThrow(`cannot read ${missing}`);
  });
});
